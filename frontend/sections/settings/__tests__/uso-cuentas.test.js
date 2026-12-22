'use strict';
const assert = require('node:assert');
const U = require('../uso-cuentas.js');

assert.strictEqual(U.nivel(10), 'ok');
assert.strictEqual(U.nivel(70), 'medio');
assert.strictEqual(U.nivel(95), 'critico');
assert.strictEqual(U.restante(23.4), 77);
assert.strictEqual(U.restante(120), 0);

const ahora = Date.parse('2026-09-29T10:00:00Z');
assert.strictEqual(U.faltaPara('2026-09-29T12:10:00Z', ahora), '2 h 10 min');
assert.strictEqual(U.faltaPara('2026-10-02T14:00:00Z', ahora), '3 d 4 h');
assert.strictEqual(U.faltaPara('2026-09-29T10:12:00Z', ahora), '12 min');
assert.strictEqual(U.faltaPara('2026-09-29T09:00:00Z', ahora), null, 'fecha pasada');
assert.strictEqual(U.faltaPara(null, ahora), null);
assert.strictEqual(U.faltaPara('basura', ahora), null);

// ── etiquetaCorta: el nombre de cada ventana en la fila ──
assert.strictEqual(U.etiquetaCorta({ clave: '5h' }), 'Sesión 5 h');
assert.strictEqual(U.etiquetaCorta({ clave: 'sesion' }), 'Sesión 5 h', 'nombre viejo de la ventana de 5 h');
assert.strictEqual(U.etiquetaCorta({ clave: 'semana', modelo: null }), 'Semana');
assert.strictEqual(U.etiquetaCorta({ clave: 'semana', modelo: 'Opus' }), 'Semana Opus');
assert.strictEqual(U.etiquetaCorta({ clave: 'semana', modelo: 'Fable' }), 'Semana Fable', 'un modelo futuro se pega igual');
assert.strictEqual(U.etiquetaCorta({ clave: 'mes' }), 'Mes');
assert.strictEqual(U.etiquetaCorta({ clave: 'mes', auto: true }), 'Mes · Auto');
assert.strictEqual(U.etiquetaCorta({ clave: 'mes', incluido: true }), 'Mes · Auto');
assert.strictEqual(U.etiquetaCorta({ clave: 'mes', modelo: 'Auto' }), 'Mes · Auto', 'modelo "Auto" = cupo automático');
assert.strictEqual(U.etiquetaCorta({ clave: 'SEMANA' }), 'Semana', 'la clave no distingue mayúsculas');
assert.strictEqual(U.etiquetaCorta({ clave: 'dia' }), 'Día');
// Genéricas del backend (duración que no es 5 h / día / semana / mes).
assert.strictEqual(U.etiquetaCorta({ clave: '8h' }), 'Sesión 8 h');
assert.strictEqual(U.etiquetaCorta({ clave: '3d', modelo: 'Opus' }), '3 días Opus');
assert.strictEqual(U.etiquetaCorta({ clave: 'periodo' }), 'Período');
assert.strictEqual(U.etiquetaCorta({ clave: 'mes', modelo: 'API' }), 'Mes API');
// Clave desconocida: la etiqueta del backend, o la clave con mayúscula.
assert.strictEqual(U.etiquetaCorta({ clave: 'creditos', etiqueta: 'Créditos' }), 'Créditos');
assert.strictEqual(U.etiquetaCorta({ clave: 'trimestre' }), 'Trimestre');
assert.strictEqual(U.etiquetaCorta(null), '');

const ventanas = [
  { clave: '5h', modelo: null, usado: 30, reinicia: '2026-09-29T12:10:00Z' },
  { clave: 'semana', modelo: null, usado: 92, reinicia: '2026-10-02T14:00:00Z' },
  { clave: 'semana', modelo: 'Fable', usado: 71.6, reinicia: null },
];
assert.strictEqual(U.masApretada(ventanas).usado, 92);
assert.strictEqual(U.masApretada([]), null);

// ── usoDeCuenta: la entrada de /api/cuentas/uso de una cuenta ──
const mapa = { 7: { estado: 'ok', ventanas } };
assert.strictEqual(U.usoDeCuenta(null, { id: 7, tipo: 'claude' }), null, 'sin mapa = cargando');
assert.strictEqual(U.usoDeCuenta(mapa, { id: 7, tipo: 'claude' }).estado, 'ok');
assert.strictEqual(U.usoDeCuenta(mapa, { id: 8, tipo: 'claude' }).estado, 'sin_datos', 'CLI que informa, sin medir todavía');
assert.strictEqual(U.usoDeCuenta(mapa, { id: 9, tipo: 'qwen' }).estado, 'no_soportado');
assert.strictEqual(U.usoDeCuenta(mapa, { id: 10, tipo: 'grok' }).estado, 'sin_datos', 'grok está en TIPOS_USO');
assert.ok(U.soportaUso('codex') && U.soportaUso('cursor') && !U.soportaUso('pi'));

// ── nombrePlan ──
assert.strictEqual(U.nombrePlan('max'), 'Max');
assert.strictEqual(U.nombrePlan('team_premium'), 'Team premium');
assert.strictEqual(U.nombrePlan(null), '');
assert.strictEqual(U.nombrePlan('  '), '');

