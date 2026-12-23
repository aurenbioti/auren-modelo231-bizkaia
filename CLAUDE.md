# Contexto para depurar esta app (léelo antes de tocar nada)

App local (Node.js + una página HTML) para **preparar, validar, firmar y enviar el Modelo 231 (informe país por país, CbC/DAC4) a la Hacienda Foral de Bizkaia (DFB)**. El ejercicio que se quiere presentar es 2025 (periodo 2025-01-01 a 2025-12-31). **El plazo legal vence el 31/12/2026.**

Instrucciones de uso para el usuario final: `LEEME.md`. Este documento es para quien desarrolla.

## Reglas importantes

- **No hacer nunca un envío real (`PresentationType = Normal`) sin el visto bueno expreso de la empresa.** Queda registrado ante Hacienda. La app lo bloquea salvo que se arranque con `PERMITIR_NORMAL=1`.
- Para probar contra la DFB, usar **siempre `Simulation`**: valida todo y no registra nada (manual DFB, apartado 3.3).
- Lo normal es probar contra el **mock local** (`dev/mock-dfb.js`), no contra la DFB.
- El Excel real del grupo **no está en este paquete**. `docs/CbC_ejemplo_FICTICIO.xlsx` reproduce el mismo formato con datos inventados (NIF A12345678, que es el del ejemplo oficial).

## Cómo funciona la presentación en Bizkaia (verificado)

- **No hay formulario manual.** Solo se presenta por servicio web. Lo dice el art. 4 de la Orden Foral 582/2017 (BOB 10/04/2017), y lo confirman la ficha oficial https://www.bizkaia.eus/es/tema-detalle/-/edukia/dt/10806 y el manual técnico `docs/manual_modelo_231_DFB_v1.3.pdf` (Lantik, 12/2020, el vigente según esa ficha).
- **Plazo:** 12 meses desde el fin del periodo (art. 21 bis del Reglamento del IS de Bizkaia).
- **Comunicación previa:** hay que presentarla antes de que acabe el periodo. En Bizkaia no tiene modelo propio: se presenta como escrito en la sede electrónica ("Aportar documentación" → Sociedades y Retenciones), según la FAQ 900006442 de bizkaia.eus. Su campo "Condición" tiene que coincidir con el `Role` de la cabecera del XML (CBC-DAC4-1 = Matriz). La app no gestiona la comunicación previa.
- **Endpoint:** `https://apps.bizkaia.eus/I30H001MEJB/Declaration/DeclarationImpl`. El WSDL (`?wsdl`) está copiado en `xsd/DFB_CbcNtnlDeclaration_v2.0.wsdl`: una sola operación `Declare`, SOAP 1.1 document/literal, `soapAction=""`, entrada `Presentation` y salida `Receipt`. El `soap:address` del WSDL dice `http://...:80`, pero el manual indica https y la app usa https.
- **Esquema:** XSD v2.0 de la DFB, en `xsd/`. Son idénticos al ZIP oficial de bizkaia.eus y coinciden con la v2.0 que sigue vigente en la AEAT. Ojo: el manual menciona `CbcBody`, `isocbctypes_v1.0.1` y `oecdtypes_v4.1`, pero los XSD reales usan `PresentationBody`, `isocbctypes_v1.1` y `oecdcbctypes_v5.0`. **Manda el XSD.**
- **Autenticación:** certificado electrónico reconocido por la DFB, de persona física o jurídica (empresa, apoderado o colaborador social). El manual no habla de firma XML ni de WS-Security, y en sus ejemplos el `<env:Header/>` va vacío. Por tanto el certificado se usa como **certificado de cliente TLS** y el XML viaja sin firmar.
- La DFB reenvía de forma síncrona a la AEAT, que valida. Las respuestas son:
  - **SoapFault** si hay un error de formato.
  - **Receipt** con `result` = Accepted / Partially accepted / Rejected, el detalle de cada DocRefId, y el CSV de 16 caracteres si se acepta algo.
