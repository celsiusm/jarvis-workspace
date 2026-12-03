// node frontend/sections/agentes/__tests__/agentes.test.js
// Avatar vivo (agentes-avatar.js) y lógica pura de la sección (agentes-pure.js).
'use strict';
const assert = require('assert');
const AV = require('../agentes-avatar.js');
const P = require('../agentes-pure.js');

let fails = 0;
function test(nombre, fn) {
  try { fn(); console.log('  ok  ' + nombre); } catch (e) { fails++; console.log('  FALLA ' + nombre + '\n      ' + (e && e.stack || e)); }
}

const AHORA = Date.parse('2026-12-03T15:00:00');
const hace = (min) => new Date(AHORA - min * 60000).toISOString();

console.log('agentes-avatar');
test('12 formas blandas + antena y 12 colores (los del backend)', () => {
  assert.strictEqual(AV.FORMAS.length, 13);
  assert.strictEqual(AV.FORMAS[12], 'antena');
  assert.strictEqual(AV.COLORES.length, 12);
});
test('cada forma: 32 puntos dentro de la caja, contornos a/b morfeables', () => {
  for (const f of AV.FORMAS.slice(0, 12)) {
    const pa = AV.puntos(f, 'a'), pb = AV.puntos(f, 'b');
    assert.strictEqual(pa.length, 32);
    for (const [x, y] of pa.concat(pb)) assert.ok(x >= 8 && x <= 92 && y >= 10 && y <= 94, `${f} se sale: ${x},${y}`);
    const a = AV.path(f, 'a'), b = AV.path(f, 'b');
    assert.ok(a.startsWith('M') && a.endsWith('Z'));
    assert.strictEqual(a.split('C').length, b.split('C').length, `${f}: misma cantidad de curvas`);
    assert.notStrictEqual(a, b, `${f}: el contorno b respira distinto`);
  }
});
test('svg: clases de ánimo/color/forma, ojos, anillo y respiración sólo si es grande', () => {
  const s = AV.svg({ id: 3, color: 'verde', forma: 'nube' }, { size: 44, animo: 'trabajando' });
  assert.ok(s.includes('m-trabajando') && s.includes('c-verde') && s.includes(' vivo'));
  assert.ok(s.includes('ag-ojo') && s.includes('ag-anillo') && s.includes('<animate'));
  const chico = AV.svg({ id: 3, color: 'verde', forma: 'nube' }, { size: 16 });
  assert.ok(!chico.includes('<animate') && !chico.includes('ag-anillo') && !chico.includes(' vivo'));
  assert.ok(AV.svg({ id: 1, forma: 'nube' }, { size: 44, quieto: true }).indexOf('<animate') < 0);
  assert.ok(AV.svg({ id: 1 }, { animo: 'listo' }).includes('ag-arco'));
  assert.ok(AV.svg({ id: 1 }, { animo: 'dormido', size: 80 }).includes('ag-z'));
  assert.ok(AV.svg({ id: 1 }, { animo: 'cualquiera' }).includes('m-idle'));
});
test('antena: tallo y punta salvo en chico', () => {
  const s = AV.svg({ id: 2, forma: 'antena', color: 'amarillo' }, { size: 44 });
  assert.ok(s.includes('ag-punta') && s.includes(' antena'));
  assert.ok(!AV.svg({ id: 2, forma: 'antena' }, { size: 24 }).includes('ag-punta'));
});
test('color y forma por defecto estables desde el id', () => {
  assert.strictEqual(AV.colorDe({ id: 9 }), AV.colorDe({ id: 9 }));
  assert.ok(AV.COLORES.includes(AV.colorDe({ id: 9, color: 'inventado' })));
  assert.strictEqual(AV.colorDe({ id: 9, color: 'rosa' }), 'rosa');
  assert.ok(AV.FORMAS.includes(AV.formaDe({ id: 4 })) && AV.formaDe({ id: 4 }) !== 'antena');
});

