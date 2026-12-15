import {useState} from 'react';
import {Card,Modal,Notice} from '../components';
import {LocalFailure,type LocalProject,type LocalState} from './core';
import {indexedProjects} from './indexed-db';
import {confirmedSpec} from './spec';
import {currentPolicyReview} from './policy';
import {makeReferencePackage,referenceAvailability} from './reference-package';

export function LocalReferenceCard({project,update}:{project:LocalProject;update:(state:LocalState)=>void}){
 const [snapshot,setSnapshot]=useState<LocalProject|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[stale,setStale]=useState(false),[status,setStatus]=useState('');
 const blocked=referenceAvailability(project);
 const spec=snapshot&&confirmedSpec(snapshot);
 async function download(){
  if(!snapshot||busy||stale)return;
  setBusy(true);setError('');
  const check=async()=>{
   const latest=(await indexedProjects.read()).projects.find(p=>p.id===snapshot.id);
   if(!latest||latest.revision!==snapshot.revision||referenceAvailability(latest)
    ||currentPolicyReview(latest)?.serial!==currentPolicyReview(snapshot)?.serial)
    throw new LocalFailure('CONFLICT','El proyecto o su política cambió. Carga lo guardado antes de descargar.');
  };
  try{
   await check();
   const blob=await makeReferencePackage(snapshot);
   await check();
   const url=URL.createObjectURL(blob);
   const a=document.createElement('a');a.href=url;a.download='lista-web-'+snapshot.id+'-r'+snapshot.revision+'.zip';
   a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
   setSnapshot(null);setStatus('Descarga solicitada para la revisión '+snapshot.revision+'.');
  }catch(e){
   if(e instanceof LocalFailure&&e.code==='CONFLICT')setStale(true);
   setError(e instanceof LocalFailure?e.message:'No se pudo crear el paquete local.');
  }finally{setBusy(false);}
 }
 async function refresh(){
  if(busy)return;
  setBusy(true);
  try{update(await indexedProjects.read());setSnapshot(null);}
  catch{setError('No se pudo cargar el proyecto guardado.');}
  finally{setBusy(false);}
 }
 return <Card title="Salida web de referencia">
 <p>Crea una lista para comprobar los requisitos, utilizable sin Internet. No genera ni publica la aplicación descrita.</p>
 {blocked?<p className="muted">{blocked}</p>:<button className="button" type="button" onClick={()=>{setSnapshot(project);setError('');setStale(false);setStatus('');}}>Preparar lista web</button>}
 {status&&<Notice>{status}</Notice>}
 {spec&&<Modal title="Preparar lista web" close={()=>{if(!busy)setSnapshot(null);}}>
 <p>Revisión {spec.revision} · {spec.requirements.length} requisitos. El ZIP contiene el nombre del proyecto y estos requisitos en texto visible.</p>
 <details className="local-copy-change"><summary>Ver texto que incluirá el ZIP</summary><ol>{spec.requirements.map(r=><li key={r.id} className="local-copy-text">{r.text}</li>)}</ol></details>
 <p>Incluye una página con casillas, las instrucciones, el registro de la política y un manifiesto de integridad. Las marcas no se guardan.</p>
 {error&&<Notice error>{error}</Notice>}
 {stale?<button type="button" className="button" disabled={busy} onClick={()=>void refresh()}>Cargar proyecto guardado</button>:
 <button type="button" className="button primary" disabled={busy} onClick={()=>void download()}>Descargar ZIP de la lista web</button>}
 </Modal>}
 </Card>;
}
