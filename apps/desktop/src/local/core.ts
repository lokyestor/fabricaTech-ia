import {isSpecSelection,maxSpecRows,parseClassifications,type Classification,type SpecReview} from './spec.ts';
import {localPolicyBaseline,parseMappings,type LocalPolicyReview,type PolicyMapping,type PolicySource} from './policy.ts';
export const platforms=['Web','Móvil','Escritorio'] as const;
export type Platform=typeof platforms[number];
export type RequirementsOrigin={name:string;sha256:string};
export type Brief={name:string;idea:string;audience:string;requirements:string;platform:Platform;requirementsOrigin?:RequirementsOrigin};
const hiddenOrPath=/[\/\\\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
export function validSourceName(name:string):boolean{
 return name.length<=255&&/\.(txt|md|docx|pdf)$/i.test(name)&&!hiddenOrPath.test(name);
}
export type HistoryEntry={revision:number;savedAt:string};
export const maxFolderHistory=256;
export const projectEventLabels={
 created:'Proyecto creado',
 restored:'Respaldo recuperado como proyecto nuevo',
 opened:'Proyecto abierto desde carpeta en este perfil',
 updated:'Cambios guardados',
 confirmed:'Requisitos confirmados',
} as const;
type ProjectEventKind=keyof typeof projectEventLabels;
type ProjectEvent={kind:ProjectEventKind;revision:number;at:string};
export const maxProjectEvents=100;
export const maxLocalCheckpoints=10;
export type LocalCheckpoint={schema:1;revision:number;savedAt:string;brief:Brief};
export type LocalProject={schema:1;id:string;createdAt:string;updatedAt:string;revision:number;brief:Brief;specReview?:SpecReview;folderHistory?:HistoryEntry[];events?:ProjectEvent[];checkpoints?:LocalCheckpoint[];policyReview?:LocalPolicyReview};
export type LocalDraft={schema:1;revision:number;brief:Brief};
export type LocalState={schema:1;draft:LocalDraft;projects:LocalProject[]};
export type FailureCode='INVALID'|'CONFLICT'|'UNAVAILABLE'|'CORRUPT';
export class LocalFailure extends Error {
 readonly code:FailureCode;
 constructor(code:FailureCode,message:string){super(message);this.name='LocalFailure';this.code=code;}
}
export const emptyBrief:Brief={name:'',idea:'',audience:'',requirements:'',platform:'Web'};
export const makeState=():LocalState=>({schema:1,draft:{schema:1,revision:0,brief:{...emptyBrief}},projects:[]});
export const maxLength={name:100,idea:4000,audience:500,requirements:8000} as const;
const fields=['name','idea','audience','requirements'] as const;
const isObject=(x:unknown):x is Record<string,unknown>=>typeof x==='object'&&x!==null&&!Array.isArray(x);
const rev=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
export function exactTime(x:unknown):x is string {
 return typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)
 &&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
}
function parseProjectEvents(value:unknown,project:LocalProject):ProjectEvent[]{
 if(!Array.isArray(value)||!value.length||value.length>maxProjectEvents)throw Error();
 let previous:ProjectEvent|undefined;
 const events=value.map((row):ProjectEvent=>{
  if(!isObject(row)||typeof row.kind!=='string'||!Object.hasOwn(projectEventLabels,row.kind)
   ||!rev(row.revision)||row.revision<1||row.revision>project.revision||!exactTime(row.at))throw Error();
  const kind=row.kind as ProjectEventKind;
  if(kind==='created'||kind==='restored'||kind==='opened'){
   if(previous||(kind!=='opened'&&row.revision!==1))throw Error();
  }else if(previous){
   if(kind==='updated'?row.revision!==previous.revision+1:row.revision!==previous.revision||previous.kind==='confirmed')throw Error();
  }
  previous={kind,revision:row.revision,at:row.at};
  return previous;
 });
 const last=events.at(-1)!;
 const currentReview=project.specReview?.revision===project.revision;
 if(last.revision!==project.revision||(last.kind==='confirmed')!==currentReview
  ||(currentReview&&last.at!==project.specReview?.confirmedAt))throw Error();
 return events;
}
function recordProjectEvent(project:LocalProject,kind:ProjectEventKind,at:string):LocalProject{
 if(!exactTime(at))throw new LocalFailure('INVALID','La fecha de la actividad local no es válida.');
 return {...project,events:[...(project.events??[]),{kind,revision:project.revision,at}].slice(-maxProjectEvents)};
}
export function localProjectStatus(project:LocalProject){
 return project.specReview?.revision===project.revision?'Requisitos confirmados':
  project.specReview?'Requisitos por reconfirmar':'Pendiente de revisar requisitos';
}
export function parseFolderHistory(value:unknown,maxRevision:number):HistoryEntry[]{
 const invalid=()=>new LocalFailure('INVALID','El historial de la carpeta no es válido.');
 if(!Array.isArray(value)||!value.length||value.length>maxFolderHistory)throw invalid();
 let previous=0;
 return value.map(row=>{
  if(!isObject(row)||!rev(row.revision)||row.revision<=previous||row.revision>maxRevision||!exactTime(row.savedAt))throw invalid();
  previous=row.revision;
  return {revision:row.revision,savedAt:row.savedAt};
 });
}
export function parseBrief(value:unknown,complete=false):Brief {
 if(!isObject(value))throw new LocalFailure('INVALID','La definición del proyecto no es válida.');
 const brief={...emptyBrief};
 for(const key of fields){const v=value[key];if(typeof v!=='string'||v.length>maxLength[key])throw new LocalFailure('INVALID','Revisa el formato y la longitud de los campos.');brief[key]=v.trim();}
 const target=value.platform;
 if(!platforms.some(p=>p===target))throw new LocalFailure('INVALID','Selecciona una plataforma válida.');
 brief.platform=target as Platform;
 const origin=value.requirementsOrigin;
 if(origin!==undefined){
  if(!isObject(origin)||typeof origin.name!=='string'||!validSourceName(origin.name)
   ||typeof origin.sha256!=='string'||!/^[a-f0-9]{64}$/.test(origin.sha256))
   throw new LocalFailure('INVALID','El origen de los requisitos no es válido.');
  if(brief.requirements)brief.requirementsOrigin={name:origin.name,sha256:origin.sha256};
 }
 if(complete&&fields.some(key=>!brief[key]))throw new LocalFailure('INVALID','Completa nombre, idea, público y funciones antes de guardar el proyecto.');
 return brief;
}
function parseLocalCheckpoints(value:unknown,currentRevision:number):LocalCheckpoint[]{
 if(!Array.isArray(value)||!value.length||value.length>maxLocalCheckpoints)throw Error();
 let previous=0;
 return value.map(row=>{
  if(!isObject(row)||row.schema!==1||!rev(row.revision)||row.revision<=previous||row.revision>=currentRevision||!exactTime(row.savedAt))throw Error();
  previous=row.revision;
  return {schema:1,revision:row.revision,savedAt:row.savedAt,brief:parseBrief(row.brief,true)};
 });
}
function parsePolicySource(value:unknown):PolicySource{
 if(!isObject(value)||typeof value.name!=='string'||!validSourceName(value.name)
  ||typeof value.sha256!=='string'||!/^[a-f0-9]{64}$/.test(value.sha256)
  ||typeof value.text!=='string'||!value.text||value.text!==value.text.trim()
  ||value.text.length>maxLength.requirements||/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/u.test(value.text))
  throw new LocalFailure('INVALID','La referencia de política no es válida.');
 return {name:value.name,sha256:value.sha256,text:value.text};
}
export function readState(x:unknown):LocalState {
 if(x===undefined)return makeState();
 try{
  if(!isObject(x)||x.schema!==1||!isObject(x.draft)||x.draft.schema!==1||!rev(x.draft.revision)||!Array.isArray(x.projects))throw Error();
  const draft:LocalDraft={schema:1,revision:x.draft.revision,brief:parseBrief(x.draft.brief)};
  const ids=new Set<string>();
  const projects=x.projects.map((p):LocalProject=>{
   if(!isObject(p)||p.schema!==1||typeof p.id!=='string'||!/^local-[a-f0-9-]{36}$/.test(p.id)||ids.has(p.id)
    ||!rev(p.revision)||p.revision===0||typeof p.createdAt!=='string'||typeof p.updatedAt!=='string'
    ||!Number.isFinite(Date.parse(p.createdAt))||!Number.isFinite(Date.parse(p.updatedAt))||Date.parse(p.updatedAt)<Date.parse(p.createdAt))throw Error();
   const brief=parseBrief(p.brief,true);
   const project:LocalProject={schema:1,id:p.id,revision:p.revision,createdAt:p.createdAt,updatedAt:p.updatedAt,brief};
   const review=p.specReview;
   if(review!==undefined){
    if(!isObject(review)||review.schema!==1||!rev(review.revision)||review.revision<1||review.revision>p.revision
     ||typeof review.confirmedAt!=='string'||!Number.isFinite(Date.parse(review.confirmedAt))
     ||!Array.isArray(review.lines)||!review.lines.length||review.lines.length>maxSpecRows
     ||!review.lines.every((l,i,a)=>typeof l==='number'&&Number.isSafeInteger(l)&&l>=1&&l<=maxLength.requirements&&(i===0||a[i-1]<l))
     ||(review.revision===p.revision&&!isSpecSelection(brief.requirements,review.lines)))throw Error();
    const classifications=parseClassifications(review.classifications,review.lines);
    if(!classifications)throw Error();
    project.specReview={schema:1,revision:review.revision,confirmedAt:review.confirmedAt,lines:[...review.lines],...(classifications.length?{classifications}:{})};
   }
   if(p.folderHistory!==undefined)project.folderHistory=parseFolderHistory(p.folderHistory,p.revision);
   if(p.events!==undefined)project.events=parseProjectEvents(p.events,project);
   if(p.checkpoints!==undefined)project.checkpoints=parseLocalCheckpoints(p.checkpoints,p.revision);
   if(p.policyReview!==undefined){
    const policy=p.policyReview;
    if(!isObject(policy)||policy.schema!==1||policy.baselineVersion!==localPolicyBaseline.version
     ||!rev(policy.revision)||policy.revision<1||policy.revision>p.revision||!rev(policy.serial)||policy.serial<1||!exactTime(policy.reviewedAt)
     ||!project.specReview||policy.revision>project.specReview.revision)throw Error();
    const mappings=parseMappings(policy.mappings,policy.revision===project.specReview.revision?project.specReview.lines:undefined);
    if(!mappings)throw Error();
    project.policyReview={schema:1,baselineVersion:localPolicyBaseline.version,revision:policy.revision,serial:policy.serial,reviewedAt:policy.reviewedAt,mappings,...(policy.source===undefined?{}:{source:parsePolicySource(policy.source)})};
   }
   ids.add(p.id);return project;
  });
  return {schema:1,draft,projects};
 }catch{throw new LocalFailure('CORRUPT','Los datos guardados no coinciden con esta versión. No se sobrescribieron.');}
}
export type Command=
 |{type:'draft.save';brief:Brief;expected:number}
 |{type:'project.create';brief:Brief;expected:number;id:string;time:string}
 |{type:'project.import';brief:Brief;id:string;time:string}
 |{type:'project.recoverRevision';id:string;expected:number;revision:number;newId:string;time:string}
 |{type:'project.update';brief:Brief;expected:number;id:string;time:string}
 |{type:'spec.confirm';lines:number[];classifications?:Classification[];expected:number;id:string;time:string}
 |{type:'policy.save';id:string;expected:number;expectedSerial:number;mappings:PolicyMapping[];source?:PolicySource|null;time:string}
 |{type:'project.openFolder';id:string;revision:number;brief:Brief;history:HistoryEntry[];time:string};
