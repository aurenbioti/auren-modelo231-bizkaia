'use strict';
// Regenera docs/demo-modelo231.mp4: maneja la app en Chrome con el Excel ficticio y graba pantalla, subtítulos y voz.
// Todo va contra el mock, en una carpeta temporal, en puertos propios y sin envíos reales: no usa la app que esté abierta.
// Requisitos: Windows (voz de SAPI), Chrome, ffmpeg en el PATH y Node 22 o superior.
// Uso: node dev/grabar-video.js [salida.mp4]
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { spawn, spawnSync } = require('child_process');
const forge = require('node-forge');
const RAIZ = path.join(__dirname, '..');
const SALIDA = path.resolve(process.argv[2] || path.join(RAIZ, 'docs', 'demo-modelo231.mp4'));
const EXCEL = path.join(RAIZ, 'docs', 'CbC_demo_ZUBIMAR_FICTICIO.xlsx');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PUERTO = 18601, PUERTO_MOCK = 19601, FPS = 30, ANCHO = 1440, ALTO = 810;
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'video231-'));
const espera = ms => new Promise(r => setTimeout(r, ms));
const procesos = [];

// ---------- Guion: texto del subtítulo, acciones y, si hace falta, texto distinto para la voz ----------
const GUION = [
  { t: 'Demostración de la aplicación para presentar el Modelo 231 en la Hacienda Foral de Bizkaia. Todos los datos son inventados, y las respuestas las da un servidor de pruebas.',
    a: async v => v.cartel('Modelo 231 · Bizkaia', ['Informe país por país', 'Demostración de la aplicación']) },
  { t: 'La aplicación se abre en el navegador y funciona en tu propio equipo. Arriba se ve el modo de envío elegido. Al abrir, siempre es el de prueba, que no registra nada ante Hacienda.',
    a: async v => { await v.cartel(null); await v.pausa(1); await v.mover('#chipModo'); } },
  { t: 'Paso 1. Elegimos el Excel del informe país por país y pulsamos Importar. El grupo Zubimar es ficticio: cuatro países y ocho sociedades.',
    a: async v => { await v.mover('#fExcel', 60); await v.fichero('#fExcel', EXCEL); await v.pausa(1); await v.clic('#bExcel'); await v.hasta(`document.querySelector('#avisosExcel').textContent.includes('Importado: 4 jurisdicciones y 8 entidades')`); } },
  { t: 'La aplicación carga los datos y avisa de lo que hay que revisar. Aquí, falta la plantilla de México.',
    a: async v => v.mover('#avisosExcel li') },
  { t: 'Revisamos el periodo, el declarante y la condición, que debe coincidir con la comunicación previa. Y añadimos un contacto.',
    a: async v => { await v.ver('#pIni', 150); await v.mover('#pIni'); await v.mover('#dNombre'); await v.mover('#role'); await v.escribir('#contacto', 'fiscal@zubimar.example'); } },
  { t: 'En el reparto por país, escribimos la plantilla media de México directamente en la tabla: 310 personas.',
    a: async v => { await v.ver('#tJur', 200); await v.escribir('#tJur tbody tr:nth-child(4) input[data-c=plantilla]', '310'); } },
  { t: 'Debajo están las sociedades del grupo, con su domicilio, su función y sus actividades. La última no trae domicilio en el Excel.',
    a: async v => { await v.ver('#tEnt', 130); await v.mover('#tEnt tbody tr:nth-child(1) select[data-c=rol]'); await v.mover('#tEnt tbody tr:nth-child(8) input[data-c=ciudad]'); } },
  { t: 'Paso 2. Al generar el XML, la aplicación detecta que falta la ciudad y pregunta qué hacer. Elegimos volver y completarla.',
    a: async v => { await v.ver('#bGenerar', 160); await v.clic('#bGenerar'); await v.hasta(`!!document.querySelector('#bCompletar')`); await v.pausa(3); await v.clic('#bCompletar'); } },
  { t: 'Nos lleva a la casilla vacía. Escribimos la ciudad, y también la calle y el código postal.',
    a: async v => { const f = '#tEnt tbody tr:nth-child(8) input[data-c='; await v.escribir(f + 'ciudad]', 'Veracruz'); await v.escribir(f + 'calle]', 'Calle Ficcion 102'); await v.escribir(f + 'cp]', '91700'); } },
  { t: 'Volvemos a generar. Ahora el XML es válido e incluye los cuatro países y las ocho sociedades. El aviso del NIF aparece porque los datos son inventados.',
    a: async v => { await v.ver('#bGenerar', 160); await v.clic('#bGenerar'); await v.hasta(`document.querySelector('#resValid .ok')?.textContent.includes('4 jurisdicciones y 8 entidades')`); await v.pausa(2); await v.mover('#resValid li'); } },
  { t: 'Paso 3. Cargamos el certificado con su contraseña. Se queda solo en la memoria del equipo. Comprobamos el titular y la validez.',
    a: async v => { await v.ver('#fPfx', 190); await v.mover('#fPfx', 60); await v.fichero('#fPfx', path.join(T, 'certificado-demo.pfx')); await v.escribir('#pPfx', 'prueba'); await v.clic('#bCert'); await v.hasta(`!!document.querySelector('#infoCert .caja')`); await v.pausa(1); await v.mover('#infoCert span'); } },
  { t: 'Al firmar, se guarda una copia firmada del XML. Todavía no se ha enviado nada.',
    a: async v => { await v.clic('#bFirmar'); await v.hasta(`!!document.querySelector('#resFirma .ok')`); } },
  { t: 'Paso 4. Con la opción Prueba marcada, pulsamos Enviar. En esta demostración responde el servidor de pruebas, no la Diputación.',
    a: async v => { await v.ver('#bEnviar', 160); await v.mover('input[value=Simulation]'); await v.pausa(2.5); await v.clic('#bEnviar'); await v.hasta(`document.querySelector('#resEnvio .resultado')?.textContent.includes('Aceptada (simulación')`); } },
  { t: 'La simulación sale aceptada. Si hubiera errores, aparecerían aquí, registro por registro. La petición y la respuesta quedan guardadas.',
    a: async v => { await v.ver('#resEnvio', 230); await v.mover('#resEnvio .resultado'); await v.pausa(3); await v.mover('#resEnvio .leyenda'); } },
  { t: 'La presentación real está desactivada por defecto. Se habilita con el arranque real, y además hay que marcarla en el paso 4. Solo debe hacerse con la simulación aceptada por la Diputación y la autorización expresa de la empresa.',
    a: async v => v.cartel('Antes de la presentación real', ['1. Simulación aceptada por la Diputación', '2. Comunicación previa presentada, con la misma condición', '3. Autorización expresa de la empresa']) },
];

