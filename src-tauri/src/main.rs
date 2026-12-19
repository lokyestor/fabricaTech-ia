#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, State};
use fabricatech_workspace::folder_links;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogResult};

fn confirm_definition_write(app: &AppHandle, root: &std::path::Path, title: &str, details: &str) -> Result<bool, String> {
    let space = folder_links::definition_destination_free_mib(root).map_err(|e| e.to_string())?;
    let message = format!("Carpeta final:\n{}\nEspacio disponible: {space} MiB.\n\n{details}", root.join(".assembler").display());
    Ok(confirm_checkpoint(app, title, &message))
}

#[tauri::command]
async fn workspace_save_snapshot(app: AppHandle, state: State<'_, FolderLinksLock>, raw: String) -> Result<Option<String>, String> {
    if raw.len() > fabricatech_workspace::LIMIT_BYTES {
        return Err("La copia supera el tamaño permitido.".into());
    }
    let lock = state.inner().clone();
    let data = app.path().app_local_data_dir().map_err(|_| "No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = app.dialog().file().set_title("Elige la carpeta del proyecto").blocking_pick_folder() else { return Ok(None); };
        let path = folder.into_path().map_err(|_| "Elige una carpeta local.".to_string())?;
        let destination = folder_links::inspect_snapshot_destination(&data, &path, &raw).map_err(|e| e.to_string())?;
        if !confirm_definition_write(&app, &destination, "Confirmar copia manual",
            "Se guardará una copia nueva de la definición. No se reemplazarán otras copias ni se activará el guardado automático.")? {
            return Ok(None);
        }
        let _guard = lock.0.lock().map_err(|_| "No pude acceder a la carpeta del proyecto.".to_string())?;
        folder_links::save_manual_snapshot(&data, &path, &destination, &raw).map(Some).map_err(|e| e.to_string())
    }).await.map_err(|_| "No se pudo abrir el guardado de escritorio.".to_string())?
}

#[tauri::command]
async fn workspace_open_snapshot(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(copy) = app.dialog().file().set_title("Abre un respaldo de FábricaTech").add_filter("Respaldo JSON", &["json"]).blocking_pick_file() else { return Ok(None); };
        let path = copy.into_path().map_err(|_| "Elige un archivo local.".to_string())?;
        fabricatech_workspace::read_snapshot(&path).map(Some).map_err(|e| e.to_string())
    }).await.map_err(|_| "No se pudo abrir el selector de escritorio.".to_string())?
}

#[tauri::command]
async fn workspace_prepare_folder(app: AppHandle, state: State<'_, FolderLinksLock>, project_id: String) -> Result<Option<bool>, String> {
    if project_id.len() != 42 {
        return Err("El identificador del proyecto no es válido.".into());
    }
    let lock = state.inner().clone();
    let data = app.path().app_local_data_dir().map_err(|_| "No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = app.dialog().file().set_title("Elige la carpeta para identificar este proyecto").blocking_pick_folder() else { return Ok(None); };
        let path = folder.into_path().map_err(|_| "Elige una carpeta local.".to_string())?;
        let destination = folder_links::inspect_definition_destination(&data, &path, &project_id).map_err(|e| e.to_string())?;
        if !confirm_definition_write(&app, &destination, "Confirmar identificación",
            "Se guardará solo el identificador del proyecto. No se modificarán las copias existentes.")? {
            return Ok(None);
        }
        let _guard = lock.0.lock().map_err(|_| "No pude acceder a la carpeta del proyecto.".to_string())?;
        folder_links::identify_definition_folder(&data, &path, &destination, &project_id).map(Some).map_err(|e| e.to_string())
    }).await.map_err(|_| "No se pudo abrir el selector de carpetas.".to_string())?
}

// All revision pickers start in local Documents if available; no folder is selected for the user.
fn revision_folder_picker(app: &AppHandle, title: &str) -> tauri_plugin_dialog::FileDialogBuilder<tauri::Wry> {
    let mut picker = app.dialog().file().set_title(title);
    if let Ok(documents) = app.path().document_dir() {
        if documents.is_dir() { picker = picker.set_directory(documents); }
    }
    picker
}

