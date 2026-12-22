'use strict';
// node frontend/shell/__tests__/teclas.test.js
const assert = require('assert');
const { TABLA, atajoDe } = require('../teclas.js');

const tecla = (key, code, m = {}) => Object.assign({ key, code, ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }, m);
const id = (e) => (atajoDe(e) || {}).id;

assert.strictEqual(id(tecla('k', 'KeyK')), 'buscar');
assert.strictEqual(id(tecla('p', 'KeyP')), 'archivo');
assert.strictEqual(id(tecla('E', 'KeyE', { shiftKey: true })), 'panel');
assert.strictEqual(id(tecla('.', 'Period')), 'alternar');
assert.strictEqual(id(tecla('k', 'KeyK', { ctrlKey: false, metaKey: true })), 'buscar', '⌘ on a Mac');
assert.deepStrictEqual(atajoDe(tecla('3', 'Digit3')), { id: 'proyecto', n: 3 });
assert.deepStrictEqual(atajoDe(tecla('"', 'Digit3')), { id: 'proyecto', n: 3 }, 'layouts whose digits need Shift');

// The layout rules, not the position: on Dvorak the K sits on another key.
assert.strictEqual(id(tecla('k', 'KeyV')), 'buscar');
assert.strictEqual(id(tecla('t', 'KeyK')), undefined);
assert.strictEqual(id(tecla('л', 'KeyK')), 'buscar', 'a layout without Latin letters goes by position');

// What a shell or a CLI uses reaches it untouched.
for (const l of 'abcdehijlmnoqrstuvwxyz') assert.strictEqual(id(tecla(l, `Key${l.toUpperCase()}`)), undefined, `Ctrl+${l}`);
assert.strictEqual(id(tecla('k', 'KeyK', { altKey: true })), undefined, 'AltGr types symbols');
assert.strictEqual(id({ key: 'k', code: 'KeyK' }), undefined);

// Chords a browser never hands over to a page.
const reservados = new Set(['ctrl n', 'ctrl t', 'ctrl w', 'ctrl shift n', 'ctrl shift t', 'ctrl shift w', 'ctrl shift p']);
for (const a of TABLA) if (a.letra) assert.ok(!reservados.has(`ctrl ${a.shift ? 'shift ' : ''}${a.letra}`), a.id);
// No chord twice.
const usados = TABLA.filter((a) => !a.control).map((a) => `${!!a.shift} ${a.letra || a.signo || a.codigo || 'digito'}`);
assert.strictEqual(new Set(usados).size, usados.length);
console.log('teclas.test.js OK');
