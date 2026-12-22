// node frontend/sections/agentes/__tests__/agentes-rutinas.test.js
// Lógica pura de las automatizaciones (agentes-rutinas-pure.js).
'use strict';
const assert = require('assert');
const R = require('../agentes-rutinas-pure.js');

let fails = 0;
function test(nombre, fn) {
  try { fn(); console.log('  ok  ' + nombre); } catch (e) { fails++; console.log('  FALLA ' + nombre + '\n      ' + (e && e.stack || e)); }
}

console.log('agentes-rutinas-pure');
test('cronDe: los presets en palabras → cron de 5 campos', () => {
  assert.strictEqual(R.cronDe({ modo: 'dia', hora: '08:00' }), '0 8 * * *');
  assert.strictEqual(R.cronDe({ modo: 'habiles', hora: '8:30' }), '30 8 * * 1-5');
  assert.strictEqual(R.cronDe({ modo: 'semana', hora: '09:15', dias: [5, 1, 1, 0] }), '15 9 * * 0,1,5');
  assert.strictEqual(R.cronDe({ modo: 'semana', hora: '09:15', dias: [] }), '');
  assert.strictEqual(R.cronDe({ modo: 'minutos', cada: 15 }), '*/15 * * * *');
  assert.strictEqual(R.cronDe({ modo: 'minutos', cada: 1 }), '* * * * *');
  assert.strictEqual(R.cronDe({ modo: 'minutos', cada: 90 }), '');
  assert.strictEqual(R.cronDe({ modo: 'horas', cada: 2 }), '0 */2 * * *');
  assert.strictEqual(R.cronDe({ modo: 'horas', cada: 1 }), '0 * * * *');
  assert.strictEqual(R.cronDe({ modo: 'personalizado', cron: ' 0 8 1-7 * 1 ' }), '0 8 1-7 * 1');
  assert.strictEqual(R.cronDe({ modo: 'dia', hora: '25:00' }), '');
});
test('presetDe: el cron vuelve al editor; lo raro queda personalizado', () => {
  assert.deepStrictEqual(R.presetDe('0 8 * * 1-5').modo, 'habiles');
  assert.strictEqual(R.presetDe('0 8 * * 1-5').hora, '08:00');
  assert.deepStrictEqual([R.presetDe('15 9 * * 1,3').modo, R.presetDe('15 9 * * 1,3').dias], ['semana', [1, 3]]);
  assert.deepStrictEqual(R.presetDe('15 9 * * 7').dias, [0], 'el 7 es domingo');
  assert.deepStrictEqual([R.presetDe('*/10 * * * *').modo, R.presetDe('*/10 * * * *').cada], ['minutos', 10]);
  assert.deepStrictEqual([R.presetDe('0 */3 * * *').modo, R.presetDe('0 */3 * * *').cada], ['horas', 3]);
  assert.strictEqual(R.presetDe('0 8 1-7 * 1').modo, 'personalizado');
  assert.strictEqual(R.presetDe('0 8 1-7 * 1').cron, '0 8 1-7 * 1');
  assert.strictEqual(R.presetDe('').modo, 'dia');
  for (const c of ['0 8 * * *', '30 8 * * 1-5', '15 9 * * 0,1,5', '*/15 * * * *', '0 */2 * * *']) {
    assert.strictEqual(R.cronDe(R.presetDe(c)), c, `ida y vuelta: ${c}`);
  }
});
test('direcciones: separadas por coma, espacio o punto y coma, sin repetir', () => {
  assert.deepStrictEqual(R.direcciones('Ana@x.com, @cliente.com; ana@x.com  b'), ['ana@x.com', '@cliente.com', 'b']);
  assert.deepStrictEqual(R.direcciones(''), []);
});
test('formDe: valores por defecto y desde un DTO', () => {
  const n = R.formDe(null, { disparador: 'correo', zona: 'Europe/Madrid', ahora: Date.parse('2026-12-03T10:00:00') });
  assert.strictEqual(n.disparador, 'correo');
  assert.strictEqual(n.accion, 'avisar');
  assert.strictEqual(n.zona, 'Europe/Madrid');
  assert.strictEqual(n.fecha, '2026-12-04');
  assert.strictEqual(n.ignorar_masivos, true);
  const f = R.formDe({ id: 'rut_1', nombre: 'Diario', disparador: 'horario', cron: '0 8 * * 1-5', zona: 'UTC', prompt: 'x', accion: 'agente' });
  assert.deepStrictEqual([f.preset.modo, f.preset.hora, f.accion], ['habiles', '08:00', 'agente']);
  const u = R.formDe({ disparador: 'una_vez', en: '2026-12-24T09:30' });
  assert.deepStrictEqual([u.fecha, u.hora], ['2026-12-24', '09:30']);
  const c = R.formDe({ disparador: 'correo', accion: 'si_importa', config: { conexion_id: 'mail_1', solo_de: ['a@x.com', '@y.com'], ignorar_masivos: false, confiar: true } });
  assert.deepStrictEqual([c.accion, c.conexion_id, c.solo_de, c.ignorar_masivos, c.confiar], ['si_importa', 'mail_1', 'a@x.com, @y.com', false, true]);
});
test('cuerpo: horario, una vez, webhook, correo y página (y sus errores)', () => {
  const base = { nombre: ' Diario ', prompt: 'Resumí', zona: 'UTC' };
  assert.deepStrictEqual(R.cuerpo({ ...base, disparador: 'horario', preset: { modo: 'habiles', hora: '08:00' } }).cuerpo,
    { nombre: 'Diario', prompt: 'Resumí', disparador: 'horario', cron: '0 8 * * 1-5', zona: 'UTC' });
  assert.ok(!('disparador' in R.cuerpo({ ...base, disparador: 'horario', preset: { modo: 'dia', hora: '08:00' } }, { editar: true }).cuerpo));
  assert.strictEqual(R.cuerpo({ ...base, nombre: ' ', disparador: 'horario' }).error, 'La automatización necesita un nombre.');
  assert.strictEqual(R.cuerpo({ ...base, prompt: '', disparador: 'horario', preset: { modo: 'dia', hora: '8:00' } }).error,
    'Escribí qué tiene que hacer.');
  assert.strictEqual(R.cuerpo({ ...base, disparador: 'horario', preset: { modo: 'semana', hora: '8:00', dias: [] } }).error, 'Completá cuándo corre.');
  // Como mucho cada 5 minutos (el server también lo exige y la vista previa lo dice)
  assert.strictEqual(R.MIN_MINUTOS, 5);
  assert.strictEqual(R.cuerpo({ ...base, disparador: 'horario', preset: { modo: 'minutos', cada: 2 } }).error,
    'Puede correr como mucho cada 5 minutos.');
  assert.strictEqual(R.cuerpo({ ...base, disparador: 'horario', preset: { modo: 'minutos', cada: 5 } }).cuerpo.cron, '*/5 * * * *');
  assert.strictEqual(R.cuerpo({ ...base, disparador: 'una_vez', fecha: '2026-12-24', hora: '09:00' }).cuerpo.en, '2026-12-24T09:00');
  assert.ok(R.cuerpo({ ...base, disparador: 'una_vez', fecha: 'mañana', hora: '09:00' }).error);
  assert.deepStrictEqual(R.cuerpo({ ...base, disparador: 'webhook', confiar: true }).cuerpo.config, { confiar: true });
  // correo: «Solo avisarme» no necesita prompt; sin conexión → error
  const c = R.cuerpo({ nombre: 'Correo', prompt: '', disparador: 'correo', accion: 'avisar', conexion_id: 'mail_1', solo_de: 'a@x.com', nunca_de: '', ignorar_masivos: true, ignorar_leidos: true });
  assert.strictEqual(c.cuerpo.accion, 'avisar');
  assert.deepStrictEqual(c.cuerpo.config.solo_de, ['a@x.com']);
  assert.strictEqual(R.cuerpo({ nombre: 'C', disparador: 'correo', accion: 'avisar' }).error, 'Elegí un correo conectado (o conectá uno).');
  assert.ok(R.cuerpo({ nombre: 'C', disparador: 'correo', accion: 'agente', conexion_id: 'm', prompt: '' }).error);
  // página
  const p = R.cuerpo({ nombre: 'Stock', disparador: 'pagina', accion: 'avisar', url: 'https://tienda.example.com/p', que_mirar: 'existe', buscar: 'hay stock', selector: '#s', intervalo_min: 2 });
  assert.deepStrictEqual(p.cuerpo.config, { url: 'https://tienda.example.com/p', que_mirar: 'existe', intervalo_min: 5, confiar: false, via: 'http', selector: '#s', buscar: 'hay stock' });
  assert.strictEqual(R.cuerpo({ nombre: 'S', disparador: 'pagina', url: 'tienda' }).error, 'La página tiene que ser una dirección http(s) completa.');
  assert.strictEqual(R.cuerpo({ nombre: 'S', disparador: 'pagina', url: 'https://a.com/x', que_mirar: 'existe' }).error, 'Decime qué texto buscar en la página.');
});
test('sin nombre, se llama como lo que hace; y cómo le fue la última vez', () => {
  assert.strictEqual(R.nombreSugerido({ disparador: 'horario', prompt: 'Revisá mis pendientes. Después avisame.' }), 'Revisá mis pendientes');
  assert.strictEqual(R.nombreSugerido({ disparador: 'pagina', accion: 'avisar', url: 'https://www.tienda.example.com/p' }), 'Cambios en tienda.example.com');
  assert.strictEqual(R.nombreSugerido({ disparador: 'correo', accion: 'avisar' }), 'Correos nuevos');
  const largo = R.nombreSugerido({ disparador: 'horario', prompt: 'Armá un resumen larguísimo de todo lo que pasó ayer en la tienda' });
  assert.ok(largo.length <= 48 && largo.endsWith('…') && !largo.includes('pasó…a'));
  const ya = Date.parse('2026-12-03T12:00:00Z');
  const u = R.ultima({ ultima_ejecucion: { estado: 'ok', fin: '2026-12-03T09:00:00Z', mensaje_id: 41 } }, ya);
  assert.deepStrictEqual(u, { texto: 'Salió bien hace 3 h', nivel: '', mensaje: 41 });
  assert.strictEqual(R.ultima({ ultima_ejecucion: { estado: 'error', fin: '2026-12-03T09:00:00Z' } }, ya).nivel, 'err');
  assert.strictEqual(R.ultima({}, ya), null);
});
test('hallazgos en una línea, duración de una corrida', () => {
  assert.strictEqual(R.lineaHallazgo({ resumen: { de: 'ana@x.com', de_nombre: 'Ana Pérez', asunto: 'Contrato' } }), 'Ana Pérez — Contrato');
  assert.strictEqual(R.lineaHallazgo({ resumen: { que_mirar: 'numero', antes: 120, ahora: 99 } }), '120 → 99');
  assert.strictEqual(R.lineaHallazgo({ resumen: { que_mirar: 'existe', buscar: 'stock', aparece: true } }), 'Apareció «stock»');
  assert.strictEqual(R.lineaHallazgo({ resumen: { que_mirar: 'texto', agregado: ['a', 'b'], quitado: [] } }), '+2 −0');
  assert.strictEqual(R.duracion({ inicio: '2026-12-03T10:00:00+00:00', fin: '2026-12-03T10:00:12+00:00' }), '12 s');
  assert.strictEqual(R.duracion({ inicio: '2026-12-03T10:00:00+00:00', fin: '2026-12-03T10:05:00+00:00' }), '5 min');
  assert.strictEqual(R.duracion({ inicio: '2026-12-03T10:00:00+00:00', fin: null }), '');
});
test('silencio de 1 h: guardar, leer y vencidos; proveedores no soportados al final', () => {
  const mem = {};
  const st = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  R.guardarSilencios(st, { rut_a: 1000, rut_b: 5000 });
  assert.deepStrictEqual(R.leerSilencios(st), { rut_a: 1000, rut_b: 5000 });
  assert.deepStrictEqual(R.vencidos(R.leerSilencios(st), 2000), ['rut_a']);
  assert.deepStrictEqual(R.leerSilencios({ getItem: () => { throw new Error('bloqueado'); } }), {});
  assert.deepStrictEqual(R.ordenarProveedores([{ id: 'outlook', soportado: false }, { id: 'gmail' }, { id: 'imap' }]).map((p) => p.id), ['gmail', 'imap', 'outlook']);
});

if (fails) { console.log(`\n${fails} test(s) fallaron`); process.exit(1); }
console.log('\nagentes-rutinas: todo ok');
