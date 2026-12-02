// Sidebar (rediseño 2026-12): estado de las filas de proyecto, Bandeja,
// Recientes, Actividad y el uso por workspace del pie.
'use strict';
const assert = require('assert');
const S = require('../sidebar-pure.js');

const T = (s) => s;
const AHORA = 1_800_000_000;

// ── inicial ──
assert.strictEqual(S.inicial('jarvis-workspace'), 'J');
assert.strictEqual(S.inicial('  ñandú'), 'Ñ');
assert.strictEqual(S.inicial('42-api'), '4');
assert.strictEqual(S.inicial('—'), '?');
assert.strictEqual(S.inicial(null), '?');

// ── estadoFila: lo que te necesita gana a lo que trabaja ──
assert.deepStrictEqual(S.estadoFila({ status: 'idle', branch: 'main' }, [], T), { dot: '', sub: 'main', subErr: false });
assert.deepStrictEqual(S.estadoFila({ status: 'run', branch: 'feat/hero' }, [], T), { dot: 'work', sub: 'feat/hero', subErr: false });
assert.strictEqual(S.estadoFila({ status: 'run' }, [{ motivo: 'espera' }], T).dot, 'wait');
assert.strictEqual(S.estadoFila({ status: 'idle' }, [{ motivo: 'espera' }, { motivo: 'error' }], T).dot, 'err');
assert.deepStrictEqual(S.estadoFila({ status: 'idle', branch: 'main' }, [{ motivo: 'limite' }], T),
  { dot: 'err', sub: 'sin cuota', subErr: true });
// archivado no trabaja
assert.strictEqual(S.estadoFila({ status: 'run', seccion: 'archived' }, [], T).dot, '');
assert.strictEqual(S.estadoFila({}, null, T).sub, '');

// ── hace ──
assert.strictEqual(S.hace(AHORA - 10, AHORA, T), 'ahora');
assert.strictEqual(S.hace(AHORA - 180, AHORA, T), 'hace 3 min');
assert.strictEqual(S.hace(AHORA - 2 * 3600, AHORA, T), 'hace 2 h');
assert.strictEqual(S.hace(AHORA - 30 * 3600, AHORA, T), 'ayer');
assert.strictEqual(S.hace(AHORA - 4 * 86400, AHORA, T), 'hace 4 d');

// ── agentes ──
const esp = { id: 1, project_id: 1, proyecto: 'web', tipo_ia: 'claude', estado: 'esperando',
  atencion: { motivo: 'espera', ts: AHORA - 60 }, pregunta: { pregunta: '¿Aplico el commit?',
  opciones: [{ tecla: '1', texto: 'Yes' }, { tecla: '2', texto: "Yes, and don't ask again" },
             { tecla: '3', texto: 'No (esc)' }, { tecla: '4', texto: 'Otra' }], yn: false } };
const err = { id: 2, project_id: 2, proyecto: 'api', tipo_ia: 'codex', estado: 'quieto',
  atencion: { motivo: 'error', detalle: 'tests rojos', ts: AHORA - 30 } };
const lim = { id: 3, project_id: 2, proyecto: 'api', tipo_ia: 'claude', estado: 'quieto',
  atencion: { motivo: 'limite', ts: AHORA - 600 } };
const trab = { id: 4, project_id: 1, proyecto: 'web', tipo_ia: 'claude', estado: 'trabajando',
  estado_hace_s: 20, titulo: 'Editando hero.tsx' };
const fin = { id: 5, project_id: 3, proyecto: 'docs', tipo_ia: 'qwen', estado: 'termino',
  estado_hace_s: 400, tarea: { texto: 'Generar sitemap' } };
const sh = { id: 6, project_id: 1, proyecto: 'web', tipo_ia: 'manual', estado: 'quieto' };
const todos = [esp, err, lim, trab, fin, sh];

assert.strictEqual(S.motivoDe(esp), 'espera');
assert.strictEqual(S.motivoDe({ estado: 'esperando' }), 'espera');   // sin atencion todavía
assert.strictEqual(S.motivoDe(trab), '');
assert.strictEqual(S.anilloDe(esp), 'wait');
assert.strictEqual(S.anilloDe(err), 'err');
assert.strictEqual(S.anilloDe(trab), 'work');
assert.strictEqual(S.anilloDe(fin), 'done');
assert.strictEqual(S.anilloDe({ estado: 'caido' }), 'err');
assert.strictEqual(S.anilloDe(sh), '');
assert.ok(S.esShell('manual') && S.esShell('') && !S.esShell('claude'));

// bandeja: urgencia (límite > error > espera), y los vistos no vuelven salvo aviso nuevo
assert.deepStrictEqual(S.bandeja(todos, {}, AHORA).map((a) => a.id), [3, 2, 1]);
const vistos = { 1: S.marcaVisto(esp) };
assert.deepStrictEqual(S.bandeja(todos, vistos, AHORA).map((a) => a.id), [3, 2]);
assert.strictEqual(S.contarAtencion(todos, vistos), 2);
const espNuevo = Object.assign({}, esp, { atencion: { motivo: 'espera', ts: AHORA } });
assert.ok(!S.esVisto(espNuevo, vistos), 'una pregunta nueva del mismo agente vuelve a la bandeja');

// respuestas rápidas: máx. 3, sin el «(esc)» del CLI; y/n
assert.deepStrictEqual(S.respuestasRapidas(esp.pregunta).map((r) => r.tecla), ['1', '2', '3']);
assert.strictEqual(S.respuestasRapidas(esp.pregunta)[2].texto, 'No');
assert.deepStrictEqual(S.respuestasRapidas({ pregunta: '¿Seguro?', opciones: [], yn: true }).map((r) => r.tecla), ['y', 'n']);
assert.deepStrictEqual(S.respuestasRapidas(null), []);

