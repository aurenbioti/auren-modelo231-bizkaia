'use strict';
// Carga el certificado (.pfx / .p12), muestra sus datos y firma el XML (XMLDSig).
// El certificado solo vive en memoria mientras el servidor está arrancado.

const forge = require('node-forge');
const { SignedXml } = require('xml-crypto');

function cargarPfx(buffer, password) {
  let p12;
  try {
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(buffer.toString('binary')));
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, password || '');
  } catch (e) {
    throw new Error('No se ha podido abrir el certificado. Revisa la contraseña y que sea un .pfx o .p12.');
  }
  const claves = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || []),
  ];
  const certs = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
  if (!claves.length || !certs.length) throw new Error('El fichero no contiene clave privada y certificado.');
  const clave = claves[0].key;
  // El certificado de usuario es el que corresponde a la clave privada.
  const propio = certs.find(c => c.cert.publicKey.n && c.cert.publicKey.n.equals(clave.n)) || certs[0];
  const cert = propio.cert;

  const attr = (campo, sn) => { const a = campo.getField(sn); return a ? a.value : ''; };
  const sujeto = cert.subject;
  const serial = attr(sujeto, 'serialName') || (sujeto.attributes.find(a => a.type === '2.5.4.5') || {}).value || '';
  const orgId = (sujeto.attributes.find(a => a.type === '2.5.4.97') || {}).value || '';
  const ahora = new Date();

  return {
    pfx: buffer,
    password: password || '',
    clavePem: forge.pki.privateKeyToPem(clave),
    certPem: forge.pki.certificateToPem(cert),
    // Cadena completa (certificado propio primero) para la conexión TLS.
    cadenaPem: [cert, ...certs.map(c => c.cert).filter(c => c !== cert)].map(c => forge.pki.certificateToPem(c)).join(''),
    info: {
      titular: attr(sujeto, 'CN'),
      organizacion: attr(sujeto, 'O'),
      nifTitular: serial.replace(/^IDCES-|^IDC[A-Z]{2}-/, ''),
      nifEntidad: orgId.replace(/^VAT[A-Z]{2}-/, ''),
      emisor: attr(cert.issuer, 'CN') || attr(cert.issuer, 'O'),
      validoDesde: cert.validity.notBefore.toISOString().slice(0, 10),
      validoHasta: cert.validity.notAfter.toISOString().slice(0, 10),
      vigente: ahora >= cert.validity.notBefore && ahora <= cert.validity.notAfter,
      numeroSerie: cert.serialNumber,
    },
  };
}

// Firma XMLDSig "enveloped" (RSA-SHA256) del documento completo.
// Sirve como copia firmada de lo que se presenta. La DFB no pide el XML firmado:
// autentica la conexión con el certificado (TLS de cliente).
function firmarXml(xml, cert) {
  const sig = new SignedXml({
    privateKey: cert.clavePem,
    publicCert: cert.certPem,
    signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
    canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#',
  });
  sig.addReference({
    xpath: '/*',
    digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
    transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/2001/10/xml-exc-c14n#'],
    isEmptyUri: true,
  });
  sig.computeSignature(xml, { location: { reference: '/*', action: 'append' } });
  return sig.getSignedXml();
}

function verificarFirma(xmlFirmado, certPem) {
  const { DOMParser } = require('@xmldom/xmldom');
  const doc = new DOMParser().parseFromString(xmlFirmado, 'text/xml');
  const nodo = doc.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'Signature')[0];
  if (!nodo) return false;
  const v = new SignedXml({ publicCert: certPem });
  v.loadSignature(nodo);
  return v.checkSignature(xmlFirmado);
}

module.exports = { cargarPfx, firmarXml, verificarFirma };
