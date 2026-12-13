# Interfaz primero · v1.7

Base de revisión del capítulo 44. El prototipo no se presenta como sistema instalado, producto aprobado ni release de producción.

## Decisiones

- React y TypeScript estricto. Rutas estables de navegación a través del fragmento URL, aptas para un host local sin servidor de rutas.
- Engineering Studio: grafito en el menú, área de lectura clara por defecto, temas oscuro y de sistema y anulación de contraste. Las opciones del Design Lab son independientes del tema del host.
- Los casos de negocio usan datos de demostración. `UiGateway` define el límite de los comandos simulados de proyecto; no hay permisos del host, procesos, red de IA, base de datos, credenciales ni escrituras de usuario.
- Los estados intermedios de pausa y reanudación están diferenciados; una comprobación de estado discrepante detiene la reanudación. Un hallazgo resuelto no equivale a evidencia de release. Cuota no observada se muestra como desconocida.
- El proyecto no contiene el Word privado adjunto ni lo copia al repositorio.

## Matriz para revisión

| Bloque | Evidencia | Antes de conectar el núcleo |
|---|---|---|
| UI-01 a UI-11, FL-01 a FL-09 | Suite de navegador con escenarios de demostración y chequeo de overflow en cinco anchos | Revisión de comprensión con una persona nueva, capturas de todos los estados límite y ampliación del catálogo de componentes |
| Estado y límites | Pruebas unitarias: rutas, alta, archivo, pausa, drift, reset y bloqueo de release | Definir persistencia y contratos de evidencia reales, mantener controles del núcleo |
| Accesibilidad | Teclado, foco de diálogo, escala y auditoría automatizada con axe | Revisión manual con lector de pantalla en el host Windows; axe no certifica cumplimiento |
| Escritorio | Frontend comprobado con Chromium | Configurar y probar Tauri 2 con el toolchain Windows; este corte no instala el host |
| Handoff | `ui-handoff.json` mapea las rutas y flujos | Extender contratos para recursos, cuotas y portabilidad; revisión visual y aprobación antes de conectar lógica real |

## Idioma y contenido

La interfaz usa español. Los ejemplos no contienen datos de clientes. La primera UI agrupa los once dominios sin añadir rutas auxiliares. El diseño final se ajustará tras incorporar cada contrato real aprobado, conservando las pruebas de navegación y regresión.

## Reproducir

```sh
npm ci
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Si ya existe un Chromium compatible, usa la variable de entorno `CHROMIUM_PATH` con su ruta absoluta. Las capturas se crean bajo `test-results`.

## Resultado de este corte

- Compilación Vite y TypeScript estricto: PASS.
- Pruebas unitarias: 6 PASS.
- Chromium con distribución local: 15 casos PASS, incluyendo nueve flujos, 11 rutas verificadas en cada uno de cinco anchos, inspección axe de las 11 vistas iniciales y Ajustes oscuro, teclado y escala 200 %.
- Se generaron cuatro capturas para revisión. No se probaron un instalador Windows, el host Tauri, todos los estados visuales, un lector de pantalla ni una sesión de usabilidad con otra persona. El gate de aprobación visual y conexión del núcleo sigue abierto.

### Revisión visual de Calidad

Tras la primera revisión, UI-07 separa el estado de la entrega, la lista de comprobaciones y un único siguiente paso. La evidencia técnica se abre bajo demanda. Se mantiene el bloqueo de publicación cuando falta evidencia, incluso al resolver el hallazgo ficticio.

Resultado de la revisión de Calidad: 6 pruebas unitarias y 16 de navegador aprobadas, incluida la prueba de foco al cerrar la evidencia tras resolver el hallazgo simulado.
