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

// The bar: one button to go on at most, and only when there is something to do.
const ir = (o) => P.barra(estado(o)).ir;
assert.deepStrictEqual(P.barra(null), { traer: 0, mezclado: false, prs: [], resumen: '', ir: null, ocupado: false });
assert.strictEqual(ir({}), null, 'nothing to save: no button');
assert.strictEqual(ir({ n: 3 }), 'publicar');
assert.strictEqual(ir({ n: 3, remoto: null }), 'guardar', 'not on GitHub: nothing is published');
assert.strictEqual(ir({ subir: 2 }), 'subir');
assert.strictEqual(ir({ n: 1, subir: 2 }), 'publicar');
assert.strictEqual(ir({ subir: 2, remoto: null }), null);
assert.strictEqual(P.barra({ git: false, nuevo: true, n: 1 }).ir, 'guardar');
assert.strictEqual(P.barra({ git: false, nuevo: true, n: 0 }).ir, null, 'an empty folder has nothing to save');
let b = P.barra(estado({ traer: 2, prs: [{ numero: 1, resumen: 'ok' }, { numero: 2, resumen: 'fallo' }] }));
assert.deepStrictEqual([b.traer, b.resumen, b.ir], [2, 'fallo', null]);
b = P.barra(estado({ trabajo: true }));
assert.deepStrictEqual([b.ir, b.ocupado], ['publicar', true]);

// The message that costs nothing.
const F = (...xs) => xs.map((x) => (Array.isArray(x) ? { path: x[0], estado: x[1] } : { path: x, estado: 'M' }));
assert.strictEqual(P.mensajeDeArchivos(F('src/app.js', 'a.css')), 'Cambia app.js y a.css');
assert.strictEqual(P.mensajeDeArchivos(F('src/app.js', 'a.css'), { es: false, tipos: true }), 'chore: update app.js and a.css');
assert.strictEqual(P.mensajeDeArchivos(F(['img/', 'A'])), 'Agrega img');
assert.strictEqual(P.mensajeDeArchivos(F(['a.js', 'D']), { es: false }), 'Remove a.js');
assert.strictEqual(P.mensajeDeArchivos(F('README.md', 'docs/x.md'), { tipos: true }), 'docs: cambia README.md y x.md');
assert.strictEqual(P.mensajeDeArchivos(F(['tests/a.test.js', 'A']), { tipos: true }), 'test: agrega a.test.js');
assert.strictEqual(P.mensajeDeArchivos(F('a', 'b', 'c', 'd', 'e')), 'Cambia a, b y 3 archivos más');
assert.strictEqual(P.mensajeDeArchivos([]), '');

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
assert.deepStrictEqual(P.deUnClic(grupos[0]), ['app.js'], 'ticking a group never ticks what may hold a key');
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

// The branch beside the project's name: only when it says something.
assert.strictEqual(P.ramaQueDice(null), '');
assert.strictEqual(P.ramaQueDice(estado({ remoto: null, rama: 'main', en_base: true })), '', 'without GitHub, «main» means nothing');
assert.strictEqual(P.ramaQueDice(estado({ remoto: null, rama: 'carrito', en_base: false })), 'carrito');
assert.strictEqual(P.ramaQueDice(estado({ rama: 'main', en_base: true })), 'main');

// The sentence says what will happen, with the names in it.
const di = (c) => P.frases({ estado: estado(c.e), elegidos: 1, ...c }).map((f) => f.t.replace(/\{(\w+)\}/g, (_, k) => f.v[k])).join(' ');
assert.strictEqual(di({ destino: 'pr', ramaNueva: 'agrega-carrito', e: { subir: 2 } }),
  'Se crea la rama agrega-carrito, se sube y se abre un pull request contra main. Tus archivos quedan como están. También lleva 2 versiones guardadas en main que no habías subido.');
assert.ok(/^Se crea una rama nueva, se sube/.test(di({ destino: 'pr', ramaNueva: '' })), 'no message yet: no made-up branch name');
assert.ok(/No se publica nada/.test(di({ destino: 'commit' })));
assert.strictEqual(di({ destino: 'commit', e: { remoto: null } }), '1 archivo queda guardado en esta computadora.', 'without GitHub, no branches and nothing about publishing');
assert.ok(/público: lo puede ver cualquiera/.test(di({ destino: 'subir', publico: true })));
assert.ok(/repositorio privado tienda/.test(di({ destino: 'subir', e: { remoto: null }, repo: 'tienda', privado: true })));
assert.ok(/PR 12 \(rama carrito\)/.test(di({ destino: 'pr', sumar: { rama: 'carrito', numero: 12 } })));
assert.ok(/actualiza el PR 9/.test(di({ destino: 'pr', e: { en_base: false, rama: 'x', prs: [{ rama: 'x', numero: 9 }] } })));
assert.ok(/en el navegador/.test(di({ destino: 'pr', ramaNueva: 'x', sinGh: true })));
const pend = [{ archivos: [{ path: 'b' }] }, { archivos: [{ path: 'a' }] }];
assert.ok(P.sigueElMensaje(['a'], pend), 'another file joined: the message stays');
assert.ok(!P.sigueElMensaje(['a', 'c'], pend), 'one of its files was already saved');
assert.ok(!P.sigueElMensaje([], pend) && P.sigueElMensaje([], []), 'a message without files is about what is already saved');
assert.strictEqual(P.verbo({ destino: 'subir', estado: estado(), elegidos: 0 }).t, 'Subir');
assert.deepStrictEqual(P.verbo({ destino: 'pr', estado: estado(), sumar: { numero: 12 } }), { t: 'Actualizar el PR {n}', v: { n: 12 } });

assert.deepStrictEqual([5, 65, 120, 3700].map(P.duracion), ['5 s', '1 min 5 s', '2 min', '1 h 1 min']);
assert.strictEqual(P.esperaChecks([{ resumen: 'ok' }]), 0);
assert.strictEqual(P.esperaChecks([{ resumen: 'ok' }, { resumen: 'corriendo' }]), 20000);
assert.strictEqual(P.esperaChecks([{ resumen: 'sin', _visto: 0, _ahora: 100000 }]), 0);
console.log('publicar-pure OK');
