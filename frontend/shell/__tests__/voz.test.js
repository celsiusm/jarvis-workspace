'use strict';
// The dictation engine (shell/voz.js) against a fake page: what it asks for, in
// what order, and where the text ends up.
// node frontend/shell/__tests__/voz.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const leer = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

function nodo() {
  const hijos = {};
  const el = {
    dataset: {}, style: { setProperty() {} }, textContent: '', offsetParent: null, id: '',
    classList: { c: new Set(), add(x) { this.c.add(x); }, remove(x) { this.c.delete(x); }, toggle(x, v) { v ? this.add(x) : this.remove(x); }, contains(x) { return this.c.has(x); } },
    setAttribute() {}, appendChild() {}, closest: () => null,
    querySelector: (s) => (hijos[s] = hijos[s] || nodo()), querySelectorAll: () => [nodo(), nodo(), nodo()],
  };
  return el;
}

// A page with two terminals and Jarvis' box; `r` = what the server answers.
function pagina(r = {}) {
  const hizo = [];              // everything observable, in order
  const oye = {};
  const oir = (t, f) => (oye[t] = oye[t] || []).push(f);
  const resp = (d, status = 200) => ({ ok: status < 400, status, json: async () => d });
  const caja = Object.assign(nodo(), { value: '', focus() {}, setSelectionRange() {}, dispatchEvent() {} });
  const w = {
    performance, setTimeout, clearTimeout, setInterval, clearInterval, console: { warn() {} }, Blob, FormData, AbortController,
    Event: class { constructor(t) { this.type = t; } },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, isSecureContext: true,
    localStorage: { d: {}, getItem(k) { return k in this.d ? this.d[k] : null; }, setItem(k, v) { this.d[k] = String(v); }, removeItem(k) { delete this.d[k]; } },
    addEventListener: oir, dispatchEvent() {},
    document: { addEventListener: oir, createElement: nodo, body: nodo(), activeElement: null, visibilityState: 'visible',
      querySelector: () => null, getElementById: () => null },
    icon: () => '', toast: (m) => hizo.push('toast ' + m),
    JarvisGroqSetup: { abrir: () => hizo.push('groq') },
    ui: { dialogo: async () => { hizo.push('guía'); return r.elige || null; } },
    fetch: async (url, o) => {
      const cual = url.split('/').pop();
      hizo.push(cual);
      if (cual === 'setup') return resp(r.setup || { lista: true });
      if (cual === 'prewarm') return resp(r.prewarm || { estado: 'listo' });
      if (cual === 'transcribe') {
        const t = typeof r.texto === 'function' ? r.texto() : r.texto;
        if (r.demora) await dormir(r.demora.shift() || 0);
        return r.status ? resp({ detail: r.detail }, r.status) : resp({ text: t ?? 'hola mundo' });
      }
      return resp({ text: 'hello' });
    },
    MediaRecorder: class {
      constructor() { this.state = 'recording'; w.rec = this; }
      start() { hizo.push('graba'); }
      stop() {
        if (this.state === 'inactive') return;
        this.state = 'inactive';
        setTimeout(() => { this.ondataavailable({ data: new Blob(['x'.repeat(r.mudo ? 10 : 2000)]) }); this.onstop(); }, 5);
      }
    },
  };
  w.window = w.self = w.globalThis = w;
  w.navigator = { mediaDevices: { getUserMedia: async () => {
    hizo.push('micrófono');
    if (r.sinMic) throw Object.assign(new Error('x'), { name: r.sinMic });
    return { getAudioTracks: () => [{ readyState: 'live', label: '' }], getTracks: () => [{ stop: () => hizo.push('mic libre') }] };
  } } };
  w.JarvisVozHost = {
    proyecto: () => 1, terminales: () => [1, 2], activa: () => 1, nombre: (i) => 'T' + i,
    escribir: (id, t) => { assert.ok(t.endsWith(' '), 'the next dictation must not stick to this one'); hizo.push(`T${id}: ${t.trim()}`); return ''; },
    jarvis: { caja: () => caja, visible: () => !!r.jarvis, estado: (s) => hizo.push('chat ' + s), abrir() {}, enviar: (t) => hizo.push('jarvis: ' + t), mandar: () => hizo.push('mandar') },
    agente: { caja: () => null, nombre: () => '' },
  };
  const ctx = vm.createContext(w);
  for (const f of ['controles.js', 'foco-hover.js', 'voz-pure.js', 'voz.js']) vm.runInContext(leer(f), ctx, { filename: f });
  const lanzar = (type, x = {}) => {
    const e = { type, code: 'AltLeft', button: 0, target: nodo(), preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...x };
    (oye[type] || []).slice().forEach((f) => f(e));
  };
  return { w, hizo, caja, lanzar, voz: w.JarvisVoz, dijo: () => hizo.filter((x) => /^(T\d|jarvis|toast|guía)/.test(x)),
    dictar: async (ms = 300) => { lanzar('keydown'); await dormir(ms); lanzar('keyup'); } };
}
const TODO = 2700;    // the tail (2 s without a meter) + the answer

