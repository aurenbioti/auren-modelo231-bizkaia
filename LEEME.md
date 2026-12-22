# App Modelo 231 · Hacienda Foral de Bizkaia

Pantalla HTML para preparar, validar, firmar y enviar el Modelo 231 (información país por país) al servicio web de la Diputación Foral de Bizkaia (DFB).

Está montada para **hacer primero envíos de prueba**: mientras no se active a propósito, todo lo que se envía va con `PresentationType = Simulation`. La DFB lo valida entero y responde, pero no registra nada.

## Requisitos

- **Node.js 18 o superior** (https://nodejs.org).
- El certificado electrónico de la empresa o de un apoderado, en **.pfx o .p12**, con su contraseña.
- Conexión a internet sin bloqueo hacia `apps.bizkaia.eus`.

## Arrancar

1. Descomprime la carpeta.
2. Abre una terminal en la carpeta y ejecuta una vez: `npm install`
3. Arranca:
   - Windows: doble clic en `iniciar.bat`
   - Mac / Linux: `./iniciar.sh` (o `npm start`)
4. Abre **http://localhost:8231** en el navegador.

La app solo escucha en tu equipo (127.0.0.1). El certificado se queda en memoria y se borra al cerrar la app.

## Uso

1. **Datos.** Importa el Excel del CbC report (hoja "CbC fiscal"; en `docs/` hay un ejemplo con datos ficticios). Se cargan el periodo, el declarante, el grupo, el reparto por jurisdicción y la lista de entidades. Revisa los avisos y corrige lo que haga falta en las tablas.
2. **XML.** Pulsa *Generar XML*. Se valida contra los XSD oficiales de la DFB (carpeta `xsd/`) y contra las reglas del manual: roles, DocRefId, España obligatoria, caracteres prohibidos y 512 KB como máximo.
3. **Firma.** Carga el .pfx con su contraseña y pulsa *Firmar*. Se guardan en `salidas/` el XML y una copia firmada (XMLDSig RSA-SHA256) como prueba de lo que se presenta.
4. **Envío.** Con *Prueba (Simulation)* marcado, pulsa *Enviar*. Verás si la presentación sale aceptada, aceptada parcialmente o rechazada, con los errores registro por registro. La petición y la respuesta se guardan en `salidas/`.

Si alguna entidad no tiene ciudad, la app pregunta al generar si quieres completarla o seguir sin ella. La respuesta se guarda en `salidas/`.

Si cambias algo del XML después de firmar, la app obliga a firmar otra vez antes de enviar.

## Sobre la firma

La DFB **no pide el XML firmado**. El certificado sirve para identificarte en la conexión (TLS con certificado de cliente), como dice el manual (apartados 4.2 y 6.2), y el sobre SOAP va sin firma, igual que en sus ejemplos. Por eso:

- *Firmar* comprueba el certificado (titular, NIF y vigencia), firma el XML y guarda la copia firmada para tu archivo.
- *Enviar* manda a la DFB el XML **sin la firma incrustada**, porque el esquema oficial no la admite, y usa el certificado para autenticar la conexión.

## Entorno de pruebas

El manual de la DFB menciona un entorno de preproducción, pero no da su dirección. Por eso las pruebas se hacen contra el servicio real en modo **Simulation**, que es el mecanismo de pruebas que describe el propio manual (apartado 3.3). Si la DFB te da una URL de preproducción, arranca la app así:

```
DFB_ENDPOINT=https://url-que-te-den  npm start          (Mac / Linux)
set DFB_ENDPOINT=https://url-que-te-den && npm start    (Windows)
```

## Presentación real

Cuando la simulación salga **aceptada**, arranca la app con envíos reales habilitados:

- Windows: `iniciar-REAL.bat`
- Mac / Linux: `PERMITIR_NORMAL=1 npm start`

Aparecerá la opción *Presentación real (Normal)*, que pide confirmación antes de enviar. Se guarda también una copia firmada de lo presentado (`…_REAL_firmado.xml`). Guarda la respuesta: lleva el **CSV** de 16 caracteres, la fecha y la hora.

Antes, asegúrate de que la **comunicación previa** está presentada y de que su "Condición" coincide con el Role del XML (CBC-DAC4-1 = Matriz).

La app solo permite **una presentación real por NIF y ejercicio**. Si se corta la conexión, no se sabe si la DFB la ha registrado: la app bloquea otros envíos reales hasta que consultes con la DFB y confirmes en la pantalla que no consta. No borres los ficheros `salidas/estado-real_…json`: son los que evitan duplicar la presentación.

## Ficheros

| Carpeta / fichero | Qué es |
|---|---|
| `server.js` | Servidor local: Excel, validación, certificado, firma y envío |
| `lib/excel.js` | Lectura de la plantilla Excel |
| `lib/xml.js` | Generación del XML (CbcNtnlPresentation v2.0) |
| `lib/validar.js` | Validación XSD y reglas del manual de la DFB |
| `lib/certificado.js` | Lectura del .pfx y firma XMLDSig |
| `lib/estado-real.js` | Registro de envíos reales, para no presentar dos veces |
| `lib/soap.js` | Llamada SOAP a la DFB e interpretación de la respuesta |
| `public/index.html` | La pantalla |
| `xsd/` | XSD oficiales de la DFB (los del ZIP de bizkaia.eus) y su WSDL |
| `salidas/` | Todo lo generado y enviado, con fecha y hora |
| `docs/` | Manual técnico de la DFB y Excel de ejemplo ficticio |
| `dev/` | Herramientas de prueba para desarrollo (ver CLAUDE.md) |

## Problemas frecuentes

- **"No se ha podido abrir el certificado"**: la contraseña está mal o el fichero no es .pfx o .p12. Expórtalo desde el navegador o el gestor de certificados con la clave privada incluida.
- **Error de conexión TLS**: la DFB no reconoce el certificado. La lista de certificados admitidos está en https://apli.bizkaia.net/apps/seguru/fk00/certificados/caListaCertificados.asp
- **SoapFault 1601 "NIF de declarante no identificado"**: es lo que responde la DFB si no le llega certificado o si no reconoce al declarante. Revisa el certificado y el NIF.
- **Detrás de un proxy corporativo**: la app conecta directamente con `apps.bizkaia.eus:443`. Si tu red obliga a usar proxy, habla con sistemas para que lo permitan.