// ---------- Preparación: certificados, voz, mock y copia de la app ----------
function certificados() {
  const crear = (nombre, sujeto, ext) => {
    const k = forge.pki.rsa.generateKeyPair(2048), c = forge.pki.createCertificate();
    c.publicKey = k.publicKey; c.serialNumber = '01' + Date.now();
    c.validity.notBefore = new Date(Date.now() - 864e5); c.validity.notAfter = new Date(Date.now() + 365 * 864e5);
    c.setSubject(sujeto); c.setIssuer(sujeto); if (ext) c.setExtensions(ext);
    c.sign(k.privateKey, forge.md.sha256.create());
    fs.writeFileSync(path.join(T, nombre + '.key'), forge.pki.privateKeyToPem(k.privateKey));
    fs.writeFileSync(path.join(T, nombre + '.crt'), forge.pki.certificateToPem(c));
    return { k, c };
  };
  crear('servidor', [{ name: 'commonName', value: 'localhost' }], [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }] }]);
  const { k, c } = crear('cliente', [{ name: 'commonName', value: 'APODERADO DE PRUEBA' }, { name: 'organizationName', value: 'ZUBIMAR FICTICIA SA' },
    { type: '2.5.4.5', value: 'IDCES-00000000X' }, { type: '2.5.4.97', value: 'VATES-A00000001' }]);
  fs.writeFileSync(path.join(T, 'certificado-demo.pfx'), Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(k.privateKey, [c], 'prueba')).getBytes(), 'binary'));
}

