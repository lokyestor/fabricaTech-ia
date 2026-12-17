import {useEffect,useState} from 'react';
import {Card,Modal,Notice} from '../components';
import {LocalFailure,type LocalProject,type LocalState} from './core';
import {indexedCatalogs,indexedProjects} from './indexed-db';
import {rebuildCatalogVersion,sameCatalogApproval,type CatalogVersion} from './catalog-history';
import {createCatalogReceipt,type CatalogReceipt} from './catalog-receipt';
import {makeCatalogBackup,maxCatalogBackupBytes,readCatalogBackup} from './catalog-backup';
import {makeCatalogPackage} from './catalog-package';
import {CatalogIntegrity} from './catalog-integrity-view';
import {desktopHost,readNativeCatalogMirror,saveNativeCatalogMirror} from './native';
import {sha256Hex} from './reference-package';
import {catalogProducts,catalogRequirement,catalogSource,renderCatalogPage} from './catalog-recipe';

function downloadLocal(blob:Blob,name:string){
 const url=URL.createObjectURL(blob);
 const a=document.createElement('a');a.href=url;a.download=name;
 a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
}

export function CatalogCard({project,update}:{project:LocalProject;update:(state:LocalState)=>void}){
 const [snapshot,setSnapshot]=useState<LocalProject|null>(null),[rows,setRows]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('');
 const [receipt,setReceipt]=useState<CatalogReceipt|null>(null);
 const [versions,setVersions]=useState<CatalogVersion[]>([]),[historyError,setHistoryError]=useState('');
 const [historyBusy,setHistoryBusy]=useState(false);
 useEffect(()=>{
  let current=true;
  indexedCatalogs.read(project.id).then(rows=>{if(current)setVersions(rows);})
   .catch(()=>{if(current)setHistoryError('No se pudo leer el historial local del catálogo.');});
  return ()=>{current=false;};
 },[project.id]);
 async function recover(version:number){
  if(historyBusy)return;
  setHistoryBusy(true);setHistoryError('');
  try{
   const latest=await indexedCatalogs.read(project.id);setVersions(latest);
   const row=latest.find(v=>v.version===version);
   if(!row)throw new LocalFailure('INVALID','La versión ya no está disponible.');
   const bytes=await rebuildCatalogVersion(row);
   downloadLocal(await makeCatalogPackage(bytes,row.receipt),'catalogo-version-'+version+'-copia.zip');
   setStatus('Copia de la versión '+version+' solicitada. No cambió la última guardada.');
  }catch(e){setHistoryError(e instanceof LocalFailure?e.message:'No se pudo recuperar el catálogo.');}
  finally{setHistoryBusy(false);}
 }
 const [backup,setBackup]=useState<CatalogVersion[]|null>(null);
 async function exportBackup(){
  if(historyBusy)return;
  setHistoryBusy(true);setHistoryError('');
  try{
   const latest=await indexedCatalogs.read(project.id);setVersions(latest);
   const bytes=await makeCatalogBackup(project.id,latest);
   downloadLocal(new Blob([bytes],{type:'application/json'}),'historial-catalogo.json');
   setStatus('Descarga solicitada para el respaldo del historial.');
  }catch(e){setHistoryError(e instanceof LocalFailure?e.message:'No se pudo crear el respaldo.');}
  finally{setHistoryBusy(false);}
 }
 async function mirrorBackup(){
  if(historyBusy||busy)return;
  setHistoryBusy(true);setHistoryError('');setStatus('');
  try{
   const latest=await indexedCatalogs.read(project.id);setVersions(latest);
   const bytes=await makeCatalogBackup(project.id,latest);
   const result=await saveNativeCatalogMirror(project.id,new TextDecoder().decode(bytes));
   if(result===true)setStatus('Respaldo guardado en .assembler/respaldos-catalogo de la carpeta del proyecto.');
   if(result===false)setStatus('Ya existía el mismo respaldo. No se reemplazó ningún archivo.');
  }catch(e){setHistoryError(e instanceof LocalFailure?e.message:typeof e==='string'?e:'No se pudo guardar el respaldo en la carpeta del proyecto.');}
  finally{setHistoryBusy(false);}
 }
 async function prepareBackup(bytes:Uint8Array<ArrayBuffer>){
  const verified=await readCatalogBackup(bytes,project.id);
  await indexedCatalogs.checkRestore(project.id,verified);
  setBackup(verified);
 }
 async function inspectBackup(file:File){
  if(historyBusy||busy)return;
  setHistoryBusy(true);setHistoryError('');setBackup(null);setStatus('');
  try{
   if(file.size<1||file.size>maxCatalogBackupBytes)throw new LocalFailure('INVALID','El respaldo supera el tamaño permitido o está vacío.');
   await prepareBackup(new Uint8Array(await file.arrayBuffer()));
  }catch(e){setHistoryError(e instanceof LocalFailure?e.message:'No se pudo leer el respaldo.');}
  finally{setHistoryBusy(false);}
 }
 async function inspectLinkedBackup(){
  if(historyBusy||busy)return;
  setHistoryBusy(true);setHistoryError('');setBackup(null);setStatus('');
  try{
   const raw=await readNativeCatalogMirror(project.id);
   if(raw===null){setStatus('No hay respaldos del catálogo en la carpeta vinculada.');return;}
   if(typeof raw!=='string'||raw.length>maxCatalogBackupBytes)
    throw new LocalFailure('INVALID','El respaldo de la carpeta supera el tamaño permitido o no es válido.');
   await prepareBackup(new TextEncoder().encode(raw));
  }catch(e){setHistoryError(e instanceof LocalFailure?e.message:typeof e==='string'?e:'No se pudo leer el respaldo de la carpeta del proyecto.');}
  finally{setHistoryBusy(false);}
 }
 async function restoreBackup(){
  if(!backup||historyBusy)return;
  setHistoryBusy(true);setHistoryError('');
  try{
   setVersions(await indexedCatalogs.restore(project.id,backup));
   setStatus('Historial del catálogo recuperado en este perfil.');setBackup(null);
  }catch(e){
   setHistoryError(e instanceof LocalFailure?e.message:'No se pudo recuperar el respaldo.');setBackup(null);
   if(e instanceof LocalFailure&&e.code==='CONFLICT'){
    try{setVersions(await indexedCatalogs.read(project.id));}catch{/* Keep the original conflict visible. */}
   }
  }finally{setHistoryBusy(false);}
 }
 const source=catalogSource(project),prepared=snapshot&&catalogSource(snapshot);
 async function download(format:'html'|'zip'|'save'){
  if(!snapshot||!prepared||busy)return;
  setBusy(true);setError('');
  try{
   const products=catalogProducts(rows);
   const html=await renderCatalogPage(prepared,products);
   const bytes=new TextEncoder().encode(html);
   const hash=await sha256Hex(bytes);
   const evidence=createCatalogReceipt(prepared.revision,prepared.requirementId,hash);
   if(format==='save'){
    setVersions(await indexedCatalogs.save(snapshot,products,evidence));
    setSnapshot(null);setRows('');setHistoryError('');setStatus('Versión guardada en este perfil.');
    return;
   }
   const file=format==='zip'?await makeCatalogPackage(bytes,evidence):new Blob([bytes],{type:'text/html;charset=utf-8'});
   const state=await indexedProjects.read();
   const latest=state.projects.find(p=>p.id===snapshot.id);
   if(!sameCatalogApproval(snapshot,latest)){
    setSnapshot(null);update(state);
    setStatus('No se descargó el catálogo: el proyecto o su política cambió. Conservé los productos en esta pantalla; vuelve a preparar el catálogo con la revisión vigente.');
    return;
   }
   downloadLocal(file,'catalogo-web-r'+prepared.revision+'.'+format);
   setReceipt(evidence);
   setSnapshot(null);setRows('');setStatus(format==='zip'?'Descarga solicitada. Extrae el ZIP y abre catalogo.html para buscar productos.':
    'Descarga solicitada. Abre el HTML en tu navegador para buscar productos.');
  }catch(e){
   setError(e instanceof LocalFailure?e.message:'No se pudo generar el catálogo.');
   if(e instanceof LocalFailure&&e.code==='CONFLICT'){
    setSnapshot(null);setStatus(e.message);
    try{update(await indexedProjects.read());}catch{setStatus(e.message+' No se pudo recargar el proyecto.');}
   }
  }
  finally{setBusy(false);}
 }
 if(project.brief.platform!=='Web'&&!versions.length&&!historyError)return null;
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
 <details className="local-copy-change"><summary>Versiones guardadas del catálogo</summary>
  <p>Hasta 10 versiones en este perfil. No se incluyen en los respaldos del proyecto. Recuperar no reemplaza ninguna versión.</p>
  {!versions.length&&<p>Todavía no hay versiones del catálogo.</p>}
  {!!versions.length&&<ol>{versions.map(row=><li key={row.version}>
   <p>Versión {row.version} · revisión {row.receipt.revision} · {row.products.length} {row.products.length===1?'producto':'productos'}{row===versions.at(-1)?' · Última guardada':''}</p>
   <button type="button" className="button" disabled={historyBusy||busy} onClick={()=>void recover(row.version)}>Descargar copia de la versión {row.version}</button>
  </li>)}</ol>}
  {!!versions.length&&<button type="button" className="button" disabled={historyBusy||busy} onClick={()=>void exportBackup()}>Descargar respaldo del historial</button>}
  {!!versions.length&&desktopHost()&&<button type="button" className="button" disabled={historyBusy||busy} onClick={()=>void mirrorBackup()}>Guardar respaldo en la carpeta vinculada</button>}
  <p>El respaldo contiene nombres y productos. Guárdalo como archivo privado. Para recuperarlo, abre el mismo proyecto en otro perfil, sin versiones locales.</p>
  {desktopHost()&&<div>
   <button type="button" className="button" disabled={historyBusy||busy} onClick={()=>void inspectLinkedBackup()}>Revisar respaldo de la carpeta vinculada</button>
   <p className="muted">Abre la copia con más versiones para revisarla. También puedes elegir otro respaldo JSON manualmente.</p>
  </div>}
  <label htmlFor="catalog-history-backup">Respaldo del historial del catálogo</label>
  <input id="catalog-history-backup" type="file" accept=".json,application/json" disabled={historyBusy||busy} onChange={e=>{
   const file=e.currentTarget.files?.[0];e.currentTarget.value='';
   if(file)void inspectBackup(file);
  }}/>
  {backup&&<div>
   <p>Respaldo verificado: {backup.length} {backup.length===1?'versión':'versiones'}. Se guardarán en este perfil sin reemplazar un historial existente.</p>
   <ul>{backup.map(row=><li key={row.version}>Versión {row.version} · revisión {row.receipt.revision} · {row.products.length} {row.products.length===1?'producto':'productos'}</li>)}</ul>
   <button type="button" className="button" disabled={historyBusy||busy} onClick={()=>void restoreBackup()}>Confirmar recuperación del historial</button>
   <button type="button" className="button" disabled={historyBusy} onClick={()=>setBackup(null)}>Descartar respaldo preparado</button>
  </div>}
  {historyError&&<Notice error>{historyError}</Notice>}
 </details>
  {prepared&&<Modal title="Preparar catálogo web" close={()=>{if(!busy){setSnapshot(null);setRows('');}}}>
   <p>Revisión {prepared.revision} · {prepared.requirementId}. Se incluirán el nombre del proyecto y estos productos en el HTML. Si eliges guardar una versión, se conservarán los productos en este perfil. Descargar no guarda una versión.</p>
   <label className="field" htmlFor="catalog-products">Productos, uno por línea</label>
   <textarea id="catalog-products" rows={6} value={rows} maxLength={6200} disabled={busy} onChange={e=>setRows(e.target.value)}/>
   {error&&<Notice error>{error}</Notice>}
   <button type="button" className="button primary" disabled={busy||!rows.trim()} onClick={()=>void download('html')}>Generar y descargar catálogo HTML</button>
   <button type="button" className="button" disabled={busy||!rows.trim()} onClick={()=>void download('zip')}>Descargar catálogo y ficha en ZIP</button>
   <button type="button" className="button" disabled={busy||!rows.trim()} onClick={()=>void download('save')}>Guardar como nueva versión local</button>
  </Modal>}
 </Card>;
}
