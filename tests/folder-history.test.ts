import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {applyCommand,emptyBrief,makeState,readState,type Command} from '../apps/desktop/src/local/core.ts';
import {parseNativeFolderPreview} from '../apps/desktop/src/local/native-folder-preview.ts';
const id='local-12345678-1234-1234-1234-123456789012';
const savedAt='2026-12-14T16:00:00.000Z';
const brief={...emptyBrief,name:'Proyecto carpeta',idea:'Registro',audience:'Usuarios',requirements:'Consulta'};
const command={type:'project.openFolder',id,revision:3,brief,time:savedAt,history:[{revision:1,savedAt},{revision:3,savedAt}]} satisfies Command;

test('recupera identidad e historial desde cero y conserva el borrador',()=>{
 const initial=makeState();
 initial.draft.brief.name='Trabajo aparte';
 const opened=applyCommand(initial,command);
 const saved=readState(opened.state);
 assert.equal(saved.projects[0].id,id);
 assert.equal(saved.projects[0].revision,3);
 assert.deepEqual(saved.projects[0].folderHistory,command.history);
 assert.equal(saved.draft.brief.name,'Trabajo aparte');
 const updated=applyCommand(saved,{type:'project.update',id,expected:3,time:savedAt,brief:{...brief,requirements:'Cambio posterior'}});
 assert.equal(updated.project?.revision,4);
 assert.deepEqual(updated.project?.folderHistory,command.history);
 assert.throws(()=>applyCommand(updated.state,command),/versión distinta/);
});
test('rechaza un historial desordenado, posterior o sin la última copia',()=>{
 for(const history of [[{revision:1,savedAt}],[{revision:3,savedAt},{revision:1,savedAt}],[{revision:4,savedAt}],[{revision:3,savedAt:'2026-02-31T16:00:00.000Z'}]]){
  assert.throws(()=>applyCommand(makeState(),{...command,history}),/historial/);
 }
 const opened=applyCommand(makeState(),command);
 assert.throws(()=>applyCommand(opened.state,{...command,brief:{...brief,requirements:'Distinto'}}),/No se reemplazó/);
});

test('interpreta la copia de la prueba Windows y distingue su cancelación',async()=>{
 const latestRaw=readFileSync(new URL('./fixtures/native-snapshot.json',import.meta.url),'utf8');
 const entries=[{revision:4,savedAt:'2026-12-13T21:00:00.000Z'}];
 const preview=await parseNativeFolderPreview({latestRaw,entries,skipped:0});
 assert.equal(preview?.snapshot.brief.name,'Tienda vecinal');
 assert.equal(preview?.snapshot.sourceRevision,4);
 assert.deepEqual(preview?.history,entries);
 assert.equal(await parseNativeFolderPreview(null),null);
});

test('rechaza un puente incoherente aun si la copia nativa tiene una huella válida',async()=>{
 const latestRaw=readFileSync(new URL('./fixtures/native-snapshot.json',import.meta.url),'utf8');
 const entries=[{revision:4,savedAt}];
 await assert.rejects(parseNativeFolderPreview({latestRaw,entries,skipped:0}),/no coincide con el historial/);
 await assert.rejects(parseNativeFolderPreview({latest_raw:latestRaw,entries,skipped:0}),/No se pudo verificar/);
});
