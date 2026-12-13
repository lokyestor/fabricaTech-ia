import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyBrief,type LocalProject} from '../apps/desktop/src/local/core.ts';
import {makeSnapshot,parseSnapshot,snapshotLimit} from '../apps/desktop/src/local/snapshots.ts';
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
