import {createHash} from 'node:crypto';
import {readFile,writeFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {BlobReader,TextWriter,ZipReader,type FileEntry} from "@zip.js/zip.js/index-native.js";
import {test,expect,type Page} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {docxZip} from '../fixtures/docx';
import {samplePdf} from '../fixtures/pdf';
async function fillBrief(page:Page,name='Catálogo de prueba'){
 await page.getByRole('textbox',{name:'Nombre',exact:true}).fill(name);
 await page.getByRole('textbox',{name:'Qué quieres crear'}).fill('Una aplicación de catálogo.');
 await page.getByRole('textbox',{name:'Quién lo usará'}).fill('Una tienda de ejemplo.');
 await page.getByRole('textbox',{name:'Qué debe hacer'}).fill('Mostrar productos.');
}
test('guardar borrador, reabrirlo, crear y revisar un proyecto sin salir del navegador',async({page,context})=>{
 const external:string[]=[];
 context.on('request',r=>{if(!r.url().startsWith('http://127.0.0.1:4173'))external.push(r.url());});
 await page.goto('/#/inicio');
 await page.getByRole('link',{name:'Espacio local'}).click();
 await page.getByRole('link',{name:'Crear proyecto local',exact:true}).click();
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('Completa nombre');
 await page.getByRole('textbox',{name:'Nombre',exact:true}).fill('Borrador local');
 await page.getByRole('button',{name:'Guardar borrador local',exact:true}).click();
 await expect(page.getByText('Borrador guardado en este navegador.')).toBeVisible();
 await page.reload();
 await expect(page.getByRole('textbox',{name:'Nombre',exact:true})).toHaveValue('Borrador local');
 await fillBrief(page);await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Catálogo de prueba',level:1,exact:true})).toBeVisible();
 const second=await context.newPage();
 await second.goto('/#/local');await expect(second.getByRole('link',{name:'Abrir proyecto: Catálogo de prueba'})).toBeVisible();
 await expect(second.getByText('Borrador guardado',{exact:true})).toHaveCount(0);
 await second.getByRole('link',{name:'Abrir proyecto: Catálogo de prueba'}).click();
 await expect(second.getByText('Mostrar productos.',{exact:true})).toBeVisible();
 await second.getByRole('link',{name:'Volver a demostración'}).click();
 await expect(second.getByText('Catálogo de prueba',{exact:true})).toHaveCount(0);
 expect(external).toEqual([]);
});
test('dos pestañas no sobrescriben silenciosamente la misma revisión',async({page,context})=>{
 await page.goto('/#/local/crear');await fillBrief(page);await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();await expect(page.getByRole('heading',{name:'Catálogo de prueba',level:1,exact:true})).toBeVisible();
 const other=await context.newPage();
 await other.goto(page.url());
 for(const p of [page,other])await p.getByRole('button',{name:'Editar proyecto',exact:true}).click();
 await page.getByRole('textbox',{name:'Nombre',exact:true}).fill('Versión de la primera pestaña');
 await page.getByRole('button',{name:'Guardar cambios'}).click();
 await expect(page.getByRole('heading',{name:'Versión de la primera pestaña'})).toBeVisible();
 await other.getByRole('textbox',{name:'Nombre',exact:true}).fill('Edición de la segunda pestaña');
 await other.getByRole('button',{name:'Guardar cambios'}).click();
 const dialog=other.getByRole('dialog');
 await expect(dialog).toContainText('Versión de la primera pestaña');
 await dialog.getByRole('button',{name:'Conservar mi edición'}).click();
 await expect(other.getByRole('textbox',{name:'Nombre',exact:true})).toHaveValue('Edición de la segunda pestaña');
 await other.getByRole('button',{name:'Guardar cambios'}).click();
 await dialog.getByRole('button',{name:'Cargar versión reciente'}).click();
 await expect(other.getByRole('textbox',{name:'Nombre',exact:true})).toHaveValue('Versión de la primera pestaña');
});
test('una falla de almacenamiento no muestra un guardado exitoso',async({page})=>{
 await page.addInitScript(()=>{Object.defineProperty(window,'indexedDB',{value:undefined});});
 await page.goto('/#/local');
 await expect(page.getByRole('alert')).toContainText('No se pudo guardar o leer');
 await expect(page.getByText('Borrador guardado en este navegador.')).toHaveCount(0);
});
test('espacio local visible a 800 px, captura y auditoría automática',async({page},testInfo)=>{
 await page.goto('/#/local/crear');await fillBrief(page);await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Catálogo de prueba',level:1,exact:true})).toBeVisible();
 await page.screenshot({path:testInfo.outputPath('espacio-local-proyecto.png'),fullPage:true});
 await page.setViewportSize({width:800,height:768});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 const result=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();
 expect(result.violations.map(x=>[x.id,x.nodes.map(n=>n.target)])).toEqual([]);
});

test('exportar y recuperar un JSON de respaldo conserva el borrador activo',async({page},testInfo)=>{
 await page.goto('/#/local/crear');await fillBrief(page);await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Catálogo de prueba',level:1,exact:true})).toBeVisible();
 const download=page.waitForEvent('download');
 await page.getByRole('button',{name:'Descargar copia JSON'}).click();
 const file=testInfo.outputPath('copia.json');await (await download).saveAs(file);
 await page.getByRole('link',{name:'Crear proyecto local',exact:true}).click();await page.getByRole('textbox',{name:'Nombre',exact:true}).fill('Mi borrador sin perder');
 await page.getByRole('button',{name:'Guardar borrador local'}).click();await expect(page.getByText('Borrador guardado en este navegador.')).toBeVisible();
 await page.getByRole('link',{name:'Mis proyectos locales',exact:true}).click();await page.getByRole('button',{name:'Recuperar una copia'}).click();
 const dialog=page.getByRole('dialog');await dialog.getByLabel('Archivo de respaldo JSON').setInputFiles(file);
 await expect(dialog).toContainText('Revisión original: 1');await dialog.getByRole('button',{name:'Recuperar como proyecto nuevo'}).click();
 await expect(page.getByRole('heading',{name:'Catálogo de prueba',level:1,exact:true})).toBeVisible();
 await page.getByRole('link',{name:'Mis proyectos locales',exact:true}).click();await expect(page.getByRole('link',{name:'Abrir proyecto: Catálogo de prueba'})).toHaveCount(2);
 await expect(page.getByText('Mi borrador sin perder',{exact:true})).toBeVisible();
});
test('copias por carpeta usan archivos separados y la recuperación pide confirmación',async({page})=>{
 // Solo se sustituye el selector nativo: el navegador escribe y lee archivos OPFS reales.
 await page.addInitScript(()=>Object.defineProperty(window,'showDirectoryPicker',{value:()=>navigator.storage.getDirectory()}));
 await page.goto('/#/local/crear');await fillBrief(page);await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Catálogo de prueba',level:1,exact:true})).toBeVisible();
 const save=page.getByRole('button',{name:'Guardar copia en carpeta'});
 await save.click();await expect(page.getByText(/Copia guardada y verificada/)).toBeVisible();
 await save.click();await expect(page.getByText(/Copia guardada y verificada/)).toBeVisible();
 await page.getByRole('link',{name:'Mis proyectos locales',exact:true}).click();await page.getByRole('button',{name:'Recuperar una copia'}).click();
 const dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'Elegir carpeta de respaldo'}).click();
 const entries=dialog.getByRole('button',{name:/^checkpoint-/});await expect(entries).toHaveCount(2);
 await entries.first().click();await expect(dialog).toContainText('Catálogo de prueba');
 await expect(page.getByRole('link',{name:'Abrir proyecto: Catálogo de prueba'})).toHaveCount(1);
 await dialog.getByRole('button',{name:'Recuperar como proyecto nuevo'}).click();await expect(page.getByRole('heading',{name:'Catálogo de prueba',level:1,exact:true})).toBeVisible();
});
test('un archivo de respaldo inválido no habilita la recuperación',async({page})=>{
 await page.goto('/#/local');await page.getByRole('button',{name:'Recuperar una copia'}).click();const dialog=page.getByRole('dialog');
 await dialog.getByLabel('Archivo de respaldo JSON').setInputFiles({name:'invalido.json',mimeType:'application/json',buffer:Buffer.from('{}')});
 await expect(dialog.getByRole('alert')).toContainText('formato válido');await expect(dialog.getByRole('button',{name:'Recuperar como proyecto nuevo'})).toHaveCount(0);
});

test('el host desktop invoca solo los comandos nativos de respaldo y lectura',async({page})=>{
 await page.addInitScript(()=>{
  Object.defineProperty(window,'isTauri',{value:true});
  let saved:string|null=null;
  Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{
   invoke:async(command:string,args?:{raw?:string})=>{
    if(command==='workspace_save_snapshot'&&args?.raw){saved=args.raw;return '.assembler/copia-prueba.json';}
    if(command==='workspace_open_snapshot')return saved;
    throw new Error('Comando fuera del contrato de prueba.');
   }
  }});
 });
 await page.goto('/#/local/crear');await fillBrief(page);await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await page.getByRole('button',{name:'Guardar copia en carpeta'}).click();
 await expect(page.getByText('Copia guardada y verificada en .assembler/copia-prueba.json')).toBeVisible();
 await page.getByRole('link',{name:'Mis proyectos locales'}).click();
 await page.getByRole('button',{name:'Recuperar una copia'}).click();
 const d=page.getByRole('dialog');
 await d.getByRole('button',{name:'Abrir respaldo en el escritorio'}).click();
 await expect(d).toContainText('Revisión original: 1');
 await d.getByRole('button',{name:'Recuperar como proyecto nuevo'}).click();
 await expect(page.getByRole('heading',{name:'Catálogo de prueba',level:1,exact:true})).toBeVisible();
});

