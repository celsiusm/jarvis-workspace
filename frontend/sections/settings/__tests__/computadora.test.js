// ⚙ → Agentes: the pure part (what this machine gives, what agents may use).
'use strict';
const assert = require('assert');
const C = require('../computadora.js');

const ok = (n, f) => { f(); console.log('  ok ', n); };
const listo = { computadora: { modo: 'escritorio', faltan: [], instalar: null }, aislamiento: { ok: true, faltan: [], instalar: null, motivo: '' },
  terminales: { ok: true, instalar: null }, partes: { computadora: true, terminales: true } };

ok('everything ready: two green rows, nothing to install', () => {
  const f = C.queHay(listo);
  assert.deepStrictEqual(f.map((x) => x.nivel), ['run', 'run']);
  assert.ok(f.every((x) => !x.comando));
});

ok('browser only: says what is missing and the one command', () => {
  const f = C.queHay({ ...listo, computadora: { modo: 'navegador', faltan: ['Xvfb', 'openbox'], instalar: 'sudo apt install xvfb openbox xterm' } });
  assert.strictEqual(f[0].nivel, 'work');
  assert.strictEqual(f[0].texto, 'Por ahora, solo un navegador. Falta: Xvfb, openbox.');
  assert.strictEqual(f[0].comando, 'sudo apt install xvfb openbox xterm');
  // macOS: there is nothing to install, so it is not a warning
  assert.strictEqual(C.queHay({ ...listo, computadora: { modo: 'navegador', faltan: [], instalar: null } })[0].nivel, 'run');
  assert.strictEqual(C.queHay({ ...listo, computadora: { modo: 'no', faltan: ['Chromium'], instalar: 'x' } })[0].nivel, 'err');
});

ok('no isolation: honest, whether it can be installed or the system forbids it', () => {
  const sin = C.queHay({ ...listo, aislamiento: { ok: false, faltan: ['bubblewrap'], instalar: 'sudo apt install bubblewrap socat', motivo: '' } })[1];
  assert.ok(sin.texto.startsWith('Falta: bubblewrap.') && sin.texto.includes('preguntan antes de cada comando'));
  const no = C.queHay({ ...listo, aislamiento: { ok: false, faltan: [], instalar: null, motivo: 'bwrap: no permitido' } })[1];
  assert.ok(no.texto.includes('no deja aislar') && !no.comando);
});

ok('the two switches; an unknown part counts as on', () => {
  assert.deepStrictEqual(C.quePueden({ partes: { computadora: false } }).map((p) => [p.id, p.activa]), [['computadora', false], ['terminales', true]]);
  assert.strictEqual(C.quePueden({ ...listo, terminales: { ok: false, instalar: 'sudo apt install tmux' } })[1].comando, 'sudo apt install tmux');
  assert.strictEqual(C.queHay(null).length, 2);
});

console.log('computadora: todo ok');
