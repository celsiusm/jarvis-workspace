'use strict';
// Todas | Una (terminal-vista.js, pure part).
const assert = require('node:assert');
const { resolver, leer, lugar } = require('../terminal-vista.js');

assert.deepStrictEqual(resolver('una', 7, [3, 7]), { modo: 'una', foco: '7' });
assert.deepStrictEqual(resolver('una', '9', ['3', '7']), { modo: 'una', foco: '3' }, 'the remembered one is gone');
assert.deepStrictEqual(resolver('una', 7, [7]), { modo: 'todas', foco: null }, 'one terminal: nothing to choose');
assert.deepStrictEqual(resolver('todas', 7, [3, 7]), { modo: 'todas', foco: null });
assert.deepStrictEqual(resolver('una', 7, null), { modo: 'todas', foco: null });

assert.deepStrictEqual(leer('{"m":"foco","id":"4"}'), { modo: 'una', foco: '4' });
for (const x of [null, '', 'no json', '[]', '{"m":"otro"}']) assert.strictEqual(leer(x).modo, 'todas', String(x));
assert.deepStrictEqual(leer('{"m":"foco","id":"<img>"}'), { modo: 'una', foco: null }, 'untrusted id');

// Dropping a tab: how many of the others end up before it
assert.strictEqual(lugar([50, 150, 250], 10), 0);
assert.strictEqual(lugar([50, 150, 250], 160), 2);
assert.strictEqual(lugar([50, 150, 250], 999), 3);
assert.strictEqual(lugar([], 5), 0);
console.log('terminal-vista.test.js OK');
