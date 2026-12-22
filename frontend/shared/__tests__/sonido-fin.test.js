'use strict';
// The two sounds (shared/sonido-fin.js): they can't be confused, and each terminal rings once.
const assert = require('node:assert');
const S = require('../sonido-fin.js');

const sube = (s) => s.notas[s.notas.length - 1].freq - s.notas[0].freq;
assert.ok(sube(S.TERMINO) > 0 && sube(S.NECESITA) < 0, '«finished» goes up, «needs you» goes down');

const turno = S.crearTurnos();
assert.strictEqual(turno(1, 100000), 0);
assert.strictEqual(turno(1, 100500), null, 'told twice: one bell');
assert.strictEqual(turno(2, 100500), S.SEPARACION_MS - 500, 'another terminal has its own, after the first');
assert.strictEqual(turno(3, 100500), 2 * S.SEPARACION_MS - 500);
assert.strictEqual(turno('1', 100000 + S.VENTANA_MS), 0, 'later on it rings again');

console.log('OK sonido-fin');
