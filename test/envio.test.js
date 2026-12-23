'use strict';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const { Entorno } = require('../dev/ayuda-pruebas');
const { verificarFirma } = require('../lib/certificado');
let e;
before(async () => { e = new Entorno(18301); await e.mock({ MOCK_PERMITIR_NORMAL: '1' }); await e.app(); });
after(() => e.cerrar());
beforeEach(() => e.limpiarEstado());
const TIPO = '<npres:PresentationType>Simulation</npres:PresentationType>';
const NORMAL = '<npres:PresentationType>Normal</npres:PresentationType>';

test('modo prueba: el XML normal se envía como Simulation', async () => {
  const r = await e.firmarYEnviar(await e.xml());
  assert.equal(r.envio.resultado.resultado, 'Accepted');
  assert.ok(r.recibido.includes(TIPO));
  assert.deepEqual(r.firma.avisos, []);
});

test('modo prueba: un Normal escrito a mano se fuerza a Simulation', async () => {
  const r = await e.firmarYEnviar((await e.xml()).replace(TIPO, NORMAL));
  assert.ok(r.recibido.includes(TIPO) && !r.recibido.includes(NORMAL));
});

test('modo prueba: ninguna variante manipulada llega a la DFB', async () => {
  const xml = await e.xml();
  const variantes = {
    espacio: xml.replace(TIPO, '<npres:PresentationType >Normal</npres:PresentationType>'),
    comentario: xml.replace(TIPO, `<!-- ${TIPO} --><npres:PresentationType >Normal</npres:PresentationType>`),
    comentarioFuera: xml.replace(TIPO, '<npres:PresentationType >Normal</npres:PresentationType>').replace('<npres:PresentationHeader>', `<!--${TIPO.replace('>S', '> S')}--><npres:PresentationHeader>`),
    prefijo: xml.replace(TIPO, '<z:PresentationType xmlns:z="urn:aeat:cbcdac4:present:v20">Normal</z:PresentationType>'),
    doble: xml.replace(TIPO, TIPO + '<npres:PresentationType >Normal</npres:PresentationType>'),
    cdata: xml.replace(TIPO, '<npres:PresentationType><![CDATA[Normal]]></npres:PresentationType>'),
    doctype: xml.replace('?>', '?><!DOCTYPE x>'),
  };
  for (const [n, x] of Object.entries(variantes)) {
    const r = await e.firmarYEnviar(x);
    assert.equal(r.recibido, null, n);
    assert.ok(!r.envio.enviado, n);
  }
});

test('modo prueba: pedir modo Normal da 403', async () => {
  const r = await e.firmarYEnviar(await e.xml(), 'Normal');
  assert.equal(r.envio.estado, 403); assert.equal(r.recibido, null);
});

test('simulación cortada: se puede repetir', async () => {
  await e.mock({ MOCK_CORTAR: '1' });
  const xml = await e.xml();
  for (let i = 0; i < 2; i++) assert.equal((await e.firmarYEnviar(xml)).envio.estado, 502);
});

test('envío real', async t => {
  await e.app({ PERMITIR_NORMAL: '1' });
  const real = async () => e.firmarYEnviar(await e.xml(), 'Normal');
  const lista = async () => (await (await fetch(`http://localhost:${e.puerto}/api/config`)).json()).enviosReales;
  const CLAVE = 'A12345678_2025';

  await t.test('aceptado: copia firmada fiel y no permite otro ni desbloquear', async () => {
    e.limpiarEstado(); await e.mock({ MOCK_PERMITIR_NORMAL: '1' });
    const r = await real();
    assert.equal(r.envio.estadoReal, 'aceptado');
    const f = fs.readdirSync(e.salidas).find(x => x.endsWith('_REAL_firmado.xml'));
    const firmado = fs.readFileSync(path.join(e.salidas, f), 'utf8');
    assert.ok(firmado.includes(NORMAL) && r.recibido.includes(NORMAL));
    assert.ok(verificarFirma(firmado, fs.readFileSync(path.join(e.dir, 'cliente.crt'), 'utf8')));
    const segundo = await real();
    assert.equal(segundo.envio.estado, 409); assert.equal(segundo.recibido, null);
    assert.equal((await e.post('/api/desbloquear', { clave: CLAVE, confirmo: true })).estado, 409);
  });

  await t.test('parcial: no permite otro', async () => {
    e.limpiarEstado(); await e.mock({ MOCK_PERMITIR_NORMAL: '1', MOCK_RESULT: 'Partially accepted' });
    assert.equal((await real()).envio.estadoReal, 'parcial');
    assert.equal((await real()).envio.estado, 409);
  });

  for (const [n, env] of [['rechazado', { MOCK_PERMITIR_NORMAL: '1', MOCK_RESULT: 'Rejected' }], ['SoapFault Client', { MOCK_RESULT: 'Fault' }]]) {
    await t.test(`${n}: permite reintentar`, async () => {
      e.limpiarEstado(); await e.mock(env);
      assert.equal((await real()).envio.estadoReal, 'rechazado');
      assert.equal((await real()).envio.estadoReal, 'rechazado');
    });
  }

  await t.test('sin conexión: permite reintentar', async () => {
    e.limpiarEstado(); await e.pararMock();
    for (let i = 0; i < 2; i++) { const r = await real(); assert.equal(r.envio.estado, 502); assert.equal(r.envio.incierto, false); }
  });

  for (const corte of ['1', 'medias']) {
    await t.test(`corte (${corte}): bloquea, aguanta el reinicio y se desbloquea con confirmación`, async () => {
      e.limpiarEstado(); await e.mock({ MOCK_CORTAR: corte });
      const r = await real();
      assert.equal(r.envio.estado, 502); assert.equal(r.envio.incierto, true);
      await e.mock({ MOCK_PERMITIR_NORMAL: '1' });
      assert.equal((await real()).envio.estado, 409);
      await e.app({ PERMITIR_NORMAL: '1' });
      const b = await real();
      assert.equal(b.envio.estado, 409); assert.equal(b.recibido, null);
      assert.equal((await lista())[0].desbloqueable, true);
      assert.equal((await e.post('/api/desbloquear', { clave: CLAVE })).estado, 400);
      assert.equal((await e.post('/api/desbloquear', { clave: '../x', confirmo: true })).estado, 404);
      assert.equal((await e.post('/api/desbloquear', { clave: CLAVE, confirmo: true })).estado, 200);
      assert.equal((await real()).envio.estadoReal, 'aceptado');
    });
  }

  await t.test('registro dañado: bloquea', async () => {
    e.limpiarEstado(); fs.writeFileSync(path.join(e.salidas, `estado-real_${CLAVE}.json`), '{roto');
    assert.equal((await real()).envio.estado, 409);
  });
});
