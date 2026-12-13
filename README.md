# FábricaTech IA
Universal Software Assembler. Construcción frontend-first según el capítulo 44 de la especificación v1.7.
El prototipo es una demostración local: no usa credenciales, APIs de IA ni comandos de sistema.

```sh
npm ci
npm run dev
npm run build
npm test
```

El frontend React/TypeScript vive en `apps/desktop`. No se considera integrado el host Tauri ni ningún backend.

## Espacio local

En el menú, abre **Espacio local** para guardar un borrador o un proyecto
real de esta primera etapa. Los proyectos y sus revisiones quedan en
IndexedDB, dentro del perfil y origen del navegador. Usar otro host,
puerto, perfil o navegador no comparte los datos. Borrar el almacenamiento
del sitio elimina esos registros. No es una copia de seguridad ni el
workspace Tauri definitivo. No ingrese secretos o archivos privados.

## Escritorio Tauri 2

Consulta [la guía de escritorio](docs/desktop-tauri.md) para la ventana local,
los respaldos nativos y la validación en Windows. La opción de navegador
sigue disponible; no se distribuye un instalador en este corte.
