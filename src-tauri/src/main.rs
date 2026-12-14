#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use tauri::AppHandle;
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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![workspace_save_snapshot, workspace_open_snapshot, workspace_prepare_folder, workspace_open_project_folder])
        .run(tauri::generate_context!())
        .expect("No se pudo iniciar FábricaTech");
}
