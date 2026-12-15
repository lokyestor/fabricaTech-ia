import type {LocalProject} from './core.ts';

export const localPolicyBaseline={
 id:'fabricatech.local-only',version:1,
 controls:{
  'no-context-sharing':{label:'No enviar datos a proveedores',scope:'Datos y contexto del proyecto'},
  'no-publication':{label:'No publicar ni desplegar',scope:'Publicación y despliegue'},
  'no-installation':{label:'No instalar dependencias o herramientas',scope:'Instalaciones'},
  'no-command-execution':{label:'No ejecutar código ni comandos',scope:'Ejecución'},
 },
} as const;
export type LocalControl=keyof typeof localPolicyBaseline.controls;
export const localControls=Object.keys(localPolicyBaseline.controls) as LocalControl[];
export type PolicyMapping={line:number;control:LocalControl};
export type PolicySource={name:string;sha256:string;text:string};
export type LocalPolicyReview={schema:1;baselineVersion:1;revision:number;serial:number;reviewedAt:string;mappings:PolicyMapping[];source?:PolicySource};

export function parseMappings(value:unknown,confirmedLines?:readonly number[]):PolicyMapping[]|null{
 if(!Array.isArray(value)||value.length>localControls.length)return null;
 const allowed=confirmedLines?new Set(confirmedLines):null;
 let previous=-1;
 const result:PolicyMapping[]=[];
 for(const row of value){
  if(typeof row!=='object'||row===null||Array.isArray(row)||Object.keys(row).length!==2
   ||typeof row.control!=='string'||typeof row.line!=='number'||!Number.isSafeInteger(row.line)||row.line<1
   ||row.line>8000||(allowed&&!allowed.has(row.line)))return null;
  const index=localControls.indexOf(row.control);
  if(index<=previous)return null;
  previous=index;
  result.push({line:row.line,control:row.control});
 }
 return result;
}

export function currentPolicyReview(project:LocalProject){
 const confirmed=project.specReview?.revision===project.revision;
 const policy=project.policyReview;
 return confirmed&&policy?.revision===project.revision&&policy.baselineVersion===localPolicyBaseline.version?policy:null;
}
export function localPolicyEvidence(project:LocalProject){
 const review=currentPolicyReview(project);
 if(!review)return null;
 return {
  schema:1,kind:'fabricatech.local-policy.evidence',projectId:project.id,revision:project.revision,
  baseline:{id:localPolicyBaseline.id,version:review.baselineVersion,source:'fabricatech'},
  reviewedAt:review.reviewedAt,review:review.serial,mode:'classification-only',
  controls:localControls.map(control=>{
   const line=review.mappings.find(mapping=>mapping.control===control)?.line;
   return {control,scope:localPolicyBaseline.controls[control].scope,restriction:'denied' as const,
    ...(line===undefined?{classification:'baseline-only' as const}:{classification:'manually-linked' as const,requirementId:'REQ-R'+project.revision+'-L'+line,definitionLine:line})};
  })
 };
}
