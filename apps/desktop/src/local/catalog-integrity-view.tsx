import {useState} from 'react';
import {Notice} from '../components';
import {sha256Hex} from './reference-package';

export function CatalogIntegrity(){
 const [file,setFile]=useState<File|null>(null),[expected,setExpected]=useState('');
 const [busy,setBusy]=useState(false);
 const [result,setResult]=useState<{message:string;error:boolean}|null>(null);
 async function verify(){
  if(!file||busy)return;
  const hash=expected.trim().toLowerCase();
  if(!/^[a-f0-9]{64}$/.test(hash)){
   setResult({message:'Pega una huella SHA-256 de 64 caracteres hexadecimales.',error:true});return;
  }
  if(!/\.html?$/i.test(file.name)||file.size<1||file.size>128*1024){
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
  <p>Usa la huella guardada por separado cuando generaste el catálogo. La verificación lee el archivo sin abrirlo ni enviarlo. No certifica autoría.</p>
  <label htmlFor="catalog-check-file">Archivo HTML del catálogo</label>
  <input id="catalog-check-file" type="file" accept=".html,.htm,text/html" disabled={busy} onChange={e=>{setFile(e.target.files?.[0]??null);setResult(null);}}/>
  <label htmlFor="catalog-check-hash">Huella SHA-256 guardada</label>
  <input id="catalog-check-hash" type="text" spellCheck={false} autoComplete="off" value={expected} maxLength={80} disabled={busy} onChange={e=>{setExpected(e.target.value);setResult(null);}}/>
  <button type="button" className="button" disabled={!file||!expected.trim()||busy} onClick={()=>void verify()}>Comparar huella</button>
  {result&&<Notice error={result.error}>{result.message}</Notice>}
 </details>;
}