test('la vista previa compara una copia con la última revisión y no sobrescribe el original',async({page},testInfo)=>{
 await page.goto('/#/local/crear');
 await fillBrief(page);
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Catálogo de prueba',level:1,exact:true})).toBeVisible();
 const originalUrl=page.url();
 const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Descargar copia JSON'}).click()]);
 const file=testInfo.outputPath('respaldo-para-comparar.json');
 await download.saveAs(file);
 await page.getByRole('button',{name:'Editar proyecto'}).click();
 await page.getByRole('textbox',{name:'Qué debe hacer'}).fill('Mostrar productos y precios.');
 await page.getByRole('button',{name:'Guardar cambios'}).click();
 await expect(page.getByText('Mostrar productos y precios.',{exact:true})).toBeVisible();
 await page.getByRole('link',{name:'Mis proyectos locales'}).click();
 await page.getByRole('button',{name:'Recuperar una copia'}).click();
 const dialog=page.getByRole('dialog');
 await dialog.getByLabel('Archivo de respaldo JSON').setInputFiles(file);
 await expect(dialog).toContainText('Revisión original: 1');
 await expect(dialog).toContainText('revisión 2');
 await expect(dialog).toContainText('1 campo distinto');
 await dialog.getByText('Qué debe hacer',{exact:true}).click();
 await expect(dialog.getByText('Mostrar productos y precios.',{exact:true})).toBeVisible();
 await expect(dialog.getByText('Mostrar productos.',{exact:true})).toBeVisible();
 await dialog.getByRole('button',{name:'Recuperar como proyecto nuevo'}).click();
 await expect(dialog).toBeHidden();
 await expect(page).toHaveURL(/#\/local\/proyecto\/local-[a-f0-9-]{36}$/);
 await expect(page).not.toHaveURL(originalUrl);
 const definition=page.locator('section').filter({has:page.getByRole('heading',{name:'Definición guardada',exact:true})});
 await expect(definition.getByText('Mostrar productos.',{exact:true})).toBeVisible();
 await page.goto(originalUrl);
 await expect(definition.getByText('Mostrar productos y precios.',{exact:true})).toBeVisible();
});

test('importar requisitos previsualiza texto literal y exige guardar para persistir',async({page,context})=>{
 await page.goto('/#/local/crear');
 await fillBrief(page);
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Catálogo de prueba',level:1,exact:true})).toBeVisible();
 const projectUrl=page.url();
 await page.getByRole('button',{name:'Editar proyecto'}).click();
 const dialog=page.getByRole('dialog');
 const requirements=page.getByRole('textbox',{name:'Qué debe hacer'});
 const text='# Catálogo\n<script>ejemplo</script>\n[Consulta](https://example.test)';
 const file={name:'catalogo.md',mimeType:'text/markdown',buffer:Buffer.from(text)};
 await page.getByRole('button',{name:'Cargar requisitos de archivo'}).click();
 await dialog.getByLabel('Archivo de requisitos TXT, MD, DOCX o PDF').setInputFiles(file);
 const preview=dialog.getByRole('region',{name:'Texto de requisitos'});
 await expect(preview).toHaveText(text,{useInnerText:true});
 await expect(preview.locator('script,a')).toHaveCount(0);
 await dialog.getByRole('button',{name:'Cerrar'}).click();
 await expect(requirements).toHaveValue('Mostrar productos.');
 await page.getByRole('button',{name:'Cargar requisitos de archivo'}).click();
 await dialog.getByLabel('Archivo de requisitos TXT, MD, DOCX o PDF').setInputFiles(file);
 await dialog.getByLabel('Archivo de requisitos TXT, MD, DOCX o PDF').setInputFiles({name:'incorrecto.html',mimeType:'text/html',buffer:Buffer.from('Ejemplo')});
 await expect(dialog.getByRole('alert')).toContainText('Selecciona un archivo TXT');
 await expect(dialog.getByRole('button',{name:'Reemplazar texto en el formulario'})).toHaveCount(0);
 await dialog.getByLabel('Archivo de requisitos TXT, MD, DOCX o PDF').setInputFiles(file);
 await dialog.getByRole('button',{name:'Reemplazar texto en el formulario'}).click();
 await expect(requirements).toHaveValue(text);
 const other=await context.newPage();
 await other.goto(projectUrl);
 await expect(other.getByText('Mostrar productos.',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Guardar cambios'}).click();
 const definition=page.getByRole('heading',{name:'Definición guardada'});
 await expect(definition).toBeVisible();
 await page.reload();
 await expect(definition).toBeVisible();
 await expect(page.getByText('<script>ejemplo</script>',{exact:false})).toBeVisible();
 await expect(page.getByText('catalogo.md',{exact:true})).toBeVisible();
 await expect(page.getByText('Coincide con el texto importado',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Editar proyecto'}).click();
 await requirements.fill(text+'\nRequisito adicional');
 await expect(page.getByText('Texto editado después de importar',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Guardar cambios'}).click();
 await expect(definition).toBeVisible();
 await page.reload();
 await expect(page.getByText('Texto editado después de importar',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Editar proyecto'}).click();
 await page.getByRole('button',{name:'Quitar referencia al archivo'}).click();
 await expect(requirements).toHaveValue(text+'\nRequisito adicional');
 await page.getByRole('button',{name:'Guardar cambios'}).click();
 await expect(definition).toBeVisible();
 await expect(page.getByText('catalogo.md',{exact:true})).toHaveCount(0);
});

test('ficha de requisitos seleccionable y reabrible; un cambio exige reconfirmación',async({page})=>{
 await page.goto('/#/local/crear');await fillBrief(page,'Proyecto con ficha');
 await page.getByRole('textbox',{name:'Qué debe hacer'}).fill('Notas\n\nConsultar existencias\nVer productos');
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await page.getByRole('button',{name:'Revisar requisitos'}).click();
 const dialog=page.getByRole('dialog',{name:'Confirmar requisitos'});
 await dialog.getByRole('checkbox',{name:/Línea 1: Notas/}).uncheck();
 await dialog.getByText('Clasificar requisitos seleccionados (opcional)',{exact:true}).click();
 await dialog.getByLabel(/Tipo de la línea 3:/).selectOption('feature');
 await dialog.getByRole('button',{name:'Confirmar 2 requisitos'}).click();
 await expect(page.getByText('Confirmada para la revisión 1')).toBeVisible();
 await page.reload();
 await page.getByText('Ver 2 requisitos confirmados').click();
 await expect(page.getByText('REQ-R1-L3',{exact:true})).toBeVisible();
 await expect(page.getByText('REQ-R1-L1',{exact:true})).toHaveCount(0);
 const downloadEvent=page.waitForEvent('download');
 await page.getByRole('button',{name:'Descargar ficha JSON'}).click();
 const download=await downloadEvent;
 expect(download.suggestedFilename()).toMatch(/^ProjectSpec-local-.*-r1\.json$/);
 const stream=await download.createReadStream();
 let raw='';
 for await(const chunk of stream)raw+=chunk.toString();
 const structured=JSON.parse(raw);
 expect(structured.requirements.map((r:{text:string})=>r.text)).toEqual(['Consultar existencias','Ver productos']);
 expect(structured.canonical.requirements.map((r:{category:string|null})=>r.category)).toEqual(['feature',null]);
 await page.getByRole('button',{name:'Editar proyecto'}).click();
 await page.getByRole('textbox',{name:'Qué debe hacer'}).fill('Consultar existencias actualizadas');
 await page.getByRole('button',{name:'Guardar cambios'}).click();
 await expect(page.getByText('Necesita reconfirmación')).toBeVisible();
 await expect(page.getByRole('button',{name:'Descargar ficha JSON'})).toHaveCount(0);
 await page.getByRole('button',{name:'Revisar requisitos'}).click();
 await dialog.getByRole('button',{name:'Confirmar 1 requisito'}).click();
 await expect(page.getByText('Confirmada para la revisión 2')).toBeVisible();
});

test('Word local extrae texto y tablas sin descargar recursos externos',async({page,context})=>{
 const external:string[]=[];
 context.on('request',request=>{if(!request.url().startsWith('http://127.0.0.1:4173'))external.push(request.url());});
 await page.goto('/#/local/crear');await fillBrief(page,'Proyecto desde Word');
 await page.getByRole('button',{name:'Cargar requisitos de archivo'}).click();
 const dialog=page.getByRole('dialog');
 await dialog.getByLabel('Archivo de requisitos TXT, MD, DOCX o PDF').setInputFiles({
  name:'catálogo.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:Buffer.from(await docxZip())
 });
 await expect(dialog.getByRole('region',{name:'Texto de requisitos'})).toHaveText('Catálogo & ventas\nConsultar precios\nVer stock',{useInnerText:true});
 await expect(dialog.getByRole('link')).toHaveCount(0);
 await dialog.getByRole('button',{name:'Reemplazar texto en el formulario'}).click();
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await expect(page.getByText('catálogo.docx',{exact:true})).toBeVisible();
 await expect(page.getByText('Coincide con el texto importado',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Revisar requisitos'}).click();
 await page.getByRole('checkbox',{name:/Línea 1: Catálogo/}).uncheck();
 await page.getByRole('button',{name:'Confirmar 2 requisitos'}).click();
 await expect(page.getByText('Confirmada para la revisión 1')).toBeVisible();
 expect(external).toEqual([]);
});

test('PDF local lee texto; un PDF sin texto no reemplaza requisitos',async({page,context})=>{
 const external:string[]=[];
 const errors:string[]=[];
 context.on('request',r=>{if(!r.url().startsWith('http://127.0.0.1:4173'))external.push(r.url());});
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('http://127.0.0.1:4173/',async route=>{
  const response=await route.fetch();
  await route.fulfill({response,headers:{...response.headers(),
   'content-security-policy':"default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'"}});
 });
 await page.goto('/#/local/crear');await fillBrief(page,'Proyecto desde PDF');
 await page.getByRole('button',{name:'Cargar requisitos de archivo'}).click();
 const dialog=page.getByRole('dialog');
 const input=dialog.getByLabel('Archivo de requisitos TXT, MD, DOCX o PDF');
 await input.setInputFiles({name:'sin-texto.pdf',mimeType:'application/pdf',buffer:samplePdf('0 0 50 50 re f')});
 await expect(dialog.getByRole('alert')).toContainText('no contiene texto seleccionable');
 await expect(dialog.getByRole('button',{name:'Reemplazar texto en el formulario'})).toHaveCount(0);
 await input.setInputFiles({name:'requisitos.pdf',mimeType:'application/pdf',buffer:samplePdf('BT /F1 14 Tf 72 725 Td 20 TL (Listar productos) Tj T* (Ver stock) Tj ET')});
 await expect(dialog.getByRole('region',{name:'Texto de requisitos'})).toHaveText('Listar productos\nVer stock',{useInnerText:true});
 await dialog.getByRole('button',{name:'Reemplazar texto en el formulario'}).click();
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await expect(page.getByText('requisitos.pdf',{exact:true})).toBeVisible();
 await expect(page.getByText('Coincide con el texto importado',{exact:true})).toBeVisible();
 expect(external).toEqual([]);
 expect(errors).toEqual([]);
});

test('identificar carpeta nativa no envía rutas ni la definición y respeta cancelar',async({page})=>{
 await page.addInitScript(()=>{
  Object.defineProperty(window,'isTauri',{value:true});
  let count=0;
  Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{
   invoke:async(command:string,args?:{projectId?:string})=>{
    if(command!=='workspace_prepare_folder'||Object.keys(args??{}).join(',')!=='projectId'||!/^local-[a-f0-9-]{36}$/.test(args?.projectId??''))throw Error('Parámetros no admitidos.');
    count++;
    if(count===1)return null;
    if(count===2)throw 'La carpeta ya identifica otro proyecto.';
    return count===3;
   }
  }});
 });
 await page.goto('/#/local/crear');await fillBrief(page,'Proyecto de escritorio');
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await page.getByRole('button',{name:'Identificar carpeta de proyecto'}).click();
 const dialog=page.getByRole('dialog');
 const choose=dialog.getByRole('button',{name:'Elegir carpeta'});
 await choose.click();
 await expect(choose).toBeEnabled();
 await expect(page.getByText('Carpeta identificada para este proyecto.',{exact:true})).toHaveCount(0);
 await choose.click();
 await expect(dialog.getByRole('alert')).toContainText('identifica otro proyecto');
 await choose.click();
 await expect(page.getByText('Carpeta identificada para este proyecto.',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Identificar carpeta de proyecto'}).click();
 await choose.click();
 await expect(page.getByText('Esa carpeta ya está identificada para este proyecto.',{exact:true})).toBeVisible();
});

test('un perfil limpio abre la última copia de carpeta y conserva su historial tras recargar',async({page,context})=>{
 await page.addInitScript(()=>{
  Object.defineProperty(window,'isTauri',{value:true});
  Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{
   invoke:async(command:string,args:unknown)=>{
    if(command!=='workspace_open_project_folder'||Object.keys(args??{}).length)throw Error('Comando fuera del contrato.');
    const sourceId='local-12345678-1234-1234-1234-123456789012',savedAt='2026-12-14T16:00:00.000Z';
    const payload={schema:1,sourceId,sourceRevision:3,savedAt,brief:{name:'Catálogo en carpeta',idea:'Inventario',audience:'Vecinos',requirements:'Consultar stock actualizado',platform:'Web'}};
    const sum=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload)));
    const sha256=Array.from(new Uint8Array(sum),b=>b.toString(16).padStart(2,'0')).join('');
    return {latestRaw:JSON.stringify({kind:'fabricatech.project.snapshot',payload,sha256}),entries:[{revision:1,savedAt},{revision:3,savedAt}],skipped:1};
   }
  }});
 });
 await page.goto('/#/local');
 await expect(page.getByText('Todavía no tienes proyectos guardados')).toBeVisible();
 await page.getByRole('button',{name:'Abrir proyecto desde carpeta'}).click();
 const dialog=page.getByRole('dialog');
 await dialog.getByRole('button',{name:'Elegir carpeta de proyecto'}).click();
 await expect(dialog.getByRole('region',{name:'Última revisión verificada: 3',exact:true})).toBeVisible();
 await expect(dialog.getByText('Última revisión verificada: 3')).toBeVisible();
 await expect(dialog.getByText(/1 archivo omitido/)).toBeVisible();
 await dialog.getByText('Ver historial de la carpeta').click();
 await expect(dialog.getByText(/^Revisión 1 ·/)).toBeVisible();
 await dialog.getByRole('button',{name:'Abrir revisión verificada'}).click();
 await expect(page.getByRole('heading',{name:'Catálogo en carpeta',level:1})).toBeVisible();
 expect(page.url()).toContain('local-12345678-1234-1234-1234-123456789012');
 await page.reload();
 await page.getByText('Último historial leído de carpeta').click();
 await expect(page.getByText(/^Revisión 1 ·/)).toBeVisible();
 await expect(page.getByText(/^Revisión 3 ·/)).toBeVisible();
 await expect(page.getByText('Consultar stock actualizado',{exact:true})).toBeVisible();
 const other=await context.newPage();
 await other.goto('/#/local');await expect(other.getByRole('link',{name:'Abrir proyecto: Catálogo en carpeta'})).toBeVisible();
});

test('editar guarda en carpeta solo al activarla; errores mantienen la edición y permiten reintentar',async({page})=>{
 await page.addInitScript(()=>{
  Object.defineProperty(window,'isTauri',{value:true});
  let linked=localStorage.getItem('simulated-native-folder-link')==='active';
  let saves=0;
  Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{
   invoke:async(command:string,args?:{projectId:string;raw?:string})=>{
    if(!/^local-[a-f0-9-]{36}$/.test(args?.projectId??'')||Object.prototype.hasOwnProperty.call(args,'path'))throw Error('Parámetros no admitidos.');
    if(command==='workspace_link_status')return linked;
    if(command==='workspace_link_folder'){
     if(JSON.parse(args!.raw!).payload.sourceRevision!==1)throw Error('Revisión inicial inesperada.');
     linked=true;localStorage.setItem('simulated-native-folder-link','active');return true;
    }
    if(command==='workspace_unlink_folder'){linked=false;localStorage.removeItem('simulated-native-folder-link');return;}
    if(command==='workspace_save_linked_revision'){
     if(!linked)return null;
     if(JSON.parse(args!.raw!).payload.sourceRevision!==2)throw Error('Revisión de copia inesperada.');
     if(++saves===1)throw 'La carpeta no está disponible.';
     return true;
    }
    throw Error('Comando inesperado.');
   }
  }});
 });
 await page.goto('/#/local/crear');await fillBrief(page,'Proyecto con copias');
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await expect(page.getByRole('button',{name:'Desactivar guardado en carpeta'})).toHaveCount(0);
 await page.getByRole('button',{name:'Activar guardado en carpeta'}).click();
 await page.getByRole('button',{name:'Elegir carpeta para revisiones'}).click();
 await expect(page.getByText('Guardado en carpeta activo. Se comprobó la revisión actual.')).toBeVisible();
 await page.reload();
 await expect(page.getByText('Copia en carpeta activada en este equipo.')).toBeVisible();
 await page.getByRole('button',{name:'Editar proyecto'}).click();
 await page.getByRole('textbox',{name:'Qué debe hacer'}).fill('Revisar stock y precios.');
 await page.getByRole('button',{name:'Guardar cambios'}).click();
 await expect(page.getByRole('alert')).toContainText('Edición guardada en la app, pero la copia en carpeta falló.');
 await expect(page.getByText('Revisar stock y precios.',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Reintentar copia en carpeta'}).click();
 await expect(page.getByText('Revisión 2 verificada en la carpeta.')).toBeVisible();
 await page.getByRole('button',{name:'Desactivar guardado en carpeta'}).click();
 await expect(page.getByText('Guardado en carpeta desactivado. Las copias existentes se conservan.')).toBeVisible();
 await page.getByRole('button',{name:'Editar proyecto'}).click();
 await page.getByRole('textbox',{name:'Qué debe hacer'}).fill('Revisar stock y precios después.');
 await page.getByRole('button',{name:'Guardar cambios'}).click();
 await expect(page.getByText('Revisar stock y precios después.',{exact:true})).toBeVisible();
 await expect(page.getByRole('alert')).toHaveCount(0);
});

test('el estado y la actividad local sobreviven al cierre de la pestaña',async({page,context})=>{
 await page.goto('/#/local/crear');
 await fillBrief(page);
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 const status=page.getByRole('heading',{name:'Estado y revisión'}).locator('..');
 await expect(status).toContainText('Pendiente de revisar requisitos');
 await page.getByRole('button',{name:'Revisar requisitos'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Confirmar 1 requisito'}).click();
 await expect(status).toContainText('Requisitos confirmados');
 await page.getByRole('button',{name:'Editar proyecto'}).click();
 await page.getByRole('textbox',{name:'Qué debe hacer'}).fill('Mostrar productos y precios.');
 await page.getByRole('button',{name:'Guardar cambios'}).click();
 await expect(status).toContainText('Requisitos por reconfirmar');
 const url=page.url();
 await page.close();
 const reopened=await context.newPage();
 await reopened.goto(url);
 await reopened.getByText('Ver actividad en este perfil (3)',{exact:true}).click();
 const activity=reopened.getByRole('heading',{name:'Actividad del proyecto'}).locator('..');
 await expect(activity.getByRole('listitem')).toHaveText([
  /^Cambios guardados · revisión 2/,
  /^Requisitos confirmados · revisión 1/,
  /^Proyecto creado · revisión 1/,
 ]);
 await expect(activity).not.toContainText('Mostrar productos');
});

test('recupera una revisión local antigua como proyecto nuevo tras volver a comparar un conflicto',async({page,context})=>{
 await page.goto('/#/local/crear');
 await fillBrief(page);
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Catálogo de prueba',level:1})).toBeVisible();
 const sourceUrl=page.url();
 async function change(p:Page,text:string){
  await p.getByRole('button',{name:'Editar proyecto'}).click();
  await p.getByRole('textbox',{name:'Qué debe hacer'}).fill(text);
  await p.getByRole('button',{name:'Guardar cambios'}).click();
  await expect(p.getByRole('button',{name:'Editar proyecto'})).toBeVisible();
 }
 await change(page,'Mostrar productos y precios.');
 await page.reload();
 await page.getByText('Ver revisiones recuperables (1)',{exact:true}).click();
 await page.getByRole('button',{name:'Comparar revisión 1',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Comparar revisión anterior'});
 await dialog.getByText('Qué debe hacer',{exact:true}).click();
 await expect(dialog.getByText('Mostrar productos.',{exact:true})).toBeVisible();
 await expect(dialog.getByText('Mostrar productos y precios.',{exact:true})).toBeVisible();
 const other=await context.newPage();await other.goto(sourceUrl);
 await change(other,'Mostrar inventario por sucursal.');
 await dialog.getByRole('button',{name:'Crear proyecto desde esta revisión'}).click();
 await expect(dialog.getByRole('alert')).toContainText('otra pestaña');
 await dialog.getByRole('button',{name:'Actualizar lista'}).click();
 await expect(dialog).toHaveCount(0);
 await expect(page.getByText('Ver revisiones recuperables (2)',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Comparar revisión 1',exact:true}).click();
 await expect(dialog).toContainText('revisión actual 3');
 await dialog.getByRole('button',{name:'Crear proyecto desde esta revisión'}).click();
 await expect(page.getByRole('heading',{name:'Catálogo de prueba (recuperado r1)',level:1,exact:true})).toBeVisible();
 await expect(page.getByText('Mostrar productos.',{exact:true})).toBeVisible();
 await expect(page.getByText(/Ver revisiones recuperables/)).toHaveCount(0);
 await page.goto(sourceUrl);
 await expect(page.getByText('Mostrar inventario por sucursal.',{exact:true})).toBeVisible();
});

test('la política local conserva un vínculo al requisito y no lo aplica a una revisión nueva',async({page})=>{
 await page.goto('/#/local/crear');
 await fillBrief(page);
 await page.getByRole('textbox',{name:'Qué debe hacer'}).fill('No publicar el catálogo.');
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await expect(page.getByText('Primero confirma los requisitos de la revisión actual.')).toBeVisible();
 await page.getByRole('button',{name:'Revisar requisitos'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Confirmar 1 requisito'}).click();
 await page.getByRole('button',{name:'Revisar política local'}).click();
 const dialog=page.getByRole('dialog',{name:'Revisar política local'});
 await dialog.getByText('Leer requisitos confirmados',{exact:true}).click();
 await expect(dialog.getByText('REQ-R1-L1: No publicar el catálogo.')).toBeVisible();
 await dialog.getByLabel('No publicar ni desplegar').selectOption('1');
 await dialog.getByRole('button',{name:'Guardar revisión de política'}).click();
 await expect(page.getByText('Política revisada para la revisión 1')).toBeVisible();
 await page.reload();
 await page.getByText('Ver controles locales',{exact:true}).click();
 await expect(page.getByText('No publicar ni desplegar · REQ-R1-L1',{exact:true})).toBeVisible();
 const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Descargar registro de política'}).click()]);
 expect(download.suggestedFilename()).toMatch(/^politica-local-local-.*-r1\.json$/);
 await page.getByRole('button',{name:'Editar proyecto'}).click();
 await page.getByRole('textbox',{name:'Qué debe hacer'}).fill('Mostrar un catálogo interno.');
 await page.getByRole('button',{name:'Guardar cambios'}).click();
 await expect(page.getByText('Política por revisar de nuevo')).toBeVisible();
 await expect(page.getByRole('button',{name:'Descargar registro de política'})).toHaveCount(0);
});

test('la salida descargada abre como lista interactiva sin red ni archivos externos',async({page,browser,context},testInfo)=>{
 await page.goto('/#/local/crear');
 await fillBrief(page,'Revisión de catálogo');
 await page.getByRole('textbox',{name:'Qué debe hacer'}).fill('Mostrar productos.\nTexto <img src="https://example.invalid/foto">');
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 const output=page.getByRole('heading',{name:'Salida web de referencia'}).locator('..');
 await expect(output).toContainText('Confirma los requisitos');
 await page.getByRole('button',{name:'Revisar requisitos'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Confirmar 2 requisitos'}).click();
 await expect(output).toContainText('Revisa la política');
 await page.getByRole('button',{name:'Revisar política local'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Guardar revisión de política'}).click();
 await output.getByRole('button',{name:'Preparar lista web'}).click();
 const dialog=page.getByRole('dialog',{name:'Preparar lista web'});
 await expect(dialog).toContainText('2 requisitos');
 const other=await context.newPage();
 await other.goto(page.url());
 await other.getByRole('button',{name:'Editar vínculos de política'}).click();
 const editor=other.getByRole('dialog');
 await editor.getByLabel('No publicar ni desplegar').selectOption('1');
 await editor.getByRole('button',{name:'Guardar revisión de política'}).click();
 await expect(editor).toHaveCount(0);
 await other.close();
 await dialog.getByRole('button',{name:'Descargar ZIP de la lista web'}).click();
 await expect(dialog.getByRole('alert')).toContainText('su política cambió');
 await dialog.getByRole('button',{name:'Cargar proyecto guardado'}).click();
 await output.getByRole('button',{name:'Preparar lista web'}).click();
 const [download]=await Promise.all([page.waitForEvent('download'),dialog.getByRole('button',{name:'Descargar ZIP de la lista web'}).click()]);
 const zipPath=testInfo.outputPath('referencia-web.zip');
 await download.saveAs(zipPath);
 await page.getByRole('link',{name:'Mis proyectos locales'}).click();
 await page.getByRole('button',{name:'Verificar ZIP de referencia'}).click();
 const verifier=page.getByRole('dialog',{name:'Verificar ZIP de referencia'});
 await verifier.getByLabel('Archivo ZIP de referencia').setInputFiles(zipPath);
 await expect(verifier.getByText('Coinciden las 3 huellas del manifiesto. Revisión 1; requisitos: 2.')).toBeVisible();
 await verifier.getByLabel('Archivo ZIP de referencia').setInputFiles({name:'invalido.zip',mimeType:'application/zip',buffer:Buffer.from('No es un ZIP')});
 await expect(verifier.getByRole('alert')).toContainText('No se pudo leer el ZIP');
 await expect(verifier.getByText(/Coinciden las 3 huellas/)).toHaveCount(0);
 const zipBytes=Uint8Array.from(await readFile(zipPath));
 const zip=new ZipReader(new BlobReader(new Blob([zipBytes])));
 const files=await zip.getEntries();
 expect(files.map(file=>file.filename)).toEqual(['index.html','LEEME.txt','politica.json','manifest.json']);
 const html=await (files[0] as FileEntry).getData(new TextWriter(),{checkSignature:true,useWebWorkers:false});
 await zip.close();
 const path=testInfo.outputPath('index.html');
 await writeFile(path,html);
 const offline=await browser.newContext({offline:true,viewport:{width:360,height:700}});
 try{
  const preview=await offline.newPage();
  const remote:string[]=[];
  preview.on('request',r=>{if(/^https?:/.test(r.url()))remote.push(r.url());});
  await preview.goto(pathToFileURL(path).href);
  await expect(preview.getByRole('heading',{name:'Revisión de catálogo'})).toBeVisible();
  await expect(preview.getByRole('checkbox',{name:/Texto <img src=/})).toBeVisible();
  await expect(preview.locator('img,script,iframe')).toHaveCount(0);
  await preview.getByRole('checkbox',{name:/Mostrar productos/}).focus();
  await preview.keyboard.press('Space');
  await expect(preview.getByRole('checkbox',{name:/Mostrar productos/})).toBeChecked();
  expect(await preview.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const axe=await new AxeBuilder({page:preview}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
  expect(axe.violations.map(v=>v.id)).toEqual([]);
  expect(remote).toEqual([]);
 }finally{await offline.close();}
});

test('la ficha exportada distingue líneas extraídas y texto modificado; rechaza una vista obsoleta',async({page,context})=>{
 await page.goto('/#/local/crear');
 await fillBrief(page);
 await page.getByRole('button',{name:'Cargar requisitos de archivo'}).click();
 const importDialog=page.getByRole('dialog');
 await importDialog.locator('input[type=file]').setInputFiles({
  name:'fuente-ficticia.md',mimeType:'text/markdown',buffer:Buffer.from('Encabezado\r\n\r\nConsultar catálogo')
 });
 await importDialog.getByRole('button',{name:'Reemplazar texto en el formulario'}).click();
 await page.getByRole('button',{name:'Guardar proyecto local'}).click();
 const dialog=page.getByRole('dialog',{name:'Confirmar requisitos'});
 async function confirm(exclude:string){
  await page.getByRole('button',{name:'Revisar requisitos'}).click();
  await dialog.getByRole('checkbox',{name:new RegExp(exclude)}).uncheck();
  await dialog.getByRole('button',{name:'Confirmar 1 requisito'}).click();
 }
 async function exportSpec(){
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Descargar ficha JSON'}).click()]);
  const path=await download.path();
  return JSON.parse(await readFile(path,'utf8'));
 }
 await confirm('Línea 1: Encabezado');
 await expect(page.getByText('La definición coincide con el texto extraído del archivo de origen.')).toBeVisible();
 expect((await exportSpec()).requirements[0].source).toEqual({kind:'extracted-text',line:3});
 const other=await context.newPage();
 await other.goto(page.url());await other.getByRole('button',{name:'Editar proyecto'}).click();
 await other.getByRole('textbox',{name:'Qué debe hacer'}).fill('Encabezado editado\n\nConsultar catálogo');
 await other.getByRole('button',{name:'Guardar cambios'}).click();
 await expect(other.getByText('Necesita reconfirmación')).toBeVisible();
 await other.close();
 await page.getByRole('button',{name:'Descargar ficha JSON'}).click();
 await expect(page.getByRole('alert')).toContainText('revisión guardada más reciente');
 await expect(page.getByRole('button',{name:'Descargar ficha JSON'})).toHaveCount(0);
 await confirm('Línea 1: Encabezado editado');
 await expect(page.getByText('La definición difiere del texto extraído. Solo se citan sus líneas guardadas.')).toBeVisible();
 const edited=await exportSpec();
 expect(edited.originIntegrity).toBe('definition-edited');
 expect(edited.requirements[0].source).toEqual({kind:'saved-definition',line:3});
});

test('una política corporativa se previsualiza, persiste aparte y se puede quitar',async({page})=>{
 await page.goto('/#/local/crear');await fillBrief(page);
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await page.getByRole('button',{name:'Revisar requisitos'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Confirmar 1 requisito'}).click();
 await page.getByRole('button',{name:'Revisar política local'}).click();
 let dialog=page.getByRole('dialog',{name:'Revisar política local'});
 await dialog.getByLabel('Archivo de política corporativa').setInputFiles({name:'politica-ficticia.txt',mimeType:'text/plain',buffer:Buffer.from('Política de prueba para un catálogo.')});
 await dialog.getByText('Ver referencia: politica-ficticia.txt').click();
 await expect(dialog.getByRole('region',{name:'Texto de política corporativa'})).toHaveText('Política de prueba para un catálogo.');
 await dialog.getByRole('button',{name:'Guardar revisión de política'}).click();
 await expect(dialog).toHaveCount(0);
 await page.reload();
 await expect(page.getByText('Referencia privada: politica-ficticia.txt')).toBeVisible();
 await expect(page.getByText('Confirmada para la revisión 1')).toBeVisible();
 const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Descargar registro de política'}).click()]);
 expect(await readFile(await download.path(),'utf8')).not.toContain('politica-ficticia');
 await page.getByRole('button',{name:'Editar vínculos de política'}).click();
 await dialog.getByRole('button',{name:'Quitar referencia corporativa'}).click();
 await dialog.getByRole('button',{name:'Guardar revisión de política'}).click();
 await expect(page.getByText('Referencia privada: politica-ficticia.txt')).toHaveCount(0);
});

test('la carpeta de código usa confirmación y un selector nativo sin enviar rutas ni requisitos',async({page})=>{
 await page.addInitScript(()=>{
  Object.defineProperty(window,'isTauri',{value:true});
  let choices=0;
  Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{invoke:async(command:string,args?:Record<string,unknown>)=>{
   if(command==='workspace_link_status')return false;
   if(command==='workspace_inspect_checkpoint')return null;
   if(command==='workspace_code_status'||command==='workspace_create_code_folder'){
    if(Object.keys(args??{}).join(',')!=='projectId'||typeof args?.projectId!=='string'||!args.projectId.startsWith('local-'))throw Error('argumentos incorrectos');
    if(command==='workspace_code_status')return sessionStorage.getItem('code-folder')==='yes';
    if(++choices===1)return null;
    sessionStorage.setItem('code-folder','yes');return true;
   }
   throw Error('fuera de alcance');
  }}});
 });
 await page.goto('/#/local/crear');await fillBrief(page);
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await page.getByText('Carpeta del código',{exact:true}).click();
 await page.getByRole('button',{name:'Preparar carpeta del código'}).click();
 const dialog=page.getByRole('dialog',{name:'Preparar carpeta del código'});
 await dialog.getByRole('button',{name:'Elegir carpeta principal'}).click();
 await expect(dialog).toBeVisible();
 await dialog.getByRole('button',{name:'Elegir carpeta principal'}).click();
 await expect(page.getByText('Carpeta de código preparada en este equipo.')).toBeVisible();
 await page.reload();
 await page.getByText('Carpeta del código',{exact:true}).click();
 await expect(page.getByText('Carpeta de código preparada en este equipo.')).toBeVisible();
});

test('el punto de control requiere una acción, se comprueba al reabrir y recupera sin sobrescribir',async({page})=>{
 await page.addInitScript(()=>{
  Object.defineProperty(window,'isTauri',{value:true});
  const commit='abc123'.repeat(10)+'89ab';
  Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{invoke:async(command:string,args?:Record<string,unknown>)=>{
   if(Object.keys(args??{}).join(',')!=='projectId'||typeof args?.projectId!=='string'||!args.projectId.startsWith('local-'))throw Error('argumentos incorrectos');
   if(command==='workspace_link_status')return false;
   if(command==='workspace_code_status')return true;
   if(command==='workspace_inspect_checkpoint')return sessionStorage.getItem('reference-created');
   if(command==='workspace_create_checkpoint'){
    if(!sessionStorage.getItem('creation-cancelled')){sessionStorage.setItem('creation-cancelled','1');return null;}
    sessionStorage.setItem('reference-created',commit);
    return commit;
   }
   if(command==='workspace_recover_checkpoint'){
    if(sessionStorage.getItem('copied-reference'))throw 'No se reemplazó nada.';
    if(!sessionStorage.getItem('recovery-cancelled')){sessionStorage.setItem('recovery-cancelled','1');return false;}
    sessionStorage.setItem('copied-reference','1');
    return true;
   }
   throw Error('fuera de alcance');
  }}});
 });
 await page.goto('/#/local/crear');await fillBrief(page);
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 const summary=page.getByText('Carpeta del código',{exact:true});
 await summary.click();
 const create=page.getByRole('button',{name:'Crear punto de control de referencia'});
 await expect(create).toBeVisible();
 expect(await page.evaluate(()=>sessionStorage.getItem('creation-cancelled'))).toBeNull();
 await create.click();
 await expect(create).toBeEnabled();
 await expect(page.getByText(/Punto de control verificado/)).toHaveCount(0);
 await create.click();
 await expect(page.getByText(/Punto de control verificado/)).toContainText('abc123abc123');
 await page.reload();
 await summary.click();
 await expect(page.getByText(/Punto de control verificado/)).toBeVisible();
 const recover=page.getByRole('button',{name:'Recuperar HTML como copia'});
 await recover.click();
 await expect(recover).toBeEnabled();
 await expect(page.getByText(/Copia recuperada/)).toHaveCount(0);
 await recover.click();
 await expect(page.getByText(/Copia recuperada/)).toContainText('referencia-recuperada.html');
 await recover.click();
 await expect(page.getByRole('alert')).toContainText('No se reemplazó nada.');
});

test('las versiones Web se guardan tras confirmar y se recuperan sin cambiar la actual',async({page})=>{
 await page.addInitScript(()=>{
  Object.defineProperty(window,'isTauri',{value:true});
  Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{invoke:async(command:string,args:Record<string,unknown>)=>{
   if(command==='workspace_link_status')return false;
   if(command==='workspace_code_status')return true;
   if(command==='workspace_inspect_checkpoint')return null;
   type Row={revision:number;commit:string;htmlSha256:string};
   const rows=JSON.parse(sessionStorage.getItem('ft-web')??'[]') as Row[];
   if(command==='workspace_list_web_versions')return rows;
   if(command==='workspace_save_web_version'){
    const {projectId,revision,raw,lines}=args;
    if(Object.keys(args).sort().join(',')!=='lines,projectId,raw,revision'
     ||typeof projectId!=='string'||typeof revision!=='number'||typeof raw!=='string'||JSON.stringify(lines)!=='[1]')throw 'Argumentos inválidos';
    if(JSON.parse(raw).payload.sourceRevision!==revision)throw 'Snapshot antiguo';
    if(!sessionStorage.getItem('ft-web-approved')){sessionStorage.setItem('ft-web-approved','first cancelled');return null;}
    const row={revision,commit:String(revision).repeat(64),htmlSha256:'c'.repeat(64)};
    rows.push(row);sessionStorage.setItem('ft-web',JSON.stringify(rows));return row;
   }
   if(command==='workspace_recover_web_version'){
    if(args.revision!==1||args.commit!=='1'.repeat(64)||rows.length!==2)throw 'Se pidió otra versión';
    return 'web-recuperada-r1.html';
   }
   throw 'Comando fuera de alcance';
  }}});
 });
 await page.goto('/#/local/crear');await fillBrief(page);
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 async function approve(){
  await page.getByRole('button',{name:'Revisar requisitos'}).click();
  await page.getByRole('dialog',{name:'Confirmar requisitos'}).getByRole('button',{name:'Confirmar 1 requisito'}).click();
 }
 async function history(){
  await page.getByText('Carpeta del código',{exact:true}).click();
  await page.getByText('Versiones de la lista Web',{exact:true}).click();
 }
 async function prepare(){
  await page.getByRole('button',{name:'Preparar nueva versión Web'}).click();
  const modal=page.getByRole('dialog',{name:'Guardar versión Web'});
  await expect(modal).toBeVisible();
  return modal;
 }
 await history();
 await expect(page.getByText('Todavía no hay versiones Web guardadas.')).toBeVisible();
 await expect(page.getByRole('button',{name:'Preparar nueva versión Web'})).toHaveCount(0);
 await approve();
 const dialog=await prepare();
 expect(await page.evaluate(()=>sessionStorage.getItem('ft-web-approved'))).toBeNull();
 await dialog.getByRole('button',{name:'Confirmar guardado local'}).click();
 await expect(dialog.getByRole('button',{name:'Confirmar guardado local'})).toBeEnabled();
 await expect(dialog).toBeVisible();
 await dialog.getByRole('button',{name:'Confirmar guardado local'}).click();
 await expect(page.getByText('Revisión 1 guardada en Git.')).toBeVisible();
 await page.getByRole('button',{name:'Editar proyecto'}).click();
 await page.getByRole('textbox',{name:'Qué debe hacer'}).fill('Mostrar fichas de productos');
 await page.getByRole('button',{name:'Guardar cambios'}).click();
 await approve();
 await history();
 await (await prepare()).getByRole('button',{name:'Confirmar guardado local'}).click();
 await expect(page.getByText('Revisión 2 guardada en Git.')).toBeVisible();
 await page.reload();await history();
 await page.getByRole('button',{name:'Recuperar revisión 1 como copia'}).click();
 await expect(page.getByText(/Copia recuperada: web-recuperada-r1.html/)).toBeVisible();
 await expect(page.getByText(/Revisión 2 · Última guardada/)).toBeVisible();
});

test('genera un catálogo que busca por nombre sin conexión desde un requisito confirmado',async({page,browser},testInfo)=>{
 await page.goto('/#/local/crear');
 await fillBrief(page,'Catálogo funcional');
 await page.getByRole('textbox',{name:'Qué debe hacer'}).fill('Buscar productos por nombre\nAceptar pagos');
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 const prepare=page.getByRole('button',{name:'Preparar catálogo web'});
 await expect(prepare).toHaveCount(0);
 await page.getByRole('button',{name:'Revisar requisitos'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Confirmar 2 requisitos'}).click();
 await expect(prepare).toHaveCount(0);
 await page.getByRole('button',{name:'Revisar política local'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Guardar revisión de política'}).click();
 await prepare.click();
 const dialog=page.getByRole('dialog',{name:'Preparar catálogo web'});
 const products=dialog.getByRole('textbox',{name:'Productos, uno por línea'});
 const generate=dialog.getByRole('button',{name:'Generar y descargar catálogo HTML'});
 await products.fill('x'.repeat(121));
 await generate.click();
 await expect(dialog.getByRole('alert')).toContainText('120 caracteres');
 await products.fill('Té verde\nCafé <selección> & grano\nPan');
 const [download]=await Promise.all([page.waitForEvent('download'),generate.click()]);
 const target=testInfo.outputPath('catalogo.html');
 await download.saveAs(target);
 const html=await readFile(target,'utf8');
 const expected=createHash('sha256').update(await readFile(target)).digest('hex');
 await expect(page.getByRole('textbox',{name:'Huella SHA-256 de la descarga'})).toHaveValue(expected);
 await expect(page.getByText('Última descarga solicitada:',{exact:false})).toContainText('REQ-R1-L1');
 const [receiptDownload]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Descargar ficha del catálogo'}).click()]);
 const receiptPath=testInfo.outputPath('ficha.json');
 await receiptDownload.saveAs(receiptPath);
 const receiptText=await readFile(receiptPath,'utf8');
 expect(JSON.parse(receiptText)).toEqual({schema:1,recipe:'web.local-catalog-search-v1',revision:1,requirementId:'REQ-R1-L1',sha256:expected});
 expect(receiptText).not.toContain('Té verde');
 await prepare.click();
 await products.fill('Té verde\nCafé <selección> & grano\nPan');
 const [archive]=await Promise.all([page.waitForEvent('download'),dialog.getByRole('button',{name:'Descargar catálogo y ficha en ZIP'}).click()]);
 const archivePath=testInfo.outputPath('catalogo.zip');
 await archive.saveAs(archivePath);
 expect(archive.suggestedFilename()).toBe('catalogo-web-r1.zip');
 await page.reload();
 await page.getByText('Verificar un catálogo HTML',{exact:true}).click();
 await page.getByLabel('ZIP del catálogo',{exact:true}).setInputFiles(archivePath);
 await expect(page.getByText('El HTML coincide con la ficha del ZIP.',{exact:false})).toContainText('REQ-R1-L1');
 await page.getByLabel('Archivo HTML del catálogo').setInputFiles(target);
 await page.getByRole('textbox',{name:'Huella SHA-256 guardada'}).fill('incorrecta');
 await page.getByRole('button',{name:'Comparar huella'}).click();
 await expect(page.getByRole('alert')).toContainText('64 caracteres');
 await page.getByLabel('Ficha del catálogo (JSON)').setInputFiles(receiptPath);
 await expect(page.getByText('Ficha leída: revisión 1 · REQ-R1-L1.')).toBeVisible();
 await expect(page.getByRole('textbox',{name:'Huella SHA-256 guardada'})).toHaveValue(expected);
 await page.getByRole('button',{name:'Comparar huella'}).click();
 await expect(page.getByText('La huella coincide:',{exact:false})).toBeVisible();
 await page.getByLabel('Archivo HTML del catálogo').setInputFiles({
  name:'catalogo.html',mimeType:'text/html',buffer:Buffer.from(html.replace('Pan</li>','Sal</li>')),
 });
 await page.getByRole('button',{name:'Comparar huella'}).click();
 await expect(page.getByRole('alert')).toContainText('La huella no coincide');
 expect(html).not.toContain('Aceptar pagos');
 expect(html).not.toContain('Una tienda de ejemplo.');
 const ctx=await browser.newContext({offline:true});
 const external:string[]=[];
 ctx.on('request',r=>{if(/^https?:/.test(r.url()))external.push(r.url());});
 try{
  const output=await ctx.newPage();
  await output.goto(pathToFileURL(target).href);
  const search=output.getByRole('searchbox',{name:'Buscar productos por nombre'});
  await expect(output.getByRole('status')).toHaveText('3 productos.');
  await search.fill('CAFE');
  await expect(output.getByRole('listitem')).toHaveText(['Café <selección> & grano']);
  await expect(output.getByRole('status')).toHaveText('1 producto.');
  await search.fill('sin coincidencia');
  await expect(output.getByRole('listitem')).toHaveCount(0);
  await expect(output.getByRole('status')).toHaveText('No hay coincidencias.');
  await search.fill('');
  await expect(output.getByRole('listitem')).toHaveCount(3);
  expect(external).toEqual([]);
 }finally{await ctx.close();}
});

test('bloquea un catálogo preparado si otra pestaña cambia la política o el requisito',async({page,context})=>{
 const requirement='Buscar productos por nombre';
 await page.goto('/#/local/crear');
 await fillBrief(page,'Catálogo con revisiones');
 await page.getByRole('textbox',{name:'Qué debe hacer'}).fill(requirement);
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 const confirm=async(p:Page)=>{
  await p.getByRole('button',{name:'Revisar requisitos'}).click();
  await p.getByRole('dialog').getByRole('button',{name:/Confirmar 1 requisito/}).click();
  await p.getByRole('button',{name:'Revisar política local'}).click();
  await p.getByRole('dialog').getByRole('button',{name:'Guardar revisión de política'}).click();
 };
 await confirm(page);
 const prepare=page.getByRole('button',{name:'Preparar catálogo web'});
 const dialog=page.getByRole('dialog',{name:'Preparar catálogo web'});
 const products=dialog.getByRole('textbox',{name:'Productos, uno por línea'});
 const generate=dialog.getByRole('button',{name:'Generar y descargar catálogo HTML'});
 const downloads:string[]=[];
 page.on('download',d=>downloads.push(d.suggestedFilename()));
 await prepare.click();
 await products.fill('Té verde\nPan integral');
 const other=await context.newPage();
 try{
  await other.goto(page.url());
  await other.getByRole('button',{name:'Editar vínculos de política'}).click();
  const policy=other.getByRole('dialog');
  await policy.getByLabel('No publicar ni desplegar').selectOption('1');
  await policy.getByRole('button',{name:'Guardar revisión de política'}).click();
  await expect(policy).toHaveCount(0);
  await generate.click();
  await expect(page.getByText('No se descargó el catálogo:',{exact:false})).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(downloads).toEqual([]);
  await prepare.click();
  await expect(products).toHaveValue('Té verde\nPan integral');
  await other.getByRole('button',{name:'Editar proyecto'}).click();
  await other.getByRole('textbox',{name:'Qué debe hacer'}).fill('Listar productos por categoría');
  await other.getByRole('button',{name:'Guardar cambios'}).click();
  await expect(other.getByRole('button',{name:'Editar proyecto'})).toBeVisible();
  await generate.click();
  await expect(page.getByText('No se descargó el catálogo:',{exact:false})).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(prepare).toHaveCount(0);
  expect(downloads).toEqual([]);
 }finally{await other.close();}
});

test('guarda dos versiones del catálogo en el proyecto y recupera la primera como ZIP',async({page,context})=>{
 await page.goto('/#/local/crear');
 await fillBrief(page,'Catálogo con historial');
 await page.getByRole('textbox',{name:'Qué debe hacer'}).fill('Buscar productos por nombre');
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await page.getByRole('button',{name:'Revisar requisitos'}).click();
 await page.getByRole('dialog').getByRole('button',{name:/Confirmar 1 requisito/}).click();
 await page.getByRole('button',{name:'Revisar política local'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Guardar revisión de política'}).click();
 const other=await context.newPage();
 await other.goto(page.url());
 async function save(p:Page,text:string){
  await p.getByRole('button',{name:'Preparar catálogo web'}).click();
  const dialog=p.getByRole('dialog',{name:'Preparar catálogo web'});
  await dialog.getByRole('textbox',{name:'Productos, uno por línea'}).fill(text);
  await dialog.getByRole('button',{name:'Guardar como nueva versión local'}).click();
  await expect(p.getByText('Versión guardada en este perfil.')).toBeVisible();
 }
 await Promise.all([save(page,'Té verde'),save(other,'Café tostado')]);
 await other.close();
 await page.reload();
 await page.getByText('Versiones guardadas del catálogo',{exact:true}).click();
 await expect(page.getByText('Versión 2 · revisión 1 · 1 producto · Última guardada')).toBeVisible();
 const copies:string[]=[];
 for(const n of [1,2]){
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Descargar copia de la versión '+n}).click()]);
  expect(download.suggestedFilename()).toBe('catalogo-version-'+n+'-copia.zip');
  const zip=new ZipReader(new BlobReader(new Blob([new Uint8Array(await readFile((await download.path())!))])));
  try{
   const rows=await zip.getEntries();
   const html=rows.find((row):row is FileEntry=>!row.directory&&row.filename==='catalogo.html');
   expect(html).toBeDefined();
   const content=await html!.getData(new TextWriter());
   copies.push(content.includes('<li>Té verde</li>')?'Té verde':content.includes('<li>Café tostado</li>')?'Café tostado':'desconocido');
  }finally{await zip.close();}
  await expect(page.getByText('Copia de la versión '+n+' solicitada.',{exact:false})).toBeVisible();
 }
 expect(copies.sort()).toEqual(['Café tostado','Té verde']);
 await expect(page.getByText('Versión 2 · revisión 1 · 1 producto · Última guardada')).toBeVisible();
});

test('un respaldo de dos versiones exige identidad, revisión suficiente y una única recuperación',async({page,browser},testInfo)=>{
 const requirement='Buscar productos por nombre';
 await page.goto('/#/local/crear');
 await fillBrief(page,'Catálogo portable');
 await page.getByRole('textbox',{name:'Qué debe hacer'}).fill(requirement);
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 async function save(products:string){
  await page.getByRole('button',{name:'Revisar requisitos'}).click();
  await page.getByRole('dialog').getByRole('button',{name:/Confirmar 1 requisito/}).click();
  await page.getByRole('button',{name:'Revisar política local'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Guardar revisión de política'}).click();
  await page.getByRole('button',{name:'Preparar catálogo web'}).click();
  await page.getByRole('dialog').getByRole('textbox',{name:'Productos, uno por línea'}).fill(products);
  await page.getByRole('button',{name:'Guardar como nueva versión local'}).click();
  await expect(page.getByText('Versión guardada en este perfil.')).toBeVisible();
 }
 await save('Té verde');
 await page.getByRole('button',{name:'Editar proyecto'}).click();
 await page.getByRole('textbox',{name:'Nombre',exact:true}).fill('Catálogo portable revisado');
 await page.getByRole('button',{name:'Guardar cambios'}).click();
 await save('Café tostado');
 await page.getByText('Versiones guardadas del catálogo',{exact:true}).click();
 const [file]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Descargar respaldo del historial'}).click()]);
 const path=testInfo.outputPath('historial.json');
 await file.saveAs(path);
 const {data:{projectId}}=JSON.parse(await readFile(path,'utf8'));
 const select=(p:Page)=>p.getByLabel('Respaldo del historial del catálogo',{exact:true}).setInputFiles(path);
 const confirm=(p:Page)=>p.getByRole('button',{name:'Confirmar recuperación del historial'});
 await select(page);
 await expect(page.getByRole('alert')).toContainText('No se reemplazó ni mezcló ninguna.');
 await expect(confirm(page)).toHaveCount(0);
 async function openProfile(id:string,rev:number){
  const context=await browser.newContext();
  const p=await context.newPage();
  await p.addInitScript(({sourceId,sourceRevision})=>{
   Object.defineProperty(window,'isTauri',{value:true});
   Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{
    invoke:async(command:string)=>{
     if(command==='workspace_link_status'||command==='workspace_code_status')return false;
     if(command!=='workspace_open_project_folder')throw Error('Comando no esperado');
     const savedAt='2026-12-16T17:00:00.000Z';
     const payload={schema:1,sourceId,sourceRevision,savedAt,
      brief:{name:'Catálogo portable',idea:'Una aplicación de catálogo.',audience:'Una tienda de ejemplo.',requirements:'Buscar productos por nombre',platform:'Web'}};
     const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload)));
     const sha256=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
     return {latestRaw:JSON.stringify({kind:'fabricatech.project.snapshot',payload,sha256}),entries:[{revision:sourceRevision,savedAt}],skipped:0};
    }
   }});
  },{sourceId:id,sourceRevision:rev});
  await p.goto('/#/local');
  await p.getByRole('button',{name:'Abrir proyecto desde carpeta'}).click();
  await p.getByRole('button',{name:'Elegir carpeta de proyecto'}).click();
  await p.getByRole('button',{name:'Abrir revisión verificada'}).click();
  await p.getByText('Versiones guardadas del catálogo',{exact:true}).click();
  return {p,context};
 }
 const old=await openProfile(projectId,1);
 try{
  await select(old.p);
  await expect(old.p.getByRole('alert')).toContainText('necesita la revisión 2');
  await expect(confirm(old.p)).toHaveCount(0);
  await expect(old.p.getByText('Todavía no hay versiones del catálogo.')).toBeVisible();
 }finally{await old.context.close();}
 const foreign=await openProfile('local-12345678-1234-1234-1234-123456789012',2);
 try{
  await select(foreign.p);
  await expect(foreign.p.getByRole('alert')).toContainText('pertenece a otro proyecto');
  await expect(confirm(foreign.p)).toHaveCount(0);
 }finally{await foreign.context.close();}
 const clean=await openProfile(projectId,2);
 try{
  const second=await clean.context.newPage();
  await second.goto(clean.p.url());
  await second.getByText('Versiones guardadas del catálogo',{exact:true}).click();
  await Promise.all([select(clean.p),select(second)]);
  for(const p of [clean.p,second]){
   await expect(p.getByText('Respaldo verificado: 2 versiones.',{exact:false})).toBeVisible();
   await expect(confirm(p)).toBeEnabled();
  }
  await Promise.all([confirm(clean.p).click(),confirm(second).click()]);
  await Promise.all([expect(confirm(clean.p)).toHaveCount(0),expect(confirm(second)).toHaveCount(0)]);
  const outcomes=await Promise.all([clean.p,second].map(p=>p.locator('body').innerText()));
  expect(outcomes.filter(t=>t.includes('Historial del catálogo recuperado en este perfil.'))).toHaveLength(1);
  expect(outcomes.filter(t=>t.includes('No se reemplazó ni mezcló ninguna.'))).toHaveLength(1);
  await clean.p.reload();
  await clean.p.getByText('Versiones guardadas del catálogo',{exact:true}).click();
  await expect(clean.p.getByText('Versión 2 · revisión 2 · 1 producto · Última guardada')).toBeVisible();
  for(const [n,text] of [[1,'Té verde'],[2,'Café tostado']] as const){
   const [copy]=await Promise.all([clean.p.waitForEvent('download'),clean.p.getByRole('button',{name:'Descargar copia de la versión '+n}).click()]);
   const zip=new ZipReader(new BlobReader(new Blob([new Uint8Array(await readFile((await copy.path())!))])));
   try{
    const html=(await zip.getEntries()).find((row):row is FileEntry=>!row.directory&&row.filename==='catalogo.html');
    expect(await html!.getData(new TextWriter())).toContain('<li>'+text+'</li>');
   }finally{await zip.close();}
  }
 }finally{await clean.context.close();}
});

test('el catálogo solo envía un respaldo a la carpeta vinculada por acción explícita',async({page})=>{
 await page.addInitScript(()=>{
  const calls:Record<string,unknown>[]=[];
  Object.defineProperty(window,'catalogMirrorCalls',{value:calls});
  Object.defineProperty(window,'isTauri',{value:true});
  Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{
   invoke:async(command:string,args:Record<string,unknown>)=>{
    if(command==='workspace_link_status'||command==='workspace_code_status')return false;
    if(command!=='workspace_save_catalog_mirror')throw Error('Comando no esperado: '+command);
    calls.push(args);
    if(calls.length===1)throw 'Vincula la carpeta del proyecto en Estado y revisión antes de guardar el respaldo.';
    if(calls.length===2)return null;
    return calls.length===3;
   }
  }});
 });
 const calls=()=>page.evaluate(()=>(window as unknown as {catalogMirrorCalls:Record<string,unknown>[]}).catalogMirrorCalls);
 await page.goto('/#/local/crear');
 await fillBrief(page,'Inventario ficticio');
 await page.getByRole('textbox',{name:'Qué debe hacer'}).fill('Buscar productos por nombre');
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await page.getByRole('button',{name:'Revisar requisitos'}).click();
 await page.getByRole('dialog').getByRole('button',{name:/Confirmar 1 requisito/}).click();
 await page.getByRole('button',{name:'Revisar política local'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Guardar revisión de política'}).click();
 await page.getByRole('button',{name:'Preparar catálogo web'}).click();
 await page.getByRole('dialog').getByRole('textbox',{name:'Productos, uno por línea'}).fill('Té & limón');
 await page.getByRole('button',{name:'Guardar como nueva versión local'}).click();
 await page.getByText('Versiones guardadas del catálogo',{exact:true}).click();
 expect(await calls()).toHaveLength(0);
 const save=page.getByRole('button',{name:'Guardar respaldo en la carpeta vinculada'});
 await save.click();
 await expect(page.getByRole('alert')).toContainText('Vincula la carpeta');
 await save.click();
 await expect(save).toBeEnabled();
 await expect(page.getByText('Respaldo guardado en', {exact:false})).toHaveCount(0);
 await save.click();
 await expect(page.getByText('Respaldo guardado en', {exact:false})).toBeVisible();
 await save.click();
 await expect(page.getByText('Ya existía el mismo respaldo.', {exact:false})).toBeVisible();
 const received=await calls();
 expect(received).toHaveLength(4);
 for(const args of received){
  expect(Object.keys(args).sort()).toEqual(['projectId','raw']);
  const raw=String(args.raw);
  const body=JSON.parse(raw);
  expect(body.kind).toBe('fabricatech.catalog-history.v1');
  expect(body.data.projectId).toBe(args.projectId);
  expect(body.data.versions[0].products).toEqual(['Té & limón']);
  expect(raw).not.toContain('policyReview');
  expect(raw).not.toContain('<html');
 }
});

test('la recuperación directa valida la copia y pide confirmar antes de guardar',async({page})=>{
 const raw=await readFile(new URL('../fixtures/catalog-mirror-2.json',import.meta.url),'utf8');
 const corrupt=JSON.parse(raw);
 corrupt.data.versions[1].products[0]='Producto cambiado';
 corrupt.sha256=createHash('sha256').update(JSON.stringify(corrupt.data)).digest('hex');
 await page.addInitScript(({raw,corrupt,id})=>{
  const reads:Record<string,unknown>[]=[];
  Object.defineProperty(window,'catalogMirrorReads',{value:reads});
  Object.defineProperty(window,'isTauri',{value:true});
  Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{
   invoke:async(command:string,args:Record<string,unknown>)=>{
    if(command==='workspace_link_status')return true;
    if(command==='workspace_code_status')return false;
    if(command==='workspace_read_catalog_mirror'){
     reads.push(args);
     return reads.length===1?null:reads.length===2?corrupt:raw;
    }
    if(command!=='workspace_open_project_folder')throw Error('Comando no esperado: '+command);
    const savedAt='2026-12-16T17:00:00.000Z',sourceRevision=4;
    const payload={schema:1,sourceId:id,sourceRevision,savedAt,
     brief:{name:'Proyecto ficticio',idea:'Catálogo',audience:'Vecinos',requirements:'Buscar productos por nombre',platform:'Web'}};
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload)));
    const sha256=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
    return {latestRaw:JSON.stringify({kind:'fabricatech.project.snapshot',payload,sha256}),entries:[{revision:sourceRevision,savedAt}],skipped:0};
   }
  }});
 },{raw,corrupt:JSON.stringify(corrupt),id:corrupt.data.projectId});
 await page.goto('/#/local');
 await page.getByRole('button',{name:'Abrir proyecto desde carpeta'}).click();
 await page.getByRole('button',{name:'Elegir carpeta de proyecto'}).click();
 await page.getByRole('button',{name:'Abrir revisión verificada'}).click();
 await page.getByText('Versiones guardadas del catálogo',{exact:true}).click();
 const read=page.getByRole('button',{name:'Revisar respaldo de la carpeta vinculada'});
 const confirm=page.getByRole('button',{name:'Confirmar recuperación del historial'});
 const reads=()=>page.evaluate(()=>(window as unknown as {catalogMirrorReads:Record<string,unknown>[]}).catalogMirrorReads);
 expect(await reads()).toEqual([]);
 await read.click();
 await expect(page.getByText('No hay respaldos del catálogo en la carpeta vinculada.')).toBeVisible();
 await read.click();
 await expect(page.getByRole('alert')).toContainText('No se pudo comprobar el historial');
 await expect(confirm).toHaveCount(0);
 await read.click();
 await expect(confirm).toBeEnabled();
 await expect(page.getByText('Todavía no hay versiones del catálogo.')).toBeVisible();
 await page.getByRole('button',{name:'Descartar respaldo preparado'}).click();
 await expect(confirm).toHaveCount(0);
 await read.click();
 await confirm.click();
 await expect(page.getByText('Historial del catálogo recuperado en este perfil.')).toBeVisible();
 await read.click();
 await expect(page.getByRole('alert')).toContainText('No se reemplazó ni mezcló ninguna.');
 expect(await reads()).toEqual(Array.from({length:5},()=>({projectId:corrupt.data.projectId})));
 await page.reload();
 await page.getByText('Versiones guardadas del catálogo',{exact:true}).click();
 await expect(page.getByText('Versión 2 · revisión 4 · 2 productos · Última guardada')).toBeVisible();
 expect(await reads()).toEqual([]);
});

test('la vista previa de copia revisa el destino sin guardar ni mover archivos',async({page})=>{
 await page.addInitScript(()=>{
  const calls:{command:string;args:Record<string,unknown>}[]=[];
  Object.defineProperty(window,'definitionCloneCalls',{value:calls});
  Object.defineProperty(window,'isTauri',{value:true});
  Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{
   invoke:async(command:string,args:Record<string,unknown>)=>{
    calls.push({command,args});
    if(command==='workspace_link_status')return true;
    if(command==='workspace_code_status')return false;
    if(command!=='workspace_preview_definition_clone')throw Error('Comando no esperado: '+command);
    const count=calls.filter(row=>row.command===command).length;
    if(count===2)throw 'Elige una carpeta vacía y separada del proyecto para preparar la copia.';
    if(count!==3)return null;
    return {snapshotCount:3,revisionCount:2,latestRevision:4,snapshotBytes:2100,
     requiredBytes:1054772,availableBytes:16777216,inventorySha256:'e'.repeat(64)};
   }
  }});
 });
 const calls=()=>page.evaluate(()=>(window as unknown as {definitionCloneCalls:{command:string;args:Record<string,unknown>}[]}).definitionCloneCalls);
 await page.goto('/#/local/crear');
 await fillBrief(page,'Proyecto ficticio para copiar');
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await page.getByRole('button',{name:'Revisar destino para una copia'}).click();
 const dialog=page.getByRole('dialog',{name:'Vista previa de la copia'});
 const select=dialog.getByRole('button',{name:'Elegir destino de la copia'});
 const summary=dialog.getByText('Destino apto para las definiciones comprobadas.');
 expect((await calls()).filter(c=>c.command==='workspace_preview_definition_clone')).toHaveLength(0);
 await select.click();
 await expect(select).toBeEnabled();
 await expect(summary).toHaveCount(0);
 await select.click();
 await expect(dialog.getByRole('alert')).toContainText('carpeta vacía y separada');
 await select.click();
 await expect(summary).toBeVisible();
 await expect(dialog.getByText('Última revisión guardada en carpeta')).toBeVisible();
 await expect(dialog.getByText('No se copiará nada',{exact:false})).toBeVisible();
 await select.click();
 await expect(select).toBeEnabled();
 await expect(summary).toHaveCount(0);
 const observed=await calls();
 expect(observed.every(c=>['workspace_link_status','workspace_code_status','workspace_preview_definition_clone'].includes(c.command))).toBe(true);
 const previews=observed.filter(c=>c.command==='workspace_preview_definition_clone');
 expect(previews).toHaveLength(4);
 expect(previews.every(c=>Object.keys(c.args).join(',')==='projectId'&&c.args.projectId===previews[0].args.projectId)).toBe(true);
});

test('guarda las definiciones solo con vista previa vigente y confirmación de escritorio',async({page})=>{
 await page.addInitScript(()=>{
  const writes:Record<string,unknown>[]=[];
  Object.defineProperty(window,'definitionCloneWrites',{value:writes});
  Object.defineProperty(window,'isTauri',{value:true});
  let previews=0;
  Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{
   invoke:async(command:string,args:Record<string,unknown>)=>{
    if(command==='workspace_link_status')return true;
    if(command==='workspace_code_status')return false;
    const plan=(hash:string)=>({snapshotCount:2,revisionCount:2,latestRevision:5,snapshotBytes:2000,
     requiredBytes:1054672,availableBytes:16777216,inventorySha256:hash.repeat(64)});
    if(command==='workspace_preview_definition_clone')return plan(++previews===1?'a':'b');
    if(command!=='workspace_save_definition_clone')throw Error('Comando no esperado: '+command);
    writes.push(args);
    if(writes.length===1)return null;
    if(writes.length===2)throw 'Las revisiones de origen cambiaron. Repite la vista previa antes de preparar una copia.';
    return plan('b');
   }
  }});
 });
 const writes=()=>page.evaluate(()=>(window as unknown as {definitionCloneWrites:Record<string,unknown>[]}).definitionCloneWrites);
 await page.goto('/#/local/crear');
 await fillBrief(page,'Proyecto ficticio con dos revisiones');
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await page.getByRole('button',{name:'Revisar destino para una copia'}).click();
 const dialog=page.getByRole('dialog',{name:'Vista previa de la copia'});
 const select=dialog.getByRole('button',{name:'Elegir destino de la copia'});
 const save=dialog.getByRole('button',{name:'Guardar copia de las definiciones'});
 await expect(save).toHaveCount(0);
 await select.click();
 await expect(save).toBeEnabled();
 expect(await writes()).toEqual([]);
 await save.click();
 await expect(dialog.getByText('Guardado cancelado. No se creó una copia.')).toBeVisible();
 await expect(save).toBeEnabled();
 await save.click();
 await expect(dialog.getByRole('alert')).toContainText('Las revisiones de origen cambiaron');
 await expect(save).toHaveCount(0);
 await select.click();
 await save.click();
 await expect(dialog.getByRole('status')).toContainText('Copia guardada y verificada.');
 await expect(dialog.getByRole('status')).toContainText('Última revisión: 5.');
 await expect(save).toHaveCount(0);
 const entries=await writes();
 expect(entries).toHaveLength(3);
 expect(entries[0].projectId).toMatch(/^local-/);
 expect(entries).toEqual(['a','a','b'].map(hash=>({projectId:entries[0].projectId,inventorySha256:hash.repeat(64)})));
});

test('compara una copia por sus definiciones, aunque el número de revisión coincida',async({page})=>{
 await page.addInitScript(()=>{
  Object.defineProperty(window,'isTauri',{value:true});
  const compares:Record<string,unknown>[]=[];
  Object.defineProperty(window,'definitionComparisons',{value:compares});
  Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{
   invoke:async(command:string,args:Record<string,unknown>)=>{
    if(command==='workspace_link_status')return true;
    if(command==='workspace_code_status')return false;
    if(command!=='workspace_compare_definition_copy')throw Error('No se esperaba una escritura: '+command);
    compares.push(args);
    if(compares.length===2)return null;
    if(compares.length===3)throw 'La copia no pasó la comprobación de integridad.';
    return {matches:compares.length===1,linkedRevision:5,copyRevision:5,linkedRevisions:2,copyRevisions:2,
     catalogStatus:compares.length===1?'different':'unverified'};
   }
  }});
 });
 await page.goto('/#/local/crear');
 await fillBrief(page,'Comparar un proyecto ficticio');
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await page.getByRole('button',{name:'Comprobar una copia guardada'}).click();
 const dialog=page.getByRole('dialog',{name:'Comparar copia con carpeta vinculada'});
 const choose=dialog.getByRole('button',{name:'Elegir copia para comparar'});
 const status=dialog.getByRole('status');
 await expect(status).toHaveCount(0);
 await choose.click();
 await expect(status).toContainText('Las definiciones de la copia coinciden.');
 await expect(status).toContainText('Los respaldos de catálogo no coinciden.');
 await choose.click();
 await expect(choose).toBeEnabled();
 await expect(status).toHaveCount(0);
 await choose.click();
 await expect(dialog.getByRole('alert')).toContainText('comprobación de integridad');
 await choose.click();
 await expect(status).toContainText('Las definiciones de la copia no coinciden.');
 await expect(status).toContainText('No se pudieron comprobar todos los respaldos de catálogo.');
 await expect(status.getByText(/Última revisión: 5/)).toHaveCount(2);
 const compares=await page.evaluate(()=>(window as unknown as {definitionComparisons:Record<string,unknown>[]}).definitionComparisons);
 expect(compares).toHaveLength(4);
 expect(compares.every(args=>Object.keys(args).join(',')==='projectId'&&args.projectId===compares[0].projectId)).toBe(true);
});

test('cambiar la carpeta vinculada usa otro flujo y no guarda si se cancela o falla',async({page})=>{
 await page.addInitScript(()=>{
  const calls:Record<string,unknown>[]=[];
  Object.defineProperty(window,'relinkCalls',{value:calls});
  Object.defineProperty(window,'isTauri',{value:true});
  Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{
   invoke:async(command:string,args:Record<string,unknown>)=>{
    if(command==='workspace_link_status')return true;
    if(command==='workspace_code_status')return false;
    if(command!=='workspace_relink_definition_folder')throw Error('Se intentó activar o guardar por otra vía.');
    calls.push(args);
    if(calls.length===1)return null;
    if(calls.length===2)throw 'No se cambió el vínculo. Los respaldos de catálogo no coinciden.';
    if(calls.length===3)throw 'No se cambió el vínculo. La carpeta no pasó la prueba de escritura temporal.';
    return true;
   }
  }});
 });
 await page.goto('/#/local/crear');
 await fillBrief(page,'Proyecto ficticio para cambiar de carpeta');
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await page.getByRole('button',{name:'Cambiar carpeta de revisiones'}).click();
 const dialog=page.getByRole('dialog',{name:'Cambiar carpeta vinculada'});
 const choose=dialog.getByRole('button',{name:'Elegir una copia existente'});
 await expect(dialog.getByText(/espacio disponible/)).toBeVisible();
 await choose.click();
 await expect(choose).toBeEnabled();
 await expect(dialog.getByRole('alert')).toHaveCount(0);
 await choose.click();
 await expect(dialog.getByRole('alert')).toContainText('Los respaldos de catálogo no coinciden');
 await choose.click();
 await expect(dialog.getByRole('alert')).toContainText('no pasó la prueba de escritura temporal');
 await choose.click();
 await expect(dialog).toHaveCount(0);
 await expect(page.getByText('Las próximas revisiones se guardarán en la nueva carpeta.')).toBeVisible();
 const calls=await page.evaluate(()=>(window as unknown as {relinkCalls:Record<string,unknown>[]}).relinkCalls);
 expect(calls).toHaveLength(4);
 expect(calls.every(args=>Object.keys(args).join(',')==='projectId'&&args.projectId===calls[0].projectId)).toBe(true);
});

test('copia el catálogo por separado y solo después de comprobar las definiciones',async({page})=>{
 await page.addInitScript(()=>{
  const writes:Record<string,unknown>[]=[];
  Object.defineProperty(window,'catalogCopyCalls',{value:writes});
  Object.defineProperty(window,'isTauri',{value:true});
  Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{
   invoke:async(command:string,args:Record<string,unknown>)=>{
    if(command==='workspace_link_status')return true;
    if(command==='workspace_code_status')return false;
    if(command==='workspace_compare_definition_copy')return {
     matches:true,linkedRevision:5,copyRevision:5,linkedRevisions:2,copyRevisions:2,
     catalogStatus:writes.length===3?'identical':'different',
    };
    if(command!=='workspace_copy_catalog_backups')throw Error('No se esperaba cambiar el vínculo.');
    writes.push(args);
    if(writes.length===1)return null;
    if(writes.length===2)throw 'La copia ya tiene una carpeta de respaldos de catálogo.';
    return 2;
   }
  }});
 });
 await page.goto('/#/local/crear');
 await fillBrief(page,'Proyecto ficticio y sus respaldos');
 await page.getByRole('button',{name:'Guardar proyecto local',exact:true}).click();
 await page.getByRole('button',{name:'Comprobar una copia guardada'}).click();
 const dialog=page.getByRole('dialog',{name:'Comparar copia con carpeta vinculada'});
 const choose=dialog.getByRole('button',{name:'Elegir copia para comparar'});
 const copy=dialog.getByRole('button',{name:'Copiar respaldos del catálogo'});
 await expect(copy).toHaveCount(0);
 await choose.click();
 await copy.click();
 await expect(copy).toBeEnabled();
 await expect(dialog.getByRole('status')).toContainText('Las definiciones de la copia coinciden.');
 await copy.click();
 await expect(dialog.getByRole('alert')).toContainText('La copia ya tiene una carpeta de respaldos de catálogo');
 await copy.click();
 await expect(dialog.getByRole('status')).toContainText('Respaldos copiados y verificados: 2.');
 await expect(copy).toHaveCount(0);
 await choose.click();
 await expect(dialog.getByRole('status')).toContainText('Los respaldos de catálogo en las dos carpetas coinciden.');
 const writes=await page.evaluate(()=>(window as unknown as {catalogCopyCalls:Record<string,unknown>[]}).catalogCopyCalls);
 expect(writes).toHaveLength(3);
 expect(writes.every(args=>Object.keys(args).join(',')==='projectId'&&args.projectId===writes[0].projectId)).toBe(true);
});
