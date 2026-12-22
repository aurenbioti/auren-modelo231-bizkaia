'use strict';
// Utilidades de las pruebas automáticas: certificados temporales, mock y app en procesos aparte.
// Todo va a una carpeta temporal: no toca salidas/ ni llama a la DFB.
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const forge = require('node-forge');
const RAIZ = path.join(__dirname, '..');

function crearCerts(dir) {
  const crear = (nombre, sujeto, ext) => {
    const k = forge.pki.rsa.generateKeyPair(2048), c = forge.pki.createCertificate();
    c.publicKey = k.publicKey; c.serialNumber = '01' + Date.now();
    c.validity.notBefore = new Date(Date.now() - 864e5); c.validity.notAfter = new Date(Date.now() + 30 * 864e5);
    c.setSubject(sujeto); c.setIssuer(sujeto); if (ext) c.setExtensions(ext);
    c.sign(k.privateKey, forge.md.sha256.create());
    fs.writeFileSync(path.join(dir, nombre + '.key'), forge.pki.privateKeyToPem(k.privateKey));
    fs.writeFileSync(path.join(dir, nombre + '.crt'), forge.pki.certificateToPem(c));
    return { k, c };
  };
  crear('servidor', [{ name: 'commonName', value: 'localhost' }], [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }] }]);
  const { k, c } = crear('cliente', [{ name: 'commonName', value: 'PRUEBA TEST' }, { type: '2.5.4.5', value: 'IDCES-12345678Z' }, { type: '2.5.4.97', value: 'VATES-A12345678' }]);
  return Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(k.privateKey, [c], 'prueba')).getBytes(), 'binary').toString('base64');
}

function arrancar(fichero, env, listo) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(RAIZ, fichero)], { env: { ...process.env, PERMITIR_NORMAL: '', ...env } });
    let salida = '';
    const ver = d => { salida += d; if (salida.includes(listo)) resolve(p); };
    p.stdout.on('data', ver); p.stderr.on('data', ver);
    p.on('exit', c => reject(new Error(`${fichero} ha terminado (${c}): ${salida}`)));
  });
}
const parar = p => new Promise(r => { if (!p || p.exitCode !== null || p.signalCode) return r(); p.on('exit', r); p.kill(); });

class Entorno {
  constructor(puerto) {
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mod231-'));
    this.salidas = path.join(this.dir, 'salidas');
    this.recibido = path.join(this.dir, 'recibido.xml');
    this.puerto = puerto; this.puertoMock = puerto + 1000;
    this.pfx = crearCerts(this.dir);
  }
  async mock(env = {}) {
    await parar(this.pMock); this.pMock = null;
    this.pMock = await arrancar('dev/mock-dfb.js', { MOCK_PORT: this.puertoMock, MOCK_CERTS: this.dir, MOCK_RECIBIDO: this.recibido, ...env }, 'Mock DFB en');
  }
  async pararMock() { await parar(this.pMock); this.pMock = null; }
  async app(env = {}) {
    await parar(this.pApp);
    this.pApp = await arrancar('server.js', { PORT: this.puerto, DIR_SALIDAS: this.salidas, NODE_EXTRA_CA_CERTS: path.join(this.dir, 'servidor.crt'),
      DFB_ENDPOINT: `https://localhost:${this.puertoMock}/x`, ...env }, 'Servicio DFB');
    await this.post('/api/certificado', { pfxBase64: this.pfx, password: 'prueba' });
  }
  async post(ruta, cuerpo) {
    const texto = typeof cuerpo === 'string' || Buffer.isBuffer(cuerpo);
    const r = await fetch(`http://localhost:${this.puerto}${ruta}`, { method: 'POST', body: texto ? cuerpo : JSON.stringify(cuerpo) });
    return { estado: r.status, ...(await r.json()) };
  }
  async modelo() { return this.post('/api/excel', fs.readFileSync(path.join(RAIZ, 'docs', 'CbC_ejemplo_FICTICIO.xlsx'))); }
  async xml() { return (await this.post('/api/generar', await this.modelo())).xml; }
  async firmarYEnviar(xml, modo = 'Simulation') {
    fs.rmSync(this.recibido, { force: true });
    const firma = await this.post('/api/firmar', xml);
    const envio = await this.post('/api/enviar', { xml, modo });
    return { firma, envio, recibido: fs.existsSync(this.recibido) ? fs.readFileSync(this.recibido, 'utf8') : null };
  }
  limpiarEstado() { if (fs.existsSync(this.salidas)) fs.readdirSync(this.salidas).filter(f => f.startsWith('estado-real')).forEach(f => fs.rmSync(path.join(this.salidas, f))); }
  async cerrar() { await parar(this.pApp); await parar(this.pMock); fs.rmSync(this.dir, { recursive: true, force: true }); }
}
module.exports = { Entorno };
