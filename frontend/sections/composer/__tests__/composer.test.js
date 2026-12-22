'use strict';
const assert = require('node:assert');
const P = require('../composer-pure.js');

// disparador
assert.deepStrictEqual(P.disparador('/com', 4), { tipo: 'comando', q: 'com', desde: 0 });
assert.deepStrictEqual(P.disparador('/', 1), { tipo: 'comando', q: '', desde: 0 });
assert.strictEqual(P.disparador('mirá /com', 9), null, 'a command is the first thing written');
assert.strictEqual(P.disparador('/model opus', 11), null, 'its argument is not a command');
assert.strictEqual(P.disparador('/home/ana/x', 11), null, 'a path is not a command');
assert.deepStrictEqual(P.disparador('mirá @src/ap', 12), { tipo: 'mencion', q: 'src/ap', desde: 5 });
assert.deepStrictEqual(P.disparador('mirá\n@', 6), { tipo: 'mencion', q: '', desde: 5 });
assert.strictEqual(P.disparador('ana@mail', 8), null, 'an email is not a file');
assert.strictEqual(P.disparador('@app.js listo', 13), null);
assert.deepStrictEqual(P.disparador('@ap y más', 3), { tipo: 'mencion', q: 'ap', desde: 0 }, 'only what is before the caret');

// pasoHistorial
const lista = ['uno', 'dos'];
assert.deepStrictEqual(P.pasoHistorial('ArrowUp', { lista, i: null, texto: '' }), { i: 1, texto: 'dos' });
assert.deepStrictEqual(P.pasoHistorial('ArrowUp', { lista, i: 1, texto: 'dos' }), { i: 0, texto: 'uno' });
assert.strictEqual(P.pasoHistorial('ArrowUp', { lista, i: 0, texto: 'uno' }), null, 'nothing older');
assert.deepStrictEqual(P.pasoHistorial('ArrowDown', { lista, i: 1, texto: 'dos' }), { i: 2, texto: '' });
assert.strictEqual(P.pasoHistorial('ArrowDown', { lista, i: null, texto: '' }), null);
assert.strictEqual(P.pasoHistorial('ArrowUp', { lista, i: null, texto: 'algo mío' }), null, 'your text is not replaced');
assert.strictEqual(P.pasoHistorial('ArrowUp', { lista, i: 1, texto: 'dos y más' }), null, 'edited: it is yours now');
assert.strictEqual(P.pasoHistorial('ArrowUp', { lista: [], i: null, texto: '' }), null);
assert.strictEqual(P.pasoHistorial('ArrowUp', { lista, i: 9, texto: '' }).texto, 'dos', 'the list got shorter');

// accion
const A = (x) => P.accion({ texto: '', ...x });
assert.strictEqual(A({}), 'nada');
assert.strictEqual(A({ texto: '  \n' }), 'nada');
assert.strictEqual(A({ texto: 'hola' }), 'enviar');
assert.strictEqual(A({ adjuntos: 1 }), 'enviar');
assert.strictEqual(A({ puedeVacio: true }), 'enviar');
assert.strictEqual(A({ trabajando: true }), 'frenar');
assert.strictEqual(A({ trabajando: true, texto: 'y además' }), 'encolar');
assert.strictEqual(A({ trabajando: true, bloqueado: true }), 'frenar', 'you can always stop it');
assert.strictEqual(A({ texto: 'hola', bloqueado: true }), 'nada');

// esPegadoLargo, alto, mover, numero
assert.strictEqual(P.esPegadoLargo('x'.repeat(6000)), false);
assert.strictEqual(P.esPegadoLargo('x'.repeat(6001)), true);
assert.strictEqual(P.esPegadoLargo('\n'.repeat(101)), true);
assert.deepStrictEqual(P.alto(10, 21, 10), { px: 21, scroll: false });
assert.deepStrictEqual(P.alto(63, 21, 10), { px: 63, scroll: false });
assert.deepStrictEqual(P.alto(400, 21, 10), { px: 210, scroll: true });
assert.strictEqual(P.mover(2, 'ArrowDown', 3), 0);
assert.strictEqual(P.mover(0, 'ArrowUp', 3), 2);
assert.strictEqual(P.mover(0, 'Enter', 3), null);
assert.strictEqual(P.mover(0, 'ArrowDown', 0), null);
assert.strictEqual(P.numero('2', 3), 1);
assert.strictEqual(P.numero('4', 3), null);
assert.strictEqual(P.numero('0', 3), null);

// drafts
let d = P.guardarBorrador(null, 'a', { texto: 'hola' }, 1);
assert.deepStrictEqual(P.leerBorrador(d, 'a'), { texto: 'hola', adjuntos: [] });
d = P.guardarBorrador(d, 'b', { texto: '', adjuntos: [{ nombre: 'x.png' }] }, 2);
assert.deepStrictEqual(P.leerBorrador(d, 'b').adjuntos, [{ nombre: 'x.png' }]);
d = P.guardarBorrador(d, 'a', { texto: '' }, 3);
assert.ok(!('a' in d), 'an empty draft takes no room');
for (let i = 0; i < 60; i++) d = P.guardarBorrador(d, 'k' + i, { texto: 't' }, 10 + i);
assert.strictEqual(Object.keys(d).length, P.MAX_LUGARES);
assert.ok('k59' in d && !('b' in d), 'the oldest go first');
assert.deepStrictEqual(P.leerBorrador('roto', 'a'), { texto: '', adjuntos: [] });
assert.deepStrictEqual(P.leerBorrador({ a: { t: 3, a: 'x' } }, 'a'), { texto: '', adjuntos: [] });

// opcionInicial: never the one that asks to write
assert.strictEqual(P.opcionInicial([{ pideTexto: 'x' }, { texto: 'Sí' }]), 1);
assert.strictEqual(P.opcionInicial([]), 0);

console.log('composer.test.js OK');
