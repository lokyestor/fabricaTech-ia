import test from 'node:test';
import assert from 'node:assert/strict';
import {applyCommand,emptyBrief,makeState,readState} from '../apps/desktop/src/local/core.ts';
import {currentPolicyReview,localPolicyEvidence,parseMappings} from '../apps/desktop/src/local/policy.ts';
const id='local-12345678-1234-1234-1234-123456789012';
const time='2026-12-15T01:00:00.000Z';
const brief={...emptyBrief,name:'Catálogo',idea:'Consulta',audience:'Tienda',requirements:'No publicar datos\nFiltrar artículos'};
const create=()=>applyCommand(makeState(),{type:'project.create',id,time,expected:0,brief});
const confirm=(s= create().state,revision=1)=>applyCommand(s,{type:'spec.confirm',id,time,expected:revision,lines:[1]});
const save={type:'policy.save',id,time,expected:1,expectedSerial:0,mappings:[{line:1,control:'no-publication'}]} as const;

test('clasifica un requisito confirmado sin exponer contenido ni conceder permisos',()=>{
 assert.throws(()=>applyCommand(create().state,{...save,mappings:[...save.mappings]}),/Confirma los requisitos/);
 const result=applyCommand(confirm().state,{...save,mappings:[...save.mappings]});
 const stored=readState(structuredClone(result.state)).projects[0];
 const evidence=localPolicyEvidence(stored)!;
 assert.equal(evidence.baseline.version,1);
 assert.equal(evidence.mode,'classification-only');
 assert.equal(evidence.controls.length,4);
 assert.ok(evidence.controls.every(row=>row.restriction==='denied'));
 const linked=evidence.controls.find(row=>row.control==='no-publication');
 assert.ok(linked?.classification==='manually-linked');
 assert.equal(linked.requirementId,'REQ-R1-L1');
 assert.equal(JSON.stringify(evidence).includes('No publicar datos'),false);
 assert.ok(!('brief' in evidence));
});

test('permite correcciones y rechaza revisiones obsoletas en otra pestaña',()=>{
 const result=applyCommand(confirm().state,{...save,mappings:[...save.mappings]});
 assert.throws(()=>applyCommand(result.state,{...save,mappings:[]}),/versión más reciente/);
 const correction=applyCommand(result.state,{...save,expectedSerial:1,mappings:[]});
 assert.equal(correction.project?.policyReview?.serial,2);
 assert.equal(applyCommand(correction.state,{...save,expectedSerial:2,mappings:[]}).state,correction.state);
 const changed=applyCommand(correction.state,{type:'project.update',id,time,expected:1,brief:{...brief,name:'Catálogo actualizado'}});
 assert.equal(currentPolicyReview(readState(changed.state).projects[0]),null);
 assert.equal(localPolicyEvidence(confirm(changed.state,2).project!),null);
 assert.equal(applyCommand(confirm(changed.state,2).state,{...save,expected:2,expectedSerial:2,mappings:[]}).project?.policyReview?.revision,2);
});

test('rechaza controles o campos inyectados, referencias no confirmadas y registros inválidos',()=>{
 const s=confirm().state;
 assert.throws(()=>applyCommand(s,{...save,mappings:[{line:2,control:'no-publication'}]}),/referencias no son válidos/);
 for(const shape of [
  [{line:1,control:'allow-publication'}],
  [{line:1,control:'no-publication',allowed:true}],
  [save.mappings[0],save.mappings[0]],
 ])assert.equal(parseMappings(shape,[1]),null);
 const result=applyCommand(s,{...save,mappings:[...save.mappings]});
 const project=result.project!;
 assert.throws(()=>readState({...result.state,projects:[{...project,policyReview:{...project.policyReview,baselineVersion:99}}]}),/no coinciden/);
});

test('la referencia corporativa se guarda aparte y no aparece en el registro',()=>{
 const state=confirm().state;
 const source={name:'modelo.md',sha256:'a'.repeat(64),text:'Referencia corporativa de prueba'};
 const saved=applyCommand(state,{...save,mappings:[],source});
 const p=readState(saved.state).projects[0];
 assert.deepEqual(p.policyReview?.source,source);
 assert.deepEqual(p.brief,state.projects[0].brief);
 assert.deepEqual(p.specReview,state.projects[0].specReview);
 assert.ok(!JSON.stringify(localPolicyEvidence(p)).includes(source.text));
 const removed=applyCommand(saved.state,{...save,expectedSerial:1,mappings:[],source:null});
 assert.equal(removed.project?.policyReview?.source,undefined);
 assert.throws(()=>applyCommand(saved.state,{...save,expectedSerial:1,mappings:[],source:{...source,text:'a\u0000b'}}),/referencia de política no es válida/);
});
