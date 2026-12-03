'use strict';
// Tests del resumen de salud del linter (memory-meta.js: problemasSalud).
// Corre con: node frontend/sections/memory/__tests__/memory-meta.test.js
const assert = require('assert');
const M = require('../memory-meta.js');

// ── problemasSalud: solo los contadores > 0 ──────────────────────
assert.deepStrictEqual(M.problemasSalud(null), [], 'sin datos = sin problemas');
assert.deepStrictEqual(
  M.problemasSalud({ rotos: [], citas_muertas: [], huerfanas: [] }), []);
const p = M.problemasSalud({
  rotos: [{ slug: 'a', destino: 'x' }],
  citas_muertas: [{ slug: 'a', ruta: 'y' }, { slug: 'b', ruta: 'z' }],
  huerfanas: ['s'],
});
assert.deepStrictEqual(p, [
  { k: 'rotos', n: 1 },
  { k: 'citas', n: 2 },
  { k: 'huerfanas', n: 1 },
]);

// ── problemasSalud: chequeos de coherencia (contrato, choques, cuarentena) ──
const p2 = M.problemasSalud({
  contrato: [{ slug: 'a', faltas: ['sin-tags'] }],
  choques: [{ a: 'x', b: 'y' }],
  cuarentena: ['vieja1', 'vieja2'],
  candidatas_guard: [{ slug: 'l', veces: 4 }],   // backend viejo: se ignora
});
assert.deepStrictEqual(p2, [
  { k: 'contrato', n: 1 },
  { k: 'choques', n: 1 },
  { k: 'cuarentena', n: 2 },
], 'los chequeos de coherencia entran al strip');

console.log('ok  memory-meta (problemasSalud)');

// ── problemasSalud: duplicados (las candidatas a global ya no existen) ──
const p3 = M.problemasSalud({
  duplicados: [{ a: 'x', b: 'y', similitud: 0.7 }],
  candidatas_global: [{ slug: 'gotcha-wsl', motivo: 'leccion-de-entorno' }],
});
assert.deepStrictEqual(p3, [
  { k: 'duplicados', n: 1 },
], 'duplicados entran al strip; global ya no');
assert.strictEqual(M.estadoLecciones, undefined, 'el loop de lecciones se eliminó');

console.log('ok  memory-meta v3 (duplicados)');
