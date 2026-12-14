import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyBrief,type LocalProject} from '../apps/desktop/src/local/core.ts';
import {compareSnapshot,makeSnapshot,parseSnapshot,snapshotLimit} from '../apps/desktop/src/local/snapshots.ts';
const time='2026-12-13T21:00:00.000Z';
const project:LocalProject={schema:1,id:'local-12345678-1234-1234-1234-123456789012',createdAt:time,updatedAt:time,revision:3,brief:{...emptyBrief,name:'Comercio',idea:'Inventario',audience:'Dueño',requirements:'Ver productos'}};
test('una copia preserva los datos y revisión original',async()=>{
 const out=await parseSnapshot(await makeSnapshot(project,time));
 assert.deepEqual(out.brief,project.brief);assert.equal(out.sourceRevision,3);
});
test('se rechaza una copia alterada, inválida o demasiado grande',async()=>{
 const raw=await makeSnapshot(project,time);
 await assert.rejects(parseSnapshot(raw.replace('Inventario','Otro texto')),/integridad/);
 await assert.rejects(parseSnapshot('{'),/formato válido/);
 await assert.rejects(parseSnapshot('x'.repeat(snapshotLimit+1)),/demasiado grande/);
});

test('compara solo por identificador y no por nombre ni número de revisión',async()=>{
 const snapshot=await parseSnapshot(await makeSnapshot(project,time));
 const another={...project,id:'local-87654321-1234-1234-1234-123456789012'};
 assert.equal(compareSnapshot(snapshot,[another]),null);
 assert.deepEqual(compareSnapshot(snapshot,[{...project,revision:9}]),{currentRevision:9,changes:[]});
 const changed={...project,brief:{...project.brief,name:'Comercio v2',platform:'Móvil' as const,requirements:'Ver productos y precios'}};
 assert.deepEqual(compareSnapshot(snapshot,[another,changed]),{currentRevision:3,changes:[
  {field:'name',current:'Comercio v2',copy:'Comercio'},
  {field:'requirements',current:'Ver productos y precios',copy:'Ver productos'},
  {field:'platform',current:'Móvil',copy:'Web'}
 ]});
 assert.equal(project.brief.requirements,'Ver productos');
 assert.equal(snapshot.brief.requirements,'Ver productos');
});

test('respaldo con procedencia mantiene la edición y compara el origen por valor',async()=>{
 const requirementsOrigin={name:'catalogo.md',sha256:'a'.repeat(64)};
 const imported={...project,brief:{...project.brief,requirementsOrigin}};
 const raw=await makeSnapshot(imported,time);
 const copy=await parseSnapshot(raw);
 assert.deepEqual(copy.brief.requirementsOrigin,requirementsOrigin);
 assert.deepEqual(compareSnapshot(copy,[imported])?.changes,[]);
 assert.equal(compareSnapshot(copy,[project])?.changes[0]?.field,'requirementsOrigin');
 await assert.rejects(parseSnapshot(raw.replace('catalogo.md','otro.md')),/integridad/);
 await assert.rejects(makeSnapshot({...imported,brief:{...imported.brief,requirementsOrigin:{...requirementsOrigin,name:'../catalogo.md'}}},time),/origen/);
});
