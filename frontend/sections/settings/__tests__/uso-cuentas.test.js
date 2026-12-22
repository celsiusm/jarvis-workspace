'use strict';
const assert = require('node:assert');
const U = require('../uso-cuentas.js');

const ahora = Date.parse('2026-09-29T10:00:00Z');
assert.strictEqual(U.faltaPara('2026-09-29T12:10:00Z', ahora), '2 h 10 min');
assert.strictEqual(U.faltaPara('2026-09-29T12:00:00Z', ahora), '2 h');
assert.strictEqual(U.faltaPara('2026-10-02T14:00:00Z', ahora), '3 d 4 h');
assert.strictEqual(U.faltaPara('2026-09-29T10:12:00Z', ahora), '12 min');
assert.strictEqual(U.faltaPara('2026-09-29T10:00:05Z', ahora), '1 min');
for (const x of ['2026-09-29T09:00:00Z', null, 'junk']) assert.strictEqual(U.faltaPara(x, ahora), null);

// ── each window, in words ──
assert.strictEqual(U.parte({ clave: '5h', usado: 42.4 }), '42 % de la sesión');
assert.strictEqual(U.parte({ clave: 'SEMANA', usado: 18 }), '18 % de la semana');
assert.strictEqual(U.parte({ clave: 'semana', modelo: 'Opus', usado: 3 }), '3 % de la semana (Opus)');
assert.strictEqual(U.parte({ clave: '8h', usado: 5 }), '5 % de las 8 h');
assert.strictEqual(U.parte({ clave: '3d', usado: 5 }), '5 % de los 3 días');
assert.strictEqual(U.parte({ clave: 'creditos', etiqueta: 'los créditos', usado: 140 }), '100 % de los créditos', 'out of range is clamped');

// ── the line under an account ──
const ventanas = [
  { clave: '5h', modelo: null, usado: 30, reinicia: '2026-09-29T12:10:00Z' },
  { clave: 'semana', modelo: null, usado: 72, reinicia: '2026-10-02T14:00:00Z' },
  { clave: 'semana', modelo: 'Opus', usado: 4, reinicia: null },
];
assert.strictEqual(U.enPalabras({ estado: 'ok', ventanas }, ahora),
  'Usaste 30 % de la sesión (se renueva en 2 h 10 min), 72 % de la semana (se renueva en 3 d 4 h) y 4 % de la semana (Opus).');
assert.strictEqual(U.enPalabras({ estado: 'ok', ventanas: ventanas.slice(2) }, ahora), 'Usaste 4 % de la semana (Opus).');
assert.strictEqual(U.enPalabras(null), 'Consultando el uso…');
assert.strictEqual(U.enPalabras({ estado: 'no_soportado' }), '', 'nothing to say: nothing said');
assert.strictEqual(U.enPalabras({ estado: 'ok', ventanas: [] }), '');
assert.strictEqual(U.enPalabras({ estado: 'brand_new' }), '');
assert.ok(U.enPalabras({ estado: 'sin_credencial' }).includes('Volvé a iniciarla'));

assert.ok(U.casiSinCuota({ estado: 'ok', ventanas: [{ usado: 91 }] }));
assert.ok(!U.casiSinCuota({ estado: 'ok', ventanas }) && !U.casiSinCuota(null));

// ── the account's entry in the map ──
const mapa = { 7: { estado: 'ok', ventanas } };
assert.strictEqual(U.usoDeCuenta(null, { id: 7, tipo: 'claude' }), null, 'no map = loading');
assert.strictEqual(U.usoDeCuenta(mapa, { id: 7, tipo: 'claude' }).estado, 'ok');
assert.strictEqual(U.usoDeCuenta(mapa, { id: 8, tipo: 'claude' }).estado, 'sin_datos');
assert.strictEqual(U.usoDeCuenta(mapa, { id: 9, tipo: 'qwen' }).estado, 'no_soportado');

assert.strictEqual(U.nombrePlan('max_20x'), 'Max 20x');
assert.strictEqual(U.nombrePlan(null), '');

console.log('uso-cuentas: ok');
