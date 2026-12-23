'use strict';
// Servidor local de la app del Modelo 231 (Hacienda Foral de Bizkaia).
// Sirve la pantalla HTML y hace lo que el navegador no puede: leer el Excel,
// validar contra los XSD, usar el certificado y llamar al servicio web de la DFB.
// Escucha solo en 127.0.0.1: no es accesible desde otros equipos.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { leerExcel, ACTIVIDADES } = require('./lib/excel');
const { DOMParser } = require('@xmldom/xmldom');
const { generarXml, fijarTipo, comprobarTipo } = require('./lib/xml');
const { validar, validarModelo } = require('./lib/validar');
const { crearRegistro, clasificar } = require('./lib/estado-real');
const { cargarPfx, firmarXml, verificarFirma } = require('./lib/certificado');
const soap = require('./lib/soap');

const PUERTO = Number(process.env.PORT || 8231);
const ENDPOINT = process.env.DFB_ENDPOINT || 'https://apps.bizkaia.eus/I30H001MEJB/Declaration/DeclarationImpl';
const PERMITIR_NORMAL = process.env.PERMITIR_NORMAL === '1';
const DIR_SALIDAS = process.env.DIR_SALIDAS || path.join(__dirname, 'salidas');
fs.mkdirSync(DIR_SALIDAS, { recursive: true });
const registro = crearRegistro(DIR_SALIDAS);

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

