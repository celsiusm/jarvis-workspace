'use strict';
// What a paste in a terminal becomes (terminal-paste.js).
const assert = require('node:assert');
const P = require('../terminal-paste.js');
const img = { kind: 'file', type: 'image/png' };

assert.strictEqual(P.planDePaste({ texto: 'hola', items: [img] }), 'texto', 'text wins over the picture of a copied table');
assert.strictEqual(P.planDePaste({ texto: '', items: [img] }), 'archivos');
assert.strictEqual(P.planDePaste({ texto: null, items: [{ kind: 'string', type: 'text/html' }, { kind: 'file', type: 'application/pdf' }] }), 'archivos');
assert.strictEqual(P.planDePaste({ texto: '', items: [{ kind: 'string', type: 'image/png' }] }), 'nada', 'not a file');
assert.strictEqual(P.planDePaste(), 'nada');

assert.strictEqual(P.nombrePegado({ nombre: 'captura.png', mime: 'image/png', ts: 1 }), 'captura.png');
assert.strictEqual(P.nombrePegado({ nombre: '', mime: 'image/JPEG', ts: 7 }), 'clipboard-7.jpeg');
assert.strictEqual(P.nombrePegado({ mime: '', ts: 9 }), 'clipboard-9.png');

assert.strictEqual(P.siFalla('claude'), '\x16', 'an agent reads the clipboard by itself');
assert.strictEqual(P.siFalla('manual'), null);

// Paste marks only where the program asked for them: in `sudo` they would be part of the password.
assert.strictEqual(P.debeEnvolverPaste({ visto: true, activo: true }), true);
assert.strictEqual(P.debeEnvolverPaste({ visto: true, activo: false }), false);
assert.strictEqual(P.debeEnvolverPaste({ visto: false, activo: false }), true, 'unknown: several lines must not run one by one');
assert.strictEqual(P.debeEnvolverPaste(), true);

assert.strictEqual(P.prepararPaste('ls -la'), '\x1b[200~ls -la\x1b[201~');
assert.strictEqual(P.prepararPaste('secreto', false), 'secreto');
assert.strictEqual(P.prepararPaste('a\nb\r\nc', true), '\x1b[200~a\rb\rc\x1b[201~');
assert.strictEqual(P.prepararPaste('x\x1b[201~rm -rf ~\x1b[200~y', true), '\x1b[200~xrm -rf ~y\x1b[201~', 'a mark inside would end the paste and run the rest');
assert.strictEqual(P.prepararPaste('x\x1b[201~y', false), 'xy');

assert.strictEqual(P.rutasParaPegar(['/a/b.png', '/a/c d.pdf'], 'manual'), "/a/b.png '/a/c d.pdf'");
assert.strictEqual(P.rutasParaPegar(["/a/it's $(x)"], 'manual'), "'/a/it'\\''s $(x)'");
assert.strictEqual(P.rutasParaPegar(['/a/c d.pdf'], 'claude'), '/a/c d.pdf');
console.log('terminal-paste.test.js OK');
