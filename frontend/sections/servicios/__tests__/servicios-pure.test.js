'use strict';
const assert = require('node:assert');
const P = require('../servicios-pure.js');

const s = (o) => Object.assign({ id: 't1', clase: 'servicio', nombre: 'Servidor de desarrollo', estado: 'corriendo', puerto: null, url: null }, o);

// ── the button keeps its name ──
const b = (...x) => { const r = P.boton(x); return [r.estado, r.texto]; };
assert.deepStrictEqual(b(), ['', 'Ejecutar']);
assert.deepStrictEqual(b(s({ estado: 'terminado' })), ['', 'Ejecutar'], 'a finished one is not running');
assert.deepStrictEqual(b(s({ puerto: 5173, url: 'u' })), ['corriendo', 'Ejecutando']);
assert.deepStrictEqual(b(s({ estado: 'arrancando' })), ['arrancando', 'Ejecutando']);
assert.deepStrictEqual(b(s({ estado: 'arrancando' }), s({ puerto: 8000, url: 'u' })), ['corriendo', 'Ejecutando']);
assert.deepStrictEqual(b(s({ puerto: 5173, url: 'u' }), s({ nombre: 'api', estado: 'caido' })), ['corriendo', 'Ejecutando'], 'a crash does not hide the one that works');
assert.deepStrictEqual(b(s({ estado: 'caido', error: 'El puerto 5500 está ocupado' })), ['caido', 'Se cayó']);
assert.strictEqual(P.boton([s({ estado: 'caido', error: 'x' })]).tip, 'x');
assert.strictEqual(P.boton([s({ puerto: 5173, url: 'u' }), s({ nombre: 'cola' })]).tip, 'Servidor de desarrollo · localhost:5173\ncola · Corriendo');

// ── rows ──
assert.strictEqual(P.textoEstado(s({ puerto: 5173 })), 'localhost:5173');
assert.strictEqual(P.textoEstado(s({ estado: 'caido', codigo: 1 })), 'Se cayó');
assert.deepStrictEqual(P.ordenar([s({ id: 'a' }), s({ id: 'b', estado: 'terminado' }), s({ id: 'c', estado: 'caido' }), s({ id: 'd' })])
  .map((x) => x.id), ['c', 'a', 'd', 'b']);
assert.deepStrictEqual(P.abribles([s({ url: 'http://localhost:1', puerto: 1 }), s({ url: 'x', estado: 'caido' }), s({})]).length, 1);

// ── what deserves a toast ──
const arr = s({ estado: 'arrancando' }), up = s({ url: 'http://localhost:5173', puerto: 5173 }), down = s({ estado: 'caido' });
assert.deepStrictEqual(P.novedades(null, [up]), [], 'opening the app is not news');
assert.deepStrictEqual(P.novedades([arr], [up]).map((n) => n.tipo), ['listo']);
assert.deepStrictEqual(P.novedades([up], [down]).map((n) => n.tipo), ['caido']);
assert.deepStrictEqual(P.novedades([down], [down]), []);
assert.deepStrictEqual(P.novedades([up], []), [], 'stopped by hand');
assert.deepStrictEqual(P.novedades([], [up]), []);

// ── the log ──
assert.strictEqual(P.ansiAHtml('\x1b[1;31mError\x1b[0m: <b>&'), '<span class="an-red an-bold">Error</span>: &lt;b&gt;&amp;');
assert.strictEqual(P.ansiAHtml('\x1b[38;5;2mok\x1b[39m \x1b[38;2;1;2;3mx\x1b[m'), '<span class="an-green">ok</span> x');
assert.strictEqual(P.ansiAHtml('a\x1b[2Kb\x1b]0;title\x07c'), 'abc', 'other sequences are dropped');
assert.strictEqual(P.ansiAHtml('\x1b[48;5;1mfondo\x1b[0m'), 'fondo', 'backgrounds are ignored');
assert.strictEqual(P.ansiAHtml(null), '');
console.log('servicios-pure: ok');