- Reglas del manual que la app ya aplica (`lib/validar.js`):
  - Formato de DocRefId: `ES<año>-<NIF><RE|CR|AI><único>`, sin repetirse nunca.
  - PresentationCode: `231<año><resto>`, máximo 20 caracteres.
  - Correspondencia Role → ReportingRole (CBC-DAC4-1→CBC701, 2→CBC702, 8..11→CBC703, 12..15→CBC704). Los roles 3 a 7 ya no se admiten.
  - Es obligatorio un CbcReport de **ES** más al menos otra jurisdicción (error 4046).
  - Un CbcReport por jurisdicción.
  - Importes enteros en EUR.
  - Caracteres prohibidos `& < > ' " -- /* &#`.
  - Máximo 512 KB por mensaje.
  - En ConstEntities, `Role` CBC803 para la matriz cuando es también la declarante.

## Qué está probado y qué no

| Prueba | Estado |
|---|---|
| Excel real del grupo → XML válido contra los XSD (3 jurisdicciones ES/PT/PE, 27 entidades, ~27 KB) | ✅ |
| Firma XMLDSig (RSA-SHA256, enveloped, exc-c14n) y verificación, también al alterar el XML | ✅ |
| Envío con certificado de cliente TLS contra un mock HTTPS que exige certificado, e interpretación del Receipt | ✅ |
| Interfaz completa en Chrome headless (importar → generar → certificado → firmar → enviar), sin errores JS | ✅ |
| Llamada real a la DFB **sin certificado**, con datos ficticios en Simulation | ✅ Responde HTTP 500 con SoapFault `Codigo[1601].NIF de declarante no identificado`. El sobre se procesa. |
| Llamada real a la DFB **con el certificado de la empresa** (Simulation) | ❌ **Nunca hecha.** Es lo siguiente que hay que probar. |
| .pfx reales de la FNMT o de Izenpe | ❌ Solo se ha probado con un .pfx autofirmado (AES). La carga se hace con node-forge, que admite RC2/3DES. |

## Puntos abiertos / sospechas (por orden de prioridad)

1. **¿Cómo pide la DFB el certificado?** En el handshake TLS inicial el servidor **no envía "client certificate CA names"** (comprobado con `openssl s_client`). Puede pedirlo por renegociación TLS 1.2 en esa ruta, o aceptarlo de forma opcional. Si al enviar con el certificado real sigue saliendo el **1601**, sospechar por este orden:
   - el certificado no llega (renegociación; Node como cliente la admite por defecto);
   - el NIF del certificado no está apoderado para el declarante;
   - el NIF del declarante no consta.
   Para depurarlo, `openssl s_client -connect apps.bizkaia.eus:443 -cert ... -key ...` y una petición a mano con `curl --cert`.
2. **Entorno de preproducción:** el manual dice que el apartado 6.2 da la URL, pero no la da. Se configura con `DFB_ENDPOINT`. Si no se consigue, se prueba en producción con Simulation.
3. **AdditionalInfo con `SummaryRef` CBC611 (nombre del grupo).** Se añade siempre (ver `lib/xml.js`), porque el ejemplo de respuesta rechazada del manual muestra el error **4035** ("no existe un AdditionalInfo válido con SummaryRef CBC611"). Ese ejemplo es de 2018, anterior al XSD 2.0, que trae `NameMNEGroup`. Si la DFB se queja de que sobra o está duplicado, quitarlo.
4. **Lectura del Excel (`lib/excel.js`)**, pensada para la plantilla "CbC report":
   - Hoja "CbC fiscal". Etiquetas en la columna C y valores a la derecha.
   - La tabla resumen se localiza por cabeceras. Las filas que se toman como total de jurisdicción se eligen **por nombre**: `GRUPO … ESPAÑA` → ES, `… PORTUGAL` → PT y cualquier fila con `(EUROS)` → país detectado en el nombre. Las filas por sociedad y las de soles se ignoran.
   - El IS devengado viene en negativo (criterio contable) y se **invierte el signo**.
   - Las direcciones se separan en calle, CP y ciudad con una heurística; la ciudad es obligatoria en AddressFix.
   - Todo es editable en la pantalla antes de generar. En la interfaz no se pueden elegir filas del Excel a mano: hay que editar la tabla.
5. **El Excel real tiene dos fallos conocidos en la fila de Perú en euros:** el total de ingresos solo suma la columna de vinculadas, y la plantilla está vacía. La app avisa y pone total = terceros + vinculadas. La plantilla queda a 0 y hay que corregirla a mano (unas 42 personas). El Excel ficticio reproduce los dos fallos a propósito.
6. **No implementado:**
   - correcciones y anulaciones (OECD2 / OECD3, `MessageTypeIndic` CBC402, OECD0);
   - partir en varios mensajes si se superan los 512 KB;
   - `OtherInfo` en inglés;
   - más de un idioma.
