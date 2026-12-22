// Ajustes → Agentes: what is missing on this machine (nothing said when all is there).
'use strict';
const assert = require('assert');
const { faltantes } = require('../computadora.js');

const ok = (n, f) => { f(); console.log('  ok ', n); };
const listo = { computadora: { modo: 'escritorio', faltan: [], instalar: null }, aislamiento: { ok: true, faltan: [], instalar: null, motivo: '' },
  terminales: { ok: true, instalar: null }, partes: { computadora: true, terminales: true } };

ok('everything ready: nothing to say', () => {
  assert.deepStrictEqual(faltantes(listo), []);
  // macOS: only a browser, and there is nothing to install for more
  assert.deepStrictEqual(faltantes({ ...listo, computadora: { modo: 'navegador', faltan: [], instalar: null } }), []);
});

ok('browser only: what is missing and the one command', () => {
  const [f, ...mas] = faltantes({ ...listo, computadora: { modo: 'navegador', faltan: ['Xvfb', 'openbox'], instalar: 'sudo apt install xvfb openbox xterm' } });
  assert.strictEqual(mas.length, 0);
  assert.strictEqual(f.texto, 'Por ahora tienen solo un navegador. Falta: Xvfb, openbox.');
  assert.strictEqual(f.comando, 'sudo apt install xvfb openbox xterm');
  assert.strictEqual(faltantes({ ...listo, computadora: { modo: 'no', faltan: ['Chromium'], instalar: 'x' } })[0].texto, 'Falta: Chromium.');
});

ok('no isolation: honest, whether it can be installed or the system forbids it', () => {
  const [sin] = faltantes({ ...listo, aislamiento: { ok: false, faltan: ['bubblewrap'], instalar: 'sudo apt install bubblewrap socat', motivo: '' } });
  assert.ok(sin.texto.startsWith('Falta: bubblewrap.') && sin.texto.includes('preguntan antes de cada comando'));
  const [no] = faltantes({ ...listo, aislamiento: { ok: false, faltan: [], instalar: null, motivo: 'bwrap: not allowed' } });
  assert.ok(no.texto.includes('no deja aislar') && !no.comando);
});

ok('tmux missing; no data at all', () => {
  assert.strictEqual(faltantes({ ...listo, terminales: { ok: false, instalar: 'sudo apt install tmux' } })[0].comando, 'sudo apt install tmux');
  assert.strictEqual(faltantes(null).length, 2);
});

console.log('computadora: ok');
