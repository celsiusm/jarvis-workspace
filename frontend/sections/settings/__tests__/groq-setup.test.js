'use strict';
const assert = require('node:assert');
const G = require('../groq-setup.js');

assert.strictEqual(G.clavePareceGroq('gsk_' + 't'.repeat(32)), true);
assert.strictEqual(G.clavePareceGroq('  gsk_' + 'a'.repeat(32) + '  '), true);
assert.strictEqual(G.clavePareceGroq(''), false);
assert.strictEqual(G.clavePareceGroq('sk-ant-no'), false);
assert.strictEqual(G.clavePareceGroq('gsk_corta'), false);
console.log('ok  groq-setup');