#[tauri::command]
async fn workspace_open_project_folder(app: AppHandle) -> Result<Option<fabricatech_workspace::FolderHistory>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = revision_folder_picker(&app, "Abre una carpeta de proyecto FábricaTech").blocking_pick_folder() else { return Ok(None); };
        let path = folder.into_path().map_err(|_| "Elige una carpeta local.".to_string())?;
        fabricatech_workspace::open_project_folder(&path).map(Some).map_err(|e| e.to_string())
    }).await.map_err(|_| "No se pudo abrir la carpeta del proyecto.".to_string())?
}

// Serialize disk updates between app windows; folder choices live in app-local data.
#[derive(Clone, Default)]
struct FolderLinksLock(Arc<Mutex<()>>);

#[tauri::command]
async fn workspace_link_folder(app: AppHandle, state: State<'_, FolderLinksLock>, project_id: String, raw: String) -> Result<Option<bool>, String> {
    if project_id.len()!=42 || raw.len()>fabricatech_workspace::LIMIT_BYTES { return Err("El proyecto no es válido.".into()); }
    let lock=state.inner().clone();
    let data=app.path().app_local_data_dir().map_err(|_|"No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder)=revision_folder_picker(&app, "Elige dónde guardar las revisiones de este proyecto").blocking_pick_folder() else { return Ok(None); };
        let path=folder.into_path().map_err(|_|"Elige una carpeta local.".to_string())?;
        let ensure_unlinked = || {
            if folder_links::has_folder_link(&data, &project_id).map_err(|e| e.to_string())? {
                return Err("Ya hay una carpeta vinculada. Usa Cambiar carpeta de revisiones para conservar el historial.".to_string());
            }
            Ok(())
        };
        let destination = {
            let _guard = lock.0.lock().map_err(|_| "No se pudo comprobar la carpeta de revisiones.".to_string())?;
            ensure_unlinked()?;
            folder_links::inspect_definition_destination(&data, &path, &project_id).map_err(|e| e.to_string())?
        };
        if !confirm_definition_write(&app, &destination, "Confirmar carpeta de revisiones",
            "Se guardará una copia de la revisión actual y se recordará esta carpeta para futuras revisiones. No se borrarán copias anteriores.")? {
            return Ok(None);
        }
        let _guard=lock.0.lock().map_err(|_|"No se pudo activar el guardado en carpeta.".to_string())?;
        ensure_unlinked()?;
        if folder_links::inspect_definition_destination(&data, &path, &project_id).map_err(|e| e.to_string())? != destination {
            return Err("Cambió la carpeta seleccionada. No se activó el guardado.".into());
        }
        folder_links::activate(&data,&path,&project_id,&raw).map_err(|e|e.to_string())?;
        Ok(Some(true))
    }).await.map_err(|_|"No se pudo activar el guardado en carpeta.".to_string())?
}

#[tauri::command]
async fn workspace_relink_definition_folder(
    app: AppHandle,
    state: State<'_, FolderLinksLock>,
    project_id: String,
) -> Result<Option<bool>, String> {
    if project_id.len() != 42 { return Err("El identificador del proyecto no es válido.".into()); }
    let lock = state.inner().clone();
    let data = app.path().app_local_data_dir().map_err(|_| "No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = revision_folder_picker(&app, "Elige una copia existente para las próximas revisiones")
            .blocking_pick_folder()
        else { return Ok(None); };
        let selected = folder.into_path().map_err(|_| "Elige una carpeta local.".to_string())?;
        let (approved, free_mib) = {
            let _guard = lock.0.lock().map_err(|_| "No pude comprobar la carpeta vinculada.".to_string())?;
            let approved = folder_links::inspect_definition_relink(&data, &project_id, &selected)
                .map_err(|e| e.to_string())?;
            let free_mib = folder_links::definition_relink_space_mib(&approved).map_err(|e| e.to_string())?;
            (approved, free_mib)
        };
        let message = format!(
            "Carpeta actual:\n{}\n\nCarpeta que se usará en adelante:\n{}\n\nCoinciden las definiciones guardadas (última revisión: {}) y los respaldos del catálogo en disco ({}). Espacio disponible: {free_mib} MiB. Al confirmar se verificará de nuevo y se hará una prueba temporal de escritura. Solo cambiará el vínculo; no se moverán archivos ni se cambiará la carpeta del código.",
            approved.source().display(), approved.destination().display(), approved.latest_revision(), approved.catalog_backup_count(),
        );
        if !confirm_checkpoint(&app, "Confirmar cambio de carpeta vinculada", &message) {
            return Ok(None);
        }
        let _guard = lock.0.lock().map_err(|_| "No pude cambiar la carpeta vinculada.".to_string())?;
        folder_links::apply_definition_relink(&data, &selected, approved).map_err(|e| e.to_string())?;
        Ok(Some(true))
    }).await.map_err(|_| "No se pudo cambiar la carpeta vinculada.".to_string())?
}

