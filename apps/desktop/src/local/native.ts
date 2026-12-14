import {invoke,isTauri} from '@tauri-apps/api/core';
import type {LocalProject} from './core';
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
