'use strict';
// «Nueva terminal»: who does it, the name it is born with and what it receives.
const assert = require('node:assert');
const Q = require('../quick-picker.js');

assert.deepStrictEqual(Q.OPCIONES.map((o) => o.tipo),
  ['claude', 'codex', 'opencode', 'qwen', 'antigravity', 'grok', 'cursor', 'pi', 'manual']);

// separar / preferido: only what is installed is offered; the last one used comes chosen
const clis = [{ id: 'claude', instalado: false }, { id: 'codex', instalado: true }, { id: 'pi', instalado: true }, { id: 'opencode', instalado: false },
  { id: 'qwen', instalado: false }, { id: 'antigravity', instalado: false }, { id: 'grok', instalado: false }, { id: 'cursor', instalado: false }];
assert.deepStrictEqual(Q.separar(clis).listas.map((o) => o.tipo), ['codex', 'pi']);
assert.ok(!Q.separar(clis).faltan.some((o) => o.tipo === 'manual'), 'a plain terminal is always there');
assert.strictEqual(Q.separar(null).faltan.length, 0, 'not known yet: nothing is said to be missing');
assert.strictEqual(Q.preferido('pi', clis), 'pi');
assert.strictEqual(Q.preferido('claude', clis), 'codex', 'the last one used was uninstalled');
assert.strictEqual(Q.preferido('manual', clis), 'codex');
assert.strictEqual(Q.preferido(null, clis.map((c) => ({ ...c, instalado: false }))), 'claude', 'none: Claude Code, to install');
assert.strictEqual(Q.preferido('grok', null), 'grok');

// nombreInicial: a terminal born with a task is called what it is going to do
const n = (tarea, tipo) => Q.nombreInicial(tipo || 'claude', tarea);
assert.strictEqual(n(''), 'Claude Code');
assert.strictEqual(n(null, 'codex'), 'Codex');
assert.strictEqual(n('agregá un carrito: botón Agregar en cada café'), 'Agregá un carrito');
assert.strictEqual(n('2 botones nuevos en la portada'), '2 botones nuevos', 'it may start with a digit');
assert.strictEqual(n('arreglá el login de los usuarios que no anda hace días'), 'Arreglá el login', 'no loose words at the end');
assert.strictEqual(n('  - Fix the tests\nand then commit'), 'Fix the tests');
assert.strictEqual(n('Internacionalización/configuración-extraordinaria-del-proyecto'), 'Internacionalización/configura', 'one endless word is cut');
assert.strictEqual(n('?!'), 'Claude Code');
assert.strictEqual(n('ok'), 'Claude Code', 'too short to say anything');
assert.strictEqual(n('npm test', 'manual'), 'Terminal', 'a command is not a name');

// tareaCon
assert.deepStrictEqual(Q.tareaCon('claude', ' hola ', []), ['hola', []]);
assert.deepStrictEqual(Q.tareaCon('claude', 'mirá', [{ ruta: '/tmp/a.png' }, {}]), ['mirá', ['/tmp/a.png']]);
assert.deepStrictEqual(Q.tareaCon('manual', 'cat', [{ ruta: '/tmp/a.txt' }]), ['cat /tmp/a.txt', []], 'a plain terminal gets the path in its line');
assert.deepStrictEqual(Q.tareaCon('claude', '', null), ['', []]);

// hace, seguibles
const H = (min) => Q.hace(new Date(1e12 - min * 60000).toISOString(), 1e12);
assert.deepStrictEqual([H(0), H(59), H(60), H(47 * 60), H(72 * 60)], [['hace {n} min', 1], ['hace {n} min', 59], ['hace {n} h', 1], ['hace {n} h', 47], ['hace {n} d', 3]]);
assert.deepStrictEqual(Q.hace('roto', 1e12), ['', 0]);
assert.deepStrictEqual(Q.seguibles([{ id: 'a', cli: 'codex' }, { id: 'b', cli: 'codex', abierta: 7 }, { id: 'c', cli: 'claude' }, null], clis).map((s) => s.id), ['a'],
  'not the open one, nor one of an AI that is not installed');
assert.deepStrictEqual(Q.seguibles({ detail: 'x' }, clis), []);

console.log('quick-picker.test.js OK');