#[tauri::command]
async fn workspace_link_status(app: AppHandle, state: State<'_, FolderLinksLock>, project_id: String) -> Result<bool,String> {
    let lock=state.inner().clone();
    let data=app.path().app_local_data_dir().map_err(|_|"No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard=lock.0.lock().map_err(|_|"No pude consultar la carpeta del proyecto.".to_string())?;
        folder_links::has_folder_link(&data,&project_id).map_err(|e|e.to_string())
    }).await.map_err(|_|"No pude consultar la carpeta del proyecto.".to_string())?
}

#[tauri::command]
async fn workspace_unlink_folder(app: AppHandle, state: State<'_, FolderLinksLock>, project_id: String) -> Result<(),String> {
    let lock=state.inner().clone();
    let data=app.path().app_local_data_dir().map_err(|_|"No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard=lock.0.lock().map_err(|_|"No pude desactivar el guardado en carpeta.".to_string())?;
        folder_links::deactivate(&data,&project_id).map_err(|e|e.to_string())
    }).await.map_err(|_|"No pude desactivar el guardado en carpeta.".to_string())?
}

#[tauri::command]
async fn workspace_save_linked_revision(app: AppHandle,state: State<'_, FolderLinksLock>,project_id: String,raw: String) -> Result<Option<bool>,String> {
    let lock=state.inner().clone();
    let data=app.path().app_local_data_dir().map_err(|_|"No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard=lock.0.lock().map_err(|_|"No pude acceder al guardado en carpeta.".to_string())?;
        folder_links::save(&data,&project_id,&raw).map_err(|e|e.to_string())
    }).await.map_err(|_|"No se pudo guardar la revisión en carpeta.".to_string())?
}

#[tauri::command]
async fn workspace_preview_definition_clone(
    app: AppHandle,
    state: State<'_, FolderLinksLock>,
    project_id: String,
) -> Result<Option<folder_links::DefinitionClonePlan>, String> {
    if project_id.len() != 42 {
        return Err("El identificador del proyecto no es válido.".into());
    }
    let lock = state.inner().clone();
    let data = app.path().app_local_data_dir().map_err(|_| "No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = app.dialog().file()
            .set_title("Elige una carpeta vacía para comprobar una copia (solo lectura)")
            .blocking_pick_folder()
        else { return Ok(None); };
        let selected = folder.into_path().map_err(|_| "Elige una carpeta local.".to_string())?;
        let _guard = lock.0.lock().map_err(|_| "No pude acceder a la carpeta vinculada.".to_string())?;
        folder_links::plan_linked_definition_clone(&data, &project_id, &selected).map(Some).map_err(|e| e.to_string())
    }).await.map_err(|_| "No se pudo comprobar el destino de la copia.".to_string())?
}

