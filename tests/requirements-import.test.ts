import test from 'node:test';
import assert from 'node:assert/strict';
import {readRequirementsFile,maxRequirementsFileBytes} from '../apps/desktop/src/local/requirements-import.ts';

test('lee Markdown UTF-8 como texto literal y conserva saltos de línea',async()=>{
 const text='# Catálogo\n\n- Mostrar niños y niñas.\n[enlace](https://example.test)';
 const source=await readRequirementsFile(new File(['\ufeff'+text.replaceAll('\n','\r\n')+'\r\n'],'requisitos.MD'));
 assert.deepEqual(source,{name:'requisitos.MD',text});
});
test('no recorta el exceso ni acepta tipos, codificación o controles no admitidos',async()=>{
 await assert.rejects(readRequirementsFile(new File(['Texto'],'requisitos.html')),/TXT o Markdown/);
 await assert.rejects(readRequirementsFile(new File([new Uint8Array([0xff])],'requisitos.md')),/UTF-8/);
 await assert.rejects(readRequirementsFile(new File(['a\u0000b'],'requisitos.txt')),/control/);
 await assert.rejects(readRequirementsFile(new File([' \r\n\t'],'requisitos.txt')),/no contiene/);
 await assert.rejects(readRequirementsFile(new File(['a'.repeat(8001)],'requisitos.txt')),/8\.000/);
 await assert.rejects(readRequirementsFile(new File([new Uint8Array(maxRequirementsFileBytes+1)],'requisitos.txt')),/32 KB/);
});
