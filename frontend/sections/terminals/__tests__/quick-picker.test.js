'use strict';
// «Nuevo agente»: grilla de tarjetas (una por CLI) — tocás una y se crea.
const assert = require('node:assert');
const Q = require('../quick-picker.js');

assert.strictEqual(Q.OPCIONES.length, 9);
assert.deepStrictEqual(Q.OPCIONES.map(o => o.tipo),
  ['claude', 'codex', 'opencode', 'qwen', 'antigravity', 'grok', 'cursor', 'pi', 'manual']);
assert.ok(Q.OPCIONES.every(o => !('tecla' in o)), 'sin números en las tarjetas');

// moverEnGrilla: 9 tarjetas en 3 columnas
assert.strictEqual(Q.moverEnGrilla(0, 'ArrowRight', 3, 9), 1);
assert.strictEqual(Q.moverEnGrilla(2, 'ArrowRight', 3, 9), 3);     // pasa de fila
assert.strictEqual(Q.moverEnGrilla(8, 'ArrowRight', 3, 9), 0);     // vuelve al principio
assert.strictEqual(Q.moverEnGrilla(0, 'ArrowLeft', 3, 9), 8);
assert.strictEqual(Q.moverEnGrilla(1, 'ArrowDown', 3, 9), 4);
assert.strictEqual(Q.moverEnGrilla(7, 'ArrowDown', 3, 9), 1);      // da la vuelta en su columna
assert.strictEqual(Q.moverEnGrilla(4, 'ArrowUp', 3, 9), 1);
assert.strictEqual(Q.moverEnGrilla(1, 'ArrowUp', 3, 9), 7);
assert.strictEqual(Q.moverEnGrilla(5, 'Home', 3, 9), 0);
assert.strictEqual(Q.moverEnGrilla(5, 'End', 3, 9), 8);
assert.strictEqual(Q.moverEnGrilla(5, 'Enter', 3, 9), null);
// grilla incompleta (8 tarjetas): subir desde la 3.ª columna cae en la fila de arriba
assert.strictEqual(Q.moverEnGrilla(2, 'ArrowUp', 3, 8), 5);
assert.strictEqual(Q.moverEnGrilla(0, 'ArrowUp', 3, 8), 6);
assert.strictEqual(Q.moverEnGrilla(5, 'ArrowDown', 3, 8), 2);
assert.strictEqual(Q.moverEnGrilla(0, 'ArrowRight', 3, 0), null);

// focoBloqueaAtajo: ¿el elemento enfocado debe bloquear el atajo Ctrl+\?
const clsList = (...cs) => ({ contains: (c) => cs.includes(c) });
assert.strictEqual(Q.focoBloqueaAtajo(null), false);
assert.strictEqual(Q.focoBloqueaAtajo({ tagName: 'BODY', classList: clsList() }), false);
assert.strictEqual(Q.focoBloqueaAtajo({ tagName: 'INPUT', classList: clsList() }), true);
assert.strictEqual(Q.focoBloqueaAtajo({ tagName: 'TEXTAREA', classList: clsList() }), true);
// el textarea oculto de xterm NO bloquea: el atajo debe correr con foco en una terminal
assert.strictEqual(Q.focoBloqueaAtajo({ tagName: 'TEXTAREA', classList: clsList('xterm-helper-textarea') }), false);
assert.strictEqual(Q.focoBloqueaAtajo({ tagName: 'DIV', classList: clsList(), isContentEditable: true }), true);
assert.strictEqual(Q.focoBloqueaAtajo({ tagName: 'INPUT' }), true);

// lineaTarjeta: la cuenta activa del CLI, si no la descripción
const claude = Q.OPCIONES[0];
assert.strictEqual(Q.lineaTarjeta(claude, []), 'El agente de Anthropic');
assert.strictEqual(Q.lineaTarjeta(claude, [{ tipo: 'claude', label: 'Personal', activa: true }]), 'Personal');
assert.strictEqual(Q.lineaTarjeta(claude, [{ tipo: 'claude', label: 'Vieja', activa: false }]), 'El agente de Anthropic');
assert.strictEqual(Q.lineaTarjeta(claude, [{ tipo: 'codex', label: 'Otra', activa: true }]), 'El agente de Anthropic');
assert.strictEqual(Q.lineaTarjeta(claude, null), 'El agente de Anthropic');

console.log('quick-picker.test.js OK');