export type Outcome={state:LocalState;project?:LocalProject};
function match(actual:number,expected:number){if(actual!==expected)throw new LocalFailure('CONFLICT','Otra pestaña guardó una versión más reciente. Tu edición sigue aquí; revisa lo guardado antes de intentar de nuevo.');}
export function applyCommand(s:LocalState,command:Command):Outcome {
 switch(command.type){
 case 'draft.save':{
  match(s.draft.revision,command.expected);
  const brief=parseBrief(command.brief);
  return {state:{...s,draft:{schema:1,revision:s.draft.revision+1,brief}}};
 }
 case 'project.import':
 case 'project.create':{
  if(command.type==='project.create')match(s.draft.revision,command.expected);
  if(!/^local-[a-f0-9-]{36}$/.test(command.id)||!Number.isFinite(Date.parse(command.time))||s.projects.some(p=>p.id===command.id))throw new LocalFailure('INVALID','No se pudo generar un identificador único.');
  const brief=parseBrief(command.brief,true);
  const project=recordProjectEvent({schema:1,id:command.id,createdAt:command.time,updatedAt:command.time,revision:1,brief},command.type==='project.import'?'restored':'created',command.time);
  return {state:{schema:1,projects:[project,...s.projects],draft:command.type==='project.import'?s.draft:{schema:1,revision:s.draft.revision+1,brief:{...emptyBrief}}},project};
 }
 case 'project.recoverRevision':{
  const current=s.projects.find(p=>p.id===command.id);
  if(!current)throw new LocalFailure('INVALID','El proyecto no existe en este perfil.');
  match(current.revision,command.expected);
  const checkpoint=current.checkpoints?.find(row=>row.revision===command.revision);
  if(!checkpoint)throw new LocalFailure('INVALID','La revisión no está disponible en este perfil.');
  const suffix=' (recuperado r'+checkpoint.revision+')';
  let name='';
  for(const ch of checkpoint.brief.name){
   if(name.length+ch.length+suffix.length>maxLength.name)break;
   name+=ch;
  }
  name=name.trimEnd()+suffix;
  return applyCommand(s,{type:'project.import',id:command.newId,time:command.time,brief:{...checkpoint.brief,name}});
 }
 case 'project.openFolder':{
  const {id,revision}=command;
  if(!/^local-[a-f0-9-]{36}$/.test(id)||!rev(revision)||revision<1)throw new LocalFailure('INVALID','La identidad del proyecto no es válida.');
  const brief=parseBrief(command.brief,true);
  const folderHistory=parseFolderHistory(command.history,revision);
  const latest=folderHistory.at(-1)!;
  if(latest.revision!==revision)throw new LocalFailure('INVALID','La última copia no coincide con el historial.');
  const existing=s.projects.find(p=>p.id===id);
  if(existing){
   if(existing.revision!==revision||JSON.stringify(existing.brief)!==JSON.stringify(brief))
    throw new LocalFailure('CONFLICT','Este perfil ya tiene una versión distinta de ese proyecto. No se reemplazó. Puedes recuperar un respaldo como proyecto nuevo.');
   const merged=new Map((existing.folderHistory??[]).map(row=>[row.revision,row]));
   for(const row of folderHistory){const old=merged.get(row.revision);if(!old||row.savedAt>old.savedAt)merged.set(row.revision,row);}
   const history=[...merged.values()].sort((a,b)=>a.revision-b.revision);
   if(history.length>maxFolderHistory)throw new LocalFailure('INVALID','El historial combinado supera el máximo permitido.');
   if(JSON.stringify(existing.folderHistory)===JSON.stringify(history))return {state:s,project:existing};
   const project:LocalProject={...existing,folderHistory:history};
   return {state:{...s,projects:s.projects.map(p=>p.id===id?project:p)},project};
  }
  const createdAt=folderHistory.reduce((earliest,row)=>row.savedAt<earliest?row.savedAt:earliest,latest.savedAt);
  const project=recordProjectEvent({schema:1,id,revision,brief,createdAt,updatedAt:latest.savedAt,folderHistory},'opened',command.time);
  return {state:{...s,projects:[project,...s.projects]},project};
 }
 case 'spec.confirm':{
  const current=s.projects.find(p=>p.id===command.id);
  if(!current)throw new LocalFailure('INVALID','El proyecto no existe en este perfil.');
  match(current.revision,command.expected);
  if(!Array.isArray(command.lines)||!isSpecSelection(current.brief.requirements,command.lines)||!Number.isFinite(Date.parse(command.time)))
   throw new LocalFailure('INVALID','Selecciona al menos un requisito válido antes de confirmar.');
  const classifications=parseClassifications(command.classifications,command.lines);
  if(!classifications)throw new LocalFailure('INVALID','Solo se pueden clasificar requisitos seleccionados.');
  if(current.specReview?.revision===current.revision){
   if(JSON.stringify(current.specReview.lines)===JSON.stringify(command.lines)
    &&JSON.stringify(current.specReview.classifications??[])===JSON.stringify(classifications))return {state:s,project:current};
   throw new LocalFailure('CONFLICT','Esta revisión ya tiene una ficha confirmada. Ábrela de nuevo para verla.');
  }
  const project=recordProjectEvent({...current,specReview:{schema:1,revision:current.revision,confirmedAt:command.time,lines:[...command.lines],...(classifications.length?{classifications}:{})}},'confirmed',command.time);
  return {state:{...s,projects:s.projects.map(p=>p.id===project.id?project:p)},project};
 }
 case 'policy.save':{
  const current=s.projects.find(p=>p.id===command.id);
  if(!current)throw new LocalFailure('INVALID','El proyecto no existe en este perfil.');
  match(current.revision,command.expected);
  if(current.specReview?.revision!==current.revision)throw new LocalFailure('INVALID','Confirma los requisitos de esta revisión antes de vincular una política.');
  match(current.policyReview?.serial??0,command.expectedSerial);
  const mappings=parseMappings(command.mappings,current.specReview.lines);
  const serial=(current.policyReview?.serial??0)+1;
  if(!mappings||!exactTime(command.time)||!Number.isSafeInteger(serial))throw new LocalFailure('INVALID','Los controles o sus referencias no son válidos.');
  const source=command.source===undefined?current.policyReview?.source:command.source===null?undefined:parsePolicySource(command.source);
  if(current.policyReview?.revision===current.revision&&JSON.stringify(current.policyReview.mappings)===JSON.stringify(mappings)
   &&JSON.stringify(current.policyReview.source)===JSON.stringify(source))return {state:s,project:current};
  const project:LocalProject={...current,policyReview:{schema:1,baselineVersion:localPolicyBaseline.version,revision:current.revision,serial,reviewedAt:command.time,mappings,...(source?{source}:{})}};
  return {state:{...s,projects:s.projects.map(p=>p.id===project.id?project:p)},project};
 }
 case 'project.update':{
  const current=s.projects.find(p=>p.id===command.id);
  if(!current)throw new LocalFailure('INVALID','El proyecto no existe en este perfil.');
  match(current.revision,command.expected);
  const brief=parseBrief(command.brief,true);
  if(JSON.stringify(current.brief)===JSON.stringify(brief))return {state:s,project:current};
  if(!Number.isFinite(Date.parse(command.time)))throw new LocalFailure('INVALID','La fecha de actualización no es válida.');
  const updatedAt=Date.parse(command.time)<Date.parse(current.updatedAt)?current.updatedAt:command.time;
  if(!Number.isSafeInteger(current.revision+1))throw new LocalFailure('INVALID','El proyecto alcanzó el límite de revisiones.');
  const previousSavedAt=new Date(current.updatedAt).toISOString();
  if(!exactTime(previousSavedAt))throw new LocalFailure('INVALID','La fecha de la revisión anterior no se puede conservar.');
  const checkpoint:LocalCheckpoint={schema:1,revision:current.revision,savedAt:previousSavedAt,brief:current.brief};
  const checkpoints=[...(current.checkpoints??[]),checkpoint].slice(-maxLocalCheckpoints);
  const project=recordProjectEvent({...current,brief,updatedAt,revision:current.revision+1,checkpoints},'updated',command.time);
  return {state:{...s,projects:s.projects.map(p=>p.id===project.id?project:p)},project};
 }
 }
}
export interface ProjectStorage {read():Promise<LocalState>;dispatch(command:Command):Promise<Outcome>;}
