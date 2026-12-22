'use strict';
// Command palette (Ctrl+K): ranking, grouping, keyboard wrap, «/» files, highlight.
const assert = require('node:assert');
const P = require('../paleta.js');

// normalizar: case + accents
assert.strictEqual(P.normalizar('Configuración'), 'configuracion');
assert.strictEqual(P.normalizar(null), '');

// puntaje: exact > prefix > word start > substring > subsequence > none
const s = (q, x) => (P.puntaje(q, x) || { s: -1 }).s;
assert.ok(s('api', 'api') > s('api', 'api-pagos'));
assert.ok(s('api', 'api-pagos') > s('pagos', 'api-pagos'), 'prefix beats word start');
assert.ok(s('pagos', 'api-pagos') > s('agos', 'api-pagos'), 'word start beats a plain substring');
assert.ok(s('agos', 'api-pagos') > s('apg', 'api-pagos'), 'substring beats a subsequence');
assert.ok(s('apg', 'api-pagos') > 0);
assert.strictEqual(P.puntaje('xyz', 'api-pagos'), null);
assert.strictEqual(P.puntaje('conf', 'Configuración').s > 800, true, 'accent/case insensitive prefix');
assert.deepStrictEqual(P.puntaje('pa', 'api-pagos').pos, [4, 5]);
assert.deepStrictEqual(P.puntaje('', 'x'), { s: 0, pos: [] });
assert.strictEqual(P.puntaje('a', ''), null);

// Letters scattered along a sentence are not a match; keywords and paths never match fuzzily
assert.strictEqual(P.puntaje('tamano', 'Transcripción más rápida con Groq'), null);
assert.ok(s('nvterm', 'Nueva terminal') > 0, 'a compact abbreviation still is');
assert.strictEqual(P.puntaje('apg', 'api-pagos', false), null);
assert.ok(P.puntaje('pagos', 'api-pagos', false));

// rankear: before typing, only the likely ones, in their order and a few of each group
const items = [
  { grupo: 'Proyectos', titulo: 'jarvis-demo', inicio: true },
  { grupo: 'Proyectos', titulo: 'landing-web', buscar: 'feat/hero', inicio: true },
  { grupo: 'Proyectos', titulo: 'api-pagos', inicio: true },
  { grupo: 'Agentes', titulo: 'Ana' },
  { grupo: 'Acciones', titulo: 'Nuevo agente' },
  { grupo: 'Acciones', titulo: 'Nuevo proyecto', inicio: true },
];
assert.deepStrictEqual(P.rankear(items, '', { porGrupo: 2 }).map((x) => x.titulo), ['jarvis-demo', 'landing-web', 'Nuevo proyecto']);
// something has it as written: rows that only have the letters scattered stay out
assert.deepStrictEqual(P.rankear([{ titulo: 'Ir a un archivo' }, { titulo: 'Aurora' }], 'aur').map((x) => x.titulo), ['Aurora']);
assert.deepStrictEqual(P.rankear([{ titulo: 'Nueva terminal' }], 'nvterm').map((x) => x.titulo), ['Nueva terminal']);
assert.deepStrictEqual(P.rankear([{ titulo: 'Cómo preferís trabajar' }], 'cerrar'), []);
// with a query: best first; title beats the secondary text
assert.deepStrictEqual(P.rankear(items, 'nuevo').map((x) => x.titulo), ['Nuevo agente', 'Nuevo proyecto']);
assert.strictEqual(P.rankear(items, 'hero')[0].titulo, 'landing-web', 'matches on the search text');
assert.deepStrictEqual(P.rankear(items, 'hero')[0].pos, [], 'no highlight when only the secondary text matched');
assert.strictEqual(P.rankear(items, 'ana')[0].titulo, 'Ana');
assert.strictEqual(P.rankear(items, 'zzz').length, 0);
assert.strictEqual(P.rankear(items, 'a', { max: 2 }).length, 2);

// agrupar: by first appearance with a query; fixed order without one
const g1 = P.agrupar(P.rankear(items, 'nuevo'));
assert.deepStrictEqual(g1.map((g) => g.grupo), ['Acciones']);
const g2 = P.agrupar(P.rankear([items[0], items[5]], ''), P.GRUPOS);
assert.deepStrictEqual(g2.map((g) => g.grupo), ['Acciones', 'Proyectos']);

// mover: wraps
assert.strictEqual(P.mover(0, -1, 3), 2);
assert.strictEqual(P.mover(2, 1, 3), 0);
assert.strictEqual(P.mover(1, 1, 0), 0);

// a request, not a search: offer it to a new terminal even if something matched
assert.ok(P.esPedido('agregá un carrito'));
assert.ok(!P.esPedido('carrito') && !P.esPedido('  nueva terminal ') && !P.esPedido(null));

// resaltar: escaped + merged marks
assert.strictEqual(P.resaltar('a<b>', [1, 2]), 'a<mark>&lt;b</mark>&gt;');
assert.strictEqual(P.resaltar('abc', []), 'abc');

console.log('paleta.test.js OK');
