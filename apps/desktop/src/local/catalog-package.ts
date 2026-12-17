import type {FileEntry} from '@zip.js/zip.js/index-native.js';
import {LocalFailure} from './core.ts';
import {catalogReceiptLimit,readCatalogReceipt,type CatalogReceipt} from './catalog-receipt.ts';
import {sha256Hex} from './reference-package.ts';
import {readStored} from './reference-verifier.ts';

const htmlName='catalogo.html',receiptName='ficha.json';
export const maxCatalogHtmlBytes=128*1024;
const maxPackageBytes=maxCatalogHtmlBytes+catalogReceiptLimit+4096;
const invalid=(message='No se pudo leer un ZIP de catálogo compatible.')=>new LocalFailure('INVALID',message);

export async function makeCatalogPackage(html:Uint8Array<ArrayBuffer>,receipt:CatalogReceipt){
 if(!html.length||html.length>maxCatalogHtmlBytes||await sha256Hex(html)!==receipt.sha256)throw invalid();
 const {BlobWriter,Uint8ArrayReader,TextReader,ZipWriter}=await import('@zip.js/zip.js/index-native.js');
 const zip=new ZipWriter(new BlobWriter('application/zip'));
 const options={level:0,useWebWorkers:false,extendedTimestamp:false,lastModDate:new Date(2020,0,1)};
 try{
  await zip.add(htmlName,new Uint8ArrayReader(html),options);
  await zip.add(receiptName,new TextReader(JSON.stringify(receipt,null,2)+'\n'),options);
 }catch(error){await zip.close().catch(()=>undefined);throw error;}
 return zip.close();
}

export async function verifyCatalogPackage(file:Blob):Promise<CatalogReceipt>{
 if(file.size<1||file.size>maxPackageBytes)throw invalid('El ZIP está vacío o supera el tamaño permitido.');
 const {BlobReader,ZipReader}=await import('@zip.js/zip.js/index-native.js');
 const reader=new ZipReader(new BlobReader(file));
 try{
  const entries=new Map<string,FileEntry>();
  for await(const entry of reader.getEntriesGenerator()){
   if(entry.directory||entry.encrypted||entry.compressionMethod!==0||
     entry.compressedSize!==entry.uncompressedSize||entry.uncompressedSize>file.size||
     (entry.filename!==htmlName&&entry.filename!==receiptName)||entries.has(entry.filename))throw invalid();
   entries.set(entry.filename,entry);
  }
  const html=entries.get(htmlName),receipt=entries.get(receiptName);
  if(!html||!receipt)throw invalid();
  const expected=readCatalogReceipt(await readStored(receipt,catalogReceiptLimit));
  if(!expected)throw invalid('El ZIP no contiene una ficha válida del catálogo.');
  if(await sha256Hex(await readStored(html,maxCatalogHtmlBytes))!==expected.sha256)
   throw invalid('El HTML del ZIP no coincide con la huella de su ficha.');
  return expected;
 }catch(e){
  if(e instanceof LocalFailure)throw e;
  throw invalid();
 }finally{await reader.close().catch(()=>undefined);}
}
