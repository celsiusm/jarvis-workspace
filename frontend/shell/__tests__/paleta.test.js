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

// rankear: no query → input order, capped per group
const items = [
  { grupo: 'Proyectos', titulo: 'jarvis-demo' },
  { grupo: 'Proyectos', titulo: 'landing-web', buscar: 'feat/hero' },
  { grupo: 'Proyectos', titulo: 'api-pagos' },
  { grupo: 'Agentes', titulo: 'Ana' },
  { grupo: 'Acciones', titulo: 'Nuevo agente' },
  { grupo: 'Acciones', titulo: 'Nuevo proyecto' },
];
assert.deepStrictEqual(P.rankear(items, '', { porGrupo: 2 }).map((x) => x.titulo),
  ['jarvis-demo', 'landing-web', 'Ana', 'Nuevo agente', 'Nuevo proyecto']);
// a setting shows up only once you search it
assert.deepStrictEqual(P.rankear([{ grupo: 'Configuración', titulo: 'Idioma', soloBuscando: true }, items[0]], '').map((x) => x.titulo), ['jarvis-demo']);
assert.strictEqual(P.rankear([{ grupo: 'Configuración', titulo: 'Idioma', soloBuscando: true }], 'idio').length, 1);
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
const g2 = P.agrupar(P.rankear([items[4], items[3], items[0]], ''), P.GRUPOS);
assert.deepStrictEqual(g2.map((g) => g.grupo), ['Proyectos', 'Agentes', 'Acciones']);

// mover: wraps
assert.strictEqual(P.mover(0, -1, 3), 2);
assert.strictEqual(P.mover(2, 1, 3), 0);
assert.strictEqual(P.mover(1, 1, 0), 0);

// consultaArchivos
assert.strictEqual(P.consultaArchivos('/app'), 'app');
assert.strictEqual(P.consultaArchivos('/'), '');
assert.strictEqual(P.consultaArchivos('app'), null);

// resaltar: escaped + merged marks
assert.strictEqual(P.resaltar('a<b>', [1, 2]), 'a<mark>&lt;b</mark>&gt;');
assert.strictEqual(P.resaltar('abc', []), 'abc');

console.log('paleta.test.js OK');
