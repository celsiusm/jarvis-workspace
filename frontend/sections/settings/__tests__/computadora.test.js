// frontend/sections/settings/__tests__/computadora.test.js — lógica pura de ⚙ → Computadora.
'use strict';
const assert = require('assert');
const C = require('../computadora.js');

const ok = (n, f) => { f(); console.log('  ok ', n); };

ok('resumen del sistema: distro, WSL y arquitectura', () => {
  assert.strictEqual(C.resumenHost({ so: 'Linux', version: '6.6', distro: 'Ubuntu 24.04.1 LTS', wsl: true, arquitectura: 'x86_64' }), 'Ubuntu 24.04.1 LTS · WSL · x86_64');
  assert.strictEqual(C.resumenHost({ so: 'Linux', version: '6.6' }), 'Linux 6.6');
  assert.strictEqual(C.resumenHost({}), 'Sistema desconocido');
  assert.strictEqual(C.resumenHost(null), '');
});

ok('estado de una parte: apagada > falta instalar > lista', () => {
  assert.deepStrictEqual(C.estadoParte({ activa: false, disponible: true }), { texto: 'Apagada', nivel: 'off' });
  assert.deepStrictEqual(C.estadoParte({ activa: true, disponible: false, instalar: 'sudo apt install -y xvfb' }), { texto: 'Falta instalar', nivel: 'work' });
  assert.deepStrictEqual(C.estadoParte({ activa: true, disponible: false, instalar: null, faltan: [{ id: 'display' }] }), { texto: 'No disponible', nivel: 'work' });
  assert.deepStrictEqual(C.estadoParte({ activa: true, disponible: true }), { texto: 'Lista para usar', nivel: 'run' });
});

ok('lo que falta y el diagnóstico (lo que falla primero)', () => {
  assert.strictEqual(C.faltanTexto({ faltan: [{ id: 'display', nombre: 'DISPLAY' }, { id: 'xdotool', nombre: 'xdotool' }] }), 'Falta: DISPLAY, xdotool');
  assert.strictEqual(C.faltanTexto({ faltan: [] }), '');
  assert.deepStrictEqual(C.ordenarChecks([{ id: 'a', ok: true }, { id: 'b', ok: false }, { id: 'c', ok: true }]).map((c) => c.id), ['b', 'a', 'c']);
});

console.log('computadora: todo ok');
