import {useState} from 'react';
import {Modal,Notice} from '../components';
import type {DefinitionClonePlan} from './definition-clone';
import {previewNativeDefinitionClone} from './native';

const size=(n:number)=>new Intl.NumberFormat('es-CL',{maximumFractionDigits:2}).format(n/1048576)+' MiB';

export function DefinitionClonePreview({projectId,disabled}:{projectId:string;disabled:boolean}){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false);
 const [plan,setPlan]=useState<DefinitionClonePlan|null>(null),[error,setError]=useState('');
 async function choose(){
  if(busy)return;
  setPlan(null);setError('');setBusy(true);
  try{setPlan(await previewNativeDefinitionClone(projectId));}
  catch(e){setError(typeof e==='string'?e:e instanceof Error?e.message:'No se pudo comprobar el destino.');}
  finally{setBusy(false);}
 }
 return <>
  <button type="button" className="button" disabled={disabled} onClick={()=>{setPlan(null);setError('');setOpen(true);}}>Revisar destino para una copia</button>
  {open&&<Modal title="Vista previa de la copia" close={()=>{if(!busy)setOpen(false);}}>
   <p>Elige una carpeta vacía. Se comprobarán solo las definiciones guardadas en la carpeta vinculada. No se copiará nada ni se cambiará el vínculo.</p>
   <p className="muted">No incluye código, catálogo, políticas ni credenciales.</p>
   {error&&<Notice error>{error}</Notice>}
   {plan&&<div className="local-copy-change">
    <p role="status"><strong>Destino apto para las definiciones comprobadas.</strong></p>
    <dl>
     <dt>Revisiones verificadas</dt><dd>{plan.revisionCount}</dd>
     <dt>Última revisión guardada en carpeta</dt><dd>{plan.latestRevision}</dd>
     <dt>Archivos de definición</dt><dd>{plan.snapshotCount}</dd>
     <dt>Espacio estimado / disponible</dt><dd>{size(plan.requiredBytes)} / {size(plan.availableBytes)}</dd>
    </dl>
    <details><summary>Huella del inventario</summary>
     <p className="local-copy-text">{plan.inventorySha256}</p>
    </details>
   </div>}
   <button type="button" className="button primary" disabled={busy} onClick={()=>void choose()}>{busy?'Comprobando destino…':'Elegir destino de la copia'}</button>
  </Modal>}
 </>;
}
