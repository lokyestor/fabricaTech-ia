# Base de escritorio · Tauri 2

El host nativo carga la misma interfaz local. No hay plugins de shell,
comandos arbitrarios, lectura por rutas proporcionadas por la WebView,
sincronización, ni conexión a proveedores. El modo demo sigue separado.

En **Espacio local → proyecto → Guardar copia en carpeta**, la ventana nativa
pide elegir un destino. Rust verifica que la definición siga el formato
compatible con el navegador, escribe un checkpoint nuevo en `.assembler`
y vuelve a leerlo para confirmar la integridad. Si el disco no permite
publicar el archivo sin reemplazar otro, se informa el error. El adaptador
nativo exige un sistema de archivos con enlaces duros (por ejemplo, NTFS).
El respaldo manual no activa un vínculo: se elige un destino para cada
copia. El guardado en una carpeta recordada se habilita por separado.

**Recuperar una copia → Abrir respaldo en el escritorio** pide un JSON mediante
el selector nativo. La copia se valida en Rust y vuelve a validarse en la
interfaz antes de recuperarse como un proyecto nuevo. Si se cancela el diálogo,
no se guarda ni importa nada.

La interfaz tiene comandos nativos de respaldo y de identificación de
carpetas. El selector nativo devuelve la carpeta al núcleo, no al frontend.
La ventana no acepta una URL de navegación remota como destino de trabajo.
No hay migración automática de IndexedDB del navegador al almacenamiento
del escritorio.

## Identificar la carpeta de un proyecto

Desde el detalle, **Identificar carpeta de proyecto** pide una carpeta
local y crea `.assembler/workspace-manifest.json` con el identificador
del proyecto. El archivo se escribe aparte, se enlaza sin reemplazar y
se vuelve a validar. Si ya pertenece al mismo proyecto, se reconoce sin
escribir. Si pertenece a otro o existe un registro no válido, se conserva
intacto. El sistema de archivos debe admitir enlaces duros (por ejemplo NTFS).
Este paso no guarda una ruta persistente ni copia documentos, no convierte
la carpeta en almacén automático y no sincroniza archivos.

## Pruebas
- 14 pruebas de TypeScript, 24 de Chromium y 5 del núcleo Rust en Linux.
- El caso de navegador del adaptador sustituye la conexión IPC por una de prueba;
  no abre WebView2. Rust leyó una copia de referencia generada por TypeScript.
- El host completo no se verifica en el entorno Linux sin sus bibliotecas
  de escritorio. La compilación en Windows se comprueba por GitHub Actions;
  compilar no equivale a instalar ni probar la ventana en el PC del usuario.

## Abrir en Windows con los requisitos de Tauri instalados
```ps1
npm ci
npm run desktop:dev
```
Para compilar el ejecutable sin instalador: `npm run desktop:build`.

## Probar el ejecutable descargable
En GitHub, abre la ejecución verde de **Verificación de escritorio Windows**
de la rama de trabajo y descarga **FabricaTech-Windows-x64** en **Artifacts**.
GitHub exige iniciar sesión y tener acceso de lectura al repositorio. El
archivo queda disponible por hasta 14 días y no es una publicación ni un
instalador. El ZIP incluye el ejecutable x64 sin firmar, el SHA-256 del
ejecutable, el commit de origen y una guía para probar el guardado en carpeta
después de reiniciar. No se debe ejecutar si el hash no coincide.

## Reabrir una carpeta en un perfil limpio

1. En el proyecto original, identifica la carpeta y guarda cada revisión que
   quieras conservar con **Guardar copia en carpeta** seleccionando la misma
   carpeta. También puedes usar el guardado optativo descrito más abajo.
2. En el perfil nuevo, abre **Mis proyectos locales → Abrir proyecto desde
   carpeta**. Selecciona la carpeta que contiene `.assembler`.
3. Revisa la última revisión comprobada y la lista de copias, y confirma
   **Abrir revisión verificada**.

Se reutilizan el identificador original, la revisión y su definición. La
lista de revisiones guardadas se conserva en ese perfil, pero las copias
anteriores permanecen en la carpeta. No sustituye un historial Git. Una
copia dañada o de otro proyecto se omite y se indica en pantalla; si una misma
revisión contiene definiciones distintas, se rechaza la apertura en vez de
elegir una arbitrariamente. Una identidad ya registrada con datos distintos
no se sobrescribe. Si necesitas revisar una copia individual por separado,
usa **Recuperar una copia** para abrirla como un proyecto nuevo. Las fichas de
requisitos no viajan con las copias de definición y se vuelven a confirmar
en un perfil nuevo. No hay sincronización y el vínculo optativo no se
transfiere a otro perfil.

Por apertura se examinan como máximo 1.024 entradas de la carpeta interna,
de las que hasta 256 pueden ser archivos de historial. El selector del
sistema se prueba en GitHub por compilación; la interfaz y el núcleo de
archivos se prueban por separado en Chromium y Rust.


