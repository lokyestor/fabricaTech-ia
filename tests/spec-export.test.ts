import test from 'node:test';
import assert from 'node:assert/strict';
import {applyCommand,emptyBrief,makeState} from '../apps/desktop/src/local/core.ts';
import {requirementsHash} from '../apps/desktop/src/local/requirements-import.ts';
import {buildSpecExport} from '../apps/desktop/src/local/spec-export.ts';

const id='local-12345678-1234-1234-1234-123456789012',time='2026-12-15T04:15:00.000Z';
const base={...emptyBrief,name:'Catálogo',idea:'Inventario',audience:'Tienda',requirements:'Mostrar productos'};
async function setup(){
 const requirements='Título\r\n\r\n  Mostrar catálogo\r\nMostrar precio  ';
 const requirementsOrigin={name:'ficticio.docx',sha256:await requirementsHash('Título\n\n  Mostrar catálogo\nMostrar precio')};
 const project=applyCommand(makeState(),{type:'project.create',id,time,expected:0,brief:{...base,requirements,requirementsOrigin}});
 return applyCommand(project.state,{type:'spec.confirm',id,time,expected:1,lines:[3,4]});
}

test('verifica la huella normalizada completa y cita líneas del texto extraído',async()=>{
 const project=(await setup()).project!;
 const result=(await buildSpecExport(project))!;
 assert.equal(result.originIntegrity,'matches-extracted-text');
 assert.equal(result.importReference?.name,'ficticio.docx');
 assert.deepEqual(result.requirements.map(r=>r.source),[{kind:'extracted-text',line:3},{kind:'extracted-text',line:4}]);
 assert.equal(result.requirements[0].text,'Mostrar catálogo');
});

test('editar incluso una línea no seleccionada invalida la atribución al documento',async()=>{
 const {state,project}=await setup();
 const revised=applyCommand(state,{type:'project.update',id,time,expected:1,brief:{...project!.brief,requirements:project!.brief.requirements.replace('Título','Título nuevo')}});
 assert.equal(await buildSpecExport(revised.project!),null);
 const confirmed=applyCommand(revised.state,{type:'spec.confirm',id,time,expected:2,lines:[3]});
 const result=(await buildSpecExport(confirmed.project!))!;
 assert.equal(result.originIntegrity,'definition-edited');
 assert.equal(result.importReference?.name,'ficticio.docx');
 assert.deepEqual(result.requirements[0].source,{kind:'saved-definition',line:3});
});

test('una ficha escrita a mano solo cita la línea guardada',async()=>{
 const project=applyCommand(makeState(),{type:'project.create',id,time,expected:0,brief:base});
 const approved=applyCommand(project.state,{type:'spec.confirm',id,time,expected:1,lines:[1]});
 const result=(await buildSpecExport(approved.project!))!;
 assert.equal(result.originIntegrity,'no-reference');
 assert.equal(result.importReference,undefined);
 assert.deepEqual(result.requirements[0].source,{kind:'saved-definition',line:1});
});

test('exporta categorías explícitas con su identificador y una huella comprobable',async()=>{
 const project=applyCommand(makeState(),{type:'project.create',id,time,expected:0,brief:base});
 const confirm={type:'spec.confirm',id,time,expected:1,lines:[1]} as const;
 assert.throws(()=>applyCommand(project.state,{...confirm,lines:[1],classifications:[{line:2,kind:'feature'}]}),/seleccionados/);
 const approved=applyCommand(project.state,{...confirm,lines:[1],classifications:[{line:1,kind:'feature'}]});
 const result=(await buildSpecExport(approved.project!))!;
 const {integrity,...payload}=result;
 assert.deepEqual(payload.canonical,{schema:1,target:'web',requirements:[{id:'REQ-R1-L1',origin:'explicit',category:'feature'}]});
 const digest=(await import('node:crypto')).createHash('sha256');
 assert.equal(integrity.sha256,digest.update(JSON.stringify(payload),'utf8').digest('hex'));
});
