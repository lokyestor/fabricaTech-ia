import {test,expect} from '@playwright/test';
import {routes,routeFor} from '../../apps/desktop/src/routes';
test('FL-01: seis pasos, validación y apertura del proyecto',async({page})=>{
 await page.goto('/#/inicio');await page.getByRole('link',{name:'Crear proyecto'}).last().click();
 await page.getByRole('button',{name:'Continuar',exact:true}).click();
 await expect(page.getByText('Escribe un nombre para tu proyecto.')).toBeVisible();
 await page.getByRole('button',{name:'Usar ejemplo'}).click();await page.getByRole('button',{name:'Continuar',exact:true}).click();
 await page.getByRole('textbox',{name:'Quién la usará'}).fill('Vecinos');await page.getByRole('textbox',{name:'Qué debe hacer'}).fill('Buscar productos');
 await page.getByRole('button',{name:'Continuar',exact:true}).click();await page.getByRole('button',{name:'Anterior'}).click();
 await expect(page.getByRole('textbox',{name:'Qué debe hacer'})).toHaveValue('Buscar productos');
 await page.getByRole('button',{name:'Continuar',exact:true}).click();await page.getByRole('button',{name:'Continuar',exact:true}).click();await page.getByRole('button',{name:'Continuar',exact:true}).click();
 await page.getByRole('button',{name:'Revisar plan'}).click();await page.getByRole('button',{name:'Simular construcción'}).click();
 await expect(page).toHaveURL(/proyecto\/demo-1/);await expect(page.getByText(/No se creó código/)).toBeVisible();
});
test('FL-02 y FL-04: propuesta y reparación sin eliminar controles',async({page})=>{
 await page.goto('/#/proyecto/tienda/cambios');await page.getByRole('textbox',{name:'Describe el cambio'}).fill('Añadir búsqueda de productos');
 await page.getByRole('button',{name:'Analizar propuesta'}).click();await expect(page.getByText(/No se modificó ningún archivo/)).toBeVisible();
 await page.getByRole('tab',{name:'Antes y después'}).click();await page.getByRole('button',{name:'Aceptar propuesta demo'}).click();await expect(page.getByText(/no se aplicó a Git/)).toBeVisible();
 await page.getByRole('tab',{name:'Reparaciones'}).click();await page.getByRole('button',{name:'Evaluar quitar controles'}).click();await expect(page.getByRole('alert')).toContainText('No se puede quitar autenticación');
 await page.getByRole('button',{name:'Mantener controles y volver a probar'}).click();await expect(page.getByText(/No se ejecutó una reparación/)).toBeVisible();
});
test('FL-03: pausa segura, estados compartidos, bloqueo y reanudación',async({page})=>{
 await page.goto('/#/proyecto/tienda/ejecuciones');await page.getByRole('button',{name:'Pausar',exact:true}).click();
 await expect(page.getByText('PAUSE_REQUESTED',{exact:true})).toBeVisible();await expect(page.getByText('PAUSED_SAFE',{exact:true})).toBeVisible();
 await expect(page.locator('footer')).toContainText('En pausa');
 await page.getByRole('checkbox').check();await page.getByRole('button',{name:'Reanudar',exact:true}).click();
 await expect(page.getByText('RESUME_PREFLIGHT',{exact:true})).toBeVisible();await expect(page.getByText('BLOCKED_STATE_DRIFT',{exact:true})).toBeVisible();
 await page.getByRole('checkbox').uncheck();await page.getByRole('button',{name:'Reanudar',exact:true}).click();
 await expect(page.getByText('RUNNING',{exact:true})).toBeVisible();
});
test('FL-05: recursos desconocidos no solicitan instalación',async({page})=>{
 await page.goto('/#/recursos');await page.getByRole('tab',{name:'Herramientas'}).click();await page.getByRole('textbox',{name:'Buscar recurso'}).fill('por verificar');await page.getByRole('button',{name:'Preparar instalación'}).click();
 await expect(page.getByRole('button',{name:'Simular solicitud'})).toBeDisabled();await page.getByRole('button',{name:'Simular denegación'}).click();await expect(page.getByText(/denegada en la demostración/)).toBeVisible();
});
test('FL-06 y FL-08: cuota desconocida y traspaso manual rechazado',async({page})=>{
 await page.goto('/#/inteligencia');await page.getByRole('tab',{name:'Uso y límites'}).click();await expect(page.getByText(/QUOTA_UNKNOWN/)).toBeVisible();
 await page.getByLabel('Escenario de cuota').selectOption('Cuota agotada');await expect(page.getByText('Cuota agotada · escenario ficticio')).toBeVisible();
 await page.getByRole('tab',{name:'Consulta asistida'}).click();await page.getByRole('textbox',{name:'Respuesta de ejemplo'}).fill('Sin referencia');await page.getByRole('button',{name:'Comprobar referencia'}).click();await expect(page.getByRole('alert')).toContainText('rechazada');
});
test('FL-07: calidad bloquea entregas aunque se simule resolver un hallazgo',async({page})=>{
 await page.goto('/#/proyecto/tienda/entregas');await expect(page.getByRole('alert')).toContainText('crítica');
 await page.getByRole('link',{name:'Ver Calidad'}).click();await page.getByRole('button',{name:'Ver evidencia'}).click();await page.getByRole('button',{name:'Simular resolver hallazgo'}).click();
 await page.getByRole('link',{name:'Entregas',exact:true}).click();await expect(page.getByRole('alert')).toContainText('falta evidencia');await page.getByRole('tab',{name:'Portabilidad'}).click();await page.getByRole('button',{name:'Preparar exportación'}).click();
 await expect(page.getByRole('dialog')).toContainText('no se guardó ningún archivo');
});
test('FL-09: teclado, focos, tema, densidad y escala',async({page})=>{
 await page.goto('/#/ajustes');await page.getByLabel('Tema').selectOption('Oscuro');await page.getByLabel('Densidad').selectOption('Compacta');
 await expect(page.locator('html')).toHaveAttribute('data-theme','dark');await expect(page.locator('.shell')).toHaveClass(/compact/);
 await page.getByRole('tab',{name:'Apariencia'}).focus();await page.keyboard.press('ArrowRight');await expect(page.getByRole('tab',{name:'Uso y accesibilidad'})).toBeFocused();
 await page.getByLabel('Texto al 200 %').check();await page.getByLabel('Reducir movimiento').check();
 const search=page.getByRole('button',{name:'Buscar',exact:true});await search.focus();await page.keyboard.press('Control+k');await expect(page.getByRole('dialog')).toBeVisible();await page.keyboard.press('Escape');await expect(search).toBeFocused();
});
for(const width of [1920,1440,1280,1024,800])test('11 vistas sin overflow global a '+width+' px',async({page})=>{
 await page.setViewportSize({width,height:900});
 const external:string[]=[];page.on('request',r=>{if(!r.url().startsWith('http://127.0.0.1:4173'))external.push(r.url())});
 for(const [id,label] of routes){await page.goto('/#'+routeFor(id));await expect(page.getByRole('heading',{level:1,name:label,exact:true})).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),label).toBe(true);}
 expect(external).toEqual([]);
});

