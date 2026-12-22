# Modelo 231 Bizkaia: análisis y pasos en el cliente

Fecha del análisis: 22/12/2026. **El plazo de presentación vence el 31/12/2026.**

## Resumen

- La app funciona de punta a punta contra el mock local, con el Excel ficticio: importar, generar, validar, firmar y enviar.
- **Nunca se ha probado contra la DFB con el certificado de la empresa.** Es lo primero que hay que hacer, y conviene hacerlo esta semana, porque quedan 9 días con festivos por medio.
- Los puntos 1, 2, 3 y 5 de la tabla **se corrigieron el 22/12/2026** y están probados contra el mock. Falta probarlos con el Excel real.

Todas las pruebas se han hecho contra el mock local. No se ha contactado con la DFB.

---

## Parte 1. Problemas encontrados

La columna "Dónde" y el detalle describen el código **antes** de los arreglos.

| N.º | Gravedad | Problema | Dónde | Estado |
|---|---|---|---|---|
| 1 | 🔴 Alta | El bloqueo de envíos reales se puede saltar | `lib/xml.js:167` | ✅ Corregido |
| 2 | 🔴 Alta | Hay entidades que desaparecen del XML sin aviso | `lib/xml.js:105` | ✅ Corregido |
| 3 | 🟠 Media | Un corte de conexión en un envío real no avisa del riesgo | `server.js:110` | ✅ Corregido |
| 4 | 🟠 Media | No se puede gestionar una aceptación parcial en un envío real | No implementado | Parcial: se bloquea un segundo envío, pero no se puede enviar solo lo rechazado |
| 5 | 🟠 Media | La validación deja pasar datos incorrectos | `lib/validar.js`, `lib/xml.js:41` y `:74` | ✅ Corregido (el NIF, solo como aviso) |
| 6 | 🟡 Baja | El nombre del grupo se corta a 200 caracteres | `lib/xml.js:98` | Pendiente |
| 7 | 🟡 Baja | Los datos corregidos en pantalla no se guardan | `public/index.html` | Pendiente |
| 8 | 🟡 Baja | `npm run start:real` no funciona en Windows | `package.json` | Pendiente |
| 9 | 🟡 Baja | Avisos de `npm audit` por `exceljs` | Dependencias | Pendiente |

### Detalle

1. **Bloqueo de envíos reales.** En modo prueba, la app cambia el tipo de envío a `Simulation` buscando un texto exacto. Si alguien edita el XML a mano y deja `<npres:PresentationType >Normal` (con un espacio), no lo encuentra y el XML sale como **Normal**. Comprobado contra el mock.
2. **Entidades que desaparecen.** Si una entidad tiene un país que no está en la tabla de jurisdicciones, no se incluye en el XML, y la validación lo da por bueno. En la prueba había 6 entidades y salieron 5.
3. **Corte de conexión.** La app muestra "Error de conexión" y permite reenviar. El manual (apartado 4.5) advierte de que, en ese caso, no se puede saber si la petición se ha procesado.
4. **Aceptación parcial.** Solo habría que reenviar los registros rechazados. La app regenera todo con identificadores nuevos, lo que podría duplicar lo ya aceptado.
5. **Validación.** Se aceptan un Role inexistente, una ciudad vacía (se pone "-"), un periodo de otro año y un NIF con 9 caracteres pero falso.
6. **Nombre del grupo.** El ejemplo ficticio ya ocupa 196 caracteres, así que el real probablemente se corte. El texto completo sí va en `AdditionalInfo`.
7. **Datos no guardados.** Al recargar la página se pierden las correcciones.
8. **Arranque real en Windows.** Hay que usar `iniciar-REAL.bat`.
9. **`npm audit`.** Da 3 avisos (2 altos y 1 moderado). El riesgo es bajo, porque la librería solo lee un Excel propio.

Detalle de los arreglos: `.claude/plans/arreglos-previos-cliente.md`.

---

## Parte 2. Pasos en el cliente

### A. Antes de ir

