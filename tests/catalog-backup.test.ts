import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from "node:fs/promises";
import {makeCatalogBackup,maxCatalogBackupBytes,readCatalogBackup} from '../apps/desktop/src/local/catalog-backup.ts';
import {createCatalogReceipt} from '../apps/desktop/src/local/catalog-receipt.ts';
import {renderCatalogPage} from '../apps/desktop/src/local/catalog-recipe.ts';
import {sha256Hex} from '../apps/desktop/src/local/reference-package.ts';

const projectId='local-12345678-1234-1234-1234-123456789012';
const encoder=new TextEncoder();
const source={name:'Catálogo de prueba',revision:2,requirementId:'REQ-R2-L1'};
const products=['Té verde','Café'];
const sha256=await sha256Hex(encoder.encode(await renderCatalogPage(source,products)));
const versions=[{version:1,name:source.name,products,receipt:createCatalogReceipt(2,source.requirementId,sha256)}];

test('el respaldo portátil preserva solamente los datos necesarios para reconstruir',async()=>{
 const bytes=await makeCatalogBackup(projectId,versions);
 assert.deepEqual(await readCatalogBackup(bytes,projectId),versions);
 const text=new TextDecoder().decode(bytes);
 assert.ok(!text.includes('<!doctype'));
 assert.ok(!text.includes('policyReview'));
 await assert.rejects(readCatalogBackup(bytes,projectId.replace(/2$/,'3')),/otro proyecto/);
 await assert.rejects(readCatalogBackup(new Uint8Array(maxCatalogBackupBytes+1),projectId),/tamaño/);
});
test('rechaza datos modificados incluso con huella de envoltorio recalculada',async()=>{
 const bytes=await makeCatalogBackup(projectId,versions);
 const copy=JSON.parse(new TextDecoder().decode(bytes));
 copy.data.versions[0].products[0]='Pan';
 await assert.rejects(readCatalogBackup(encoder.encode(JSON.stringify(copy)),projectId),/huella/);
 copy.sha256=await sha256Hex(encoder.encode(JSON.stringify(copy.data)));
 await assert.rejects(readCatalogBackup(encoder.encode(JSON.stringify(copy)),projectId),/comprobar el historial/);
});

test('las copias que lee el motor de disco reconstruyen el catálogo exacto',async()=>{
 for(const count of [1,2]){
  const bytes=Uint8Array.from(await readFile(new URL(`./fixtures/catalog-mirror-${count}.json`,import.meta.url)));
  const rows=await readCatalogBackup(bytes,projectId);
  assert.equal(rows.length,count);
  assert.deepEqual(rows.map(row=>row.products),[['Café','Té & limón'],['Fruta 🍐','Pan “integral”']].slice(0,count));
  assert.deepEqual(await makeCatalogBackup(projectId,rows),bytes);
 }
});
