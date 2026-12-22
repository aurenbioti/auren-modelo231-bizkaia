'use strict';
// Servidor local de la app del Modelo 231 (Hacienda Foral de Bizkaia).
// Sirve la pantalla HTML y hace lo que el navegador no puede: leer el Excel,
// validar contra los XSD, usar el certificado y llamar al servicio web de la DFB.
// Escucha solo en 127.0.0.1: no es accesible desde otros equipos.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { leerExcel, ACTIVIDADES } = require('./lib/excel');
const { generarXml, fijarTipo } = require('./lib/xml');
const { validar } = require('./lib/validar');
const { cargarPfx, firmarXml, verificarFirma } = require('./lib/certificado');
const soap = require('./lib/soap');

const PUERTO = Number(process.env.PORT || 8231);
const ENDPOINT = process.env.DFB_ENDPOINT || 'https://apps.bizkaia.eus/I30H001MEJB/Declaration/DeclarationImpl';
const PERMITIR_NORMAL = process.env.PERMITIR_NORMAL === '1';
const DIR_SALIDAS = path.join(__dirname, 'salidas');
fs.mkdirSync(DIR_SALIDAS, { recursive: true });

let certificado = null;   // solo en memoria
let ultimaFirma = null;   // { hash, xml } del último XML firmado

const crypto = require('crypto');
const sha256 = s => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const marca = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');

function guardar(nombre, contenido) {
  const f = path.join(DIR_SALIDAS, nombre);
  fs.writeFileSync(f, contenido);
  return path.relative(__dirname, f);
}

function leerCuerpo(req, limite = 15 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const trozos = []; let total = 0;
    req.on('data', d => { total += d.length; if (total > limite) { reject(new Error('Fichero demasiado grande')); req.destroy(); } else trozos.push(d); });
    req.on('end', () => resolve(Buffer.concat(trozos)));
    req.on('error', reject);
  });
}

function json(res, codigo, obj) {
  res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

const RUTAS = {
  'GET /api/config': async () => ({
    endpoint: ENDPOINT, permitirNormal: PERMITIR_NORMAL, actividades: ACTIVIDADES,
    certificado: certificado ? certificado.info : null,
  }),

  'POST /api/excel': async (req) => leerExcel(await leerCuerpo(req)),

  'POST /api/generar': async (req) => {
    const modelo = JSON.parse(await leerCuerpo(req));
    const xml = generarXml(modelo, { presentationType: 'Simulation', dataQuality: modelo.calidad || 'Medium' });
    return { xml, validacion: await validar(xml) };
  },

  'POST /api/validar': async (req) => validar((await leerCuerpo(req)).toString('utf8')),

  'POST /api/certificado': async (req) => {
    const { pfxBase64, password } = JSON.parse(await leerCuerpo(req));
    certificado = cargarPfx(Buffer.from(pfxBase64, 'base64'), password);
    ultimaFirma = null;
    return certificado.info;
  },

  'POST /api/certificado/olvidar': async () => { certificado = null; ultimaFirma = null; return { ok: true }; },

  'POST /api/firmar': async (req) => {
    if (!certificado) throw Object.assign(new Error('Primero carga el certificado.'), { codigo: 400 });
    if (!certificado.info.vigente) throw Object.assign(new Error('El certificado está caducado o aún no es válido.'), { codigo: 400 });
    const xml = (await leerCuerpo(req)).toString('utf8');
    const v = await validar(xml);
    if (!v.valido) return { firmado: false, validacion: v };
    const firmado = firmarXml(xml, certificado);
    const ok = verificarFirma(firmado, certificado.certPem);
    const m = marca();
    ultimaFirma = { hash: sha256(xml), cuando: m };
    return {
      firmado: ok, hash: ultimaFirma.hash, validacion: v,
      ficheros: [guardar(`${m}_231.xml`, xml), guardar(`${m}_231_firmado.xml`, firmado)],
      firmante: certificado.info.titular,
    };
  },

  'POST /api/enviar': async (req) => {
    const { xml, modo } = JSON.parse(await leerCuerpo(req));
    if (!certificado) throw Object.assign(new Error('Primero carga el certificado y firma.'), { codigo: 400 });
    if (!ultimaFirma || ultimaFirma.hash !== sha256(xml)) throw Object.assign(new Error('El XML ha cambiado desde la firma. Vuelve a firmar antes de enviar.'), { codigo: 400 });
    const real = modo === 'Normal';
    if (real && !PERMITIR_NORMAL) throw Object.assign(new Error('Los envíos reales están desactivados. Arranca la app con PERMITIR_NORMAL=1 cuando la simulación salga aceptada.'), { codigo: 403 });
    const aEnviar = fijarTipo(xml, real ? 'Normal' : 'Simulation');
    const v = await validar(aEnviar);
    if (!v.valido) return { enviado: false, validacion: v };

    const m = marca();
    const etiqueta = real ? 'REAL' : 'prueba';
    let r;
    try {
      r = await soap.enviar(ENDPOINT, aEnviar, certificado);
    } catch (e) {
      if (e.peticion) guardar(`${m}_${etiqueta}_peticion.xml`, e.peticion);
      const pista = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(e.code || '') ? ' No hay conexión con la DFB (revisa red o proxy).'
        : /handshake|alert|certificate|EPROTO/i.test(e.message) ? ' La DFB ha rechazado la conexión TLS: revisa que el certificado sea reconocido por la DFB.' : '';
      throw Object.assign(new Error('Error de conexión: ' + e.message + pista), { codigo: 502 });
    }
    const resultado = soap.interpretar(r.respuesta);
    const ficheros = [
      guardar(`${m}_${etiqueta}_peticion.xml`, r.peticion),
      guardar(`${m}_${etiqueta}_respuesta.xml`, r.respuesta),
      guardar(`${m}_${etiqueta}_resultado.json`, JSON.stringify({ endpoint: ENDPOINT, modo: real ? 'Normal' : 'Simulation', estadoHttp: r.estadoHttp, resultado }, null, 2)),
    ];
    return { enviado: true, modo: real ? 'Normal' : 'Simulation', estadoHttp: r.estadoHttp, resultado, respuesta: r.respuesta.slice(0, 20000), ficheros };
  },
};

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const ruta = RUTAS[`${req.method} ${url.pathname}`];
  if (ruta) {
    // Solo peticiones de la propia página (evita que otra web abierta en el navegador use la app).
    const origen = req.headers.origin;
    if (req.method === 'POST' && origen && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origen)) return json(res, 403, { error: 'Origen no permitido' });
    try { json(res, 200, await ruta(req)); }
    catch (e) { json(res, e.codigo || 500, { error: e.message }); }
    return;
  }
  const fichero = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const abs = path.join(__dirname, 'public', path.normalize(fichero));
  if (!abs.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(abs)) { res.writeHead(404); return res.end('No encontrado'); }
  res.writeHead(200, { 'Content-Type': TIPOS[path.extname(abs)] || 'application/octet-stream' });
  fs.createReadStream(abs).pipe(res);
});

servidor.listen(PUERTO, '127.0.0.1', () => {
  console.log(`\nModelo 231 Bizkaia: abre http://localhost:${PUERTO}`);
  console.log(`Servicio DFB: ${ENDPOINT}`);
  console.log(PERMITIR_NORMAL ? 'ATENCIÓN: envíos reales (Normal) ACTIVADOS.' : 'Modo prueba: todos los envíos van como Simulation (no se registran).');
});
