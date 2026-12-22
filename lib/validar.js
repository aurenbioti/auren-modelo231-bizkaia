'use strict';
// Valida el XML contra los XSD oficiales (copiados en ./xsd) y aplica las reglas
// de negocio del manual de la DFB que el XSD no comprueba.

const fs = require('fs');
const path = require('path');
const { validateXML } = require('xmllint-wasm');
const { DOMParser } = require('@xmldom/xmldom');
const { ROLE_A_REPORTING, sinCiudad } = require('./xml');

const DIR_XSD = path.join(__dirname, '..', 'xsd');
const PRINCIPAL = 'CbcNtnlPresentation_v2.0.xsd';
const AUXILIARES = ['CbcNtnlTypes_v2.0.xsd', 'CbcXML_v2.0.xsd', 'isocbctypes_v1.1.xsd', 'oecdcbctypes_v5.0.xsd'];
const leer = f => ({ fileName: f, contents: fs.readFileSync(path.join(DIR_XSD, f), 'utf8') });

async function validarXsd(xml) {
  const r = await validateXML({
    xml: [{ fileName: 'presentacion.xml', contents: xml }],
    schema: [leer(PRINCIPAL)],
    preload: AUXILIARES.map(leer),
  });
  return r.errors.map(e => (e.loc ? `Línea ${e.loc.lineNumber}: ` : '') + e.message.replace(/^presentacion\.xml:\d+:\s*/, ''));
}

const NS_CBC = 'urn:oecd:ties:cbc:v20';
const NS_STF = 'urn:oecd:ties:cbcstf:v50';
const NS_NP = 'urn:aeat:cbcdac4:present:v20';

// Dígito de control de NIF, NIE y CIF. Devuelve null si el tipo no se comprueba (K, L, M u otros).
function nifCorrecto(nif) {
  const letra = n => 'TRWAGMYFPDXBNJZSQVHLCKE'[n % 23];
  if (/^\d{8}[A-Z]$/.test(nif)) return letra(Number(nif.slice(0, 8))) === nif[8];
  if (/^[XYZ]\d{7}[A-Z]$/.test(nif)) return letra(Number('XYZ'.indexOf(nif[0]) + nif.slice(1, 8))) === nif[8];
  if (!/^[ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J]$/.test(nif)) return null;
  let suma = 0;
  [...nif.slice(1, 8)].forEach((d, i) => { let n = Number(d); if (i % 2 === 0) { n *= 2; n = Math.floor(n / 10) + (n % 10); } suma += n; });
  const c = (10 - (suma % 10)) % 10;
  return nif[8] === String(c) || nif[8] === 'JABCDEFGHI'[c];
}

const fechaReal = s => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
};

function reglasPeriodo(ini, fin, hayWarning, hoy = new Date()) {
  const errores = [], avisos = [];
  if (!fechaReal(ini) || !fechaReal(fin)) return { errores: ['Las fechas del periodo no son válidas (formato AAAA-MM-DD).'], avisos };
  if (fin <= ini) return { errores: ['El fin del periodo es anterior o igual al inicio.'], avisos };
  const dia = [hoy.getFullYear(), String(hoy.getMonth() + 1).padStart(2, '0'), String(hoy.getDate()).padStart(2, '0')].join('-');
  if (fin >= dia) errores.push(`El periodo aún no ha terminado (${fin}).`);
  const limite = (Number(fin.slice(0, 4)) + 1) + fin.slice(4);
  if (limite < dia) avisos.push(`El plazo de presentación de este periodo venció el ${limite}. Comprueba que el ejercicio es el correcto.`);
  const d = new Date(ini + 'T00:00:00Z');
  d.setUTCFullYear(d.getUTCFullYear() + 1); d.setUTCDate(d.getUTCDate() - 1);
  if (d.toISOString().slice(0, 10) !== fin && !hayWarning) errores.push('El periodo no es de doce meses: hay que explicarlo en el campo "Aviso de periodo".');
  return { errores, avisos };
}

// Comprobaciones que solo se pueden hacer con el modelo, antes de generar el XML:
// una entidad sin jurisdicción no llegaría al XML y su falta no se vería después.
function validarModelo(m) {
  const errores = [];
  const paises = new Set((m.jurisdicciones || []).map(j => j.pais).filter(Boolean));
  (m.jurisdicciones || []).forEach((j, i) => { if (!j.pais) errores.push(`La jurisdicción ${i + 1} de la tabla no tiene país.`); });
  (m.entidades || []).forEach((e, i) => {
    const quien = e.nombre || `n.º ${i + 1} de la tabla`;
    if (!e.pais) errores.push(`La entidad ${quien} no tiene país.`);
    else if (!paises.has(e.pais)) errores.push(`La entidad ${quien} es de ${e.pais}, que no está en la tabla de jurisdicciones.`);
  });
  if (!ROLE_A_REPORTING[m.role]) errores.push(`El Role "${m.role || ''}" no está admitido.`);
  if (sinCiudad(m.declarante || {})) errores.push('Falta la ciudad de la entidad declarante.');
  return {
    errores,
    sinCiudad: (m.entidades || []).filter(sinCiudad).map(e => ({ pais: e.pais, nombre: e.nombre, nif: e.nif })),
  };
}

