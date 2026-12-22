'use strict';
// node frontend/shell/__tests__/estados.test.js
const assert = require('assert');
const E = require('../estados.js');

// A project's row says the most urgent of its terminals, and which one.
const filas = [
  { id: 1, project_id: 9, marca: 'trabajando' },
  { id: 2, project_id: 9, marca: 'espera', porque: '¿Dónde guardo los pedidos?' },
  { id: 3, project_id: 9, marca: 'error' },
  { id: 4, project_id: 8, marca: 'fin' },
  { id: 5, project_id: 7, marca: 'error', servicio: true },
];
assert.deepStrictEqual(E.deProyecto(filas, '9'), { marca: 'espera', tid: 2, porque: '¿Dónde guardo los pedidos?' });
assert.strictEqual(E.deProyecto(filas, 8).marca, 'fin');
assert.strictEqual(E.deProyecto(filas, 7).marca, '', 'a crashed server is told by «Ejecutar», not here');
assert.deepStrictEqual(E.deProyecto(filas, 1), { marca: '', tid: null, porque: '' });
assert.strictEqual(E.deProyecto(null, 1).marca, '');

// An edge newer than the request wins over the level that request brings; an older one doesn't.
const edges = new Map([['1', { ts: 200, datos: { marca: 'fin' } }], ['2', { ts: 50, datos: { marca: '' } }]]);
const n = E.aplicarNivel(filas, edges, 100);
assert.strictEqual(n.find((f) => f.id === 1).marca, 'fin');
assert.strictEqual(n.find((f) => f.id === 2).marca, 'espera');
assert.strictEqual(filas[0].marca, 'trabajando', 'the level itself is not touched');
assert.deepStrictEqual(E.aplicarNivel(null, edges, 0), []);

// Only what is on screen counts as a change.
assert.strictEqual(E.firma([{ id: 1, marca: '', estado_hace_s: 3 }]), E.firma([{ id: 1, marca: '', estado_hace_s: 7 }]));
assert.notStrictEqual(E.firma([{ id: 1, marca: '' }]), E.firma([{ id: 1, marca: 'fin' }]));
console.log('estados.test.js OK');
