import {useState} from 'react';
import {Card,Modal,Notice} from '../components';
import {LocalFailure,type LocalProject,type LocalState} from './core';
import {indexedProjects} from './indexed-db';
import {currentPolicyReview} from './policy';
import {createCatalogReceipt,type CatalogReceipt} from './catalog-receipt';
import {makeCatalogPackage} from './catalog-package';
import {CatalogIntegrity} from './catalog-integrity-view';
import {sha256Hex} from './reference-package';
import {catalogRequirement,catalogSource,makeCatalogPage} from './catalog-recipe';

function downloadLocal(blob:Blob,name:string){
 const url=URL.createObjectURL(blob);
 const a=document.createElement('a');a.href=url;a.download=name;
 a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
}

export function CatalogCard({project,update}:{project:LocalProject;update:(state:LocalState)=>void}){
 const [snapshot,setSnapshot]=useState<LocalProject|null>(null),[rows,setRows]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('');
 const [receipt,setReceipt]=useState<CatalogReceipt|null>(null);
 const source=catalogSource(project),prepared=snapshot&&catalogSource(snapshot);
 async function download(format:'html'|'zip'){
  if(!snapshot||!prepared||busy)return;
  setBusy(true);setError('');
  try{
   const html=await makeCatalogPage(snapshot,rows);
   const bytes=new TextEncoder().encode(html);
   const hash=await sha256Hex(bytes);
   const evidence=createCatalogReceipt(prepared.revision,prepared.requirementId,hash);
   const file=format==='zip'?await makeCatalogPackage(bytes,evidence):new Blob([bytes],{type:'text/html;charset=utf-8'});
   const state=await indexedProjects.read();
   const latest=state.projects.find(p=>p.id===snapshot.id);
   const current=latest&&catalogSource(latest);
   if(!latest||!current||current.revision!==prepared.revision||current.requirementId!==prepared.requirementId||
     current.name!==prepared.name||currentPolicyReview(latest)?.serial!==currentPolicyReview(snapshot)?.serial){
    setSnapshot(null);update(state);
    setStatus('No se descargó el catálogo: el proyecto o su política cambió. Conservé los productos en esta pantalla; vuelve a preparar el catálogo con la revisión vigente.');
    return;
   }
   downloadLocal(file,'catalogo-web-r'+prepared.revision+'.'+format);
   setReceipt(evidence);
   setSnapshot(null);setRows('');setStatus(format==='zip'?'Descarga solicitada. Extrae el ZIP y abre catalogo.html para buscar productos.':
    'Descarga solicitada. Abre el HTML en tu navegador para buscar productos.');
  }catch(e){setError(e instanceof LocalFailure?e.message:'No se pudo generar el catálogo.');}
  finally{setBusy(false);}
 }
 if(project.brief.platform!=='Web')return null;
 return <Card title="Catálogo web con buscador">
  <p>Genera una página que filtra productos por nombre sin Internet. No publica nada ni implementa otros requisitos.</p>
  {source?<button type="button" className="button" onClick={()=>{setSnapshot(project);setError('');setStatus('');}}>Preparar catálogo web</button>:
    <p className="muted">Confirma una sola línea con «{catalogRequirement}» (sin punto final) y guarda la revisión de política local.</p>}
  {status&&<Notice>{status}</Notice>}
 {receipt&&<div className="local-copy-change">
  <p>Última descarga solicitada: revisión {receipt.revision} · {receipt.requirementId} · receta Catálogo v1.</p>
  <p>Guarda la ficha por separado para detectar cambios en el HTML. No contiene la lista de productos.</p>
  <label htmlFor="catalog-download-hash">Huella SHA-256 de la descarga</label>
  <input id="catalog-download-hash" type="text" readOnly value={receipt.sha256} onFocus={e=>e.target.select()}/>
  <button type="button" className="button" onClick={()=>downloadLocal(
   new Blob([JSON.stringify(receipt,null,2)+'\n'],{type:'application/json'}),
   'catalogo-web-r'+receipt.revision+'-ficha.json'
  )}>Descargar ficha del catálogo</button>
 </div>}
 <CatalogIntegrity/>
  {prepared&&<Modal title="Preparar catálogo web" close={()=>{if(!busy){setSnapshot(null);setRows('');}}}>
   <p>Revisión {prepared.revision} · {prepared.requirementId}. Se incluirán el nombre del proyecto y estos productos en el HTML. No se guarda el listado en el proyecto.</p>
   <label className="field" htmlFor="catalog-products">Productos, uno por línea</label>
   <textarea id="catalog-products" rows={6} value={rows} maxLength={6200} disabled={busy} onChange={e=>setRows(e.target.value)}/>
   {error&&<Notice error>{error}</Notice>}
   <button type="button" className="button primary" disabled={busy||!rows.trim()} onClick={()=>void download('html')}>Generar y descargar catálogo HTML</button>
   <button type="button" className="button" disabled={busy||!rows.trim()} onClick={()=>void download('zip')}>Descargar catálogo y ficha en ZIP</button>
  </Modal>}
 </Card>;
}
