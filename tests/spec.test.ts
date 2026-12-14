import test from 'node:test';
import assert from 'node:assert/strict';
import {applyCommand,emptyBrief,makeState,readState} from '../apps/desktop/src/local/core.ts';
import {candidateRequirements,confirmedSpec,maxSpecRows} from '../apps/desktop/src/local/spec.ts';
const id='local-12345678-1234-1234-1234-123456789012';
const time='2026-12-14T05:00:00.000Z';
const brief={...emptyBrief,name:'Tienda',idea:'Ventas',audience:'Cajeras',requirements:'Título\n\nBuscar productos\nMostrar stock'};
function setup(){return applyCommand(makeState(),{type:'project.create',brief,expected:0,id,time});}
test('confirma una selección literal con líneas de origen y conserva la revisión',()=>{
 const {state}=setup();
 assert.deepEqual(candidateRequirements(brief.requirements).map(r=>r.line),[1,3,4]);
 const out=applyCommand(state,{type:'spec.confirm',id,time,expected:1,lines:[3,4]});
 const saved=readState(out.state).projects[0];
 assert.equal(saved.revision,1);
 assert.deepEqual(confirmedSpec(saved)?.requirements,[
  {id:'REQ-R1-L3',text:'Buscar productos',definitionLine:3},
  {id:'REQ-R1-L4',text:'Mostrar stock',definitionLine:4}
 ]);
 assert.equal(applyCommand(out.state,{type:'spec.confirm',id,time,expected:1,lines:[3,4]}).state,out.state);
 assert.throws(()=>applyCommand(out.state,{type:'spec.confirm',id,time,expected:1,lines:[1]}),/ya tiene/);
});
test('un cambio real invalida la confirmación, pero guardar sin cambios no',()=>{
 const {state}=setup();
 const out=applyCommand(state,{type:'spec.confirm',id,time,expected:1,lines:[3]});
 assert.equal(applyCommand(out.state,{type:'project.update',brief,id,time,expected:1}).state,out.state);
 const edit=applyCommand(out.state,{type:'project.update',brief:{...brief,requirements:'Mostrar stock actualizado'},id,time,expected:1});
 assert.equal(edit.project?.specReview?.revision,1);
 assert.equal(confirmedSpec(readState(edit.state).projects[0]),null);
 assert.throws(()=>applyCommand(edit.state,{type:'spec.confirm',id,time,expected:1,lines:[1]}),/más reciente/);
 assert.equal(confirmedSpec(applyCommand(edit.state,{type:'spec.confirm',id,time,expected:2,lines:[1]}).project!)?.revision,2);
});
test('rechaza selecciones incompletas, duplicadas, obsoletas o inexistentes',()=>{
 const {state}=setup();
 for(const lines of [[],[2],[3,3],[4,3],[999]]){
  assert.throws(()=>applyCommand(state,{type:'spec.confirm',id,time,expected:1,lines}),/requisito válido/);
 }
 const edited=applyCommand(state,{type:'project.update',brief:{...brief,requirements:'Función\n'.repeat(maxSpecRows+1)},id,time,expected:1});
 assert.throws(()=>applyCommand(edited.state,{type:'spec.confirm',id,time,expected:2,lines:[1]}),/requisito válido/);
 assert.throws(()=>readState({...state,projects:[{...state.projects[0],specReview:{schema:1,revision:2,confirmedAt:time,lines:[1]}}]}),/no coinciden/);
});
