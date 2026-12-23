# Plan: arreglos previos a la visita al cliente

- **Fecha:** 22/12/2026. **Plazo de presentación:** 31/12/2026.
- **Estado:** aplicado el 22/12/2026 y probado contra el mock. **Falta probar con el Excel real** (fase 5, punto 4).
- **Origen:** `ANALISIS_Y_PASOS_CLIENTE.md`, puntos 1, 2, 3 y 5.

## Objetivo

Que la app no pueda hacer un envío real sin querer, no pierda datos sin avisar y no permita duplicar una presentación.

## Reglas durante el desarrollo

- Probar **solo contra el mock local**. Nada contra la DFB.
- Sin dependencias nuevas. Las pruebas usan `node --test`, que ya viene con Node.
- La carpeta no es un repositorio git: **copiar el proyecto antes de empezar** para poder volver atrás.
- Ante la duda, la app **no envía**.

## Orden de trabajo

| Fase | Qué | Ficheros |
|---|---|---|
| 0 | Copia de seguridad y base de pruebas | `dev/`, `test/`, `package.json`, `server.js` |
| 1 | Bloqueo de envíos reales | `lib/xml.js`, `server.js` |
| 2 | Entidades y países que se pierden | `lib/excel.js`, `lib/validar.js`, `server.js`, `public/index.html` |
| 3 | Corte de conexión y doble envío | `lib/soap.js`, `server.js`, `public/index.html` |
| 4 | Validación más estricta | `lib/validar.js`, `lib/xml.js`, `public/index.html` |
| 5 | Prueba completa y documentación | `*.md` |

Si falta tiempo, las fases 1 a 3 son las imprescindibles.

---

## Fase 0. Base de pruebas

- `server.js`: admitir la variable `DIR_SALIDAS`, para que las pruebas no escriban en `salidas/`.
- `dev/mock-dfb.js`: dos opciones nuevas, desactivadas por defecto:
  - `MOCK_PERMITIR_NORMAL=1`: responde también a envíos Normal. Hoy los rechaza siempre.
  - `MOCK_CORTAR=1`: recibe la petición y corta la conexión sin responder.
- `dev/crear-certs-prueba.sh`: añadir `export MSYS_NO_PATHCONV=1`. **Hoy el script falla en Git Bash de Windows**, porque convierte `/C=ES/...` en una ruta.
- `package.json`: script `"test": "node --test"`, con las pruebas en `test/`.

## Fase 1. Bloqueo de envíos reales

**Problema.** `fijarTipo` (`lib/xml.js:166`) sustituye un texto exacto. Con `<npres:PresentationType >Normal` no encuentra nada y sale un envío real en modo prueba.

**Cambios**
1. Nueva función `comprobarTipo(xml, esperado)` en `lib/xml.js`. Lee el XML con el parser, por espacio de nombres, y exige que haya **un único** `PresentationType` con el valor esperado.
2. En `/api/enviar`, llamarla después de `fijarTipo` y justo antes de enviar. Si no cuadra, error 400 y no se envía.
3. Rechazar cualquier XML con `<!DOCTYPE`, para que no haya diferencias entre cómo lo leen la app y la DFB.
4. **Copia firmada en el envío real.** Hoy la copia se firma antes de cambiar el tipo, así que en un envío real queda firmado un XML que dice `Simulation`, distinto del presentado. Hay que firmar también el XML final y guardarlo como `…_REAL_firmado.xml`.

**Pruebas (modo prueba; al mock no debe llegar ningún `Normal`)**
- Espacio dentro de la etiqueta.
- Etiqueta correcta dentro de un comentario y `Normal` fuera.
- Otro prefijo de espacio de nombres.
- Dos `PresentationType`.
- XML normal: se envía como `Simulation`.
- Con `PERMITIR_NORMAL=1`: la copia firmada dice `Normal` y la firma verifica.

## Fase 2. Entidades y países que se pierden

**Problemas**
- `lib/xml.js:105` solo incluye las entidades cuyo país tiene jurisdicción. El resto desaparece y el XML sale "válido".
- `lib/excel.js:217`: si no reconoce un país, la entidad **hereda el país anterior** sin avisar. Visto al leer el código; falta reproducirlo.
- `lib/excel.js:195`: una fila `(EUROS)` con país no reconocido se descarta sin avisar.

**Cambios**
1. Nueva función `validarModelo(m)` en `lib/validar.js`. Da error si:
   - una entidad no tiene país, o su país no está en la tabla de jurisdicciones (indicando su nombre);
   - una jurisdicción no tiene país.
2. En `/api/generar`, si hay errores de modelo **no se devuelve XML**. Si se devolviera, se podría firmar igualmente, porque al firmar solo se ve el XML.
3. En la pantalla, vaciar el XML anterior cuando no se genere uno nuevo.
4. En el Excel, un país no reconocido deja la entidad **sin país** y genera un aviso con el texto encontrado. Igual con las filas `(EUROS)`.
5. Mostrar un recuento tras generar: "3 jurisdicciones, 27 entidades".

**Pruebas**
- Entidad con país `FR` sin jurisdicción: error y sin XML.
- País desconocido en el Excel: aviso y país vacío.
- Excel ficticio: 6 entidades en el modelo y 6 en el XML.

**Riesgo.** El Excel real puede llevar en la columna de país textos que no sean países. Hay que probar con él y revisar los avisos.

## Fase 3. Corte de conexión y doble envío

**Problema.** Si se corta la conexión en un envío real, no se sabe si la DFB lo ha registrado (manual, 4.5). La app permite reenviar, incluso con identificadores nuevos.

**Cambios**
1. `lib/soap.js`:
   - tratar la respuesta cortada a medias, que hoy no se gestiona;
   - marcar cada error como `noEnviado` (sin conexión: `ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`) o `incierto` (todo lo demás).
