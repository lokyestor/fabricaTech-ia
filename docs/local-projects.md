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

## Copia recuperable por carpeta o JSON
Desde el detalle de un proyecto guardado se puede crear una copia individual.
En navegadores con selector de carpetas, el usuario concede el acceso y se
crea un JSON nuevo en `.assembler`; cada copia tiene nombre propio y se vuelve
a leer antes de informarla como guardada. También se puede descargar el JSON
sin permiso de carpeta. El archivo contiene la definición visible del proyecto,
en texto plano, no un repositorio, archivos del equipo ni credenciales.

**Recuperar una copia** valida el esquema, el tamaño y SHA-256 antes de mostrar
una vista previa. SHA-256 aquí detecta alteraciones accidentales, no verifica
quién creó el archivo. Confirmar la recuperación crea un proyecto local nuevo;
no reemplaza ningún proyecto ni consume el borrador activo. La revisión original
aparece en la vista previa. El proyecto nuevo comienza su propia revisión 1.

El selector de carpetas del sistema operativo depende del navegador y se prueba
con un selector de prueba y archivos reales en OPFS. La descarga e importación
de JSON se verifican en Chromium. **No es todavía el selector nativo de Tauri**.

Verificación de respaldo: 14 pruebas unitarias y 23 casos de Chromium aprobados,
incluida una copia JSON descargada y recuperada, dos copias independientes en
carpeta OPFS, conservación del borrador y rechazo de copias inválidas.

## Comparar antes de recuperar
La vista previa usa el identificador del respaldo para buscar el proyecto en el
almacenamiento local actual. No compara por nombre. Si hay coincidencia, indica
ambos números de revisión y ofrece los valores guardados y de la copia para
cada campo distinto. El número de revisión nunca sustituye esa comparación.
Si no hay coincidencia o no fue posible leer el almacenamiento, la vista previa
lo indica. No existe una acción de reemplazo: recuperar sigue creando un
proyecto nuevo. La comparación tampoco acredita el origen del archivo.

## Entrada local de requisitos TXT, Markdown, Word y PDF
En **Crear proyecto local** o **Editar proyecto**, usa **Cargar requisitos de
archivo**. TXT y Markdown deben estar en UTF-8 y medir hasta 32 KB. Word
acepta DOCX de hasta 5 MB, sin macros ni contraseña. PDF admite hasta
5 MB y 20 páginas de texto seleccionable, sin contraseña. El máximo extraído
es de 8.000 caracteres de texto en todos los formatos. Se normalizan los saltos de línea y se
rechazan textos vacíos, caracteres de control y otras extensiones. Markdown
se muestra como texto literal; los enlaces y etiquetas no se interpretan.

La vista previa no modifica el formulario. Aplicarla copia el texto al campo de
requisitos; si había texto, el botón indica que lo reemplazará en el formulario.
No se escribe en IndexedDB hasta guardar.

Al guardar, se conserva solo el nombre de archivo y la huella SHA-256 del
texto importado y normalizado. La definición indica si el texto actual
coincide con el importado o si cambió. Se puede quitar esa referencia sin
borrar el texto. Importar otro archivo reemplaza la referencia; guardar un
borrador con requisitos vacíos la elimina. No se guarda la ruta ni una
segunda copia del texto original. La coincidencia no acredita autoría.

Los respaldos nuevos conservan la referencia y esta versión también abre
copias anteriores sin ella. Para abrir copias nuevas con referencia se
necesita esta versión o una posterior compatible. Todavía no hay historial
de fuentes anteriores.

DOCX importa texto del cuerpo y tablas en orden de lectura del XML, no
diseño ni estilos. No se promete extracción de imágenes, encabezados,
notas, anexos, numeración visual o texto dentro de dibujos. No se abren
relaciones ni referencias externas y no se ejecuta contenido. Las partes
leídas tienen topes de tamaño descomprimido y comprobación de integridad.
Revisa siempre la vista previa antes de usar el texto.

PDF se procesa en un worker local de la app, sin renderizar páginas,
ejecutar acciones del documento ni abrir enlaces. El orden sigue el
texto extraído, no necesariamente la diagramación original de columnas.
Los escaneos necesitan OCR por separado. Comprueba la vista previa.

## Ficha de requisitos confirmada

Cada línea no vacía de la definición guardada se presenta para revisión.
Antes de confirmar, desmarca títulos y notas. Los requisitos seleccionados
quedan asociados al identificador del proyecto y a su revisión; la ficha
JSON conserva el número de línea guardado. Si la huella de todo el texto
coincide con el archivo importado, también sitúa cada requisito en una línea
del texto extraído y normalizado. No atribuye páginas o coordenadas en Word
o PDF. Si la definición cambió (aunque el requisito seleccionado no cambie)
o no se pudo verificar la huella, solo se citan líneas de la definición.
No se usa IA ni se envía el texto; la descarga comprueba antes que la ficha
siga vigente en el perfil.

Cambiar una definición invalida la ficha; guardarla sin cambios no. La
confirmación de una revisión no puede pisarse desde otra pestaña. Restaurar
un respaldo crea otro proyecto y requiere su propia confirmación. La ficha
no valida la calidad de los requisitos ni inicia la ejecución.


## Estado y actividad del proyecto

