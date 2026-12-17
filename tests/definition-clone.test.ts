import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDefinitionClonePreview,parseDefinitionCopyComparison} from '../apps/desktop/src/local/definition-clone.ts';

const plan={snapshotCount:2,revisionCount:2,latestRevision:4,snapshotBytes:970,
 requiredBytes:1053642,availableBytes:16777216,inventorySha256:'b'.repeat(64)};

test('la vista previa acepta un resumen comprobado o la cancelación sin rutas',()=>{
 assert.deepEqual(parseDefinitionClonePreview(plan),plan);
 assert.equal(parseDefinitionClonePreview(null),null);
});

test('rechaza resúmenes inconsistentes, rutas y huellas inválidas',()=>{
 for(const change of [{revisionCount:3},{latestRevision:1},{snapshotCount:257},
  {availableBytes:plan.requiredBytes-1},{requiredBytes:plan.snapshotBytes},{inventorySha256:'x'.repeat(64)},
  {path:'../ajeno'},{snapshotBytes:Infinity}]){
  assert.throws(()=>parseDefinitionClonePreview({...plan,...change}),/verificar la vista previa/);
 }
});

test('la comparación valida solo datos mínimos y admite divergencia con la misma revisión',()=>{
 const summary={matches:false,linkedRevision:5,copyRevision:5,linkedRevisions:2,copyRevisions:2,catalogStatus:'different'};
 assert.deepEqual(parseDefinitionCopyComparison(summary),summary);
 assert.equal(parseDefinitionCopyComparison(null),null);
 for(const change of [{matches:true,copyRevision:4},{matches:true,copyRevisions:1},
  {linkedRevision:1},{copyRevisions:257},{root:'/ruta-no-permitida'},{matches:'true'},{catalogStatus:'ok'}]){
  assert.throws(()=>parseDefinitionCopyComparison({...summary,...change}),/verificar la comparación/);
 }
});
