# Avance verificable de FábricaTech

Referencia: especificación v1.7, capítulos 32, 33 y 44. La rama de
desarrollo es `doty/interfaz-primero`; `main` conserva solo el README
hasta una instrucción distinta. No se publica la especificación original.

**Meta intermedia:** cerrar el equivalente de 16 de las 32 fases
numeradas. El conteo de fases es una guía de seguimiento, no una
estimación de esfuerzo ni cobertura de las fases adicionales del
capítulo 32.2. Una fase parcial no se cuenta como terminada. Las
pantallas de demostración prueban el flujo visual, no sus motores.

| Fases | Estado actual | Evidencia o condición de cierre pendiente |
|---|---|---|
| Interfaz, capítulo 44 | Prototipo verificable | 11 vistas, escenarios simulados y regresión en Chromium; quedan adaptadores reales. |
| 0: base técnica | Parcial | App Tauri/Rust y React/TS, build Windows y contratos locales. La carpeta de código muestra la ruta final para confirmar antes de crearla, descarta colisiones y ubicaciones protegidas comunes, y prueba escritura y enlaces con un archivo temporal. Consulta el espacio disponible del volumen seleccionado y vuelve a comprobarlo antes de crear la carpeta. El mínimo de 1 MiB cubre solo la preparación inicial, no un stack ni una reserva. Al activar o cambiar la carpeta automática de revisiones se pide confirmar la ruta, se comprueban espacio y escritura, y se protege la historia existente. En escritorio, las copias manuales y la identificación de carpeta también verifican ruta, identidad, capacidad y escritura. No activan un vínculo automático. En escritorio se puede revisar el destino para una copia de las definiciones: verifica todas las revisiones, registra una huella del inventario y comprueba espacio y destino vacío, sin escribir ni cambiar el vínculo. El núcleo prepara y verifica una copia temporal de las definiciones con la huella aprobada. Si cambia el origen, no se usa la copia; al descartar, no borra archivos ajenos. El núcleo deja una copia verificable que abre como el mismo proyecto en otra carpeta: crea un destino nuevo y publica el manifest al final. No cambia el vínculo original ni duplica la identidad. Guardar copia de las definiciones vuelve a elegir el destino en escritorio y requiere confirmar la ruta canónica y el origen; comprueba de nuevo las rutas y la huella antes de copiar. Comprobar una copia guardada compara inventarios de las definiciones byte a byte por huella, incluso si ambas carpetas indican la misma revisión. En la misma pantalla, comprueba por separado todos los respaldos de catálogo en disco; distingue ausencia, coincidencia, diferencias o archivos no verificables. No incluye el historial del perfil ni el código, no cambia el vínculo y no efectúa un traslado. Con definiciones idénticas, una acción confirmada puede copiar todo el conjunto de respaldos del catálogo a una carpeta que todavía no tenga esos respaldos. Valida antes de publicar, no mezcla ni reemplaza archivos, y no cambia el vínculo. El núcleo de cambio de vínculo exige una copia idéntica con respaldos de catálogo iguales o ausentes, registra ambas rutas e inventarios para confirmar y vuelve a validarlos antes de reemplazar solo el registro del perfil. Pruebas verifican que el siguiente guardado usa la nueva carpeta, las anteriores siguen intactas y cualquier cambio de contenido obliga a confirmar otra vez. Cambiar carpeta de revisiones utiliza esta comprobación y requiere confirmar ambas rutas y muestra el espacio libre observado. Tras confirmar, vuelve a comprobarlo y prueba escritura y publicación con archivos temporales sin datos del proyecto. Si falla la prueba, su limpieza o el mínimo de 1 MiB, conserva el vínculo anterior. El mínimo no es reserva ni estimación por stack. Activar guardado por primera vez es un flujo distinto y no sustituye un vínculo existente. El núcleo de comparación y la interacción con IPC simulado tienen pruebas; falta probar el diálogo nativo de forma interactiva. Quedan fuera la estimación por stack y el traslado con nuevo vínculo. Faltan configuración, registro técnico global y gestión de reubicación y capacidad del workspace. |
| 1: ciclo local | Parcial | Crear, guardar, reabrir, editar y recuperar respaldos; reapertura de carpeta con identidad e historial de copias en perfil limpio y guardado optativo de revisiones con carpeta recordada al reiniciar. Se registran estados de revisión de requisitos y eventos locales de creación, recuperación, cambios y confirmación; hasta diez definiciones anteriores recuperables como proyecto nuevo, con comparación y guardado atómico. Carpeta de código separada, aprobada con selector nativo y recordada en el perfil. Primer checkpoint Git SHA-256 con HTML fijo, verificable y recuperable como copia desde escritorio tras confirmación; pruebas con Git real. Historial Git de la lista Web con dos revisiones verificadas y recuperación como copia desde escritorio. Prueba del núcleo desde una carpeta vinculada persistida, con verificación de ambas huellas y del rechazo de sobrescritura; la interacción de escritorio se prueba con IPC simulado. Faltan el historial del producto completo y estados del flujo de ejecución. |
| 2: requisitos | Parcial | TXT, Markdown, DOCX y PDF con texto, trazables; ficha selectiva confirmable, reabrible y exportable. Base local v1 con controles tipados y vínculos manuales a requisitos confirmados, con registro de revisión exportable. JSON con plataforma canónica, categorías explícitas opcionales y huella. Admite referencia corporativa separada y privada. La atribución a líneas extraídas requiere coincidencia de huellas y se retira si el texto cambia. Faltan normalización semántica completa, codificación de políticas corporativas como controles y posición en el documento original. |
| 3–7: base de integración y primera receta | Parcial en receta local | Primera receta fija de lista Web: ficha y política vigentes → ZIP reproducible → apertura y uso sin red, con verificación local de huellas sin extraer. Receta funcional acotada: requisito confirmado «Buscar productos por nombre» y datos ingresados a mano → HTML de catálogo con filtro offline. La descarga se bloquea si otra pestaña guarda cambios en la definición o la política; el listado digitado queda temporalmente disponible en la pantalla para reintentar. La ficha descargable de catálogo guarda revisión, requisito, receta y SHA-256 del HTML exacto sin productos ni política; el verificador acepta la ficha o su huella, y compara archivos localmente sin abrir el HTML. Descarga opcional del HTML y su ficha en un solo ZIP; comprobación local de consistencia sin extraerlo ni ejecutarlo. Para detectar sustituciones del par, conservar la ficha original aparte. El catálogo se puede versionar de forma explícita en el mismo perfil local: guarda datos de receta y huella, no HTML arbitrario, con escritura atómica frente a cambios de aprobación y recuperación como ZIP independiente. Respaldo privado separado para el historial del catálogo: valida el archivo y reconstruye todas las versiones. Antes de confirmar muestra el listado de versiones y exige el mismo proyecto, una revisión suficiente y un historial vacío; vuelve a comprobarlo al guardar para no mezclar ni sobrescribir si otra pestaña se adelanta. No es Git ni sincronización. No es una firma ni construye funciones desde texto libre. No cuenta como router, runner ni stack certificado. |
| 8–15: controles, cambios, datos, portabilidad y diseño | Pendiente | Las vistas simuladas y respaldos locales no equivalen a controles, cápsulas o adaptadores certificados. |
| 16–31 y fases adicionales | Pendiente | Sujetas a sus pruebas de aceptación, permisos y límites respectivos. |

