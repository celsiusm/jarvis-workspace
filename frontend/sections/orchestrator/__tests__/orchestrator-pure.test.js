'use strict';
const assert = require('node:assert');
const C = require('../orchestrator-pure.js');
const txt = (e) => C.sugerencias(e).map((s) => s.plantilla.replace('{x}', s.x));

// Nothing running: how to start
assert.deepStrictEqual(txt(), ['Abrí una terminal con Claude Code', 'Contame de qué se trata este proyecto', 'Buscá errores y arreglalos en una terminal nueva']);
assert.strictEqual(txt({ terminales: [{ nombre: 'Servidor', tipo_ia: 'manual', estado: 'trabajando' }] })[0], 'Abrí una terminal con Claude Code', 'a shell is not an agent');
// What needs you first, always three
const T = (nombre, estado, motivo) => ({ nombre, tipo_ia: 'claude', estado, atencion: motivo ? { motivo } : null });
assert.deepStrictEqual(txt({ terminales: [T('Frontend', 'trabajando'), T('Tests', 'esperando'), T('Back', 'quieto', 'error')], cambios: 4 }),
  ['¿Qué está preguntando Tests?', '¿Por qué falló Back?', '¿Cómo van las terminales?']);
assert.deepStrictEqual(txt({ terminales: [T('Tests', 'quieto')], cambios: 3 })[0], 'Resumime los 3 archivos que cambiaron');
assert.strictEqual(txt({ terminales: [T('Tests', 'quieto')], cambios: 1 })[0], 'Contame de qué se trata este proyecto');
assert.ok(!txt({ terminales: [{ ...T('dev', 'esperando'), segundo_plano: true }] }).some((s) => s.includes('dev')));

// Every failure offers a way out
assert.strictEqual(C.remedio('login').hacer, 'cuentas');
assert.strictEqual(C.remedio('limite').hacer, 'cuentas');
assert.strictEqual(C.remedio('no_cli').hacer, 'instalar');
assert.strictEqual(C.remedio('sobrecarga').hacer, 'reintentar');
assert.strictEqual(C.remedio(undefined).hacer, 'reintentar');
console.log('orchestrator-pure: ok');