function locutar() {
  fs.writeFileSync(path.join(T, 'textos.json'), JSON.stringify(GUION.map(e => (e.voz || e.t).replace(/XML/g, 'equis eme ele').replace(/NIF/g, 'nif'))));
  fs.writeFileSync(path.join(T, 'voz.ps1'), `
Add-Type -AssemblyName System.Speech
$d = $PSScriptRoot
$textos = [IO.File]::ReadAllText("$d\\textos.json", [Text.Encoding]::UTF8) | ConvertFrom-Json
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.SelectVoiceByHints('Female', 'Adult', 0, [Globalization.CultureInfo]'es-ES')
for ($i = 0; $i -lt $textos.Count; $i++) { $s.SetOutputToWaveFile("$d\\voz$i.wav"); $s.Speak($textos[$i]) }
$s.Dispose()`);
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(T, 'voz.ps1')], { encoding: 'utf8' });
  if (r.status) throw new Error('Voz: ' + r.stderr);
  return GUION.map((_, i) => {
    const d = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(T, `voz${i}.wav`)], { encoding: 'utf8' }).stdout);
    if (!(d > 1)) throw new Error('No se ha generado la voz ' + i);
    return d;
  });
}

function arrancar(fichero, env, listo) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [fichero], { env: { ...process.env, PERMITIR_NORMAL: '', ...env } });
    procesos.push(p); let s = '';
    const ver = d => { s += d; if (s.includes(listo)) resolve(p); };
    p.stdout.on('data', ver); p.stderr.on('data', ver); p.on('exit', c => reject(new Error(`${fichero} ha terminado (${c}): ${s}`)));
  });
}

async function chrome() {
  const perfil = path.join(T, 'perfil');
  const p = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${perfil}`, '--lang=es', '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  procesos.push(p);
  const f = path.join(perfil, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !(fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes('\n')); i++) await espera(100);
  const puerto = fs.readFileSync(f, 'utf8').split('\n')[0];
  const pag = (await (await fetch(`http://127.0.0.1:${puerto}/json`)).json()).find(x => x.type === 'page');
  const ws = new WebSocket(pag.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map(); const errores = [];
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.method === 'Runtime.exceptionThrown') errores.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    const q = pend.get(d.id); if (!q) return; pend.delete(d.id); d.error ? q.j(new Error(d.error.message)) : q.r(d.result);
  };
  const cdp = (method, params = {}) => new Promise((r, j) => { pend.set(++id, { r, j }); ws.send(JSON.stringify({ id, method, params })); });
  return { cdp, errores };
}

