'use strict';
// When there is something new, and when it is safe to reload (updater.js).
const assert = require('node:assert');
require('../updater.js');
const { mostrarVersion, planAplicar, novedadesDe, versionNueva, fila, estadoVersion, decidirRecargaReady, decidirOverlayPostReload } = globalThis.JarvisUpdater._pure;

// A round minor is said short; anything else, whole
const dichas = { '1.7.00': '1.7', '1.7.00.0': '1.7', '1.7.01': '1.7.01', '1.7.00.1': '1.7.00.1', '1.6.97.3': '1.6.97.3', '1.5': '1.5', '': '' };
for (const [v, dicha] of Object.entries(dichas)) assert.strictEqual(mostrarVersion(v), dicha);
assert.strictEqual(mostrarVersion(null), '');

// Two sources: a commit here (a restart applies it) wins over one to download
const DE_LEJOS = { corriendo: '1.7.2', hay_update: false, upstream: { detras: 3, disponible: '1.7.3', novedades: [{ area: 'Nuevo', items: ['the list'] }] } };
const DE_ACA = { ...DE_LEJOS, hay_update: true, proxima: '1.7.03', novedades: [{ area: 'Arreglado', items: ['x'] }] };
const AL_DIA = { corriendo: '1.7.2', hay_update: false, upstream: { detras: 0 } };
assert.deepStrictEqual([DE_LEJOS, DE_ACA, AL_DIA, null].map(planAplicar),
  [{ server: false, upstream: true }, { server: true, upstream: false }, { server: false, upstream: false }, { server: false, upstream: false }]);
assert.deepStrictEqual([DE_LEJOS, DE_ACA, AL_DIA, null].map((i) => novedadesDe(i).map((g) => g.area)), [['Nuevo'], ['Arreglado'], [], []]);
assert.deepStrictEqual([DE_LEJOS, DE_ACA, AL_DIA, null].map(versionNueva), ['1.7.3', '1.7.03', '', '']);
assert.strictEqual(versionNueva({ corriendo: '1.7.2', proxima: '1.7.2', hay_update: true }), '', 'a copy that doesn\'t number its commits');

// The row: something new, or a server that needs a restart; an update restarts it too
assert.deepStrictEqual([DE_LEJOS, DE_ACA, AL_DIA, null].map(fila), ['nueva', 'nueva', '', '']);
assert.strictEqual(fila({ ...AL_DIA, loop_degradado: true }), 'reiniciar');
assert.strictEqual(fila({ ...DE_ACA, loop_degradado: true }), 'nueva');

// The version line of Settings
assert.deepStrictEqual(estadoVersion({ corriendo: '1.7.00' }), { version: 'v1.7', update: false });
assert.deepStrictEqual(estadoVersion(DE_LEJOS), { version: 'v1.7.2', update: true });
assert.strictEqual(estadoVersion({ hay_update: true }), null);

// Reload only when the server has its sessions back…
const recarga = (resp, n, salud) => decidirRecargaReady(resp, n, 120, salud);
assert.strictEqual(recarga({ ready: true }, 1), 'recargar');
assert.strictEqual(recarga({ ready: true }, 200), 'recargar');
for (const r of [{ ready: false }, null, {}, { ready: 'sí' }]) {
  assert.strictEqual(recarga(r, 5), 'esperar');
  assert.strictEqual(recarga(r, 121), 'rendirse');
}
// …or when it has been answering for a while: a `ready` that never comes doesn't lock the page
assert.strictEqual(recarga({ ready: false }, 40, 29), 'esperar');
assert.strictEqual(recarga({ ready: false }, 40, 30), 'recargar');

// The notice after the reload: until the terminals are in and the server breathes
const cola = (pendientes, activos, usada = true) => ({ pendientes, activos, usada });
const mira = (...a) => decidirOverlayPostReload(...a) === 'ocultar';
assert.ok(!mira(cola(3, 2), 5000, 0) && !mira(cola(0, 1), 5000, 0), 'some still coming in');
assert.ok(mira(cola(0, 0), 2200, 1300, 3));
assert.ok(!mira(cola(0, 0), 2200, 400, 3), 'they have just come in');
assert.ok(!mira(cola(0, 0), 300, 1300, 3), 'too short to be read');
assert.ok(!mira(cola(0, 0), 2200, 1300, 2), 'the server still chokes');
assert.ok(mira(cola(0, 0), 2200, 1300, null), 'not measured');
assert.ok(mira(cola(0, 0), 7000, 5100, 0) && !mira(cola(0, 0), 7000, 4000, 0), 'a machine that is always busy');
for (const st of [cola(0, 0, false), null]) assert.ok(!mira(st, 1000, 0) && mira(st, 2600, 0), 'no terminals');
assert.ok(mira(cola(9, 2), 12001, 0), 'never more than 12 s');
console.log('updater: ok');
