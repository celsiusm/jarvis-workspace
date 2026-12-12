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

// ── The project's own categories (GET /memory → `categorias`) ──────────
// The server sends each project's list (a generic default, or the project's
// .jarvis/categorias.json); the hardcoded Jarvis list is only the fallback.
{
  M.fijarCategorias([{ id: 'backend', nombre: 'Backend' }, { id: 'frontend', nombre: 'Frontend' }, { nombre: 'sin id' }]);
  assert.deepStrictEqual(M.categorias().map(c => c.id), ['backend', 'frontend']);
  assert.strictEqual(M.categoria('backend').nombre, 'Backend');
  assert.strictEqual(M.categoria('terminales').neutra, true, "Jarvis's own box is not imposed");
  assert.deepStrictEqual(M.contarCategorias([{ categoria: 'frontend' }, { categoria: 'backend' }]).map(c => c.id),
    ['backend', 'frontend'], 'the project order');
  // Field missing (older server) → the current list
  M.fijarCategorias(undefined);
  assert.strictEqual(M.categorias().length, M.CATEGORIAS.length);
  assert.strictEqual(M.categoria('terminales').nombre, 'Terminales & tmux');
}

console.log('ok  memory-meta v3 (duplicados)');