// ---------- Vídeo: cada fotograma se captura y se repite los que haga falta, así el ritmo no depende del equipo ----------
class Video {
  constructor(cdp) {
    this.cdp = cdp; this.n = 0; this.x = 700; this.y = 380;
    this.ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-', '-vf', 'scale=1920:1080:out_range=tv,format=yuv420p',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', path.join(T, 'imagen.mp4')], { stdio: ['pipe', 'inherit', 'inherit'] });
    this.fin = new Promise((r, j) => this.ff.on('exit', c => (c ? j(new Error('ffmpeg ' + c)) : r())));
  }
  async js(e) {
    const r = await this.cdp('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(e + ' -> ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  async foto(veces = 1) {
    const b = Buffer.from((await this.cdp('Page.captureScreenshot', { format: 'jpeg', quality: 95 })).data, 'base64');
    for (let i = 0; i < veces; i++) if (!this.ff.stdin.write(b)) await new Promise(r => this.ff.stdin.once('drain', r));
    this.n += veces;
  }
  pausa(s) { return this.foto(Math.max(1, Math.round(s * FPS))); }
  async montar() {
    await this.js(`(() => {
      const d = document.createElement('div'); d.innerHTML = \`<style>
        #vCartel{position:fixed;inset:0;background:#18233d;color:#fff;display:none;z-index:90;text-align:center;padding-top:265px}
        #vCartel h1{font-size:42px;margin:0 0 18px}#vCartel p{font-size:21px;margin:9px;color:#d5dcec}
        #vSub{position:fixed;left:0;right:0;bottom:0;background:rgba(24,31,46,.97);color:#fff;font-size:20px;line-height:1.4;font-weight:600;text-align:center;padding:16px 90px;z-index:100;text-wrap:balance}
        #vDemo{position:fixed;right:16px;top:60px;background:#9a6700;color:#fff;font-size:13px;font-weight:600;padding:4px 12px;border-radius:99px;z-index:95}
        #vCur{position:fixed;left:0;top:0;z-index:99;filter:drop-shadow(0 1px 1px #fff)}
        #vCartel,#vSub,#vDemo,#vCur{pointer-events:none} main{padding-bottom:420px!important} *{caret-color:transparent}</style>
        <div id="vCartel"></div><div id="vSub"></div><div id="vDemo">DEMO · datos ficticios · servidor de pruebas</div>
        <svg id="vCur" width="22" height="28" viewBox="0 0 22 28"><path d="M1 1v21l5-5 4 9 4-2-4-8h7z" fill="#111" stroke="#fff" stroke-width="1.3"/></svg>\`;
      document.body.append(d);
      window.vCur = (x, y) => { document.querySelector('#vCur').style.transform = 'translate(' + x + 'px,' + y + 'px)'; }; vCur(${this.x}, ${this.y});
    })()`);
  }
  subtitulo(t) { return this.js(`document.querySelector('#vSub').textContent = ${JSON.stringify(t)}`); }
  cartel(titulo, lineas = []) {
    return this.js(`(() => { const c = document.querySelector('#vCartel'); c.style.display = ${titulo ? "'block'" : "'none'"}; document.querySelector('#vCur').style.display = ${titulo ? "'none'" : "''"};
      c.innerHTML = ${JSON.stringify(titulo ? `<h1>${titulo}</h1>` + lineas.map(l => `<p>${l}</p>`).join('') : '')}; })()`);
  }
  async ver(sel, arriba) {   // desplaza la página hasta dejar el elemento a "arriba" píxeles del borde
    const [de, a] = await this.js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return [scrollY, Math.max(0, Math.min(document.documentElement.scrollHeight - innerHeight, scrollY + e.getBoundingClientRect().top - ${arriba}))]; })()`);
    if (Math.abs(a - de) < 3) return;
    for (let i = 1; i <= 24; i++) { const k = i / 24, s = k * k * (3 - 2 * k); await this.js(`scrollTo(0, ${de + (a - de) * s})`); await this.foto(); }
  }
  async mover(sel, dx) {
    const r = await this.js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()`);
    const x = r[0] + (dx ?? Math.min(r[2] / 2, 260)), y = r[1] + r[3] / 2, x0 = this.x, y0 = this.y;
    if (y < 0 || y > ALTO - 60) throw new Error(`${sel} queda fuera de la vista (${Math.round(y)})`);
    for (let i = 1; i <= 18; i++) {
      const k = i / 18, s = k * k * (3 - 2 * k); this.x = x0 + (x - x0) * s; this.y = y0 + (y - y0) * s;
      await this.js(`vCur(${this.x}, ${this.y})`); await this.foto();
    }
    await this.pausa(0.3);
  }
  async clic(sel) {
    await this.mover(sel);
    const p = { x: this.x, y: this.y, button: 'left', clickCount: 1 };
    await this.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...p }); await this.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...p });
    await espera(60); await this.pausa(0.15);
  }
  async escribir(sel, texto) {
    await this.clic(sel); await this.js(`document.querySelector(${JSON.stringify(sel)}).select()`);
    for (const c of texto) { await this.cdp('Input.insertText', { text: c }); await this.foto(2); }
    await this.js('document.activeElement.blur()'); await this.pausa(0.3);
  }
  async fichero(sel, ruta) {
    const { root } = await this.cdp('DOM.getDocument'); const { nodeId } = await this.cdp('DOM.querySelector', { nodeId: root.nodeId, selector: sel });
    await this.cdp('DOM.setFileInputFiles', { nodeId, files: [ruta] });
  }
  async hasta(cond) {
    for (let i = 0; i < 150; i++) { if (await this.js(`!!(${cond})`)) return; await espera(100); }
    throw new Error('No se cumple: ' + cond);
  }
}

