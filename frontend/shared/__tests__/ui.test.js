'use strict';
// ui.dialogo: what Enter does depends on where the keyboard is.
const assert = require('node:assert');
global.window = {};
require('../ui.js');
const { enterAcepta } = window.ui._pure;

/** An element whose closest() finds `padre`. */
const el = (tagName, padre = null) => ({ tagName, closest: () => padre });
const guardar = { id: 'ok' }, cancelar = { id: 'cancel' };

assert.ok(enterAcepta(el('INPUT'), guardar), 'writing in a field: Enter is «Guardar»');
assert.ok(enterAcepta(el('DIV'), guardar), 'on the dialog itself');
assert.ok(enterAcepta(el('BUTTON', guardar), guardar), 'on the main button');
assert.ok(!enterAcepta(el('BUTTON', cancelar), guardar), 'on «Cancelar» it cancels: it never deletes');
assert.ok(!enterAcepta(el('SPAN', { id: 'link' }), guardar), 'inside another button or a link, that one');
assert.ok(!enterAcepta(el('TEXTAREA'), guardar), 'a new line');

console.log('ui: ok');
