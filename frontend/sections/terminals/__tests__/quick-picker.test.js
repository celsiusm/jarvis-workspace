'use strict';
// «Nueva terminal»: a palette-style list (one row per CLI) — filter, ↑/↓, 1–9.
const assert = require('node:assert');
const Q = require('../quick-picker.js');

assert.strictEqual(Q.OPCIONES.length, 9);
assert.deepStrictEqual(Q.OPCIONES.map(o => o.tipo),
  ['claude', 'codex', 'opencode', 'qwen', 'antigravity', 'grok', 'cursor', 'pi', 'manual']);
assert.strictEqual(Q.OPCIONES[Q.OPCIONES.length - 1].tipo, 'manual', 'Shell is the last row');

// filtrar: label, id or description; case/accents ignored; order kept
assert.deepStrictEqual(Q.filtrar(Q.OPCIONES, 'cod').map(o => o.tipo), ['claude', 'codex', 'opencode', 'qwen'],
  '«cod» matches Codex, OpenCode, Qwen Code and Claude Code');
assert.deepStrictEqual(Q.filtrar(Q.OPCIONES, 'CODEX').map(o => o.tipo), ['codex']);
assert.deepStrictEqual(Q.filtrar(Q.OPCIONES, 'shell').map(o => o.tipo), ['manual']);
assert.deepStrictEqual(Q.filtrar(Q.OPCIONES, 'google').map(o => o.tipo), ['antigravity'], 'matches the description');
assert.strictEqual(Q.filtrar(Q.OPCIONES, '').length, 9);
assert.strictEqual(Q.filtrar(Q.OPCIONES, 'zzz').length, 0);
assert.deepStrictEqual(Q.filtrar(null, 'x'), []);

// moverEnLista: wraps, Home/End, other keys don't move
assert.strictEqual(Q.moverEnLista(0, 'ArrowDown', 9), 1);
assert.strictEqual(Q.moverEnLista(8, 'ArrowDown', 9), 0);
assert.strictEqual(Q.moverEnLista(0, 'ArrowUp', 9), 8);
assert.strictEqual(Q.moverEnLista(5, 'Home', 9), 0);
assert.strictEqual(Q.moverEnLista(5, 'End', 9), 8);
assert.strictEqual(Q.moverEnLista(5, 'Enter', 9), null);
assert.strictEqual(Q.moverEnLista(0, 'ArrowDown', 0), null);
assert.strictEqual(Q.moverEnLista(20, 'ArrowUp', 3), 1, 'clamped before moving');

// teclaRapida: 1–9 only with an empty filter
assert.strictEqual(Q.teclaRapida('1', ''), 0);
assert.strictEqual(Q.teclaRapida('9', ''), 8);
assert.strictEqual(Q.teclaRapida('0', ''), null);
assert.strictEqual(Q.teclaRapida('a', ''), null);
assert.strictEqual(Q.teclaRapida('2', 'co'), null, 'typing a filter: digits are text');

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

console.log('quick-picker.test.js OK');