(async () => {
  certificados();
  const voces = locutar();
  // Copia de la app: así las rutas que se ven en pantalla son salidas\... y no se toca la carpeta real.
  const app = path.join(T, 'app');
  for (const f of ['server.js', 'lib', 'public', 'xsd']) fs.cpSync(path.join(RAIZ, f), path.join(app, f), { recursive: true });
  await arrancar(path.join(__dirname, 'mock-dfb.js'), { MOCK_PORT: PUERTO_MOCK, MOCK_CERTS: T, MOCK_RECIBIDO: path.join(T, 'recibido.xml'), MOCK_RESULT: 'Accepted', MOCK_CORTAR: '' }, 'Mock DFB en');
  await arrancar(path.join(app, 'server.js'), { PORT: PUERTO, DIR_SALIDAS: path.join(app, 'salidas'), NODE_PATH: path.join(RAIZ, 'node_modules'),
    NODE_EXTRA_CA_CERTS: path.join(T, 'servidor.crt'), DFB_ENDPOINT: `https://localhost:${PUERTO_MOCK}/x` }, 'Modo prueba');
  const cfg = await (await fetch(`http://localhost:${PUERTO}/api/config`)).json();
  assert(cfg.endpoint.startsWith('https://localhost:') && !cfg.permitirNormal, 'La app no apunta al mock');

  const { cdp, errores } = await chrome();
  await cdp('Runtime.enable'); await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: ANCHO, height: ALTO, deviceScaleFactor: 1920 / ANCHO, mobile: false });
  await cdp('Page.navigate', { url: `http://localhost:${PUERTO}` });
  const v = new Video(cdp);
  await v.hasta(`document.readyState === 'complete' && document.querySelector('#chipEndpoint')?.textContent`);
  await v.montar();

  const inicios = [];
  for (const [i, e] of GUION.entries()) {
    const ini = v.n; inicios.push(ini / FPS + 0.3);
    await v.subtitulo(e.t); await e.a(v);
    await v.pausa(Math.max(0.8, voces[i] + 0.9 - (v.n - ini) / FPS));
    console.log(`${i + 1}/${GUION.length} · ${(ini / FPS).toFixed(1)} s · voz ${voces[i].toFixed(1)} s · escena ${((v.n - ini) / FPS).toFixed(1)} s`);
  }
  v.ff.stdin.end(); await v.fin;
  assert.deepStrictEqual(errores, [], 'Errores de JavaScript en la página');
  assert(/<npres:PresentationType>Simulation</.test(fs.readFileSync(path.join(T, 'recibido.xml'), 'utf8')));

  const filtros = GUION.map((_, i) => `[${i + 1}:a]aresample=48000,adelay=${Math.round(inicios[i] * 1000)}:all=1[a${i}]`).join(';')
    + ';' + GUION.map((_, i) => `[a${i}]`).join('') + `amix=inputs=${GUION.length}:normalize=0,loudnorm=I=-16:TP=-1.5,aresample=48000,apad[a]`;
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', path.join(T, 'imagen.mp4'), ...GUION.flatMap((_, i) => ['-i', path.join(T, `voz${i}.wav`)]),
    '-filter_complex', filtros, '-map', '0:v', '-map', '[a]', '-t', String(v.n / FPS), '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', path.join(T, 'final.mp4')], { encoding: 'utf8' });
  if (r.status) throw new Error(r.stderr);
  fs.copyFileSync(path.join(T, 'final.mp4'), SALIDA);
  console.log(`Creado: ${SALIDA} (${(v.n / FPS).toFixed(1)} s)`);
  await cdp('Browser.close').catch(() => {});
})().catch(e => { console.error('FALLO:', e.message); process.exitCode = 1; }).finally(async () => {
  procesos.forEach(p => { p.removeAllListeners('exit'); p.kill(); });
  await espera(1500);
  try { fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { console.warn('Queda la carpeta temporal', T); }
  process.exit();
});
