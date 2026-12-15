import {useState} from 'react';
import {Card,Modal,Notice} from '../components';
import {LocalFailure} from './core';
import {verifyReferencePackage} from './reference-verifier';

export function ReferenceVerifier(){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [result,setResult]=useState<Awaited<ReturnType<typeof verifyReferencePackage>>|null>(null);
 async function check(file:File|undefined){
  if(!file||busy)return;
  setBusy(true);setError('');setResult(null);
  try{setResult(await verifyReferencePackage(file));}
  catch(e){setError(e instanceof LocalFailure?e.message:'No se pudo comprobar el ZIP.');}
  finally{setBusy(false);}
 }
 return <Card title="Comprobar paquete de referencia">
 <p>Comprueba un ZIP de lista web sin extraerlo ni abrir la página.</p>
 <button type="button" className="button" onClick={()=>{setError('');setResult(null);setOpen(true);}}>Verificar ZIP de referencia</button>
 {open&&<Modal title="Verificar ZIP de referencia" close={()=>{if(!busy)setOpen(false);}}>
 <p>Solo se revisan archivos de la receta de lista web en este equipo. Las huellas no prueban quién creó el paquete.</p>
 <label className="field">Archivo ZIP de referencia
 <input type="file" accept=".zip,application/zip" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value='';void check(file);}}/></label>
 {busy&&<p role="status">Comprobando el manifiesto y las huellas…</p>}
 {error&&<Notice error>{error}</Notice>}
 {result&&<Notice>Coinciden las {result.files} huellas del manifiesto. Revisión {result.revision}; requisitos: {result.requirements}.</Notice>}
 </Modal>}</Card>;
}
