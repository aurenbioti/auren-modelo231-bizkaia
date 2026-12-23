'use strict';
// Lee la plantilla Excel "CbC report" (hoja "CbC fiscal") y la convierte en el
// modelo de datos de la app. El modelo se revisa y edita después en pantalla.

const ExcelJS = require('exceljs');

const PAISES = {
  'ESPAÑA': 'ES', 'ESPANA': 'ES', 'SPAIN': 'ES',
  'PORTUGAL': 'PT', 'PERU': 'PE', 'PERÚ': 'PE', 'FRANCIA': 'FR', 'FRANCE': 'FR',
  'ITALIA': 'IT', 'ALEMANIA': 'DE', 'REINO UNIDO': 'GB', 'MEXICO': 'MX', 'MÉXICO': 'MX',
  'COLOMBIA': 'CO', 'ARGENTINA': 'AR', 'CHILE': 'CL', 'ANDORRA': 'AD', 'MALTA': 'MT',
  'BELGICA': 'BE', 'BÉLGICA': 'BE', 'PAISES BAJOS': 'NL', 'PAÍSES BAJOS': 'NL',
  'IRLANDA': 'IE', 'LUXEMBURGO': 'LU', 'ESTADOS UNIDOS': 'US', 'BRASIL': 'BR',
};

// Columnas de actividades de la plantilla (H..T), en el orden de los códigos OCDE.
const ACTIVIDADES = [
  ['CBC501', 'Investigación y desarrollo'],
  ['CBC502', 'Titularidad o gestión de propiedad intelectual'],
  ['CBC503', 'Compras o suministros'],
  ['CBC504', 'Fabricación o producción'],
  ['CBC505', 'Ventas, comercialización o distribución'],
  ['CBC506', 'Servicios de administración, gestión o apoyo'],
  ['CBC507', 'Prestación de servicios a entidades no asociadas'],
  ['CBC508', 'Finanzas internas del Grupo'],
  ['CBC509', 'Servicios financieros regulados'],
  ['CBC510', 'Seguros'],
  ['CBC511', 'Titularidad de acciones u otros instrumentos de capital'],
  ['CBC512', 'Sin actividad'],
  ['CBC513', 'Otra'],
];

function valor(cell) {
  let v = cell ? cell.value : null;
  if (v && typeof v === 'object') {
    if (v instanceof Date) return v;
    if ('result' in v) v = v.result;            // fórmula: valor calculado guardado
    else if ('richText' in v) v = v.richText.map(t => t.text).join('');
    else if ('text' in v) v = v.text;
    else if ('error' in v) v = null;
  }
  if (v && typeof v === 'object' && 'error' in v) return null;
  return v;
}

function texto(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  return String(v).replace(/\s+/g, ' ').trim();
}

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function fecha(v) {
  if (v instanceof Date) {
    const d = new Date(v.getTime() - v.getTimezoneOffset() * 60000);
    return d.toISOString().slice(0, 10);
  }
  const s = texto(v);
  const m = s.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return s;
}

function codigoPais(nombre) {
  const n = texto(nombre).toUpperCase();
  if (!n) return '';
  if (/^[A-Z]{2}$/.test(n)) return n;
  for (const [k, v] of Object.entries(PAISES)) if (n.includes(k)) return v;
  return '';
}

// Separa calle, código postal y ciudad de una dirección libre (aproximado; editable).
function partirDireccion(dir) {
  const d = texto(dir);
  let m = d.match(/^(.*?)[,\s]*\b(\d{4}-\d{3}|\d{5})\b\s*,?\s*([^,]+?)\s*$/);
  if (m) {
    let ciudad = m[3].replace(/\(.*?\)/g, '').trim() || m[3].trim();
    return { calle: m[1].replace(/[,\s]+$/, ''), cp: m[2], ciudad };
  }
  m = d.match(/^(.*)\(([^)]+)\)\s*$/);
  if (m) return { calle: m[1].replace(/[,\s-]+$/, ''), cp: '', ciudad: m[2].trim() };
  const partes = d.split(',');
  return { calle: partes.slice(0, -1).join(',').trim(), cp: '', ciudad: (partes.pop() || '').trim() };
}

function nifLimpio(v) {
  return texto(v).replace(/[\s\-.]/g, '').toUpperCase();
}

