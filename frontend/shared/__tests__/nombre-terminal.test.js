'use strict';
const assert = require('node:assert');
const N = require('../nombre-terminal.js');

// the person's name first; the CLI's generic title is not a detail
assert.deepStrictEqual(N.partes({ nombre: 'Frontend', titulo: 'Claude Code' }), { principal: 'Frontend', detalle: '' });
assert.deepStrictEqual(N.partes({ nombre: 'Frontend', titulo: '✳ Claude Code' }), { principal: 'Frontend', detalle: '' });
assert.deepStrictEqual(N.partes({ nombre: 'Frontend', titulo: '⠐ Agregar carrito a la tienda' }),
  { principal: 'Frontend', detalle: 'Agregar carrito a la tienda' });
// no live title → the task it was given
assert.deepStrictEqual(N.partes({ nombre: 'Tests', titulo: null, tarea: 'Escribir  tests\ndel carrito' }),
  { principal: 'Tests', detalle: 'Escribir tests del carrito' });
assert.deepStrictEqual(N.partes({ nombre: 'Tests', titulo: 'tests' }), { principal: 'Tests', detalle: '' });
assert.deepStrictEqual(N.partes({ nombre: 'Agregá un carrito', tarea: 'agregá un carrito: botón en cada café' }),
  { principal: 'Agregá un carrito', detalle: '' });   // named after its task: once is enough
assert.deepStrictEqual(N.partes({ nombre: '', titulo: 'Arreglar login' }), { principal: 'Arreglar login', detalle: '' });
assert.deepStrictEqual(N.partes(null), { principal: 'Terminal', detalle: '' });
// prompts and paths say nothing
for (const t of ['root@vm:~/projects/cafe', 'ana@pc', '~/projects/cafe', '/home/ana', 'bash', 'zsh', 'node'])
  assert.strictEqual(N.limpiarTitulo(t), '', t);
assert.strictEqual(N.limpiarTitulo('✳ Refactor de src/app.js'), 'Refactor de src/app.js');
assert.strictEqual(N.limpiarTitulo('¿Cómo va el build?'), '¿Cómo va el build?');
console.log('nombre-terminal: ok');
