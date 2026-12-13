import {useState} from 'react';
import {Modal,Notice} from '../components';
import type {LocalProject,LocalState} from './core';
import {indexedProjects} from './indexed-db';
import {desktopHost,openNativeSnapshot,saveNativeSnapshot} from './native';
import {chooseFolder,downloadSnapshot,listFolderSnapshots,readSnapshotFile,saveToFolder,supportsFolders,type PortableProject,type SnapshotChoice} from './snapshots';
const message=(e:unknown)=>e instanceof Error?e.message:typeof e==='string'?e:'No se pudo completar la operación.';
const cancelled=(e:unknown)=>e instanceof DOMException&&e.name==='AbortError';
export function BackupActions({project}:{project:LocalProject}){
 const [busy,setBusy]=useState(false),[status,setStatus]=useState(''),[error,setError]=useState('');
 async function save(folder:boolean){
  if(busy)return;setBusy(true);setStatus('');setError('');
  try{
   if(folder){
    if(desktopHost()){const relative=await saveNativeSnapshot(project);if(relative)setStatus('Copia guardada y verificada en '+relative);}
    else{const selected=await chooseFolder('readwrite');const filename=await saveToFolder(selected,project);setStatus('Copia guardada y verificada en .assembler/'+filename);}
   }
   else{await downloadSnapshot(project);setStatus('Descarga de la copia solicitada al navegador.');}
  }catch(e){if(!cancelled(e))setError(message(e));}finally{setBusy(false);}
 }
 return <div className="spacer"><h3>Respaldo del proyecto</h3><p className="muted">Incluye la definición guardada, no archivos de código, datos de sesión ni credenciales.</p>
 <div className="row">{(desktopHost()||supportsFolders())&&<button className="button" disabled={busy} onClick={()=>void save(true)}>Guardar copia en carpeta</button>}
 <button className="button" disabled={busy} onClick={()=>void save(false)}>Descargar copia JSON</button></div>
 {error&&<Notice error>{error}</Notice>}{status&&<Notice>{status}</Notice>}</div>;
}
export function RestoreDialog({close,restored}:{close:()=>void;restored:(state:LocalState,id:string)=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[choices,setChoices]=useState<SnapshotChoice[]>([]),[snapshot,setSnapshot]=useState<PortableProject|null>(null);
 async function inspect(file:File){
  setSnapshot(null);
  const valid=await readSnapshotFile(file);
  setSnapshot(valid);
 }
 async function choose(){
  setBusy(true);setError('');setChoices([]);setSnapshot(null);
  try{const folder=await chooseFolder('read');const saved=await listFolderSnapshots(folder);
   setChoices(saved);if(!saved.length)setError('No encontré copias de FábricaTech en .assembler. Elige otra carpeta o usa un archivo JSON.');
  }catch(e){if(!cancelled(e))setError(message(e));}finally{setBusy(false);}
 }
 async function openDesktop(){
  setBusy(true);setError('');setChoices([]);setSnapshot(null);
  try{setSnapshot(await openNativeSnapshot());}catch(e){if(!cancelled(e))setError(message(e));}finally{setBusy(false);}
 }
 async function fileSelected(file:File|undefined){
  if(!file)return;setBusy(true);setError('');setChoices([]);
  try{await inspect(file);}catch(e){setError(message(e));}finally{setBusy(false);}
 }
 async function itemSelected(choice:SnapshotChoice){
  setBusy(true);setError('');setSnapshot(null);
  try{await inspect(await choice.handle.getFile());}catch(e){setError(message(e));}finally{setBusy(false);}
 }
 async function restore(){
  if(!snapshot||busy)return;setBusy(true);setError('');
  try{const out=await indexedProjects.dispatch({type:'project.import',id:'local-'+crypto.randomUUID(),time:new Date().toISOString(),brief:snapshot.brief});
   if(!out.project)throw Error('No se pudo crear el proyecto recuperado.');
   restored(out.state,out.project.id);
  }catch(e){setError(message(e));}finally{setBusy(false);}
 }
 return <Modal title="Recuperar un proyecto" close={()=>{if(!busy)close();}}><p>Revisa la copia antes de abrirla como proyecto nuevo. No reemplaza proyectos ni borradores existentes.</p>
 <div className="row">{desktopHost()?<button className="button" disabled={busy} onClick={()=>void openDesktop()}>Abrir respaldo en el escritorio</button>:supportsFolders()&&<button className="button" disabled={busy} onClick={()=>void choose()}>Elegir carpeta de respaldo</button>}</div>
 <label className="field spacer">Archivo de respaldo JSON<input type="file" accept=".json,application/json" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value='';void fileSelected(file);}}/></label>
 {!!choices.length&&<ul className="quiet-list">{choices.map(x=><li key={x.name}><button className="button" disabled={busy} onClick={()=>void itemSelected(x)}>{x.name}</button></li>)}</ul>}
 {busy&&<p role="status">Comprobando la copia…</p>}{error&&<Notice error>{error}</Notice>}
 {snapshot&&<section className="card"><h3>{snapshot.brief.name}</h3><p>{snapshot.brief.idea}</p><p>Revisión original: {snapshot.sourceRevision} · {snapshot.brief.platform}</p><button className="button primary" disabled={busy} onClick={()=>void restore()}>Recuperar como proyecto nuevo</button></section>}
 </Modal>;
}