El núcleo de disco admite una copia adicional del respaldo del catálogo en
`.assembler/respaldos-catalogo` de la carpeta del proyecto. Exige identidad
verificada y una definición guardada con revisión suficiente. Guarda un JSON
por cantidad de versiones (hasta diez), sin sobrescribir: repetir la misma
copia no crea otra, y una diferente con el mismo número se rechaza. El núcleo
valida el esquema cerrado y la huella del respaldo; la interfaz debe seguir
reconstruyendo el HTML y comprobando su propia huella al importar. En escritorio se ofrece como acción explícita en Versiones guardadas del catálogo,
con confirmación y sin guardado automático. Se puede revisar la copia con más versiones de la carpeta vinculada o seleccionar
un JSON manualmente; ninguna lectura restaura datos sin confirmación. Si la copia
con más versiones es ilegible o inválida, se informa en vez de elegir otra.

Orden inmediato: cerrar normalización y controles de requisitos;
terminar el ciclo de workspace y su recuperación; fortalecer la primera
ruta de referencia antes de ampliar el catálogo. No habilitar ejecución, infraestructura,
credenciales ni acciones externas solo porque se dibujaron en la interfaz.

Cada avance debe tener pruebas de su resultado y de regresión, documentación
del alcance y commit identificable. Una compilación x64 automatizada no
sustituye una prueba manual del ejecutable y sus diálogos en Windows.

La verificación de Windows incluye una prueba de arranque y reapertura:
comprueba la huella del ejecutable del ZIP y observa la ventana principal en
dos arranques con un perfil temporal de WebView2. No prueba el contenido de la
ventana ni los selectores nativos.

La verificación automatizada de Windows tiene una prueba aislada para el
cambio de vínculo: en una copia ficticia de NTFS quita temporalmente el permiso
para crear archivos y carpetas, verifica que el vínculo original se conserva,
restaura el permiso y comprueba que el cambio a la copia funciona. Esto prueba
el núcleo con permisos del sistema, no la interacción con un selector nativo.

Hay un diagnóstico independiente en el runner Windows que usa el ejecutable
empaquetado y un perfil vacío de WebView2. Intenta abrir y cerrar dos veces el
selector nativo desde «Abrir proyecto desde carpeta», sin elegir una carpeta.
Después inicia el selector en la carpeta estándar Documentos, elige por
accesibilidad el elemento exclusivo del proyecto ficticio, espera el botón
visible de aceptación dentro del mismo diálogo. Si no aparece en el árbol
de accesibilidad, solo se prueba el botón nativo que pertenece a esa ventana
y tiene nombre, tipo y estado verificados. El diagnóstico intenta abrir la
revisión cuatro y comprueba que sus archivos no cambiaron. Los hitos se registran por separado: si solo se
observa la cancelación, no se presenta la selección como aprobada. Aun en
verde, este diagnóstico no prueba confirmar el cambio de vínculo.
