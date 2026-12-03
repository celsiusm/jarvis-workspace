// frontend/sections/settings/__tests__/modelos.test.js — lógica pura de ⚙ → Modelos.
'use strict';
const assert = require('assert');
const M = require('../modelos.js');

const ok = (n, f) => { f(); console.log('  ok ', n); };

ok('estado: gratis, clave, sesión, entorno, local', () => {
  assert.strictEqual(M.estadoTexto({ tipo: 'gratis', conectado: true, fuente: null }), 'Gratis, sin clave');
  assert.strictEqual(M.estadoTexto({ tipo: 'clave', conectado: true, fuente: 'jarvis', pista: '…abcd' }), 'Clave …abcd');
  assert.strictEqual(M.estadoTexto({ tipo: 'clave', conectado: true, fuente: 'sesion' }), 'Sesión iniciada');
  assert.strictEqual(M.estadoTexto({ tipo: 'clave', conectado: true, fuente: 'entorno' }), 'Por variable de entorno');
  assert.strictEqual(M.estadoTexto({ tipo: 'local', conectado: true, fuente: 'jarvis', modelos: ['a', 'b'] }), '2 modelos');
  assert.strictEqual(M.estadoTexto({ tipo: 'local', conectado: true, fuente: 'jarvis', modelos: [] }), 'Sin modelos elegidos');
  // singular: «1 modelo» (en: «1 model»), never «1 modelos»
  assert.strictEqual(M.estadoTexto({ tipo: 'compatible', conectado: true, fuente: 'jarvis', modelos: ['a'] }), '1 modelo');
  const en = (s) => ({ '1 modelo': '1 model', '{n} modelos': '{n} models' }[s] || s);
  assert.strictEqual(M.estadoTexto({ tipo: 'local', conectado: true, fuente: 'jarvis', modelos: ['a'] }, en), '1 model');
  assert.strictEqual(M.estadoTexto({ tipo: 'local', conectado: true, fuente: 'jarvis', modelos: ['a', 'b', 'c'] }, en), '3 models');
  assert.strictEqual(M.estadoTexto({ tipo: 'clave', conectado: false }), '');
  assert.strictEqual(M.estadoTexto(null), '');
});

ok('separar: conectadas arriba sin perder el orden', () => {
  const xs = [{ id: 'opencode', conectado: true }, { id: 'anthropic', conectado: false }, { id: 'google', conectado: true }];
  const r = M.separar(xs);
  assert.deepStrictEqual(r.conectadas.map((p) => p.id), ['opencode', 'google']);
  assert.deepStrictEqual(r.disponibles.map((p) => p.id), ['anthropic']);
});

ok('formas: suscripción/login primero, la clave al final', () => {
  assert.deepStrictEqual(M.formasDe({ formas: ['suscripcion', 'clave'] }), ['suscripcion', 'clave']);
  assert.deepStrictEqual(M.formasDe({ formas: ['clave', 'login'] }), ['login', 'clave']);
  assert.deepStrictEqual(M.formasDe({ formas: ['url'] }), ['url']);
  assert.deepStrictEqual(M.formasDe({}), ['clave']);
});

ok('sólo se quita lo que se conectó desde Jarvis', () => {
  assert.ok(M.quitable({ fuente: 'jarvis' }));
  assert.ok(!M.quitable({ fuente: 'sesion' }) && !M.quitable({ fuente: 'entorno' }) && !M.quitable(null));
});

ok('monograma', () => {
  assert.strictEqual(M.monograma('OpenAI'), 'OP');
  assert.strictEqual(M.monograma('GitHub Copilot'), 'GC');
  assert.strictEqual(M.monograma('Z.AI'), 'ZA');
  assert.strictEqual(M.monograma(''), '?');
});

console.log('\nmodelos: todo ok');
