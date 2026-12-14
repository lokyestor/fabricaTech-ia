import {LocalFailure,maxLength} from './core.ts';

export const maxRequirementsFileBytes=32*1024;
export type RequirementsSource={name:string;text:string};

export async function readRequirementsFile(file:File):Promise<RequirementsSource>{
 if(!/\.(txt|md)$/i.test(file.name))throw new LocalFailure('INVALID','Selecciona un archivo TXT o Markdown (.md).');
 if(file.size>maxRequirementsFileBytes)throw new LocalFailure('INVALID','El archivo supera el límite de 32 KB.');
 let text:string;
 try{text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());}
 catch{throw new LocalFailure('INVALID','No pude leer el archivo como texto UTF-8. Guárdalo en UTF-8 y vuelve a intentarlo.');}
 if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(text))throw new LocalFailure('INVALID','El archivo contiene caracteres de control no admitidos en texto.');
 text=text.replace(/\r\n?/g,'\n').trim();
 if(!text)throw new LocalFailure('INVALID','El archivo no contiene requisitos.');
 if(text.length>maxLength.requirements)throw new LocalFailure('INVALID','El texto supera el máximo de 8.000 caracteres. Reduce el archivo e inténtalo de nuevo.');
 return {name:file.name,text};
}
