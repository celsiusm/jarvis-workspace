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

// Una carpeta de la PC pegada en el campo del link: se abre donde está (antes el
// botón quedaba apagado sin decir por qué).
assert.strictEqual(P.rutaLocalDe('/home/u/code/app/'), '/home/u/code/app');
assert.strictEqual(P.rutaLocalDe('  /srv/repo.git '), '/srv/repo.git');
assert.strictEqual(P.rutaLocalDe('~/code/app', '/home/u'), '/home/u/code/app');
assert.strictEqual(P.rutaLocalDe('~', '/home/u/'), '/home/u');
assert.strictEqual(P.rutaLocalDe('~/x', ''), null, 'sin saber el home no se adivina');
assert.strictEqual(P.rutaLocalDe('file:///tmp/mi%20app'), '/tmp/mi app');
assert.strictEqual(P.rutaLocalDe('/'), '/');
for (const no of ['', null, 'https://github.com/a/b', 'git@github.com:a/b.git', 'mi-app', 'C:\\x', 'file://%E0%A4%A'])
  assert.strictEqual(P.rutaLocalDe(no, '/home/u'), null, String(no));

// The folder of a project named by a person
assert.strictEqual(P.carpetaDe('Mi café online'), 'mi-cafe-online');
assert.strictEqual(P.carpetaDe('  ../../etc/passwd '), 'etc-passwd');   // never a path
assert.strictEqual(P.carpetaDe('.oculta'), 'oculta');
assert.strictEqual(P.carpetaDe('¿¡!?'), '');
assert.strictEqual(P.carpetaDe('app_v2.0'), 'app_v2.0');

console.log('proyecto-nuevo: ok');
