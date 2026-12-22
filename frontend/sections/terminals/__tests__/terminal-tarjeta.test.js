'use strict';
// What the header of a terminal says (terminal-tarjeta.js, pure part).
const assert = require('node:assert');
const { estadoTarjeta, tipLogo, detalleUtil } = require('../terminal-tarjeta.js');

const e = (a, x) => estadoTarjeta(a, x).estado;
assert.strictEqual(e(null), '', 'nothing known yet');
assert.strictEqual(e({ estado: 'trabajando' }, { trabajando: true }), 'trabajando');
assert.strictEqual(e({ estado: 'arrancando', tipo_ia: 'claude' }, {}), 'trabajando');
assert.strictEqual(e({ estado: 'arrancando', tipo_ia: 'manual' }, {}), '', 'a shell has nothing to start');
assert.strictEqual(e({ estado: 'esperando' }, {}), 'espera');
assert.strictEqual(e({ atencion: { motivo: 'espera' } }, { trabajando: true }), 'espera', 'needing you beats working');
assert.strictEqual(e({ atencion: { motivo: 'limite' } }), 'error');
assert.strictEqual(e({ atencion: { motivo: 'algo-nuevo' } }), 'error', 'an unknown reason still shows');
assert.strictEqual(e({ estado: 'caido' }), 'error');
// the WS edge arrives before the row
assert.strictEqual(e(null, { aviso: 'espera' }), 'espera');
assert.strictEqual(e({ estado: 'libre' }, { aviso: 'fin' }), 'fin');
assert.strictEqual(e({ estado: 'trabajando' }, { aviso: 'mensaje', trabajando: true }), 'trabajando', 'a message does not stop it');
assert.strictEqual(e({ estado: 'trabajando' }, { aviso: 'espera', trabajando: true }), 'trabajando', 'it went on: the old mark is stale');

const q = estadoTarjeta({ estado: 'esperando', pregunta: { pregunta: '¿Instalo la dependencia?' } });
assert.deepStrictEqual([q.texto, q.porque], ['Te necesita', '¿Instalo la dependencia?']);
assert.strictEqual(tipLogo('Claude Code', q), 'Claude Code · te necesita: ¿Instalo la dependencia?');
assert.strictEqual(tipLogo('Shell', estadoTarjeta(null)), 'Shell · en reposo');

assert.strictEqual(detalleUtil('Agregá un modo oscuro', 'agregá un modo oscuro con un botón'), '', 'the name already says it');
assert.strictEqual(detalleUtil('Carrito', 'Editando app.js'), 'Editando app.js');
assert.strictEqual(detalleUtil('Carrito', null), '');
console.log('terminal-tarjeta.test.js OK');
