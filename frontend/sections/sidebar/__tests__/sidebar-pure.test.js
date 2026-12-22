'use strict';
// The list on the left: its rows, who climbs, when it folds, the account at its foot.
// node frontend/sections/sidebar/__tests__/sidebar-pure.test.js
const assert = require('assert');
const S = require('../sidebar-pure.js');
const E = require('../../../shell/estados.js');
const T = (s) => s;

assert.strictEqual(S.inicial('jarvis-workspace'), 'J');
assert.strictEqual(S.inicial('  ñandú'), 'Ñ');
assert.strictEqual(S.inicial('—'), '?');

// ── Rows ──
const proyectos = [
  { id: 1, nombre: 'cafe-online', seccion: 'active' }, { id: 2, nombre: 'blog', seccion: 'active' },
  { id: 3, nombre: 'viejo', seccion: 'archived' }, { id: 4, nombre: 'más viejo', seccion: 'archived' }];
const terminales = [
  { id: 10, project_id: 1, nombre: 'Frontend', tipo_ia: 'claude', marca: 'trabajando', titulo: 'Editando app.js' },
  { id: 11, project_id: 1, nombre: 'Tests', tipo_ia: 'codex', marca: 'espera', porque: '¿Corro los tests?' },
  { id: 12, project_id: 1, nombre: 'Escondida', tipo_ia: 'manual', marca: '', segundo_plano: true },
  { id: 13, project_id: 1, nombre: 'Página web', tipo_ia: 'manual', marca: '', segundo_plano: true, servicio: true },
  { id: 20, project_id: 2, nombre: 'Posts', tipo_ia: 'claude', marca: 'error', porque: 'Se quedó sin cuota' },
  { id: 21, project_id: 2, nombre: 'Otra', tipo_ia: 'claude', marca: 'fin' }];
const filas = (o) => S.filas(Object.assign({ proyectos, terminales, t: T, marcaDe: (pid) => E.deProyecto(terminales, pid) }, o));
const claves = (f) => f.map((x) => x.clave);

let f = filas({ abierto: '1' });
assert.deepStrictEqual(claves(f), ['p1', 't10', 't11', 't12', 'p2', 'archivados'], 'only the open one shows its terminals; hidden ones last; no services');
assert.strictEqual(f[0].marca, '', 'its terminals say it below');
assert.deepStrictEqual([f[4].marca, f[4].tid], ['error', 20], 'a closed one says it, and where to go');
assert.strictEqual(f[4].tip, 'blog\nSe quedó sin cuota');
assert.strictEqual(f[2].tip, 'Tests\n¿Corro los tests?');
assert.strictEqual(f[1].tip, 'Frontend\nEditando app.js');
assert.ok(f[3].oculta && !f[2].oculta);
assert.deepStrictEqual(f.filter((x) => x.tipo === 'proyecto').map((x) => x.numero), [1, 2]);

// the order of the grid rules
assert.deepStrictEqual(claves(filas({ abierto: 1, orden: ['11', '10'] })).slice(1, 4), ['t11', 't10', 't12']);
// archived: folded away, except the one you are in
assert.deepStrictEqual(claves(filas({ abierto: 3 })), ['p1', 'p2', 'archivados', 'p3']);
assert.deepStrictEqual(claves(filas({ abierto: 1, verArchivados: true })).slice(-3), ['archivados', 'p3', 'p4']);
assert.strictEqual(filas({ abierto: 3 })[3].numero, 0, 'an archived one has no Ctrl+N');
// an open project without terminals still says what a hidden service can't
assert.deepStrictEqual(S.filas({ proyectos: null, terminales: null, marcaDe: () => ({ marca: '' }) }), []);
assert.strictEqual(S.terminalesDe([{ id: 1, project_id: 1, nombre: 'Shell', cerrada: true }], 1, null, T)[0].tip, 'Shell\nSu programa se cerró');

// ── Climbing: over the quiet ones, not over who works; the one passed takes it back ──
const trabajan = (...ids) => (x) => ids.map(String).includes(String(x));
let r = S.subir([1, 2, 3, 4], 4, trabajan(2, 4), {});
assert.deepStrictEqual(r.ids, ['1', '2', '4', '3']);
assert.deepStrictEqual(r.reclamos, { 3: ['4'] });
r = S.subir(r.ids, 3, trabajan(2, 4, 3), r.reclamos);
assert.deepStrictEqual(r.ids, ['1', '2', '3', '4'], '3 works again: back above 4 even if 4 is still working');
assert.deepStrictEqual(r.reclamos, {});
assert.strictEqual(S.subir([1, 2], 1, trabajan(1), {}), null);
assert.strictEqual(S.subir([1, 2], 2, trabajan(1, 2), {}), null);
assert.strictEqual(S.subir([1, 2], 9, trabajan(9), {}), null);

// ── Folding by itself ──
const debe = (ancho, o) => S.debePlegarse(Object.assign({ ancho }, o));
assert.strictEqual(debe(1440), false);
assert.strictEqual(debe(720), true, 'a narrow window');
assert.strictEqual(debe(900), false);
assert.strictEqual(debe(1440, { panel: true }), false);
assert.strictEqual(debe(1100, { panel: true }), true);
assert.strictEqual(debe(1100), false);
assert.strictEqual(debe(1440, { panel: true, amplio: true }), true, 'a file takes half: the terminals would get 596');
assert.strictEqual(debe(1920, { panel: true, amplio: true }), false);
assert.strictEqual(debe(1440, { panel: true, anchoPanel: 560 }), true);
assert.strictEqual(debe(NaN), false);

// ── Account ──
const uso = { plan: 'max', ventanas: [{ clave: 'semana', usado: 40 }, { clave: '5h', usado: 82 }, { clave: 'semana', modelo: 'Opus', usado: 95 }] };
assert.strictEqual(S.ventanaPrincipal(uso).clave, '5h');
assert.strictEqual(S.ventanaPrincipal({ ventanas: [uso.ventanas[2], uso.ventanas[0]] }).modelo, undefined);
assert.strictEqual(S.ventanaPrincipal({ ventanas: [{ clave: 'x', usado: null }] }), null);
assert.strictEqual(S.etiquetaVentana(uso.ventanas[1], T), 'Sesión 5 h');
assert.strictEqual(S.etiquetaVentana(uso.ventanas[2], T), 'Semana Opus');
const cuentas = S.cuentasPlanas({ clis: [{ cuentas: [{ id: 'a', tipo: 'codex', activa: true, label: 'Trabajo' }] },
  { cuentas: [{ id: 'b', tipo: 'claude', activa: true, label: 'Personal' }, { id: 'c', tipo: 'claude', activa: false }] }, {}] });
assert.strictEqual(cuentas.length, 3);
assert.deepStrictEqual(S.usoWorkspace(cuentas, { b: uso }, ['claude']).map((x) => [x.cuenta.id, x.uso.plan]), [['b', 'max']]);
assert.strictEqual(S.resumenPie(cuentas, { b: uso }).nombre, 'Personal');
assert.strictEqual(S.resumenPie([], {}), null);
assert.strictEqual(S.nombrePlan('team_premium'), 'Team premium');
assert.strictEqual(S.nombrePlan(null), '');
assert.deepStrictEqual([S.claseUso(10), S.claseUso(80), S.claseUso(100), S.claseUso(null)], ['', 'medio', 'alto', '']);
console.log('sidebar-pure.test.js OK');
