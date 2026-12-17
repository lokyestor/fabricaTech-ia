import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogReceiptLimit,createCatalogReceipt,readCatalogReceipt} from '../apps/desktop/src/local/catalog-receipt.ts';

const bytes=(x:unknown)=>new TextEncoder().encode(JSON.stringify(x));
const receipt=createCatalogReceipt(2,'REQ-R2-L1','a'.repeat(64));

test('la ficha de catálogo limita los metadatos y conserva su referencia',()=>{
 assert.deepEqual(readCatalogReceipt(bytes(receipt)),receipt);
 assert.deepEqual(Object.keys(receipt),['schema','recipe','revision','requirementId','sha256']);
});
test('la ficha rechaza revisiones ajenas, rutas, campos extra y versiones no admitidas',()=>{
 for(const row of [{revision:3},{requirementId:'REQ-R2-L8001'},{path:'../catalogo.html'},{recipe:'otro'},{schema:2},{sha256:'aaa'},{sha256:receipt.sha256+'\n'},{requirementId:receipt.requirementId+'\n'}]){
  assert.equal(readCatalogReceipt(bytes({...receipt,...row})),null);
 }
 assert.equal(readCatalogReceipt(new Uint8Array(catalogReceiptLimit+1)),null);
 assert.equal(readCatalogReceipt(Uint8Array.of(0xff)),null);
});
