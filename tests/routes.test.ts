import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRoute,routeFor,routes} from '../apps/desktop/src/routes.ts';
test('las 11 rutas tienen identificador estable y URL reversible',()=>{assert.equal(routes.length,11);for(const [id] of routes)assert.equal(parseRoute(routeFor(id)).id,id);});
test('ruta inválida no se interpreta como un proyecto existente',()=>{assert.equal(parseRoute('/proyecto/x/desconocido').missing,true);});
