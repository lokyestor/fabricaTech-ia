import {LocalFailure,type LocalProject} from './core.ts';
import {localPolicyEvidence} from './policy.ts';
import {confirmedSpec} from './spec.ts';

export const referenceRecipe={id:'web.offline-requirements-checklist',version:1} as const;
export const referenceContentNames=['index.html','LEEME.txt','politica.json'] as const;
export async function sha256Hex(bytes:Uint8Array<ArrayBuffer>){
 const digest=await crypto.subtle.digest('SHA-256',bytes);
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
export function referenceAvailability(project:LocalProject){
 if(project.brief.platform!=='Web')return 'La receta de referencia está disponible solo para proyectos Web.';
 if(!confirmedSpec(project))return 'Confirma los requisitos de esta revisión.';
 if(!localPolicyEvidence(project))return 'Revisa la política local de esta revisión.';
 return null;
}
const escapeText=(text:string)=>text.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]!));
const lineJson=(value:unknown)=>JSON.stringify(value,null,2)+'\n';
const encoder=new TextEncoder();

export async function referenceFiles(project:LocalProject){
 const blocked=referenceAvailability(project);
 if(blocked)throw new LocalFailure('INVALID',blocked);
 const spec=confirmedSpec(project)!;
 const policy=localPolicyEvidence(project)!;
 const title=escapeText(spec.name);
 const items=spec.requirements.map(row=>
  '<li><label><input type="checkbox"><span><small>'+escapeText(row.id)+'</small>'+escapeText(row.text)+'</span></label></li>'
 ).join('\n');
 const html=`<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lista de revisión · ${title}</title>
<style>
:root{color-scheme:light;font:100%/1.55 system-ui,sans-serif;color:#152c35;background:#f3f7f6}
*{box-sizing:border-box}body{margin:0}main{width:min(100% - 2rem,44rem);margin:2.5rem auto}
h1{line-height:1.2;overflow-wrap:anywhere}p{color:#3d5860}ol{list-style:none;padding:0}
li{background:white;border:1px solid #9ebcb7;border-radius:.75rem;margin:.6rem 0}
label{display:flex;align-items:flex-start;gap:.8rem;padding:1rem;cursor:pointer;overflow-wrap:anywhere}
input{margin:.3rem 0;width:1.2rem;height:1.2rem;accent-color:#11665c;flex:none}
input:focus-visible{outline:2px solid #153d8a;outline-offset:3px}
small{display:block;color:#3d5860}input:checked+span{color:#205c55}footer{margin-top:1.5rem}
</style>
</head>
<body>
<main>
<header><p>Revisión ${spec.revision} · ${spec.requirements.length} requisitos</p><h1>${title}</h1>
<p>Marca cada requisito solo después de comprobarlo. La lista no implementa los requisitos ni guarda las marcas.</p></header>
<ol aria-label="Requisitos para revisar">
${items}
</ol>
<footer><p>Paquete local de FábricaTech · Receta de referencia v1</p></footer>
</main>
</body>
</html>
`;
 const readme='LISTA WEB DE REVISIÓN · FÁBRICATECH\n\nExtrae el ZIP y abre index.html en tu navegador. Funciona sin conexión.\nLas marcas son temporales y no se guardan. No instala ni publica nada.\nEl HTML contiene el nombre y los requisitos confirmados en texto visible:\nrevisa si puedes compartirlos antes de enviar la carpeta a alguien.\n\npolitica.json conserva solo controles y sus referencias de revisión.\nmanifest.json registra la receta y la huella SHA-256 de cada archivo incluido,\nsin contar el propio manifiesto. Las huellas detectan cambios, no certifican autoría.\nEste paquete es una lista de revisión, no una implementación de los requisitos.\n';
 const files=[
  {name:'index.html',content:html},
  {name:'LEEME.txt',content:readme},
  {name:'politica.json',content:lineJson(policy)},
 ];
 const entries=await Promise.all(files.map(async file=>{
  const bytes=encoder.encode(file.content);
  return {path:file.name,bytes:bytes.length,sha256:await sha256Hex(bytes)};
 }));
 const manifest={schema:1,kind:'fabricatech.reference.package',recipe:referenceRecipe,projectId:project.id,revision:spec.revision,policyReview:policy.review,
  requirements:spec.requirements.map(({id,definitionLine})=>({id,definitionLine})),files:entries};
 return [...files,{name:'manifest.json',content:lineJson(manifest)}];
}

export async function makeReferencePackage(project:LocalProject){
 const files=await referenceFiles(project);
 const {BlobWriter,TextReader,ZipWriter}=await import('@zip.js/zip.js/index-native.js');
 const zip=new ZipWriter(new BlobWriter('application/zip'));
 try{
  for(const file of files){
   await zip.add(file.name,new TextReader(file.content),{level:0,useWebWorkers:false,extendedTimestamp:false,lastModDate:new Date(2020,0,1,0,0,0)});
  }
 }catch(error){await zip.close().catch(()=>undefined);throw error;}
 return zip.close();
}