La lista y el detalle muestran si la revisión guardada tiene requisitos
pendientes, confirmados o por reconfirmar. El detalle registra hasta 100
eventos recientes de este perfil: creación, recuperación como proyecto
nuevo, primera apertura desde carpeta, cambios guardados y confirmación.

El evento y el cambio se guardan en la misma transacción local. Guardar sin
cambios, repetir una confirmación idéntica, rechazar un conflicto o reabrir
la misma carpeta con el mismo historial no añade eventos. Solo se conservan
el tipo, la revisión y la fecha de cada evento, no el contenido del cambio.
El orden corresponde al guardado, aunque el reloj del equipo retroceda.

Los proyectos anteriores no reciben eventos inventados. Las copias de
definición no transportan esta actividad, y el historial de la carpeta
sigue separado. No es un registro de seguridad, un historial Git ni un
registro de ejecuciones.

## Recuperar una revisión local anterior

Al guardar un cambio real, se conserva la definición previa en la misma
transacción local. Se guardan hasta diez revisiones anteriores por proyecto
en este perfil, sin copiar archivos ni enviar información. No se crean
copias retroactivas de ediciones hechas antes de esta versión.

En **Revisiones anteriores**, compara los campos que cambiaron y elige
**Crear proyecto desde esta revisión** si necesitas recuperar esa definición.
Se crea un identificador nuevo: se conserva el proyecto actual, el borrador y
las copias físicas. La recuperación no hereda historial, carpeta vinculada
ni aprobación de requisitos. Si otra pestaña guardó cambios, actualiza y
vuelve a comparar. No es un repositorio Git ni reemplaza un respaldo fuera
de la app; eliminar los datos del perfil elimina también estas revisiones.

## Base de política local

El panel **Política local** muestra cuatro restricciones fijas de la versión
local: no enviar el contexto a proveedores, no desplegar, no instalar
herramientas y no ejecutar código ni comandos de proyecto. La ficha permite
clasificar manualmente un requisito confirmado como referencia para cada
control. Un control sin vínculo sigue restringido; ninguna selección concede
permisos. No se interpreta ni ejecuta el texto de la definición.

La revisión guarda la versión de la base, la fecha, los vínculos y el número
de revisión del proyecto. El registro JSON incluye los identificadores y
líneas de la ficha, no su texto. Guardar un cambio en el proyecto obliga a
revisar de nuevo y deja de ofrecer el registro anterior como vigente. Cambios
concurrentes se rechazan. Tampoco se hereda al recuperar una definición.

Este es un primer corte del capítulo 19.7: clasifica desde la definición
revisada. Aún no importa políticas corporativas independientes, no resuelve
conflictos entre obligaciones y no certifica cumplimiento.

## Salida web de referencia sin conexión

En un proyecto **Web**, confirma la ficha de requisitos y revisa la
política local de la misma revisión. Luego abre **Salida web de referencia →
Preparar lista web**. Revisa qué texto llevará el ZIP antes de descargarlo.
La receta fija entrega cuatro archivos: una lista web estática, instrucciones,
el registro de política y un manifiesto con las referencias y huellas SHA-256.
No ejecuta comandos, no necesita instalar dependencias ni envía datos.
El nombre y el texto de los requisitos se incluyen como texto visible; los
demás campos de la definición no se incluyen.

Extrae el ZIP y abre `index.html` en un navegador incluso sin conexión.
Las casillas sirven para una revisión manual; no persisten. Esta referencia
no implementa las funciones descritas y no certifica un stack ni una entrega.
El manifiesto permite detectar modificaciones de los archivos, no autenticar
a quien generó el ZIP. Volver a guardar el proyecto o su política invalida
una vista de descarga abierta desde una revisión anterior.


Desde **Mis proyectos locales → Verificar ZIP de referencia** puedes
comprobar ese paquete sin extraerlo. Se aceptan hasta 128 KB y solo los cuatro
archivos de esta receta y versión. Se comprueba que los tres archivos de
contenido coincidan con las huellas declaradas y que el registro de política
corresponda a la revisión. La app no abre el HTML, no escribe en disco y no
importa ningún proyecto. Un ZIP puede ser coherente y aun así no tener un
origen de confianza; esto no es una comprobación de autoría ni una firma.

### Importar una referencia corporativa

En la revisión de **Política local**, un archivo TXT, Markdown, DOCX o PDF
con texto puede guardarse como referencia corporativa separada. Se reutilizan
los límites de lectura local de requisitos, pero el archivo no cambia la
definición ni la ficha. El texto se previsualiza antes de guardar, se puede
quitar y no sale en la ficha, copias portables, registro de política ni ZIP.
Al revisar otra versión del proyecto se puede conservar o reemplazar.
Es una referencia manual, no un control automático de la política.

La ficha permite clasificar requisitos confirmados como función, calidad,
datos o restricción. Es opcional: lo que no se clasifica permanece sin
categoría y no se infiere nada. El JSON conserva los IDs y el texto literal,
añade un bloque versionado con plataforma y categorías, y una huella SHA-256
calculada sobre el objeto completo sin el campo `integrity` (UTF-8,
`JSON.stringify`). No autentica el archivo ni sustituye la validación de
trazabilidad a decisiones, cambios y pruebas del Word.
