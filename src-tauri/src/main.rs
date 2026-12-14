#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::{collections::HashMap, path::PathBuf, sync::{Arc, Mutex}};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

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

// Folder capabilities are kept in the native process for this session only.
#[derive(Clone, Default)]
struct SessionFolders(Arc<Mutex<HashMap<String, PathBuf>>>);

#[tauri::command]
async fn workspace_link_folder(app: AppHandle, state: State<'_, SessionFolders>, project_id: String, raw: String) -> Result<Option<bool>, String> {
    if project_id.len()!=42 || raw.len()>fabricatech_workspace::LIMIT_BYTES { return Err("El proyecto no es válido.".into()); }
    let folders=state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder)=app.dialog().file().set_title("Elige dónde guardar las revisiones de este proyecto").blocking_pick_folder() else { return Ok(None); };
        let path=folder.into_path().map_err(|_|"Elige una carpeta local.".to_string())?;
        let mut map=folders.0.lock().map_err(|_|"No se pudo activar el guardado en carpeta.".to_string())?;
        let path=std::fs::canonicalize(path).map_err(|_|"No pude abrir la carpeta elegida.".to_string())?;
        fabricatech_workspace::prepare_project_folder(&path,&project_id).map_err(|e|e.to_string())?;
        fabricatech_workspace::save_linked_revision(&path,&raw).map_err(|e|e.to_string())?;
        map.insert(project_id,path);
        Ok(Some(true))
    }).await.map_err(|_|"No se pudo activar el guardado en carpeta.".to_string())?
}

#[tauri::command]
fn workspace_link_status(state: State<'_, SessionFolders>, project_id: String) -> Result<bool,String> {
    let map=state.inner().0.lock().map_err(|_|"No pude consultar la carpeta del proyecto.".to_string())?;
    Ok(map.contains_key(&project_id))
}

#[tauri::command]
fn workspace_unlink_folder(state: State<'_, SessionFolders>, project_id: String) -> Result<(),String> {
    let mut map=state.inner().0.lock().map_err(|_|"No pude desactivar el guardado en carpeta.".to_string())?;
    map.remove(&project_id);
    Ok(())
}

#[tauri::command]
async fn workspace_save_linked_revision(state: State<'_, SessionFolders>, project_id: String, raw: String) -> Result<Option<bool>,String> {
    let folders=state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let map=folders.0.lock().map_err(|_|"No pude acceder al guardado en carpeta.".to_string())?;
        let Some(path)=map.get(&project_id) else { return Ok(None); };
        fabricatech_workspace::save_linked_revision(path,&raw).map(Some).map_err(|e|e.to_string())
    }).await.map_err(|_|"No se pudo guardar la revisión en carpeta.".to_string())?
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(SessionFolders::default())
        .invoke_handler(tauri::generate_handler![workspace_save_snapshot, workspace_open_snapshot, workspace_prepare_folder, workspace_open_project_folder, workspace_link_folder, workspace_link_status, workspace_unlink_folder, workspace_save_linked_revision])
        .run(tauri::generate_context!())
        .expect("No se pudo iniciar FábricaTech");
}
