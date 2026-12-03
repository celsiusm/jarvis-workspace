'use strict';
// JarvisShell: one sidebar, two kinds of rows — URL ⇄ view and the Ctrl+. toggle.
const assert = require('node:assert');
const M = require('../modo.js');

// leerUrl: ?agente wins, ?id is the project
assert.deepStrictEqual(M.leerUrl('?id=3'), { modo: 'proyecto', proyecto: '3', agente: null });
assert.deepStrictEqual(M.leerUrl('?agente=7'), { modo: 'agente', proyecto: null, agente: '7' });
assert.deepStrictEqual(M.leerUrl('?agente=7&id=2&qa=1'), { modo: 'agente', proyecto: '2', agente: '7' });
assert.deepStrictEqual(M.leerUrl('?agente=&id=2'), { modo: 'proyecto', proyecto: '2', agente: null });
assert.deepStrictEqual(M.leerUrl(''), { modo: 'proyecto', proyecto: null, agente: null });

// urlDe: keeps the QA observer flag
assert.strictEqual(M.urlDe('agente', 5), '/workspace?agente=5');
assert.strictEqual(M.urlDe('proyecto', 2), '/workspace?id=2');
assert.strictEqual(M.urlDe('proyecto', 2, true), '/workspace?id=2&qa=1');
assert.strictEqual(M.urlDe('agente', 'a b'), '/workspace?agente=a%20b');

// alternar: project → last agent (if it still exists) → first agent → none
assert.deepStrictEqual(M.alternar({ modo: 'proyecto', ultimoAgente: 4, agentes: [9, 4] }), { modo: 'agente', id: '4' });
assert.deepStrictEqual(M.alternar({ modo: 'proyecto', ultimoAgente: 1, agentes: [9, 4] }), { modo: 'agente', id: '9' });
assert.deepStrictEqual(M.alternar({ modo: 'proyecto', ultimoAgente: null, agentes: [] }), { modo: 'agente', id: null });
// agent → last project
assert.deepStrictEqual(M.alternar({ modo: 'agente', ultimoProyecto: 2, agentes: [4] }), { modo: 'proyecto', id: '2' });
assert.deepStrictEqual(M.alternar({ modo: 'agente', ultimoProyecto: null }), { modo: 'proyecto', id: null });
assert.deepStrictEqual(M.alternar(null), { modo: 'agente', id: null });

// proyectoInicial: remembered (alive, not archived) > most recently opened
const P = [
  { id: 1, seccion: 'active', ultimo_acceso: '2026-12-01T10:00' },
  { id: 2, seccion: 'active', ultimo_acceso: '2026-12-03T10:00' },
  { id: 3, seccion: 'archived', ultimo_acceso: '2026-12-04T10:00' },
];
assert.strictEqual(M.proyectoInicial(P, '1'), '1');
assert.strictEqual(M.proyectoInicial(P, 3), '2', 'an archived project is not restored');
assert.strictEqual(M.proyectoInicial(P, 99), '2', 'a deleted project falls back to the most recent');
assert.strictEqual(M.proyectoInicial(P, null), '2');
assert.strictEqual(M.proyectoInicial([], 1), null);
assert.strictEqual(M.proyectoInicial([{ id: 4 }, { id: 5 }], null), '5', 'no timestamps: newest id');

console.log('modo.test.js OK');