// ── medidoEn / actualizadoHace: el «Actualizado hace N s» de la barra ──
const t0 = Date.parse('2026-09-29T09:59:10Z');
assert.strictEqual(U.medidoEn({
  1: { estado: 'ok', fuente: 'api', visto: '2026-09-29T09:59:40Z' },
  2: { estado: 'ok', fuente: 'api', visto: '2026-09-29T09:59:10Z' },
  3: { estado: 'ok', fuente: 'sesion', visto: '2026-09-20T00:00:00Z' },   // dato viejo del CLI: no cuenta
  4: { estado: 'no_soportado', visto: '2026-09-01T00:00:00Z' },
}, 123), t0, 'el visto más viejo de lo medido en vivo');
assert.strictEqual(U.medidoEn({}, 123), 123, 'sin nada medible → respaldo');
assert.strictEqual(U.medidoEn(null), null);
assert.strictEqual(U.actualizadoHace(ahora - 12000, ahora), 'Actualizado hace 12 s');
assert.strictEqual(U.actualizadoHace(ahora - 185000, ahora), 'Actualizado hace 3 min');
assert.strictEqual(U.actualizadoHace(ahora - 2 * 3600e3, ahora), 'Actualizado hace 2 h');
assert.strictEqual(U.actualizadoHace(ahora + 5000, ahora), 'Actualizado hace 0 s', 'reloj adelantado no da negativos');
assert.strictEqual(U.actualizadoHace(null, ahora), '');

// ── htmlVentanas: detalle completo ──
const det = U.htmlVentanas({ estado: 'ok', plan: 'max', fuente: 'api', ventanas }, { ahora });
assert.strictEqual((det.match(/class="cu-v /g) || []).length, 3, 'una fila por ventana');
assert.ok(det.includes('30% usado') && det.includes('92% usado') && det.includes('72% usado'));
assert.ok(det.includes('width:92%'), 'la barra se llena con lo USADO');
assert.ok(det.includes('cu-v critico') && det.includes('cu-v medio') && det.includes('cu-v ok'));
assert.ok(det.includes('se reinicia en 2 h 10 min') && det.includes('se reinicia en 3 d 4 h'));
assert.ok(det.includes('<span>Semana</span> Fable'), 'la base en su propio nodo (i18n), el modelo pegado');
assert.ok(det.includes('role="meter"') && det.includes('aria-valuenow="92"'));
assert.ok(!det.includes('última sesión'));
assert.ok(U.htmlVentanas({ estado: 'ok', fuente: 'sesion', ventanas }, { ahora }).includes('última sesión'),
  'dato de la sesión del CLI: se aclara que no es en vivo');

// ── htmlVentanas: compacto (la fila) ──
const comp = U.htmlVentanas({ estado: 'ok', ventanas }, { ahora, compacto: true });
assert.strictEqual((comp.match(/class="cu-m /g) || []).length, 3, 'una mini-barra por ventana');
assert.ok(comp.includes('>92%<') && comp.includes('>30%<'));
assert.ok(comp.includes('data-tip="Sesión 5 h · 30% usado · se reinicia en 2 h 10 min"'));
assert.ok(!comp.includes('role="meter"'), 'en la fila las barras son decorativas (el detalle tiene los meters)');

// Estados sin datos: texto corto y honesto, sin barras.
const vencido = U.htmlVentanas({ estado: 'token_vencido', ventanas: [] }, { compacto: true });
assert.ok(vencido.includes('Uso sin actualizar') && !vencido.includes('cu-bar'));
assert.ok(U.htmlVentanas({ estado: 'token_vencido' }).includes('Se actualiza sola'), 'el detalle explica más');
assert.ok(U.htmlVentanas({ estado: 'no_soportado' }, { compacto: true }).includes('Este CLI no informa su uso'));
assert.ok(U.htmlVentanas({ estado: 'sin_datos' }, { compacto: true }).includes('Sin datos de uso'));
assert.ok(U.htmlVentanas({ estado: 'ok', ventanas: [] }, { compacto: true }).includes('Sin datos de uso'));
assert.ok(U.htmlVentanas({ estado: 'error' }, { compacto: true }).includes('No se pudo consultar el uso'));
assert.ok(U.htmlVentanas({ estado: 'sin_credencial' }, { compacto: true }).includes('Falta iniciar sesión'));
assert.ok(U.htmlVentanas({ estado: 'raro_nuevo' }, { compacto: true }).includes('Sin datos de uso'), 'estado desconocido no rompe');
assert.ok(U.htmlVentanas(null, { compacto: true }).includes('cargando'));

// Escapa lo que viene del proveedor (modelo, etiqueta).
const malo = U.htmlVentanas({ estado: 'ok', ventanas: [{ clave: 'x', etiqueta: '<img src=x>', modelo: '"><b>', usado: 5 }] }, { compacto: true });
assert.ok(!malo.includes('<img') && !malo.includes('"><b>'));
// usado fuera de rango → se recorta a 0-100.
assert.ok(U.htmlVentanas({ estado: 'ok', ventanas: [{ clave: 'mes', usado: 140 }] }).includes('width:100%'));

console.log('uso-cuentas: ok');