#[tauri::command]
async fn workspace_save_definition_clone(
    app: AppHandle,
    state: State<'_, FolderLinksLock>,
    project_id: String,
    inventory_sha256: String,
) -> Result<Option<folder_links::DefinitionClonePlan>, String> {
    if project_id.len() != 42 || inventory_sha256.len() != 64
        || !inventory_sha256.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err("Repite la vista previa antes de guardar.".into());
    }
    let lock = state.inner().clone();
    let data = app.path().app_local_data_dir().map_err(|_| "No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = app.dialog().file()
            .set_title("Elige la carpeta vacía donde guardar la copia")
            .blocking_pick_folder()
        else { return Ok(None); };
        let selected = folder.into_path().map_err(|_| "Elige una carpeta local.".to_string())?;
        let approval = {
            let _guard = lock.0.lock().map_err(|_| "No pude acceder a la carpeta vinculada.".to_string())?;
            folder_links::inspect_definition_clone_approval(&data, &project_id, &selected, &inventory_sha256)
                .map_err(|e| e.to_string())?
        };
        let message = format!(
            "Origen vinculado:\n{}\n\nCarpeta final de la copia:\n{}\n\nSe guardarán {} revisiones verificadas (última: {}). La copia conserva la identidad del proyecto. No modifica el original ni el vínculo y no incluye código, catálogo, políticas ni credenciales.",
            approval.source().display(), approval.destination().join(".assembler").display(),
            approval.plan().revision_count, approval.plan().latest_revision,
        );
        if !confirm_checkpoint(&app, "Confirmar copia de las definiciones", &message) {
            return Ok(None);
        }
        let _guard = lock.0.lock().map_err(|_| "No pude acceder a la carpeta vinculada.".to_string())?;
        folder_links::save_approved_definition_clone(&data, &selected, approval)
            .map(Some).map_err(|e| e.to_string())
    }).await.map_err(|_| "No se pudo guardar la copia de las definiciones.".to_string())?
}

#[tauri::command]
async fn workspace_compare_definition_copy(
    app: AppHandle,
    state: State<'_, FolderLinksLock>,
    project_id: String,
) -> Result<Option<folder_links::DefinitionCopyComparison>, String> {
    if project_id.len() != 42 { return Err("El identificador del proyecto no es válido.".into()); }
    let lock = state.inner().clone();
    let data = app.path().app_local_data_dir().map_err(|_| "No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = app.dialog().file()
            .set_title("Elige una copia guardada de las definiciones (solo lectura)")
            .blocking_pick_folder()
        else { return Ok(None); };
        let selected = folder.into_path().map_err(|_| "Elige una carpeta local.".to_string())?;
        let _guard = lock.0.lock().map_err(|_| "No pude acceder a la carpeta vinculada.".to_string())?;
        folder_links::compare_saved_definition_copy(&data, &project_id, &selected)
            .map(Some).map_err(|e| e.to_string())
    }).await.map_err(|_| "No se pudo comprobar la copia guardada.".to_string())?
}

#[tauri::command]
async fn workspace_copy_catalog_backups(
    app: AppHandle,
    state: State<'_, FolderLinksLock>,
    project_id: String,
) -> Result<Option<usize>, String> {
    if project_id.len() != 42 { return Err("El identificador del proyecto no es válido.".into()); }
    let lock = state.inner().clone();
    let data = app.path().app_local_data_dir().map_err(|_| "No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = app.dialog().file()
            .set_title("Elige una copia de las definiciones sin respaldos del catálogo")
            .blocking_pick_folder()
        else { return Ok(None); };
        let selected = folder.into_path().map_err(|_| "Elige una carpeta local.".to_string())?;
        let approved = {
            let _guard = lock.0.lock().map_err(|_| "No pude comprobar la carpeta vinculada.".to_string())?;
            folder_links::inspect_linked_catalog_copy(&data, &project_id, &selected)
                .map_err(|e| e.to_string())?
        };
        let message = format!(
            "Origen vinculado:\n{}\n\nCarpeta final de los respaldos:\n{}\n\nSe copiarán {} archivos de respaldo con los nombres y productos del catálogo. No se reemplazará nada ni se cambiará el vínculo.",
            approved.source().display(), approved.destination().display(), approved.backup_count(),
        );
        if !confirm_checkpoint(&app, "Confirmar copia de respaldos del catálogo", &message) {
            return Ok(None);
        }
        let _guard = lock.0.lock().map_err(|_| "No pude acceder a la carpeta vinculada.".to_string())?;
        folder_links::save_approved_catalog_copy(&data, &selected, approved)
            .map(Some).map_err(|e| e.to_string())
    }).await.map_err(|_| "No se pudieron copiar los respaldos del catálogo.".to_string())?
}

