import type {LocalProject} from './core.ts';
import {requirementsHash} from './requirements-import.ts';
import {confirmedSpec} from './spec.ts';

type OriginIntegrity='no-reference'|'matches-extracted-text'|'definition-edited'|'unverified';
export const originMessage:Record<OriginIntegrity,string>={
 'no-reference':'La ubicación de cada requisito corresponde a la definición guardada.',
 'matches-extracted-text':'La definición coincide con el texto extraído del archivo de origen.',
 'definition-edited':'La definición difiere del texto extraído. Solo se citan sus líneas guardadas.',
 'unverified':'No se pudo comprobar el archivo de origen. Solo se citan las líneas de la definición.',
};

export async function requirementOriginIntegrity(project:LocalProject):Promise<OriginIntegrity>{
 const origin=project.brief.requirementsOrigin;
 if(!origin)return 'no-reference';
 try{
  return await requirementsHash(project.brief.requirements)===origin.sha256?'matches-extracted-text':'definition-edited';
 }catch{return 'unverified';}
}

export async function buildSpecExport(project:LocalProject){
 const spec=confirmedSpec(project);
 if(!spec)return null;
 const originIntegrity=await requirementOriginIntegrity(project);
 return {...spec,originIntegrity,requirements:spec.requirements.map(row=>({
  ...row,
  source:originIntegrity==='matches-extracted-text'
   ?{kind:'extracted-text' as const,line:row.definitionLine}
   :{kind:'saved-definition' as const,line:row.definitionLine},
 }))};
}

export function downloadSpecExport(spec:NonNullable<Awaited<ReturnType<typeof buildSpecExport>>>){
 const url=URL.createObjectURL(new Blob([JSON.stringify(spec,null,2)+'\n'],{type:'application/json'}));
 const a=document.createElement('a');
 a.href=url;a.download='ProjectSpec-'+spec.projectId+'-r'+spec.revision+'.json';a.click();
 setTimeout(()=>URL.revokeObjectURL(url),3000);
}
