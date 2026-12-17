import {LocalFailure} from './core.ts';
import {readCatalogVersions,rebuildCatalogVersion,type CatalogVersion} from './catalog-history.ts';
import {sha256Hex} from './reference-package.ts';

const kind='fabricatech.catalog-history.v1';
const encoder=new TextEncoder();
export const maxCatalogBackupBytes=256*1024;
type CatalogBackup={projectId:string;versions:CatalogVersion[]};
const invalid=(message='No se pudo verificar el respaldo del catálogo.')=>new LocalFailure('INVALID',message);
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
function payload(projectId:unknown,raw:unknown):CatalogBackup{
 if(typeof projectId!=='string'||projectId.length!==42||!/^local-[a-f0-9-]{36}$/.test(projectId)||
   !Array.isArray(raw)||!raw.length||raw.some(row=>!object(row)||Object.keys(row).length!==4))throw invalid();
 return {projectId,versions:readCatalogVersions(raw)};
}
async function verifyVersions(data:CatalogBackup){
 for(const row of data.versions)await rebuildCatalogVersion(row);
}
export async function makeCatalogBackup(projectId:string,versions:CatalogVersion[]){
 const data=payload(projectId,versions);
 await verifyVersions(data);
 const sha256=await sha256Hex(encoder.encode(JSON.stringify(data)));
 const bytes=encoder.encode(JSON.stringify({kind,data,sha256})+'\n');
 if(bytes.length>maxCatalogBackupBytes)throw invalid('El respaldo supera el tamaño permitido.');
 return bytes;
}
export async function readCatalogBackup(bytes:Uint8Array<ArrayBuffer>,expectedProjectId:string){
 if(!bytes.length||bytes.length>maxCatalogBackupBytes)throw invalid('El archivo está vacío o supera el tamaño permitido.');
 try{
  const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if(!object(value)||Object.keys(value).length!==3||value.kind!==kind||!object(value.data)||Object.keys(value.data).length!==2||
    typeof value.sha256!=='string'||value.sha256.length!==64||!/^[a-f0-9]+$/.test(value.sha256))throw invalid();
  const data=payload(value.data.projectId,value.data.versions);
  if(await sha256Hex(encoder.encode(JSON.stringify(data)))!==value.sha256)throw invalid('La huella del respaldo no coincide.');
  if(data.projectId!==expectedProjectId)throw invalid('Este respaldo pertenece a otro proyecto.');
  await verifyVersions(data);
  return data.versions;
 }catch(e){if(e instanceof LocalFailure)throw e;throw invalid();}
}
