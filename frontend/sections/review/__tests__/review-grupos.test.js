'use strict';
const assert = require('node:assert');
const R = require('../review-grupos.js');

// separarArtefactos: lo que generan las herramientas (.workspace/, dist/, logs)
// sale de su grupo y va a un grupo propio AL FINAL, marcado como artefacto.
{
  const clase = { 'a.py': 'real', '.workspace/': 'artefacto', 'dist/x.js': 'artefacto', 'b.md': 'real' };
  const out = R.separarArtefactos([
    { id: 'ag1', nombre: 'Backend', archivos: [{ path: 'a.py' }, { path: 'dist/x.js' }] },
    { id: 'sin', nombre: 'Sin atribuir', archivos: [{ path: '.workspace/' }, { path: 'b.md' }] },
  ], p => clase[p]);
  assert.deepStrictEqual(out.map(g => g.id), ['ag1', 'sin', 'gen']);
  assert.deepStrictEqual(out[0].archivos.map(f => f.path), ['a.py']);
  assert.deepStrictEqual(out[1].archivos.map(f => f.path), ['b.md']);
  assert.strictEqual(out[2].artefacto, true);
  assert.deepStrictEqual(out[2].archivos.map(f => f.path), ['dist/x.js', '.workspace/']);
}
// Grupos que quedan vacíos desaparecen; sin artefactos no hay grupo 'gen'.
{
  const out = R.separarArtefactos([
    { id: 'sin', nombre: 'Sin atribuir', archivos: [{ path: '.workspace/' }] },
    { id: 'ag2', nombre: 'Tests', archivos: [{ path: 't.py' }] },
  ], p => (p === '.workspace/' ? 'artefacto' : 'real'));
  assert.deepStrictEqual(out.map(g => g.id), ['ag2', 'gen']);
  const sin = R.separarArtefactos([{ id: 'all', nombre: 'C', archivos: [{ path: 'x' }] }], () => 'real');
  assert.deepStrictEqual(sin.map(g => g.id), ['all']);
}
// Clase desconocida (backend viejo sin 'clase') = real: nunca esconder trabajo.
{
  const out = R.separarArtefactos([{ id: 'all', nombre: 'C', archivos: [{ path: 'x' }] }], () => undefined);
  assert.deepStrictEqual(out.map(g => g.id), ['all']);
}

// statTexto: sin números reales (carpeta nueva, binario) NO se inventa «+· −·».
assert.deepStrictEqual(R.statTexto('3', '0'), { mas: '+3', menos: '−0' });
assert.deepStrictEqual(R.statTexto(12, 4), { mas: '+12', menos: '−4' });
assert.strictEqual(R.statTexto('·', '·'), null);
assert.strictEqual(R.statTexto('-', '-'), null);          // git numstat de binarios
assert.strictEqual(R.statTexto(undefined, undefined), null);
console.log('review-grupos.test.js OK');

// estadoGrupo: el checkbox del grupo (todos / algunos = indeterminado / ninguno).
{
  const sel = new Set(['a.py', 'b.md']);
  assert.strictEqual(R.estadoGrupo(['a.py', 'b.md'], sel), 'todos');
  assert.strictEqual(R.estadoGrupo(['a.py', 'c.js'], sel), 'algunos');
  assert.strictEqual(R.estadoGrupo(['c.js'], sel), 'ninguno');
  assert.strictEqual(R.estadoGrupo([], sel), 'ninguno', 'grupo vacío no queda tildado');
  assert.strictEqual(R.estadoGrupo(['a.py'], null), 'ninguno');
}
console.log('review-grupos: estadoGrupo ok');

// statDeEntrada: a file /review only knows as its new FOLDER («web/») comes from
// /review/by-agent alone — it showed «M» with no numbers (E2E 2026-12).
{
  const diff = 'diff --git a/web/index.html b/web/index.html\nnew file mode 100644\n--- /dev/null\n+++ b/web/index.html\n@@ -0,0 +1,3 @@\n+<!doctype html>\n+<title>x</title>\n+<h1>x</h1>\n';
  assert.deepStrictEqual(R.statDeEntrada({ status: '??', diff }), { mas: 3, menos: 0, estado: 'A' });
  assert.deepStrictEqual(R.statDeEntrada({ status: 'M', diff: '--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n' }),
    { mas: 1, menos: 1, estado: 'M' });
  assert.deepStrictEqual(R.statDeEntrada({ status: 'R100', diff: '' }), { mas: 0, menos: 0, estado: 'R' });
  assert.strictEqual(R.statDeEntrada(null), null);
}
console.log('review-grupos: statDeEntrada ok');
