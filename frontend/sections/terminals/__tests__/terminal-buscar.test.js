'use strict';
// Find in a terminal (terminal-buscar.js, pure part).
const assert = require('node:assert');
const { coincidencias } = require('../terminal-buscar.js');
const f = (texto, sigue = false) => ({ texto, sigue });

assert.deepStrictEqual(coincidencias([f('uno dos uno')], 'uno'), [{ fila: 0, i: 0, n: 3 }, { fila: 0, i: 8, n: 3 }]);
assert.deepStrictEqual(coincidencias([f('Error: x'), f('error: y')], 'error').length, 2, 'case does not matter');
assert.deepStrictEqual(coincidencias([f('Error: x'), f('error: y')], 'Error'), [{ fila: 0, i: 0, n: 5 }], 'unless you write a capital');
// A long line the terminal cut in two rows is one line
assert.deepStrictEqual(coincidencias([f('ruta/al/arch'), f('ivo.js', true)], 'archivo'), [{ fila: 0, i: 8, n: 7 }]);
assert.deepStrictEqual(coincidencias([f('abcdef'), f('ghi', true), f('ghi')], 'ghi'), [{ fila: 1, i: 0, n: 3 }, { fila: 2, i: 0, n: 3 }]);
assert.deepStrictEqual(coincidencias([f('ab'), f('cd')], 'bc'), [], 'two lines are not one');
assert.deepStrictEqual(coincidencias([f('aaaa')], 'aa').length, 2, 'they do not overlap');
assert.deepStrictEqual(coincidencias([f('x')], ''), []);
assert.deepStrictEqual(coincidencias([f('a.b')], '.'), [{ fila: 0, i: 1, n: 1 }], 'plain text, not a pattern');
console.log('terminal-buscar.test.js OK');