async function leerExcel(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const avisos = [];

  let ws = wb.worksheets.find(w => w.name.trim().toLowerCase() === 'cbc fiscal');
  if (!ws) {
    ws = wb.worksheets[wb.worksheets.length - 1];
    avisos.push(`No hay hoja "CbC fiscal"; se ha leído la hoja "${ws.name}".`);
  }

  // Índice de celdas de texto para localizar etiquetas.
  const filas = [];
  ws.eachRow({ includeEmpty: true }, (row, r) => {
    const f = [];
    for (let c = 1; c <= Math.max(ws.columnCount, 20); c++) f[c] = valor(row.getCell(c));
    filas[r] = f;
  });
  const buscar = (re, desde = 1) => {
    for (let r = desde; r < filas.length; r++) {
      const f = filas[r]; if (!f) continue;
      for (let c = 1; c < f.length; c++) if (typeof f[c] === 'string' && re.test(f[c])) return { r, c };
    }
    return null;
  };
  const derecha = (pos) => {
    if (!pos) return null;
    const f = filas[pos.r];
    for (let c = pos.c + 1; c < f.length; c++) if (f[c] !== null && f[c] !== undefined && f[c] !== '') return f[c];
    return null;
  };

  const modelo = {
    periodo: {
      inicio: fecha(derecha(buscar(/fecha\s*inicio/i))),
      fin: fecha(derecha(buscar(/fecha\s*fin/i))),
    },
    declarante: {},
    grupo: {},
    role: 'CBC-DAC4-1',
    contacto: '',
    jurisdicciones: [],
    filasResumen: [],
    entidades: [],
    infoAdicional: [],
    invertirSignoDevengado: true,
    avisos,
  };

  const posDecl = buscar(/entidad\s*declarante/i);
  const posRazon = buscar(/raz[oó]n\s*social/i, posDecl ? posDecl.r : 1);
  modelo.declarante.nombre = texto(derecha(posRazon));
  modelo.declarante.nif = nifLimpio(derecha(buscar(/^\s*NIF\s*$/i, posRazon ? posRazon.r : 1)));
  modelo.declarante.domicilio = texto(derecha(buscar(/^\s*domicilio\s*$/i, posRazon ? posRazon.r : 1)));
  Object.assign(modelo.declarante, partirDireccion(modelo.declarante.domicilio), { pais: 'ES' });
  modelo.grupo.nombre = texto(derecha(buscar(/nombre\s*oficial\s*del\s*grupo/i)));
  modelo.grupo.matriz = texto(derecha(buscar(/^\s*entidad\s*matriz\s*$/i, posRazon ? posRazon.r : 1)));

  const cond = texto(derecha(buscar(/condici[oó]n\s*de\s*presentaci/i)) || '').toLowerCase();
  if (cond.includes('subrogad')) modelo.role = 'CBC-DAC4-2';
  else if (cond.includes('constitutiva')) { modelo.role = 'CBC-DAC4-8'; avisos.push('Condición "entidad constitutiva": revisa el Role exacto (CBC-DAC4-8 a 15).'); }
  else if (!cond.includes('matriz')) avisos.push('No se ha encontrado la condición de presentación; se asume Matriz (CBC-DAC4-1).');

  // --- Resumen por jurisdicción ---
  const posCab = buscar(/jurisdicci[oó]n\s*fiscal/i, posRazon ? posRazon.r : 1);
  const posLista = buscar(/^\s*lista\s+de/i);
  if (posCab) {
    const cab = filas[posCab.r], sub = filas[posCab.r + 1] || [];
    const col = {};
    for (let c = 1; c < cab.length; c++) {
      const t = texto(cab[c]).toLowerCase();
      if (/^ingresos/.test(t)) {
        for (let k = c; k < c + 4; k++) {
          const s = texto(sub[k]).toLowerCase();
          if (s.startsWith('terceros')) col.terceros = k;
          else if (s.includes('vinculad')) col.vinculadas = k;
          else if (s.startsWith('total')) col.total = k;
        }
      } else if (t.startsWith('beneficios')) col.resultado = c;
      else if (t.includes('pagado')) col.pagado = c;
      else if (t.includes('devengado')) col.devengado = c;
      else if (t.startsWith('capital')) col.capital = c;
      else if (t.includes('no distribuidos')) col.reservas = c;
      else if (t.includes('plantilla') || t.includes('trabajadores')) col.plantilla = c;
      else if (t.startsWith('activos tangibles')) col.activos = c;
    }
    const faltan = ['terceros', 'vinculadas', 'total', 'resultado', 'pagado', 'devengado', 'capital', 'reservas', 'plantilla', 'activos'].filter(k => !col[k]);
    if (faltan.length) avisos.push('Columnas no encontradas en el Excel: ' + faltan.join(', '));

    const fin = posLista ? posLista.r : filas.length;
    for (let r = posCab.r + 2; r < fin; r++) {
      const f = filas[r]; if (!f) continue;
      const etiqueta = texto(f[posCab.c]);
      if (!etiqueta) continue;
      const fila = { fila: r, etiqueta };
      for (const [k, c] of Object.entries(col)) fila[k] = num(f[c]);
      // ¿Es la fila total de una jurisdicción? (propuesta editable en pantalla)
      const up = etiqueta.toUpperCase();
      let pais = '';
      if (/^GRUPO\b.*ESPA[NÑ]A/.test(up)) pais = 'ES';
      else if (/\(\s*EUROS?\s*\)/.test(up)) pais = codigoPais(up);
      else if (/PORTUGAL/.test(up) && !/\(/.test(up)) pais = 'PT';
      if (!pais && /\(\s*EUROS?\s*\)/.test(up)) avisos.push(`Fila ${r} (${etiqueta}): no se reconoce el país y no se ha importado. Añade la jurisdicción a mano.`);
      fila.pais = pais;
      modelo.filasResumen.push(fila);
    }
    for (const f of modelo.filasResumen.filter(x => x.pais)) {
      modelo.jurisdicciones.push(aJurisdiccion(f, modelo.invertirSignoDevengado, avisos));
    }
  } else {
    avisos.push('No se ha encontrado la tabla de reparto por jurisdicción.');
  }

  // --- Lista de entidades ---
  if (posLista) {
    const posCabEnt = buscar(/raz[oó]n\s*social/i, posLista.r);
    const r0 = posCabEnt ? posCabEnt.r + 1 : posLista.r + 3;
    const cNombre = posCabEnt ? posCabEnt.c : 4;
    const cPais = cNombre - 1, cNif = cNombre + 1, cDom = cNombre + 2, cConst = cNombre + 3, cAct = cNombre + 4;
    let paisActual = '';
    for (let r = r0; r < filas.length; r++) {
      const f = filas[r]; if (!f) continue;
      if (/informaci[oó]n\s*adicional/i.test(texto(f[cPais]) + texto(f[cNombre]))) break;
      const textoPais = texto(f[cPais]);
      if (textoPais) {
        // Si no se reconoce, se deja vacío: heredar el país anterior sería un error silencioso.
        paisActual = codigoPais(textoPais);
        if (!paisActual) avisos.push(`Fila ${r}: no se reconoce el país "${textoPais}". Elige el país de sus entidades en la tabla.`);
      }
      const nombre = texto(f[cNombre]);
      if (!nombre) continue;
      const acts = [];
      ACTIVIDADES.forEach(([cod], i) => { if (texto(f[cAct + i])) acts.push(cod); });
      const constit = texto(f[cConst]);
      const e = {
        pais: paisActual,
        nombre,
        nif: nifLimpio(f[cNif]),
        domicilio: texto(f[cDom]),
        paisConstitucion: /^(n\/?a|)$/i.test(constit) ? '' : (codigoPais(constit) || constit),
        actividades: acts,
        rol: '',
      };
      Object.assign(e, partirDireccion(e.domicilio));
      modelo.entidades.push(e);
    }
  } else {
    avisos.push('No se ha encontrado la lista de entidades integrantes.');
  }

  // Rol de la entidad matriz / declarante dentro de la lista.
  for (const e of modelo.entidades) {
    if (e.nif && e.nif === modelo.declarante.nif) e.rol = modelo.role === 'CBC-DAC4-1' ? 'CBC803' : 'CBC802';
  }

  // --- Información adicional ---
  const posInfo = buscar(/^\s*informaci[oó]n\s*adicional\s*$/i);
  if (posInfo) {
    const lineas = [];
    for (let r = posInfo.r + 1; r < filas.length; r++) {
      const t = texto(filas[r] && filas[r][posInfo.c]);
      if (t) lineas.push(t);
    }
    if (lineas.length) modelo.infoAdicional.push({ idioma: 'ES', texto: lineas.join(' ') });
  }

  return modelo;
}

function redondear(n) { return n === null || n === undefined ? 0 : Math.round(n); }

function aJurisdiccion(f, invertir, avisos) {
  const j = {
    pais: f.pais,
    origen: `fila ${f.fila}: ${f.etiqueta}`,
    terceros: redondear(f.terceros),
    vinculadas: redondear(f.vinculadas),
    total: redondear(f.total),
    resultado: redondear(f.resultado),
    pagado: redondear(f.pagado),
    devengado: redondear(invertir && f.devengado !== null ? -f.devengado : f.devengado),
    capital: redondear(f.capital),
    reservas: redondear(f.reservas),
    plantilla: redondear(f.plantilla),
    activos: redondear(f.activos),
  };
  // Diferencias de 1 € vienen de redondear cada importe por separado: se ajustan sin avisar.
  const sumaBruta = (f.terceros || 0) + (f.vinculadas || 0);
  if (j.total !== j.terceros + j.vinculadas && Math.abs((f.total || 0) - sumaBruta) <= 1) {
    j.total = j.terceros + j.vinculadas;
  } else if (j.total !== j.terceros + j.vinculadas) {
    avisos.push(`${f.pais} (${f.etiqueta}): el total de ingresos del Excel (${j.total.toLocaleString('es-ES')}) no es terceros + vinculadas (${(j.terceros + j.vinculadas).toLocaleString('es-ES')}). Se ha puesto la suma; revísalo.`);
    j.total = j.terceros + j.vinculadas;
  }
  if (f.plantilla === null) avisos.push(`${f.pais} (${f.etiqueta}): la plantilla media está vacía en el Excel; se ha puesto 0.`);
  return j;
}

module.exports = { leerExcel, ACTIVIDADES, codigoPais, partirDireccion };
