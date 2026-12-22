'use strict';
// Mosaico | Foco (terminal-vista.js, pure part).
const assert = require('node:assert');
const { resolver, leer } = require('../terminal-vista.js');

assert.deepStrictEqual(resolver('foco', 7, [3, 7]), { modo: 'foco', foco: '7' });
assert.deepStrictEqual(resolver('foco', '9', ['3', '7']), { modo: 'foco', foco: '3' }, 'the remembered one is gone');
assert.deepStrictEqual(resolver('foco', 7, [7]), { modo: 'mosaico', foco: null }, 'one terminal: nothing to choose');
assert.deepStrictEqual(resolver('mosaico', 7, [3, 7]), { modo: 'mosaico', foco: null });
assert.deepStrictEqual(resolver('foco', 7, null), { modo: 'mosaico', foco: null });

assert.deepStrictEqual(leer('{"m":"foco","id":"4"}'), { modo: 'foco', foco: '4' });
for (const x of [null, '', 'no json', '[]', '{"m":"otro"}']) assert.strictEqual(leer(x).modo, 'mosaico', String(x));
assert.deepStrictEqual(leer('{"m":"foco","id":"<img>"}'), { modo: 'foco', foco: null }, 'untrusted id');
console.log('terminal-vista.test.js OK');