#[tauri::command]
async fn workspace_code_status(app:AppHandle,state:State<'_,FolderLinksLock>,project_id:String)->Result<bool,String>{
    let lock=state.inner().clone();
    let data=app.path().app_local_data_dir().map_err(|_|"No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard=lock.0.lock().map_err(|_|"No se pudo consultar la carpeta de código.".to_string())?;
        folder_links::has_code_folder(&data,&project_id).map_err(|e|e.to_string())
    }).await.map_err(|_|"No se pudo consultar la carpeta de código.".to_string())?
}

#[tauri::command]
async fn workspace_create_code_folder(app:AppHandle,state:State<'_,FolderLinksLock>,project_id:String)->Result<Option<bool>,String>{
    if project_id.len()!=42{return Err("El identificador del proyecto no es válido.".into());}
    let lock=state.inner().clone();
    let data=app.path().app_local_data_dir().map_err(|_|"No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder)=app.dialog().file().set_title("Elige dónde crear la carpeta del código").blocking_pick_folder() else{return Ok(None);};
        let parent=folder.into_path().map_err(|_|"Elige una carpeta local.".to_string())?;
        let destination = {
            let _guard = lock.0.lock().map_err(|_| "No se pudo comprobar el destino de código.".to_string())?;
            folder_links::inspect_code_destination(&data, &parent, &project_id).map_err(|e| e.to_string())?
        };
        let space = folder_links::code_destination_free_mib(&destination).map_err(|e| e.to_string())?;
        let message = format!("Carpeta final:\n{}\nEspacio disponible: {space} MiB. Mínimo para preparar la carpeta: {} MiB.\n\nNo incluye dependencias ni compilaciones. No se reemplazarán archivos.", destination.display(), folder_links::WORKSPACE_BOOTSTRAP_MIN_MIB);
        if !confirm_checkpoint(&app, "Confirmar carpeta del código", &message) { return Ok(None); }
        let _guard=lock.0.lock().map_err(|_|"No se pudo preparar la carpeta de código.".to_string())?;
        if folder_links::inspect_code_destination(&data, &parent, &project_id).map_err(|e| e.to_string())? != destination {
            return Err("Cambió la carpeta seleccionada. No se creó la carpeta de código.".into());
        }
        folder_links::create_code_folder(&data,&parent,&project_id).map_err(|e|e.to_string())?;
        Ok(Some(true))
    }).await.map_err(|_|"No se pudo preparar la carpeta de código.".to_string())?
}

#[tauri::command]
async fn workspace_inspect_checkpoint(app: AppHandle, state: State<'_, FolderLinksLock>, project_id: String) -> Result<Option<String>, String> {
    let lock = state.inner().clone();
    let data = app.path().app_local_data_dir().map_err(|_| "No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.0.lock().map_err(|_| "No pude consultar el punto de control.".to_string())?;
        folder_links::inspect_code_checkpoint(&data, &project_id).map_err(|e| e.to_string())
    }).await.map_err(|_| "No pude consultar el punto de control.".to_string())?
}

fn confirm_checkpoint(app: &AppHandle, title: &str, message: &str) -> bool {
    app.dialog().message(message).title(title)
        .buttons(MessageDialogButtons::OkCancel)
        .blocking_show_with_result() == MessageDialogResult::Ok
}

