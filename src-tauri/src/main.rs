#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, State};
use fabricatech_workspace::folder_links;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogResult};

#[tauri::command]
async fn workspace_save_snapshot(app: AppHandle, raw: String) -> Result<Option<String>, String> {
    if raw.len() > fabricatech_workspace::LIMIT_BYTES {
        return Err("La copia supera el tamaño permitido.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = app.dialog().file().set_title("Elige la carpeta del proyecto").blocking_pick_folder() else { return Ok(None); };
        let path = folder.into_path().map_err(|_| "Elige una carpeta local.".to_string())?;
        fabricatech_workspace::save_snapshot(&path, &raw).map(Some).map_err(|e| e.to_string())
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
async fn workspace_prepare_folder(app: AppHandle, project_id: String) -> Result<Option<bool>, String> {
    if project_id.len() != 42 {
        return Err("El identificador del proyecto no es válido.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = app.dialog().file().set_title("Elige la carpeta para identificar este proyecto").blocking_pick_folder() else { return Ok(None); };
        let path = folder.into_path().map_err(|_| "Elige una carpeta local.".to_string())?;
        fabricatech_workspace::prepare_project_folder(&path, &project_id).map(Some).map_err(|e| e.to_string())
    }).await.map_err(|_| "No se pudo abrir el selector de carpetas.".to_string())?
}

#[tauri::command]
async fn workspace_open_project_folder(app: AppHandle) -> Result<Option<fabricatech_workspace::FolderHistory>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = app.dialog().file().set_title("Abre una carpeta de proyecto FábricaTech").blocking_pick_folder() else { return Ok(None); };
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
        let Some(folder)=app.dialog().file().set_title("Elige dónde guardar las revisiones de este proyecto").blocking_pick_folder() else { return Ok(None); };
        let path=folder.into_path().map_err(|_|"Elige una carpeta local.".to_string())?;
        let _guard=lock.0.lock().map_err(|_|"No se pudo activar el guardado en carpeta.".to_string())?;
        folder_links::activate(&data,&path,&project_id,&raw).map_err(|e|e.to_string())?;
        Ok(Some(true))
    }).await.map_err(|_|"No se pudo activar el guardado en carpeta.".to_string())?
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
        let _guard=lock.0.lock().map_err(|_|"No se pudo preparar la carpeta de código.".to_string())?;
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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(FolderLinksLock::default())
        .invoke_handler(tauri::generate_handler![workspace_save_snapshot, workspace_open_snapshot, workspace_prepare_folder, workspace_open_project_folder, workspace_link_folder, workspace_link_status, workspace_unlink_folder, workspace_save_linked_revision,workspace_code_status,workspace_create_code_folder,workspace_inspect_checkpoint,workspace_create_checkpoint,workspace_recover_checkpoint])
        .run(tauri::generate_context!())
        .expect("No se pudo iniciar FábricaTech");
}
