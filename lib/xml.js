'use strict';
// Genera el XML "Presentation" del Modelo 231 (esquema CbcNtnlPresentation v2.0)
// a partir del modelo de datos de la app.

const { DOMParser } = require('@xmldom/xmldom');

const ROLE_A_REPORTING = {
  'CBC-DAC4-1': 'CBC701', 'CBC-DAC4-2': 'CBC702',
  'CBC-DAC4-8': 'CBC703', 'CBC-DAC4-9': 'CBC703', 'CBC-DAC4-10': 'CBC703', 'CBC-DAC4-11': 'CBC703',
  'CBC-DAC4-12': 'CBC704', 'CBC-DAC4-13': 'CBC704', 'CBC-DAC4-14': 'CBC704', 'CBC-DAC4-15': 'CBC704',
};

// Manual DFB 5.7: estos caracteres provocan SoapFault aunque vayan escapados.
function limpiar(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&#/g, ' ')
    .replace(/[&<>'"]/g, ' ')
    .replace(/-{2,}/g, '-')
    .replace(/\/\*/g, '/ ')
    .replace(/\s+/g, ' ')
    .trim();
}

function el(nombre, contenido, attrs = '') {
  return `<${nombre}${attrs ? ' ' + attrs : ''}>${contenido}</${nombre}>`;
}

function importe(nombre, n, moneda) {
  const v = Math.round(Number(n) || 0);
  return el(nombre, String(v), `currCode="${moneda}"`);
}

function sello() {
  const d = new Date();
  const p = (x, n = 2) => String(x).padStart(n, '0');
  return `${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

const sinCiudad = e => !limpiar(e.ciudad).replace(/^-$/, '');

function direccion(prefijo, pais, d, tipo) {
  const { calle, cp, ciudad, domicilio } = d;
  if (sinCiudad(d)) {
    // AddressFix exige ciudad: sin ella la dirección va solo en formato libre, o no va.
    const libre = limpiar([calle, cp].filter(Boolean).join(' ') || domicilio);
    return libre ? el(`${prefijo}:Address`, el(`${prefijo}:CountryCode`, pais) + el(`${prefijo}:AddressFree`, libre.slice(0, 4000)), `legalAddressType="${tipo}"`) : '';
  }
  const fix = [
    calle ? el(`${prefijo}:Street`, limpiar(calle).slice(0, 200)) : '',
    cp ? el(`${prefijo}:PostCode`, limpiar(cp)) : '',
    el(`${prefijo}:City`, limpiar(ciudad).slice(0, 200)),
  ].join('');
  return el(`${prefijo}:Address`,
    el(`${prefijo}:CountryCode`, pais) +
    el(`${prefijo}:AddressFix`, fix) +
    (domicilio ? el(`${prefijo}:AddressFree`, limpiar(domicilio).slice(0, 4000)) : ''),
    `legalAddressType="${tipo}"`);
}

// Formato del ejemplo oficial: grupo + entidad matriz + NIF + país.
function nombreGrupo(m) {
  const g = m.grupo || {};
  if (!g.nombre) return '';
  const matriz = g.matriz || m.declarante.nombre;
  const nifMatriz = g.nifMatriz || (matriz === m.declarante.nombre ? m.declarante.nif : '');
  return limpiar(`Denominación del Grupo multinacional ${g.nombre}. Denominación social de la entidad matriz ${matriz}` +
    (nifMatriz ? `. Número de identificación fiscal de la entidad matriz ${nifMatriz}` : '') +
    `. País en que reside ${g.paisMatriz || 'ES'}`);
}

function generarXml(m, opciones = {}) {
  const moneda = 'EUR';
  const anio = String(m.periodo.inicio).slice(0, 4);
  const nif = String(m.declarante.nif).toUpperCase();
  const s = opciones.sello || sello();
  const tipo = opciones.presentationType || 'Simulation';
  const calidad = opciones.dataQuality || 'Medium';
  const base = `ES${anio}-${nif}`;
  let n = 0;
  const docRef = (tipoReg) => `${base}${tipoReg}${s}${String(++n).padStart(3, '0')}`;
  const docSpec = (tipoReg, indic = 'OECD1') =>
    el('cbc:DocSpec', el('stf:DocTypeIndic', indic) + el('stf:DocRefId', docRef(tipoReg)));

  const reportingRole = ROLE_A_REPORTING[m.role];
  if (!reportingRole) throw Object.assign(new Error(`El Role "${m.role || ''}" no está admitido.`), { codigo: 400 });

  const cabecera = el('npres:PresentationHeader', [
    el('npres:PresentationCode', `231${anio}${s}`.slice(0, 20)),
    el('npres:NationalTIN', nif),
    el('npres:Role', m.role),
    el('npres:MessageType', 'CBC-DAC4'),
    m.aviso ? el('npres:Warning', limpiar(m.aviso)) : '',
    m.contacto ? el('npres:Contact', limpiar(m.contacto)) : '',
    el('npres:MessageTypeIndic', 'CBC401'),
    el('npres:StartReportingPeriod', m.periodo.inicio),
    el('npres:EndReportingPeriod', m.periodo.fin),
    el('npres:PresentationType', tipo),
    el('npres:DataQuality', calidad),
  ].join(''));

  const d = m.declarante;
  const reporting = el('cbc:ReportingEntity', [
    el('cbc:Entity', [
      el('cbc:ResCountryCode', 'ES'),
      el('cbc:TIN', nif, 'issuedBy="ES"'),
      el('cbc:Name', limpiar(d.nombre)),
      direccion('cbc', 'ES', d, 'OECD301'),
    ].join('')),
    nombreGrupo(m) ? el('cbc:NameMNEGroup', nombreGrupo(m).slice(0, 200)) : '',
    el('cbc:ReportingRole', reportingRole),
    el('cbc:ReportingPeriod', el('cbc:StartDate', m.periodo.inicio) + el('cbc:EndDate', m.periodo.fin)),
    docSpec('RE'),
  ].join(''));

  const informes = m.jurisdicciones.map(j => {
    const ents = m.entidades.filter(e => e.pais === j.pais).map(e => {
      const tin = e.nif ? el('cbc:TIN', limpiar(e.nif), `issuedBy="${e.pais}"`) : el('cbc:TIN', 'NOTIN');
      return el('cbc:ConstEntities', [
        el('cbc:ConstEntity', [
          el('cbc:ResCountryCode', e.pais),
          tin,
          el('cbc:Name', limpiar(e.nombre)),
          direccion('cbc', e.pais, e, 'OECD302'),
        ].join('')),
        e.rol ? el('cbc:Role', e.rol) : '',
        e.paisConstitucion ? el('cbc:IncorpCountryCode', e.paisConstitucion) : '',
        (e.actividades && e.actividades.length ? e.actividades : ['CBC513']).map(a => el('cbc:BizActivities', a)).join(''),
        e.otraInfo ? el('cbc:OtherEntityInfo', limpiar(e.otraInfo)) : '',
      ].join(''));
    }).join('');
    return el('cbc:CbcReports', [
      docSpec('CR'),
      el('cbc:ResCountryCode', j.pais),
      el('cbc:Summary', [
        el('cbc:Revenues', importe('cbc:Unrelated', j.terceros, moneda) + importe('cbc:Related', j.vinculadas, moneda) + importe('cbc:Total', j.total, moneda)),
        importe('cbc:ProfitOrLoss', j.resultado, moneda),
        importe('cbc:TaxPaid', j.pagado, moneda),
        importe('cbc:TaxAccrued', j.devengado, moneda),
        importe('cbc:Capital', j.capital, moneda),
        importe('cbc:Earnings', j.reservas, moneda),
        el('cbc:NbEmployees', String(Math.round(Number(j.plantilla) || 0))),
        importe('cbc:Assets', j.activos, moneda),
      ].join('')),
      ents,
    ].join(''));
  }).join('');

  // Denominación del grupo también como AdditionalInfo con SummaryRef CBC611:
  // la validación AEAT/DFB (error 4035 del manual) la exige para aceptar la presentación.
  const textoGrupo = nombreGrupo(m);
  const bloqueGrupo = textoGrupo
    ? el('cbc:AdditionalInfo', docSpec('AI') + el('cbc:OtherInfo', textoGrupo, 'language="ES"') + el('cbc:SummaryRef', 'CBC611'))
    : '';
  const adicional = bloqueGrupo + (m.infoAdicional || []).filter(i => i.texto && i.texto.trim()).map(i =>
    el('cbc:AdditionalInfo', docSpec('AI') + el('cbc:OtherInfo', limpiar(i.texto).slice(0, 4000), `language="${i.idioma || 'ES'}"`))
  ).join('');

  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' + el('npres:Presentation',
    cabecera + el('npres:PresentationBody', reporting + informes + adicional),
    'version="2.0" xmlns:npres="urn:aeat:cbcdac4:present:v20" xmlns:cbc="urn:oecd:ties:cbc:v20" ' +
    'xmlns:cty="urn:aeat:cbcdac4:ntnltypes:v20" xmlns:iso="urn:oecd:ties:isocbctypes:v11" xmlns:stf="urn:oecd:ties:cbcstf:v50"');
  return bonito(xml);
}

// Sangrado sencillo para que el XML se lea bien en pantalla.
function bonito(xml) {
  let nivel = 0;
  return xml.replace(/>\s*</g, '>\n<').split('\n').map(linea => {
    if (/^<\//.test(linea)) nivel--;
    const out = '  '.repeat(Math.max(nivel, 0)) + linea;
    if (/^<[^!?\/][^>]*[^\/]>$/.test(linea) && !/<\/[^>]+>$/.test(linea)) nivel++;
    return out;
  }).join('\n');
}

// Cambia PresentationType en un XML ya generado (el modo prueba siempre fuerza Simulation).
function fijarTipo(xml, tipo) {
  return xml.replace(/<npres:PresentationType>[^<]*<\/npres:PresentationType>/, `<npres:PresentationType>${tipo}</npres:PresentationType>`);
}

// Última barrera antes de enviar: lee el XML con el parser y exige un único
// PresentationType con el valor esperado. fijarTipo trabaja sobre texto y no basta.
function comprobarTipo(xml, esperado) {
  const fallo = msg => { throw Object.assign(new Error(msg + ' No se ha enviado nada. Vuelve a generar el XML.'), { codigo: 400 }); };
  if (/<!DOCTYPE/i.test(xml)) fallo('El XML lleva una declaración DOCTYPE, que no está permitida.');
  let nodos;
  try { nodos = [...new DOMParser({ onError: () => {} }).parseFromString(xml, 'text/xml').getElementsByTagNameNS('*', 'PresentationType')]; }
  catch (e) { fallo('No se ha podido leer el XML.'); }
  if (nodos.length !== 1 || nodos[0].textContent !== esperado) fallo(`El tipo de presentación del XML no es ${esperado}.`);
}

module.exports = { generarXml, fijarTipo, comprobarTipo, sinCiudad, limpiar, ROLE_A_REPORTING };
