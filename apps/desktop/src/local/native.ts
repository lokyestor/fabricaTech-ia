import {invoke,isTauri} from '@tauri-apps/api/core';
import {LocalFailure,parseFolderHistory,type LocalProject} from './core';
import {makeSnapshot,parseSnapshot} from './snapshots';
export const desktopHost=()=>isTauri();
export async function saveNativeSnapshot(project:LocalProject){
 const raw=await makeSnapshot(project,new Date().toISOString());
 return invoke<string|null>('workspace_save_snapshot',{raw});
}
export async function openNativeSnapshot(){
 const raw=await invoke<string|null>('workspace_open_snapshot');
 return raw===null?null:parseSnapshot(raw);
}

export async function prepareNativeFolder(project:LocalProject){
 return invoke<boolean|null>('workspace_prepare_folder',{projectId:project.id});
}

export async function inspectNativeFolder(){
 const data=await invoke<{latestRaw:string;entries:unknown;skipped:number}|null>('workspace_open_project_folder');
 if(data===null)return null;
 if(!data||typeof data.latestRaw!=='string'||!Number.isSafeInteger(data.skipped)||data.skipped<0)
  throw new LocalFailure('INVALID','No se pudo verificar el historial de la carpeta.');
 const snapshot=await parseSnapshot(data.latestRaw);
 const history=parseFolderHistory(data.entries,snapshot.sourceRevision);
 const latest=history.at(-1)!;
 if(latest.revision!==snapshot.sourceRevision||latest.savedAt!==snapshot.savedAt)
  throw new LocalFailure('INVALID','La última copia no coincide con el historial.');
 return {snapshot,history,skipped:data.skipped};
}
