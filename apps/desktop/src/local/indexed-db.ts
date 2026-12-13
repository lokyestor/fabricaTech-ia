import {applyCommand,LocalFailure,readState,type Command,type LocalState,type Outcome,type ProjectStorage} from './core.ts';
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
async function transact<T>(mode:IDBTransactionMode,process:(state:LocalState,store:IDBObjectStore)=>T):Promise<T>{
 const db=await open();
 try {return await new Promise((resolve,reject)=>{
  let result:T;let error:unknown;
  const tx=db.transaction(storeName,mode);
  const store=tx.objectStore(storeName);
  const get=store.get(recordKey);
  get.onsuccess=()=>{try{result=process(readState(get.result),store);}catch(cause){error=cause;tx.abort();}};
  tx.oncomplete=()=>resolve(result);
  tx.onabort=()=>reject(error??unavailable());
  tx.onerror=()=>{error??=unavailable();};
 });}finally{db.close();}
}
export const indexedProjects:ProjectStorage={
 read:()=>transact('readonly',state=>state),
 dispatch:(command:Command)=>transact<Outcome>('readwrite',(state,store)=>{const result=applyCommand(state,command);if(result.state!==state)store.put(result.state,recordKey);return result;}),
};
