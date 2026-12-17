import {useState} from 'react';
import {Modal,Notice} from '../components';
import type {DefinitionClonePlan,DefinitionCopyComparison} from './definition-clone';
import {compareNativeDefinitionCopy,copyLinkedCatalogBackups,previewNativeDefinitionClone,saveNativeDefinitionClone} from './native';

const size=(n:number)=>new Intl.NumberFormat('es-CL',{maximumFractionDigits:2}).format(n/1048576)+' MiB';
const message=(e:unknown,fallback:string)=>typeof e==='string'?e:e instanceof Error?e.message:fallback;

export function DefinitionClonePreview({projectId,disabled}:{projectId:string;disabled:boolean}){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState<'preview'|'save'|null>(null);
 const [plan,setPlan]=useState<DefinitionClonePlan|null>(null),[error,setError]=useState('');
 const [saved,setSaved]=useState<DefinitionClonePlan|null>(null),[cancelled,setCancelled]=useState(false);
 function reset(){setPlan(null);setSaved(null);setCancelled(false);setError('');}
 async function choose(){
  if(busy)return;
  reset();setBusy('preview');
  try{setPlan(await previewNativeDefinitionClone(projectId));}
  catch(e){setError(message(e,'No se pudo comprobar el destino.'));}
  finally{setBusy(null);}
 }
 async function save(){
  if(busy||!plan)return;
  setError('');setCancelled(false);setBusy('save');
  try{
   const result=await saveNativeDefinitionClone(projectId,plan.inventorySha256);
   if(result){setSaved(result);setPlan(null);}
   else setCancelled(true);
  }catch(e){
   setPlan(null);
   setError(message(e,'No se pudo confirmar que se guardó la copia. Revisa el destino.'));
  }finally{setBusy(null);}
 }
 return <>
  <button type="button" className="button" disabled={disabled} onClick={()=>{reset();setOpen(true);}}>Revisar destino para una copia</button>
  {open&&<Modal title="Vista previa de la copia" close={()=>{if(!busy)setOpen(false);}}>
   <p>Elige una carpeta vacía para comprobar el espacio y las definiciones guardadas en la carpeta vinculada. No se copiará nada durante la revisión.</p>
   <p className="muted">No incluye código, catálogo, políticas ni credenciales.</p>
   {error&&<Notice error>{error}</Notice>}
   {cancelled&&<p role="status">Guardado cancelado. No se creó una copia.</p>}
   {saved&&<div className="local-copy-change" role="status">
    <p><strong>Copia guardada y verificada.</strong> Última revisión: {saved.latestRevision}.</p>
    <p>Puedes reabrirla con Abrir proyecto desde carpeta. Se conserva la identidad del proyecto y el vínculo original.</p>
   </div>}
   {plan&&<div className="local-copy-change">
    <p><strong>Destino apto para las definiciones comprobadas.</strong></p>
    <dl>
     <dt>Revisiones verificadas</dt><dd>{plan.revisionCount}</dd>
     <dt>Última revisión guardada en carpeta</dt><dd>{plan.latestRevision}</dd>
     <dt>Archivos de definición</dt><dd>{plan.snapshotCount}</dd>
     <dt>Espacio estimado / disponible</dt><dd>{size(plan.requiredBytes)} / {size(plan.availableBytes)}</dd>
    </dl>
    <details><summary>Huella del inventario</summary>
     <p className="local-copy-text">{plan.inventorySha256}</p>
    </details>
    <p>Al guardar, vuelve a elegir la carpeta. Verás la ruta final antes de confirmar.</p>
   </div>}
   <div className="row">
    {plan&&<button type="button" className="button primary" disabled={!!busy} onClick={()=>void save()}>{busy==='save'?'Guardando copia…':'Guardar copia de las definiciones'}</button>}
    <button type="button" className={plan?'button':'button primary'} disabled={!!busy} onClick={()=>void choose()}>{busy==='preview'?'Comprobando destino…':'Elegir destino de la copia'}</button>
   </div>
  </Modal>}
 </>;
}

