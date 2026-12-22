// «Archivos»: what changed, the folders that contain it and the visible rows.
'use strict';
const assert = require('assert');
const F = require('../files.js');

assert.strictEqual(F.marcaDe('M').texto, 'Modificado');
assert.strictEqual(F.marcaDe('U').texto, 'Nuevo', 'untracked = new');
assert.strictEqual(F.marcaDe(undefined), null);

const files = { 'src/app.py': 'M', 'src/ui/nuevo.js': 'U', 'docs/viejo.md': 'D', 'README.md': 'M' };
assert.deepStrictEqual([...F.carpetasConCambios(files)].sort(), ['docs', 'src', 'src/ui']);

// the tree on screen is re-read when files appear or go, not when one is edited
assert.strictEqual(F.cambioElArbol({ a: 'M' }, { a: 'M', b: 'M' }), false);
assert.strictEqual(F.cambioElArbol({ a: 'M' }, { a: 'M', b: 'U' }), true);
assert.strictEqual(F.cambioElArbol({ b: 'U' }, {}), true, 'deleted (or committed) before we knew');
assert.strictEqual(F.cambioElArbol({}, { c: 'D' }), true);

const arbol = [
  { name: 'src', path: 'src', type: 'dir', children: [
    { name: 'ui', path: 'src/ui', type: 'dir', children: [{ name: 'nuevo.js', path: 'src/ui/nuevo.js', type: 'file' }] },
    { name: 'app.py', path: 'src/app.py', type: 'file' },
    { name: 'util.py', path: 'src/util.py', type: 'file' }] },
  { name: 'tests', path: 'tests', type: 'dir', children: [{ name: 'test_app.py', path: 'tests/test_app.py', type: 'file' }] },
  { name: 'README.md', path: 'README.md', type: 'file' },
];

// cerrado: solo el primer nivel; las carpetas con cambios llevan punto
let f = F.filas(arbol, { files });
assert.deepStrictEqual(f.map((x) => x.path), ['src', 'tests', 'README.md']);
assert.strictEqual(f[0].cambios, true);
assert.strictEqual(f[1].cambios, false);
assert.strictEqual(f[2].marca.cls, 'm');

// abriendo src: sus hijos con un nivel más de profundidad
f = F.filas(arbol, { files, abiertas: new Set(['src']) });
assert.deepStrictEqual(f.map((x) => `${x.depth}:${x.path}`), ['0:src', '1:src/ui', '1:src/app.py', '1:src/util.py', '0:tests', '0:README.md']);

// filtro: solo coincidencias y sus carpetas, todo abierto
f = F.filas(arbol, { files, filtro: 'util' });
assert.deepStrictEqual(f.map((x) => x.path), ['src', 'src/util.py']);
assert.ok(f[0].abierta);
assert.deepStrictEqual(F.filas(arbol, { files, filtro: 'nada-así' }), []);

assert.deepStrictEqual(F.ancestros('src/ui/nuevo.js'), ['src', 'src/ui']);
assert.deepStrictEqual(F.ancestros('README.md'), []);

console.log('files: ok');
