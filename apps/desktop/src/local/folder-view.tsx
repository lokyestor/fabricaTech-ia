import {DefinitionClonePreview,DefinitionCopyCheck} from './definition-clone-view';
import {useEffect,useId,useState} from 'react';
import {Modal,Notice} from '../components';
import {LocalFailure,type HistoryEntry,type LocalProject,type LocalState} from './core';
import {indexedProjects} from './indexed-db';
import {desktopHost,prepareNativeFolder,inspectNativeFolder,nativeFolderLinked,unlinkNativeFolder,linkNativeFolder,relinkNativeDefinitionFolder,saveLinkedRevision} from './native';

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
 <p>Después de confirmar la ruta, se creará solo un registro con el identificador de este proyecto en <code>.assembler/workspace-manifest.json</code>. Después usa Guardar copia en carpeta y elige esa misma carpeta para guardar sus revisiones. No se moverán archivos ni se iniciará una sincronización.</p>
 <p>Si la carpeta pertenece a otro proyecto o su registro no se puede validar, no se reemplazará.</p>
 {error&&<Notice error>{error}</Notice>}
 <button type="button" className="button primary" disabled={busy} onClick={()=>void choose()}>{busy?'Comprobando carpeta…':'Elegir carpeta'}</button>
 </Modal>}</div>;
}

export function FolderHistoryList({history}:{history:readonly HistoryEntry[]}){
 return <ol className="quiet-list">{history.slice().reverse().map(row=><li key={row.revision}>
 Revisión {row.revision} · {new Intl.DateTimeFormat('es-CL',{dateStyle:'medium',timeStyle:'short'}).format(new Date(row.savedAt))}
 </li>)}</ol>;
}

export function OpenProjectFolder({close,opened}:{close:()=>void;opened:(state:LocalState,id:string)=>void}){
 const revisionLabelId=useId();
 const [preview,setPreview]=useState<Awaited<ReturnType<typeof inspectNativeFolder>>>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 function report(e:unknown){setError(e instanceof LocalFailure?e.message:typeof e==='string'?e:'No se pudo abrir la carpeta de proyecto.');}
 async function choose(){
  if(busy)return;
  setPreview(null);setError('');setBusy(true);
  try{setPreview(await inspectNativeFolder());}catch(e){report(e);}finally{setBusy(false);}
 }
 async function open(){
  if(!preview||busy)return;
  setError('');setBusy(true);
  const {snapshot,history}=preview;
  try{
   const result=await indexedProjects.dispatch({type:'project.openFolder',id:snapshot.sourceId,revision:snapshot.sourceRevision,brief:snapshot.brief,history,time:new Date().toISOString()});
   if(result.project)opened(result.state,result.project.id);
  }catch(e){report(e);}finally{setBusy(false);}
 }
 return <Modal title="Abrir un proyecto desde carpeta" close={()=>{if(!busy)close();}}>
 <p>Elige una carpeta identificada en FábricaTech que tenga al menos una copia. Se abre la última revisión verificada. No se sobrescriben proyectos existentes.</p>
 <button type="button" className="button" disabled={busy} onClick={()=>void choose()}>Elegir carpeta de proyecto</button>
 {busy&&<p role="status">Comprobando…</p>}
 {error&&<Notice error>{error}</Notice>}
 {preview&&<section className="card" aria-labelledby={revisionLabelId}><h3>{preview.snapshot.brief.name}</h3>
 <p id={revisionLabelId}>{'Última revisión verificada: '+preview.snapshot.sourceRevision}</p>
 {preview.skipped>0&&<Notice>{preview.skipped} {preview.skipped===1?'archivo omitido':'archivos omitidos'} por no corresponder al proyecto o no pasar la comprobación. Puede haber una copia posterior no recuperable.</Notice>}
 <details className="local-copy-change"><summary>Ver historial de la carpeta</summary><FolderHistoryList history={preview.history}/></details>
 <p>La ficha de requisitos debe confirmarse de nuevo si este proyecto es nuevo en el perfil.</p>
 <button type="button" className="button primary" disabled={busy} onClick={()=>void open()}>Abrir revisión verificada</button>
 </section>}
 </Modal>;
}

