'use strict';
// Crea docs/CbC_demo_ZUBIMAR_FICTICIO.xlsx: un grupo inventado con el formato de la plantilla "CbC report".
// Los NIF tienen mal el dígito de control a propósito, para que no coincidan con los de ninguna empresa.
// Trae dos huecos a propósito, que se corrigen en la demo: la plantilla de México y el domicilio de una filial.
// Uso: node dev/generar-excel-demo.js [salida.xlsx]
const path = require('path');
const ExcelJS = require('exceljs');
const SALIDA = process.argv[2] || path.join(__dirname, '..', 'docs', 'CbC_demo_ZUBIMAR_FICTICIO.xlsx');
const CAMBIO = 21.5;   // pesos por euro, inventado

const DIR = 'Muelle Imaginario 12, 48001 Bilbao';
// nombre, terceros, vinculadas, resultado, IS pagado, IS devengado, capital, reservas, plantilla, activos
const ES = [
  ['ZUBIMAR FICTICIA SA', 412350000, 58200000, 31480000, 6120000, -7240000, 60000000, 148300000, 685, 96400000],
  ['ZUBIMAR ASTILLEROS INVENTADOS SL', 268900000, 21750000, 18260000, 3910000, -4380000, 25000000, 41200000, 912, 124700000],
  ['ZUBIMAR LOGISTICA IMAGINARIA SL', 97400000, 34100000, 5120000, 1080000, -1190000, 8000000, 12650000, 274, 18900000],
  ['ZUBIMAR LAB DE MENTIRA SL', 3850000, 9600000, -1340000, 0, 310000, 3000000, -2150000, 58, 4300000],
];
const PT = ['ZUBIMAR PORTUGAL LDA', 46200000, 7300000, 2870000, 590000, -640000, 5000000, 6900000, 163, 9800000];
const FR = ['ZUBIMAR FRANCE SAS (EUROS)', 71500000, 11900000, 4350000, 1020000, -1110000, 7500000, 9400000, 201, 14200000];
const MX = [
  ['ZUBIMAR MEXICO SA DE CV (pesos)', 903000000, 64500000, 51600000, 14190000, -15480000, 107500000, 88150000, 236, 172000000],
  ['ZUBIMAR SERVICIOS MEXICO (pesos)', 0, 116100000, 6450000, 1935000, -1935000, 2150000, 10750000, 74, 4300000],
];
const ACT = ['Investigación y desarrollo', 'Titularidad o gestión de propiedad intelectual', 'Compras o suministros', 'Fabricación o producción',
  'Ventas, comercialización o distribución', 'Servicios de administración, gestión o apoyo', 'Prestación de servicios a entidades no asociadas',
  'Finanzas internas del Grupo', 'Servicios financieros regulados', 'Seguros', 'Titularidad de acciones u otros instrumentos representativos de capital', 'Sin actividad', 'Otra (2)'];
// país (solo en la primera), nombre, NIF, domicilio, actividades (posición en ACT)
const ENTIDADES = [
  ['ESPAÑA', 'ZUBIMAR FICTICIA SA', 'A00000001', DIR, [5, 10]],
  ['', 'ZUBIMAR ASTILLEROS INVENTADOS SL', 'B00000002', 'Dique Inexistente 3, 48920 Portugalete', [3, 4]],
  ['', 'ZUBIMAR LOGISTICA IMAGINARIA SL', 'B00000003', 'Avenida Quimera 45, 46001 Valencia', [6]],
  ['', 'ZUBIMAR LAB DE MENTIRA SL', 'B00000004', 'Calle Fantasia 8, 28001 Madrid', [0, 1]],
  ['PORTUGAL', 'ZUBIMAR PORTUGAL LDA', '500000001', 'Rua Imaginaria 21, 4000-001 Porto', [3]],
  ['FRANCIA', 'ZUBIMAR FRANCE SAS', '000000001', 'Quai Imaginaire 12, 44000 Nantes', [4]],
  ['MEXICO', 'ZUBIMAR MEXICO SA DE CV', 'XXX000000XX1', 'Calle Ficcion 100, 91700 Veracruz', [3, 4]],
  ['', 'ZUBIMAR SERVICIOS MEXICO', 'XXX000000XX2', '', [5]],
];

const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet('CbC fiscal', { views: [{ showGridLines: false }] });
const letra = c => ws.getColumn(c).letter;
[3, 3, 38, 36, 20, 38, 20, 18, 18, 18, 18, 18, 18, 18, 14, 20, 14, 18, 14, 14].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
const gris = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDDE6F5' } };
const cabecera = (r, valores) => valores.forEach(([c, v]) => {
  const x = ws.getCell(r, c); x.value = v; x.fill = gris; x.font = { bold: true }; x.alignment = { wrapText: true, vertical: 'middle' };
});

