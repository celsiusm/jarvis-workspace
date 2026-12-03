// Editor: barras de cambios del margen (hunks de /files/git-diff) y el ancho
// recordado por proyecto.
'use strict';
const assert = require('assert');
const E = require('../editor-slide.js');

let m = E.marcasDeHunks([{ start: 3, end: 5, type: 'mod' }, { start: 10, end: 10, type: 'add' }, { start: 20, end: 20, type: 'del' }]);
assert.deepStrictEqual(m.porLinea, { 3: 'mod', 4: 'mod', 5: 'mod', 10: 'add', 20: 'del' });
assert.strictEqual(m.cambiadas, 4, 'los borrados no suman líneas');
// un borrado en una línea que también cambió no pisa la marca
m = E.marcasDeHunks([{ start: 2, end: 2, type: 'add' }, { start: 2, end: 2, type: 'del' }]);
assert.strictEqual(m.porLinea[2], 'add');
// archivo nuevo entero (untracked): todo agregado
m = E.marcasDeHunks([{ start: 1, end: 3, type: 'add' }]);
assert.deepStrictEqual(m.porLinea, { 1: 'add', 2: 'add', 3: 'add' });
assert.deepStrictEqual(E.marcasDeHunks(null), { porLinea: {}, cambiadas: 0 });
assert.deepStrictEqual(E.marcasDeHunks([{ start: 0, end: -1, type: 'mod' }]).porLinea, { 1: 'mod' }, 'rangos raros no rompen');

// ancho: el guardado, acotado a [320, 72% del contenido]; sin guardado, 600
assert.strictEqual(E.anchoInicial(NaN, 1400), 600);
assert.strictEqual(E.anchoInicial(700, 1400), 700);
assert.strictEqual(E.anchoInicial(200, 1400), 320);
assert.strictEqual(E.anchoInicial(1300, 1400), 1008);
assert.strictEqual(E.anchoInicial(NaN, 300), 320, 'contenido chico: gana el mínimo');
assert.strictEqual(E.anchoInicial(NaN, 832), 416, 'sin ancho guardado: a lo sumo la mitad del contenido');

console.log('editor-slide: ok');
