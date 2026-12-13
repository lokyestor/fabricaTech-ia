import {useEffect,useRef,useState} from 'react';
import {Badge,Card,Field,Modal,Notice,Tabs} from './components';
import {gateway,projectStatus,releaseGate,type Project,type State} from './demo';
import {url} from './projects';
type ViewProps={p:Project;state:State;tab:string;setTab:(v:string)=>void};
export function Execution({p,state}:ViewProps){
 const [drift,setDrift]=useState(false),[detail,setDetail]=useState(false),[error,setError]=useState('');
 const run=state.runs[p.id];if(!run)return <Card title="Sin ejecuciones"><p>Aún no hay una ejecución para este ejemplo.</p><a href={url('04',p.id)}>Ver el plan</a></Card>;
 return <div className="split"><Card title="Estado de la ejecución"><Notice error={run==='BLOCKED_STATE_DRIFT'}>{projectStatus[run]}</Notice><p><code>{run}</code></p><ol className="quiet-list"><li>Interpretar la idea · ejemplo completo</li><li>Preparar el proyecto · etapa actual</li><li>Validar resultados · pendiente</li></ol>
 <label><input type="checkbox" checked={drift} onChange={e=>setDrift(e.target.checked)}/> Simular diferencias de estado al reanudar</label><div className="row spacer"><button className="button primary" disabled={run!=='RUNNING'} onClick={async()=>{setError('');const r=await gateway.pause(p.id);if(!r.ok)setError(r.message)}}>Pausar</button><button className="button" disabled={!['PAUSED_SAFE','BLOCKED_STATE_DRIFT'].includes(run)} onClick={async()=>{setError('');const r=await gateway.resume(p.id,drift);if(!r.ok)setError(r.message)}}>Reanudar</button><button className="button" onClick={()=>setDetail(!detail)}>Detalles</button></div>
 {error&&<Notice error>{error}</Notice>}{detail&&<pre>Registro DEMO · {run}{'\n'}Cuota observada: UNKNOWN</pre>}{run==='BLOCKED_STATE_DRIFT'&&<Notice error>El estado ficticio cambió después de la pausa. Desactiva el escenario de diferencias para repetir la comprobación.</Notice>}</Card>
 <Card title="Punto de control"><p>{['PAUSED_SAFE','BLOCKED_STATE_DRIFT','RESUME_PREFLIGHT'].includes(run)?'DEMO-CP-001 · Punto seguro guardado en memoria de la demostración.':'Al pausar se muestra el último punto seguro de ejemplo.'}</p><a href={url('06',p.id)}>Revisar cambios</a></Card></div>;
}
export function Changes({p,state,tab,setTab}:ViewProps){
 const items=['Solicitar cambio','Antes y después','Diagnóstico','Reparaciones'];const [request,setRequest]=useState(state.changes[p.id]??''),[notice,setNotice]=useState(''),[denied,setDenied]=useState(false);
 return <><Tabs items={items} active={tab} onChange={setTab} id="cambios"/><section role="tabpanel" id="cambios-panel" aria-labelledby={'cambios-tab-'+items.indexOf(tab)}>
 {tab===items[0]&&<Card title="¿Qué quieres mejorar?"><Field label="Describe el cambio" value={request} onChange={v=>{setRequest(v);setNotice('')}} multi/><button className="button primary" onClick={()=>{const r=gateway.propose(p.id,request);setNotice(r.ok?'Informe de impacto de ejemplo. No se modificó ningún archivo.':r.message)}}>Analizar propuesta</button>{notice&&<Notice error={!state.changes[p.id]}>{notice}</Notice>}{state.changes[p.id]&&<p className="spacer">Propuesta: {state.changes[p.id]} · Revisar alcance y pruebas de regresión.</p>}</Card>}
 {tab===items[1]&&<Card title="Comparación de ejemplo">{state.changes[p.id]?<><p>Propuesta: {state.changes[p.id]}</p><pre>Antes: comportamiento actual.{'\n'}Después: incorporar la propuesta sin alterar requisitos ya validados.</pre><button className="button" onClick={()=>setNotice('Propuesta aceptada para revisión de ejemplo; no se aplicó a Git.')}>Aceptar propuesta demo</button>{notice&&<Notice>{notice}</Notice>}</>:<p>Analiza una propuesta para ver la comparación.</p>}</Card>}
 {tab===items[2]&&<Card title="Evidencia del diagnóstico"><p>{state.blocked[p.id]?'Escenario DEMO-Q01: una comprobación crítica falló.':'Todavía no existe evidencia suficiente para recomendar una reparación.'}</p><a href={url('07',p.id)}>Abrir Calidad</a></Card>}
 {tab===items[3]&&<Card title="Alternativas de reparación"><div className="row"><button className="button" onClick={()=>setDenied(true)}>Evaluar quitar controles</button><button className="button primary" onClick={()=>{setDenied(false);setNotice('Alternativa elegida: mantener controles y repetir pruebas. No se ejecutó una reparación.')}}>Mantener controles y volver a probar</button></div>{denied?<Notice error>No se puede quitar autenticación o validaciones para superar una prueba.</Notice>:notice&&<Notice>{notice}</Notice>}</Card>}
 </section></>;
}
export function Quality({p,state,tab,setTab}:ViewProps){
 const items=['Pruebas','Seguridad','Políticas','Actividad'];
 const [evidence,setEvidence]=useState(false);
 const blocked=Boolean(state.blocked[p.id]);
 const nextHeading=useRef<HTMLHeadingElement>(null);
 const restoringFocus=useRef(false);
 useEffect(()=>{if(!evidence&&restoringFocus.current){restoringFocus.current=false;nextHeading.current?.focus();}},[evidence]);
 const next=blocked?'Revisar el control de acceso':'Completar las comprobaciones';
 return <div className="quality">
  <section className="quality-summary" aria-label="Estado de la entrega">
   <span className={'quality-symbol '+(blocked?'bad':'warn')} aria-hidden>{blocked?'!':'…'}</span>
   <div>
    <p className="eyebrow">Estado de la entrega</p>
    <h2>{blocked?'Entrega bloqueada':'Pendiente de validación'}</h2>
    <p>{blocked?'Falta confirmar que solo las personas autorizadas puedan acceder.':'No hay comprobaciones verificadas suficientes para publicar.'}</p>
   </div>
   <Badge tone={blocked?'bad':'warn'}>{blocked?'1 bloqueo crítico':'0 bloqueos activos en el ejemplo'}</Badge>
  </section>
  <Tabs items={items} active={tab} onChange={setTab} id="calidad"/>
  <section className="quality-layout" role="tabpanel" id="calidad-panel" aria-labelledby={'calidad-tab-'+items.indexOf(tab)}>
   <div>
   {tab==='Pruebas'&&<Card title="Comprobaciones">
     <p className="muted">Revisa primero lo que impide publicar.</p>
     <ul className="quality-list">
      {blocked&&<li><div><strong>Control de acceso</strong><p>Falta evidencia de que se respetan los permisos.</p></div><Badge tone="bad">Bloqueado</Badge></li>}
      <li><div><strong>Validación de la versión</strong><p>No se han ejecutado comprobaciones reales.</p></div><Badge tone="warn">Pendiente</Badge></li>
     </ul>
   </Card>}
   {tab==='Seguridad'&&<Card title="Hallazgos de seguridad">
    {blocked?<ul className="quality-list"><li><div><strong>Control de acceso</strong><p>Este ejemplo no acredita que los permisos funcionen como se espera.</p></div><Badge tone="bad">Crítico</Badge></li></ul>:<p>No hay hallazgos activos en este escenario. No se ejecutó ningún escaneo real.</p>}
   </Card>}
   {tab==='Políticas'&&<Card title="Reglas antes de publicar"><ul className="quiet-list"><li>Una comprobación crítica sin validar bloquea la entrega.</li><li>Resolver un hallazgo no reemplaza la evidencia de las pruebas.</li></ul><p className="muted">Son reglas de ejemplo, no una certificación.</p></Card>}
   {tab==='Actividad'&&<Card title="Registro de revisión"><p><strong>{p.name}</strong> · Demostración</p><p>{blocked?'Hay un hallazgo de ejemplo pendiente de revisión.':'No hay hallazgos activos en el escenario; falta validar la versión.'}</p></Card>}
   </div>
   <section className="quality-next card" aria-label="Siguiente paso">
    <p className="eyebrow">Siguiente paso</p><h2 ref={nextHeading} tabIndex={-1}>{next}</h2>
    <p>{blocked?'Abre la evidencia para ver qué falta y por qué detiene la entrega.':'Consulta qué evidencia falta antes de considerar lista la entrega.'}</p>
    {blocked?<button className="button primary" onClick={()=>setEvidence(true)}>Ver evidencia</button>:<a className="button" href={url('08',p.id)}>Ver estado de la entrega</a>}
   </section>
  </section>
  {evidence&&<Modal title="Evidencia del control de acceso" close={()=>setEvidence(false)}>
   <Badge tone="bad">Bloqueo crítico de ejemplo</Badge>
   <p className="spacer"><strong>Qué falta:</strong> un resultado que confirme que el acceso se limita a personas autorizadas.</p>
   <p><strong>Efecto:</strong> la versión no se puede publicar.</p>
   <details><summary>Detalles técnicos</summary><p><code>DEMO-Q01</code> · Evidencia ficticia. No se ejecutó ningún escaneo.</p></details>
   <div className="spacer"><button className="button" onClick={()=>{restoringFocus.current=true;gateway.resolveFixture(p.id);setEvidence(false)}}>Simular resolver hallazgo</button></div>
  </Modal>}
 </div>;
}
export function Releases({p,state,tab,setTab}:ViewProps){
 const items=['Publicar','Portabilidad'];const [kind,setKind]=useState('Solo ejecutar'),[destination,setDestination]=useState('Carpeta de ejemplo'),[shown,setShown]=useState(false);const gate=releaseGate(state,p.id);
 return <><Tabs items={items} active={tab} onChange={setTab} id="entregas"/><section role="tabpanel" id="entregas-panel" aria-labelledby={'entregas-tab-'+items.indexOf(tab)}>
 {tab==='Publicar'?<Card title="Candidato de versión"><p>No hay versión estable verificada.</p><Notice error>{gate==='BLOQUEADO'?'Publicación bloqueada por comprobación crítica.':'Publicación bloqueada: falta evidencia de validación.'}</Notice><a className="button" href={url('07',p.id)}>Ver Calidad</a></Card>:<Card title="Exportación de demostración"><label className="field">Tipo de cápsula<select value={kind} onChange={e=>setKind(e.target.value)}>{['Solo ejecutar','Para continuar desarrollando','Completamente sin conexión'].map(k=><option key={k}>{k}</option>)}</select></label><Field label="Destino ficticio" value={destination} onChange={setDestination}/><button className="button" onClick={()=>setShown(true)}>Preparar exportación</button></Card>}</section>
 {shown&&<Modal title="Manifiesto de ejemplo" close={()=>setShown(false)}><p>{kind} · {destination||'Sin destino'}</p>{!destination.trim()||destination.toLowerCase().includes('existente')?<Notice error>Falta destino válido o hay una colisión simulada.</Notice>:<Notice>Simulación: no se guardó ningún archivo.</Notice>}</Modal>}</>;
}
