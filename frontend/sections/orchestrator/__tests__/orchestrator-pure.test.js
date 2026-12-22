'use strict';
const assert = require('node:assert');
const C = require('../orchestrator-pure.js');
const txt = (l) => C.sugerencias(l).map((s) => s.plantilla.replace('{x}', s.x));

const T = (nombre, marca = '') => ({ nombre, tipo_ia: 'claude', marca });
const siempre = ['Contame de qué se trata este proyecto', 'Buscá errores y arreglalos en una terminal nueva', 'Escribí tests para lo que todavía no tiene'];
assert.deepStrictEqual(txt(), siempre);
assert.deepStrictEqual(txt([{ ...T('dev', 'espera'), servicio: 1 }, { ...T('bash', 'error'), tipo_ia: 'manual' }]), siempre, 'a server or a shell is not an AI');
// What needs you first, always three
assert.deepStrictEqual(txt([T('Frontend', 'trabajando'), T('Tests', 'espera'), T('Back', 'error')]),
  ['¿Qué está preguntando «Tests»?', '¿Por qué falló «Back»?', '¿Cómo van las terminales?']);

// Every failure offers a way out
assert.deepStrictEqual(['login', 'limite', 'no_cli', 'sobrecarga', undefined].map((c) => C.remedio(c).hacer),
  ['cuentas', 'cuentas', 'instalar', 'reintentar', 'reintentar']);

// Turns: what comes before the first question has its own
const m = (id, rol) => ({ id, rol });
assert.deepStrictEqual(C.turnos([m(1, 'aviso'), m(2, 'persona'), m(3, 'jarvis'), m(4, 'aviso'), m(5, 'persona')]).map((x) => [x.id, x.items.length]), [[1, 1], [2, 3], [5, 1]]);
console.log('orchestrator-pure: ok');