console.log('agentes-pure');
test('ánimo: espera > trabaja > falló > sin leer > dormido > tranquilo', () => {
  const base = { actualizado: hace(5), ultimo: { rol: 'agente', estado: 'ok', ts: hace(5) } };
  assert.strictEqual(P.animo({ ...base, estado_vivo: 'trabajando', pendientes: 1 }, AHORA), 'esperando');
  assert.strictEqual(P.animo({ ...base, estado_vivo: 'trabajando' }, AHORA), 'trabajando');
  assert.strictEqual(P.animo({ ...base, ultimo: { rol: 'agente', estado: 'error', ts: hace(5) }, no_leidos: 1 }, AHORA), 'fallo');
  assert.strictEqual(P.animo({ ...base, no_leidos: 2 }, AHORA), 'listo');
  assert.strictEqual(P.animo({ actualizado: hace(60 * 30), ultimo: { rol: 'agente', ts: hace(60 * 30) } }, AHORA), 'dormido');
  assert.strictEqual(P.animo(base, AHORA), 'idle');
  assert.strictEqual(P.animo({ ...base, archivado: true }, AHORA), 'dormido');
});
test('secciones: los que esperan primero, filtro por nombre, archivados aparte', () => {
  const ags = [
    { id: 1, nombre: 'Writer', actualizado: hace(10) },
    { id: 2, nombre: 'Ops', actualizado: hace(1), pendientes: 1 },
    { id: 3, nombre: 'Researcher', actualizado: hace(2) },
    { id: 4, nombre: 'Viejo', archivado: true },
  ];
  const s = P.secciones(ags);
  assert.deepStrictEqual(s.necesitan.map((a) => a.id), [2]);
  assert.deepStrictEqual(s.agentes.map((a) => a.id), [3, 1]);
  assert.deepStrictEqual(s.archivados.map((a) => a.id), [4]);
  assert.deepStrictEqual(P.secciones(ags, 'WRI').agentes.map((a) => a.id), [1]);
});
test('previa y chip de la fila', () => {
  const ap = { categoria: 'comandos', entrada: { command: 'sudo systemctl restart web.service' } };
  assert.strictEqual(P.previa({ aprobacion: ap }), 'Quiere ejecutar sudo systemctl restart web.service');
  assert.strictEqual(P.previa({ estado_vivo: 'trabajando', paso_actual: 'Abrió una página' }), 'Abrió una página');
  assert.strictEqual(P.previa({}), 'Sin mensajes todavía');
  assert.strictEqual(P.previa({ ultimo: { rol: 'yo', texto: 'hola\nmundo' } }), 'Vos: hola mundo');
  assert.strictEqual(P.previa({ ultimo: { rol: 'agente', estado: 'error', texto: 'sin cuota' } }), 'Se cortó: sin cuota');
  assert.deepStrictEqual(P.chipFila({ aprobacion: ap }), { tipo: 'aprobar', texto: 'Aprobar' });
  assert.strictEqual(P.chipFila({ estado_vivo: 'trabajando' }).tipo, 'puntos');
  assert.deepStrictEqual(P.chipFila({ no_leidos: 12 }), { tipo: 'nuevo', texto: '9+' });
  assert.deepStrictEqual(P.chipFila({ ultimo: { ts: hace(30) } }, AHORA), { tipo: 'hora', texto: '14:30' });
  assert.strictEqual(P.chipFila({ ultimo: { ts: hace(60 * 24) } }, AHORA).texto, 'Ayer');
  assert.strictEqual(P.quiere({ categoria: 'navegador', sitio: 'github.com' }), 'Quiere usar el navegador en github.com');
});
test('duraciones y resumen de pasos', () => {
  assert.strictEqual(P.dur(4.4), '4 s');
  assert.strictEqual(P.dur(80), '1 min 20 s');
  assert.strictEqual(P.dur(120), '2 min');
  assert.strictEqual(P.dur(3720), '1 h 2 min');
  const pasos = [
    { tipo: 'comando', estado: 'ok', inicio: 100, fin: 105 },
    { tipo: 'memoria', estado: 'ok', inicio: 106, fin: 107 },
    { tipo: 'navegador', estado: 'error', inicio: 108, fin: 123 },
    { tipo: 'plan', estado: 'ok', inicio: 90, fin: 91 },
  ];
  const r = P.resumenPasos(pasos);
  assert.strictEqual(r.n, 3);
  assert.strictEqual(r.texto, '3 pasos en 23 s · Memoria: 1 guardada');
  assert.strictEqual(r.fallosTxt, '1 falló');
  assert.strictEqual(P.resumenPasos([{ tipo: 'leer', inicio: 1, fin: 2 }]).texto, '1 paso en 1 s');
  assert.strictEqual(P.resumenPasos([]), null);
});
test('etiqueta en vivo: paso corriendo > escribiendo > frase; transcurrido desde 5 s', () => {
  const t0 = AHORA / 1000 - 3;
  assert.strictEqual(P.etiquetaVivo(null, AHORA, true), 'Te está esperando');
  assert.strictEqual(P.etiquetaVivo({ inicio: t0, pasos: [{ estado: 'corriendo', titulo: 'Abrió una página', tipo: 'navegador', detalle: 'https://x.com' }] }, AHORA),
    'Abrió una página · https://x.com');
  assert.strictEqual(P.etiquetaVivo({ inicio: t0, pasos: [], vivo: 'Hol' }, AHORA), 'Escribiendo');
  assert.ok(P.FRASES.includes(P.etiquetaVivo({ inicio: t0, pasos: [] }, AHORA)));
  assert.strictEqual(P.transcurrido({ inicio: t0 }, AHORA), '');
  assert.strictEqual(P.transcurrido({ inicio: t0 - 20 }, AHORA), '23 s');
});
test('items: separadores de hora, burbujas juntas, pasos antes de la respuesta, pedidos y avisos', () => {
  const msgs = [
    { id: 1, rol: 'yo', texto: 'hola', ts: hace(200), meta: {} },
    { id: 2, rol: 'yo', texto: 'y otra cosa', ts: hace(199), meta: {} },
    { id: 3, rol: 'agente', texto: 'Listo', ts: hace(198), estado: 'ok', pasos: [{ tipo: 'leer', estado: 'ok', inicio: 1, fin: 3 }] },
    { id: 4, rol: 'yo', texto: '¿cómo está el VPS?', ts: hace(10), meta: { de: 'Writer', de_id: 7 } },
    { id: 5, rol: 'agente', texto: '', ts: hace(9), estado: 'error', meta: { codigo: 'limite' }, pasos: [] },
    { id: 6, rol: 'aviso', texto: '', ts: hace(8), meta: { tipo: 'pedido', a: 'Ops', a_id: 2, texto: 'revisá' } },
    { id: 7, rol: 'agente', texto: 'a medias', ts: hace(7), estado: 'parado', pasos: [] },
  ];
  const it = P.items(msgs, AHORA);
  assert.deepStrictEqual(it.map((x) => x.tipo),
    ['hora', 'yo', 'yo', 'pasos', 'agente', 'hora', 'pedido', 'aviso', 'pedido-hecho', 'agente', 'aviso']);
  assert.strictEqual(it[0].texto, 'Hoy 11:40');
  assert.strictEqual(it[2].junta, true);
  assert.strictEqual(it[3].resumen.texto, '1 paso en 2 s');
  assert.strictEqual(it[6].de, 'Writer');
  assert.strictEqual(it[7].error, true);
  assert.strictEqual(it[7].codigo, 'limite');
  assert.strictEqual(it[10].texto, 'Parado.');
});
test('tarjeta de permiso por categoría', () => {
  const c = P.tarjeta({ categoria: 'comandos', motivo: 'Reinicia el servicio', directorio: '/home/u/ops',
    entrada: { command: 'sudo systemctl restart web' } });
  assert.deepStrictEqual([c.titulo, c.motivo, c.codigo, c.lugar], ['Ejecutar un comando', 'Reinicia el servicio', 'sudo systemctl restart web', '/home/u/ops']);
  const e = P.tarjeta({ categoria: 'archivos', herramienta: 'Edit', entrada: { file_path: 'a.py', old_string: 'x', new_string: 'y' } });
  assert.strictEqual(e.titulo, 'Cambiar un archivo');
  assert.deepStrictEqual(e.diff, { antes: 'x', despues: 'y' });
  assert.strictEqual(P.tarjeta({ categoria: 'archivos', herramienta: 'Write', entrada: { file_path: 'n.md', content: 'hola' } }).diff.despues, 'hola');
  const n = P.tarjeta({ categoria: 'navegador', sitio: 'github.com', herramienta: 'navegador_click', entrada: { ref: 4 } });
  assert.deepStrictEqual([n.titulo, n.codigo, n.sitio], ['Usar el navegador en github.com', 'Clic [4]', 'github.com']);
  assert.strictEqual(P.tarjeta({ categoria: 'escritorio', titulo: 'Usó la computadora', detalle: '10, 20' }).soloTarea, true);
});
test('panel: lugar y estado', () => {
  assert.strictEqual(P.lugar({ proyecto: 'jarvis' }), 'jarvis');
  assert.strictEqual(P.lugar({ directorio: '/home/ana/Jarvis/agentes/ops' }), '~/Jarvis/agentes/ops');
  assert.deepStrictEqual(P.estadoPanel({ pendientes: 1 }), { clase: 'wait', texto: 'Te está esperando' });
  assert.strictEqual(P.estadoPanel({ estado_vivo: 'trabajando', proyecto: 'web' }).texto, 'Trabajando en web');
  assert.strictEqual(P.tinta('amarillo'), 'oscura');
  assert.strictEqual(P.tinta('violeta'), 'clara');
});
test('md: seguro (sin HTML del agente), código, negrita, links http', () => {
  const h = P.md('Hola <script>alert(1)</script> **ya** `x<y`\n\n```py\nprint("<b>")\n```\nver https://x.com/a?b=1 y javascript:alert(1)');
  assert.ok(!h.includes('<script>') && h.includes('&lt;script&gt;'));
  assert.ok(h.includes('<b>ya</b>') && h.includes('<code>x&lt;y</code>'));
  assert.ok(h.includes('<pre class="ag-pre"><code>print(&quot;&lt;b&gt;&quot;)</code></pre>'));
  assert.ok(h.includes('<a href="https://x.com/a?b=1" target="_blank" rel="noopener noreferrer">'));
  assert.ok(!h.includes('href="javascript'));
  assert.strictEqual(P.md(''), '');
  assert.ok(P.md('apreté *Saludar*; listo').includes('<i>Saludar</i>'));
  assert.ok(!P.md('2*3*4').includes('<i>'), 'un producto no es cursiva');
});

