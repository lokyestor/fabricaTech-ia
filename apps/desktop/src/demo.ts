export type RunState='RUNNING'|'PAUSE_REQUESTED'|'PAUSED_SAFE'|'RESUME_PREFLIGHT'|'RESUMING'|'BLOCKED_STATE_DRIFT';
export type Project={id:string;name:string;idea:string;platform:string;status:'En preparación'|'En ejecución'|'Archivado'};
export type Draft={name:string;idea:string;audience:string;features:string;interpretation:string;style:string;platform:string;workspace:string;document:string};
export type State={projects:Project[];runs:Record<string,RunState>;blocked:Record<string,boolean>;changes:Record<string,string>};
export type Result<T>= {ok:true;demo:true;data:T}|{ok:false;demo:true;code:'NO_EXISTE'|'ESTADO_INVALIDO';message:string};
export interface UiGateway {
 snapshot():State;
 subscribe(fn:()=>void):()=>void;
 create(draft:Draft):Result<Project>;
 archive(id:string):Result<Project>;
 pause(id:string):Promise<Result<RunState>>;
 resume(id:string,drift:boolean):Promise<Result<RunState>>;
 propose(id:string,request:string):Result<string>;
 resolveFixture(id:string):Result<boolean>;
 reset():void;
}
export const blankDraft:Draft={name:'',idea:'',audience:'',features:'',interpretation:'',style:'Sobrio',platform:'Web',workspace:'Ejemplo / espacio-local',document:''};
export const projectStatus:Record<RunState,string>={RUNNING:'En ejecución',PAUSE_REQUESTED:'Preparando pausa segura',PAUSED_SAFE:'En pausa',RESUME_PREFLIGHT:'Comprobando estado',RESUMING:'Reanudando',BLOCKED_STATE_DRIFT:'Requiere atención'};
export function validateDraft(d:Draft,step:number):string{
 if(step===0&&!d.name.trim())return 'Escribe un nombre para tu proyecto.';
 if(step===0&&!d.idea.trim())return 'Describe qué aplicación quieres crear.';
 if(step===1&&(!d.audience.trim()||!d.features.trim()))return 'Indica quién la usará y qué debe hacer.';
 if(step===2&&!d.interpretation.trim())return 'Confirma o corrige la interpretación de ejemplo.';
 if(step===4&&!d.workspace.trim())return 'Escribe una carpeta ficticia de trabajo.';
 return '';
}
const seed=():State=>({projects:[{id:'tienda',name:'Tienda Bruma',idea:'Un catálogo web para recibir pedidos de una tienda ficticia.',platform:'Web',status:'En ejecución'},{id:'agenda',name:'Agenda de taller',idea:'Organizar las reservas de un taller ficticio.',platform:'Escritorio',status:'En preparación'}],runs:{tienda:'RUNNING'},blocked:{tienda:true},changes:{}});
const ok=<T>(data:T):Result<T>=>({ok:true,demo:true,data});
const fail=(code:'NO_EXISTE'|'ESTADO_INVALIDO',message:string):Result<never>=>({ok:false,demo:true,code,message});
export function createMockGateway(delay=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms))):UiGateway {
 let state=seed(), counter=0, generation=0;
 const listeners=new Set<()=>void>();
 const update=(next:State)=>{state=next;for(const handle of listeners)handle();};
 const project=(id:string)=>state.projects.find(p=>p.id===id&&p.status!=='Archivado');
 const run=(id:string,value:RunState)=>{update({...state,runs:{...state.runs,[id]:value}});return ok(value);};
 return {
 snapshot:()=>state, subscribe(fn){listeners.add(fn);return()=>{listeners.delete(fn);};},
 create(d){for(let i=0;i<6;i++){const invalid=validateDraft(d,i);if(invalid)return fail('ESTADO_INVALIDO',invalid);}
 const p:Project={id:'demo-'+(++counter),name:d.name.trim(),idea:d.idea.trim(),platform:d.platform,status:'En ejecución'};
 update({...state,projects:[p,...state.projects],runs:{...state.runs,[p.id]:'RUNNING'}});return ok(p);},
 archive(id){const p=project(id);if(!p)return fail('NO_EXISTE','El proyecto no está disponible.');const a:Project={...p,status:'Archivado'};update({...state,projects:state.projects.map(x=>x.id===id?a:x)});return ok(a);},
 async pause(id){if(!project(id)||state.runs[id]!=='RUNNING')return fail('ESTADO_INVALIDO','No hay una ejecución activa para pausar.');const token=generation;run(id,'PAUSE_REQUESTED');await delay(650);if(token!==generation||!project(id))return fail('ESTADO_INVALIDO','La demostración cambió.');return run(id,'PAUSED_SAFE');},
 async resume(id,drift){if(!project(id)||!['PAUSED_SAFE','BLOCKED_STATE_DRIFT'].includes(state.runs[id]))return fail('ESTADO_INVALIDO','La ejecución no está en pausa.');const token=generation;run(id,'RESUME_PREFLIGHT');await delay(650);if(token!==generation||!project(id))return fail('ESTADO_INVALIDO','La demostración cambió.');if(drift)return run(id,'BLOCKED_STATE_DRIFT');run(id,'RESUMING');await delay(550);if(token!==generation||!project(id))return fail('ESTADO_INVALIDO','La demostración cambió.');return run(id,'RUNNING');},
 propose(id,request){if(!project(id)||!request.trim())return fail('ESTADO_INVALIDO','Describe primero el cambio que necesitas.');update({...state,changes:{...state.changes,[id]:request.trim()}});return ok(request.trim());},
 resolveFixture(id){if(!project(id))return fail('NO_EXISTE','El proyecto no está disponible.');update({...state,blocked:{...state.blocked,[id]:false}});return ok(true);},
 reset(){generation++;counter=0;update(seed());},
 };
}
export const gateway=createMockGateway();
export function releaseGate(s:State,id:string){return s.blocked[id]?'BLOQUEADO':'SIN_EVIDENCIA';}
