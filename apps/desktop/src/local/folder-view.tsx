import {useState} from 'react';
import {Modal,Notice} from '../components';
import {LocalFailure,type HistoryEntry,type LocalProject,type LocalState} from './core';
import {indexedProjects} from './indexed-db';
import {desktopHost,prepareNativeFolder,inspectNativeFolder} from './native';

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
 <p>Se creará solo un registro con el identificador de este proyecto en <code>.assembler/workspace-manifest.json</code>. Después usa Guardar copia en carpeta y elige esa misma carpeta para guardar sus revisiones. No se moverán archivos ni se iniciará una sincronización.</p>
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
   const result=await indexedProjects.dispatch({type:'project.openFolder',id:snapshot.sourceId,revision:snapshot.sourceRevision,brief:snapshot.brief,history});
   if(result.project)opened(result.state,result.project.id);
  }catch(e){report(e);}finally{setBusy(false);}
 }
 return <Modal title="Abrir un proyecto desde carpeta" close={()=>{if(!busy)close();}}>
 <p>Elige una carpeta identificada en FábricaTech que tenga al menos una copia. Se abre la última revisión verificada. No se sobrescriben proyectos existentes.</p>
 <button type="button" className="button" disabled={busy} onClick={()=>void choose()}>Elegir carpeta de proyecto</button>
 {busy&&<p role="status">Comprobando…</p>}
 {error&&<Notice error>{error}</Notice>}
 {preview&&<section className="card"><h3>{preview.snapshot.brief.name}</h3>
 <p>Última revisión verificada: {preview.snapshot.sourceRevision}</p>
 {preview.skipped>0&&<Notice>{preview.skipped} {preview.skipped===1?'archivo omitido':'archivos omitidos'} por no corresponder al proyecto o no pasar la comprobación. Puede haber una copia posterior no recuperable.</Notice>}
 <details className="local-copy-change"><summary>Ver historial de la carpeta</summary><FolderHistoryList history={preview.history}/></details>
 <p>La ficha de requisitos debe confirmarse de nuevo si este proyecto es nuevo en el perfil.</p>
 <button type="button" className="button primary" disabled={busy} onClick={()=>void open()}>Abrir revisión verificada</button>
 </section>}
 </Modal>;
}