function cabecera(xml) {
  const doc = new DOMParser({ onError: () => {} }).parseFromString(xml, 'text/xml');
  const t = n => { const x = doc.getElementsByTagNameNS('urn:aeat:cbcdac4:present:v20', n)[0]; return x ? x.textContent.trim() : ''; };
  return { nif: t('NationalTIN'), ejercicio: t('StartReportingPeriod').slice(0, 4) };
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
    enviosReales: registro.listar(),
  }),

  'POST /api/excel': async (req) => leerExcel(await leerCuerpo(req)),

  'POST /api/generar': async (req) => {
    const modelo = JSON.parse(await leerCuerpo(req));
    // Con errores de modelo no se devuelve XML: al firmar solo se ve el XML y no se detectarían.
    const previo = validarModelo(modelo);
    if (previo.errores.length) return { xml: '', validacion: { valido: false, xsd: [], errores: previo.errores, avisos: [] } };
    if (previo.sinCiudad.length && modelo.aceptarSinCiudad !== true) return { xml: '', sinCiudad: previo.sinCiudad };
    const xml = generarXml(modelo, { presentationType: 'Simulation', dataQuality: modelo.calidad || 'Medium' });
    if (previo.sinCiudad.length) {
      guardar(`${marca()}_sin-ciudad.json`, JSON.stringify({ fecha: new Date().toISOString(), decision: 'Generar el XML sin ciudad', sha256: sha256(xml), entidades: previo.sinCiudad }, null, 2));
    }
    return { xml, validacion: await validar(xml), recuento: { jurisdicciones: modelo.jurisdicciones.length, entidades: modelo.entidades.length } };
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
    const { nif } = cabecera(xml);
    const { nifTitular, nifEntidad } = certificado.info;
    const avisos = [nifTitular, nifEntidad].includes(nif) ? []
      : [`El certificado (${nifEntidad || nifTitular || 'sin NIF'}) no es del declarante (${nif}). Solo vale si es apoderado o colaborador social.`];
    ultimaFirma = { hash: sha256(xml), cuando: m };
    return {
      firmado: ok, hash: ultimaFirma.hash, validacion: v,
      ficheros: [guardar(`${m}_231.xml`, xml), guardar(`${m}_231_firmado.xml`, firmado)],
      firmante: certificado.info.titular, avisos,
    };
  },

  'POST /api/enviar': async (req) => {
    const { xml, modo } = JSON.parse(await leerCuerpo(req));
    if (!certificado) throw Object.assign(new Error('Primero carga el certificado y firma.'), { codigo: 400 });
    if (!ultimaFirma || ultimaFirma.hash !== sha256(xml)) throw Object.assign(new Error('El XML ha cambiado desde la firma. Vuelve a firmar antes de enviar.'), { codigo: 400 });
    const real = modo === 'Normal';
    if (real && !PERMITIR_NORMAL) throw Object.assign(new Error('Los envíos reales están desactivados. Arranca la app con PERMITIR_NORMAL=1 cuando la simulación salga aceptada.'), { codigo: 403 });
    const aEnviar = fijarTipo(xml, real ? 'Normal' : 'Simulation');
    comprobarTipo(aEnviar, real ? 'Normal' : 'Simulation');
    const v = await validar(aEnviar);
    if (!v.valido) return { enviado: false, validacion: v };
    if (!certificado) throw Object.assign(new Error('Se ha quitado el certificado. Vuelve a cargarlo y firma.'), { codigo: 400 });

    const m = marca();
    const etiqueta = real ? 'REAL' : 'prueba';
    const ficherosReal = [];
    let clave;
    if (real) {
      // La copia del paso 3 lleva Simulation: aquí se firma lo que de verdad se presenta.
      const firmado = firmarXml(aEnviar, certificado);
      if (!verificarFirma(firmado, certificado.certPem)) throw new Error('La firma del XML no se verifica. No se ha enviado nada.');
      // Se anota antes de enviar: si la app se cierra a medias, el envío queda como incierto.
      clave = registro.empezar(cabecera(aEnviar), { sha256: sha256(aEnviar), marca: m });
      try {
        ficherosReal.push(guardar(`${m}_REAL_firmado.xml`, firmado));
      } catch (e) { registro.terminar(clave, 'noEnviado', { motivo: e.message }); throw e; }
    }
    let r;
    try {
      r = await soap.enviar(ENDPOINT, aEnviar, certificado);
    } catch (e) {
      if (real) registro.terminar(clave, e.noEnviado ? 'noEnviado' : 'incierto', { motivo: e.message });
      if (e.peticion) guardar(`${m}_${etiqueta}_peticion.xml`, e.peticion);
      const pista = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(e.code || '') ? ' No hay conexión con la DFB (revisa red o proxy).'
        : /handshake|alert|certificate|EPROTO/i.test(e.message) ? ' La DFB ha rechazado la conexión TLS: revisa que el certificado sea reconocido por la DFB.' : '';
      if (real && !e.noEnviado) {
        throw Object.assign(new Error('Se ha cortado la comunicación (' + e.message + '). La DFB puede haber registrado la presentación. No regeneres el XML ni reenvíes: consulta antes con la DFB.' + pista), { codigo: 502, incierto: true });
      }
      throw Object.assign(new Error('Error de conexión: ' + e.message + pista), { codigo: 502 });
    }
    const resultado = soap.interpretar(r.respuesta);
    const estadoReal = real ? clasificar(resultado) : null;
    const ficheros = [...ficherosReal], avisos = [];
    // La DFB ya ha contestado: un fallo al guardar no debe ocultar la respuesta (lleva el CSV).
    const intentar = f => { try { return f(); } catch (e) { avisos.push('No se ha podido guardar en disco: ' + e.message + '. Copia la respuesta de la pantalla.'); return null; } };
    for (const [nombre, contenido] of [
      ['peticion.xml', r.peticion],
      ['respuesta.xml', r.respuesta],
      ['resultado.json', JSON.stringify({ endpoint: ENDPOINT, modo: real ? 'Normal' : 'Simulation', estadoHttp: r.estadoHttp, resultado }, null, 2)],
    ]) { const f = intentar(() => guardar(`${m}_${etiqueta}_${nombre}`, contenido)); if (f) ficheros.push(f); }
    if (real) intentar(() => registro.terminar(clave, estadoReal, { resultado: resultado.resultado || resultado.mensaje || '', referencia: resultado.referencia || '', csv: resultado.csv || '' }));
    return { enviado: true, estadoReal, avisos, modo: real ? 'Normal' : 'Simulation', estadoHttp: r.estadoHttp, resultado, respuesta: r.respuesta.slice(0, 20000), ficheros };
  },

  // Botón de la pantalla. Solo para envíos sin respuesta clara, y con confirmación expresa.
  'POST /api/desbloquear': async (req) => {
    const { clave, confirmo } = JSON.parse(await leerCuerpo(req));
    if (confirmo !== true) throw Object.assign(new Error('Falta confirmar que se ha consultado con la DFB.'), { codigo: 400 });
    registro.desbloquear(clave);
    return { enviosReales: registro.listar() };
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
    catch (e) { json(res, e.codigo || 500, { error: e.message, incierto: !!e.incierto }); }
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
