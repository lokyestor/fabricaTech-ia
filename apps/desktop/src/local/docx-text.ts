import {BlobReader,ZipReader,type FileEntry} from '@zip.js/zip.js/index-native.js';
import {LocalFailure} from './core.ts';

export const maxDocxBytes=5*1024*1024;
const maxDocumentXmlBytes=1024*1024;
const maxTypeXmlBytes=64*1024;
const typePath='[Content_Types].xml',documentPath='word/document.xml';
const typeNs='http://schemas.openxmlformats.org/package/2006/content-types';
const wordNamespaces=['http://schemas.openxmlformats.org/wordprocessingml/2006/main','http://purl.oclc.org/ooxml/wordprocessingml/main'];
const wordType='application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
const invalid=()=>new LocalFailure('INVALID','No pude leer este DOCX. Usa un documento Word válido, sin protección ni macros, o exporta sus requisitos como TXT.');

async function boundedXml(entry:FileEntry,limit:number){
 if(entry.encrypted||!Number.isSafeInteger(entry.uncompressedSize)||entry.uncompressedSize<1||entry.uncompressedSize>limit)throw invalid();
 const decoder=new TextDecoder('utf-8',{fatal:true});
 const parts:string[]=[];
 let total=0;
 await entry.getData(new WritableStream<Uint8Array>({write(chunk){
  total+=chunk.byteLength;
  if(total>limit||total>entry.uncompressedSize)throw invalid();
  parts.push(decoder.decode(chunk,{stream:true}));
 }}),{checkSignature:true,useWebWorkers:false,signal:AbortSignal.timeout(5000)});
 if(total!==entry.uncompressedSize)throw invalid();
 parts.push(decoder.decode());
 const xml=parts.join('');
 if(/<!\s*(DOCTYPE|ENTITY)/i.test(xml))throw invalid();
 return xml;
}
export async function readDocxParts(file:File){
 if(file.size>maxDocxBytes)throw new LocalFailure('INVALID','El DOCX supera el límite de 5 MB.');
 const zip=new ZipReader(new BlobReader(file),{useWebWorkers:false});
 try{
  let count=0;
  const entries=new Map<string,FileEntry>();
  for await(const entry of zip.getEntriesGenerator()){
   if(++count>256)throw invalid();
   const name=entry.filename;
   if(name.toLowerCase().endsWith('/vbaproject.bin')||entry.encrypted)throw invalid();
   if(name!==typePath&&name!==documentPath)continue;
   if(entry.directory||entries.has(name))throw invalid();
   entries.set(name,entry);
  }
  const type=entries.get(typePath),document=entries.get(documentPath);
  if(!type||!document)throw invalid();
  return {types:await boundedXml(type,maxTypeXmlBytes),document:await boundedXml(document,maxDocumentXmlBytes)};
 }catch(e){if(e instanceof LocalFailure)throw e;throw invalid();}
 finally{await zip.close();}
}
export async function readDocxText(file:File){
 const parts=await readDocxParts(file);
 const parser=new DOMParser();
 const types=parser.parseFromString(parts.types,'application/xml').documentElement;
 if(types.localName!=='Types'||types.namespaceURI!==typeNs)throw invalid();
 if(!Array.from(types.getElementsByTagNameNS(typeNs,'Override')).some(e=>e.getAttribute('PartName')==='/'+documentPath&&e.getAttribute('ContentType')===wordType))throw invalid();
 const doc=parser.parseFromString(parts.document,'application/xml').documentElement;
 const ns=doc.namespaceURI;
 if(!ns||!wordNamespaces.includes(ns)||doc.localName!=='document')throw invalid();
 const body=Array.from(doc.children).find(child=>child.localName==='body'&&child.namespaceURI===ns);
 if(!body)throw invalid();
 const ignored=new Set(['del','moveFrom','drawing','pict','object','txbxContent']);
 const paragraphs:string[]=[];
 let current:string[]|null=null;
 // Iterative traversal, so nested XML does not consume the JS call stack.
 const cursor:{element:Element;leaving?:boolean}[]=[{element:body}];
 while(cursor.length){
  const {element,leaving}=cursor.pop()!;
  if(element.namespaceURI!==ns||ignored.has(element.localName))continue;
  const name=element.localName;
  if(leaving){if(current?.length)paragraphs.push(current.join(''));current=null;continue;}
  if(name==='p'){
   if(current!==null)continue;
   current=[];cursor.push({element,leaving:true});
  }
  if(current&&(name==='t'||name==='tab'||name==='br'||name==='cr')){
   current.push(name==='t'?(element.textContent??''):name==='tab'?'\t':'\n');continue;
  }
  for(let i=element.children.length-1;i>=0;i--)cursor.push({element:element.children[i]});
 }
 return paragraphs.join('\n');
}