2. `server.js`: registro del envío real en `salidas/estado-real_<NIF>_<ejercicio>.json`. Se escribe **antes** de enviar y se actualiza con el resultado, para que aguante un cierre de la app.

| Estado | Cuándo | ¿Permite otro envío real? |
|---|---|---|
| `enviando` / `incierto` | Corte, espera agotada o respuesta no reconocida | No |
| `aceptado` / `parcial` | Receipt con algo aceptado | No |
| `rechazado` | Receipt rechazado o SoapFault de tipo `Client` (los demás SoapFault quedan como `incierto`) | Sí |
| `desbloqueado` | El usuario confirma en la pantalla que no consta en la DFB | Sí |
| `noEnviado` | No se llegó a conectar | Sí |

3. Un envío real bloqueado devuelve 409 y explica el motivo. Los envíos inciertos se desbloquean con un **botón**, que exige marcar "He consultado con la DFB y la presentación no consta registrada". Queda anotado en el fichero. Los aceptados y parciales no se pueden desbloquear.
4. En la pantalla, si queda incierto: "La DFB puede haber registrado la presentación. No regeneres ni reenvíes. Consulta con la DFB."

Las simulaciones no se ven afectadas. Esto también evita duplicar tras una aceptación parcial, aunque **no** añade el reenvío de solo lo rechazado.

**Pruebas (con `PERMITIR_NORMAL=1`, contra el mock)**
- `MOCK_CORTAR=1`: queda `incierto`, y el segundo envío da 409, también tras reiniciar la app.
- Aceptado y parcial: el segundo envío da 409.
- Rechazado y mock apagado: se permite reintentar.
- Simulación con conexión cortada: se puede repetir.

## Fase 4. Validación más estricta

| Comprobación | Tipo |
|---|---|
| Role fuera de la lista admitida (quitar el `CBC701` por defecto de `lib/xml.js:74`) | Error |
| Ciudad vacía o "-" en el declarante | Error |
| Ciudad vacía o "-" en alguna entidad | **Pregunta al usuario** (ver abajo) |
| Fecha imposible, o fin anterior al inicio | Error |
| Periodo que aún no ha terminado | Error |
| Periodo con el plazo de 12 meses ya vencido (detecta un ejercicio equivocado) | Aviso |
| Periodo distinto de 12 meses sin `Warning` | Error |
| Dígito de control del NIF del declarante y de las entidades españolas | Aviso |
| NIF del certificado distinto del declarante (puede ser un apoderado) | Aviso |

**Notas**
- El dígito de control va como **aviso**, no como error. Los NIF del ejemplo oficial y del Excel ficticio (`A12345678`, `B11111111`, `B22222222`) no lo cumplen, y un error rompería las pruebas.
- Un dígito correcto no garantiza que el NIF exista. Eso solo lo confirma la DFB.
- La pantalla no tiene campo para `Warning` (`aviso` en el modelo). Hay que añadirlo.

**Pregunta por entidades sin ciudad** (decidido el 22/12/2026: responde el cliente al usar la app)
1. Al pulsar *Generar XML*, si hay entidades sin ciudad, `/api/generar` no devuelve XML, sino la lista de esas entidades.
2. La pantalla muestra la lista y pregunta: "Estas entidades no tienen ciudad. ¿Qué quieres hacer?"
   - **Volver y completarlas** (opción destacada).
   - **Generar sin ciudad**.
3. Si elige generar, esas entidades llevan la dirección solo en formato libre (`AddressFree`), o van sin dirección si no hay ninguna. Se deja de inventar el "-". El XSD admite ambas cosas; **que la DFB las acepte se verá en la simulación**.
4. La respuesta vale solo para esa generación. Si cambian los datos, se vuelve a preguntar.
5. La respuesta se guarda en `salidas/`, con la fecha y las entidades afectadas.

La pregunta va dentro de la página, no en una ventana emergente del navegador.

**Pruebas:** las dos respuestas a la pregunta, un caso por fila, y el Excel ficticio debe seguir saliendo válido.

## Fase 5. Cierre

1. `npm test` completo.
2. `dev/prueba-completa.js` contra el mock, con respuestas `Accepted`, `Partially accepted`, `Rejected` y `Fault`.
3. Recorrido en el navegador: importar, generar, firmar y enviar, sin errores de JavaScript.
4. **Importar y generar con el Excel real**, sin enviar. Necesita que el usuario lo facilite.
5. Actualizar `CLAUDE.md`, `LEEME.md` y `ANALISIS_Y_PASOS_CLIENTE.md`.

## Criterios de aceptación

- [x] En modo prueba, ningún XML llega al mock como `Normal`.
- [x] Toda entidad del modelo está en el XML, o no se genera XML.
- [x] Tras un envío real incierto, aceptado o parcial, no se puede hacer otro, ni reiniciando.
- [x] La copia firmada de un envío real coincide con lo enviado.
- [x] El Excel ficticio sigue dando un XML válido y `Accepted` en el mock.

## Fuera de alcance

- Correcciones y anulaciones (OECD2 / OECD3) y reenvío de solo lo rechazado.
- Guardar los datos de la pantalla. Se evita reimportar pegando el XML ya simulado.
- Nombre del grupo cortado a 200 caracteres, `start:real` en Windows y cambio de `exceljs`.
- La prueba con el certificado real, que se hace en el cliente. **Estos arreglos no la sustituyen ni deben retrasarla.**

## Decisiones

1. **Desbloqueo tras un envío incierto: decidido.** Botón con confirmación en la pantalla (fase 3).
2. **Ciudad vacía en entidades: decidido.** La app lo pregunta y responde el cliente (fase 4).
