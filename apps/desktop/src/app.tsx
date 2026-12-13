import {useEffect,useState,useSyncExternalStore} from 'react';
import {parseRoute,routeFor,routes,type ViewId} from './routes';
import {Badge,Card,Field,Modal,Notice} from './components';
import {blankDraft,gateway} from './demo';
import {Home,Projects,Study,Wizard,url,getStatus} from './projects';
import {Changes,Execution,Quality,Releases} from './workspace';
import {LocalWorkspace} from './local/view';
import {defaultPrefs,Intelligence,Resources,Settings} from './ecosystem';
const defaultTabs:Partial<Record<ViewId,string>>={'04':'Resumen','06':'Solicitar cambio','07':'Pruebas','08':'Publicar','09':'Biblioteca reutilizable','10':'Proveedores','11':'Apariencia'};
const help:Record<ViewId,string>={'01':'Crea un proyecto o retoma uno existente.','02':'Encuentra tus proyectos sin navegar por carpetas.','03':'Describe tu idea paso a paso.','04':'Revisa qué se construirá.','05':'Consulta el avance y simula una pausa.','06':'Analiza mejoras sin tocar el proyecto.','07':'Consulta evidencia y bloqueos.','08':'Revisa versiones y opciones de entrega.','09':'Compara componentes y herramientas.','10':'Entiende canales, permisos y límites.','11':'Personaliza la aplicación y consulta ayuda.'};
export function App(){
 const [locationPath,setLocationPath]=useState(location.hash.slice(1));
 useEffect(()=>{const change=()=>setLocationPath(location.hash.slice(1));window.addEventListener('hashchange',change);return()=>window.removeEventListener('hashchange',change);},[]);
 return locationPath==='/local'||locationPath.startsWith('/local/')?<LocalWorkspace path={locationPath}/>:<DemoApp/>;
}
function DemoApp(){
 const [path,setPath]=useState(location.hash.slice(1)),[open,setOpen]=useState(false),[active,setActive]=useState<string|null>(()=>parseRoute(location.hash.slice(1)).project??null);
 const [prefs,setPrefs]=useState(defaultPrefs),[systemDark,setSystemDark]=useState(()=>matchMedia('(prefers-color-scheme: dark)').matches);
 const [overlay,setOverlay]=useState<'search'|'notifications'|null>(null),[search,setSearch]=useState(''),[filter,setFilter]=useState(''),[tabs,setTabs]=useState<Record<string,string>>({});
 const [step,setStep]=useState(0),[draft,setDraft]=useState(blankDraft);
 const state=useSyncExternalStore(gateway.subscribe,gateway.snapshot);
 const route=parseRoute(path), current=routes.find(r=>r[0]===route.id)!;
 const selected=state.projects.find(p=>p.id===(route.project??active)&&p.status!=='Archivado');
 const scoped=route.project?selected:undefined;
 const tabKey=route.id+':'+(route.project??'global');
 const tab=tabs[tabKey]??defaultTabs[route.id]??'';
 const setTab=(v:string)=>setTabs(x=>({...x,[tabKey]:v}));
 const reset=()=>{gateway.reset();setTabs({});setFilter('');setStep(0);setDraft(blankDraft);setActive(null);location.hash=routeFor('01');};
 const go=(id:ViewId,project?:string)=>{if(project)setActive(project);location.hash=routeFor(id,project);};
 useEffect(()=>{const change=()=>{const p=location.hash.slice(1);setPath(p);const next=parseRoute(p);if(next.project)setActive(next.project);setOpen(false)};const keyboard=(e:KeyboardEvent)=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setOverlay('search');}};
 const listener=matchMedia('(prefers-color-scheme: dark)');const theme=(e:MediaQueryListEvent)=>setSystemDark(e.matches);
 window.addEventListener('hashchange',change);window.addEventListener('keydown',keyboard);listener.addEventListener('change',theme);return()=>{window.removeEventListener('hashchange',change);window.removeEventListener('keydown',keyboard);listener.removeEventListener('change',theme)}},[]);
 useEffect(()=>{const e=document.documentElement;e.dataset.theme=prefs.theme==='Oscuro'||(prefs.theme==='Sistema'&&systemDark)?'dark':'light';e.dataset.contrast=String(prefs.contrast);e.dataset.motion=String(prefs.motion);e.style.fontSize=prefs.large?'200%':'';},[prefs,systemDark]);
 const projectNav=!!selected, matches=state.projects.filter(p=>p.status!=='Archivado'&&p.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
 const screens=routes.filter(r=>(!r[2].includes(':id')||projectNav)&&r[1].toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
 let page=null;
 if(route.missing||route.project&&!scoped)page=<Card title="Vista o proyecto no disponible"><a href={url('02')}>Volver a mis proyectos</a></Card>;
 else if(route.id==='01')page=<Home state={state}/>;
 else if(route.id==='02')page=<Projects state={state} filter={filter} setFilter={setFilter} onOpen={id=>go('04',id)}/>;
 else if(route.id==='03')page=<Wizard draft={draft} setDraft={setDraft} step={step} setStep={setStep} onOpen={id=>go('04',id)}/>;
 else if(route.id==='09')page=<Resources tab={tab} setTab={setTab}/>;
 else if(route.id==='10')page=<Intelligence tab={tab} setTab={setTab}/>;
 else if(route.id==='11')page=<Settings tab={tab} setTab={setTab} prefs={prefs} setPrefs={setPrefs} reset={reset}/>;
 else if(scoped){const args={p:scoped,state,tab,setTab};const Screen={'04':Study,'05':Execution,'06':Changes,'07':Quality,'08':Releases}[route.id];page=<Screen key={scoped.id+route.id} {...args}/>;}
 return <><a className="skip" href="#contenido" onClick={e=>{e.preventDefault();document.getElementById('contenido')?.focus()}}>Saltar al contenido</a><div className={'shell '+(prefs.density==='Compacta'?'compact':'')}>
 <aside className={'rail'+(open?' open':'')} id="menu-principal"><div className="brand"><span aria-hidden className="brandmark">F</span><div>FábricaTech<small style={{display:'block',fontSize:'.72rem'}}>Estudio de software</small></div></div>
 {['Espacio de trabajo',selected?.name].map((group,i)=>group&&<nav key={i} aria-label={group}><h2>{group}</h2>{routes.filter(r=>i===0? !r[2].includes(':id'):r[2].includes(':id')).map(([id,label,,icon])=><a key={id} href={url(id,selected?.id)} className="nav-link" aria-current={route.id===id?'page':undefined}><span className="nav-icon" aria-hidden>{icon}</span>{label}</a>)}</nav>)}<nav aria-label="Etapa de lógica"><h2>Trabajo local</h2><a className="nav-link" href="#/local"><span className="nav-icon" aria-hidden>▣</span>Espacio local</a></nav></aside>
 <div className="workspace"><header className="top"><button className="button mobile" aria-controls="menu-principal" aria-expanded={open} onClick={()=>setOpen(!open)}>Menú</button><div className="crumb muted">{scoped?.name||'Estudio'} / {current[1]}</div><div className="row"><Badge tone="warn"><span className="status-dot" aria-hidden/>  Modo demostración</Badge><button className="button" onClick={()=>setOverlay('search')}>Buscar</button><button className="button" onClick={()=>setOverlay('notifications')}>Avisos</button><a className="button" href={url('11')}>Ajustes</a></div></header>
 <main id="contenido" className="main" tabIndex={-1}><p className="eyebrow">Espacio de trabajo · UI-{route.id}</p><h1>{route.missing?'Vista no encontrada':current[1]}</h1><p className="muted">{help[route.id]}</p>{page}</main>
 <footer className="statusbar muted">Demostración · Sin conexiones externas{selected&&<> · {getStatus(selected,state)} · <a href={url('05',selected.id)}>Ver ejecución</a></>}</footer></div></div>
 {overlay&&<Modal title={overlay==='search'?'Buscar o ir a una vista':'Avisos de demostración'} close={()=>setOverlay(null)}>{overlay==='search'?<><Field label="Buscar en FábricaTech" value={search} onChange={setSearch}/><div className="stack">{matches.map(p=><a key={p.id} onClick={()=>setOverlay(null)} href={url('04',p.id)}>{p.name} · proyecto</a>)}{screens.map(r=><a key={r[0]} onClick={()=>setOverlay(null)} href={url(r[0],selected?.id)}>{r[1]} · vista</a>)}</div>{!matches.length&&!screens.length&&<Notice>Sin resultados.</Notice>}</>:<><p>Los avisos corresponden a datos ficticios.</p>{state.blocked.tienda&&<a href={url('07','tienda')} onClick={()=>setOverlay(null)}>Tienda Bruma: revisar bloqueo de calidad</a>}</>}</Modal>}
 </>;
}