function reglas(xml) {
  const errores = [], avisos = [];
  if (Buffer.byteLength(xml, 'utf8') > 512 * 1024) errores.push('El XML pasa de 512 KB, el máximo que admite la DFB. Hay que dividirlo en varias presentaciones.');

  const sinDecl = xml.replace(/^<\?xml[^>]*\?>/, '');
  const textos = sinDecl.replace(/<[^>]+>/g, '\n');
  if (/--|\/\*|['"]|&#|&(?!amp;|lt;|gt;)/.test(textos)) errores.push('Hay caracteres prohibidos por la DFB en algún texto (&, <, >, comillas, apóstrofe, "--", "/*").');

  let doc;
  try { doc = new DOMParser({ onError: () => {} }).parseFromString(xml, 'text/xml'); } catch (e) { return { errores, avisos }; }
  const t = (padre, ns, nombre) => { const n = padre.getElementsByTagNameNS(ns, nombre)[0]; return n ? n.textContent.trim() : ''; };

  const role = t(doc, NS_NP, 'Role');
  const nif = t(doc, NS_NP, 'NationalTIN');
  const ini = t(doc, NS_NP, 'StartReportingPeriod');
  const fin = t(doc, NS_NP, 'EndReportingPeriod');
  const re = doc.getElementsByTagNameNS(NS_CBC, 'ReportingEntity')[0];
  if (re) {
    const rr = t(re, NS_CBC, 'ReportingRole');
    if (ROLE_A_REPORTING[role] && ROLE_A_REPORTING[role] !== rr) errores.push(`Role ${role} de la cabecera exige ReportingRole ${ROLE_A_REPORTING[role]}, y el XML lleva ${rr}.`);
    if (t(re, NS_CBC, 'StartDate') !== ini || t(re, NS_CBC, 'EndDate') !== fin) errores.push('Las fechas de ReportingPeriod no coinciden con StartReportingPeriod / EndReportingPeriod de la cabecera.');
  }
  if (!ROLE_A_REPORTING[role]) errores.push(`El Role "${role}" no está admitido.`);
  const periodo = reglasPeriodo(ini, fin, !!t(doc, NS_NP, 'Warning'));
  errores.push(...periodo.errores); avisos.push(...periodo.avisos);
  if (re && !t(re, NS_CBC, 'City')) errores.push('Falta la ciudad de la entidad declarante.');
  if ([...doc.getElementsByTagNameNS(NS_CBC, 'City')].some(n => n.textContent.trim() === '-')) errores.push('Hay direcciones con "-" como ciudad.');
  const nifs = [nif, ...[...doc.getElementsByTagNameNS(NS_CBC, 'TIN')].filter(n => n.getAttribute('issuedBy') === 'ES').map(n => n.textContent.trim())];
  const malos = [...new Set(nifs)].filter(n => nifCorrecto(n) === false);
  if (malos.length) avisos.push('El dígito de control de estos NIF no es correcto: ' + malos.join(', ') + '. Revísalos.');
  if (!/^[A-Z0-9]{9}$/.test(nif)) errores.push(`El NIF del declarante (${nif}) no tiene 9 caracteres.`);

  const pc = t(doc, NS_NP, 'PresentationCode');
  if (!pc.startsWith('231' + ini.slice(0, 4))) errores.push(`El PresentationCode debe empezar por 231${ini.slice(0, 4)}.`);

  const refs = [...doc.getElementsByTagNameNS(NS_STF, 'DocRefId')].map(n => n.textContent.trim());
  const pref = `ES${ini.slice(0, 4)}-${nif}`;
  const dup = refs.filter((r, i) => refs.indexOf(r) !== i);
  if (dup.length) errores.push('DocRefId repetidos: ' + [...new Set(dup)].join(', '));
  refs.filter(r => !r.startsWith(pref)).forEach(r => errores.push(`DocRefId ${r} no empieza por ${pref}.`));

  const informes = [...doc.getElementsByTagNameNS(NS_CBC, 'CbcReports')];
  const paises = informes.map(r => t(r, NS_CBC, 'ResCountryCode'));
  if (!paises.includes('ES')) errores.push('Falta el informe de la jurisdicción España (ES), que es obligatorio.');
  paises.filter((p, i) => paises.indexOf(p) !== i).forEach(p => errores.push(`La jurisdicción ${p} aparece en más de un CbcReport; debe ir en uno solo.`));

  let roles = 0;
  for (const r of informes) {
    const p = t(r, NS_CBC, 'ResCountryCode');
    const v = n => Number(t(r, NS_CBC, n));
    if (v('Total') !== v('Unrelated') + v('Related')) avisos.push(`${p}: el total de ingresos no es terceros + vinculadas.`);
    const ents = [...r.getElementsByTagNameNS(NS_CBC, 'ConstEntities')];
    if (!ents.length) errores.push(`${p}: el informe no tiene ninguna entidad integrante.`);
    for (const e of ents) {
      const rp = t(e, NS_CBC, 'ResCountryCode');
      if (rp !== p) errores.push(`${p}: la entidad ${t(e, NS_CBC, 'Name')} tiene residencia ${rp}.`);
      if (t(e, NS_CBC, 'Role')) roles++;
    }
    if (v('NbEmployees') === 0 && v('Total') > 0) avisos.push(`${p}: tiene ingresos pero la plantilla es 0. Revísalo.`);
  }
  if (role === 'CBC-DAC4-1' && !roles) avisos.push('Ninguna entidad lleva Role CBC803 (matriz que es a la vez declarante).');
  return { errores, avisos };
}

async function validar(xml) {
  let xsd;
  try { xsd = await validarXsd(xml); } catch (e) { xsd = ['No se ha podido validar contra el XSD: ' + e.message]; }
  const r = reglas(xml);
  return { valido: !xsd.length && !r.errores.length, xsd, errores: r.errores, avisos: r.avisos };
}

module.exports = { validar, validarModelo, reglasPeriodo, nifCorrecto };
