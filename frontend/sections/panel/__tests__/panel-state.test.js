'use strict';
// node frontend/sections/panel/__tests__/panel-state.test.js
const assert = require('assert');
const { siguiente, acotar, tabValida, TABS, MIN, TERMINAL } = require('../panel.js');

const S = (x) => ({ abierto: false, tab: 'review', max: false, nuevo: {}, ...x });
const hacer = (s, ...as) => as.reduce(siguiente, s);

// open, close, toggle
assert.deepStrictEqual(siguiente(S(), { tipo: 'abrir' }), S({ abierto: true }));
assert.deepStrictEqual(siguiente(S(), { tipo: 'abrir', tab: 'files' }), S({ abierto: true, tab: 'files' }));
assert.deepStrictEqual(siguiente(S(), { tipo: 'abrir', tab: 'mobile' }), S({ abierto: true }), 'a tab that does not exist opens where it was');
assert.deepStrictEqual(hacer(S({ tab: 'jarvis' }), { tipo: 'alternar' }, { tipo: 'alternar' }), S({ tab: 'jarvis' }));

// closing leaves it at its normal size for the next time
assert.strictEqual(hacer(S({ abierto: true }), { tipo: 'maximizar', valor: true }, { tipo: 'cerrar' }, { tipo: 'abrir' }).max, false);
assert.strictEqual(siguiente(S(), { tipo: 'maximizar', valor: true }).max, false, 'a closed panel cannot be maximized');
assert.strictEqual(hacer(S({ abierto: true, max: true }), { tipo: 'abrir', tab: 'preview' }).max, true, 'changing tabs keeps it maximized');

// the dot: only for a tab nobody is looking at, gone when it is looked at
assert.deepStrictEqual(siguiente(S({ abierto: true, tab: 'jarvis' }), { tipo: 'avisar', tab: 'jarvis' }).nuevo, {});
assert.deepStrictEqual(siguiente(S({ tab: 'jarvis' }), { tipo: 'avisar', tab: 'jarvis' }).nuevo, { jarvis: true }, 'closed: nobody sees it');
assert.deepStrictEqual(siguiente(S(), { tipo: 'avisar', tab: 'tasks' }).nuevo, {});
const con = S({ abierto: true, nuevo: { jarvis: true, files: true } });
assert.deepStrictEqual(siguiente(con, { tipo: 'abrir', tab: 'files' }).nuevo, { jarvis: true });
assert.deepStrictEqual(con.nuevo, { jarvis: true, files: true }, 'the reducer does not touch what it receives');

// the width
assert.strictEqual(acotar(100, 1200), MIN);
assert.strictEqual(acotar(5000, 1200), 1200 - TERMINAL, 'a terminal is never left under its minimum');
assert.strictEqual(acotar(500, 400), MIN, 'no room for both: the panel keeps its own minimum');
assert.strictEqual(acotar(512.4, 0), 512, 'not measured yet: as it comes');

assert.strictEqual(tabValida('web'), 'review');
assert.strictEqual(tabValida(null), 'review');
assert.ok(TABS.every((t) => tabValida(t) === t));
console.log('OK panel');