7. `npm audit` avisa de vulnerabilidades en dependencias transitivas de `exceljs` (unzipper, archiver, uuid). Solo se usa para leer un .xlsx propio en memoria, sin extraer nada a disco. Se puede cambiar por otra librería.

## Estructura

```
server.js            Servidor http (127.0.0.1:8231). Rutas: GET /api/config, POST /api/excel, /api/generar,
                     /api/validar, /api/certificado, /api/certificado/olvidar, /api/firmar, /api/enviar
lib/excel.js         Excel -> modelo JSON
lib/xml.js           modelo -> XML Presentation v2.0 (también limpia caracteres prohibidos y cambia PresentationType)
lib/validar.js       XSD (xmllint-wasm, sin dependencias nativas) + reglas del manual
lib/certificado.js   .pfx -> PEM con node-forge, datos del titular, firma XMLDSig (xml-crypto)
lib/estado-real.js   Registro en disco de envíos reales (uno por NIF y ejercicio) y su bloqueo
lib/soap.js          Sobre SOAP, https con key/cert PEM (no con pfx: OpenSSL 3 rechaza los .pfx antiguos), lectura del Receipt
public/index.html    Pantalla (HTML + JS sin frameworks)
xsd/                 XSD oficiales DFB v2.0 + WSDL descargado
docs/                Manual técnico DFB y Excel de ejemplo ficticio
dev/                 Mock de la DFB, certificados de prueba, prueba de punta a punta y utilidades de test
test/                Pruebas automáticas (npm test). Usan el mock y carpetas temporales
salidas/             Todo lo generado y enviado (XML, copia firmada, petición, respuesta, resultado.json)
```

Decisiones de diseño:
- El navegador no puede llamar directamente a la DFB (CORS y certificado de cliente). Por eso hay un servidor local.
- El certificado solo está en memoria.
- Enviar exige que el XML no haya cambiado desde la firma (se compara el SHA-256).
- En modo prueba el servidor **fuerza** `Simulation` sea cual sea el contenido del XML.
- `comprobarTipo` (`lib/xml.js`) es la última barrera antes de enviar: lee el tipo con el parser. No quitarla, porque `fijarTipo` solo sustituye texto.
- Los errores de modelo (`validarModelo`) impiden devolver el XML, porque al firmar ya no se podrían detectar.
- Un envío real se anota en `salidas/estado-real_<NIF>_<año>.json` **antes** de enviar. Si no hay respuesta clara queda `incierto` y bloquea otros envíos reales hasta que el usuario lo desbloquea en la pantalla. Los aceptados y parciales no se desbloquean.
- El dígito de control del NIF es solo un aviso: el NIF del ejemplo oficial (A12345678) no lo cumple.
- El servidor rechaza peticiones POST que lleguen con un `Origin` que no sea localhost.

## Probar en local

Pruebas automáticas, sin preparar nada más: `npm install` y `npm test`. Para probar a mano:

```bash
npm install
sh dev/crear-certs-prueba.sh                      # crea dev/certs/cliente.pfx (contraseña: prueba)
node dev/mock-dfb.js                              # terminal 1. MOCK_RESULT=Rejected|"Partially accepted"|Fault para otros casos
DFB_ENDPOINT=https://localhost:9443/I30H001MEJB/Declaration/DeclarationImpl \
NODE_EXTRA_CA_CERTS=dev/certs/servidor.crt node server.js   # terminal 2
node dev/prueba-completa.js                       # terminal 3: Excel ficticio -> envío al mock
```

Después, abre http://localhost:8231 y repite el flujo desde la pantalla con `dev/certs/cliente.pfx`.

Validar un XML suelto: `xmllint --noout --schema xsd/CbcNtnlPresentation_v2.0.xsd fichero.xml`.

## Siguiente paso recomendado

1. Arrancar la app normal (`npm start`), que apunta a la DFB real.
2. Cargar el Excel real y corregir la plantilla de Perú.
3. Cargar el certificado de la empresa y hacer un envío en **Simulation**.
4. Si sale `Accepted`, y solo con el visto bueno de la empresa, repetir con `PERMITIR_NORMAL=1` en modo Normal. Antes hay que confirmar que la comunicación previa está presentada con la misma Condición. Guardar el CSV de la respuesta.
