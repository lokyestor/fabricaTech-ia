import {useRef,useState} from 'react';
import {Modal,Notice} from '../components';
import {LocalFailure} from './core';
import {readRequirementsFile,type RequirementsSource} from './requirements-import';

export function RequirementsImport({current,close,apply}:{current:string;close:()=>void;apply:(source:RequirementsSource)=>void}){
 const selection=useRef(0);
 const [source,setSource]=useState<RequirementsSource|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 async function load(file:File|undefined){
  if(!file)return;
  const request=++selection.current;
  setBusy(true);setError('');setSource(null);
  try{const result=await readRequirementsFile(file);if(selection.current===request)setSource(result);}
  catch(e){if(selection.current===request)setError(e instanceof LocalFailure?e.message:'No pude abrir el archivo seleccionado.');}
  finally{if(selection.current===request)setBusy(false);}
 }
 return <Modal title="Cargar requisitos de archivo" close={()=>{if(!busy)close();}}>
 <p>Selecciona un TXT, Markdown, Word (.docx) o PDF con texto seleccionable. No se abren enlaces ni adjuntos. Revisa la vista previa: no conserva formato ni lee imágenes.</p>
 <label className="field">Archivo de requisitos TXT, MD, DOCX o PDF<input type="file" accept=".txt,.md,.docx,.pdf" onChange={e=>{const file=e.target.files?.[0];e.target.value='';void load(file);}}/></label>
 {busy&&<p role="status">Leyendo el archivo…</p>}{error&&<Notice error>{error}</Notice>}
 {source&&<section className="card"><h3>Vista previa del archivo</h3><p className="local-copy-text">{source.name} · {source.text.length.toLocaleString('es-CL')} caracteres</p>
 <div className="local-requirements-preview" tabIndex={0} role="region" aria-label="Texto de requisitos">{source.text}</div>
 <p>{current.trim()?'Al usar este archivo se reemplazará solo el texto de requisitos del formulario. La versión guardada no cambia hasta que guardes.':'El texto se incorporará al formulario. No se guardará hasta que confirmes el proyecto o el borrador.'}</p>
 <button type="button" className="button primary" disabled={busy} onClick={()=>apply(source)}>{current.trim()?'Reemplazar texto en el formulario':'Usar texto en el formulario'}</button></section>}
 </Modal>;
}
