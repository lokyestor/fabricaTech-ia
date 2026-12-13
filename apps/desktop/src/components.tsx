import {useEffect,useRef,type ReactNode} from 'react';
export function Tabs({items,active,onChange,id}:{items:readonly string[];active:string;onChange:(v:string)=>void;id:string}) {
 return <div className="tabs" role="tablist" aria-label="Secciones">{items.map((t,i)=><button key={t} id={id+'-tab-'+i} role="tab" aria-selected={active===t} aria-controls={id+'-panel'} tabIndex={active===t?0:-1} onClick={()=>onChange(t)} onKeyDown={e=>{const next=e.key==='ArrowRight'?(i+1)%items.length:e.key==='ArrowLeft'?(i+items.length-1)%items.length:e.key==='Home'?0:e.key==='End'?items.length-1:-1;if(next!==-1){e.preventDefault();onChange(items[next]);document.getElementById(id+'-tab-'+next)?.focus();}}}>{t}</button>)}</div>;
}
export function Modal({title,children,close}:{title:string;children:ReactNode;close:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const previous=document.activeElement as HTMLElement|null;const node=ref.current;node?.showModal();return()=>{node?.close();previous?.focus();};},[]);
 return <dialog ref={ref} aria-labelledby="modal-title" onCancel={e=>{e.preventDefault();close();}}><div className="row" style={{justifyContent:'space-between'}}><h2 id="modal-title">{title}</h2><button type="button" className="button" onClick={close}>Cerrar</button></div>{children}</dialog>;
}
export function Card({title,children}:{title:string;children:ReactNode}){return <section className="card"><h2>{title}</h2>{children}</section>}
export function Field({label,value,onChange,multi=false,hint,error,maxLength}:{label:string;value:string;onChange:(v:string)=>void;multi?:boolean;hint?:string;error?:string;maxLength?:number}){
 const id='field-'+label.toLowerCase().replace(/[^a-z0-9]/g,'-');
 const shared={id,value,maxLength,'aria-labelledby':id+'-label',onChange:(e:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>onChange(e.currentTarget.value),'aria-invalid':!!error,'aria-describedby':hint||error?id+'-hint':undefined};
 return <label className="field" htmlFor={id}><span id={id+"-label"}>{label}</span>{multi?<textarea {...shared}/>:<input {...shared}/ >}{(hint||error)&&<small className={error?'bad':undefined} id={id+'-hint'}>{error||hint}</small>}</label>;
}
export function Badge({children,tone=''}:{children:ReactNode;tone?:string}){return <span className={'badge '+tone}>{children}</span>}
export function Notice({children,error=false}:{children:ReactNode;error?:boolean}){return <p className={'banner'+(error?' bad':'')} role={error?'alert':'status'}>{children}</p>}
