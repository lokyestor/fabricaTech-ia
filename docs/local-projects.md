# Lógica local: primer corte del ciclo de vida
Este corte se hizo después del ajuste visual de Calidad. Conecta el formulario, lista,
detalle y edición con persistencia real en IndexedDB, sin contaminar los datos demo.

- `core.ts`: esquema v1 y comandos deterministas, límites de campos y control de revisiones.
- `indexed-db.ts`: interfaz `ProjectStorage`, transacción atómica para leer/revisar/escribir;
  solo declara éxito tras el commit de IndexedDB. Datos incompatibles no se reescriben.
- `view.tsx`: flujo real claramente identificado como Modo local. Una pestaña no puede
  reemplazar una edición más reciente sin mostrar la discrepancia. El usuario decide
  si carga lo guardado o conserva su edición visible.
- El entorno demo sigue siendo volátil y separado. No se conectan IA, Git de los
  proyectos generados, disco, infraestructura, proveedores, secretos ni comandos.
- Sigue pendiente probar el host nativo Tauri 2, selección de carpeta, almacenamiento
  `.assembler` y checkpoints Git. Sustituir el almacenamiento local detrás del puerto,
  sin presentar un borrador del navegador como workspace de escritorio.
- El usuario sigue teniendo derecho a revisar los requisitos antes de generar o
  ejecutar cualquier trabajo. El contenido de la idea se guarda como texto, no como instrucciones.

## Verificación de este corte
TypeScript y Vite compilaron; 11 pruebas unitarias y 20 de navegador pasaron.
El recorrido Chromium cubre validación, recuperación tras recarga, apertura en otra
pestaña, revisión en conflicto, almacenamiento no disponible, aislamiento del modo
demo y auditoría automática de la vista local. No se certificó el host Windows.
