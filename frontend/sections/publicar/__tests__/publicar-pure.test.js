// node frontend/sections/publicar/__tests__/publicar-pure.test.js
'use strict';
const assert = require('assert');
const P = require('../publicar-pure.js');

// The branch name: same rule as core/publicar.slug_rama.
assert.strictEqual(P.slugRama('feat(tienda): Agregá el botón «Pagar»!\n\ncuerpo'), 'agrega-boton-pagar');
assert.strictEqual(P.slugRama('🎉'), 'cambios');
assert.deepStrictEqual([P.slugRama('the of'), P.slugRama('x'.repeat(90))], ['the-of', 'x'.repeat(36)]);
assert.ok(P.slugRama('fix: ' + 'palabra '.repeat(20)).length <= 36);
assert.strictEqual(P.ramaLibre('x', ['x', 'x-2']), 'x-3');

const estado = (o) => ({ git: true, n: 0, subir: 0, traer: 0, rama: 'main', base: 'main', en_base: true, prs: [],
  remoto: { repo: 'acme/tienda' }, mezclado: null, ...o });

// The bar shows only what applies.
let b = P.barra(estado());
assert.deepStrictEqual([b.visible, b.publicar, b.cambios, b.prs.length, b.traer, b.mas], [true, false, 0, 0, 0, true]);
b = P.barra(estado({ remoto: null }));
assert.deepStrictEqual([b.publicar, b.mas], [false, true], 'all saved, not on GitHub: only the menu, which offers it');
b = P.barra(estado({ n: 3, subir: 1, prs: [{ numero: 1, resumen: 'ok' }, { numero: 2, resumen: 'fallo' }] }));
assert.deepStrictEqual([b.publicar, b.cambios, b.resumen], [true, 3, 'fallo']);
assert.strictEqual(P.barra(estado({ subir: 2 })).publicar, true, 'commits that are not on GitHub count');
assert.deepStrictEqual([P.barra({ git: false, nuevo: true }).empezar, P.barra(null).visible], [true, false]);

// The selection.
const grupos = [
  { id: 'ag4', terminal_id: 4, archivos: [{ path: 'app.js' }, { path: '.env', secreto: true }] },
  { id: 'ag7', terminal_id: 7, archivos: [{ path: 't.js' }] },
  { id: 'otros', archivos: [{ path: 'x.md' }] },
  { id: 'pr:carrito', archivos: [{ path: 'viejo.js' }] },
  { id: 'gen', archivos: [{ path: 'dist/' }] },
];
const sel = P.seleccionInicial(grupos);
assert.deepStrictEqual([...sel], ['app.js', 't.js', 'x.md']);
assert.deepStrictEqual(P.excluidos(grupos, sel), []);
assert.deepStrictEqual(P.excluidos(grupos, new Set(['app.js'])), [7]);

// A follow-up change goes to the PR that already touches that file.
const prs = [{ rama: 'login', propia: true, archivos: ['login.js'] }, { rama: 'carrito', propia: true, archivos: ['app.js'] }];
assert.strictEqual(P.prQueCorresponde(sel, prs), 'carrito');
assert.strictEqual(P.prQueCorresponde(new Set(['nuevo.js']), prs), '');

// Destinations.
assert.deepStrictEqual(P.destinos({ estado: estado(), elegidos: 2 }), { commit: '', subir: '', pr: '' });
assert.ok(P.destinos({ estado: estado({ remoto: null }), elegidos: 2 }).pr);
let d = P.destinos({ estado: estado({ subir: 1 }), elegidos: 0 });
assert.deepStrictEqual([!!d.commit, d.subir, d.pr], [true, '', '']);
d = P.destinos({ estado: estado({ suelta: true, rama: '' }), elegidos: 1 });
assert.deepStrictEqual([!!d.commit, !!d.subir, d.pr], [true, true, '']);
assert.strictEqual(P.destinoInicial({ estado: estado(), elegidos: 1 }, 'pr'), 'pr');
assert.strictEqual(P.destinoInicial({ estado: estado(), elegidos: 1 }, null), 'subir');
assert.strictEqual(P.destinoInicial({ estado: estado(), elegidos: 1 }, 'subir', true), 'pr');
assert.strictEqual(P.destinoInicial({ estado: estado({ remoto: null }), elegidos: 1 }, 'pr'), 'commit');
assert.strictEqual(P.destinoInicial({ estado: estado({ subir: 1 }), elegidos: 0 }, 'commit'), 'subir');

// The sentence says what will happen, with the names in it.
const di = (c) => P.frases({ estado: estado(c.e), elegidos: 1, ...c }).map((f) => f.t.replace(/\{(\w+)\}/g, (_, k) => f.v[k])).join(' ');
assert.strictEqual(di({ destino: 'pr', ramaNueva: 'agrega-carrito', e: { subir: 2 } }),
  'Se crea la rama agrega-carrito, se sube y se abre un pull request contra main. Tus archivos quedan como están. También lleva 2 versiones guardadas en main que no habías subido.');
assert.ok(/^Se crea una rama nueva, se sube/.test(di({ destino: 'pr', ramaNueva: '' })), 'no message yet: no made-up branch name');
assert.ok(/No se publica nada/.test(di({ destino: 'commit' })));
assert.ok(/público: lo puede ver cualquiera/.test(di({ destino: 'subir', publico: true })));
assert.ok(/repositorio privado tienda/.test(di({ destino: 'subir', e: { remoto: null }, repo: 'tienda', privado: true })));
assert.ok(/PR 12 \(rama carrito\)/.test(di({ destino: 'pr', sumar: { rama: 'carrito', numero: 12 } })));
assert.ok(/actualiza el PR 9/.test(di({ destino: 'pr', e: { en_base: false, rama: 'x', prs: [{ rama: 'x', numero: 9 }] } })));
assert.ok(/en el navegador/.test(di({ destino: 'pr', ramaNueva: 'x', sinGh: true })));
assert.deepStrictEqual(P.verbo({ destino: 'pr', estado: estado(), sumar: { numero: 12 } }), { t: 'Actualizar el PR {n}', v: { n: 12 } });

assert.deepStrictEqual([5, 65, 120, 3700].map(P.duracion), ['5 s', '1 min 5 s', '2 min', '1 h 1 min']);
assert.strictEqual(P.esperaChecks([{ resumen: 'ok' }]), 0);
assert.strictEqual(P.esperaChecks([{ resumen: 'ok' }, { resumen: 'corriendo' }]), 20000);
assert.strictEqual(P.esperaChecks([{ resumen: 'sin', _visto: 0, _ahora: 100000 }]), 0);
console.log('publicar-pure OK');
