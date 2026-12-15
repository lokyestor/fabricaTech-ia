import test from 'node:test';
import assert from 'node:assert/strict';
import {applyCommand,emptyBrief,makeState,maxLocalCheckpoints,readState,type LocalState} from '../apps/desktop/src/local/core.ts';
const id='local-12345678-1234-1234-1234-123456789012';
const newId='local-12345678-1234-1234-1234-123456789013';
const time='2026-12-14T21:00:00.000Z';
const brief={...emptyBrief,name:'Catálogo de prueba',idea:'Listar artículos',audience:'Tienda',requirements:'Mostrar productos.'};
const start=()=>applyCommand(makeState(),{type:'project.create',id,brief,time,expected:0}).state;
const edit=(state:LocalState,expected:number,requirements:string)=>applyCommand(state,{type:'project.update',id,expected,time,brief:{...brief,requirements}}).state;
const restore={type:'project.recoverRevision',id,newId,time,expected:2,revision:1} as const;

test('guarda la revisión anterior con el cambio, sin generar copias por reintentos',()=>{
 const original=start();
 assert.equal(edit(original,1,brief.requirements),original);
 const edited=edit(original,1,'Mostrar precios.');
 assert.deepEqual(readState(structuredClone(edited)).projects[0].checkpoints,[{schema:1,revision:1,savedAt:time,brief}]);
 assert.equal(edit(edited,2,'Mostrar precios.'),edited);
 assert.throws(()=>edit(edited,1,'Cambio obsoleto'),/versión más reciente/);
 assert.equal(edited.projects[0].checkpoints?.length,1);
});

test('recupera la definición guardada como otro proyecto, sin tocar borrador o original',()=>{
 const original=applyCommand(start(),{type:'spec.confirm',id,time,expected:1,lines:[1]}).state;
 const state=applyCommand(edit(original,1,'Mostrar precios.'),{type:'draft.save',expected:1,brief:{...emptyBrief,name:'Borrador aparte'}}).state;
 const result=applyCommand(state,restore);
 const saved=readState(result.state);
 assert.deepEqual(saved.projects[1],state.projects[0]);
 assert.deepEqual(saved.draft,state.draft);
 assert.equal(saved.projects[0].id,newId);
 assert.equal(saved.projects[0].revision,1);
 assert.equal(saved.projects[0].brief.name,'Catálogo de prueba (recuperado r1)');
 assert.equal(saved.projects[0].brief.requirements,brief.requirements);
 assert.equal(saved.projects[0].specReview,undefined);
 assert.equal(saved.projects[0].checkpoints,undefined);
 assert.equal(saved.projects[0].folderHistory,undefined);
});

test('acota el historial y no recupera una revisión descartada, ajena o no revisada',()=>{
 let state=start();
 for(let i=1;i<=maxLocalCheckpoints+3;i++)state=edit(state,i,'Requisito '+i);
 const {revision,checkpoints}=readState(state).projects[0];
 assert.equal(checkpoints?.length,maxLocalCheckpoints);
 assert.equal(checkpoints?.[0]?.revision,4);
 assert.throws(()=>applyCommand(state,restore),/versión más reciente/);
 assert.throws(()=>applyCommand(state,{...restore,expected:revision}),/no está disponible/);
 assert.throws(()=>applyCommand(state,{...restore,id:newId,expected:revision,revision:4}),/no existe/);
 assert.throws(()=>applyCommand(state,{...restore,newId:id,expected:revision,revision:4}),/identificador único/);
});

test('el perfil rechaza copias desordenadas, actuales o con definición incompleta',()=>{
 const state=edit(start(),1,'Mostrar precios.');
 const [project]=state.projects;
 const stored=project.checkpoints![0];
 for(const checkpoints of [
  [stored,stored],
  [{...stored,revision:2}],
  [{...stored,brief:emptyBrief}],
 ])assert.throws(()=>readState({...state,projects:[{...project,checkpoints}]}),/no coinciden/);
});
