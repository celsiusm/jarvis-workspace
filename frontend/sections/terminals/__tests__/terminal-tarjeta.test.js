'use strict';
// The tile of a terminal (terminal-tarjeta.js, pure part).
const assert = require('node:assert');
const { detalleUtil, vistaInicial, heredera } = require('../terminal-tarjeta.js');

assert.strictEqual(detalleUtil('Agregá un modo oscuro', 'agregá un modo oscuro con un botón'), '', 'the name already says it');
assert.strictEqual(detalleUtil('Carrito', 'Editando app.js'), 'Editando app.js');
assert.strictEqual(detalleUtil('Carrito', null), '');

assert.strictEqual(vistaInicial(null, null, 'completo'), 'terminal', 'the terminal, unless somebody chose the chat');
assert.strictEqual(vistaInicial(null, 'chat', 'completo'), 'chat');
assert.strictEqual(vistaInicial('terminal', 'chat', 'completo'), 'terminal', 'what was saved for it wins');
assert.strictEqual(vistaInicial('chat', 'chat', null), 'terminal', 'a CLI without a chat');
assert.strictEqual(vistaInicial('<x>', null, 'pie'), 'terminal', 'untrusted value');

assert.strictEqual(heredera(['1', '2', '3'], 2), '3', 'the next one takes over');
assert.strictEqual(heredera(['1', '2', '3'], '3'), '2');
assert.strictEqual(heredera(['1'], 1), null);
assert.strictEqual(heredera([], 1), null);
console.log('terminal-tarjeta.test.js OK');
