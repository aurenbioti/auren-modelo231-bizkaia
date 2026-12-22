'use strict';
const { test, before } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const ExcelJS = require('exceljs');
const { leerExcel } = require('../lib/excel');
const { generarXml } = require('../lib/xml');
const { validar, validarModelo, reglasPeriodo, nifCorrecto } = require('../lib/validar');
const { clasificar } = require('../lib/estado-real');
const XLSX = path.join(__dirname, '..', 'docs', 'CbC_ejemplo_FICTICIO.xlsx');
let m;
before(async () => { m = await leerExcel(fs.readFileSync(XLSX)); });
const copia = f => { const c = structuredClone(m); f(c); return c; };

test('Excel ficticio: válido y con todas las entidades', async () => {
  assert.deepEqual(validarModelo(m), { errores: [], sinCiudad: [] });
  const xml = generarXml(m);
  assert.equal(xml.match(/<cbc:ConstEntities>/g).length, m.entidades.length);
  const v = await validar(xml);
  assert.ok(v.valido, JSON.stringify(v));
});

test('entidad sin jurisdicción, entidad sin país y jurisdicción sin país: error', () => {
  assert.match(validarModelo(copia(c => { c.entidades[1].pais = 'FR'; })).errores[0], /FILIAL UNO.*FR/);
  assert.match(validarModelo(copia(c => { c.entidades[1].pais = ''; })).errores[0], /no tiene país/);
  assert.match(validarModelo(copia(c => { c.jurisdicciones[1].pais = ''; })).errores[0], /jurisdicción 2/);
});

test('Excel con países no reconocidos: avisa y no hereda el anterior', async () => {
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(fs.readFileSync(XLSX));
  const ws = wb.worksheets.find(w => w.name.trim().toLowerCase() === 'cbc fiscal');
  let lista = false, n = 0;
  ws.eachRow(row => row.eachCell(c => {
    if (/^\s*lista\s+de/i.test(c.text)) lista = true;
    if (/portugal/i.test(c.text) && lista && c.text.trim().toUpperCase() === 'PORTUGAL') { c.value = 'Marruecos'; n++; }
    if (/PERU \(EUROS\)/.test(c.text)) { c.value = 'FILIAL MARRUECOS (EUROS)'; n++; }
  }));
  assert.ok(n >= 2, 'el ejemplo ya no tiene las celdas esperadas');
  const x = await leerExcel(Buffer.from(await wb.xlsx.writeBuffer()));
  assert.ok(x.avisos.some(a => /"Marruecos"/.test(a)));
  assert.ok(x.avisos.some(a => /MARRUECOS \(EUROS\)/.test(a)));
  assert.ok(x.entidades.some(e => e.pais === ''));
  assert.ok(validarModelo(x).errores.length);
});

test('entidad sin ciudad: se pregunta, y sin ciudad el XML sigue siendo válido', async () => {
  for (const dir of [{ ciudad: '' }, { ciudad: '-' }, { ciudad: '', calle: '', cp: '', domicilio: '' }]) {
    const c = copia(x => Object.assign(x.entidades[1], dir));
    assert.equal(validarModelo(c).sinCiudad.length, 1);
    const xml = generarXml(c), v = await validar(xml);
    assert.ok(v.valido, JSON.stringify(v)); assert.ok(!/City>-</.test(xml));
  }
  assert.match(validarModelo(copia(c => { c.declarante.ciudad = ''; })).errores[0], /declarante/);
});

test('Role no admitido: error', async () => {
  assert.ok(validarModelo(copia(c => { c.role = 'CBC-DAC4-99'; })).errores.length);
  assert.throws(() => generarXml(copia(c => { c.role = 'CBC-DAC4-5'; })));
  assert.equal((await validar(generarXml(m).replace('CBC-DAC4-1<', 'CBC-DAC4-99<'))).valido, false);
});

test('periodo', () => {
  const hoy = new Date(2026, 11, 22), p = (a, b, w) => reglasPeriodo(a, b, w, hoy);
  assert.deepEqual(p('2025-01-01', '2025-12-31'), { errores: [], avisos: [] });
  assert.match(p('2024-01-01', '2024-12-31').avisos[0], /venció el 2025-12-31/);
  assert.match(p('2026-01-01', '2026-12-31').errores[0], /no ha terminado/);
  assert.match(p('2025-02-30', '2025-12-31').errores[0], /no son válidas/);
  assert.match(p('2025-12-31', '2025-01-01').errores[0], /anterior/);
  assert.match(p('2025-04-01', '2025-12-31').errores[0], /doce meses/);
  assert.deepEqual(p('2025-04-01', '2025-12-31', true).errores, []);
});

test('dígito de control del NIF', async () => {
  for (const n of ['A12345674', '12345678Z', 'X1234567L', 'A58818501']) assert.equal(nifCorrecto(n), true, n);
  for (const n of ['A12345678', '12345678A']) assert.equal(nifCorrecto(n), false, n);
  assert.equal(nifCorrecto('K1234567A'), null);
  assert.ok((await validar(generarXml(m))).avisos.some(a => /A12345678/.test(a)));
});

test('respuestas dudosas: inciertas', () => {
  assert.equal(clasificar({ tipo: 'desconocido' }), 'incierto');
  assert.equal(clasificar({ tipo: 'SoapFault', codigo: 'env:Server' }), 'incierto');
  assert.equal(clasificar({ tipo: 'SoapFault', codigo: 'env:Client' }), 'rechazado');
  assert.equal(clasificar({ tipo: 'Receipt', resultado: '' }), 'incierto');
});
