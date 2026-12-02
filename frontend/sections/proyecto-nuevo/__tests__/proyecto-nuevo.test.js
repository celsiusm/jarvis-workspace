// «Nuevo proyecto» sencillo: nombre del repo de un link pegado, nombre de la carpeta
// y no duplicar un proyecto que ya está registrado en esa ruta.
'use strict';
const assert = require('assert');
const P = require('../proyecto-nuevo.js');

assert.strictEqual(P.repoDeLink('https://github.com/usuario/mi-tienda'), 'mi-tienda');
assert.strictEqual(P.repoDeLink('https://github.com/usuario/mi-tienda.git'), 'mi-tienda');
assert.strictEqual(P.repoDeLink('github.com/usuario/mi-tienda/'), 'mi-tienda');
assert.strictEqual(P.repoDeLink('  https://www.github.com/a/b  '), 'b');
assert.strictEqual(P.repoDeLink('https://github.com/a/b/tree/main/src'), 'b');      // link copiado navegando
assert.strictEqual(P.repoDeLink('git@github.com:usuario/api.clima.git'), 'api.clima');
assert.strictEqual(P.repoDeLink('https://gitlab.com/grupo/proyecto'), 'proyecto');
for (const malo of ['', 'mi-tienda', 'https://github.com/usuario', 'https://github.com/a/..', '/home/u/repo',
                    'https://github.com/a/b c', 'file:///tmp/x', null]) {
  assert.strictEqual(P.repoDeLink(malo), null, String(malo));
}

assert.strictEqual(P.nombreDeCarpeta('/home/u/proyectos/landing/'), 'landing');
assert.strictEqual(P.nombreDeCarpeta('/'), '/');

const lista = [{ id: 1, ruta: '/home/u/a' }, { id: 2, ruta: '/home/u/b/' }];
assert.strictEqual(P.proyectoConRuta(lista, '/home/u/b').id, 2);
assert.strictEqual(P.proyectoConRuta(lista, '/home/u/a/').id, 1);
assert.strictEqual(P.proyectoConRuta(lista, '/home/u/c'), null);
assert.strictEqual(P.proyectoConRuta(null, '/x'), null);

console.log('proyecto-nuevo: ok');