const pruebas = {
  async 'loading, moving the mouse or getting the focus touches nothing'() {
    const p = pagina();
    p.lanzar('pointerover'); p.lanzar('mousedown'); p.lanzar('mouseup'); p.lanzar('keydown', { code: 'KeyA' });
    await dormir(20);
    assert.deepStrictEqual(p.hizo, []);
  },
  async 'can it transcribe? → the model warms up → the microphone → the text'() {
    const p = pagina();
    await p.dictar();
    await dormir(TODO);
    assert.deepStrictEqual(p.hizo, ['setup', 'prewarm', 'micrófono', 'graba', 'transcribe', 'T1: hola mundo']);
    p.hizo.length = 0;
    await p.dictar();
    assert.deepStrictEqual(p.hizo, ['prewarm', 'graba'], 'asked once; the microphone stays warm');
  },
  async 'no engine: the guide, and the microphone is never opened'() {
    const p = pagina({ setup: { lista: false, local: 'sin_modelo' } });
    await p.dictar();
    assert.deepStrictEqual(p.hizo, ['setup', 'guía']);
    assert.ok(!p.voz.grabando());
    const b = pagina({ setup: { lista: false, local: 'sin_modelo' }, elige: 'bajar' });
    await b.dictar();
    assert.deepStrictEqual(b.hizo, ['setup', 'guía', 'local', 'toast Bajando el motor de voz. Te aviso cuando esté.']);
    const q = pagina({ setup: { lista: false, local: 'sin_motor' }, elige: 'groq' });
    await q.dictar();
    assert.deepStrictEqual(q.hizo, ['setup', 'guía', 'groq']);
    const d = pagina({ setup: { lista: false, local: 'descargando' } });
    await d.dictar();
    assert.deepStrictEqual(d.hizo, ['setup'], 'downloading: it says so, no guide');
  },
  async 'the engine will not load: recording stops there, with the reason'() {
    const p = pagina({ prewarm: { estado: 'error', error: 'sin espacio' } });
    await p.dictar();
    await dormir(TODO);
    assert.ok(p.hizo.includes('toast sin espacio') && !p.hizo.includes('transcribe'));
  },
  async 'a tap and a shortcut send nothing'() {
    const p = pagina();
    await p.dictar(60);
    p.lanzar('keydown'); p.lanzar('keydown', { code: 'Tab' }); p.lanzar('keyup');
    await dormir(TODO);
    assert.ok(!p.hizo.includes('transcribe'), p.hizo.join());
  },
  async 'two in a row to different terminals: both arrive, in order, each to its own'() {
    let n = 0;
    const p = pagina({ texto: () => ['primero', 'segundo'][n++], demora: [2700, 0] });     // the first one answers last
    p.w.FocoHover.fijar({ type: 'terminal', id: 1 });
    await p.dictar();
    p.w.FocoHover.fijar({ type: 'terminal', id: 2 });      // while the first one's tail is still open
    await p.dictar();
    p.w.FocoHover.fijar({ type: 'terminal', id: 1 });      // moving on doesn't redirect it
    await dormir(TODO + 400);
    assert.deepStrictEqual(p.dijo(), ['T1: primero', 'T2: segundo']);
  },
  async 'the microphone dies with the key down: it comes back and nothing said is lost'() {
    let n = 0;
    const p = pagina({ texto: () => ['antes', 'después'][n++] });
    p.lanzar('keydown'); await dormir(300);
    p.w.rec.stop(); await dormir(50);
    assert.ok(!p.hizo.includes('transcribe'), 'it is not a release');
    assert.strictEqual(p.hizo.filter((x) => x === 'graba').length, 2);
    p.lanzar('keyup');
    await dormir(TODO);
    assert.deepStrictEqual(p.dijo(), ['T1: antes después']);
  },
  async 'Jarvis: added to the draft; the chat shows it only while it lasts'() {
    const p = pagina({ jarvis: true, texto: 'hace que mid' });
    p.caja.value = 'Che,';
    await p.dictar();
    await dormir(TODO);
    assert.strictEqual(p.caja.value, 'Che, hace commit');
    assert.deepStrictEqual(p.hizo.filter((x) => x.startsWith('chat')), ['chat recording', 'chat processing', 'chat idle']);
    assert.ok(!p.hizo.includes('mandar'));
    p.w.localStorage.setItem('jarvis.voz.autoenviar', '1');
    await p.dictar();
    await dormir(TODO);
    assert.ok(p.hizo.includes('mandar'));
  },
  async 'errors in words, wherever they come from'() {
    const dice = async (r) => { const p = pagina(r); await p.dictar(); await dormir(TODO); return p; };
    const p = await dice({ status: 503, detail: 'Falta el motor' });
    assert.deepStrictEqual(p.dijo(), ['toast Falta el motor']);
    const q = await dice({ sinMic: 'NotAllowedError' });
    assert.ok(!q.hizo.includes('graba') && !q.voz.grabando());
    assert.deepStrictEqual((await dice({ mudo: true })).dijo(), [], 'nothing recorded: nothing written');
  },
  async 'old options that no longer exist are ignored'() {
    const p = pagina();
    for (const [k, v] of [['pill', 'off'], ['saludo', '1'], ['pos', '{"left":4}'], ['sonido', 'off']]) p.w.localStorage.setItem('jarvis.voz.' + k, v);
    await p.dictar();
    await dormir(TODO);
    assert.deepStrictEqual(p.dijo(), ['T1: hola mundo']);
  },
};

(async () => {
  await Promise.all(Object.entries(pruebas).map(async ([n, f]) => {
    try { await f(); } catch (e) { console.error('✗ ' + n); throw e; }
  }));
  // Nobody else opens the microphone or warms the model up in the shell.
  const shell = leer('workspace.js');
  for (const x of ['getUserMedia', '/api/voice/', 'MediaRecorder']) assert.ok(!shell.includes(x), `workspace.js: ${x}`);
  assert.strictEqual(leer('voz.js').match(/getUserMedia\(/g).length, 1);
  console.log('voz.test.js OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
