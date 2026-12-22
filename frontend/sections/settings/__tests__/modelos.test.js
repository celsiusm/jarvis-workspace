// frontend/sections/settings/__tests__/modelos.test.js — pure logic of «Otras compañías» (Settings → Cuentas y modelos).
'use strict';
const assert = require('assert');
const M = require('../modelos.js');

const ok = (n, f) => { f(); console.log('  ok ', n); };

ok('estado: gratis, clave, sesión, entorno, local', () => {
  assert.strictEqual(M.estadoTexto({ agregada: true, tipo: 'gratis', conectado: true, fuente: null }), 'Lista para usar');
  // added but its engine is missing: never «conectada»
  assert.strictEqual(M.estadoTexto({ agregada: true, tipo: 'gratis', conectado: false, falta: 'opencode' }), 'Falta instalar OpenCode');
  assert.strictEqual(M.estadoTexto({ agregada: true, tipo: 'clave', conectado: false, falta: 'opencode', fuente: 'jarvis', pista: '…abcd' }), 'Falta instalar OpenCode');
  assert.strictEqual(M.estadoTexto({ agregada: true, tipo: 'clave', conectado: true, fuente: 'jarvis', pista: '…abcd' }), 'Clave …abcd');
  assert.strictEqual(M.estadoTexto({ agregada: true, tipo: 'clave', conectado: true, fuente: 'sesion' }), 'Sesión iniciada');
  assert.strictEqual(M.estadoTexto({ agregada: true, tipo: 'clave', conectado: true, fuente: 'entorno' }), 'Por variable de entorno');
  assert.strictEqual(M.estadoTexto({ agregada: true, tipo: 'local', conectado: true, fuente: 'jarvis', modelos: ['a', 'b'] }), '2 modelos');
  assert.strictEqual(M.estadoTexto({ agregada: true, tipo: 'local', conectado: true, fuente: 'jarvis', modelos: [] }), 'Sin modelos elegidos');
  // singular: «1 modelo» (en: «1 model»), never «1 modelos»
  assert.strictEqual(M.estadoTexto({ agregada: true, tipo: 'compatible', conectado: true, fuente: 'jarvis', modelos: ['a'] }), '1 modelo');
  const en = (s) => ({ '1 modelo': '1 model', '{n} modelos': '{n} models' }[s] || s);
  assert.strictEqual(M.estadoTexto({ agregada: true, tipo: 'local', conectado: true, fuente: 'jarvis', modelos: ['a'] }, en), '1 model');
  assert.strictEqual(M.estadoTexto({ agregada: true, tipo: 'local', conectado: true, fuente: 'jarvis', modelos: ['a', 'b', 'c'] }, en), '3 models');
  assert.strictEqual(M.estadoTexto({ tipo: 'clave', conectado: false }), '');
  assert.strictEqual(M.estadoTexto(null), '');
});

ok('visibles: lo agregado, lo local que está corriendo y lo que estás conectando', () => {
  const xs = [{ id: 'opencode', agregada: true }, { id: 'anthropic' }, { id: 'google', agregada: true }, { id: 'ollama' }];
  assert.deepStrictEqual(M.visibles(xs).map((p) => p.id), ['opencode', 'google']);
  assert.deepStrictEqual(M.visibles(xs, { locales: { ollama: ['llama3.2'] }, abierto: 'anthropic' }).map((p) => p.id), ['opencode', 'anthropic', 'google', 'ollama']);
  assert.deepStrictEqual(M.visibles(null), []);
});

ok('formas: el inicio de sesión primero, la clave al final', () => {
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
