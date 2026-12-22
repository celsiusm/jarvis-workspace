'use strict';
// node frontend/sections/files/__tests__/files.test.js
const assert = require('assert');
const P = require('../files-pure.js');

const f = (path) => ({ type: 'file', name: path.split('/').pop(), path });
const d = (path, children) => ({ type: 'dir', name: path.split('/').pop(), path, children });
const arbol = [d('src', [d('src/ui', [f('src/ui/menu.js')]), f('src/app.js')]), f('README.md')];
const ver = (o) => P.filas(arbol, o).map((r) => '  '.repeat(r.depth) + (r.tipo === 'hueco' ? '▢' : r.name) + (r.marca ? ` (${r.marca})` : '') + (r.cambios ? ' •' : ''));

assert.deepStrictEqual(ver(), ['src', 'README.md']);
assert.deepStrictEqual(ver({ abiertas: new Set(['src', 'src/ui']), files: { 'src/ui/menu.js': 'M', 'README.md': 'U', 'src/borrado.js': 'D' } }),
  ['src •', '  ui •', '    menu.js (Modificado)', '  app.js', 'README.md (Nuevo)']);
// git names a folder that is all new only once
assert.deepStrictEqual(ver({ abiertas: new Set(['src', 'src/ui']), files: { 'src/ui/': 'U' } }), ['src •', '  ui •', '    menu.js (Nuevo)', '  app.js', 'README.md']);
assert.deepStrictEqual(['a/b/c.js', 'a/x.js', 'm.js'].map((p) => P.codigoDe({ 'a/b/': 'U', 'm.js': 'M' }, p)), ['U', '', 'M']);
// a new file gets its name where it is going to be
assert.deepStrictEqual(ver({ hueco: { dir: '' } }), ['▢', 'src', 'README.md']);
assert.deepStrictEqual(ver({ hueco: { dir: 'src' }, abiertas: new Set(['src']) }), ['src', '  ▢', '  ui', '  app.js', 'README.md']);

assert.ok(P.cambioElArbol({ a: 'U' }, {}));
assert.ok(!P.cambioElArbol({ a: 'M' }, {}), 'editing a file does not change the tree');
assert.deepStrictEqual(P.ancestros('a/b/c.js'), ['a', 'a/b']);
assert.strictEqual(P.carpetaDe('a/b/c.js'), 'a/b');
assert.strictEqual(P.carpetaDe('c.js'), '');
assert.strictEqual(P.unir('', 'x'), 'x');

const lista = ['src/carrito.js', 'tests/un-carrito.test.js', 'carrito/index.html', '.jarvis/carrito.md', 'app.js'].map(f);
assert.deepStrictEqual(P.porNombre(lista, 'Carrito').map((x) => x.path), ['src/carrito.js', 'tests/un-carrito.test.js', 'carrito/index.html', '.jarvis/carrito.md']);
assert.deepStrictEqual(P.porNombre(lista, ' '), []);
assert.strictEqual(P.porNombre(lista, 'carrito', 2).length, 2);

assert.deepStrictEqual(P.porArchivo([{ path: 'a', linea: 1 }, { path: 'b', linea: 9 }, { path: 'a', linea: 3 }]).map((x) => [x.path, x.lineas.map((l) => l.linea)]), [['a', [1, 3]], ['b', [9]]]);

assert.deepStrictEqual(P.nombreValido(' src//nuevo.js/ '), { nombre: 'src/nuevo.js' });
for (const mal of ['', '  ', '/', '../x', 'a/./b', '..']) assert.ok(P.nombreValido(mal).error, JSON.stringify(mal));
console.log('OK files');