test('motores y modelos: gratis, etiquetas, filtro', () => {
  assert.ok(P.esGratis('opencode/deepseek-v4.1-flash-free') && P.esGratis('openrouter/x:free'));
  assert.ok(!P.esGratis('opencode/freestyle') && !P.esGratis('sonnet'));
  assert.strictEqual(P.etiquetaModelo('claude', 'opus'), 'Opus');
  assert.strictEqual(P.etiquetaModelo(undefined, ''), 'Sonnet');
  assert.strictEqual(P.etiquetaModelo('opencode', ''), 'Predeterminado de OpenCode');
  assert.strictEqual(P.etiquetaModelo('opencode', 'opencode/deepseek-v4.1-flash-free'), 'deepseek-v4.1-flash-free');
  assert.strictEqual(P.etiquetaModelo('opencode', 'openrouter/qwen/qwen3:free'), 'qwen/qwen3:free');
  const lista = [{ id: 'anthropic/claude', gratis: false }, { id: 'opencode/deepseek-flash-free', gratis: true }, { id: 'google/gemini-flash', gratis: false }];
  assert.deepStrictEqual(P.filtrarModelos(lista).map((m) => m.id)[0], 'opencode/deepseek-flash-free');
  assert.deepStrictEqual(P.filtrarModelos(lista, 'FLASH').map((m) => m.id), ['opencode/deepseek-flash-free', 'google/gemini-flash']);
  const grupos = [
    { id: 'claude', nombre: 'Claude', via: 'suscripcion', cli: 'claude', modelos: [{ id: 'opus', nombre: 'Opus' }, { id: 'sonnet', nombre: 'Sonnet' }] },
    { id: 'opencode', nombre: 'OpenCode Zen', via: 'gratis', cli: 'opencode', modelos: [{ id: 'opencode/deepseek-flash-free', nombre: 'deepseek-flash-free', gratis: true }] },
    { id: 'google', nombre: 'Google', via: 'clave', cli: 'opencode', modelos: [{ id: 'google/gemini-flash', nombre: 'gemini-flash' }, { id: 'google/gemini-pro', nombre: 'gemini-pro' }] },
  ];
  assert.strictEqual(P.filtrarGrupos(grupos, '').length, 3);
  assert.deepStrictEqual(P.filtrarGrupos(grupos, 'google').map((g) => g.modelos.length), [2]);       // la compañía: todos
  assert.deepStrictEqual(P.filtrarGrupos(grupos, 'flash').map((g) => [g.id, g.modelos.map((m) => m.id)]),
    [['opencode', ['opencode/deepseek-flash-free']], ['google', ['google/gemini-flash']]]);
  assert.deepStrictEqual(P.filtrarGrupos(grupos, 'nada'), []);
  assert.strictEqual(P.grupoDe(grupos, 'claude', 'opus').id, 'claude');
  assert.strictEqual(P.grupoDe(grupos, 'opencode', 'opus'), null);
  assert.strictEqual(P.grupoDe(grupos, 'opencode', 'falso/m1'), null);
  assert.strictEqual(P.motorDeModelo('Opus'), 'claude');
  assert.strictEqual(P.motorDeModelo('openrouter/qwen/qwen3-coder:free'), 'opencode');
  assert.strictEqual(P.NOMBRE_MOTOR.opencode, 'OpenCode');
});
test('equipo: miembros en orden y jefes de un agente', () => {
  const ags = [{ id: 1, nombre: 'Jefe', equipo: [3, 2, 99] }, { id: 2, nombre: 'A', equipo: [] }, { id: 3, nombre: 'B' }, { id: 4, nombre: 'Otro', equipo: ['3'] }];
  assert.deepStrictEqual(P.equipoDe(ags, [3, 2, 99]).map((a) => a.nombre), ['B', 'A']);
  assert.deepStrictEqual(P.jefesDe(ags, 3).map((a) => a.nombre), ['Jefe', 'Otro']);
  assert.deepStrictEqual(P.jefesDe(ags, 1), []);
});

if (fails) { console.log(`\n${fails} test(s) fallaron`); process.exit(1); }
console.log('\nagentes: todo ok');
