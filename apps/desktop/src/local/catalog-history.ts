import {LocalFailure,maxLength,type LocalProject} from './core.ts';
import {catalogSource,renderCatalogPage,validCatalogProducts} from './catalog-recipe.ts';
import {readCatalogReceipt,type CatalogReceipt} from './catalog-receipt.ts';
import {sha256Hex} from './reference-package.ts';
import {currentPolicyReview} from './policy.ts';

export const maxCatalogVersions=10;
export type CatalogVersion={version:number;name:string;products:string[];receipt:CatalogReceipt};
export function sameCatalogApproval(original:LocalProject,latest:LocalProject|undefined){
 const a=catalogSource(original),b=latest&&catalogSource(latest);
 return !!(latest&&a&&b&&original.id===latest.id&&a.revision===b.revision&&a.name===b.name&&
  a.requirementId===b.requirementId&&currentPolicyReview(original)?.serial===currentPolicyReview(latest)?.serial);
}
const corrupt=()=>new LocalFailure('CORRUPT','No se pudo comprobar el historial local del catálogo.');
export function readCatalogVersions(raw:unknown):CatalogVersion[]{
 if(raw===undefined)return [];
 if(!Array.isArray(raw)||raw.length>maxCatalogVersions)throw corrupt();
 return raw.map((row,index)=>{
  if(!row||typeof row!=='object'||Array.isArray(row)||row.version!==index+1||
   typeof row.name!=='string'||!row.name.trim()||row.name.length>maxLength.name||!validCatalogProducts(row.products))throw corrupt();
  const receipt=readCatalogReceipt(new TextEncoder().encode(JSON.stringify(row.receipt)));
  if(!receipt)throw corrupt();
  return {version:row.version,name:row.name,products:[...row.products],receipt};
 });
}
export async function rebuildCatalogVersion(row:CatalogVersion){
 const {revision,requirementId,sha256}=row.receipt;
 const html=new TextEncoder().encode(await renderCatalogPage({name:row.name,revision,requirementId},row.products));
 if(await sha256Hex(html)!==sha256)throw corrupt();
 return html;
}
