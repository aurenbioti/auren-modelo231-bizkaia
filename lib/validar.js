'use strict';
// Valida el XML contra los XSD oficiales (copiados en ./xsd) y aplica las reglas
// de negocio del manual de la DFB que el XSD no comprueba.

const fs = require('fs');
const path = require('path');
const { validateXML } = require('xmllint-wasm');
const { DOMParser } = require('@xmldom/xmldom');
const { ROLE_A_REPORTING } = require('./xml');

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
  if (['CBC-DAC4-3', 'CBC-DAC4-4', 'CBC-DAC4-5', 'CBC-DAC4-6', 'CBC-DAC4-7'].includes(role)) errores.push(`El Role ${role} ya no está admitido desde 2021.`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ini) || !/^\d{4}-\d{2}-\d{2}$/.test(fin)) errores.push('Las fechas del periodo no tienen formato AAAA-MM-DD.');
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

module.exports = { validar };
