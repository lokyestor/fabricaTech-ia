import {useEffect,useState} from 'react';
import {parseRoute,routeFor,routes,type ViewId} from './routes';
export function App(){
 const [path,setPath]=useState(location.hash.slice(1));const [open,setOpen]=useState(false);const route=parseRoute(path);
 useEffect(()=>{const change=()=>{setPath(location.hash.slice(1));setOpen(false)};window.addEventListener('hashchange',change);return()=>window.removeEventListener('hashchange',change)},[]);
 const current=routes.find(r=>r[0]===route.id)!;
 const link=(id:ViewId)=>'#'+routeFor(id,route.project);
 return <><a className="skip" href="#contenido" onClick={e=>{e.preventDefault();document.getElementById('contenido')?.focus()}}>Saltar al contenido</a><div className="shell">
 <aside className={'rail'+(open?' open':'')} id="menu-principal"><div className="brand"><span aria-hidden className="brandmark">F</span><div>FábricaTech<small style={{display:'block',fontSize:'.72rem'}}>Estudio de software</small></div></div>
 {['Espacio de trabajo','Proyecto de ejemplo'].map((group,i)=><nav key={group} aria-label={group}><h2>{group}</h2>{routes.filter(r=>i===0? !r[2].includes(':id'):r[2].includes(':id')).map(([id,label,,icon])=><a key={id} href={link(id)} className="nav-link" aria-current={route.id===id?'page':undefined}><span className="nav-icon" aria-hidden>{icon}</span>{label}</a>)}</nav>)}</aside>
 <div className="workspace"><header className="top"><button className="button mobile" aria-controls="menu-principal" aria-expanded={open} onClick={()=>setOpen(!open)}>Menú</button><div className="crumb muted">Estudio / {current[1]}</div><span className="badge warn"><span className="status-dot" aria-hidden/>  Modo demostración</span></header>
 <main id="contenido" className="main" tabIndex={-1}><p className="eyebrow">Interfaz · UI-{route.id}</p><h1>{route.missing?'Vista no encontrada':current[1]}</h1>{route.id==='01'&&!route.missing?<section className="card hero"><p className="eyebrow">Tu espacio de trabajo</p><h2>¿Qué quieres hacer hoy?</h2><p>Convierte una idea en un plan de software y revisa cada paso antes de construir.</p><a className="button primary" href={link('03')}>Crear proyecto</a></section>:<section className="card"><p>Base visual: las interacciones de esta vista se incorporan en la etapa de interfaz.</p><a className="button" href={link('01')}>Volver al inicio</a></section>}</main>
 <footer className="statusbar muted">Demostración · Sin conexiones ni operaciones externas</footer></div></div></>;
}
