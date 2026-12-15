import {useState} from 'react';
import {Badge,Card,Modal,Notice} from '../components';
import {LocalFailure,type LocalProject,type LocalState} from './core';
import {indexedProjects} from './indexed-db';
import {currentPolicyReview,localControls,localPolicyBaseline,localPolicyEvidence,type LocalControl,type PolicySource} from './policy';
import {confirmedSpec} from './spec';
import {readRequirementsFile} from './requirements-import';

function downloadEvidence(project:LocalProject){
 const evidence=localPolicyEvidence(project);
 if(!evidence)return;
 const url=URL.createObjectURL(new Blob([JSON.stringify(evidence,null,2)+'\n'],{type:'application/json'}));
 const anchor=document.createElement('a');anchor.href=url;
 anchor.download='politica-local-'+project.id+'-r'+project.revision+'.json';
 anchor.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
export function LocalPolicyCard({project,update}:{project:LocalProject;update:(state:LocalState)=>void}){
 const [opened,setOpened]=useState(false);
 const review=currentPolicyReview(project),spec=confirmedSpec(project);
 return <Card title="Política local">
 <Badge tone={review?'good':undefined}>{review?'Política revisada para la revisión '+review.revision:project.policyReview?'Política por revisar de nuevo':'Política pendiente de revisar'}</Badge>
 <p>Base local v{localPolicyBaseline.version}. Esta ficha no habilita proveedores, instalaciones, ejecución ni publicación.</p>
 {project.policyReview?.source&&<p className="local-copy-text">Referencia privada: {project.policyReview.source.name}</p>}
 <details className="local-copy-change"><summary>Ver controles locales</summary>
 <ul>{localControls.map(control=>{
  const mapped=review?.mappings.find(row=>row.control===control);
  return <li key={control}>{localPolicyBaseline.controls[control].label}{mapped?' · REQ-R'+project.revision+'-L'+mapped.line:' · Base local, sin vínculo'}</li>;
 })}</ul></details>
 {spec?<div className="row"><button type="button" className="button" onClick={()=>setOpened(true)}>{review?'Editar vínculos de política':'Revisar política local'}</button>
 {review&&<button type="button" className="button" onClick={()=>downloadEvidence(project)}>Descargar registro de política</button>}</div>:
 <p className="muted">Primero confirma los requisitos de la revisión actual.</p>}
 {opened&&spec&&<PolicyEditor key={project.revision+':'+(project.policyReview?.serial??0)} project={project} spec={spec} close={()=>setOpened(false)} update={s=>{setOpened(false);update(s);}}/>}
 </Card>;
}

function PolicyEditor({project,spec,close,update}:{project:LocalProject;spec:NonNullable<ReturnType<typeof confirmedSpec>>;close:()=>void;update:(state:LocalState)=>void}){
 const [links,setLinks]=useState<Partial<Record<LocalControl,number>>>(()=>Object.fromEntries((currentPolicyReview(project)?.mappings??[]).map(row=>[row.control,row.line])));
 const [source,setSource]=useState<PolicySource|null>(project.policyReview?.source??null);
 const [loading,setLoading]=useState(false);
 const [sourceError,setSourceError]=useState('');
 const [busy,setBusy]=useState(false),[conflict,setConflict]=useState(false),[error,setError]=useState('');
 async function loadSource(file?:File){
  if(!file||busy||loading||conflict)return;
  setLoading(true);setSourceError('');
  try{setSource(await readRequirementsFile(file));}
  catch(e){setSourceError(e instanceof LocalFailure?e.message:'No se pudo leer la referencia de política.');}
  finally{setLoading(false);}
 }
 async function save(){
  if(busy||loading||conflict)return;
  setBusy(true);setError('');
  try{
   const mappings=localControls.flatMap(control=>links[control]===undefined?[]:[{control,line:links[control]!}]);
   const r=await indexedProjects.dispatch({type:'policy.save',id:project.id,expected:project.revision,expectedSerial:project.policyReview?.serial??0,mappings,source,time:new Date().toISOString()});
   update(r.state);
  }catch(e){
   if(e instanceof LocalFailure&&e.code==='CONFLICT'){
    setConflict(true);setError('La ficha o la política cambió en otra pestaña. Carga lo guardado antes de editar.');
   }else setError(e instanceof LocalFailure?e.message:'No se pudo guardar la política local.');
  }finally{setBusy(false);}
 }
 async function reload(){
  if(busy)return;setBusy(true);
  try{update(await indexedProjects.read());}catch{setError('No se pudo leer la política guardada.');}finally{setBusy(false);}
 }
 return <Modal title="Revisar política local" close={()=>{if(!busy&&!loading)close();}}>
 <p>Vincula un requisito confirmado si describe ese control. Puedes dejarlo sin vínculo: la restricción local se mantiene.</p>
 <details className="local-copy-change"><summary>Leer requisitos confirmados</summary>
 <ol>{spec.requirements.map(row=><li className="local-copy-text" key={row.id}>{row.id}: {row.text}</li>)}</ol></details>
 <fieldset className="local-form-fields" disabled={busy||conflict}><legend>Controles y requisitos relacionados</legend>
 {localControls.map(control=><label className="field" key={control}>{localPolicyBaseline.controls[control].label}
 <select value={links[control]??''} onChange={e=>{const value=e.target.value;setLinks(current=>({...current,[control]:value?Number(value):undefined}));}}>
 <option value="">Sin vínculo</option>{spec.requirements.map(row=><option key={row.id} value={row.definitionLine}>{row.id}</option>)}
 </select></label>)}</fieldset>
 <fieldset className="local-form-fields" disabled={busy||loading||conflict}>
 <legend>Referencia corporativa (opcional)</legend>
 <p>Se guarda en este perfil, separada de los requisitos. No se exporta ni cambia los permisos. Evita documentos confidenciales.</p>
 <label className="field">Archivo de política corporativa<input type="file" accept=".txt,.md,.docx,.pdf"
  onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';void loadSource(file);}}/></label>
 {source&&<><details className="local-copy-change"><summary>Ver referencia: {source.name}</summary>
 <div className="local-requirements-preview" role="region" aria-label="Texto de política corporativa" tabIndex={0}>{source.text}</div></details>
 <button type="button" className="button" onClick={()=>{setSource(null);setSourceError('');}}>Quitar referencia corporativa</button></>}
 </fieldset>
 {loading&&<p role="status">Leyendo referencia corporativa…</p>}{sourceError&&<Notice error>{sourceError}</Notice>}
 <p className="muted">Es una clasificación manual. No acredita cumplimiento legal ni concede permisos.</p>
 {error&&<Notice error>{error}</Notice>}
 {conflict?<button type="button" className="button" disabled={busy} onClick={()=>void reload()}>Cargar política guardada</button>:
 <button type="button" className="button primary" disabled={busy||loading} onClick={()=>void save()}>Guardar revisión de política</button>}
 </Modal>;
}
