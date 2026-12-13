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
No hay rutas o permisos de directorio persistentes: se elige un destino para
cada respaldo. El proyecto abierto continúa en el almacenamiento local de la app.

**Recuperar una copia → Abrir respaldo en el escritorio** pide un JSON mediante
el selector nativo. La copia se valida en Rust y vuelve a validarse en la
interfaz antes de recuperarse como un proyecto nuevo. Si se cancela el diálogo,
no se guarda ni importa nada.

La interfaz solo tiene los dos comandos nativos de respaldo. La ventana
no acepta una URL de navegación remota como destino de trabajo. No se ha
implementado todavía un gestor de carpetas persistente, ni una migración
automática de IndexedDB del navegador al almacenamiento del escritorio.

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
ejecutable, el commit de origen y una guía para una prueba manual de respaldo
y recuperación. No se debe ejecutar si el hash no coincide.