- [ ] Pedir el **certificado en .pfx o .p12, con su contraseña**. Si está en tarjeta o no se puede exportar, la app no sirve tal como está.
- [ ] Si el certificado no es de la propia declarante, confirmar que su titular está **apoderado o es colaborador social**.
- [ ] Pedir el **justificante de la comunicación previa**. Para 2025 debía presentarse antes del 31/12/2025. Si no existe, consultarlo con la DFB cuanto antes.
- [ ] Pedir el **Excel definitivo** y la **plantilla media de Perú** (unas 42 personas).
- [ ] Saber **quién autoriza el envío real**, y que esté localizable.
- [ ] Pedir a sistemas acceso directo a `apps.bizkaia.eus:443`, **sin proxy ni inspección TLS**.
- [ ] Llevar Node.js (18 o superior) y la carpeta de la app con `npm install` ya hecho.

### B. Preparar los datos

- [ ] Abrir `iniciar.bat` y comprobar que la pantalla indica **MODO PRUEBA**.
- [ ] Importar el Excel y leer los avisos.
- [ ] Revisar el NIF, el periodo (2025-01-01 a 2025-12-31) y el Role, que debe coincidir con la "Condición" de la comunicación previa.
- [ ] Revisar los importes por país y el **signo del IS devengado**.
- [ ] Revisar los ingresos de Perú y poner su plantilla.
- [ ] Revisar las direcciones. La ciudad se separa de forma automática y a veces falla (por ejemplo, "Bilbao Bizkaia").
- [ ] Comprobar que **todos los países de las entidades están en la tabla de jurisdicciones**.

### C. Simulación

- [ ] Poner la calidad de datos en **Maximum**, para que la DFB rechace también por avisos.
- [ ] Generar el XML. Si la app pregunta por **entidades sin ciudad**, el cliente decide si las completa o genera sin ciudad.
- [ ] Comprobar que es válido y que el **número de entidades** que indica la app coincide con el Excel.
- [ ] **No editar el XML a mano.** Si hay que corregir algo, cambiarlo en las tablas y volver a generar.
- [ ] Cargar el certificado, firmar y enviar con **Prueba (Simulation)**.

| Respuesta | Qué hacer |
|---|---|
| **Accepted** | Pasar al envío real |
| **Rejected** o **Partially accepted** | Corregir los datos, regenerar, firmar y repetir la simulación |
| **SoapFault 1601** | Revisar si llega el certificado, el apoderamiento y el NIF. Si sigue, llamar a la DFB |
| **Error TLS** | Revisar el proxy y si la DFB admite ese certificado |

### D. Envío real

> **Solo con autorización expresa de la empresa.** Queda registrado ante Hacienda.

- [ ] Conseguir el **visto bueno por escrito** sobre el XML simulado.
- [ ] Cerrar la app y abrir `iniciar-REAL.bat`.
- [ ] **No reimportar el Excel.** Pegar en el paso 2 de la pantalla el `salidas/…_231.xml` que salió aceptado, y validarlo. Así se presenta exactamente lo simulado.
- [ ] Cargar el certificado y firmar.
- [ ] Marcar **Presentación real (Normal)** y enviar **una sola vez**.
- [ ] Comprobar que la respuesta es **Accepted** y que trae el **CSV** de 16 caracteres.

**Si se corta la conexión o sale parcial, no regenerar el XML.** Guardar `salidas/` y consultar con la DFB qué ha quedado registrado. La app bloquea otros envíos reales. Tras un corte, se desbloquea con el botón de la pantalla, **solo si la DFB confirma que no consta**. Después, reenviar el mismo XML.

### E. Al terminar

- [ ] Entregar al cliente el **CSV**, la petición, la respuesta y el XML firmado (`…_REAL_firmado.xml`).
- [ ] Pulsar *Olvidar certificado*, cerrar la app y borrar las copias del .pfx.
- [ ] Decidir qué se hace con `salidas/`: contiene datos fiscales y, si la app está en una carpeta de OneDrive, se sincroniza con la nube.
