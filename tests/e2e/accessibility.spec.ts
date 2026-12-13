import {test,expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {routes,routeFor} from '../../apps/desktop/src/routes';
test('auditoría automática WCAG A/AA de las 11 vistas y temas principales',async({page})=>{
 test.setTimeout(90000);
 const violations:string[]=[];
 for(const [id] of routes){
  await page.goto('/#'+routeFor(id));
  await expect(page.locator('main h1')).toBeVisible();
  const result=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();
  for(const v of result.violations)violations.push(id+' '+v.id+' '+v.nodes.map(n=>n.target.join(' ')).join(', '));
 }
 await page.goto('/#/ajustes');
 await page.getByLabel('Tema').selectOption('Oscuro');
 const dark=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();
 for(const v of dark.violations)violations.push('dark '+v.id+' '+v.nodes.map(n=>n.target.join(' ')).join(', '));
 expect(violations).toEqual([]);
});
test('controles a 800 px y texto al 200 % siguen disponibles',async({page})=>{
 await page.setViewportSize({width:800,height:768});
 await page.goto('/#/ajustes');
 await page.getByRole('tab',{name:'Uso y accesibilidad'}).click();
 await page.getByLabel('Texto al 200 %').check();
 await page.getByRole('button',{name:'Menú',exact:true}).click();
 await expect(page.getByRole('link',{name:'Crear proyecto'})).toBeVisible();
 await page.getByRole('link',{name:'Crear proyecto'}).click();
 await expect(page.getByRole('textbox',{name:'Nombre'})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
test('capturas de revisión de escritorio y espacio reducido',async({page},testInfo)=>{
 await page.goto('/#/inicio');
 await page.screenshot({path:testInfo.outputPath('01-inicio-claro.png'),fullPage:true});
 await page.goto('/#/crear');
 await page.screenshot({path:testInfo.outputPath('03-asistente-claro.png'),fullPage:true});
 await page.goto('/#/ajustes');
 await page.getByLabel('Tema').selectOption('Oscuro');
 await page.goto('/#/proyecto/tienda/ejecuciones');
 await page.screenshot({path:testInfo.outputPath('05-ejecuciones-oscuro.png'),fullPage:true});
 await page.getByRole('link',{name:'Ajustes',exact:true}).click();
 await page.getByLabel('Tema').selectOption('Claro');
 await page.goto('/#/proyecto/tienda/calidad');
 await page.screenshot({path:testInfo.outputPath('07-calidad-escritorio.png'),fullPage:true});
 await page.setViewportSize({width:800,height:768});
 await page.screenshot({path:testInfo.outputPath('07-calidad-800.png'),fullPage:true});
});
