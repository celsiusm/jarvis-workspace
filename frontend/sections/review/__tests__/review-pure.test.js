// node frontend/sections/review/__tests__/review-pure.test.js
'use strict';
const assert = require('assert');
const R = require('../review-pure.js');

const diff = `diff --git a/app.js b/app.js
index 1..2 100644
--- a/app.js
+++ b/app.js
@@ -1,4 +1,5 @@
 uno
-dos
+DOS
+dos y medio
 tres
\\ No newline at end of file
@@ -40,2 +41 @@ function pagar() {
 a
--- no es un encabezado
`;
const t = R.parsearDiff(diff);
assert.strictEqual(t.length, 2);
assert.deepStrictEqual(t[0].filas.map((f) => [f.t, f.v, f.n, f.s]), [
  [' ', 1, 1, 'uno'], ['-', 2, null, 'dos'], ['+', null, 2, 'DOS'], ['+', null, 3, 'dos y medio'], [' ', 3, 4, 'tres']]);
assert.strictEqual(t[1].cab, 'function pagar() {');
assert.deepStrictEqual(t[1].filas.map((f) => [f.t, f.v, f.n, f.s]), [[' ', 40, 41, 'a'], ['-', 41, null, '-- no es un encabezado']]);
assert.deepStrictEqual(R.parsearDiff('@@ -0,0 +1 @@\n+x\r').map((h) => h.filas), [[{ t: '+', v: null, n: 1, s: 'x' }]]);
assert.deepStrictEqual(R.parsearDiff(''), []);

const autor = R.autores([{ terminal_id: 4, archivos: [{ path: 'a' }, { path: 'b' }] }, { id: 'otros', archivos: [{ path: 'c' }] }]);
const { porAutor, huerfanas } = R.repartir([{ path: 'a', i: 1 }, { path: 'c', i: 2 }, { path: 'b', i: 3 }], autor);
assert.deepStrictEqual([...porAutor].map(([k, v]) => [k, v.map((x) => x.i)]), [[4, [1, 3]]]);
assert.deepStrictEqual(huerfanas.map((x) => x.i), [2]);

assert.deepStrictEqual(R.partirRuta('src/tienda/app.js'), { archivo: 'app.js', carpeta: 'src/tienda' });
assert.deepStrictEqual(R.partirRuta('app.js'), { archivo: 'app.js', carpeta: '' });
assert.deepStrictEqual(R.partirRuta('web/dist/'), { archivo: 'dist/', carpeta: 'web' });
console.log('review-pure OK');
