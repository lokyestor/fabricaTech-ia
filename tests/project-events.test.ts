import test from 'node:test';
import assert from 'node:assert/strict';
import {applyCommand,emptyBrief,localProjectStatus,makeState,maxProjectEvents,readState} from '../apps/desktop/src/local/core.ts';
const id='local-12345678-1234-1234-1234-123456789012';
const time='2026-12-14T23:00:00.000Z';
const earlier='2026-12-14T22:59:00.000Z';
const brief={...emptyBrief,name:'Catálogo ficticio',idea:'Catálogo',audience:'Tienda',requirements:'Mostrar productos'};
const start=()=>applyCommand(makeState(),{type:'project.create',id,brief,time,expected:0});
const confirm={type:'spec.confirm',id,time,lines:[1],expected:1} as const;

test('registra solamente operaciones locales confirmadas y no duplica reintentos',()=>{
 const initial=start();
 const approved=applyCommand(initial.state,{...confirm,lines:[1]});
 assert.equal(localProjectStatus(approved.project!),'Requisitos confirmados');
 assert.equal(applyCommand(approved.state,{...confirm,lines:[1]}).state,approved.state);
 const edit={type:'project.update',id,time:earlier,expected:1,brief} as const;
 assert.equal(applyCommand(approved.state,edit).state,approved.state);
 const edited=applyCommand(approved.state,{...edit,brief:{...brief,name:'Catálogo actualizado'}});
 const saved=readState(structuredClone(edited.state)).projects[0];
 assert.equal(localProjectStatus(saved),'Requisitos por reconfirmar');
 assert.deepEqual(saved.events,[
  {kind:'created',revision:1,at:time},
  {kind:'confirmed',revision:1,at:time},
  {kind:'updated',revision:2,at:earlier},
 ]);
 assert.throws(()=>applyCommand(edited.state,{...confirm,lines:[1]}),/más reciente/);
 assert.equal(edited.state.projects[0].events?.length,3);
});

test('una versión anterior conserva su confirmación sin inventar eventos',()=>{
 const approved=applyCommand(start().state,{...confirm,lines:[1]});
 const {events:_,...old}=approved.project!;
 const existing=readState({...approved.state,projects:[old]});
 assert.equal(existing.projects[0].events,undefined);
 assert.equal(localProjectStatus(existing.projects[0]),'Requisitos confirmados');
 const updated=applyCommand(existing,{type:'project.update',id,time,expected:1,brief:{...brief,name:'Nueva versión'}});
 assert.deepEqual(readState(updated.state).projects[0].events,[{kind:'updated',revision:2,at:time}]);
});

test('el historial está acotado y valida el orden lógico sin depender del reloj',()=>{
 let {state}=start();
 for(let revision=1;revision<=maxProjectEvents+5;revision++){
  state=applyCommand(state,{type:'project.update',id,time,expected:revision,brief:{...brief,name:'Catálogo '+revision}}).state;
 }
 const project=readState(state).projects[0];
 assert.equal(project.events?.length,maxProjectEvents);
 assert.equal(project.events?.[0]?.revision,project.revision-maxProjectEvents+1);
 assert.equal(project.events?.at(-1)?.revision,project.revision);
 const events=project.events!;
 for(const invalid of [
  [...events,{kind:'updated',revision:project.revision+1,at:time}],
  [...events.slice(1),events[0]],
  [...events.slice(0,-1),{kind:'confirmed',revision:project.revision,at:time}],
  [...events.slice(0,-1),{...events.at(-1),at:'fecha inválida'}],
 ])assert.throws(()=>readState({...state,projects:[{...project,events:invalid}]}),/no coinciden/);
});

test('la apertura repetida es idempotente y la recuperación no hereda actividad ajena',()=>{
 const open={type:'project.openFolder',id,revision:8,brief,history:[{revision:8,savedAt:earlier}],time} as const;
 const first=applyCommand(makeState(),{...open,history:[...open.history]});
 assert.equal(applyCommand(first.state,{...open,history:[...open.history]}).state,first.state);
 assert.deepEqual(readState(first.state).projects[0].events,[{kind:'opened',revision:8,at:time}]);
 const recovered=applyCommand(first.state,{type:'project.import',id:'local-12345678-1234-1234-1234-123456789013',brief,time});
 assert.deepEqual(recovered.project?.events,[{kind:'restored',revision:1,at:time}]);
});
