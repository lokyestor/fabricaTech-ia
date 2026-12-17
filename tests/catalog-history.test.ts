import test from 'node:test';
import assert from 'node:assert/strict';
import {readCatalogVersions,rebuildCatalogVersion} from '../apps/desktop/src/local/catalog-history.ts';
import {createCatalogReceipt} from '../apps/desktop/src/local/catalog-receipt.ts';
import {renderCatalogPage} from '../apps/desktop/src/local/catalog-recipe.ts';
import {sha256Hex} from '../apps/desktop/src/local/reference-package.ts';

test('reconstruye desde datos y no devuelve una versión distinta de la registrada',async()=>{
 const source={name:'Catálogo de prueba',revision:2,requirementId:'REQ-R2-L1'};
 const products=['Té <verde>','Café'];
 const html=new TextEncoder().encode(await renderCatalogPage(source,products));
 const receipt=createCatalogReceipt(2,source.requirementId,await sha256Hex(html));
 const raw={version:1,name:source.name,products,receipt};
 const [row]=readCatalogVersions([raw]);
 assert.deepEqual(await rebuildCatalogVersion(row),html);
 await assert.rejects(rebuildCatalogVersion({...row,products:['Té negro','Café']}),/no se pudo comprobar/i);
 assert.throws(()=>readCatalogVersions([{...raw,products:['x'.repeat(121)]}]));
 assert.throws(()=>readCatalogVersions([{...raw,version:2}]));
 assert.throws(()=>readCatalogVersions([{...raw,receipt:undefined}]));
});
