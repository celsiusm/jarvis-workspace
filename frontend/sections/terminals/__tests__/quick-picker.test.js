'use strict';
// «Nueva terminal»: the task field over the list of CLIs — ↑/↓, 1–9, default name.
const assert = require('node:assert');
const Q = require('../quick-picker.js');

assert.strictEqual(Q.OPCIONES.length, 9);
assert.deepStrictEqual(Q.OPCIONES.map(o => o.tipo),
  ['claude', 'codex', 'opencode', 'qwen', 'antigravity', 'grok', 'cursor', 'pi', 'manual']);
assert.strictEqual(Q.OPCIONES[Q.OPCIONES.length - 1].tipo, 'manual', 'Shell is the last row');

// moverEnLista: wraps, other keys don't move
assert.strictEqual(Q.moverEnLista(0, 'ArrowDown', 9), 1);
assert.strictEqual(Q.moverEnLista(8, 'ArrowDown', 9), 0);
assert.strictEqual(Q.moverEnLista(0, 'ArrowUp', 9), 8);
assert.strictEqual(Q.moverEnLista(5, 'Home', 9), null, 'Home/End belong to the text');
assert.strictEqual(Q.moverEnLista(5, 'Enter', 9), null);
assert.strictEqual(Q.moverEnLista(0, 'ArrowDown', 0), null);
assert.strictEqual(Q.moverEnLista(20, 'ArrowUp', 3), 1, 'clamped before moving');

// teclaRapida: 1–9 only while nothing is written
assert.strictEqual(Q.teclaRapida('1', ''), 0);
assert.strictEqual(Q.teclaRapida('9', ''), 8);
assert.strictEqual(Q.teclaRapida('0', ''), null);
assert.strictEqual(Q.teclaRapida('a', ''), null);
assert.strictEqual(Q.teclaRapida('2', 'co'), null, 'writing the task: digits are text');

// focoBloqueaAtajo: does the focused element block Ctrl+\ ?
const clsList = (...cs) => ({ contains: (c) => cs.includes(c) });
assert.strictEqual(Q.focoBloqueaAtajo(null), false);
assert.strictEqual(Q.focoBloqueaAtajo({ tagName: 'BODY', classList: clsList() }), false);
assert.strictEqual(Q.focoBloqueaAtajo({ tagName: 'INPUT', classList: clsList() }), true);
assert.strictEqual(Q.focoBloqueaAtajo({ tagName: 'TEXTAREA', classList: clsList() }), true);
// xterm's hidden textarea does NOT block: the shortcut must work with focus in a terminal
assert.strictEqual(Q.focoBloqueaAtajo({ tagName: 'TEXTAREA', classList: clsList('xterm-helper-textarea') }), false);
assert.strictEqual(Q.focoBloqueaAtajo({ tagName: 'DIV', classList: clsList(), isContentEditable: true }), true);
assert.strictEqual(Q.focoBloqueaAtajo({ tagName: 'INPUT' }), true);

// lineaTarjeta: the CLI's active account, else its description
const claude = Q.OPCIONES[0];
assert.strictEqual(Q.lineaTarjeta(claude, []), 'El agente de Anthropic');
assert.strictEqual(Q.lineaTarjeta(claude, [{ tipo: 'claude', label: 'Personal', activa: true }]), 'Personal');
assert.strictEqual(Q.lineaTarjeta(claude, [{ tipo: 'claude', label: 'Vieja', activa: false }]), 'El agente de Anthropic');
assert.strictEqual(Q.lineaTarjeta(claude, [{ tipo: 'codex', label: 'Otra', activa: true }]), 'El agente de Anthropic');
assert.strictEqual(Q.lineaTarjeta(claude, null), 'El agente de Anthropic');

// nombreInicial: a terminal born with a task is called what it is going to do
const n = (tarea, tipo) => Q.nombreInicial(tipo || 'claude', tarea);
assert.strictEqual(n(''), 'Claude Code');
assert.strictEqual(n(null, 'codex'), 'Codex');
assert.strictEqual(n('agregá un carrito: botón Agregar en cada café'), 'Agregá un carrito');
assert.strictEqual(n('arreglá el login de los usuarios que no anda hace días'), 'Arreglá el login', 'no loose words at the end');
assert.strictEqual(n('  - Fix the tests\nand then commit'), 'Fix the tests');
assert.strictEqual(n('Internacionalización/configuración-extraordinaria-del-proyecto'), 'Internacionalización/configura', 'one endless word is cut');
assert.strictEqual(n('?!'), 'Claude Code');
assert.strictEqual(n('ok'), 'Claude Code', 'too short to say anything');
assert.strictEqual(n('npm test', 'manual'), 'Shell', 'a command is not a name');
// preferido: the last AI used, if it is still installed
assert.strictEqual(Q.preferido('codex', ['claude', 'codex']), 'codex');
assert.strictEqual(Q.preferido('grok', ['claude', 'codex']), 'claude');
assert.strictEqual(Q.preferido(null, []), 'claude');

console.log('quick-picker.test.js OK');
