'use strict';
// The conversation with Jarvis outlives the page: queue, reload, cuts, stop, undo (transporte.js).
// node frontend/sections/orchestrator/__tests__/transporte.test.js
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'transporte.js'), 'utf8');

const disco = new Map();
const localStorage = { getItem: (k) => (disco.has(k) ? disco.get(k) : null), setItem: (k, v) => disco.set(k, String(v)) };
const respira = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

/** The server: one question at a time, and its events can be heard again from the start. */
function servidor() {
  const s = { turnos: new Map(), pedidos: [], caido: false, parados: 0 };
  s.decir = (id, ...evs) => { const x = s.turnos.get(id); x.evs.push(...evs); x.oyen.forEach((f) => f()); };
  const flujo = (x) => {
    let i = 0;
    const c = new TextEncoder();
    return new Response(new ReadableStream({ async pull(ctl) {
      while (i >= x.evs.length && !x.cortar) await new Promise((r) => x.oyen.push(r));
      if (x.cortar) { x.cortar = false; ctl.error(new Error('cut')); return; }
      const ev = x.evs[i++];
      ctl.enqueue(c.encode(`data: ${JSON.stringify(ev)}\n\n`));
      if (ev.type === 'fin') ctl.close();
    } }));
  };
  const json = (d, status = 200) => new Response(JSON.stringify(d), { status });
  s.fetch = async (url, o = {}) => {
    if (s.caido) throw new TypeError('Failed to fetch');
    const vivo = [...s.turnos.values()].find((x) => !x.evs.some((e) => e.type === 'fin'));
    if (o.method === 'POST' && url.endsWith('/parar')) { s.parados++; if (vivo) s.decir(vivo.id, { type: 'cancelado' }, { type: 'fin' }); return json({ ok: !!vivo }); }
    if (o.method === 'POST' && url.endsWith('/restaurar')) return json({});
    if (o.method === 'POST') {
      if (s.error) return json({ detail: s.error }, 409);
      if (vivo) return json({ detail: { error: 'ocupado', turno: vivo.id, message: 'busy' } }, 409);
      const b = JSON.parse(o.body);
      s.pedidos.push(b);
      s.turnos.set(b.turno, { id: b.turno, evs: [], oyen: [] });
      return flujo(s.turnos.get(b.turno));
    }
    const x = s.turnos.get(decodeURIComponent(url.split('/').pop()));
    return x ? flujo(x) : json({ detail: 'gone' }, 404);
  };
  return s;
}

/** One window: `global` of its own over the same storage. */
function ventana(srv, pid = '7') {
  const oyen = {}, eventos = {}, w = {
    pid, toasts: [], notas: 0,
    JarvisShell: { proyecto: () => w.pid },
    JarvisEventos: { on: (k, f) => { eventos[k] = f; } },
    JarvisDock: { notify: () => { w.notas++; } },
    crypto: require('node:crypto').webcrypto,
    toast: (m, tipo, ms, o) => w.toasts.push({ m, ...o }),
    addEventListener: (k, f) => { (oyen[k] = oyen[k] || []).push(f); },
    dispatchEvent: () => {},
    evento: (k, d) => eventos[k](d),
    storage: (key) => (oyen.storage || []).forEach((f) => f({ key })),
  };
  // The pauses between tries don't need to be real.
  new Function('window', 'localStorage', 'fetch', 'CustomEvent', 'setTimeout', SRC)(w, localStorage, srv.fetch, class {}, (f) => setImmediate(f));
  w.hilo = () => w.JarvisChat.ver().hilo.map((m) => `${m.rol}: ${m.texto}`);
  return w;
}
const listo = (texto, mas) => [{ type: 'done', response: texto, ...mas }, { type: 'fin' }];