#[tauri::command]
async fn workspace_save_catalog_mirror(
    app: AppHandle,
    state: State<'_, FolderLinksLock>,
    project_id: String,
    raw: String,
) -> Result<Option<bool>, String> {
    if project_id.len() != 42 || raw.len() > fabricatech_workspace::catalog_mirror::LIMIT_BYTES {
        return Err("El proyecto o el respaldo no son válidos.".into());
    }
    let lock = state.inner().clone();
    let data = app.path().app_local_data_dir().map_err(|_| "No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let destination = || folder_links::linked_catalog_root(&data, &project_id).map_err(|e| e.to_string());
        let before = {
            let _guard = lock.0.lock().map_err(|_| "No pude acceder a la carpeta vinculada.".to_string())?;
            destination()?.ok_or_else(|| "Vincula la carpeta del proyecto en Estado y revisión antes de guardar el respaldo.".to_string())?
        };
        if !confirm_checkpoint(&app, "Guardar respaldo del catálogo", "Se guardarán los nombres y productos de las versiones en la carpeta vinculada a este proyecto. No se reemplazará ningún archivo ni se enviará nada por Internet desde FábricaTech.") {
            return Ok(None);
        }
        let _guard = lock.0.lock().map_err(|_| "No pude acceder a la carpeta vinculada.".to_string())?;
        if destination()?.as_ref() != Some(&before) {
            return Err("Cambió la carpeta vinculada. No se guardó el respaldo.".into());
        }
        fabricatech_workspace::catalog_mirror::save_catalog_mirror(&before, &project_id, &raw)
            .map(Some).map_err(|e| e.to_string())
    }).await.map_err(|_| "No se pudo guardar el respaldo en la carpeta del proyecto.".to_string())?
}

#[tauri::command]
async fn workspace_read_catalog_mirror(
    app: AppHandle,
    state: State<'_, FolderLinksLock>,
    project_id: String,
) -> Result<Option<String>, String> {
    let lock = state.inner().clone();
    let data = app.path().app_local_data_dir().map_err(|_| "No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.0.lock().map_err(|_| "No pude acceder a la carpeta vinculada.".to_string())?;
        let root = folder_links::linked_catalog_root(&data, &project_id).map_err(|e| e.to_string())?
            .ok_or_else(|| "Vincula la carpeta del proyecto en Estado y revisión antes de buscar un respaldo.".to_string())?;
        fabricatech_workspace::catalog_mirror::read_largest_catalog_mirror(&root, &project_id)
            .map_err(|e| e.to_string())
    }).await.map_err(|_| "No se pudo leer el respaldo en la carpeta del proyecto.".to_string())?
}

#[tauri::command]
async fn workspace_create_checkpoint(app: AppHandle, state: State<'_, FolderLinksLock>, project_id: String) -> Result<Option<String>, String> {
    let lock = state.inner().clone();
    let data = app.path().app_local_data_dir().map_err(|_| "No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        if !folder_links::has_code_folder(&data, &project_id).map_err(|e| e.to_string())? {
            return Err("Prepara primero la carpeta del código.".into());
        }
        if !confirm_checkpoint(&app, "Crear punto de control local", "Se guardará un HTML fijo de referencia en el repositorio local de este proyecto. No se usarán tus requisitos ni se reemplazarán archivos.") {
            return Ok(None);
        }
        let _guard = lock.0.lock().map_err(|_| "No pude crear el punto de control.".to_string())?;
        folder_links::seed_code_checkpoint(&data, &project_id).map(Some).map_err(|e| e.to_string())
    }).await.map_err(|_| "No pude crear el punto de control.".to_string())?
}

#[tauri::command]
async fn workspace_recover_checkpoint(app: AppHandle, state: State<'_, FolderLinksLock>, project_id: String) -> Result<bool, String> {
    let lock = state.inner().clone();
    let data = app.path().app_local_data_dir().map_err(|_| "No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        if !folder_links::has_code_folder(&data, &project_id).map_err(|e| e.to_string())? {
            return Err("Prepara primero la carpeta del código.".into());
        }
        if !confirm_checkpoint(&app, "Recuperar copia de referencia", "Se verificará el commit y se guardará referencia-recuperada.html en la carpeta del código. No se reemplazará un archivo existente.") {
            return Ok(false);
        }
        let _guard = lock.0.lock().map_err(|_| "No pude recuperar la copia.".to_string())?;
        folder_links::recover_code_checkpoint(&data, &project_id).map_err(|e| e.to_string())?;
        Ok(true)
    }).await.map_err(|_| "No pude recuperar la copia.".to_string())?
}

