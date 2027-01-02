# Test DFG

Web para practicar los tests y supuestos prácticos de las carpetas de PDFs, con:

- Menú con la misma estructura de carpetas que `content/`, dividido en **DFG** (Diputación Foral de Gipuzkoa: Batería, Exámenes, Generados, Supuestos prácticos y Test) y **GV** (Gobierno Vasco: Baterías 2022, Exámenes, Generados y Tests).
- Preguntas y respuestas en el mismo orden que los PDFs (incluidos los enunciados de los supuestos y el calendario del supuesto de cómputo de plazos).
- Botón **Corregir** en cada pregunta y botón **Corregir todas** en cada test.
- Acceso solo con Google para las dos cuentas autorizadas (Alberto y Jon).
- Sección **Preguntas falladas**: cada pregunta fallada se añade sola, y se quita con «Ya la domino» (o con «Quitar de falladas las acertadas» tras corregir).
- En cada pregunta, la última vez que se respondió y cuántas veces se ha acertado y fallado.
- Botón **Añadir anotación** en cada pregunta, para guardar un texto libre. Si la pregunta ya tiene una, el botón es amarillo y dice **Ver anotación**.
- Botones **Preguntar a Claude** y **Preguntar a Gemini** en cada pregunta, con el icono de cada uno: la copian y abren Claude (en un proyecto) o Gemini para pegarla y preguntar una duda.
- Botón **Copiar contexto** en cada pregunta: copia ese mismo texto sin abrir nada.
- Sección **Curva del olvido**: propone repasar cada test completado a los 2, 7, 15 y 30 días (ver [Curva del olvido](#curva-del-olvido)).
- En el ordenador, el botón ☰ de la barra superior oculta y vuelve a mostrar el menú lateral, para dejar más sitio a los tests. La elección se recuerda en cada dispositivo.
- En el menú, junto a cada test, un check verde si se han respondido alguna vez todas sus preguntas (en una o varias veces, en cualquier dispositivo) y un reloj naranja si solo algunas, o si hay respuestas en curso sin corregir en este dispositivo.
- Página **Estadísticas**: preguntas practicadas y dominadas, porcentaje de acierto y gráficos de progresión, por carpeta, tema y test (ver [Estadísticas](#estadísticas)).
- Al corregir, una explicación breve de por qué la respuesta correcta lo es y, si se falla, también de por qué no lo son las demás, basada solo en el temario (ver [Explicaciones por opción](#explicaciones-por-opción)).
- Tema claro u oscuro según el del sistema, con un interruptor (sol y luna) en la barra superior para forzar uno u otro (ver [Tema claro y oscuro](#tema-claro-y-oscuro)).
- HTML + JavaScript ES5 sin dependencias. Se publica en GitHub Pages.

## Cómo se protegen las preguntas

GitHub Pages es público: cualquier fichero del repositorio se puede descargar. Por eso **las preguntas no están en el repositorio**. Están en una hoja de cálculo de Google, compartida solo con las dos cuentas autorizadas, y la web la lee después de iniciar sesión. Hay tres barreras:

1. La aplicación OAuth de Google está en modo **Prueba** con solo esas dos cuentas como usuarios de prueba: Google no deja iniciar sesión a nadie más.
2. La hoja de cálculo solo está compartida con esas dos cuentas: Google rechaza cualquier otra petición.
3. La web comprueba el correo y muestra «Acceso denegado» a cualquier otra cuenta. En `js/config.js` las cuentas están guardadas como hash SHA-256, para que las direcciones no aparezcan en el código público. Para añadir una cuenta: `printf '%s' 'correo@gmail.com' | shasum -a 256` y añade el resultado a `ALLOWED_EMAIL_HASHES`.

`content/` (los PDFs de los tests), `build/` (las preguntas extraídas), `docs/` (el temario), `extra/` (las explicaciones, que citan el temario, y las fuentes de los tests generados), `originales/` (los PDFs originales de los exámenes, de las baterías de 2022 y de los tests de `GV/Tests`) y `resumen/` (el PDF resumen del que salen los tests generados) están en `.gitignore` y **no se suben nunca**: es material con derechos de autor.

## Estructura

```
index.html          página única
css/app.css         estilos
js/config.js        configuración (ID de cliente de Google, ID de la hoja, hashes de las cuentas permitidas)
js/theme.js         tema claro u oscuro (se carga antes de pintar la página)
js/app.js           aplicación
img/gemini.png      logotipo de Gemini (72 x 72)
tools/parse_pdfs.py extrae las preguntas de content/ a build/preguntas.json (y ejecuta add_extras.py)
tools/add_extras.py añade a build/preguntas.json las explicaciones por opción de extra/
tools/txt_a_pdf.py  convierte las transcripciones de los exámenes (content/**/*.txt) en PDFs con el formato estándar
tools/generados.py  convierte los tests de extra/generados/<DFG|GV>/ en content/<DFG|GV>/Generados/ (transcripción y PDF) y sus explicaciones
tools/rutas.py      calcula el id de cada test a partir de la ruta de su PDF (conserva los ids anteriores a la reorganización)
tests/              pruebas automáticas (Node + Playwright)
content/            PDFs de los tests y supuestos, y transcripciones de los exámenes, en DFG/ y GV/ (no se publica)
originales/         PDFs originales de los exámenes y de las baterías GV de 2022, que el parser no lee (no se publica)
build/              preguntas extraídas (no se publica)
docs/               temario en PDF (DFG/ y GV/), fuente única de las explicaciones (no se publica)
extra/explicaciones explicaciones por opción, un fichero por test (no se publica)
extra/generados     fuentes de los tests generados: preguntas, respuesta y explicaciones juntas (no se publica)
resumen/            PDF resumen con lo más importante resaltado, del que salen los tests generados (no se publica)
```

Flujo de datos: `content/` + `extra/` → `tools/parse_pdfs.py` → `build/preguntas.json` → **Administración** de la web → pestaña `preguntas` de la hoja de Google → la web.

## Puesta en marcha (una sola vez)

### 1. Extraer las preguntas de los PDFs

```sh
python3 -m venv .venv
.venv/bin/pip install -r tools/requirements.txt
.venv/bin/python tools/parse_pdfs.py
```

Genera `build/preguntas.json` y muestra un informe por PDF (`OK` o `AVISO` con lo que no ha podido interpretar).

Al terminar añade las explicaciones por opción de `extra/explicaciones/<id del test>.txt` (basadas solo en el temario de `docs/`; el formato está en `tools/add_extras.py`). Para aplicar solo los cambios de esas explicaciones sobre un `build/preguntas.json` ya generado: `python3 tools/add_extras.py`. Ni `docs/` ni `extra/` se publican.

### 2. Crear el acceso con Google (Google Cloud Console)

Con la cuenta de Alberto, en <https://console.cloud.google.com/>:

1. Crea un proyecto nuevo (por ejemplo «Test DFG»).
2. **APIs y servicios → Biblioteca**: busca **Google Sheets API** y pulsa **Habilitar**.
3. **Google Auth Platform** (pantalla de consentimiento de OAuth):
   - Tipo de usuario: **Externo**. Pon el nombre de la app y tu correo de asistencia.
   - **Público → Estado de publicación: Prueba** (no la publiques).
   - **Usuarios de prueba**: añade las dos cuentas de Gmail autorizadas.
4. **Clientes → Crear cliente → Aplicación web**:
   - **Orígenes de JavaScript autorizados**: `https://acalvo.github.io`
   - **URI de redirección autorizados**: `https://acalvo.github.io/test-dfg/` (con la barra final)
   - Para probar en local añade también `http://localhost:8000` (origen) y `http://localhost:8000/` (redirección).
5. Copia el **ID de cliente** en `GOOGLE_CLIENT_ID` dentro de `js/config.js`.

### 3. Publicar en GitHub Pages

```sh
git init
git add .
git commit -m "Test DFG"
git branch -M main
git remote add origin https://github.com/acalvo/test-dfg.git
git push -u origin main
```

Antes de hacer el commit, comprueba con `git status` que no aparecen `content/` ni `build/`.

En GitHub: **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `(root)`**. La web quedará en `https://acalvo.github.io/test-dfg/`.

### 4. Crear la hoja con las preguntas

1. Abre la web y entra con la cuenta de Alberto. Google avisará de que «la aplicación no está verificada» (es normal en modo Prueba): pulsa **Continuar** y acepta el permiso de Hojas de cálculo.
2. Como aún no hay hoja configurada, se abre **Administración**. Selecciona `build/preguntas.json` y pulsa **Crear hoja nueva con estas preguntas**.
3. Copia el ID que aparece en `SPREADSHEET_ID` dentro de `js/config.js`, haz commit y push.
4. Abre la hoja en Google Drive (enlace en Administración) y **compártela con la cuenta de Jon como Editor**. Editor es necesario para que se guarden sus preguntas falladas.

## Uso diario

- La sesión de Google dura una hora y se renueva sola. Para renovarla, la página pasa un instante por Google y se recarga (el inicio de sesión por redirección no permite hacerlo de otra forma). Las respuestas en curso se guardan en el dispositivo, así que no se pierden, y al volver la página recupera la posición en la que estabas. Lo mismo pasa si recargas o si el navegador recarga la pestaña.
- Las preguntas se descargan de la hoja al abrir la web en una pestaña. Para que las recargas sean rápidas, se guarda una copia en el dispositivo (IndexedDB) que solo se usa al recargar esa misma pestaña, y que se borra al pulsar **Salir**. Si el navegador no permite guardarla, se descargan en cada recarga.
- Al abrir un test a medias (con alguna respuesta marcada o corregida en este dispositivo), la página baja sola a la primera pregunta sin contestar. Si no lo has empezado, si lo has terminado o tras «Reiniciar», se abre arriba.
- Al pulsar **Corregir** o **Corregir todas**, las preguntas falladas se guardan en la pestaña `falladas` de la hoja (una fila por persona y pregunta, con el número de veces que se ha fallado). Las preguntas sin contestar no cuentan como falladas. Si aciertas una pregunta por casualidad, el botón **Añadir a falladas para repasar** la mete igualmente en la lista (sin sumar un fallo).
- Quitar una pregunta de falladas no borra la fila: la marca como `dominada`. Si se vuelve a fallar, vuelve a la lista.
- En **Preguntas falladas**, el botón de arriba quita de la lista todas las visibles: las de la carpeta elegida en el filtro o, sin filtro, la lista entera («Vaciar la lista de falladas»). Pide confirmación y también las marca como `dominada`.
- Cada pregunta corregida (acertada o fallada) se añade como una fila a la pestaña `respuestas`: `email`, `id`, `fecha` (`AAAA-MM-DD HH:MM`) y `resultado` (`acierto` o `fallo`). Las filas nunca se modifican. Las preguntas sin contestar y las anuladas no se registran. Si la hoja se creó antes de que existiera esta pestaña, la web la crea sola la primera vez que guarda una respuesta.
- **Anotaciones**: cada persona tiene las suyas, y se ven en todos sus dispositivos, tanto en los tests como en Preguntas falladas. Se guardan en la pestaña `anotaciones`: `email`, `id`, `fecha` y `texto`. Cada vez que se guarda una se añade una fila, y vale la más reciente de cada pregunta; para borrarla se guarda con el texto vacío. Si la hoja no tiene esta pestaña, la web la crea al guardar la primera. Si la página se recarga mientras se escribe, el texto sin guardar se recupera.
- **Preguntar a Claude**: copia el supuesto, la pregunta y las opciones y abre el proyecto de `CLAUDE_PROJECT_ID` (`js/config.js`) en Claude Desktop; en el móvil, su dirección web. Si la pregunta ya está corregida, copia también tu respuesta, la oficial y las explicaciones. El texto hay que pegarlo, porque los enlaces a un proyecto de Claude no lo pueden llevar. El proyecto es el mismo para las dos cuentas: solo lo abre quien tiene acceso a él en Claude. Sin `CLAUDE_PROJECT_ID`, el botón no aparece.
- **Preguntar a Gemini**: copia lo mismo y abre `https://gemini.google.com/chat`, que Google declara como enlace de sus apps: si la de Gemini está instalada, el sistema puede abrirla; si no, se abre la web.

## Estadísticas

- **En cada pregunta** se muestra «Última vez: fecha (hace N días) · ✓ aciertos · ✗ fallos», o «Nunca respondida». Los datos salen de la pestaña `respuestas`. Los fallos anteriores a esa pestaña (diciembre de 2026) solo constan en el contador `veces` de `falladas`, así que se muestra el mayor de los dos contadores.
- **Página Estadísticas** (menú lateral, o «Estadísticas de esta carpeta» / «de este test»). Se puede bajar desde todo el temario a cada carpeta, tema y test. Para lo seleccionado muestra:
  - **Practicadas**: preguntas respondidas al menos una vez. **Dominadas**: preguntas cuya última respuesta fue correcta. **Acierto**: aciertos entre respuestas. Los porcentajes se calculan sobre las preguntas no anuladas.
  - **Progresión**: el porcentaje de preguntas practicadas y dominadas al final de cada día, o de cada semana si hay más de 45 días de datos. Debajo, los aciertos y fallos de cada periodo, con la tabla de datos.
  - **Por tema** (en las carpetas): una fila por subcarpeta o test, con su minigráfico de progresión de dominadas. **Por pregunta** (en los tests): aciertos, fallos, última vez y última respuesta.
- Solo cuentan las respuestas registradas en `respuestas`, así que la página no incluye nada anterior a diciembre de 2026.

## Curva del olvido

- Un test cuenta como **completado** el día en que se responde por primera vez la última de sus preguntas no anuladas (en una o varias veces, en cualquier dispositivo). Es el mismo criterio que el check verde del menú.
- Desde ese día, la sección propone **repasarlo a los 2, 7, 15 y 30 días**. Un repaso cuenta cuando, desde el día en que tocaba, se han vuelto a responder todas sus preguntas, aunque sea en varias veces.
- **Para repasar hoy** agrupa los tests por repaso (de los 2, 7, 15 o 30 días). Si un repaso se salta, el test sigue en la lista hasta que se hace; cuando ya toca el siguiente, los anteriores se dan por saltados. **Próximos repasos** muestra cuándo toca el siguiente de cada test y **Ciclo terminado**, los que ya no tienen repasos pendientes.
- En cada tarjeta, cuatro marcas (2, 7, 15 y 30): verde si se hizo ese repaso, morada si toca hacerlo y tachada si se saltó.
- El número junto a «Curva del olvido» en el menú es el de tests para repasar hoy.
- Al abrir un test desde esta sección, si en ese dispositivo quedó corregido entero la vez anterior, empieza de cero. Si estaba a medias, se continúa.
- Las fechas salen de las pestañas `respuestas` y `falladas`, así que no hace falta guardar nada más.

## Añadir o corregir preguntas

- **Nuevos PDFs**: cópialos en `content/` respetando las carpetas, vuelve a ejecutar `tools/parse_pdfs.py` y en **Administración** usa **Reemplazar las preguntas de la hoja actual**. Las preguntas falladas y las anotaciones se conservan.
  - El identificador de cada pregunta depende de la ruta del PDF y del número de pregunta. Si renombras o mueves un PDF, sus preguntas falladas y anotaciones anteriores dejarán de aparecer.
  - Excepción: la reorganización de `content/` en `DFG/` y `GV/` (diciembre de 2026) conserva los ids. `tools/rutas.py` calcula el hash con la ruta anterior (`DFG/Exámenes/` → `Exámenes/DFG OPES/`, `GV/Exámenes/` → `Exámenes/GV OPES/`, `GV/Generados/Simulacros de examen/` → `Generados/Simulacros de examen GV/` y `DFG/<resto>` → `<resto>`). Para mover otros PDFs sin perder su historial habría que añadir aquí su correspondencia.
- **Erratas**: se pueden corregir directamente en la pestaña `preguntas` de la hoja. Columnas:
  - `tipo`: `titulo`, `contexto` (enunciado de un supuesto) o `pregunta`.
  - `opciones`: una por línea, en formato `a) texto`.
  - `respuesta`: la letra correcta, o `X` si la pregunta está anulada.
  - `explicacion`: el fundamento que aparece en las soluciones.
  - `explicaciones`: por qué cada opción es correcta o incorrecta, una línea por opción (`a) texto`). Al corregir se muestra la de la correcta; si se falla, las de todas las opciones, en orden.
  - Un párrafo `[calendario] 2026-03; 2026-04 festivos 2,3,28` dentro de un contexto se muestra como calendario.

  Después pulsa **Recargar preguntas desde la hoja** en Administración (o cierra y abre la pestaña).

## Explicaciones por opción

> **La Batería no lleva explicaciones**, por decisión expresa: no hay que generarlas. Está registrado en `SIN_EXPLICACIONES` (`tools/add_extras.py`); si se añadiera un fichero de explicaciones para ella, el script avisa y lo ignora. Las explicaciones son para los tests y supuestos de `DFG/Test/` y `DFG/Supuestos prácticos/` y para los exámenes. Los exámenes de `DFG/Exámenes` mezclan normas, así que cada explicación cita la norma y el tema. Las preguntas sobre el EBEP se explican con la Ley 11/2022, de Empleo Público Vasco (Temas 27-29), y las de la Ley 38/2003 con la NF 3/2007 (Temas 25-26), con un «Ojo:» donde difieren.
>
> Los exámenes de `GV/Exámenes` se explican con el temario del Gobierno Vasco (`docs/GV/`), y su «Tema N» es el de ese temario. Como allí hay números repetidos, se añade el asunto: Tema 17 (transparencia) y Tema 17 (empleo público), Tema 18 (acceso al empleo) y Tema 18 (comunicación), Tema 22 (gastos) y Tema 22 (legalizaciones). Son exámenes antiguos (2008-2022): las normas derogadas que citan (Ley 30/1992, Ley 11/2007, LOPD de 1999, Ley 6/1989, Ley 4/2005, Decreto 86/1997) se explican con las que las sustituyen en el temario, con un «Ojo:» donde cambia algo.
>
> Los tests de `GV/Tests` también se explican solo con `docs/GV/`, con la misma forma de citar los temas. La carpeta `TEMA 18-19-20 Y 21` tiene un test por tema: comunicación escrita (Tema 18, comunicación), comunicación oral (Tema 19) y la ciudadanía como destinataria (Tema 21). Los de `TEMAS NUEVOS 17-18 FUNCIÓN PÚBLICA - EBEP` citan el Tema 29 (EBEP y Ley 11/2022) y el Tema 17 (empleo público) y el Tema 18 (acceso al empleo) de `docs/GV/TEMAS NUEVOS/`, marcados como «(nuevo)». Las preguntas cuyo contenido no está en el temario (por ejemplo, el art. 96 de la Ley 39/2015, tramitación simplificada, o la Ley 53/1984 de incompatibilidades) se explican con «Según la solución oficial…» y se listan en la cabecera `//` del fichero.

> Los tests de `GV/Baterías 2022` también se explican solo con `docs/GV/`, con la misma forma de citar los temas. Si el dato no aparece literalmente en el temario, la explicación lo dice («El temario no lo recoge…; es la solución oficial»).

> Algunas preguntas de `DFG/Test/`, `DFG/Supuestos prácticos/` y `DFG/Exámenes` cuyo contenido no está en el temario DFG se explican con el temario GV. En ellas se cita «temario GV, Tema N», para no confundirlo con los temas DFG, y la cabecera del fichero lo indica.

Cada test original tiene (o puede tener) un fichero `extra/explicaciones/<id del test>.txt`. El id del test son los 10 primeros caracteres del `id` de sus preguntas (`<id del test>-<número>`); la primera línea del fichero es un comentario con el nombre del test.

```
// 2026.10 - TEST LEY 39-2015 - EJECUCION Y GARANTIAS DEL PROCEDIMIENTO
// comentarios: qué preguntas no se explican y por qué
@1
a) Art. 101.2: la ley habla de «norma de rango legal», no solo de una Ley.
b) Art. 101.2: no puede imponerse una obligación pecuniaria que no esté establecida con arreglo a una norma de rango legal.
c) ...
```

- Se guardan en la columna `explicaciones` de la hoja. Tras cambiarlas: `python3 tools/add_extras.py` y **Administración → Reemplazar las preguntas de la hoja actual** con el nuevo `build/preguntas.json`. El script avisa si falta alguna opción o si una pregunta no existe.
- **Fuente**: solo el temario de `docs/`: el de la Diputación Foral de Gipuzkoa en `docs/DFG/` (`Temas Antonio/` y `Temas Mario/`) y el del Gobierno Vasco en `docs/GV/` (`TEMAS/`, `TEMAS NUEVOS/` y `TEMAS POR VUESTRA CUENTA/`). Si una pregunta no se puede resolver con el temario, no se explica y se indica en un comentario `//` al principio del fichero. No se usan conocimientos externos.
- **Estilo**: una o dos frases por opción, empezando por el artículo (`Art. X:`), o por `Tema N, <norma>, art. X:` cuando la norma no es la del test. En las preguntas «señala la incorrecta» se usa «es la incorrecta» / «así que no es la que se busca». En las de «todas son correctas» la parcial dice «es correcta, pero también las demás; la respuesta completa es la d)».
- **Discrepancias**: cuando la solución oficial contradice el temario, la explicación lo dice con «Ojo:» y no se cambia la respuesta oficial. Para encontrarlas: `grep -n "Ojo" extra/explicaciones/*.txt`.

### Cobertura (enero de 2027)

| Grupo | Con explicación |
|---|---|
| `DFG/Test/` y `DFG/Supuestos prácticos/` | 974 de 989 |
| `DFG/Exámenes` | 164 de 170 (1 anulada) |
| `GV/Baterías 2022` | 1163 de 1163 |
| `GV/Exámenes` | 280 de 407 (9 anuladas) |
| `GV/Tests` | 1859 de 1862 (3 anuladas) |
| `DFG/Generados/` y `GV/Generados/` | 2337 de 2337 |

La Batería no lleva (ver arriba). Faltan, porque su contenido no está en ninguno de los dos temarios:

| Test | Preguntas | Falta en el temario |
|---|---|---|
| SUPUESTOS NF 4-2007 - ESTRUCTURA PRESUPUESTARIA | 1, 7-14, 18, 22, 23, 25 | normativa presupuestaria local (presupuesto de un ayuntamiento) |
| TEST NF 6-2005 - ORGANIZACIÓN INSTITUCIONAL DFG | 35 | incompatibilidades tras el cese |
| TEST LEY 9-2017 - EXPEDIENTE Y CONTRATOS MENORES | 9 | art. 63.4 de la Ley 9/2017 (importe con o sin IVA) |
| OPE 2019 - ADMINISTRATIVO - PROMOCION INTERNA | 33, 43 | ámbito de la NF 2/2015 de igualdad, efectos de la sede electrónica |
| OPE 2022 - ADMINISTRATIVO | 26, 48, 56 (la 35 está anulada) | LBRL (delegación en diputaciones, entidades territoriales), publicación de la OEP |

En los exámenes de `GV/Exámenes` faltan sobre todo preguntas de informática y ofimática, contratos, normas antiguas sin equivalente en el temario y archivo según la organización de entonces; la lista de cada examen está en la cabecera de su fichero de explicaciones.

Si se añade al temario un tema que cubra alguno de estos huecos, se pueden completar los ficheros correspondientes. Para ver qué preguntas no tienen explicación:

```sh
python3 -c "import json;[print(r['id'],r['test'],r['n']) for r in json.load(open('build/preguntas.json'))['rows'] if r['type']=='pregunta' and not r['explanations'] and r['answer']!='X' and not r['path'].startswith('DFG/Batería')]"
```

## Particularidades de los PDFs

- `DFG/Batería.pdf` es la batería oficial de preguntas de la DFG (subgrupo C1, «GALDERA-SORTA / CONJUNTO DE PREGUNTAS»). Tiene otro formato y `tools/parse_pdfs.py` la lee aparte (`parse_bateria`):
  - Es bilingüe a dos columnas; **solo se usa el castellano** (columna derecha, x ≥ 296). El euskera se ignora.
  - Se convierte en la carpeta **DFG › Batería** del menú, con un test por tema del índice (Tema 1 a Tema 8). Las preguntas conservan su número original (1 a 256) y las soluciones salen de la plantilla de respuestas del final.
  - El id de cada tema es el SHA-1 de `Batería.pdf#temaN` (su ruta antes de la reorganización, ver `tools/rutas.py`); si se renombra el PDF, sus preguntas falladas dejarán de aparecer.

- **`DFG/Generados/`** son tests redactados a partir de lo resaltado (negrita o subrayado de color) en el PDF de `resumen/`: de 1 a 3 por tema, de 20 a 30 preguntas cada uno, y solo sobre ese contenido. Cada test se escribe en un único fichero `extra/generados/DFG/<Tema>/<Test>.txt` con las preguntas, la respuesta marcada con `*` y la explicación de cada opción (el formato está en `tools/generados.py`). `.venv/bin/python tools/generados.py` (con rutas detrás, solo procesa esos ficheros) lo convierte en `content/DFG/Generados/<Tema>/<Test>.txt` + `.pdf` y en `extra/explicaciones/<id>.txt`, y valida que cada pregunta tenga una sola respuesta y una explicación por opción; después se ejecuta `tools/parse_pdfs.py` como siempre. Las correcciones se hacen en el fichero fuente, porque los generados se sobrescriben. Las explicaciones citan el artículo y, cuando se apoyan en una aclaración del resumen, «(nota del resumen)». Solo hay tests de los temas que incluye el resumen: 9-13, 15-26, 31 y 32. Además, `DFG/Generados/Simulacros de examen DFG/` tiene 4 simulacros con el formato del examen real (80 preguntas y 5 de reserva, 81 a 85). Sus preguntas son análogas a lo preguntado en las OPE 2019 y 2022 y cubren los temas 9 a 40. El número de preguntas de cada tema sigue su peso en esos exámenes, y cada explicación indica «Tema N» y el artículo. Del mismo modo, `GV/Generados/Simulacros de examen/` (fuente en `extra/generados/GV/Simulacros de examen/`) tiene 8 simulacros del examen del Gobierno Vasco (60 preguntas y 5 de reserva, 61 a 65, como la OPE 2022), redactados a partir del temario de `docs/GV`. Hay dos tandas de cuatro modelos (1-4 y 5-8) sin preguntas repetidas entre ellas. En cada tanda, el peso de cada tema sale de los exámenes de `GV/Exámenes` de 2008, 2010, 2017 y 2022, con un mínimo de 4 preguntas por tema entre los cuatro modelos. En cada simulacro, cada letra es la correcta 16 o 17 veces, y la correcta es la opción más larga o la más corta en torno al 25 % de las preguntas, para que la longitud no dé pistas. Además, `GV/Generados/` tiene tests por tema, redactados solo a partir del texto de `docs/GV/TEMAS` (el tema 32, de `docs/GV/TEMAS POR VUESTRA CUENTA`): 4 del tema 22 (presupuesto de gastos), 4 del tema 23 (presupuesto de ingresos), 6 del tema 29 (personal), 3 del tema 30 (Ley 27/1983), 3 del tema 31 (normalización lingüística) y 3 del tema 32 (archivos de oficina), de 20 preguntas cada uno. Los de los temas 29 a 32 son de teoría y se reparten el temario por bloques de artículos o apartados. En los temas 22 y 23, los tests 1 a 3 son de teoría, sin preguntas repetidas entre ellos, y el 4 es solo de supuestos prácticos: 5 casos con 4 preguntas cada uno, cuyo enunciado se escribe en el fichero fuente con líneas `>`. Sus fuentes están en `extra/generados/GV/<Tema>/`, y las explicaciones citan el tema y el apartado. En cada uno de estos tests, cada letra es la correcta 5 veces, y elegir siempre la opción más larga acierta el 19 % de las veces en los tests 1 y 2 de los temas 22 y 23, el 23 % en sus tests 3 y 4 y el 21 % en los temas 29 a 32; elegir la más corta, el 24 %, el 17 % y el 17 %.
- **`GV/Tests/`** son los tests de preparación del temario del Gobierno Vasco: 77 tests y 1862 preguntas, en carpetas por tema. Los PDFs originales no tienen un formato uniforme (soluciones en tablas, en líneas sueltas o con fundamentación, supuestos pegados a las opciones, letras extraídas mal por las ligaduras «ti» y «fi»), así que, como los exámenes, cada uno está **transcrito** en un `.txt` junto a su PDF estándar, generado con `tools/txt_a_pdf.py`. Los originales están en `originales/GV/Tests/`. Los scripts de la conversión y las correcciones de cada test (`overrides.py`) están en `extra/trabajo-gv-tests/`. Las correcciones van en la línea de solución del `.txt`, con una nota que explica el cambio y se muestra con la explicación:
  - **Fe de erratas**: `originales/GV/Tests/FE DE ERRATAS DE LOS TEST/` corrige 6 preguntas de la Ley 39/2015 (TEST 2 P17, TEST 6 P11 con la opción c) completa, TEST 7 P9, PRÁCTICO 7 P8 y P10, PRÁCTICO 8 P7). Están aplicadas con la nota «Corregida según la fe de erratas». El PDF de la fe de erratas no es un test y no se incluye.
  - **Corregidas según el temario**, porque la clave del original lo contradice: SUPUESTO PRÁCTICO 4 LEY 19-2013 P12 y P22, TEST 11 LEY 39-2015 P11 y TEST PRÁCTICO 11 RESPONSABILIDAD PATRIMONIAL P39.
  - **Sin solución en el original** y resueltas con el temario: TEST 7 ESTATUTO DE AUTONOMÍA P6 y P8, TEST PRÁCTICO 10 39-2015 II P38 y TEST PRÁCTICO 11 P2.
  - **Anuladas** (respuesta `X`): TEST 5 CONSTITUCIÓN P9 (opciones repetidas), TEST 7 ESTATUTO P9 (el original dice que no entra en el temario) y TEST REPASO 1 LEY 39-2015 P38 (ninguna opción es correcta: la ley dice «mayor de catorce años»).
  - **Erratas de los originales**: en TEST PRÁCTICO 7 EBEP, la opción a) de la P1 repetía la de la P19 y se ha cambiado por «Servicios especiales», que es la A del solucionario. En TEST PRÁCTICO 6 EBEP P11, el solucionario dice B y la fundamentación D; se deja la B. TEST PRÁCTICO 6 LEY 39-2015 tiene dos opciones «d)» en la P8 (se toma la primera, que es la c). El enunciado cortado de la P110 de TEST REPASO 1 se completa con el de la P17 del TEST 15.
  - **Estructura**: los supuestos que venían pegados a una opción o al título se han separado como enunciados propios (PRÁCTICOS 4, 5 y 8 de la Ley 39/2015 y PRÁCTICOS 1, 4, 5 y 7 de EBEP). La pregunta de reserva de TEST 1 39-2015 es la 31. TEST PRACTICO 1 ABSTENCIÓN-RECUSACIÓN no tiene opciones en el original: se han puesto «Sí/No hay causa de abstención», y la solución literal del original se muestra como nota cuando añade algo.
  - En las preguntas que se contradicen entre tests (por ejemplo, el plazo máximo que puede fijar una norma foral en TEST 4 P18 y PRÁCTICO 7 P2) se deja la respuesta oficial de cada uno, y la explicación lo advierte con «Ojo:».
- **`GV/Baterías 2022/`** sale de las dos baterías de preguntas del Gobierno Vasco de 2022, Administrativo (706 preguntas) y Auxiliar Administrativo (701). Los PDFs originales están en `originales/GV/Baterías 2022/`. Son 50 tests y 1163 preguntas, ordenados por el tema del temario actual (`docs/GV/`), no por el de la batería. Cuando un tema da para ello hay un test por batería; si no, se juntan las dos o dos temas afines:
  - **Descartadas**: 244 preguntas que no entran en el temario actual (informática, Correos, educación, gestión de la calidad…), que se basan en normas derogadas o datos superados, o que tienen más de una respuesta defendible. La lista completa, con el motivo de cada una, está en `extra/trabajo-gv-baterias/DESCARTADAS.md`.
  - **Adaptadas**: 30 preguntas tienen el enunciado o alguna opción ajustados al temario actual (o una errata corregida). Lo avisa una nota en la solución.
  - **Clave corregida**: la plantilla de respuestas no es oficial, así que cada clave se ha contrastado con el temario. Solo se ha cambiado la 352 de Administrativo, con una nota.
  - **Fuente**: las decisiones y explicaciones están en `extra/trabajo-gv-baterias/exp/`, y `montar.py -w` (en esa carpeta) escribe los `.txt` de `content/` y los ficheros de `extra/explicaciones/`. Las correcciones se hacen en `exp/`, porque lo demás se sobrescribe. Después se ejecutan `tools/txt_a_pdf.py` y `tools/parse_pdfs.py`. El número original de cada pregunta está en un comentario `#` del `.txt`.
- **`DFG/Exámenes/`** y **`GV/Exámenes/`** son exámenes oficiales de oposiciones (Diputación Foral de Gipuzkoa y Gobierno Vasco). Los originales no tienen un formato estándar: unos están escaneados, otros son bilingües y las plantillas de respuestas van en ficheros aparte. Por eso no se leen directamente:
  - Cada examen está **transcrito** en un `.txt` en `content/DFG/Exámenes/` o `content/GV/Exámenes/`: solo la versión en castellano, con el OCR revisado a mano contra la imagen en los escaneados. Esa transcripción es la fuente de verdad: las erratas se corrigen ahí.
  - `.venv/bin/python tools/txt_a_pdf.py [ficheros .txt]` genera a su lado un PDF con la maquetación estándar y lo comprueba leyéndolo con `parse_pdfs.py`; `parse_pdfs.py` solo ve esos PDFs. Sin argumentos convierte todos los `.txt` de `content/`. El formato del `.txt` está al principio del script.
  - Los PDFs originales y sus plantillas están en `originales/Exámenes/`, fuera de `content/` para que el parser no los lea. En `originales/_trabajo/` quedan los borradores del OCR y los scripts auxiliares de la transcripción.
  - Las **preguntas de reserva** llevan su número normal y la nota «Pregunta de reserva.». Las **anuladas** tienen respuesta `X`. Las reservas cuya respuesta no publica la plantilla oficial (GV 2022) también figuran como anuladas, con una nota que lo explica.
  - **Renumerados**: los tests tienen que empezar en la pregunta 1, así que las partes que no empiezan en 1 se han renumerado, y el subtítulo indica los números originales. En GV 2010, la prueba 2 corresponde a las preguntas 151 a 202. En GV 2022, la parte B opción 1 corresponde a las preguntas 50 a 71 y la opción 2 a las 80 a 101.
  - GV 2026, Técnico/Técnica de Imagen (personal laboral): solo se han transcrito las preguntas 1 a 12, 31 y 41 (reserva) de la parte A, las de las materias comunes del temario. Quedan como 1 a 14, y la nota de las dos últimas indica su número en el examen.
  - DFG OPE 2019 (promoción interna): la plantilla publicada es la **provisional**, anterior a las alegaciones.
  - DFG OPE 2022: plantilla definitiva (29/02/2024). La 35 está anulada. De las reservas (81 a 85), la 81 pasa a valorarse. Las preguntas 86 a 95 son de la prueba de desempate.

- `SUPUESTOS LEY 40-2015 - ABSTENCION Y RECUSACION` no tiene opciones en el PDF: las soluciones son «Sí/No hay abstención». Se ha convertido en dos opciones («Sí hay abstención» / «No hay abstención»), y el texto completo de la solución se muestra como explicación.
- `SUPUESTOS NF 3-2007 - SUBVENCIONES DFG`, pregunta 8: la solución es «X». Se muestra como **anulada** y no cuenta en la nota.
- `TEST LEY 39-2015 - PROCEDIMIENTO ADMINISTRATIVO ARTS 3 A 28` incluye una pregunta de **Reserva** al final.

## Probar en local

```sh
python3 -m http.server 8000
```

- `http://localhost:8000/?demo`: **modo demo**, sin Google. Lee `build/preguntas.json` y guarda las falladas y las respuestas en el navegador. Solo funciona en `localhost`.
- `http://localhost:8000/`: flujo real con Google (requiere haber añadido `http://localhost:8000` en el cliente OAuth).

## Pruebas automáticas

Necesitan `build/preguntas.json`.

```sh
cd tests
npm install
npm run setup   # descarga WebKit y Chromium para Playwright (una vez)
npm test
```

- `es5-check.js`: el JavaScript es ES5 puro y no usa APIs posteriores.
- `e2e-demo.js`: la interfaz en modo demo, con WebKit y Chromium.
- `e2e-google.js`: el flujo con Google, simulando el OAuth y la API de Sheets.

## Tema claro y oscuro

- Mientras no se toque el interruptor, la web sigue el tema del sistema, también si cambia con la página abierta.
- El interruptor fuerza el otro tema y la elección se recuerda en ese dispositivo (`tdfg:theme` en `localStorage`). Al volver al tema que tiene el sistema en ese momento, la elección se borra y la web sigue otra vez al sistema.
- Los colores son variables CSS al principio de `css/app.css`: `:root` tiene los del tema claro y `.theme-dark` los del oscuro. Un color nuevo que cambie con el tema va en los dos bloques. Los gráficos usan las clases `s-*` (trazo) y `f-*` (relleno).

## Compatibilidad

Ya no se da soporte a iOS 9: los estilos usan variables CSS. El JavaScript sigue siendo ES5 (sin `let`/`const`, funciones flecha ni `fetch`), y el inicio de sesión usa la redirección OAuth estándar en lugar de las librerías de Google, que no funcionan en navegadores antiguos. La página de inicio de sesión la sirve Google, así que si Google deja de aceptar un navegador antiguo en su pantalla de login no se puede solucionar desde esta web.
