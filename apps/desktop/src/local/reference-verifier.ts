import type {FileEntry} from '@zip.js/zip.js/index-native.js';
import {LocalFailure} from './core.ts';
import {referenceContentNames,referenceRecipe,sha256Hex} from './reference-package.ts';
import {maxSpecRows} from './spec.ts';

export const maxReferenceZipBytes=128*1024;
const manifestName='manifest.json';
const allowedNames=new Set<string>([...referenceContentNames,manifestName]);
const invalid=(message='El archivo no es un ZIP de referencia compatible de FábricaTech.')=>new LocalFailure('INVALID',message);
const record=(value:unknown):Record<string,unknown>=>{
 if(value===null||typeof value!=='object'||Array.isArray(value))throw invalid();
 return value as Record<string,unknown>;
};
const positive=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;

export async function readStored(entry:FileEntry,limit:number){
 if(!positive(entry.uncompressedSize)||entry.uncompressedSize>limit)throw new Error('Tamaño de entrada no válido.');
 const output=new Uint8Array(entry.uncompressedSize);
 let offset=0;
 await entry.getData(new WritableStream<Uint8Array>({write(chunk){
  if(offset+chunk.byteLength>output.length)throw new Error('Tamaño de entrada no válido.');
  output.set(chunk,offset);offset+=chunk.byteLength;
 }}),{checkSignature:true,useWebWorkers:false,signal:AbortSignal.timeout(4000)});
 if(offset!==output.length)throw new Error('Tamaño de entrada no válido.');
 return output;
}
function readJson(bytes:Uint8Array){return record(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));}

function parseManifest(bytes:Uint8Array){
 const value=readJson(bytes);
 if(value.kind!=='fabricatech.reference.package'||value.schema!==1||typeof value.projectId!=='string'||!/^local-[a-f0-9-]{36}$/.test(value.projectId)
  ||!positive(value.revision)||!positive(value.policyReview))throw invalid();
 const recipe=record(value.recipe);
 if(recipe.id!==referenceRecipe.id||recipe.version!==referenceRecipe.version)throw invalid('La versión de esta receta de referencia no es compatible.');
 if(!Array.isArray(value.requirements)||!value.requirements.length||value.requirements.length>maxSpecRows)throw invalid();
 let lastLine=0;
 for(const item of value.requirements){
  const row=record(item);
  if(!positive(row.definitionLine)||row.definitionLine>8000||row.definitionLine<=lastLine
   ||row.id!=='REQ-R'+value.revision+'-L'+row.definitionLine)throw invalid();
  lastLine=row.definitionLine;
 }
 if(!Array.isArray(value.files)||value.files.length!==referenceContentNames.length)throw invalid();
 const entries=new Map<string,{bytes:number;sha256:string}>();
 for(const item of value.files){
  const row=record(item);
  if(typeof row.path!=='string'||!referenceContentNames.some(name=>name===row.path)||entries.has(row.path)
   ||!positive(row.bytes)||row.bytes>maxReferenceZipBytes||typeof row.sha256!=='string'||!/^[a-f0-9]{64}$/.test(row.sha256))throw invalid();
  entries.set(row.path,{bytes:row.bytes,sha256:row.sha256});
 }
 return {projectId:value.projectId,revision:value.revision,policyReview:value.policyReview,requirements:value.requirements.length,entries};
}

export async function verifyReferencePackage(file:Blob){
 if(!positive(file.size)||file.size>maxReferenceZipBytes)throw invalid('El ZIP de referencia está vacío o supera el límite de 128 KB.');
 const {BlobReader,ZipReader}=await import('@zip.js/zip.js/index-native.js');
 const reader=new ZipReader(new BlobReader(file));
 try{
  const entries=new Map<string,FileEntry>();
  for await(const entry of reader.getEntriesGenerator()){
   // La receta exporta archivos sin compresión; no se aceptan otros formatos de entrada.
   if(entry.directory||entry.encrypted||!allowedNames.has(entry.filename)||entries.has(entry.filename)
    ||entry.compressionMethod!==0||entry.compressedSize!==entry.uncompressedSize||entry.uncompressedSize>file.size)throw invalid();
   entries.set(entry.filename,entry);
  }
  if(entries.size!==allowedNames.size)throw invalid();
  const manifest=parseManifest(await readStored(entries.get(manifestName)!,32*1024));
  for(const name of referenceContentNames){
   const entry=entries.get(name)!,expected=manifest.entries.get(name)!;
   if(entry.uncompressedSize!==expected.bytes)throw invalid('El tamaño de '+name+' no coincide con el manifiesto.');
   const data=await readStored(entry,file.size);
   if(await sha256Hex(data)!==expected.sha256)throw invalid('La huella de '+name+' no coincide con el manifiesto.');
   if(name==='politica.json'){
    const policy=readJson(data);
    if(policy.kind!=='fabricatech.local-policy.evidence'||policy.schema!==1||policy.projectId!==manifest.projectId
      ||policy.revision!==manifest.revision||policy.review!==manifest.policyReview)throw invalid('El registro de política no corresponde al proyecto y la revisión del manifiesto.');
   }
  }
  return {revision:manifest.revision,requirements:manifest.requirements,files:referenceContentNames.length};
 }catch(error){
  if(error instanceof LocalFailure)throw error;
  throw invalid('No se pudo leer el ZIP o comprobar su integridad.');
 }finally{await reader.close().catch(()=>undefined);}
}
