'use strict';
const assert = require('node:assert');
const P = require('../servicios-pure.js');

const s = (o) => Object.assign({ id: 't1', clase: 'servicio', nombre: 'Servidor de desarrollo', estado: 'corriendo', puerto: null, url: null }, o);

// ── the chip ──
assert.strictEqual(P.resumenChip([]), null, 'nothing runs → «Ejecutar»');
assert.strictEqual(P.resumenChip([s({ estado: 'terminado' })]), null, 'a finished one is not running');
assert.deepStrictEqual(P.resumenChip([s({ puerto: 5173 })]), { tono: 'run', girando: false, texto: ':5173' });
assert.strictEqual(P.resumenChip([s({ estado: 'arrancando' })]).girando, true);
// one is up, another one is still starting: the one that can be opened speaks
assert.strictEqual(P.resumenChip([s({ estado: 'arrancando' }), s({ puerto: 8000 })]).texto, ':8000 +1');
assert.strictEqual(P.resumenChip([s({})]).texto, 'Servidor de desarrollo', 'a worker has no port');
assert.deepStrictEqual(P.resumenChip([s({ puerto: 5173 }), s({ nombre: 'api', estado: 'caido' })]),
  { tono: 'err', girando: false, texto: 'api se cayó' }, 'a crash beats everything');
assert.strictEqual(P.resumenChip([s({ clase: 'terminal' })]).texto, '1 en segundo plano');
assert.strictEqual(P.resumenChip([s({ clase: 'terminal' }), s({ puerto: 3001 })]).texto, ':3001', 'agents in the background are not servers');

// ── rows ──
assert.strictEqual(P.textoEstado(s({ puerto: 5173 })), 'Corriendo en :5173');
assert.strictEqual(P.textoEstado(s({ estado: 'caido', codigo: 1 })), 'Se cayó (código 1)');
assert.deepStrictEqual(P.ordenar([s({ id: 'a' }), s({ id: 'b', clase: 'terminal' }), s({ id: 'c', estado: 'caido' }), s({ id: 'd' })])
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
