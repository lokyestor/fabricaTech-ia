import {useState} from 'react';
import {Card,Modal,Notice} from '../components';
import {LocalFailure,maxLocalCheckpoints,type LocalCheckpoint,type LocalProject,type LocalState} from './core';
import {indexedProjects} from './indexed-db';
import {briefLabels,compareSnapshot} from './snapshots';

type OpenRevision={checkpoint:LocalCheckpoint;current:LocalProject};
export function LocalCheckpoints({project,showDate,restored,refresh}:{project:LocalProject;showDate:(date:string)=>string;restored:(state:LocalState,id:string)=>void;refresh:(state:LocalState)=>void}){
 const [review,setReview]=useState<OpenRevision|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[stale,setStale]=useState(false);
 async function recover(){
  if(!review||busy||stale)return;
  setBusy(true);setError('');
  try{
   const result=await indexedProjects.dispatch({type:'project.recoverRevision',id:review.current.id,expected:review.current.revision,
    revision:review.checkpoint.revision,newId:'local-'+crypto.randomUUID(),time:new Date().toISOString()});
   if(!result.project)throw new Error('No se creó la copia.');
   setReview(null);restored(result.state,result.project.id);
  }catch(e){
   if(e instanceof LocalFailure&&e.code==='CONFLICT'){
    setStale(true);setError('La revisión actual cambió en otra pestaña. Actualiza la lista y vuelve a comparar antes de recuperar.');
   }else setError(e instanceof LocalFailure?e.message:'No se pudo recuperar la revisión.');
  }finally{setBusy(false);}
 }
 async function reload(){
  if(busy)return;
  setBusy(true);setError('');
  try{refresh(await indexedProjects.read());setReview(null);}
  catch{setError('No se pudo actualizar la lista. Puedes volver a intentarlo.');}
  finally{setBusy(false);}
 }
 const changes=review?compareSnapshot({schema:1,sourceId:review.current.id,sourceRevision:review.checkpoint.revision,
  brief:review.checkpoint.brief,savedAt:review.checkpoint.savedAt},[review.current])?.changes??[]:[];
 return <Card title="Revisiones anteriores">
 <p>Hasta {maxLocalCheckpoints} definiciones anteriores guardadas en este perfil. No sustituyen un respaldo en otra carpeta.</p>
 {project.checkpoints?.length?<details className="local-copy-change"><summary>Ver revisiones recuperables ({project.checkpoints.length})</summary>
 <ul className="quiet-list">{[...project.checkpoints].reverse().map(checkpoint=><li key={checkpoint.revision}>
 <button type="button" className="button" onClick={()=>{setError('');setStale(false);setReview({checkpoint,current:project});}}>Comparar revisión {checkpoint.revision}</button>
 {' · '}<time dateTime={checkpoint.savedAt}>{showDate(checkpoint.savedAt)}</time></li>)}</ul></details>:
 <p className="muted">Al guardar un cambio, quedará disponible la definición anterior.</p>}
 {review&&<Modal title="Comparar revisión anterior" close={()=>{if(!busy)setReview(null);}}>
 <p>Revisión {review.checkpoint.revision} frente a la revisión actual {review.current.revision}. Recuperarla crea otro proyecto y no cambia el original.</p>
 {changes.length===0?<p>Las definiciones coinciden.</p>:changes.map(change=><details className="local-copy-change" key={change.field}><summary>{briefLabels[change.field]}</summary>
 <dl><dt>Revisión actual</dt><dd>{change.current}</dd><dt>Revisión anterior</dt><dd>{change.copy}</dd></dl></details>)}
 <p className="muted">El proyecto nuevo no hereda la carpeta vinculada, el historial ni la confirmación de requisitos.</p>
 {error&&<Notice error>{error}</Notice>}
 {stale?<button type="button" className="button" disabled={busy} onClick={()=>void reload()}>Actualizar lista</button>:
 <button type="button" className="button primary" disabled={busy} onClick={()=>void recover()}>Crear proyecto desde esta revisión</button>}
 </Modal>}
 </Card>;
}
