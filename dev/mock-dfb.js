'use strict';
// Servidor HTTPS que imita el servicio web 231 de la DFB para probar sin tocar la DFB.
// Exige certificado de cliente firmado por la CA de prueba y responde con un Receipt
// (o SoapFault si el PresentationType no es Simulation, para evitar sustos).
// Uso: node dev/mock-dfb.js   (necesita antes: sh dev/crear-certs-prueba.sh)
const https = require('https'), fs = require('fs'), path = require('path');
// Opciones: MOCK_PERMITIR_NORMAL=1 (admite envíos Normal), MOCK_CORTAR=1 (corta sin responder),
// MOCK_CORTAR=medias (corta a mitad de la respuesta).
const D = process.env.MOCK_CERTS || path.join(__dirname, 'certs');
const RECIBIDO = process.env.MOCK_RECIBIDO || path.join(__dirname, 'ultimo_recibido.xml');
const CORTAR = process.env.MOCK_CORTAR;
const PUERTO = Number(process.env.MOCK_PORT || 9443);
const RESPUESTA = process.env.MOCK_RESULT || 'Accepted'; // Accepted | Partially accepted | Rejected | Fault
https.createServer({
  key: fs.readFileSync(path.join(D, 'servidor.key')), cert: fs.readFileSync(path.join(D, 'servidor.crt')),
  requestCert: true, rejectUnauthorized: true, ca: fs.readFileSync(path.join(D, 'cliente.crt')),
}, (req, res) => {
  let b = ''; req.on('data', d => b += d); req.on('end', () => {
    fs.writeFileSync(RECIBIDO, b);
    if (CORTAR === '1') return req.socket.destroy();
    if (CORTAR === 'medias') { res.writeHead(200, { 'Content-Length': 1000 }); res.write('<env:Envelope'); return setTimeout(() => req.socket.destroy(), 100); }
    const cn = req.socket.getPeerCertificate().subject.CN;
    const esSim = /<npres:PresentationType>Simulation</.test(b);
    const sim = esSim || process.env.MOCK_PERMITIR_NORMAL === '1';
    const refs = [...b.matchAll(/<stf:DocRefId>([^<]+)</g)].map(m => m[1]);
    res.writeHead(sim && RESPUESTA !== 'Fault' ? 200 : 500, { 'Content-Type': 'text/xml; charset=UTF-8' });
    if (!sim || RESPUESTA === 'Fault') return res.end('<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><soap:Fault><faultcode>env:Client</faultcode><faultstring>Codigo[1601].NIF de declarante no identificado</faultstring></soap:Fault></soap:Body></soap:Envelope>');
    const rech = RESPUESTA === 'Accepted' ? [] : RESPUESTA === 'Rejected' ? refs : refs.slice(-1);
    const det = refs.map(r => `<nrec:ValidationDetails><nrec:DocRefId result="${rech.includes(r) ? 'Rejected' : 'Accepted'}">${r}</nrec:DocRefId>${rech.includes(r) ? '<nrec:Error><cty:ErrorType>Error</cty:ErrorType><cty:ErrorCode>4013</cty:ErrorCode><cty:ErrorDetails>Error simulado por el mock</cty:ErrorDetails></nrec:Error>' : ''}</nrec:ValidationDetails>`).join('');
    res.end(`<env:Envelope xmlns:env="http://schemas.xmlsoap.org/soap/envelope/"><env:Body><nrec:Receipt version="2.0" xmlns:nrec="urn:aeat:cbcdac4:receipt:v20" xmlns:cty="urn:aeat:cbcdac4:ntnltypes:v20"><nrec:ReceiptHeader result="${RESPUESTA}"><nrec:Presentation><nrec:Reference>2310000000000000001</nrec:Reference>${RESPUESTA !== 'Rejected' ? '<nrec:Timestamp>2026-12-22 10:00:00</nrec:Timestamp><nrec:CSV>ABCD1234EFGH5678</nrec:CSV>' : ''}</nrec:Presentation><nrec:PresentationType>${esSim ? 'Simulation' : 'Normal'}</nrec:PresentationType><nrec:Presenter><nrec:NationalTIN>X</nrec:NationalTIN><nrec:Name>${cn}</nrec:Name><nrec:Relationship>APODERADO</nrec:Relationship></nrec:Presenter></nrec:ReceiptHeader><nrec:ReceiptBody><nrec:AcceptedDocRefIds>${refs.length - rech.length}</nrec:AcceptedDocRefIds><nrec:RejectedDocRefIds>${rech.length}</nrec:RejectedDocRefIds>${det}</nrec:ReceiptBody></nrec:Receipt></env:Body></env:Envelope>`);
  });
}).listen(PUERTO, () => console.log(`Mock DFB en https://localhost:${PUERTO}/I30H001MEJB/Declaration/DeclarationImpl (respuesta: ${RESPUESTA})`));
