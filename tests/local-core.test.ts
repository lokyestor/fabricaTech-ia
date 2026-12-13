import test from 'node:test';
import assert from 'node:assert/strict';
import {applyCommand,emptyBrief,LocalFailure,makeState,readState} from '../apps/desktop/src/local/core.ts';
const id='local-12345678-1234-1234-1234-123456789012';
const time='2026-12-13T21:00:00.000Z';
const brief={...emptyBrief,name:'Mi proyecto',idea:'Inventario',audience:'Tienda',requirements:'Consultar productos'};
const creates=(s=makeState())=>applyCommand(s,{type:'project.create',expected:s.draft.revision,id,time,brief});
const fails=(code:string)=>(x:unknown)=>x instanceof LocalFailure&&x.code===code;
test('un borrador parcial no aparece como proyecto y conserva revisión',()=>{
 const s=applyCommand(makeState(),{type:'draft.save',expected:0,brief:{...emptyBrief,name:' Borrador '}}).state;
 assert.equal(s.draft.brief.name,'Borrador');assert.equal(s.draft.revision,1);assert.deepEqual(s.projects,[]);
 assert.throws(()=>applyCommand(s,{type:'draft.save',expected:0,brief:emptyBrief}),fails('CONFLICT'));
});
test('crear guarda los datos y reemplaza el borrador en una sola operación',()=>{
 const out=creates();assert.equal(out.project?.revision,1);assert.deepEqual(out.project?.brief,brief);
 assert.equal(out.state.projects.length,1);assert.deepEqual(out.state.draft.brief,emptyBrief);assert.equal(out.state.draft.revision,1);
 assert.deepEqual(readState(structuredClone(out.state)),out.state);
});
test('editar protege los cambios hechos en otra pestaña',()=>{
 const {state}=creates();
 const edited=applyCommand(state,{type:'project.update',expected:1,id,time,brief:{...brief,name:'Nuevo nombre'}});
 assert.equal(edited.project?.revision,2);
 assert.throws(()=>applyCommand(edited.state,{type:'project.update',expected:1,id,time,brief}),fails('CONFLICT'));
 assert.equal(edited.state.projects[0].brief.name,'Nuevo nombre');
});
test('un proyecto incompleto no se guarda ni altera el original',()=>{
 const s=makeState();assert.throws(()=>applyCommand(s,{type:'project.create',expected:0,id,time,brief:emptyBrief}),fails('INVALID'));assert.deepEqual(s,makeState());
});
test('no se reemplazan registros incompatibles ni se guardan campos extra',()=>{
 assert.throws(()=>readState({schema:2}),fails('CORRUPT'));
 const out=applyCommand(makeState(),{type:'draft.save',expected:0,brief:{...brief,privateKey:'no guardar'} as typeof brief});
 assert.equal('privateKey' in out.state.draft.brief,false);
});
test('recuperar una copia no borra ni consume el borrador actual',()=>{
 const state=applyCommand(makeState(),{type:'draft.save',expected:0,brief:{...emptyBrief,name:'Mi borrador aún abierto'}}).state;
 const restored=applyCommand(state,{type:'project.import',brief,id,time});
 assert.deepEqual(restored.state.draft,state.draft);assert.equal(restored.state.projects.length,1);
});