#[tauri::command]
async fn workspace_list_web_versions(app: AppHandle, state: State<'_, FolderLinksLock>, project_id: String) -> Result<Vec<folder_links::WebVersion>, String> {
    let lock = state.inner().clone();
    let data = app.path().app_local_data_dir().map_err(|_| "No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.0.lock().map_err(|_| "No pude consultar el historial Web.".to_string())?;
        folder_links::list_web_versions(&data, &project_id).map_err(|e| e.to_string())
    }).await.map_err(|_| "No pude consultar el historial Web.".to_string())?
}

#[tauri::command]
async fn workspace_save_web_version(app: AppHandle, state: State<'_, FolderLinksLock>, project_id: String, revision: u64, raw: String, lines: Vec<usize>) -> Result<Option<folder_links::WebVersion>, String> {
    if project_id.len() != 42 || raw.len() > fabricatech_workspace::LIMIT_BYTES || !(1..=100).contains(&lines.len()) {
        return Err("La revisión Web no tiene el formato esperado.".into());
    }
    let lock = state.inner().clone();
    let data = app.path().app_local_data_dir().map_err(|_| "No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        if !folder_links::has_code_folder(&data,&project_id).map_err(|e|e.to_string())? {
            return Err("Prepara primero la carpeta del código.".into());
        }
        fabricatech_workspace::web_revision::from_confirmed_snapshot(&project_id, revision, &raw, &lines).map_err(|e|e.to_string())?;
        let message = format!("Se guardarán el nombre del proyecto y {} requisitos elegidos de la revisión {revision} en versiones-web.git, en la carpeta de código que elegiste. No se publica nada ni se reemplazan versiones.", lines.len());
        if !confirm_checkpoint(&app, "Guardar versión Web local", &message) { return Ok(None); }
        let _guard = lock.0.lock().map_err(|_| "No pude guardar la versión Web.".to_string())?;
        folder_links::save_web_version(&data,&project_id,revision,&raw,&lines).map(Some).map_err(|e|e.to_string())
    }).await.map_err(|_| "No pude guardar la versión Web.".to_string())?
}

#[tauri::command]
async fn workspace_recover_web_version(app: AppHandle, state: State<'_, FolderLinksLock>, project_id: String, revision: u64, commit: String) -> Result<Option<String>, String> {
    if project_id.len() != 42 || commit.len() != 64 || !commit.bytes().all(|c| matches!(c,b'0'..=b'9' | b'a'..=b'f')) {
        return Err("La versión Web no tiene el formato esperado.".into());
    }
    let lock = state.inner().clone();
    let data = app.path().app_local_data_dir().map_err(|_| "No pude localizar los datos de esta app.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        if !folder_links::list_web_versions(&data,&project_id).map_err(|e|e.to_string())?.iter().any(|v| v.revision == revision && v.commit == commit) {
            return Err("La revisión elegida ya no coincide con el historial.".into());
        }
        let message = format!("Se guardará web-recuperada-r{revision}.html en la carpeta del código. No se sustituirá un archivo existente ni cambiará la revisión actual.");
        if !confirm_checkpoint(&app, "Recuperar una versión Web", &message) { return Ok(None); }
        let _guard = lock.0.lock().map_err(|_| "No pude recuperar la versión Web.".to_string())?;
        folder_links::recover_web_version(&data,&project_id,revision,&commit).map(Some).map_err(|e|e.to_string())
    }).await.map_err(|_| "No pude recuperar la versión Web.".to_string())?
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(FolderLinksLock::default())
        .invoke_handler(tauri::generate_handler![workspace_save_snapshot, workspace_open_snapshot, workspace_prepare_folder, workspace_open_project_folder, workspace_link_folder, workspace_relink_definition_folder, workspace_link_status, workspace_unlink_folder, workspace_save_linked_revision,workspace_save_catalog_mirror,workspace_read_catalog_mirror,workspace_preview_definition_clone,workspace_save_definition_clone,workspace_compare_definition_copy,workspace_copy_catalog_backups,workspace_code_status,workspace_create_code_folder,workspace_inspect_checkpoint,workspace_create_checkpoint,workspace_recover_checkpoint,workspace_list_web_versions,workspace_save_web_version,workspace_recover_web_version])
        .run(tauri::generate_context!())
        .expect("No se pudo iniciar FábricaTech");
}
