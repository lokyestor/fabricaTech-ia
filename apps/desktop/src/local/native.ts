import {parseDefinitionClonePreview,parseDefinitionCopyComparison} from './definition-clone';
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

export const nativeFolderLinked=(projectId:string)=>invoke<boolean>('workspace_link_status',{projectId});
export const unlinkNativeFolder=(projectId:string)=>invoke<void>('workspace_unlink_folder',{projectId});
export async function linkNativeFolder(project:LocalProject){
 const raw=await makeSnapshot(project,new Date().toISOString());
 return invoke<boolean|null>('workspace_link_folder',{projectId:project.id,raw});
}
export async function relinkNativeDefinitionFolder(projectId:string){
 const result=await invoke<unknown>('workspace_relink_definition_folder',{projectId});
 if(result!==true&&result!==null)throw new LocalFailure('INVALID','No pude verificar el cambio de carpeta.');
 return result;
}
export async function saveLinkedRevision(project:LocalProject){
 const raw=await makeSnapshot(project,new Date().toISOString());
 return invoke<boolean|null>('workspace_save_linked_revision',{projectId:project.id,raw});
}

export const nativeCodeFolderStatus=(projectId:string)=>invoke<boolean>('workspace_code_status',{projectId});
export const createNativeCodeFolder=(projectId:string)=>invoke<boolean|null>('workspace_create_code_folder',{projectId});

async function checkpointId(command:string,projectId:string){
 const result=await invoke<unknown>(command,{projectId});
 if(result===null)return null;
 if(typeof result!=='string'||!/^[0-9a-f]{64}$/.test(result))
  throw new LocalFailure('INVALID','No se pudo verificar el identificador del punto de control.');
 return result;
}
export const inspectNativeCheckpoint=(projectId:string)=>checkpointId('workspace_inspect_checkpoint',projectId);
export const createNativeCheckpoint=(projectId:string)=>checkpointId('workspace_create_checkpoint',projectId);
export async function recoverNativeCheckpoint(projectId:string){
 const result=await invoke<unknown>('workspace_recover_checkpoint',{projectId});
 if(typeof result!=='boolean')throw new LocalFailure('INVALID','No pude confirmar que se guardó la copia.');
 return result;
}

export type WebVersion={revision:number;commit:string;htmlSha256:string};
const webHash=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
function parseWebVersion(value:unknown):WebVersion{
 const row=value as Partial<WebVersion>|null;
 if(!row||typeof row.revision!=='number'||!Number.isSafeInteger(row.revision)||row.revision<1
  ||!webHash(row.commit)||!webHash(row.htmlSha256))
  throw new LocalFailure('INVALID','No pude verificar la versión Web.');
 return {revision:row.revision,commit:row.commit,htmlSha256:row.htmlSha256};
}
export async function listNativeWebVersions(projectId:string){
 const result=await invoke<unknown>('workspace_list_web_versions',{projectId});
 if(!Array.isArray(result)||result.length>24)throw new LocalFailure('INVALID','No pude verificar el historial Web.');
 const rows=result.map(parseWebVersion);
 if(rows.some((row,i)=>i>0&&row.revision<=rows[i-1].revision))
  throw new LocalFailure('INVALID','El historial Web no está ordenado.');
 return rows;
}
export async function saveNativeWebVersion(projectId:string,revision:number,raw:string,lines:number[]){
 const result=await invoke<unknown>('workspace_save_web_version',{projectId,revision,raw,lines});
 if(result===null)return null;
 const row=parseWebVersion(result);
 if(row.revision!==revision)throw new LocalFailure('INVALID','La versión Web guardada no coincide con la revisión elegida.');
 return row;
}
export async function recoverNativeWebVersion(projectId:string,version:WebVersion){
 const result=await invoke<unknown>('workspace_recover_web_version',{projectId,revision:version.revision,commit:version.commit});
 if(result===null)return null;
 if(result!==`web-recuperada-r${version.revision}.html`)
  throw new LocalFailure('INVALID','No pude verificar el nombre de la copia.');
 return result;
}


export const saveNativeCatalogMirror=(projectId:string,raw:string)=>
 invoke<boolean|null>('workspace_save_catalog_mirror',{projectId,raw});


export const readNativeCatalogMirror=(projectId:string)=>
 invoke<string|null>('workspace_read_catalog_mirror',{projectId});


export async function previewNativeDefinitionClone(projectId:string){
 return parseDefinitionClonePreview(await invoke<unknown>('workspace_preview_definition_clone',{projectId}));
}

export async function saveNativeDefinitionClone(projectId:string,inventorySha256:string){
 const saved=parseDefinitionClonePreview(await invoke<unknown>('workspace_save_definition_clone',{projectId,inventorySha256}));
 if(saved&&saved.inventorySha256!==inventorySha256)
  throw new LocalFailure('INVALID','La huella devuelta no coincide con la vista previa. Revisa la carpeta antes de reintentar.');
 return saved;
}

export async function compareNativeDefinitionCopy(projectId:string){
 return parseDefinitionCopyComparison(await invoke<unknown>('workspace_compare_definition_copy',{projectId}));
}

export async function copyLinkedCatalogBackups(projectId:string){
 const result=await invoke<unknown>('workspace_copy_catalog_backups',{projectId});
 if(result===null)return null;
 if(typeof result!=='number'||!Number.isSafeInteger(result)||result<1||result>10)
  throw new LocalFailure('INVALID','No pude comprobar cuántos respaldos se copiaron.');
 return result;
}
