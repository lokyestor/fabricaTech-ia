import {useRef,useState} from 'react';
import {Modal,Notice} from '../components';
import {LocalFailure,type LocalProject,type LocalState} from './core';
import {indexedProjects} from './indexed-db';
import {listNativeWebVersions,recoverNativeWebVersion,saveNativeWebVersion,type WebVersion} from './native';
import {makeSnapshot} from './snapshots';
import {confirmedSpec} from './spec';

function reviewedWeb(project:LocalProject|undefined){
 return project?.brief.platform==='Web'?confirmedSpec(project):null;
}

export function WebVersions({project,update}:{project:LocalProject;update:(state:LocalState)=>void}){
 const active=useRef(false);
 const [rows,setRows]=useState<WebVersion[]|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [pending,setPending]=useState<LocalProject|null>(null);
 const spec=reviewedWeb(project),preview=pending&&reviewedWeb(pending);
 const last=rows?.at(-1);
 async function operation(work:()=>Promise<void>){
  if(active.current)return;
  active.current=true;setBusy(true);setError('');setNotice('');
  try{await work();}
  catch(e){setError(typeof e==='string'?e:e instanceof LocalFailure?e.message:'No se pudo completar la operación del historial Web.');}
  finally{active.current=false;setBusy(false);}
 }
 const load=()=>operation(async()=>{setRows(null);setRows(await listNativeWebVersions(project.id));});
 const save=()=>operation(async()=>{
  if(!pending||!preview)return;
  const fresh=async()=>{
   const state=await indexedProjects.read();
   const current=state.projects.find(p=>p.id===project.id);
   const confirmed=reviewedWeb(current);
   if(!current||!confirmed||confirmed.name!==preview.name||confirmed.revision!==preview.revision
    ||JSON.stringify(confirmed.requirements)!==JSON.stringify(preview.requirements)){
    setPending(null);update(state);
    throw new LocalFailure('CONFLICT','La definición o la selección cambió. Revisa lo guardado y vuelve a preparar la copia.');
   }
   return current;
  };
  const current=await fresh();
  const raw=await makeSnapshot(current,new Date().toISOString());
  await fresh();
  const result=await saveNativeWebVersion(project.id,preview.revision,raw,preview.requirements.map(row=>row.definitionLine));
  if(!result)return;
  setPending(null);setRows(null);
  setRows(await listNativeWebVersions(project.id));
  setNotice(`Revisión ${result.revision} guardada en Git.`);
 });
 const restore=(row:WebVersion)=>operation(async()=>{
  const name=await recoverNativeWebVersion(project.id,row);
  if(name)setNotice(`Copia recuperada: ${name}. La revisión actual no cambió.`);
 });
 return <details className="local-copy-change" onToggle={e=>{e.stopPropagation();if(e.target===e.currentTarget&&e.currentTarget.open)void load();}}>
  <summary>Versiones de la lista Web</summary>
  <p>Guarda una lista local basada en los requisitos confirmados, no una aplicación terminada. Puedes recuperar una versión sin cambiar la actual.</p>
  {busy&&<p role="status">Comprobando historial Web…</p>}
  {rows&&(!rows.length?<p>Todavía no hay versiones Web guardadas.</p>:<ol>
   {[...rows].reverse().map(row=><li key={row.commit}>
    <p>Revisión {row.revision}{row===last?' · Última guardada':''} · <code title={row.commit}>{row.commit.slice(0,12)}</code></p>
    <button type="button" className="button" disabled={busy} onClick={()=>void restore(row)}>Recuperar revisión {row.revision} como copia</button>
   </li>)}
  </ol>)}
  {rows&&(spec&&(!last||last.revision<spec.revision)?
   <button type="button" className="button" disabled={busy} onClick={()=>{setPending(project);setError('');setNotice('');}}>Preparar nueva versión Web</button>
   :<p>{spec&&last?.revision===spec.revision?'La revisión actual ya está guardada.':'Para añadir una versión, confirma los requisitos de una revisión Web nueva.'}</p>)}
  {notice&&<Notice>{notice}</Notice>}
  {error&&!pending&&<><Notice error>{error}</Notice><button type="button" className="button" disabled={busy} onClick={()=>void load()}>Volver a comprobar historial Web</button></>}
  {preview&&<Modal title="Guardar versión Web" close={()=>{if(!active.current){setPending(null);setError('');}}}>
   <p>Revisión {preview.revision}. Se guardará el nombre del proyecto y esta selección en su carpeta de código, como archivos locales.</p>
   <details className="local-copy-change"><summary>Ver requisitos que se guardarán ({preview.requirements.length})</summary>
    <ol>{preview.requirements.map(row=><li className="local-copy-text" key={row.id}>{row.text}</li>)}</ol>
   </details>
   {error&&<Notice error>{error}</Notice>}
   <button type="button" className="button primary" disabled={busy} onClick={()=>void save()}>Confirmar guardado local</button>
  </Modal>}
 </details>;
}
