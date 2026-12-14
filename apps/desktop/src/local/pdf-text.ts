/// <reference types="vite/client" />
import {getDocument,PDFWorker} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {LocalFailure,maxLength} from './core.ts';

const maxPdfBytes=5*1024*1024,maxPdfPages=20;
const invalid=()=>new LocalFailure('INVALID','No pude leer este PDF. Puedes exportar el texto a TXT y cargarlo de nuevo.');

export async function readPdfText(file:File){
 if(file.size>maxPdfBytes)throw new LocalFailure('INVALID','El PDF supera el límite de 5 MB.');
 if(await file.slice(0,5).text()!=='%PDF-')throw invalid();
 const data=new Uint8Array(await file.arrayBuffer());
 const port=new Worker(workerUrl,{type:'module'});
 const worker=PDFWorker.create({port});
 let task:ReturnType<typeof getDocument>|undefined;
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{
  const deadline=new Promise<never>((_,reject)=>{
   timer=setTimeout(()=>reject(new LocalFailure('INVALID','La lectura del PDF tardó demasiado. Divide el documento o pega el texto.')),8000);
   port.addEventListener('error',()=>reject(invalid()),{once:true});
  });
  task=getDocument({data,worker,stopAtErrors:true,useWorkerFetch:false,useWasm:false,
   useSystemFonts:false,disableFontFace:true,isOffscreenCanvasSupported:false,isImageDecoderSupported:false});
  const loading=task;
  const protectedPdf=new Promise<never>((_,reject)=>{
   loading.onPassword=()=>reject(new LocalFailure('INVALID','El PDF está protegido. Exporta una versión sin contraseña o pega el texto.'));
  });
  const extract=async()=>{
   const doc=await loading.promise;
   if(doc.numPages>maxPdfPages)throw new LocalFailure('INVALID','El PDF supera el límite de 20 páginas. Divide el documento antes de cargarlo.');
   let text='';
   for(let i=1;i<=doc.numPages;i++){
    const page=await doc.getPage(i);
    const reader=page.streamTextContent().getReader();
    try{
     let result=await reader.read();
     while(!result.done){
      for(const item of result.value.items as Array<{str?:string;hasEOL?:boolean}>){
       if(typeof item.str!=='string')continue;
       const value=item.str;
       if(value&&text&&!/\s$/u.test(text)&&!/^\s/u.test(value))text+=' ';
       text+=value+(item.hasEOL?'\n':'');
       if(text.length>maxLength.requirements+64)throw new LocalFailure('INVALID','El texto supera el máximo de 8.000 caracteres. Reduce el archivo e inténtalo de nuevo.');
      }
      result=await reader.read();
     }
    }finally{void reader.cancel().catch(()=>{});reader.releaseLock();page.cleanup();}
    text=text.trimEnd()+'\n\n';
   }
   if(!text.trim())throw new LocalFailure('INVALID','El PDF no contiene texto seleccionable. Si es un escaneo, aplica OCR antes de cargarlo.');
   return text;
  };
  return await Promise.race([deadline,protectedPdf,extract()]);
 }catch(e){if(e instanceof LocalFailure)throw e;throw invalid();}
 finally{
  clearTimeout(timer);
  void task?.destroy().catch(()=>{});
  worker.destroy();
  port.terminate();
 }
}