(async () => {
  // Asked and answered, as it is written
  let srv = servidor(), w = ventana(srv);
  assert.strictEqual(w.JarvisChat.enviar({ texto: '', adjuntos: [] }), false, 'nothing to send');
  w.JarvisChat.enviar({ texto: 'mirá src/a.js', adjuntos: [{ nombre: 'x.png', tipo: 'image/png', ruta: '/d/x.png' }] });
  await respira();
  const [p] = srv.pedidos;
  assert.deepStrictEqual([p.message, p.adjuntos, p.project_id, p.historial], ['mirá src/a.js', ['/d/x.png'], 7, undefined]);
  srv.decir(p.turno, { type: 'progreso', herramienta: 'Read', detalle: '/r/src/a.js' }, { type: 'token', chunk: 'ho' });
  await respira();
  assert.deepStrictEqual([w.JarvisChat.ver().vivo, w.JarvisChat.ver().linea], ['ho', 'Leyendo src/a.js']);

  // Enter while it answers: it waits, it can be taken out, and it goes when the answer ends
  w.JarvisChat.enviar({ texto: 'segundo' }); w.JarvisChat.enviar({ texto: 'tercero' });
  await respira();
  assert.strictEqual(srv.pedidos.length, 1);
  const cola = w.JarvisChat.ver().cola;
  assert.deepStrictEqual(cola.map((m) => m.texto), ['segundo', 'tercero']);
  assert.strictEqual(w.JarvisChat.sacar(cola[1].id).texto, 'tercero');
  srv.decir(p.turno, ...listo('hola', { created_terminals: [{ id: 4, nombre: 'Backend', tmux_session: 'x' }], cerradas: [] }));
  await respira();
  assert.deepStrictEqual(w.hilo(), ['persona: mirá src/a.js', 'jarvis: hola', 'persona: segundo']);
  assert.deepStrictEqual(w.JarvisChat.ver().hilo[1].terminales, [{ id: 4, nombre: 'Backend' }]);
  assert.deepStrictEqual(srv.pedidos[1].historial, [{ role: 'user', content: 'mirá src/a.js' }, { role: 'assistant', content: 'hola' }]);

  // The page is reloaded in the middle: the answer is there, once, also with two windows
  const q2 = srv.pedidos[1].turno;
  srv.decir(q2, { type: 'token', chunk: 'dos' });
  const w2 = ventana(srv), w3 = ventana(srv);
  w2.JarvisChat.restaurar(); w3.JarvisChat.restaurar();
  await respira();
  assert.strictEqual(w2.JarvisChat.ver().vivo, 'dos');
  srv.decir(q2, ...listo('dos y medio', { cerradas: [9] }));
  await respira();
  assert.strictEqual(w3.hilo().filter((x) => x === 'jarvis: dos y medio').length, 1);
  assert.strictEqual(srv.pedidos.length, 2, 'nobody asked again');
  assert.deepStrictEqual([w.toasts.length, w2.toasts.length], [1, 0], 'only who saw it close offers to undo it');
  assert.strictEqual(w3.JarvisChat.ver().turno, null);

  // The network blinks: it is followed again from the start, without repeating a word
  w.JarvisChat.enviar('tres');
  await respira();
  const q3 = srv.pedidos[2].turno;
  srv.decir(q3, { type: 'token', chunk: 'a' }); await respira();
  srv.turnos.get(q3).cortar = true; srv.turnos.get(q3).oyen.forEach((f) => f()); await respira();
  srv.decir(q3, { type: 'token', chunk: 'b' }); await respira();
  assert.strictEqual(w.JarvisChat.ver().vivo, 'ab');

  // Stop: what it had said stays, and what waited goes
  w.JarvisChat.enviar('mejor esto');
  w.JarvisChat.parar();
  await respira();
  assert.deepStrictEqual(w.hilo().slice(-4), ['persona: tres', 'jarvis: ab', 'aviso: Lo frenaste', 'persona: mejor esto']);

  // A new conversation, and back
  const antes = w.hilo().length;
  w.JarvisChat.nueva();
  await respira();
  assert.deepStrictEqual([w.hilo(), w.JarvisChat.ver().turno, srv.parados], [[], null, 2]);
  w.toasts.at(-1).accion.alHacer();
  await respira();
  assert.strictEqual(w.hilo().length, antes + 1);
  assert.strictEqual(w.hilo().at(-1), 'aviso: Lo frenaste', 'the question it cut is told');

  // An error says why and can be asked again in its place
  srv.error = { error: 'no_cli', message: 'Falta Claude Code' };
  w.JarvisChat.enviar('cuatro');
  await respira();
  let ult = w.JarvisChat.ver().hilo.at(-1);
  assert.deepStrictEqual([ult.texto, ult.error], ['Falta Claude Code', 'no_cli']);
  srv.error = null;
  w.JarvisChat.reintentar(ult.id);
  await respira();
  assert.deepStrictEqual([w.hilo().at(-1), srv.pedidos.at(-1).message], ['persona: cuatro', 'cuatro']);
  srv.decir(srv.pedidos.at(-1).turno, { type: 'error', detail: 'Límite', codigo: 'limite' }, { type: 'fin' });
  await respira();
  assert.strictEqual(w.JarvisChat.ver().hilo.at(-1).error, 'limite');

  // The server restarted: the question is lost, and it is said
  w.JarvisChat.enviar('cinco'); await respira();
  const q5 = srv.turnos.get(srv.pedidos.at(-1).turno);
  srv.turnos.clear(); q5.cortar = true; q5.oyen.forEach((f) => f());
  await respira(80);
  ult = w.JarvisChat.ver().hilo.at(-1);
  assert.deepStrictEqual([ult.texto, ult.error], ['La respuesta se cortó.', 'corte']);
  srv.caido = true;
  w.JarvisChat.enviar('seis'); await respira(200);
  assert.match(w.JarvisChat.ver().hilo.at(-1).texto, /^No se pudo hablar con Jarvis/);
  srv.caido = false;

  // Another browser is asking in this project: it waits for it and then goes
  srv.turnos.set('ajeno', { id: 'ajeno', evs: [], oyen: [] });
  w.JarvisChat.enviar('siete'); await respira();
  assert.strictEqual(w.JarvisChat.ver().linea, 'Terminando otro pedido');
  srv.decir('ajeno', ...listo('no es para vos')); await respira(60);
  assert.strictEqual(srv.pedidos.at(-1).message, 'siete');
  srv.decir(srv.pedidos.at(-1).turno, ...listo('ok')); await respira();
  assert.ok(!w.hilo().includes('jarvis: no es para vos'));

  // The person went to another project meanwhile: the answer waits in its own
  w.JarvisChat.enviar('ocho'); await respira();
  w.pid = '8';
  srv.decir(srv.pedidos.at(-1).turno, ...listo('la de 7')); await respira();
  assert.deepStrictEqual(w.hilo(), []);
  w.pid = '7';
  assert.strictEqual(w.hilo().at(-1), 'jarvis: la de 7');

  // What the terminals it opened report, once with two windows on the project
  for (const x of [w, w2]) x.evento('task_event', { origen: 'jarvis', terminal_id: 4, terminal_nombre: 'Backend', event: 'TASK_BLOCKED', motivo: 'falta la clave' });
  w.evento('task_event', { origen: 'persona', terminal_id: 5, event: 'TASK_DONE' });
  assert.deepStrictEqual(w.hilo().slice(-2), ['jarvis: la de 7', 'aviso: Backend se trabó: falta la clave']);

  // A thread kept by an earlier version
  disco.set('jarvis.chat.20', JSON.stringify([{ rol: 'user', texto: 'a' }, { rol: 'jarvis', texto: 'b' }, null]));
  w.pid = '20';
  assert.deepStrictEqual(w.hilo(), ['persona: a', 'jarvis: b']);
  console.log('transporte: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
