import test from 'node:test';
import assert from 'node:assert/strict';
import {BlobWriter,TextReader,ZipWriter} from '@zip.js/zip.js/index-native.js';
import {createCatalogReceipt} from '../apps/desktop/src/local/catalog-receipt.ts';
import {makeCatalogPackage,verifyCatalogPackage} from '../apps/desktop/src/local/catalog-package.ts';
import {sha256Hex} from '../apps/desktop/src/local/reference-package.ts';

const html='<p>Catálogo de prueba</p>';
const bytes=new TextEncoder().encode(html);
const receipt=createCatalogReceipt(2,'REQ-R2-L1',await sha256Hex(bytes));

async function zipWith(rows:readonly [string,string][]){
 const writer=new ZipWriter(new BlobWriter('application/zip'));
 for(const [name,content] of rows)await writer.add(name,new TextReader(content),{level:0,useWebWorkers:false});
 return writer.close();
}
test('el ZIP del catálogo conserva los bytes de la salida y su ficha',async()=>{
 const first=await makeCatalogPackage(bytes,receipt),second=await makeCatalogPackage(bytes,receipt);
 assert.deepEqual(await verifyCatalogPackage(first),receipt);
 assert.deepEqual(await first.arrayBuffer(),await second.arrayBuffer());
});
test('rechaza un HTML editado aunque el archivo ZIP siga siendo válido',async()=>{
 const edited=await zipWith([['catalogo.html',html.replace('prueba','modelo')],['ficha.json',JSON.stringify(receipt)]]);
 await assert.rejects(verifyCatalogPackage(edited),/no coincide/);
});
test('rechaza archivos extra, nombres distintos, ficha inválida y exceso de tamaño',async()=>{
 const valid:[string,string][]=[['catalogo.html',html],['ficha.json',JSON.stringify(receipt)]];
 for(const rows of [[...valid,['notas.txt','otra cosa'] as [string,string]],valid.slice(0,1),[['otro.html',html],valid[1]] as [string,string][],
   [valid[0],['ficha.json','{}']] as [string,string][]]){
  await assert.rejects(verifyCatalogPackage(await zipWith(rows)));
 }
 await assert.rejects(verifyCatalogPackage(new Blob([new Uint8Array(150*1024)])),/tamaño/);
});