ws.getCell('C2').value = 'DATOS FICTICIOS PARA DEMOSTRACIÓN. Grupo, sociedades, NIF e importes inventados.';
ws.getCell('C2').font = { bold: true, color: { argb: 'FFB42318' } };
[[6, 'Periodo', 'Fecha inicio', new Date(Date.UTC(2025, 0, 1))], [7, '', 'Fecha fin', new Date(Date.UTC(2025, 11, 31))],
  [8, 'Entidad declarante', 'Razón social', 'ZUBIMAR FICTICIA SA'], [9, '', 'NIF', 'A-00000001'], [10, '', 'Domicilio', DIR],
  [11, 'Grupo multinacional', 'Nombre oficial del grupo', 'GRUPO ZUBIMAR FICTICIO'], [12, '', 'Entidad matriz', 'ZUBIMAR FICTICIA SA'],
  [13, 'Condición de presentación', 'Entidad matriz', null]].forEach(([r, a, b, c]) => {
  if (a) ws.getCell(r, 3).value = a; ws.getCell(r, 4).value = b; if (c) ws.getCell(r, 5).value = c;
  ws.getCell(r, 3).font = { bold: true }; if (c instanceof Date) ws.getCell(r, 5).numFmt = 'dd/mm/yyyy';
});

// --- Tabla por jurisdicción. COL: columna de cada dato (6 = total; 10 a 12 = desglose del IS, que la app no usa)
const COL = [4, 5, 7, 8, 9, 13, 14, 15, 16];
// La errata "jusrisdicción" es de la plantilla original. Bien escrita, lib/excel.js toma este título por la cabecera de la tabla.
ws.getCell('C15').value = 'Visión general del reparto de beneficios, impuestos y actividades económicas por jusrisdicción fiscal';
ws.getCell('C15').font = { bold: true, size: 12 };
cabecera(17, [[3, 'Jurisdicción fiscal'], [4, 'Ingresos'], [5, null], [6, null], [7, 'Beneficios/(pérdidas) antes de Impto. Sociedades'], [8, 'Impto. Sociedades (1) pagado'],
  [9, 'Impto. Sociedades (1) devengado'], [10, 'GIS 2025 CORRIENTE'], [11, 'GIS 2025 DIFERIDO'], [12, 'REGULARIZADOR IS 2024'], [13, 'Capital declarado'],
  [14, 'Rdos no distribuidos'], [15, 'Plantilla media'], [16, 'Activos tangibles distintos de tesorería e instrumentos equivalentes a tesorería']]);
cabecera(18, [[4, 'Terceros'], [5, 'Entidades Vinculadas'], [6, 'Total']]);
const datos = {};
const poner = (r, etiqueta, vals, f) => {   // vals: valores; f(c): fórmula opcional
  datos[r] = vals; ws.getCell(r, 3).value = etiqueta;
  COL.forEach((c, i) => { if (vals[i] !== null) ws.getCell(r, c).value = f ? { formula: f(letra(c)), result: vals[i] } : vals[i]; });
  ws.getCell(r, 6).value = { formula: `D${r}+E${r}`, result: vals[0] + vals[1] };
  ws.getCell(r, 10).value = { formula: `I${r}`, result: vals[4] };
  for (let c = 4; c <= 16; c++) ws.getCell(r, c).numFmt = '#,##0';
};
const suma = filas => COL.map((_, i) => filas.reduce((s, f) => s + f[i + 1], 0));
const negrita = r => { for (let c = 3; c <= 16; c++) ws.getCell(r, c).font = { bold: true }; };
ES.forEach((f, i) => poner(20 + i, f[0], f.slice(1)));
poner(24, 'GRUPO ZUBIMAR ESPAÑA', suma(ES), c => `SUM(${c}20:${c}23)`); negrita(24);
poner(26, PT[0], PT.slice(1)); negrita(26);
poner(27, FR[0], FR.slice(1)); negrita(27);
MX.forEach((f, i) => poner(29 + i, f[0], f.slice(1)));
poner(31, 'TOTAL (pesos)', suma(MX), c => `SUM(${c}29:${c}30)`);
ws.getCell('C32').value = 'Tipo de cambio medio 2025'; ws.getCell('D32').value = CAMBIO;
poner(33, 'ZUBIMAR MEXICO (EUROS)', suma(MX).map((v, i) => (i === 7 ? null : v / CAMBIO)), c => `${c}31/$D$32`); negrita(33);

// --- Entidades
ws.getCell('C36').value = 'Lista de todas las Entidades integrantes del grupo multinacional en cada agregación por jurisdicción fiscal';
ws.getCell('C36').font = { bold: true, size: 12 };
cabecera(37, [[3, 'Jurisdicción fiscal'], [4, 'Entidades integrantes residentes en la jurisdicción fiscal'], [5, null], [6, null],
  [7, 'Jurisdicción fiscal de constitución u organización, si es distinta de la de residencia'], [8, 'Principales actividades económicas']]);
cabecera(38, [[4, 'Razón Social'], [5, 'NIF'], [6, 'Domicilio'], ...ACT.map((a, i) => [8 + i, a])]);
ENTIDADES.forEach(([p, n, nif, dom, acts], i) => {
  const r = 39 + i;
  [p, n, nif, dom, 'N/A'].forEach((v, k) => { if (v) ws.getCell(r, 3 + k).value = v; });
  acts.forEach(a => { ws.getCell(r, 8 + a).value = 'X'; ws.getCell(r, 8 + a).alignment = { horizontal: 'center' }; });
});
ws.getCell('C49').value = 'Información adicional'; ws.getCell('C49').font = { bold: true };
ws.getCell('C50').value = 'Fuente de datos: Estados financieros individuales de cada una de las sociedades (datos inventados).';
ws.getCell('C51').value = 'Tipo de cambio medio anual euro/peso mexicano (2025) empleado: 21,50 (inventado)';

wb.xlsx.writeFile(SALIDA).then(() => console.log('Creado:', SALIDA));
