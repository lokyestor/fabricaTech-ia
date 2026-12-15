import {useEffect,useState} from 'react';
import {Badge,Card,Modal,Notice} from '../components';
import {LocalFailure,type LocalProject,type LocalState} from './core';
import {indexedProjects} from './indexed-db';
import {candidateRequirements,confirmedSpec,maxSpecRows,requirementKinds,type RequirementKind} from './spec';
import {buildSpecExport,downloadSpecExport,originMessage,requirementOriginIntegrity} from './spec-export';

export function LocalSpec({project,update}:{project:LocalProject;update:(state:LocalState)=>void}){
 const [reviewing,setReviewing]=useState(false),[refreshError,setRefreshError]=useState('');
 const spec=confirmedSpec(project);
 const kinds=new Map(project.specReview?.classifications?.map(row=>[row.line,row.kind]));
 const [verified,setVerified]=useState<{project:LocalProject;result:Awaited<ReturnType<typeof requirementOriginIntegrity>>}|null>(null);
 const [exporting,setExporting]=useState(false);
 const integrity=verified?.project===project?verified.result:undefined;
 useEffect(()=>{
  if(!confirmedSpec(project))return;
  let current=true;
  void requirementOriginIntegrity(project).then(result=>{if(current)setVerified({project,result});});
  return ()=>{current=false;};
 },[project]);
 async function download(){
  if(exporting||!spec)return;
  setExporting(true);setRefreshError('');
  try{
   const result=await buildSpecExport(project);
   const latest=await indexedProjects.read();
   const current=latest.projects.find(row=>row.id===project.id);
   if(!result||current?.revision!==project.revision||current.specReview?.revision!==project.revision){
    update(latest);
    setRefreshError('Se cargó la revisión guardada más reciente. Revisa la ficha antes de descargar.');
    return;
   }
   downloadSpecExport(result);
  }catch{setRefreshError('No se pudo exportar la ficha guardada.');}
  finally{setExporting(false);}
 }
 return <Card title="Ficha de requisitos">
 {spec?<><Badge tone="good">Confirmada para la revisión {spec.revision}</Badge>
 <details className="local-copy-change"><summary>Ver {spec.requirements.length} requisitos confirmados</summary>
 <ol>{spec.requirements.map(row=><li key={row.id}><span className="muted">{row.id}</span> {row.text}
 {kinds.has(row.definitionLine)&&<small className="muted"> · {requirementKinds[kinds.get(row.definitionLine)!]}</small>}
 <small className="muted"> · {integrity==='matches-extracted-text'?'Línea '+row.definitionLine+' del texto extraído':'Línea '+row.definitionLine+' de la definición'}</small></li>)}</ol></details>
 <p className="muted" aria-live="polite">{integrity?originMessage[integrity]:'Comprobando el origen de la ficha…'}</p>
 <button type="button" className="button" disabled={exporting} onClick={()=>void download()}>Descargar ficha JSON</button></>:
 <><Badge>{project.specReview?'Necesita reconfirmación':'Pendiente de confirmar'}</Badge>
 <p>{project.specReview?'La definición cambió. Revisa los requisitos de esta revisión antes de volver a confirmar.':'Revisa qué líneas describen funciones que realmente debe cumplir el proyecto.'}</p>
 <button type="button" className="button" onClick={()=>{setRefreshError('');setReviewing(true);}}>Revisar requisitos</button></>}
 {refreshError&&<Notice error>{refreshError}</Notice>}
 <p className="muted">Confirmar una ficha no inicia tareas ni ejecuta código. Si recuperas una copia como proyecto nuevo, deberás confirmar su ficha allí.</p>
 {reviewing&&<ReviewSpec key={project.revision} project={project} close={()=>setReviewing(false)} save={state=>{setReviewing(false);update(state);}} refresh={async()=>{
  try{const current=await indexedProjects.read();setReviewing(false);update(current);}
  catch{setReviewing(false);setRefreshError('No se pudo leer el proyecto guardado.');}
 }}/>}
 </Card>;
}

function ReviewSpec({project,close,save,refresh}:{project:LocalProject;close:()=>void;save:(s:LocalState)=>void;refresh:()=>Promise<void>}){
 const candidates=candidateRequirements(project.brief.requirements);
 const oversized=candidates.length>maxSpecRows;
 const [selected,setSelected]=useState<number[]>(()=>oversized?[]:candidates.map(row=>row.line));
 const [classifications,setClassifications]=useState<Record<number,RequirementKind|undefined>>({});
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[conflict,setConflict]=useState(false);
 async function confirm(){
  if(busy||conflict||!selected.length||oversized)return;
  setBusy(true);setError('');
  try{
   const lines=[...selected].sort((a,b)=>a-b);
   const r=await indexedProjects.dispatch({type:'spec.confirm',id:project.id,expected:project.revision,lines,
    classifications:lines.flatMap(line=>classifications[line]===undefined?[]:[{line,kind:classifications[line]!}]),time:new Date().toISOString()});
   save(r.state);
  }catch(e){
   if(e instanceof LocalFailure&&e.code==='CONFLICT'){
    setConflict(true);setError('La definición o ficha cambió en otra pestaña. Carga la revisión guardada antes de confirmar.');
   }else setError(e instanceof LocalFailure?e.message:'No se pudo confirmar la ficha.');
  }finally{setBusy(false);}
 }
 return <Modal title="Confirmar requisitos" close={()=>{if(!busy)close();}}>
 <p>Revisión {project.revision}. La lista se basa en las líneas de la definición guardada, no en una interpretación de IA. Desmarca títulos o notas que no sean requisitos.</p>
 {oversized?<Notice error>Hay más de {maxSpecRows} líneas de texto. Edita la definición y agrupa los requisitos antes de confirmar.</Notice>:
 <fieldset className="local-form-fields" disabled={busy||conflict}><legend>Requisitos candidatos</legend>
 <div className="local-requirements-preview" tabIndex={0} role="region" aria-label="Lista de requisitos candidatos">{candidates.map(row=><label className="local-spec-row" key={row.line}>
 <input type="checkbox" checked={selected.includes(row.line)} onChange={e=>{const checked=e.target.checked;setSelected(prev=>checked?[...prev,row.line]:prev.filter(n=>n!==row.line));}}/>
 <span><span className="muted">Línea {row.line}: </span>{row.text}</span>
 </label>)}</div></fieldset>}
 {!oversized&&selected.length>0&&<details className="local-copy-change"><summary>Clasificar requisitos seleccionados (opcional)</summary>
 <fieldset className="local-form-fields" disabled={busy||conflict}><legend>Tipo de requisito</legend>
 {candidates.filter(row=>selected.includes(row.line)).map(row=><label className="field" key={row.line}>Tipo de la línea {row.line}: {row.text}
 <select value={classifications[row.line]??''} onChange={e=>{const value=e.target.value as RequirementKind|'';setClassifications(prev=>({...prev,[row.line]:value||undefined}));}}>
 <option value="">Sin clasificar</option>{Object.entries(requirementKinds).map(([kind,label])=><option value={kind} key={kind}>{label}</option>)}
 </select></label>)}</fieldset></details>}
 {error&&<Notice error>{error}</Notice>}
 {conflict?<button type="button" className="button" onClick={()=>void refresh()}>Cargar definición guardada</button>:
 <button type="button" className="button primary" disabled={busy||oversized||!selected.length} onClick={()=>void confirm()}>Confirmar {selected.length} {selected.length===1?'requisito':'requisitos'}</button>}
 </Modal>;
}