test('Calidad destaca un siguiente paso y no confunde falta de evidencia con un aprobado',async({page})=>{
 await page.goto('/#/proyecto/tienda/calidad');
 const summary=page.getByRole('region',{name:'Estado de la entrega'});
 const action=page.getByRole('region',{name:'Siguiente paso'});
 await expect(summary).toContainText('Entrega bloqueada');
 await expect(summary).toContainText('1 bloqueo crítico');
 await expect(action.getByRole('button',{name:'Ver evidencia'})).toBeVisible();
 await page.getByRole('tab',{name:'Seguridad'}).click();
 await expect(page.getByRole('heading',{name:'Hallazgos de seguridad'})).toBeVisible();
 await action.getByRole('button',{name:'Ver evidencia'}).click();
 await expect(page.getByRole('dialog')).toContainText('la versión no se puede publicar');
 await page.getByRole('button',{name:'Simular resolver hallazgo'}).click();
 await expect(summary).toContainText('Pendiente de validación');
 await expect(action.getByRole('heading',{name:'Completar las comprobaciones'})).toBeFocused();
 await expect(action.getByRole('link',{name:'Ver estado de la entrega'})).toBeVisible();
 await action.getByRole('link',{name:'Ver estado de la entrega'}).click();
 await expect(page.getByRole('alert')).toContainText('falta evidencia');
});
