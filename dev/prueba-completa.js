'use strict';
// Prueba de punta a punta por API (sin navegador): Excel -> XML -> validar -> certificado -> firmar -> enviar al mock.
// Requisitos: sh dev/crear-certs-prueba.sh ; node dev/mock-dfb.js (en otra terminal) ;
// y la app arrancada contra el mock:
//   DFB_ENDPOINT=https://localhost:9443/I30H001MEJB/Declaration/DeclarationImpl NODE_EXTRA_CA_CERTS=dev/certs/servidor.crt node server.js
// Uso: node dev/prueba-completa.js [ruta.xlsx]
const fs = require('fs'), path = require('path');
const B = process.env.APP_URL || 'http://localhost:8231';
const XLSX = process.argv[2] || path.join(__dirname, '..', 'docs', 'CbC_ejemplo_FICTICIO.xlsx');
const post = async (r, body, type = 'application/json') => {
  const res = await fetch(B + r, { method: 'POST', headers: { 'Content-Type': type }, body: type === 'application/json' ? JSON.stringify(body) : body });
  const d = await res.json(); if (!res.ok) throw new Error(`${r}: ${d.error}`); return d;
};
(async () => {
  const m = await post('/api/excel', fs.readFileSync(XLSX), 'application/octet-stream');
  console.log('Excel:', m.jurisdicciones.length, 'jurisdicciones,', m.entidades.length, 'entidades. Avisos:', m.avisos);
  const g = await post('/api/generar', m);
  console.log('Validación:', g.validacion);
  const pfx = fs.readFileSync(path.join(__dirname, 'certs', 'cliente.pfx')).toString('base64');
  console.log('Certificado:', (await post('/api/certificado', { pfxBase64: pfx, password: 'prueba' })).titular);
  const f = await post('/api/firmar', g.xml, 'application/xml');
  console.log('Firma:', f.firmado, f.ficheros);
  const e = await post('/api/enviar', { xml: g.xml, modo: 'Simulation' });
  delete e.respuesta; console.log('Envío:', JSON.stringify(e, null, 2));
})().catch(e => { console.error('FALLO:', e.message); process.exit(1); });
