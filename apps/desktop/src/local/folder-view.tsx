import {useState} from 'react';
import {Modal,Notice} from '../components';
import type {LocalProject} from './core';
import {desktopHost,prepareNativeFolder} from './native';

export function ProjectFolder({project}:{project:LocalProject}){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[note,setNote]=useState(''),[error,setError]=useState('');
 if(!desktopHost())return null;
 async function choose(){
  if(busy)return;
  setBusy(true);setNote('');setError('');
  try{
   const created=await prepareNativeFolder(project);
   if(created===null)return;
   setOpen(false);
   setNote(created?'Carpeta identificada para este proyecto.':'Esa carpeta ya está identificada para este proyecto.');
  }catch(e){setError(typeof e==='string'?e:'No pude identificar la carpeta seleccionada.');}
  finally{setBusy(false);}
 }
 return <div className="spacer">
 <button type="button" className="button" onClick={()=>{setOpen(true);setError('');setNote('');}}>Identificar carpeta de proyecto</button>
 {note&&<Notice>{note}</Notice>}
 {open&&<Modal title="Identificar una carpeta para este proyecto" close={()=>{if(!busy)setOpen(false);}}>
 <p>Se creará solo un registro con el identificador de este proyecto en <code>.assembler/workspace-manifest.json</code>. No se moverán archivos ni se iniciará una sincronización.</p>
 <p>Si la carpeta pertenece a otro proyecto o su registro no se puede validar, no se reemplazará.</p>
 {error&&<Notice error>{error}</Notice>}
 <button type="button" className="button primary" disabled={busy} onClick={()=>void choose()}>{busy?'Comprobando carpeta…':'Elegir carpeta'}</button>
 </Modal>}</div>;
}
