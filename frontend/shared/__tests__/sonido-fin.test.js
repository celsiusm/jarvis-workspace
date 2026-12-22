'use strict';
// The two alert sounds (shared/sonido-fin.js): what plays, how loud, and when.
const assert = require('node:assert');
const S = require('../sonido-fin.js');

const fin = S.plan('TASK_DONE'), nec = S.plan('TASK_BLOCKED');
assert.ok(fin.notas[0].freq < fin.notas[fin.notas.length - 1].freq, '«finished» goes up');
assert.ok(nec.notas[0].freq > nec.notas[nec.notas.length - 1].freq, '«needs you» goes down');
assert.deepStrictEqual(S.plan('TASK_ERROR'), nec);
assert.deepStrictEqual(S.plan('VIGILANCIA').notas, fin.notas);
assert.strictEqual(S.plan('OTRO'), null);
assert.strictEqual(S.plan('constructor'), null);

// Volume: the storage returns strings, null when it was never set, or anything.
assert.ok(Math.abs(fin.gain - 0.16) < 1e-9, 'the volume it always had');
assert.strictEqual(S.volValido(null), S.VOL_DEFAULT);
assert.strictEqual(S.volValido('75'), 75);
assert.strictEqual(S.volValido(0), S.VOL_MIN, 'never 0: silence is the switch');
assert.strictEqual(S.volValido(999), S.VOL_MAX);
assert.strictEqual(S.volValido('NaN%'), S.VOL_DEFAULT);
assert.ok(S.plan('TASK_DONE', { vol: 100 }).gain <= 0.4 + 1e-9, 'no clipping');
assert.ok(S.plan('TASK_DONE', { vol: 80 }).gain > S.plan('TASK_DONE', { vol: 20 }).gain);

// Turns: once per terminal and window; several at the same time don't overlap.
const turno = S.crearTurnos();
assert.strictEqual(turno(1, 100000), 0);
assert.strictEqual(turno(1, 100500), null, 'the pane went quiet AND it said TASK_DONE: one bell');
assert.strictEqual(turno(2, 100500), S.SEPARACION_MS - 500, 'another agent has its own');
assert.strictEqual(turno(3, 100500), 2 * S.SEPARACION_MS - 500);
assert.strictEqual(turno('1', 100000 + S.VENTANA_MS), 0, 'later on it rings again');

console.log('OK sonido-fin');
