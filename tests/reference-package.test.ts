import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {BlobReader,TextWriter,ZipReader,type FileEntry} from '@zip.js/zip.js/index-native.js';
import {applyCommand,emptyBrief,makeState} from '../apps/desktop/src/local/core.ts';
import {makeReferencePackage,referenceAvailability,referenceFiles} from '../apps/desktop/src/local/reference-package.ts';

const time='2026-12-15T03:00:00.000Z',id='local-12345678-1234-1234-1234-123456789012';
const brief={...emptyBrief,name:'Catálogo <de prueba>',idea:'No exportar esta idea',audience:'No exportar este público',
 requirements:'Mostrar catálogo.\nEjemplo literal: <img src="https://example.invalid/a">\nNota no confirmada'};
const start=()=>applyCommand(makeState(),{type:'project.create',expected:0,id,time,brief});
const approve=()=>applyCommand(start().state,{type:'spec.confirm',id,time,expected:1,lines:[1,2]});
const ready=()=>applyCommand(approve().state,{type:'policy.save',id,time,expected:1,expectedSerial:0,mappings:[]});

test('impide exportar una revisión incompleta, obsoleta o no Web',async()=>{
 await assert.rejects(referenceFiles(start().project!),/Confirma los requisitos/);
 await assert.rejects(referenceFiles(approve().project!),/Revisa la política/);
 const {project,state}=ready();
 assert.equal(referenceAvailability(project!),null);
 await assert.rejects(referenceFiles({...project!,brief:{...brief,platform:'Móvil'}}),/solo para proyectos Web/);
 const updated=applyCommand(state,{type:'project.update',id,time,expected:1,brief:{...brief,name:'Actualizado'}});
 await assert.rejects(referenceFiles(updated.project!),/Confirma los requisitos/);
});

test('empaqueta únicamente los requisitos seleccionados como texto y verifica las huellas',async()=>{
 const files=await referenceFiles(ready().project!);
 assert.deepEqual(files.map(f=>f.name),['index.html','LEEME.txt','politica.json','manifest.json']);
 const page=files[0].content;
 assert.match(page,/Catálogo &lt;de prueba&gt;/);
 assert.match(page,/&lt;img src=&quot;https:\/\/example.invalid\/a&quot;&gt;/);
 assert.match(page,/default-src 'none'/);
 for(const bad of ['<img','<script','<iframe','Nota no confirmada',brief.idea,brief.audience])assert.ok(!page.includes(bad));
 const manifest=JSON.parse(files[3].content);
 assert.deepEqual(manifest.requirements.map((row:{definitionLine:number})=>row.definitionLine),[1,2]);
 assert.equal(manifest.revision,1);assert.equal(manifest.policyReview,1);
 for(const [i,file] of files.slice(0,-1).entries()){
  assert.equal(manifest.files[i].path,file.name);
  assert.equal(manifest.files[i].bytes,Buffer.byteLength(file.content));
  assert.equal(manifest.files[i].sha256,createHash('sha256').update(file.content).digest('hex'));
 }
});

test('el ZIP es reproducible y los cuatro archivos se pueden extraer',async()=>{
 const project=ready().project!;
 const a=await makeReferencePackage(project),b=await makeReferencePackage(project);
 assert.deepEqual(Buffer.from(await a.arrayBuffer()),Buffer.from(await b.arrayBuffer()));
 const reader=new ZipReader(new BlobReader(a));
 const entries=await reader.getEntries();
 assert.deepEqual(entries.map(entry=>entry.filename),['index.html','LEEME.txt','politica.json','manifest.json']);
 const html=await (entries[0] as FileEntry).getData(new TextWriter(),{checkSignature:true,useWebWorkers:false});
 assert.match(html,/input type="checkbox"/);
 await reader.close();
});
