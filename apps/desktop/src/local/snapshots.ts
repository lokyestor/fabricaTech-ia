import {LocalFailure,parseBrief,type Brief,type LocalProject} from './core.ts';
export const snapshotLimit=96*1024;
const encoder=new TextEncoder();
const idPattern=/^local-[a-f0-9-]{36}$/;
const snapshotName=/^checkpoint-\d{8}T\d{9}Z-[a-f0-9-]{36}\.json$/;
const kind='fabricatech.project.snapshot';
export type PortableProject={schema:1;sourceId:string;sourceRevision:number;savedAt:string;brief:Brief};
export const briefLabels={name:'Nombre',idea:'Qué quieres crear',audience:'Quién lo usará',requirements:'Qué debe hacer',platform:'Plataforma',requirementsOrigin:'Origen de los requisitos'} as const satisfies Record<keyof Brief,string>;
const briefKeys=Object.keys(briefLabels) as (keyof Brief)[];
export function compareSnapshot(snapshot:PortableProject,projects:readonly LocalProject[]){
 const project=projects.find(item=>item.id===snapshot.sourceId);
 if(!project)return null;
 const value=(brief:Brief,field:keyof Brief)=>{
  if(field!=='requirementsOrigin')return brief[field];
  const origin=brief.requirementsOrigin;
  return origin?origin.name+' · '+origin.sha256:'Sin archivo de origen';
 };
 const changes=briefKeys.map(field=>({field,current:value(project.brief,field),copy:value(snapshot.brief,field)}))
  .filter(change=>change.current!==change.copy);
 return {currentRevision:project.revision,changes};
}
export type SnapshotChoice={name:string;handle:FileSystemFileHandle};
const invalid=(message='La copia no tiene un formato válido.')=>new LocalFailure('INVALID',message);
function isRecord(x:unknown):x is Record<string,unknown>{return typeof x==='object'&&x!==null&&!Array.isArray(x);}
function exactTime(x:unknown):x is string {
 return typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)
 &&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
}
function validatePayload(x:unknown):PortableProject{
 if(!isRecord(x)||x.schema!==1||typeof x.sourceId!=='string'||!idPattern.test(x.sourceId)
  ||typeof x.sourceRevision!=='number'||!Number.isSafeInteger(x.sourceRevision)||x.sourceRevision<1||!exactTime(x.savedAt))throw invalid();
 return {schema:1,sourceId:x.sourceId,sourceRevision:x.sourceRevision,savedAt:x.savedAt,brief:parseBrief(x.brief,true)};
}
async function checksum(s:string){
 const hash=await crypto.subtle.digest('SHA-256',encoder.encode(s));
 return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
}
export async function makeSnapshot(project:LocalProject,time:string):Promise<string>{
 const payload=validatePayload({schema:1,sourceId:project.id,sourceRevision:project.revision,savedAt:time,brief:project.brief});
 const serialized=JSON.stringify(payload);
 return JSON.stringify({kind,payload,sha256:await checksum(serialized)},null,2)+'\n';
}
export async function parseSnapshot(raw:string):Promise<PortableProject>{
 if(raw.length>snapshotLimit||encoder.encode(raw).byteLength>snapshotLimit)throw invalid('La copia es demasiado grande.');
 let data:unknown;try{data=JSON.parse(raw);}catch{throw invalid();}
 if(!isRecord(data)||data.kind!==kind||typeof data.sha256!=='string'||!(/^[a-f0-9]{64}$/).test(data.sha256))throw invalid();
 const payload=validatePayload(data.payload);
 if(JSON.stringify(payload)!==JSON.stringify(data.payload)||await checksum(JSON.stringify(payload))!==data.sha256)throw invalid('La copia no coincide con su comprobación de integridad.');
 return payload;
}
export async function readSnapshotFile(file:File){if(file.size>snapshotLimit)throw invalid('La copia es demasiado grande.');return parseSnapshot(await file.text());}
type Picker=(options:{mode:'read'|'readwrite';id:string})=>Promise<FileSystemDirectoryHandle>;
type DirectoryEntries=FileSystemDirectoryHandle&{entries():AsyncIterable<[string,FileSystemHandle]>};
function picker():Picker|undefined{return (window as unknown as {showDirectoryPicker?:Picker}).showDirectoryPicker;}
export function supportsFolders(){return typeof picker()==='function';}
export async function chooseFolder(mode:'read'|'readwrite'){
 const select=picker();
 if(!select)throw new LocalFailure('UNAVAILABLE','Este navegador no permite elegir carpetas. Usa el archivo JSON.');
 return select.call(window,{mode,id:'fabricatech-project-backup'});
}
export async function saveToFolder(root:FileSystemDirectoryHandle,project:LocalProject){
 const now=new Date().toISOString();
 const raw=await makeSnapshot(project,now);
 const stamp=now.replace(/[-:.]/g,'');
 const name='checkpoint-'+stamp+'-'+crypto.randomUUID()+'.json';
 const folder=await root.getDirectoryHandle('.assembler',{create:true});
 // El nombre es generado y nuevo. No se reemplaza ningún respaldo previo.
 const handle=await folder.getFileHandle(name,{create:true});
 const writer=await handle.createWritable();
 try{await writer.write(raw);await writer.close();}catch(e){try{await writer.abort();}catch{/* el flujo puede haberse cerrado */}throw e;}
 const saved=await readSnapshotFile(await handle.getFile());
 if(saved.sourceId!==project.id||saved.sourceRevision!==project.revision)throw invalid('No se pudo verificar la copia escrita.');
 return name;
}
export async function listFolderSnapshots(root:FileSystemDirectoryHandle):Promise<SnapshotChoice[]>{
 let folder:DirectoryEntries;
 try{folder=await root.getDirectoryHandle('.assembler') as DirectoryEntries;}catch(e){
  if(e instanceof DOMException&&e.name==='NotFoundError')return [];throw e;
 }
 const choices:SnapshotChoice[]=[];
 for await(const [name,handle] of folder.entries())if(handle.kind==='file'&&snapshotName.test(name))choices.push({name,handle:handle as FileSystemFileHandle});
 return choices.sort((a,b)=>b.name.localeCompare(a.name));
}
export async function downloadSnapshot(project:LocalProject){
 const raw=await makeSnapshot(project,new Date().toISOString());
 const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));
 const a=document.createElement('a');
 a.href=url;a.download='FabricaTech-'+project.id+'-r'+project.revision+'.json';a.click();
 setTimeout(()=>URL.revokeObjectURL(url),3000);
}
