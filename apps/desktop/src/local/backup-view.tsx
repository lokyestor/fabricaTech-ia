import {useState} from 'react';
import {Modal,Notice} from '../components';
import type {LocalProject,LocalState} from './core';
import {indexedProjects} from './indexed-db';
import {desktopHost,openNativeSnapshot,saveNativeSnapshot} from './native';
import {briefLabels,chooseFolder,compareSnapshot,downloadSnapshot,listFolderSnapshots,readSnapshotFile,saveToFolder,supportsFolders,type PortableProject,type SnapshotChoice} from './snapshots';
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
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[choices,setChoices]=useState<SnapshotChoice[]>([]);
 const [preview,setPreview]=useState<{snapshot:PortableProject;comparison:ReturnType<typeof compareSnapshot>;comparisonUnavailable:boolean}|null>(null);
 async function showPreview(snapshot:PortableProject){
  try{setPreview({snapshot,comparison:compareSnapshot(snapshot,(await indexedProjects.read()).projects),comparisonUnavailable:false});}
  catch{setPreview({snapshot,comparison:null,comparisonUnavailable:true});}
 }
 async function inspect(file:File){
  setPreview(null);
  await showPreview(await readSnapshotFile(file));
 }
 async function choose(){
  setBusy(true);setError('');setChoices([]);setPreview(null);
  try{const folder=await chooseFolder('read');const saved=await listFolderSnapshots(folder);
   setChoices(saved);if(!saved.length)setError('No encontré copias de FábricaTech en .assembler. Elige otra carpeta o usa un archivo JSON.');
  }catch(e){if(!cancelled(e))setError(message(e));}finally{setBusy(false);}
 }
 async function openDesktop(){
  setBusy(true);setError('');setChoices([]);setPreview(null);
  try{const snapshot=await openNativeSnapshot();if(snapshot)await showPreview(snapshot);}catch(e){if(!cancelled(e))setError(message(e));}finally{setBusy(false);}
 }
 async function fileSelected(file:File|undefined){
  if(!file)return;setBusy(true);setError('');setChoices([]);
  try{await inspect(file);}catch(e){setError(message(e));}finally{setBusy(false);}
 }
 async function itemSelected(choice:SnapshotChoice){
  setBusy(true);setError('');setPreview(null);
  try{await inspect(await choice.handle.getFile());}catch(e){setError(message(e));}finally{setBusy(false);}
 }
 async function restore(){
  if(!preview||busy)return;setBusy(true);setError('');
  try{const out=await indexedProjects.dispatch({type:'project.import',id:'local-'+crypto.randomUUID(),time:new Date().toISOString(),brief:preview.snapshot.brief});
   if(!out.project)throw Error('No se pudo crear el proyecto recuperado.');
   restored(out.state,out.project.id);
  }catch(e){setError(message(e));}finally{setBusy(false);}
 }
 return <Modal title="Recuperar un proyecto" close={()=>{if(!busy)close();}}><p>Revisa la copia antes de abrirla como proyecto nuevo. No reemplaza proyectos ni borradores existentes.</p>
 <div className="row">{desktopHost()?<button className="button" disabled={busy} onClick={()=>void openDesktop()}>Abrir respaldo en el escritorio</button>:supportsFolders()&&<button className="button" disabled={busy} onClick={()=>void choose()}>Elegir carpeta de respaldo</button>}</div>
 <label className="field spacer">Archivo de respaldo JSON<input type="file" accept=".json,application/json" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value='';void fileSelected(file);}}/></label>
 {!!choices.length&&<ul className="quiet-list">{choices.map(x=><li key={x.name}><button className="button" disabled={busy} onClick={()=>void itemSelected(x)}>{x.name}</button></li>)}</ul>}
 {busy&&<p role="status">Comprobando la copia…</p>}{error&&<Notice error>{error}</Notice>}
 {preview&&<section className="card"><h3>{preview.snapshot.brief.name}</h3><p className="local-copy-text">{preview.snapshot.brief.idea}</p><p>Revisión original: {preview.snapshot.sourceRevision} · {preview.snapshot.brief.platform}</p>
 <h4>Comparación con el espacio local</h4>
 {preview.comparisonUnavailable?<p>No se pudo leer el espacio local para comparar la copia.</p>:preview.comparison?<><p>Proyecto local con el mismo identificador: revisión {preview.comparison.currentRevision}.</p>
 {preview.comparison.changes.length===0?<p>La definición guardada coincide con la copia.</p>:<><p>{preview.comparison.changes.length===1?'1 campo distinto':preview.comparison.changes.length+' campos distintos'}. Abre un campo para revisar ambos valores.</p>
 {preview.comparison.changes.map(change=><details className="local-copy-change" key={change.field}><summary>{briefLabels[change.field]}</summary><dl><dt>Proyecto guardado</dt><dd>{change.current}</dd><dt>Copia de respaldo</dt><dd>{change.copy}</dd></dl></details>)}</>}</>:<p>No hay un proyecto local con el mismo identificador para comparar.</p>}
 <button className="button primary spacer" disabled={busy} onClick={()=>void restore()}>Recuperar como proyecto nuevo</button></section>}
 </Modal>;
}
