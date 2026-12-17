import {maxCatalogVersions,readCatalogVersions,sameCatalogApproval,type CatalogVersion} from './catalog-history.ts';
import type {CatalogReceipt} from './catalog-receipt.ts';
import {catalogSource} from './catalog-recipe.ts';
import {applyCommand,LocalFailure,readState,type Command,type LocalState,type LocalProject,type Outcome,type ProjectStorage} from './core.ts';
const dbName='fabricatech-projects-local-v1';
const storeName='workspace';
const recordKey='current';
const unavailable=()=>new LocalFailure('UNAVAILABLE','No se pudo guardar o leer en este navegador. Comprueba sus permisos o el espacio disponible.');
function open():Promise<IDBDatabase>{
 return new Promise((resolve,reject)=>{
  if(typeof indexedDB==='undefined'){reject(unavailable());return;}
  const request=indexedDB.open(dbName,1);
  let abandoned=false;
  request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(storeName))request.result.createObjectStore(storeName);};
  request.onerror=()=>reject(unavailable());
  request.onblocked=()=>{abandoned=true;reject(new LocalFailure('UNAVAILABLE','Otra ventana impide abrir el almacenamiento. Ciérrala e inténtalo de nuevo.'));};
  request.onsuccess=()=>{if(abandoned){request.result.close();return;}request.result.onversionchange=()=>request.result.close();resolve(request.result);};
 });
}
async function transact<T>(mode:IDBTransactionMode,process:(state:LocalState,store:IDBObjectStore,extra:unknown)=>T,extraKey?:string):Promise<T>{
 const db=await open();
 try {return await new Promise((resolve,reject)=>{
  let result:T;let error:unknown;
  const tx=db.transaction(storeName,mode);
  const store=tx.objectStore(storeName);
  const get=store.get(recordKey);
  const finish=(extra:unknown)=>{try{result=process(readState(get.result),store,extra);}catch(cause){error=cause;tx.abort();}};
  get.onsuccess=()=>{
   if(extraKey===undefined){finish(undefined);return;}
   const extra=store.get(extraKey);
   extra.onsuccess=()=>finish(extra.result);
  };
  tx.oncomplete=()=>resolve(result);
  tx.onabort=()=>reject(error??unavailable());
  tx.onerror=()=>{error??=unavailable();};
 });}finally{db.close();}
}
export const indexedProjects:ProjectStorage={
 read:()=>transact('readonly',state=>state),
 dispatch:(command:Command)=>transact<Outcome>('readwrite',(state,store)=>{const result=applyCommand(state,command);if(result.state!==state)store.put(result.state,recordKey);return result;}),
};

// Use the same transaction and object store as project edits. Approval cannot
// change between reading it and appending a saved catalog.
const catalogKey=(id:string)=>'catalog-v1:'+id;
function catalogRestoreDestination(state:LocalState,id:string,raw:unknown,verified:CatalogVersion[]){
 const target=state.projects.find(p=>p.id===id);
 const next=readCatalogVersions(verified);
 const required=next.reduce((rev,item)=>Math.max(rev,item.receipt.revision),0);
 if(!target||!required)throw new LocalFailure('INVALID','Abre el mismo proyecto antes de recuperar el historial.');
 if(target.revision<required)
  throw new LocalFailure('INVALID','Este respaldo necesita la revisión '+required+' o una posterior del mismo proyecto. La abierta es '+target.revision+'.');
 if(readCatalogVersions(raw).length)
  throw new LocalFailure('CONFLICT','El proyecto ya tiene versiones locales. No se reemplazó ni mezcló ninguna.');
 return next;
}
export const indexedCatalogs={
 read:(id:string)=>transact('readonly',(state,_,raw)=>
  state.projects.some(p=>p.id===id)?readCatalogVersions(raw):[],catalogKey(id)),
 checkRestore:(id:string,verified:CatalogVersion[])=>
  transact('readonly',(state,_,raw)=>{catalogRestoreDestination(state,id,raw,verified);},catalogKey(id)),
 restore:(id:string,verified:CatalogVersion[])=>transact('readwrite',(state,store,raw)=>{
  const next=catalogRestoreDestination(state,id,raw,verified);
  store.add(next,catalogKey(id));
  return next;
 },catalogKey(id)),
 save:(snapshot:LocalProject,products:string[],receipt:CatalogReceipt)=>
  transact('readwrite',(state,store,raw)=>{
   if(!sameCatalogApproval(snapshot,state.projects.find(p=>p.id===snapshot.id)))
    throw new LocalFailure('CONFLICT','El proyecto o su política cambió. Prepara de nuevo el catálogo con la revisión vigente.');
   const source=catalogSource(snapshot)!;
   if(source.revision!==receipt.revision||source.requirementId!==receipt.requirementId)
    throw new LocalFailure('INVALID','La ficha no coincide con el requisito aprobado.');
   const versions=readCatalogVersions(raw);
   if(versions.length>=maxCatalogVersions)
    throw new LocalFailure('INVALID','Este proyecto ya tiene 10 versiones. No se reemplazó ninguna.');
   const next=readCatalogVersions([...versions,{version:versions.length+1,name:source.name,products,receipt}]);
   store.put(next,catalogKey(snapshot.id));
   return next;
  },catalogKey(snapshot.id)),
};
