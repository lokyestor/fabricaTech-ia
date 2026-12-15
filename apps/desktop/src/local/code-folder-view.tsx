import {useState} from 'react';
import {Modal,Notice} from '../components';
import {createNativeCodeFolder,desktopHost,nativeCodeFolderStatus} from './native';

export function CodeFolder({projectId}:{projectId:string}){
 const [status,setStatus]=useState<'ready'|'absent'|null>(null);
 const [busy,setBusy]=useState(false),[open,setOpen]=useState(false),[error,setError]=useState('');
 if(!desktopHost())return null;
 function failure(e:unknown){setError(typeof e==='string'?e:'No se pudo comprobar la carpeta de código.');}
 async function inspect(){
  if(busy)return;
  setBusy(true);setError('');setStatus(null);
  try{setStatus(await nativeCodeFolderStatus(projectId)?'ready':'absent');}
  catch(e){failure(e);}finally{setBusy(false);}
 }
 async function choose(){
  if(busy)return;
  setBusy(true);setError('');
  try{if(await createNativeCodeFolder(projectId)){setStatus('ready');setOpen(false);}}
  catch(e){failure(e);}finally{setBusy(false);}
 }
 return <details className="local-copy-change" onToggle={e=>{if(e.currentTarget.open)void inspect();}}>
 <summary>Carpeta del código</summary>
 <p>Es independiente de las copias de la definición. Aún no inicializa Git ni genera código.</p>
 {busy&&<p role="status">Comprobando carpeta de código…</p>}
 {status==='ready'&&<Notice>Carpeta de código preparada en este equipo.</Notice>}
 {status==='absent'&&<button type="button" className="button" disabled={busy} onClick={()=>{setError('');setOpen(true);}}>Preparar carpeta del código</button>}
 {error&&!open&&<><Notice error>{error}</Notice><button type="button" className="button" disabled={busy} onClick={()=>void inspect()}>Volver a comprobar</button></>}
 {open&&<Modal title="Preparar carpeta del código" close={()=>{if(!busy)setOpen(false);}}>
 <p>Elige una carpeta local. FábricaTech creará dentro una subcarpeta exclusiva de este proyecto; no reemplazará archivos existentes.</p>
 {error&&<Notice error>{error}</Notice>}
 <button type="button" className="button primary" disabled={busy} onClick={()=>void choose()}>Elegir carpeta principal</button>
 </Modal>}
 </details>;
}
