// The notices (shared/notify.js): what is news, and the title of the tab while away.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { noticia } = require('../notify.js');

// ── What is news ──
const E = { marca: 'espera', porque: '¿Borro la tabla?', terminal_nombre: 'Backend' };
assert.deepStrictEqual(noticia(E, null, 'Tienda'), { titulo: 'Backend te espera', cuerpo: '¿Borro la tabla?\nTienda', tono: 'espera' });
assert.deepStrictEqual(noticia({ marca: 'fin', porque: '', terminal_nombre: 'Backend' }, null, ''), { titulo: 'Backend terminó', cuerpo: '', tono: 'fin' });
assert.strictEqual(noticia(E, { marca: 'espera', porque: '¿Borro la tabla?' }, ''), null, 'told once');
assert.ok(noticia(E, { marca: 'espera', porque: '¿Sigo?' }, ''), 'another question is news');
for (const marca of ['trabajando', '']) assert.strictEqual(noticia({ marca, terminal_nombre: 'B' }, null, ''), null);
assert.strictEqual(noticia(E, null, '', (s) => (s === '{n} te espera' ? '{n} needs you' : s)).titulo, 'Backend needs you');

// ── The page ──
function pagina({ foco = false, so = null } = {}) {
  const oye = {}, hizo = [], eventos = {};
  const oir = (k, f) => (oye[k] = oye[k] || []).push(f);
  const store = so ? { 'jarvis.notif.os': so } : {};
  const w = { console, setTimeout: (f) => f(), Date, Promise, navigator: {}, addEventListener: oir, focus() {},
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    document: { title: 'cafe-online — Jarvis', hidden: !foco, hasFocus: () => foco, addEventListener: oir },
    Notification: class { static permission = 'granted'; constructor(t, o) { this.t = t; hizo.push(`so ${t} | ${o.body}`); w.ultima = this; } close() {} },
    JarvisSonido: { termino: () => hizo.push('campanita'), necesita: () => hizo.push('te necesita') },
    JarvisEventos: { on: (k, f) => { eventos[k] = f; } }, JarvisLista: { todos: () => [{ id: 2, nombre: 'Tienda' }] },
    JarvisIrATerminal: (p, x) => hizo.push(`ir ${p}/${x}`) };
  w.window = w; w.globalThis = w;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'notify.js'), 'utf8'), w);
  oye.DOMContentLoaded.forEach((f) => f());
  return { w, hizo, llega: (d) => eventos.terminal_estado({ terminal_id: 7, project_id: 2, terminal_nombre: 'Backend', porque: '', ...d }),
    volver: () => { w.document.hidden = false; w.document.hasFocus = () => true; oye.focus.forEach((f) => f()); } };
}
{ // looking: only the sound
  const p = pagina({ foco: true, so: '1' });
  p.llega({ marca: 'espera', porque: '¿Sigo?' });
  assert.deepStrictEqual(p.hizo, ['te necesita']);
  assert.strictEqual(p.w.document.title, 'cafe-online — Jarvis');
}
{ // away: the title says it, once, without counting; on coming back it is the usual one
  const p = pagina();
  p.llega({ marca: 'fin' });
  assert.strictEqual(p.w.document.title, 'Backend terminó');
  p.llega({ marca: 'espera', porque: '¿Sigo?' });
  p.llega({ marca: 'espera', porque: '¿Sigo?' });
  assert.strictEqual(p.w.document.title, 'Backend te espera');
  p.llega({ marca: 'fin', terminal_id: 8, terminal_nombre: 'Tests' });
  assert.strictEqual(p.w.document.title, 'Backend te espera', '«finished» doesn\'t cover «needs you»');
  assert.deepStrictEqual(p.hizo, ['campanita', 'te necesita', 'campanita'], 'no system notification without asking for it');
  p.volver();
  assert.strictEqual(p.w.document.title, 'cafe-online — Jarvis');
  p.w.document.title = 'otro — Jarvis';
  p.volver();
  assert.strictEqual(p.w.document.title, 'otro — Jarvis', 'a focus without news touches nothing');
}
{ // the system notification says the question and takes there
  const p = pagina({ so: '1' });
  p.llega({ marca: 'espera', porque: '¿Sigo?' });
  assert.strictEqual(p.hizo[1], 'so Backend te espera | ¿Sigo?\nTienda');
  p.w.ultima.onclick();
  assert.strictEqual(p.hizo[2], 'ir 2/7');
}
console.log('notify: OK');
