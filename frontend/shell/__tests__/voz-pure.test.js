'use strict';
// The voice key, the recorder and the meter (shell/voz-pure.js).
// node frontend/shell/__tests__/voz-pure.test.js
const assert = require('assert');
const { crearTecla, esDobleToque, alPararRecorder, flujo, suavizar, motivoMicrofono,
        TOQUE_MS, DOBLE_TOQUE_MS } = require('../voz-pure.js');

// ── esDobleToque ──
assert.strictEqual(esDobleToque(1000, 800), true);
assert.strictEqual(esDobleToque(1000, 1000 - DOBLE_TOQUE_MS), true);
assert.strictEqual(esDobleToque(1000, 1000 - DOBLE_TOQUE_MS - 1), false);
// 0 = never tapped: not a double, even with a small clock right after loading.
assert.strictEqual(esDobleToque(300, 0), false);
assert.strictEqual(esDobleToque(800, 800), false);

// ── The key ──
function banco(opts = {}) {
  let t = 1000;
  const vio = [];
  const k = crearTecla({
    reloj: () => t,
    empezar: () => { vio.push('empezar'); return opts.sinDestino ? false : undefined; },
    enviar: () => vio.push('enviar'), descartar: () => vio.push('descartar'),
    fijar: () => vio.push('fijar'), toque: () => vio.push('toque'),
  });
  return { k, vio, pasar: (ms) => { t += ms; } };
}
{ // hold: records from the press itself, sends on release; repeats change nothing
  const { k, vio, pasar } = banco();
  k.apretar(); pasar(100); k.apretar(); pasar(900); k.apretar(); k.soltar();
  assert.deepStrictEqual(vio, ['empezar', 'enviar']);
  assert.ok(!k.activa());
  k.soltar();
  assert.strictEqual(vio.length, 2, 'a release without a press is nothing');
}
{ // a tap throws the recording away; the next quick one pins it; a third ends it
  const { k, vio, pasar } = banco();
  k.apretar(); pasar(80); k.soltar();
  assert.deepStrictEqual(vio, ['empezar', 'descartar', 'toque']);
  pasar(150); k.apretar(); pasar(80); k.soltar();
  assert.deepStrictEqual(vio.slice(3), ['empezar', 'fijar']);
  assert.ok(k.fija() && k.activa(), 'recording hands-free');
  pasar(5000); k.apretar(); pasar(50); k.soltar();
  assert.deepStrictEqual(vio.slice(5), ['enviar'], 'the same key ends it, however short the press');
  pasar(100); k.apretar(); pasar(50); k.soltar();
  assert.deepStrictEqual(vio.slice(6), ['empezar', 'descartar', 'toque'], 'and that press does not count as a tap');
}
{ // two taps too far apart don't pin
  const { k, vio, pasar } = banco();
  k.apretar(); pasar(50); k.soltar(); pasar(DOBLE_TOQUE_MS + 1); k.apretar(); pasar(50); k.soltar();
  assert.ok(!vio.includes('fijar') && !k.activa());
}
{ // Alt+something right after the press was a shortcut; later on it's still a dictation
  const { k, vio, pasar } = banco();
  k.apretar(); pasar(TOQUE_MS - 1); k.otraTecla();
  assert.deepStrictEqual(vio, ['empezar', 'descartar']);
  k.apretar(); pasar(TOQUE_MS + 1); k.otraTecla();
  assert.ok(k.activa());
}
{ // leaving the window
  const irse = (ms, opc, fijo) => {
    const { k, vio, pasar } = banco();
    k.apretar(); if (fijo) k.fijarYa(); pasar(ms); k.irse(opc);
    return vio[vio.length - 1] + (k.activa() ? '+sigue' : '');
  };
  assert.strictEqual(irse(100, { huboVoz: true }), 'descartar', 'Alt+Tab');
  assert.strictEqual(irse(600, { huboVoz: false }), 'descartar', 'a slow Alt+Tab: nothing was said');
  assert.strictEqual(irse(600, { huboVoz: true }), 'enviar', 'never an open mic outside the page');
  assert.strictEqual(irse(600, { huboVoz: true, enIframe: true }), 'enviar', 'the keyup would be lost in the iframe');
  assert.strictEqual(irse(600, { huboVoz: true, enIframe: true }, true), 'fijar+sigue', 'pinned: walking around the workspace');
  assert.strictEqual(irse(600, { huboVoz: false }, true), 'enviar', 'pinned: whatever it was, it is not lost');
}
{ // Esc, and a dictation that couldn't start or died on its own
  const { k, vio, pasar } = banco();
  k.apretar(); k.fijarYa(); pasar(900); k.cancelar();
  assert.deepStrictEqual(vio, ['empezar', 'fijar', 'descartar']);
  k.apretar(); k.abortar(); k.soltar();
  assert.strictEqual(vio.length, 4, 'aborted: the release sends nothing');
  const s = banco({ sinDestino: true });
  s.k.apretar(); s.k.soltar();
  assert.deepStrictEqual(s.vio, ['empezar']);
}

// ── alPararRecorder: a recorder that stops with the key down died; it wasn't released ──
assert.strictEqual(alPararRecorder({ descartado: false, soltado: true }), 'enviar');
assert.strictEqual(alPararRecorder({ descartado: false, soltado: false }), 'revivir');
assert.strictEqual(alPararRecorder({ descartado: true, soltado: true }), 'nada');

// ── motivoMicrofono: says what to do, not the browser's error ──
assert.match(motivoMicrofono({ name: 'NotAllowedError' }, true), /bloqueado/);
assert.match(motivoMicrofono({ name: 'NotFoundError' }, true), /ningún micrófono/);
assert.match(motivoMicrofono({ name: 'NotReadableError' }, true), /Otro programa/);
assert.match(motivoMicrofono(undefined, false), /https/);
assert.ok(motivoMicrofono(new Error('x'), true));

// ── The meter ──
assert.deepStrictEqual(flujo(new Uint8Array(64).fill(0), 15), Array(15).fill(0), 'silence → 0');
const m = flujo(new Uint8Array(64).fill(128), 15);
for (let i = 0; i < 7; i++) assert.ok(Math.abs(m[i] - m[14 - i]) < 1e-9, 'symmetric');
assert.ok(m.every((x) => x > 0 && x <= 1), 'every bar moves with the voice');
assert.ok(m[7] >= m[0], 'the centre weighs more');
assert.ok(flujo(new Uint8Array(64).fill(200), 15)[7] > flujo(new Uint8Array(64).fill(40), 15)[7], 'louder → taller');
assert.strictEqual(flujo(new Uint8Array(0), 15).length, 15);
assert.deepStrictEqual(flujo(null, 0), []);
assert.ok(suavizar(0, 1) > 1 - suavizar(1, 0), 'rises fast, falls slowly');

console.log('voz-pure.test.js OK');
