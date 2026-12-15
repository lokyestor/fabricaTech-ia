import {LocalFailure,maxLength,validSourceName,type RequirementsOrigin} from './core.ts';

export const maxRequirementsFileBytes=32*1024;
export type RequirementsSource=RequirementsOrigin&{text:string};
export async function requirementsHash(text:string){
 const bytes=new TextEncoder().encode(text.replace(/\r\n?/g,'\n').trim());
 const digest=await crypto.subtle.digest('SHA-256',bytes);
 return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
}

export async function readRequirementsFile(file:File):Promise<RequirementsSource>{
 const docx=/\.docx$/i.test(file.name),pdf=/\.pdf$/i.test(file.name);
 if(!docx&&!pdf&&!/\.(txt|md)$/i.test(file.name))throw new LocalFailure('INVALID','Selecciona un archivo TXT, Markdown (.md), Word (.docx) o PDF.');
 if(!validSourceName(file.name))throw new LocalFailure('INVALID','El nombre del archivo contiene caracteres no admitidos o es demasiado largo. Renómbralo e inténtalo de nuevo.');
 let text:string;
 if(docx){
  const {readDocxText}=await import('./docx-text.ts');
  text=await readDocxText(file);
 }else if(pdf){
  const {readPdfText}=await import('./pdf-text.ts');
  text=await readPdfText(file);
 }else{
  if(file.size>maxRequirementsFileBytes)throw new LocalFailure('INVALID','El archivo supera el límite de 32 KB.');
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());}
  catch{throw new LocalFailure('INVALID','No pude leer el archivo como texto UTF-8. Guárdalo en UTF-8 y vuelve a intentarlo.');}
 }
 if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(text))throw new LocalFailure('INVALID','El archivo contiene caracteres de control no admitidos en texto.');
 text=text.replace(/\r\n?/g,'\n').trim();
 if(!text)throw new LocalFailure('INVALID','El archivo no contiene requisitos.');
 if(text.length>maxLength.requirements)throw new LocalFailure('INVALID','El texto supera el máximo de 8.000 caracteres. Reduce el archivo e inténtalo de nuevo.');
 return {name:file.name,text,sha256:await requirementsHash(text)};
}