## Guardar revisiones sin volver a elegir carpeta

En el detalle del proyecto, **Activar guardado en carpeta** pide confirmación
y abre el selector nativo. Registra la carpeta y verifica una copia de la
revisión actual. Después **Guardar cambios** guarda primero en la app y, si
hubo una revisión nueva, intenta crear su copia en esa carpeta. No se
escriben borradores ni ediciones sin confirmar. Repetir una revisión idéntica
no crea otra copia; una versión distinta o posterior en la carpeta impide
que se sobrescriba. Si la carpeta no se puede verificar, la edición sigue
guardada en la app y se ofrece reintentar con su revisión actual.

El vínculo se conserva tras cerrar la aplicación, solo en este equipo.
Puede desactivarse o cambiarse sin borrar ninguna copia. Si la carpeta se
mueve, se pierde acceso o cambia su manifiesto, no se vuelve a crear ni
se escribe a ciegas: se conserva la edición local y se pide seleccionar la
carpeta nuevamente. Esto no es sincronización ni un historial Git.

## Carpeta independiente para código

En el escritorio, **Carpeta del código → Preparar carpeta del código**
pide elegir una carpeta principal. Crea una subcarpeta por identidad con
`codigo/` y un marcador de FábricaTech. El vínculo se recuerda en el perfil
de escritorio sin exponer rutas a la interfaz. La operación no escribe
en la carpeta principal salvo para crear esa subcarpeta; no usa directorios
de red en Windows y no sustituye colisiones ni archivos existentes.
Si falta el marcador o la carpeta cambió, no se recrea automáticamente.
Si se interrumpe la preparación y queda una carpeta incompleta, no se
reutiliza a la fuerza; puede elegirse otra carpeta principal si no llegó
a guardarse el vínculo.

Este primer paso no crea un repositorio, no genera código, no comprueba
capacidad para compilaciones y no es un sandbox frente a otros procesos.
Las copias de definición siguen siendo independientes.

### Punto de control Git de referencia (escritorio)

La función del crate de workspace verifica el vínculo y el marcador antes
de crear `codigo/referencia.git`. Es un repositorio Git SHA-256 sin carpeta
de trabajo: almacena un único commit reproducible con un HTML de referencia,
no el producto del usuario. No ejecuta Git; las pruebas de desarrollo sí
comprueban `git fsck --strict` y recuperan `HEAD:index.html` con Git. No lee
configuración de Git del usuario, no tiene hooks ni remotos y no inserta
datos del proyecto. Una carpeta ocupada, un enlace o un repositorio
incompleto se conservan sin sobrescribir. Desde **Carpeta del código**,
la vista verifica el commit al abrirse; crear el punto o recuperar su
HTML requiere confirmación nativa. La recuperación verifica el objeto y
publica `codigo/referencia-recuperada.html` como copia nueva sin abrirla
ni reemplazar otra. No hay historial de commits sucesivos, código generado
según los requisitos ni restauración de un producto completo.


Antes de crear archivos Git, el guardado comprueba en esa misma carpeta
que puede publicar un archivo sin reemplazar otro. La prueba usa archivos
temporales sin datos del proyecto y los retira al terminar. Si falla,
no empieza el repositorio. En Windows, usar un disco local NTFS con
permiso de escritura; exFAT y FAT32 no permiten enlaces duros.

### Receta Web para versiones (núcleo Rust)

El núcleo genera una lista HTML local desde la selección vigente de una
definición Web. La selección debe coincidir con las líneas de la copia
verificada; solo incluye filas seleccionadas y el nombre del proyecto.
El texto se escapa, no se aceptan fragmentos HTML, el documento no pide
red y la receta canónica permite reconstruir los mismos bytes después.
No lleva la idea, el público, el nombre del archivo importado ni el texto
de políticas. La huella comprueba integridad, no sustituye consentimiento.
El núcleo guarda hasta 24 revisiones de esta lista en `codigo/versiones-web.git`,
separado del repositorio del ejemplo fijo. Cada revisión tiene una referencia
inmutable `refs/heads/r<16 dígitos>` y un commit enlazado al anterior. HEAD
apunta a la primera revisión; FábricaTech consulta las referencias verificadas
en orden para encontrar la más reciente. Un mismo guardado se puede reintentar
sin duplicarlo; una revisión anterior o divergente no se agrega. La recuperación
coteja hashes, cadena, proyecto y receta; crea `web-recuperada-r<N>.html` sin
sobrescribir el original ni una copia previa. El guardado prueba el disco antes
de iniciar el repositorio. Una interrupción puede dejar un guardado bloqueado
que no se repara automáticamente. En **Carpeta del código → Versiones de
la lista Web**, confirma una revisión Web nueva, previsualiza la selección
y acepta el guardado nativo. Tras reiniciar, abre el historial y recupera
la revisión elegida como copia con un nombre fijo. La ventana no recibe
rutas ni abre archivos recuperados automáticamente.