assert.strictEqual(S.textoProblema(err, T), 'Terminó con error: tests rojos');
assert.strictEqual(S.textoProblema(lim, T), 'Se quedó sin cuota y no hay otra cuenta a la que rotar');
assert.strictEqual(S.lineaAgente(esp, T), '¿Aplico el commit?');
assert.strictEqual(S.lineaAgente(trab, T), 'Editando hero.tsx');
assert.strictEqual(S.lineaAgente(fin, T), 'Generar sitemap');
assert.strictEqual(S.lineaAgente({ estado: 'quieto' }, T), 'Esperando una tarea');

// recientes: sin shells; primero lo que te necesita, después lo que trabaja
const rec = S.recientes(todos, 5, AHORA).map((a) => a.id);
assert.ok(!rec.includes(6), 'los shells no van a Recientes');
assert.deepStrictEqual(rec.slice(0, 3), [2, 1, 3]);
assert.strictEqual(rec[3], 4);
assert.strictEqual(S.recientes(todos, 2, AHORA).length, 2);

// porProyecto: en el orden de la franja
const grupos = S.porProyecto(todos, [{ id: 2 }, { id: 1 }]);
assert.deepStrictEqual(grupos.map((g) => g.project_id), [2, 1, 3]);
assert.strictEqual(grupos[1].agentes.length, 3);
assert.deepStrictEqual(S.resumenEstados(todos), { trabajando: 1, esperando: 1, problemas: 2, total: 6 });

// ── actividad ──
const items = [
  { ts: AHORA - 100, tipo: 'termino', texto: 'Hero responsive' },
  { ts: AHORA - 90000, tipo: 'commit', texto: 'feat: hero' },
  { ts: AHORA - 200, tipo: 'cuenta', texto: 'Personal → Trabajo' },
  { ts: AHORA - 300, tipo: 'error', texto: '' },
];
assert.strictEqual(S.filtrarActividad(items, 'todo').length, 4);
assert.deepStrictEqual(S.filtrarActividad(items, 'agentes').map((i) => i.tipo), ['termino', 'error']);
assert.deepStrictEqual(S.filtrarActividad(items, 'commits').map((i) => i.tipo), ['commit']);
assert.deepStrictEqual(S.filtrarActividad(items, 'cuentas').map((i) => i.tipo), ['cuenta']);
assert.strictEqual(S.fraseActividad(items[0], T), 'terminó: Hero responsive');
assert.strictEqual(S.fraseActividad(items[3], T), 'terminó con error');
assert.strictEqual(S.fraseActividad({ tipo: 'commit', texto: 'feat: x' }, T), 'feat: x');
const dias = S.porDia(items, AHORA, 0);
assert.deepStrictEqual(dias.map((d) => d.dia), ['hoy', 'ayer']);
assert.deepStrictEqual(dias[0].items.map((i) => i.tipo), ['termino', 'cuenta', 'error']);

// ── cuentas / uso ──
const u1 = { estado: 'ok', plan: 'Max', ventanas: [
  { clave: 'semana', modelo: null, usado: 40 }, { clave: '5h', modelo: null, usado: 62 },
  { clave: 'semana', modelo: 'Fable', usado: 80 }] };
assert.strictEqual(S.ventanaPrincipal(u1).clave, '5h');
assert.strictEqual(S.ventanaPrincipal({ ventanas: [{ clave: 'semana', modelo: 'Opus', usado: 20 }, { clave: 'semana', usado: 10 }] }).modelo, undefined);
assert.strictEqual(S.ventanaPrincipal({ ventanas: [{ clave: 'mes', usado: 5 }, { clave: 'x', usado: 9 }] }).clave, 'x');
assert.strictEqual(S.ventanaPrincipal({ ventanas: [] }), null);
assert.strictEqual(S.etiquetaVentana({ clave: '5h' }, T), 'Sesión 5 h');
assert.strictEqual(S.etiquetaVentana({ clave: 'semana', modelo: 'Fable' }, T), 'Semana Fable');
assert.strictEqual(S.etiquetaVentana({ clave: 'mes' }, T), 'Mes');

const estado = { clis: [
  { tipo: 'claude', cuentas: [{ id: 1, tipo: 'claude', label: 'Personal', activa: true }, { id: 2, tipo: 'claude', label: 'Trabajo', activa: false }] },
  { tipo: 'codex', cuentas: [{ id: 3, tipo: 'codex', label: 'Codex', activa: true }] },
  { tipo: 'grok', cuentas: [] }] };
const planas = S.cuentasPlanas(estado);
assert.strictEqual(planas.length, 3);
assert.deepStrictEqual(S.cuentasPlanas(null), []);
const usos = { 1: u1 };
const ws = S.usoWorkspace(planas, usos, ['claude', 'manual']);
assert.deepStrictEqual(ws.map((x) => x.cuenta.id), [1], 'solo las IAs que usa este workspace, la cuenta activa');
assert.strictEqual(ws[0].uso, u1);
assert.deepStrictEqual(S.usoWorkspace(planas, usos, []), []);
const pie = S.resumenPie(planas, usos);
assert.strictEqual(pie.nombre, 'Personal');
assert.strictEqual(pie.plan, 'Max');
assert.strictEqual(S.resumenPie([], {}), null);

console.log('sidebar-pure: ok');
