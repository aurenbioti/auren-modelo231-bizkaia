'use strict';
// Envío al servicio web de la DFB (operación Declare del WSDL CbcNtnlDeclaration v2.0).
// SOAP 1.1, document/literal, SOAPAction vacío, autenticación con certificado de cliente.

const https = require('https');
const { DOMParser } = require('@xmldom/xmldom');

function sobre(xmlPresentacion) {
  const cuerpo = xmlPresentacion.replace(/^\s*<\?xml[^>]*\?>\s*/, '');
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<env:Envelope xmlns:env="http://schemas.xmlsoap.org/soap/envelope/">\n<env:Header/>\n<env:Body>\n' +
    cuerpo + '\n</env:Body>\n</env:Envelope>';
}

// Fallos anteriores a conectar: es seguro que la DFB no ha recibido nada.
// Cualquier otro (corte, espera agotada, TLS) se trata como incierto.
const SIN_CONEXION = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'];
const noLlego = e => SIN_CONEXION.includes(e.code) || e.syscall === 'connect' || e.syscall === 'getaddrinfo';

function enviar(url, xmlPresentacion, cert, { timeoutMs = 120000 } = {}) {
  const peticion = sobre(xmlPresentacion);
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const opts = {
      method: 'POST',
      hostname: u.hostname,
      port: u.port || 443,
      path: u.pathname + u.search,
      headers: {
        'Content-Type': 'text/xml; charset=UTF-8',
        'SOAPAction': '""',
        'Content-Length': Buffer.byteLength(peticion, 'utf8'),
      },
      timeout: timeoutMs,
    };
    // Se usan clave y cadena en PEM (extraídas con node-forge) en lugar del .pfx:
    // muchos .pfx de la FNMT usan cifrado antiguo (RC2/3DES) que OpenSSL 3 rechaza.
    if (cert) { opts.key = cert.clavePem; opts.cert = cert.cadenaPem; }
    const fallar = e => reject(Object.assign(e, { peticion, noEnviado: noLlego(e) }));
    let req;
    const alResponder = res => {
      const trozos = [];
      res.on('data', d => trozos.push(d));
      res.on('error', fallar);
      res.on('aborted', () => fallar(new Error('La conexión se ha cortado antes de recibir la respuesta completa.')));
      res.on('end', () => resolve({ peticion, estadoHttp: res.statusCode, respuesta: Buffer.concat(trozos).toString('utf8') }));
    };
    // Si falla aquí (por ejemplo, clave no válida) no se ha llegado a abrir la conexión.
    try { req = https.request(opts, alResponder); } catch (e) { return reject(Object.assign(e, { peticion, noEnviado: true })); }
    req.on('timeout', () => req.destroy(new Error('La DFB no ha respondido a tiempo.')));
    req.on('error', fallar);
    req.write(peticion);
    req.end();
  });
}

// Interpreta la respuesta: Receipt (aceptada / parcial / rechazada) o SoapFault.
function interpretar(xml) {
  const out = { tipo: 'desconocido' };
  let doc;
  try { doc = new DOMParser({ onError: () => {} }).parseFromString(xml, 'text/xml'); } catch (e) { return out; }
  const uno = (nombre, padre = doc) => { const n = padre.getElementsByTagNameNS('*', nombre)[0]; return n ? n.textContent.trim() : ''; };

  const fault = doc.getElementsByTagNameNS('*', 'Fault')[0];
  if (fault) {
    return { tipo: 'SoapFault', codigo: uno('faultcode', fault), mensaje: uno('faultstring', fault), detalle: uno('detail', fault).slice(0, 2000) };
  }
  const cab = doc.getElementsByTagNameNS('*', 'ReceiptHeader')[0];
  if (!cab) return out;
  const errores = [];
  for (const det of [...doc.getElementsByTagNameNS('*', 'ValidationDetails')]) {
    const ref = uno('DocRefId', det).replace(/\s+/g, '');
    for (const e of [...det.getElementsByTagNameNS('*', 'Error')]) {
      errores.push({ docRefId: ref, tipo: uno('ErrorType', e), codigo: uno('ErrorCode', e), detalle: uno('ErrorDetails', e) });
    }
  }
  const docRefs = [...doc.getElementsByTagNameNS('*', 'DocRefId')].map(d => ({
    id: (d.getAttribute('id') || [...d.childNodes].filter(n => n.nodeType === 3).map(n => n.nodeValue).join('')).trim(),
    resultado: d.getAttribute('result'),
  }));
  return {
    tipo: 'Receipt',
    resultado: cab.getAttribute('result') || uno('Result', cab),
    referencia: uno('Reference', cab),
    fechaHora: uno('Timestamp', cab),
    csv: uno('CSV', cab),
    expediente: uno('Expediente', cab),
    tipoPresentacion: uno('PresentationType', cab),
    presentador: uno('Name', cab), relacion: uno('Relationship', cab),
    aceptados: uno('AcceptedDocRefIds'), rechazados: uno('RejectedDocRefIds'),
    docRefs, errores,
  };
}

module.exports = { sobre, enviar, interpretar };
