import {LocalFailure,type LocalProject} from './core.ts';
import {referenceAvailability} from './reference-package.ts';
import {confirmedSpec} from './spec.ts';

export const catalogRequirement='Buscar productos por nombre';
const esc=(text:string)=>text.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function catalogSource(project:LocalProject){
 if(referenceAvailability(project))return null;
 const spec=confirmedSpec(project)!;
 const matched=spec.requirements.filter(row=>row.text===catalogRequirement);
 return matched.length===1?{name:spec.name,revision:spec.revision,requirementId:matched[0].id}:null;
}

// Only this fixed script is permitted to run; project data is text in the HTML,
// never JavaScript, markup, a URL, or an instruction to a tool.
const script=`const input=document.getElementById('busqueda');
const status=document.getElementById('resultado');
const rows=Array.from(document.querySelectorAll('#productos li'));
const normalize=value=>value.normalize('NFD').replace(/\\p{M}/gu,'').toLocaleLowerCase('es').trim();
function filter(){
 const query=normalize(input.value);
 let count=0;
 for(const row of rows){row.hidden=!normalize(row.textContent).includes(query);if(!row.hidden)count++;}
 status.textContent=count===0?'No hay coincidencias.':count===1?'1 producto.':count+' productos.';
}
input.addEventListener('input',filter);
filter();`;

export type CatalogSource=NonNullable<ReturnType<typeof catalogSource>>;
export function validCatalogProducts(products:unknown):products is string[]{
 return Array.isArray(products)&&products.length>=1&&products.length<=50&&products.every(s=>
  typeof s==='string'&&s.length>=1&&s.length<=120&&s===s.trim()&&!/[\u0000-\u001f\u007f]/.test(s));
}
export function catalogProducts(raw:string){
 if(raw.length>6200)throw new LocalFailure('INVALID','La lista de productos es demasiado larga.');
 const products=raw.split(/\r\n?|\n/).map(s=>s.trim()).filter(Boolean);
 if(!validCatalogProducts(products))
  throw new LocalFailure('INVALID','Escribe entre 1 y 50 productos, uno por línea y de hasta 120 caracteres.');
 return products;
}

export async function renderCatalogPage(source:CatalogSource,products:readonly string[]){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(script));
 const hash=btoa(String.fromCharCode(...new Uint8Array(digest)));
 return `<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(source.name)} · Catálogo</title>
<style>
:root{font:100%/1.55 system-ui,sans-serif;color:#153034;background:#f1f7f4}
*{box-sizing:border-box}main{width:min(100% - 2rem,44rem);margin:2rem auto;overflow-wrap:anywhere}
label{display:block;font-weight:700}input{width:100%;font:inherit;padding:.65rem;border:1px solid #527972;border-radius:.5rem}
input:focus-visible{outline:2px solid #12535c;outline-offset:2px}
ul{padding:0;list-style:none}li{padding:.6rem 1rem;margin:.4rem 0;background:white;border:1px solid #98b7b0;border-radius:.5rem}
</style></head>
<body><main><h1>${esc(source.name)}</h1><p>Catálogo local · Revisión ${source.revision} · ${esc(source.requirementId)}</p>
<label for="busqueda">Buscar productos por nombre</label>
<input type="search" id="busqueda" autocomplete="off" maxlength="120" aria-controls="productos">
<p id="resultado" role="status"></p>
<ul id="productos" aria-label="Productos">${products.map(product=>'<li>'+esc(product)+'</li>').join('')}</ul>
<noscript><p>Se necesita JavaScript para filtrar; la lista está disponible sin filtrar.</p></noscript>
</main><script>${script}</script></body></html>
`;
}
