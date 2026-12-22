// «Otros modelos» (Ajustes → Cuentas y modelos): the pure part.
'use strict';
const assert = require('assert');
const M = require('../modelos.js');

const ok = (n, f) => { f(); console.log('  ok ', n); };

ok('each company says in words how it is connected', () => {
  const e = (p, t) => M.estadoTexto({ agregada: true, ...p }, t);
  assert.strictEqual(e({ tipo: 'gratis', fuente: null }), 'Modelos gratis, sin clave.');
  // added but its engine is missing: never «connected»
  assert.ok(e({ tipo: 'clave', falta: 'opencode', fuente: 'jarvis', pista: '…abcd' }).startsWith('Falta instalar OpenCode'));
  assert.strictEqual(e({ tipo: 'clave', fuente: 'jarvis', pista: '…abcd' }), 'Con tu clave …abcd');
  assert.strictEqual(e({ tipo: 'clave', fuente: 'sesion' }), 'Con tu sesión iniciada');
  assert.strictEqual(e({ tipo: 'clave', fuente: 'entorno' }), 'Con la clave de las variables de entorno');
  assert.strictEqual(e({ tipo: 'local', fuente: 'jarvis', modelos: [] }), 'No elegiste ningún modelo.');
  const en = (s) => ({ '1 modelo': '1 model', '{n} modelos': '{n} models' }[s] || s);
  assert.strictEqual(e({ tipo: 'compatible', fuente: 'jarvis', modelos: ['a'] }), '1 modelo');
  assert.strictEqual(e({ tipo: 'local', fuente: 'jarvis', modelos: ['a'] }, en), '1 model');
  assert.strictEqual(e({ tipo: 'local', fuente: 'jarvis', modelos: ['a', 'b', 'c'] }, en), '3 models');
});

ok('the page lists what was added and the local server that is running', () => {
  const xs = [{ id: 'opencode', tipo: 'gratis', agregada: true }, { id: 'anthropic' }, { id: 'google', agregada: true, falta: 'opencode' }, { id: 'ollama' }];
  assert.deepStrictEqual(M.visibles(xs).map((p) => p.id), ['opencode', 'google']);
  assert.deepStrictEqual(M.visibles(xs, { ollama: ['llama3.2'] }).map((p) => p.id), ['opencode', 'google', 'ollama']);
  // Nobody added the free one: while it can't be used it isn't there.
  assert.deepStrictEqual(M.visibles([{ id: 'opencode', tipo: 'gratis', agregada: true, falta: 'opencode' }]), []);
  assert.deepStrictEqual(M.visibles(null), []);
});

ok('only what was connected from Jarvis can be removed from it', () => {
  assert.ok(M.quitable({ fuente: 'jarvis' }));
  assert.ok(!M.quitable({ fuente: 'sesion' }) && !M.quitable({ fuente: 'entorno' }) && !M.quitable(null));
});

console.log('modelos: ok');
