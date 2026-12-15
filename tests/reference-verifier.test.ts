import test from 'node:test';
import assert from 'node:assert/strict';
import {BlobWriter,TextReader,ZipWriter} from '@zip.js/zip.js/index-native.js';
import {applyCommand,emptyBrief,makeState} from '../apps/desktop/src/local/core.ts';
import {makeReferencePackage,referenceFiles,sha256Hex} from '../apps/desktop/src/local/reference-package.ts';
import {maxReferenceZipBytes,verifyReferencePackage} from '../apps/desktop/src/local/reference-verifier.ts';

const time='2026-12-15T05:15:00.000Z',id='local-12345678-1234-1234-1234-123456789012';
function project(){
 const created=applyCommand(makeState(),{type:'project.create',expected:0,id,time,brief:{...emptyBrief,name:'Catálogo',idea:'Consulta',audience:'Tienda',requirements:'Ver los productos.\nVer ofertas.'}});
 const approved=applyCommand(created.state,{type:'spec.confirm',id,time,expected:1,lines:[1,2]});
 return applyCommand(approved.state,{type:'policy.save',id,time,expected:1,expectedSerial:0,mappings:[]}).project!;
}
async function pack(files:{name:string;content:string}[]){
 const zip=new ZipWriter(new BlobWriter('application/zip'));
 for(const row of files)await zip.add(row.name,new TextReader(row.content),{level:0,useWebWorkers:false});
 return zip.close();
}
test('lee la salida de FábricaTech y devuelve solo metadatos del control',async()=>{
 const result=await verifyReferencePackage(await makeReferencePackage(project()));
 assert.deepEqual(result,{revision:1,requirements:2,files:3});
});
test('rechaza contenido editado aun si su tamaño no cambia',async()=>{
 const files=await referenceFiles(project());
 files[0].content=files[0].content.replace('Ver ofertas.','Ver precios.');
 const edited=await pack(files);
 await assert.rejects(verifyReferencePackage(edited),/huella de index.html no coincide/);
});
test('rechaza ZIP incompleto, formato ajeno, versión desconocida y exceso de tamaño',async()=>{
 const files=await referenceFiles(project());
 await assert.rejects(verifyReferencePackage(await pack(files.slice(0,3))),/compatible/);
 await assert.rejects(verifyReferencePackage(await pack([...files,{name:'notas.txt',content:'Nota de prueba.'}])),/compatible/);
 await assert.rejects(verifyReferencePackage(new Blob(['texto que no es un archivo ZIP'])),/No se pudo leer/);
 await assert.rejects(verifyReferencePackage(new Blob([new Uint8Array(maxReferenceZipBytes+1)])),/límite de 128 KB/);
 const manifest=JSON.parse(files[3].content);
 manifest.recipe.version=2;
 files[3].content=JSON.stringify(manifest);
 await assert.rejects(verifyReferencePackage(await pack(files)),/versión.*no es compatible/);
});
test('comprueba que la política corresponda a la revisión que declara el manifiesto',async()=>{
 const files=await referenceFiles(project());
 const policy=JSON.parse(files[2].content);
 policy.revision=2;
 files[2].content=JSON.stringify(policy);
 const bytes=new TextEncoder().encode(files[2].content);
 const manifest=JSON.parse(files[3].content);
 manifest.files[2]={path:'politica.json',bytes:bytes.length,sha256:await sha256Hex(bytes)};
 files[3].content=JSON.stringify(manifest);
 await assert.rejects(verifyReferencePackage(await pack(files)),/registro de política no corresponde/);
});
