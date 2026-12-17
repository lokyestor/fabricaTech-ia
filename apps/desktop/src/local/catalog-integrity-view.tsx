import {useState} from 'react';
import {catalogReceiptLimit,readCatalogReceipt,type CatalogReceipt} from './catalog-receipt';
import {maxCatalogHtmlBytes,verifyCatalogPackage} from './catalog-package';
import {LocalFailure} from './core';
import {Notice} from '../components';
import {sha256Hex} from './reference-package';

export function CatalogIntegrity(){
 const [file,setFile]=useState<File|null>(null),[expected,setExpected]=useState('');
 const [receipt,setReceipt]=useState<CatalogReceipt|null>(null);
 const [busy,setBusy]=useState(false);
 const [zipResult,setZipResult]=useState<{message:string;error:boolean}|null>(null);
 const [result,setResult]=useState<{message:string;error:boolean}|null>(null);
 async function loadReceipt(selected:File){
  setBusy(true);setResult(null);setReceipt(null);setExpected('');
  try{
   const row=selected.size<=catalogReceiptLimit&&readCatalogReceipt(new Uint8Array(await selected.arrayBuffer()));
   if(!row){setResult({message:'La ficha no es válida o usa una versión no admitida.',error:true});return;}
   setReceipt(row);setExpected(row.sha256);
  }catch{setResult({message:'No se pudo leer la ficha.',error:true});}
  finally{setBusy(false);}
 }
 async function checkZip(selected:File){
  setBusy(true);setZipResult(null);
  try{
   const row=await verifyCatalogPackage(selected);
   setZipResult({message:'El HTML coincide con la ficha del ZIP. Revisión '+row.revision+' · '+row.requirementId+'.',error:false});
  }catch(e){setZipResult({message:e instanceof LocalFailure?e.message:'No se pudo verificar el ZIP.',error:true});}
  finally{setBusy(false);}
 }
 async function verify(){
  if(!file||busy)return;
  const hash=expected.trim().toLowerCase();
  if(!/^[a-f0-9]{64}$/.test(hash)){
   setResult({message:'Pega una huella SHA-256 de 64 caracteres hexadecimales.',error:true});return;
  }
  if(!/\.html?$/i.test(file.name)||file.size<1||file.size>maxCatalogHtmlBytes){
   setResult({message:'Selecciona un archivo HTML no vacío de hasta 128 KB.',error:true});return;
  }
  setBusy(true);setResult(null);
  try{
   const actual=await sha256Hex(new Uint8Array(await file.arrayBuffer()));
   setResult(actual===hash?{message:'La huella coincide: el archivo es idéntico al de la huella guardada.',error:false}:
    {message:'La huella no coincide: el archivo cambió o corresponde a otro catálogo.',error:true});
  }catch{setResult({message:'No se pudo comprobar el archivo.',error:true});}
  finally{setBusy(false);}
 }
 return <details className="local-copy-change"><summary>Verificar un catálogo HTML</summary>
  <p>Carga la ficha guardada por separado o pega la huella manualmente. La verificación lee el archivo sin abrirlo ni enviarlo. No certifica autoría.</p>
  <label htmlFor="catalog-check-file">Archivo HTML del catálogo</label>
  <input id="catalog-check-file" type="file" accept=".html,.htm,text/html" disabled={busy} onChange={e=>{setFile(e.target.files?.[0]??null);setResult(null);}}/>
  <label htmlFor="catalog-check-receipt">Ficha del catálogo (JSON)</label>
  <input id="catalog-check-receipt" type="file" accept=".json,application/json" disabled={busy} onChange={e=>{
   const selected=e.currentTarget.files?.[0];e.currentTarget.value='';
   if(selected)void loadReceipt(selected);
  }}/>
  {receipt&&<p>Ficha leída: revisión {receipt.revision} · {receipt.requirementId}.</p>}
  <label htmlFor="catalog-check-hash">Huella SHA-256 guardada</label>
  <input id="catalog-check-hash" type="text" spellCheck={false} autoComplete="off" value={expected} maxLength={80} disabled={busy} onChange={e=>{setExpected(e.target.value);setReceipt(null);setResult(null);}}/>
  <button type="button" className="button" disabled={!file||!expected.trim()||busy} onClick={()=>void verify()}>Comparar huella</button>
  {result&&<Notice error={result.error}>{result.message}</Notice>}
  <p>El ZIP comprueba que sus dos archivos coincidan entre sí. Para comprobar que el catálogo no cambió desde su creación, usa una ficha que hayas guardado por separado.</p>
  <label htmlFor="catalog-check-zip">ZIP del catálogo</label>
  <input id="catalog-check-zip" type="file" accept=".zip,application/zip" disabled={busy} onChange={e=>{
   const selected=e.currentTarget.files?.[0];e.currentTarget.value='';
   if(selected)void checkZip(selected);
  }}/>
  {zipResult&&<Notice error={zipResult.error}>{zipResult.message}</Notice>}
 </details>;
}
