import {useState} from 'react';
import {Modal,Notice} from '../components';
import {WebVersions} from './web-versions-view';
import type {LocalProject,LocalState} from './core';
import {
 createNativeCheckpoint,createNativeCodeFolder,desktopHost,inspectNativeCheckpoint,nativeCodeFolderStatus,recoverNativeCheckpoint,
} from './native';

export function CodeFolder({project,update}:{project:LocalProject;update:(state:LocalState)=>void}){
 const projectId=project.id;
 const [status,setStatus]=useState<'ready'|'absent'|null>(null);
 const [checkpoint,setCheckpoint]=useState<string|null|undefined>(undefined);
 const [busy,setBusy]=useState(false),[open,setOpen]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 if(!desktopHost())return null;
 function failure(e:unknown){setError(typeof e==='string'?e:e instanceof Error?e.message:'No se pudo comprobar la carpeta de código.');}
 async function run(action:()=>Promise<void>){
  if(busy)return;
  setBusy(true);setError('');setNotice('');
  try{await action();}catch(e){failure(e);}finally{setBusy(false);}
 }
 const inspect=()=>run(async()=>{
  setStatus(null);setCheckpoint(undefined);
  const prepared=await nativeCodeFolderStatus(projectId);
  setStatus(prepared?'ready':'absent');
  if(prepared)setCheckpoint(await inspectNativeCheckpoint(projectId));
 });
 const choose=()=>run(async()=>{
  if(await createNativeCodeFolder(projectId)){
   setStatus('ready');setOpen(false);setCheckpoint(await inspectNativeCheckpoint(projectId));
  }
 });
 const create=()=>run(async()=>{
  const commit=await createNativeCheckpoint(projectId);
  if(commit!==null)setCheckpoint(commit);
 });
 const recover=()=>run(async()=>{
  if(await recoverNativeCheckpoint(projectId))setNotice('Copia recuperada en la carpeta del código: referencia-recuperada.html.');
 });
 return <details className="local-copy-change" onToggle={e=>{if(e.target===e.currentTarget&&e.currentTarget.open)void inspect();}}>
 <summary>Carpeta del código</summary>
 <p>Es independiente de las copias de la definición. El punto de control guarda un HTML de prueba, no el código de tu producto.</p>
 {busy&&<p role="status">Operación local en curso…</p>}
 {status==='ready'&&<><Notice>Carpeta de código preparada en este equipo.</Notice><WebVersions project={project} update={update}/></>}
 {status==='absent'&&<button type="button" className="button" disabled={busy} onClick={()=>{setError('');setOpen(true);}}>Preparar carpeta del código</button>}
 {status==='ready'&&checkpoint===null&&<button type="button" className="button" disabled={busy} onClick={()=>void create()}>Crear punto de control de referencia</button>}
 {status==='ready'&&checkpoint&&<>
  <Notice>Punto de control verificado. Commit <code title={checkpoint}>{checkpoint.slice(0,12)}</code>.</Notice>
  <button type="button" className="button" disabled={busy} onClick={()=>void recover()}>Recuperar HTML como copia</button>
 </>}
 {notice&&<Notice>{notice}</Notice>}
 {error&&!open&&<><Notice error>{error}</Notice><button type="button" className="button" disabled={busy} onClick={()=>void inspect()}>Volver a comprobar</button></>}
 {open&&<Modal title="Preparar carpeta del código" close={()=>{if(!busy){setOpen(false);setError('');}}}>
 <p>Elige una carpeta local. Antes de crear la subcarpeta del proyecto, podrás revisar y confirmar su ubicación exacta. No se reemplazarán archivos existentes.</p>
 {error&&<Notice error>{error}</Notice>}
 <button type="button" className="button primary" disabled={busy} onClick={()=>void choose()}>Elegir carpeta principal</button>
 </Modal>}
 </details>;
}
