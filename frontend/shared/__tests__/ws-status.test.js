// The wait before reconnecting (shared/ws-status.js).
'use strict';
const assert = require('assert');
require('../ws-status.js');
const { proximoDelay } = globalThis.WsStatus._pure;

assert.strictEqual(proximoDelay(0), 1500);
assert.strictEqual(proximoDelay(1), 3000,  '2do: 3s');
assert.strictEqual(proximoDelay(2), 6000,  '3ro: 6s');
assert.strictEqual(proximoDelay(3), 12000);
assert.strictEqual(proximoDelay(4), 24000);
assert.strictEqual(proximoDelay(5), 30000);
assert.strictEqual(proximoDelay(10), 30000);
assert.strictEqual(proximoDelay(-5), 1500);

console.log('ws-status: OK');