const catalogCheck:Record<DefinitionCopyComparison['catalogStatus'],string>={
 absent:'No se encontraron respaldos de catálogo en ninguna de las dos carpetas.',
 identical:'Los respaldos de catálogo en las dos carpetas coinciden.',
 different:'Los respaldos de catálogo no coinciden. Una copia de las definiciones no los incluye.',
 unverified:'No se pudieron comprobar todos los respaldos de catálogo. No uses esta copia para cambiar la carpeta vinculada.',
};

export function DefinitionCopyCheck({projectId,disabled}:{projectId:string;disabled:boolean}){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false);
 const [result,setResult]=useState<DefinitionCopyComparison|null>(null),[error,setError]=useState('');
 const [copied,setCopied]=useState<number|null>(null);
 const [copying,setCopying]=useState(false);
 const locked=busy||copying;
 function reset(){setResult(null);setCopied(null);setError('');}
 async function choose(){
  if(locked)return;
  reset();setBusy(true);
  try{setResult(await compareNativeDefinitionCopy(projectId));}
  catch(e){setError(message(e,'No se pudo comprobar la copia guardada.'));}
  finally{setBusy(false);}
 }
 async function copyCatalogs(){
  if(locked||!result?.matches||result.catalogStatus!=='different')return;
  setError('');setCopying(true);
  try{
   const count=await copyLinkedCatalogBackups(projectId);
   if(count!==null){setCopied(count);setResult(null);}
  }catch(e){setError(message(e,'No se pudieron copiar los respaldos del catálogo.'));}
  finally{setCopying(false);}
 }
 return <>
  <button type="button" className="button" disabled={disabled} onClick={()=>{reset();setOpen(true);}}>Comprobar una copia guardada</button>
  {open&&<Modal title="Comparar copia con carpeta vinculada" close={()=>{if(!locked)setOpen(false);}}>
   <p>Comprueba si las definiciones de la copia son idénticas a las que guarda la carpeta vinculada. No se moverán archivos ni se cambiará el vínculo.</p>
   <p className="muted">También se revisan los archivos de respaldo del catálogo que están en estas carpetas. No se revisa el historial del navegador ni el código.</p>
   <button type="button" className="button primary" disabled={locked} onClick={()=>void choose()}>{busy?'Comparando…':'Elegir copia para comparar'}</button>
   {error&&<Notice error>{error}</Notice>}
   {copied!==null&&<p role="status">Respaldos copiados y verificados: {copied}. El vínculo no cambió.</p>}
   {result&&<div className="local-copy-change" role="status">
    <p><strong>{result.matches?'Las definiciones de la copia coinciden.':'Las definiciones de la copia no coinciden.'}</strong></p>
    <dl>
     <dt>Carpeta vinculada</dt><dd>{result.linkedRevisions} guardadas · Última revisión: {result.linkedRevision}</dd>
     <dt>Copia elegida</dt><dd>{result.copyRevisions} guardadas · Última revisión: {result.copyRevision}</dd>
    </dl>
    <p><strong>Respaldos de catálogo:</strong> {catalogCheck[result.catalogStatus]}</p>
    {!result.matches&&<p>El número de revisión puede coincidir aunque el contenido o los archivos sean distintos.</p>}
   </div>}
   {result?.matches&&result.catalogStatus==='different'&&<>
    <p>Si la copia no tiene respaldos de catálogo, puedes copiarlos desde la carpeta vinculada. Vuelve a elegir la copia y revisa la ruta antes de confirmar.</p>
    <button type="button" className="button" disabled={locked} onClick={()=>void copyCatalogs()}>{copying?'Copiando respaldos…':'Copiar respaldos del catálogo'}</button>
   </>}
  </Modal>}
 </>;
}
