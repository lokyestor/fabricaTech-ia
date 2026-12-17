import {useEffect,useState,type FormEvent} from 'react';
import {Badge,Card,Field,Modal,Notice} from '../components';
import {emptyBrief,LocalFailure,localProjectStatus,maxLength,maxProjectEvents,platforms,projectEventLabels,type Brief,type Command,type LocalProject,type LocalState} from './core';
import {indexedProjects} from './indexed-db';
import {BackupActions,RestoreDialog} from './backup-view';
import {desktopHost,saveLinkedRevision} from './native';
import {RequirementsImport} from './requirements-import-view';
import {requirementsHash} from './requirements-import';
import {LocalSpec} from './spec-view';
import {LocalPolicyCard} from './policy-view';
import {CatalogCard} from './catalog-view';
import {LocalReferenceCard} from './reference-view';
import {ReferenceVerifier} from './reference-verifier-view';
import {CodeFolder} from './code-folder-view';
import {LocalCheckpoints} from './checkpoints-view';
import {FolderHistoryList,LinkedFolder,OpenProjectFolder,ProjectFolder,type FolderSaveNote} from './folder-view';
import './view.css';
function RequirementsOriginNote({brief,remove}:{brief:Brief;remove?:()=>void}){
 const {requirements,requirementsOrigin:origin}=brief;
 const [result,setResult]=useState<{text:string;hash:string|null}|null>(null);
 useEffect(()=>{
  if(!origin||!requirements.trim())return;
  let current=true;
  void requirementsHash(requirements).then(hash=>{if(current)setResult({text:requirements,hash});})
   .catch(()=>{if(current)setResult({text:requirements,hash:null});});
  return ()=>{current=false;};
 },[origin,requirements]);
 if(!origin||!requirements.trim())return null;
 const status=result?.text!==requirements?'Comprobando texto…':result.hash===null?'No se pudo comparar con el texto importado':result.hash===origin.sha256?'Coincide con el texto importado':'Texto editado después de importar';
 return <div className="local-copy-text"><p>Archivo de origen: <strong>{origin.name}</strong><br/><span aria-live="polite">{status}</span></p>
 {remove&&<button type="button" className="button" onClick={remove}>Quitar referencia al archivo</button>}</div>;
}
const base='#/local';
const projectUrl=(id:string)=>base+'/proyecto/'+encodeURIComponent(id);
const failText=(e:unknown)=>e instanceof LocalFailure?e.message:'No fue posible completar la operación. Inténtalo de nuevo.';
const labels={name:'Nombre',idea:'Qué quieres crear',audience:'Quién lo usará',requirements:'Qué debe hacer'} as const;
function BriefFields({value,onChange}:{value:Brief;onChange:(v:Brief)=>void}){
 return <>{(Object.keys(labels) as (keyof typeof labels)[]).map(k=><Field key={k} label={labels[k]} value={value[k]} onChange={v=>onChange({...value,[k]:v})} multi={k==='idea'||k==='requirements'} hint={'Hasta '+maxLength[k].toLocaleString('es-CL')+' caracteres.'} maxLength={maxLength[k]}/>)}
 <label className="field">Plataforma<select value={value.platform} onChange={e=>onChange({...value,platform:e.target.value as Brief['platform']})}>{platforms.map(p=><option key={p}>{p}</option>)}</select></label></>;
}
export function LocalWorkspace({path}:{path:string}){
 const [restore,setRestore]=useState(false),[openFolder,setOpenFolder]=useState(false);
 const isDraft=path==='/local/crear';
 const projectId=/^\/local\/proyecto\/(local-[a-f0-9-]{36})$/.exec(path)?.[1];
 const isHome=path==='/local';
 const [state,setState]=useState<LocalState|null>(null),[readError,setReadError]=useState(''),[readAttempt,setReadAttempt]=useState(0);
 useEffect(()=>{let active=true;indexedProjects.read().then(s=>{if(active){setState(s);setReadError('');}}).catch(e=>{if(active)setReadError(failText(e));});return()=>{active=false;};},[readAttempt]);
 const project=state?.projects.find(p=>p.id===projectId);
 return <div className="local-shell"><header className="top"><div className="row"><span aria-hidden className="brandmark">F</span><a className="local-brand" href={base}>FábricaTech</a><Badge tone="good">Modo local</Badge></div><a className="button" href="#/inicio">Volver a demostración</a></header>
 <main className="main local-main"><nav className="row local-nav" aria-label="Espacio local"><a className="button" href={base} aria-current={isHome?'page':undefined}>Mis proyectos locales</a><a className="button primary" href={base+'/crear'} aria-current={isDraft?'page':undefined}>Crear proyecto local</a>{isHome&&<button className="button" onClick={()=>setRestore(true)}>Recuperar una copia</button>}{isHome&&desktopHost()&&<button className="button" onClick={()=>setOpenFolder(true)}>Abrir proyecto desde carpeta</button>}</nav>
 <p className="muted">{desktopHost()?'Los proyectos quedan en el almacenamiento de esta app. Los respaldos se guardan en la carpeta que elijas.':'Los datos quedan en este navegador y perfil. No se sincronizan ni se envían.'} No pegues claves ni datos confidenciales.</p>
 {readError?<Card title="Almacenamiento no disponible"><Notice error>{readError}</Notice><button className="button" onClick={()=>{setReadError('');setReadAttempt(x=>x+1)}}>Reintentar lectura</button></Card>:!state?<p role="status">Abriendo el espacio local…</p>:isHome?
 <><h1>Mis proyectos locales</h1>{state.projects.length?<div className="grid">{state.projects.map(p=><Card key={p.id} title={p.brief.name}><Badge tone={p.specReview?.revision===p.revision?'good':undefined}>{localProjectStatus(p)}</Badge><p className="spacer">{p.brief.idea}</p><p className="muted">{p.brief.platform} · revisión {p.revision}</p><a className="button" href={projectUrl(p.id)}>Abrir proyecto: {p.brief.name}</a></Card>)}</div>:<Card title="Todavía no tienes proyectos guardados"><p>Parte por definir qué quieres crear. No se ejecutará código.</p><a href={base+'/crear'}>Empezar un proyecto local</a></Card>}
 {state.draft.brief.name&&<Card title="Borrador guardado"><p>{state.draft.brief.name}</p><a href={base+'/crear'}>Retomar borrador</a></Card>}<ReferenceVerifier/></>:
 isDraft?<LocalEditor key="draft" title="Crear proyecto local" initial={state.draft.brief} revision={state.draft.revision} update={setState}/>:
 project?<LocalProjectView key={project.id} project={project} update={setState}/>:
 <Card title="Proyecto no encontrado"><p>Este identificador no corresponde a un proyecto guardado en este perfil.</p><a href={base}>Volver a mis proyectos locales</a></Card>}
 {openFolder&&<OpenProjectFolder close={()=>setOpenFolder(false)} opened={(s,id)=>{setState(s);setOpenFolder(false);location.hash=projectUrl(id);}}/>}
 {restore&&<RestoreDialog close={()=>setRestore(false)} restored={(s,id)=>{setState(s);setRestore(false);location.hash=projectUrl(id);}}/>}
 </main><footer className="statusbar muted">Almacenamiento local · Sin ejecución, publicación ni IA conectadas</footer></div>;
}
function LocalProjectView({project,update}:{project:LocalProject;update:(s:LocalState)=>void}){
 const [editing,setEditing]=useState(false),[folderNote,setFolderNote]=useState<FolderSaveNote|null>(null);
 const showDate=(x:string)=>new Intl.DateTimeFormat('es-CL',{dateStyle:'medium',timeStyle:'short'}).format(new Date(x));
 if(editing)return <LocalEditor title="Editar proyecto local" initial={project.brief} revision={project.revision} project={project} update={update} done={note=>{if(note!==undefined)setFolderNote(note);setEditing(false);}}/>;
 return <><h1>{project.brief.name}</h1><div className="local-detail"><Card title="Definición guardada"><dl><dt>Qué quieres crear</dt><dd>{project.brief.idea}</dd><dt>Quién lo usará</dt><dd>{project.brief.audience}</dd><dt>Qué debe hacer</dt><dd>{project.brief.requirements}<RequirementsOriginNote brief={project.brief}/></dd><dt>Plataforma</dt><dd>{project.brief.platform}</dd></dl><button className="button primary" onClick={()=>setEditing(true)}>Editar proyecto</button></Card>
 <Card title="Estado y revisión"><Badge tone={project.specReview?.revision===project.revision?'good':undefined}>{localProjectStatus(project)}</Badge><dl><dt>Revisión actual</dt><dd>{project.revision}</dd><dt>Último guardado</dt><dd>{showDate(project.updatedAt)}</dd></dl><p>Todavía no hay ejecución automática del proyecto.</p><BackupActions project={project}/><ProjectFolder project={project}/><CodeFolder key={project.id} project={project} update={update}/><LinkedFolder project={project} note={folderNote} onNote={setFolderNote}/>{project.folderHistory&&<details className="local-copy-change"><summary>Último historial leído de carpeta</summary><FolderHistoryList history={project.folderHistory}/></details>}</Card></div><LocalSpec project={project} update={update}/><LocalPolicyCard project={project} update={update}/><LocalReferenceCard project={project} update={update}/><CatalogCard key={project.id} project={project} update={update}/>
 <LocalCheckpoints project={project} showDate={showDate} restored={(state,id)=>{update(state);location.hash=projectUrl(id);}} refresh={update}/>
 <Card title="Actividad del proyecto">{project.events?<details className="local-copy-change">
 <summary>Ver actividad en este perfil ({project.events.length})</summary>
 <ul>{[...project.events].reverse().map(event=><li key={event.kind+':'+event.revision}>
 {projectEventLabels[event.kind]} · revisión {event.revision} · <time dateTime={event.at}>{showDate(event.at)}</time>
 </li>)}</ul>
 <p className="muted">Hasta {maxProjectEvents} eventos recientes de este perfil. No incluye copias de carpeta ni ejecuciones.</p>
 </details>:<p className="muted">Todavía no hay actividad registrada en este perfil.</p>}</Card></>;
}
function LocalEditor({title,initial,revision,project,update,done}:{title:string;initial:Brief;revision:number;project?:LocalProject;update:(s:LocalState)=>void;done?:(note?:FolderSaveNote|null)=>void}){
 const [brief,setBrief]=useState({...emptyBrief,...initial}),[baseRevision,setBaseRevision]=useState(revision),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[conflict,setConflict]=useState<{state:LocalState;current:Brief;revision:number}|null>(null);
 const [importingRequirements,setImportingRequirements]=useState(false);
 async function run(type:Command['type']){
  if(busy)return;
  setBusy(true);setError('');setNotice('');
  try{
   let cmd:Command;
   if(type==='project.create')cmd={type,brief,expected:baseRevision,id:'local-'+crypto.randomUUID(),time:new Date().toISOString()};
   else if(type==='project.update'&&project)cmd={type,brief,expected:baseRevision,id:project.id,time:new Date().toISOString()};
   else cmd={type:'draft.save',brief,expected:baseRevision};
   const out=await indexedProjects.dispatch(cmd);
   update(out.state);
   if(type==='project.create'&&out.project){location.hash=projectUrl(out.project.id);return;}
   if(type==='project.update'){
    let note:FolderSaveNote|null=null;
    if(desktopHost()&&out.project&&out.project.revision!==baseRevision){
     try{
      const saved=await saveLinkedRevision(out.project);
      if(saved!==null)note={text:'Edición guardada en la app y revisión '+out.project.revision+' verificada en carpeta.'};
     }catch(e){note={text:'Edición guardada en la app, pero la copia en carpeta falló. '+(typeof e==='string'?e:'Puedes reintentar desde el proyecto.'),error:true};}
    }
    done?.(out.project?.revision===baseRevision?undefined:note);return;
   }
   setBaseRevision(out.state.draft.revision);setNotice('Borrador guardado en este navegador.');
  }catch(e){
   setError(failText(e));
   if(e instanceof LocalFailure&&e.code==='CONFLICT'){
    try{const current=await indexedProjects.read();const record=project?current.projects.find(p=>p.id===project.id):current.draft;if(record)setConflict({state:current,current:record.brief,revision:record.revision});}
    catch(cause){setError(failText(cause));}
   }
  }finally{setBusy(false);}
 }
 const submit=(e:FormEvent)=>{e.preventDefault();void run(project?'project.update':'project.create');};
 return <><h1>{title}</h1><form className="card" onSubmit={submit}><fieldset className="local-form-fields" disabled={busy}><legend className="eyebrow">Definición</legend><BriefFields value={brief} onChange={setBrief}/><RequirementsOriginNote brief={brief} remove={()=>setBrief(({requirementsOrigin:_,...rest})=>rest)}/><button type="button" className="button" onClick={()=>setImportingRequirements(true)}>Cargar requisitos de archivo</button></fieldset>
 {error&&<Notice error>{error}</Notice>}{notice&&<Notice>{notice}</Notice>}
 <div className="row spacer">{!project&&<button type="button" className="button" disabled={busy} onClick={()=>void run('draft.save')}>Guardar borrador local</button>}{done&&<button type="button" disabled={busy} className="button" onClick={()=>done()}>Cancelar edición</button>}<button type="submit" className="button primary" disabled={busy}>{busy?'Guardando…':project?'Guardar cambios':'Guardar proyecto local'}</button></div>
 </form>{importingRequirements&&<RequirementsImport current={brief.requirements} close={()=>setImportingRequirements(false)} apply={source=>{setBrief(prev=>({...prev,requirements:source.text,requirementsOrigin:{name:source.name,sha256:source.sha256}}));setError('');setNotice('Texto incorporado al formulario. Todavía no se ha guardado.');setImportingRequirements(false);}}/>}{conflict&&<Modal title="Hay una revisión más reciente" close={()=>setConflict(null)}>
 <p>Se guardó la revisión {conflict.revision} en otra pestaña. Puedes conservar tu edición sin guardarla o cargar la versión reciente; cargarla reemplaza solo lo que estabas editando en pantalla.</p>
 <dl>{(Object.keys(labels) as (keyof typeof labels)[]).map(k=><div key={k}><dt>{labels[k]} en la versión guardada</dt><dd>{conflict.current[k]||'Sin completar'}</dd></div>)}</dl>
 <div className="row"><button className="button" onClick={()=>setConflict(null)}>Conservar mi edición</button><button className="button primary" onClick={()=>{update(conflict.state);setBrief(conflict.current);setBaseRevision(conflict.revision);setError('');setNotice('Versión reciente cargada.');setConflict(null);}}>Cargar versión reciente</button></div></Modal>}</>;
}
