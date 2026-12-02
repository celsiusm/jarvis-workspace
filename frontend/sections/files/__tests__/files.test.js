// Pestaña «Archivos»: marcas de git, carpetas con cambios, borrados en «Cambios»
// y las filas visibles (con y sin filtro).
'use strict';
const assert = require('assert');
const F = require('../files.js');

assert.deepStrictEqual(F.marcaDe('M'), { letra: 'M', cls: 'm' });
assert.deepStrictEqual(F.marcaDe('U'), { letra: 'A', cls: 'a' }, 'sin seguimiento = nuevo');
assert.deepStrictEqual(F.marcaDe('D'), { letra: 'D', cls: 'd' });
assert.strictEqual(F.marcaDe(undefined), null);

const files = { 'src/app.py': 'M', 'src/ui/nuevo.js': 'U', 'docs/viejo.md': 'D', 'README.md': 'M' };
assert.deepStrictEqual([...F.carpetasConCambios(files)].sort(), ['docs', 'src', 'src/ui']);
assert.strictEqual(F.contarCambios(files), 4);
assert.strictEqual(F.contarCambios(null), 0);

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
assert.deepStrictEqual(f[2].marca, { letra: 'M', cls: 'm' });

// abriendo src: sus hijos con un nivel más de profundidad
f = F.filas(arbol, { files, abiertas: new Set(['src']) });
assert.deepStrictEqual(f.map((x) => `${x.depth}:${x.path}`), ['0:src', '1:src/ui', '1:src/app.py', '1:src/util.py', '0:tests', '0:README.md']);

// filtro: solo coincidencias y sus carpetas, todo abierto
f = F.filas(arbol, { files, filtro: 'util' });
assert.deepStrictEqual(f.map((x) => x.path), ['src', 'src/util.py']);
assert.ok(f[0].abierta);
assert.deepStrictEqual(F.filas(arbol, { files, filtro: 'nada-así' }), []);

// «Cambios»: solo lo modificado, incluidos los borrados (ya no están en disco)
const conB = F.conBorrados(arbol, files);
assert.ok(arbol.every((n) => n.path !== 'docs'), 'no toca el árbol original');
f = F.filas(conB, { files, soloCambios: true });
assert.deepStrictEqual(f.map((x) => x.path), ['docs', 'docs/viejo.md', 'src', 'src/ui', 'src/ui/nuevo.js', 'src/app.py', 'README.md']);
assert.ok(f.find((x) => x.path === 'docs/viejo.md').borrado);
assert.deepStrictEqual(f.find((x) => x.path === 'docs/viejo.md').marca, { letra: 'D', cls: 'd' });

// filtro + cambios a la vez
f = F.filas(conB, { files, soloCambios: true, filtro: 'app' });
assert.deepStrictEqual(f.map((x) => x.path), ['src', 'src/app.py']);

assert.deepStrictEqual(F.ancestros('src/ui/nuevo.js'), ['src', 'src/ui']);
assert.deepStrictEqual(F.ancestros('README.md'), []);

console.log('files: ok');
