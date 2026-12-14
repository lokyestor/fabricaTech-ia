import test from 'node:test';
import assert from 'node:assert/strict';
import {maxDocxBytes,readDocxParts} from '../apps/desktop/src/local/docx-text.ts';
import {docxZip,docXml} from './fixtures/docx.ts';
test('abre solo partes XML permitidas de un DOCX',async()=>{
 const bytes=await docxZip();
 const parts=await readDocxParts(new File([Buffer.from(bytes)],'requisitos.docx'));
 assert.equal(parts.document,docXml());
 assert.match(parts.types,/wordprocessingml.document.main\+xml/);
 assert.doesNotMatch(parts.document,/https:\/\/example\.test/);
});
test('rechaza Word con macros, XML con DTD, ZIP incompleto y formatos falsos',async()=>{
 for(const bytes of [
  await docxZip(undefined,{macro:true}),
  await docxZip('<!DOCTYPE w:document>'+docXml()),
  await docxZip(undefined,{omitDocument:true}),
  new TextEncoder().encode('no es un DOCX'),
 ]){
  await assert.rejects(readDocxParts(new File([Buffer.from(bytes)],'requisitos.docx')),/No pude leer este DOCX/);
 }
});
test('respeta topes tanto de archivo como de XML descomprimido',async()=>{
 const bytes=await docxZip(docXml('<w:p><w:r><w:t>'+'a'.repeat(1024*1024)+'</w:t></w:r></w:p>'));
 await assert.rejects(readDocxParts(new File([Buffer.from(bytes)],'requisitos.docx')),/No pude leer este DOCX/);
 await assert.rejects(readDocxParts(new File([new Uint8Array(maxDocxBytes+1)],'requisitos.docx')),/5 MB/);
});