export type FolderSaveNote={text:string;error?:boolean};
export function LinkedFolder({project,note,onNote}:{project:LocalProject;note:FolderSaveNote|null;onNote:(note:FolderSaveNote|null)=>void}){
 const [linked,setLinked]=useState<boolean|null>(null),[confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[linkError,setLinkError]=useState('');
 useEffect(()=>{
  if(!desktopHost())return;
  let active=true;
  nativeFolderLinked(project.id).then(value=>{if(active)setLinked(value);}).catch(()=>{if(active)setLinked(null);});
  return ()=>{active=false;};
 },[project.id]);
 if(!desktopHost())return null;
 const explanation=(e:unknown,fallback:string)=>typeof e==='string'?e:fallback;
 async function link(){
  setBusy(true);setLinkError('');
  try{
   const changing=linked===true;
   const result=changing?await relinkNativeDefinitionFolder(project.id):await linkNativeFolder(project);
   if(result!==null){
    setLinked(true);setConfirm(false);
    onNote({text:changing?'Las próximas revisiones se guardarán en la nueva carpeta. La anterior sigue intacta.':'Guardado en carpeta activo. Se comprobó la revisión actual.'});
   }
  }catch(e){setLinkError(explanation(e,'No pude activar el guardado en la carpeta.'));}
  finally{setBusy(false);}
 }
 async function stop(){
  setBusy(true);
  try{await unlinkNativeFolder(project.id);setLinked(false);onNote({text:'Guardado en carpeta desactivado. Las copias existentes se conservan.'});}
  catch(e){onNote({text:explanation(e,'No pude desactivar el guardado en carpeta.'),error:true});}
  finally{setBusy(false);}
 }
 async function retry(){
  setBusy(true);
  try{
   const newest=(await indexedProjects.read()).projects.find(p=>p.id===project.id);
   if(!newest)throw new Error();
   const result=await saveLinkedRevision(newest);
   if(result===null){setLinked(false);onNote({text:'No hay una carpeta vinculada. La edición sigue guardada en la app.',error:true});}
   else onNote({text:'Revisión '+newest.revision+' verificada en la carpeta.'});
  }catch(e){onNote({text:'La edición sigue guardada en la app. '+explanation(e,'No pude guardar una copia en la carpeta.'),error:true});}
  finally{setBusy(false);}
 }
 return <div className="spacer">
 <p className="muted">{linked?'Copia en carpeta activada en este equipo.':'La copia automática en carpeta es opcional.'}</p>
 <div className="row">
 <button type="button" className="button" disabled={busy} onClick={()=>{setConfirm(true);setLinkError('');}}>{linked?'Cambiar carpeta de revisiones':'Activar guardado en carpeta'}</button>
 {linked&&<button type="button" className="button" disabled={busy} onClick={()=>void stop()}>Desactivar guardado en carpeta</button>}
 {linked&&<div className="row"><DefinitionClonePreview key={project.id} projectId={project.id} disabled={busy}/><DefinitionCopyCheck key={project.id+'-compare'} projectId={project.id} disabled={busy}/></div>}
 {linked&&note?.error&&<button type="button" className="button" disabled={busy} onClick={()=>void retry()}>Reintentar copia en carpeta</button>}
 </div>
 {note&&<Notice error={note.error}>{note.text}</Notice>}
 {confirm&&<Modal title={linked?'Cambiar carpeta vinculada':'Activar guardado de revisiones en carpeta'} close={()=>{if(!busy)setConfirm(false);}}>
 {linked?<><p>Elige una copia guardada. Para cambiar el vínculo, las definiciones y los respaldos del catálogo en disco deben coincidir con la carpeta actual.</p>
 <p>Antes de confirmar se muestran las dos carpetas y el espacio disponible. Al confirmar, se prueba la escritura con un archivo temporal. No se moverán archivos ni se cambiará la carpeta del código.</p></>:<>
 <p>Después de elegir la carpeta, podrás revisar la ruta y confirmar antes de guardar la revisión actual. La app recuerda tu elección en este equipo. Cada «Guardar cambios» intentará guardar una copia nueva de ese proyecto en esa carpeta, sin borrar las anteriores.</p>
 <p>Si una copia falla, la edición permanece guardada en la app y se muestra un aviso. No se guardan borradores ni cambios sin confirmar.</p></>}
 {linkError&&<Notice error>{linkError}</Notice>}
 <button type="button" className="button primary" disabled={busy} onClick={()=>void link()}>{busy?'Comprobando carpeta…':linked?'Elegir una copia existente':'Elegir carpeta para revisiones'}</button>
 </Modal>}</div>;
}
