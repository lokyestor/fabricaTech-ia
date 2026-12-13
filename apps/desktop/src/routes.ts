export const routes = [
 ['01','Inicio','/inicio','⌂'], ['02','Mis proyectos','/proyectos','▤'], ['03','Crear proyecto','/crear','＋'],
 ['04','Estudio','/proyecto/:id','◇'], ['05','Ejecuciones','/proyecto/:id/ejecuciones','▷'],
 ['06','Cambios','/proyecto/:id/cambios','⇄'], ['07','Calidad','/proyecto/:id/calidad','✓'],
 ['08','Entregas','/proyecto/:id/entregas','⇧'], ['09','Recursos','/recursos','▦'],
 ['10','Inteligencia','/inteligencia','✧'], ['11','Ajustes y ayuda','/ajustes','⚙'],
] as const;
export type ViewId = typeof routes[number][0];
export function routeFor(id: ViewId, project = 'tienda') { return routes.find(r=>r[0]===id)![2].replace(':id',encodeURIComponent(project)); }
export function parseRoute(path: string): {id: ViewId;project?: string;missing?: true} {
 const direct=routes.find(r=>r[2]===path); if (direct) return {id:direct[0]};
 const m=/^\/proyecto\/([a-z0-9-]+)(\/[^/]+)?$/.exec(path);
 if(m) {const hit=routes.find(r=>r[2]==='/proyecto/:id'+(m[2]??'')); if(hit)return {id:hit[0],project:m[1]};}
 return path==='/' || !path ? {id:'01'} : {id:'01',missing:true};
}
