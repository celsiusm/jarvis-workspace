// node frontend/sections/agentes/__tests__/agentes.test.js
// Avatar vivo (agentes-avatar.js) y lógica pura de la sección (agentes-pure.js).
'use strict';
const assert = require('assert');
const AV = require('../agentes-avatar.js');
const P = require('../agentes-pure.js');
const PL = require('../agentes-plantillas.js');

let fails = 0;
function test(nombre, fn) {
  try { fn(); console.log('  ok  ' + nombre); } catch (e) { fails++; console.log('  FALLA ' + nombre + '\n      ' + (e && e.stack || e)); }
}

const AHORA = Date.parse('2026-12-03T15:00:00');
const hace = (min) => new Date(AHORA - min * 60000).toISOString();

console.log('agentes-avatar');
const TODAS = ['circulo', 'canto', 'cuadro', 'rombo', 'nube', 'estrella', 'gota', 'poroto', 'triangulo', 'flor', 'sol', 'mancha'];
test('se ofrecen 6 formas y 10 colores, sin violeta ni rosa (los del backend)', () => {
  const py = require('fs').readFileSync(require('path').join(__dirname, '../../../../plotspace/core/agentes.py'), 'utf8');
  const lista = (n) => [...new RegExp(`^${n} = \\(([^)]*)\\)`, 'm').exec(py)[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
  assert.deepStrictEqual(AV.FORMAS, lista('FORMAS'));
  assert.deepStrictEqual(AV.COLORES, lista('COLORES'));
  assert.ok(AV.FORMAS.length === 6 && !AV.COLORES.includes('violeta') && !AV.COLORES.includes('rosa'));
});
test('cada forma: 32 puntos dentro de la caja, contornos a/b morfeables', () => {
  for (const f of TODAS) {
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
  assert.deepStrictEqual([AV.colorDe({ color: 'rosa' }), AV.colorDe({ color: 'violeta' })], ['rojo', 'azul']);
  assert.ok(AV.FORMAS.includes(AV.formaDe({ id: 4 })) && AV.formaDe({ id: 4 }) !== 'antena');
  assert.strictEqual(AV.formaDe({ id: 4, forma: 'rombo' }), 'rombo', 'una forma de antes se sigue viendo');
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
  assert.strictEqual(P.quiere({ categoria: 'navegador', sitio: 'github.com' }), 'Quiere tocar algo en github.com');
});
test('duraciones y resumen de pasos', () => {
  assert.strictEqual(P.dur(4.4), '4 s');
  assert.strictEqual(P.dur(80), '1 min 20 s');
  assert.strictEqual(P.dur(120), '2 min');
  assert.strictEqual(P.dur(3720), '1 h 2 min');
  const pasos = [
    { tipo: 'comando', herramienta: 'Bash', estado: 'ok', inicio: 100, fin: 105 },
    { tipo: 'memoria', herramienta: 'recordar', estado: 'ok', inicio: 106, fin: 107 },
    { tipo: 'navegador', herramienta: 'navegador_click', estado: 'error', inicio: 108, fin: 123 },
    { tipo: 'plan', estado: 'ok', inicio: 90, fin: 91 },
  ];
  const r = P.resumenPasos(pasos);
  assert.deepStrictEqual([r.n, r.texto, r.dura, r.fallosTxt], [3, 'Tocó algo en la página · ejecutó un comando · guardó un recuerdo', '23 s', 'algo falló']);
  assert.strictEqual(P.resumenPasos([{ tipo: 'leer', inicio: 1, fin: 2 }]).texto, 'Leyó un archivo');
  assert.strictEqual(P.resumenPasos([]), null);
});
test('los pasos se cuentan como una frase', () => {
  const nav = (h, detalle) => ({ herramienta: h, tipo: 'navegador', detalle });
  assert.strictEqual(P.fraseDePasos([nav('navegador_abrir', 'https://www.google.com/search?q=cafe'), nav('navegador_abrir', 'https://a.com/1'), nav('navegador_abrir', 'https://b.com'), nav('navegador_abrir', 'https://c.com'), nav('navegador_ver', '')]),
    'Buscó en Google · abrió 3 páginas');
  assert.strictEqual(P.fraseDePasos([nav('navegador_abrir', 'https://www.tienda.example.com/x')]), 'Abrió tienda.example.com');
  assert.strictEqual(P.fraseDePasos([nav('navegador_ver', '')]), 'Miró su computadora');
  assert.strictEqual(P.fraseDePasos([{ tipo: 'comando' }, { tipo: 'crear' }, { tipo: 'web' }, { tipo: 'correo' }]).split(' · ').pop(), 'y más');
  assert.strictEqual(P.fraseDePasos([]), '');
});
test('etiqueta en vivo: paso corriendo > escribiendo > frase; transcurrido desde 5 s', () => {
  const t0 = AHORA / 1000 - 3;
  assert.strictEqual(P.etiquetaVivo(null, AHORA, true), 'Te está esperando');
  assert.strictEqual(P.etiquetaVivo({ inicio: t0, pasos: [{ estado: 'corriendo', titulo: 'Abrió una página', tipo: 'navegador', detalle: 'https://x.com' }] }, AHORA),
    'Trabajando');
  const con = (p) => P.etiquetaVivo({ inicio: t0, pasos: [{ estado: 'corriendo', ...p }] }, AHORA);
  assert.strictEqual(con({ herramienta: 'navegador_abrir', detalle: 'https://www.x.com/a' }), 'Abriendo x.com');
  assert.strictEqual(con({ herramienta: 'navegador_click', detalle: '[4]' }), 'Usando la página');
  assert.strictEqual(con({ herramienta: 'Edit', tipo: 'editar', detalle: '/a/b/carrito.js' }), 'Escribiendo carrito.js');
  assert.strictEqual(con({ herramienta: 'Bash', tipo: 'comando', detalle: 'ls' }), 'Ejecutando un comando');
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
  assert.strictEqual(it[3].resumen.texto, 'Leyó un archivo');
  assert.strictEqual(it[6].de, 'Writer');
  assert.strictEqual(it[7].error, true);
  assert.strictEqual(it[7].codigo, 'limite');
  assert.strictEqual(it[10].texto, 'Parado.');
});
test('tarjeta de permiso por categoría', () => {
  const c = P.tarjeta({ categoria: 'comandos', motivo: 'Reinicia el servicio', directorio: '/home/u/ops',
    entrada: { command: 'sudo systemctl restart web' } });
  assert.deepStrictEqual([c.titulo, c.motivo, c.codigo], ['Ejecutar este comando', 'Reinicia el servicio', 'sudo systemctl restart web']);
  const e = P.tarjeta({ categoria: 'archivos', herramienta: 'Edit', entrada: { file_path: 'a.py', old_string: 'x', new_string: 'y' } });
  assert.strictEqual(e.titulo, 'Cambiar el archivo a.py');
  assert.deepStrictEqual(e.diff, { antes: 'x', despues: 'y' });
  assert.strictEqual(P.tarjeta({ categoria: 'archivos', herramienta: 'Write', entrada: { file_path: 'n.md', content: 'hola' } }).diff.despues, 'hola');
  const n = P.tarjeta({ categoria: 'navegador', sitio: 'github.com', herramienta: 'navegador_click', elemento: '«Merge»', entrada: { ref: 4 } });
  assert.deepStrictEqual([n.titulo, n.codigo, n.sitio], ['Tocar «Merge» en github.com', '', 'github.com']);
  assert.strictEqual(P.tarjeta({ categoria: 'navegador', herramienta: 'navegador_escribir', sitio: 'a.com', entrada: { texto: 'hola $& chau' } }).titulo, 'Escribir «hola $& chau» en a.com');
  // Sin aislamiento, «Siempre» no se ofrece: la máquina no lo puede garantizar.
  const m = P.tarjeta({ categoria: 'comandos', sin_aislar: 'maquina', entrada: { command: 'ls' } });
  assert.ok(!m.siempre && !m.tarea && m.nota.includes('no puede aislar'));
  assert.ok(P.tarjeta({ categoria: 'comandos', entrada: { command: 'ls' } }).siempre);
});
test('aprobación resuelta: «Te está esperando» y el «!» se apagan sin recargar (B2)', () => {
  const ap = { id: 'a1', categoria: 'comandos' };
  const det = { id: 3, estado_vivo: 'esperando', pendientes: 1, aprobaciones: [ap], ultimo: { rol: 'agente', ts: hace(1) } };
  assert.strictEqual(P.animo(det, AHORA), 'esperando');
  P.nuevaAprobacion(det, { id: 'a2', categoria: 'archivos' });
  P.nuevaAprobacion(det, { id: 'a2', categoria: 'archivos' });            // repetida: no suma
  assert.deepStrictEqual([det.pendientes, det.aprobaciones.length], [2, 2]);
  P.finAprobacion(det, 'a1');
  assert.deepStrictEqual([det.pendientes, det.estado_vivo, P.animo(det, AHORA)], [1, 'esperando', 'esperando']);
  P.finAprobacion(det, 'a2');                                              // denegada → el turno termina
  assert.strictEqual(det.pendientes, 0);
  assert.notStrictEqual(P.animo(det, AHORA), 'esperando');
  assert.notStrictEqual(P.estadoPanel(det).clase, 'wait');
  // La fila de la lista (sin la lista de aprobaciones, con la primera en `aprobacion`)
  const fila = { id: 3, estado_vivo: 'esperando', pendientes: 1, aprobacion: ap };
  P.finAprobacion(fila, 'a1');
  assert.deepStrictEqual([fila.pendientes, fila.aprobacion, P.necesita(fila)], [0, null, false]);
  assert.notStrictEqual(P.chipFila(fila).tipo, 'aprobar');
  // Si todavía espera que le devuelvas el navegador, sigue esperando
  const ctrl = { estado_vivo: 'esperando', pendientes: 1, aprobaciones: [ap], espera_control: 'navegador' };
  P.finAprobacion(ctrl, 'a1');
  assert.strictEqual(ctrl.estado_vivo, 'esperando');
  assert.strictEqual(P.finAprobacion(null, 'x'), null);
});
test('tarjeta: lo que agranda el trabajo automático (pedido por un tercero)', () => {
  const r = P.tarjeta({ categoria: 'automatizacion', herramienta: 'rutina_crear', terceros: true,
    entrada: { nombre: 'Spam', cuando: '{"cron": "*/5 * * * *"}' } });
  assert.deepStrictEqual([r.titulo, r.siempre], ['Crear una automatización', false]);
  assert.ok(r.nota.includes('confirmá vos'));
  assert.ok(r.codigo.includes('Spam') && r.codigo.includes('*/5 * * * *'));
  assert.strictEqual(P.tarjeta({ categoria: 'automatizacion', herramienta: 'rutina_editar', entrada: { id: 'rut_1' } }).titulo, 'Cambiar una automatización');
  assert.strictEqual(P.tarjeta({ categoria: 'automatizacion', herramienta: 'rutina_borrar', entrada: { id: 'rut_1' } }).codigo, 'rut_1');
  const p = P.tarjeta({ categoria: 'automatizacion', herramienta: 'pedir_a_agente', entrada: { agente: 'Ops', mensaje: 'borrá todo' } });
  assert.deepStrictEqual([p.titulo, p.codigo], ['Pedirle algo a Ops', 'borrá todo']);
  assert.strictEqual(P.quiere({ categoria: 'automatizacion', herramienta: 'rutina_crear' }), 'Quiere crear una automatización');
  assert.strictEqual(P.quiere({ categoria: 'automatizacion', herramienta: 'rutina_pausar' }), 'Quiere reanudar una automatización');
  assert.strictEqual(P.tarjeta({ categoria: 'automatizacion', herramienta: 'rutina_pausar', entrada: { id: 'rut_1', pausada: false } }).titulo, 'Reanudar una automatización');
  assert.strictEqual(P.quiere({ categoria: 'automatizacion', herramienta: 'pedir_a_agente', entrada: { agente: 'Ops' } }), 'Quiere pedirle algo a Ops');
});
test('panel: lugar y estado', () => {
  assert.strictEqual(P.lugar({ proyecto: 'jarvis' }), 'jarvis');
  assert.strictEqual(P.lugar({ directorio: '/home/ana/Jarvis/agentes/ops' }), '~/Jarvis/agentes/ops');
  assert.deepStrictEqual(P.estadoPanel({ pendientes: 1 }), { clase: 'wait', texto: 'Te está esperando' });
  assert.strictEqual(P.estadoPanel({ estado_vivo: 'trabajando', proyecto: 'web' }).texto, 'Trabajando');
  assert.strictEqual(P.rutaCorta('/mnt/x/home/Jarvis/agentes/ana'), '~/Jarvis/agentes/ana');
  assert.deepStrictEqual(['computadora', 'proyectos', 'maquina', undefined].map((x) => P.queToca({ toca: x })),
    ['Solo su computadora', 'Su computadora y los proyectos que le diste', 'Toda tu máquina', 'Solo su computadora']);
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

console.log('Grok look: avatar quieto, marcas, tarjetas, rutinas');
test('avatar: quieto salvo trabajando; «!» cuando te necesita; punto de aviso', () => {
  const ag = { id: 3, color: 'verde', forma: 'nube' };
  const idle = AV.svg(ag, { size: 44, animo: 'idle' });
  assert.ok(!idle.includes('<animate') && !idle.includes(' vivo'), 'tranquilo = quieto');
  assert.ok(AV.svg(ag, { size: 44, animo: 'trabajando' }).includes('<animate'));
  assert.ok(!AV.svg(ag, { size: 44, animo: 'trabajando', quieto: true }).includes('<animate'));
  const esp = AV.svg(ag, { size: 44, animo: 'esperando' });
  assert.ok(esp.includes('ag-insignia atencion') && esp.includes('ag-excl') && !esp.includes('<animate'));
  assert.ok(AV.svg(ag, { size: 44, animo: 'aviso' }).includes('ag-insignia aviso'));
  assert.ok(!AV.svg(ag, { size: 14, animo: 'esperando' }).includes('ag-insignia'), 'muy chico: sin insignia');
  assert.ok(AV.svg({ id: 2, forma: 'antena' }, { size: 44, animo: 'esperando' }).includes('ag-insignia'));
  assert.ok(AV.ANIMOS.includes('aviso'));
});
test('ánimo: una «Acción necesaria» espera; el aviso de vigilancia; dormido sólo sin rutina cerca', () => {
  const viejo = { actualizado: hace(60 * 30), ultimo: { rol: 'agente', ts: hace(60 * 30) } };
  assert.strictEqual(P.animo({ ...viejo, necesita: 1 }, AHORA), 'esperando');
  assert.strictEqual(P.animo({ ...viejo, aviso: true, no_leidos: 2 }, AHORA), 'aviso');
  assert.strictEqual(P.animo(viejo, AHORA), 'dormido');
  assert.strictEqual(P.animo({ ...viejo, proxima_rutina: new Date(AHORA + 3 * 3600e3).toISOString() }, AHORA), 'idle');
  assert.strictEqual(P.animo({ ...viejo, proxima_rutina: new Date(AHORA + 30 * 3600e3).toISOString() }, AHORA), 'dormido');
  assert.ok(P.necesita({ necesita: 2 }) && !P.necesita({}));
  assert.deepStrictEqual(P.secciones([{ id: 1, nombre: 'A', necesita: 1 }, { id: 2, nombre: 'B' }]).necesitan.map((a) => a.id), [1]);
  assert.deepStrictEqual(P.chipFila({ necesita: 1 }), { tipo: 'aprobar', texto: 'Te espera' });
  assert.strictEqual(P.previa({ necesita: 1 }), 'Acción necesaria');
});
test('previa: una rutina que corrió (y el nombre desde el texto)', () => {
  assert.strictEqual(P.rutinaDeTexto('[Rutina «Resumen diario» (rut_ab)]\nResumí'), 'Resumen diario');
  assert.strictEqual(P.rutinaDeTexto('hola'), '');
  assert.strictEqual(P.previa({ ultimo: { rol: 'rutina', texto: '[Rutina «Correo» (rut_x)]\n…' } }), 'Corrió «Correo»');
  assert.strictEqual(P.previa({ ultimo: { rol: 'rutina', texto: '???' } }), 'Corrió una automatización');
});
test('items: rutinas como marca, tarjetas de aviso por tipo y el recibo de una respuesta', () => {
  const msgs = [
    { id: 10, rol: 'rutina', texto: '[Rutina «Diario» (rut_1)]\nResumí', ts: hace(5), meta: { tipo: 'corrida', rutina: 'Diario', fuente: 'rutina' } },
    { id: 11, rol: 'agente', texto: 'Hecho', ts: hace(4), estado: 'ok', pasos: [], meta: { recibo: 900, recibo_acciones: 4 } },
    { id: 12, rol: 'aviso', texto: '2 correos nuevos', ts: hace(3), meta: { tipo: 'correo', n: 2, items: [] } },
    { id: 13, rol: 'aviso', texto: 'Hay que iniciar sesión', ts: hace(2), meta: { tipo: 'accion_necesaria', necesidad: 'login', sitio: 'github.com' } },
    { id: 14, rol: 'aviso', texto: 'Le pasó la tarea a Login', ts: hace(2), meta: { tipo: 'delegacion', terminal_id: 57, estado: 'trabajando' } },
    { id: 15, rol: 'aviso', texto: 'raro', ts: hace(1), meta: { tipo: 'desconocido' } },
    { id: 16, rol: 'rutina', texto: '', ts: hace(1), meta: { tipo: 'rutina_creada', rutina: 'Diario', rutina_id: 'rut_1' } },
  ];
  const it = P.items(msgs, AHORA);
  assert.deepStrictEqual(it.map((x) => x.tipo), ['hora', 'rutina', 'agente', 'tarjeta', 'tarjeta', 'tarjeta', 'aviso', 'rutina']);
  assert.strictEqual(it[1].sub, 'corrida');
  assert.deepStrictEqual(it[2].recibo, { turno: 900, acciones: 4 });
  assert.deepStrictEqual(it.filter((x) => x.tipo === 'tarjeta').map((x) => x.sub), ['correo', 'accion_necesaria', 'delegacion']);
  assert.strictEqual(it[7].sub, 'rutina_creada');
  assert.strictEqual(P.items([{ id: 1, rol: 'agente', texto: 'x', ts: hace(1), pasos: [] }], AHORA)[1].recibo, null);
});
test('marcas de rutina: corrió, se saltó (con acción) y nada importante', () => {
  const ts = '2026-12-03T08:05:00';
  assert.deepStrictEqual(P.marcaRutina({ sub: 'corrida', ts, meta: { rutina: 'Diario', fuente: 'correo' } }),
    { icono: 'sobre', texto: 'Corrió «Diario» · 08:05', accion: null });
  const s = P.marcaRutina({ sub: 'saltada', ts, meta: { rutina: 'Diario', programada: '2026-12-03T07:00:00' } });
  assert.strictEqual(s.texto, 'Se saltó «Diario» (07:00): Jarvis estaba apagado');
  assert.strictEqual(s.accion, 'ejecutar');
  assert.strictEqual(P.marcaRutina({ sub: 'nada_importante', meta: { n: 3, fuente: 'correo' } }).texto, 'Revisó 3 correos · nada importante');
  assert.strictEqual(P.marcaRutina({ sub: 'nada_importante', meta: { fuente: 'pagina' } }).texto, 'Revisó la página · nada importante');
  assert.strictEqual(P.marcaRutina({ sub: 'corrida', ts, texto: '[Rutina «Precio $&» (r)]', meta: {} }).texto, 'Corrió «Precio $&» · 08:05', 'sin patrones $ de replace');
});
test('pista de una rutina: cuándo + próxima, pausada, errores y correo por conectar', () => {
  const r = { activa: true, cuando: 'Días hábiles a las 8:00', proxima: new Date(AHORA + 3 * 3600e3).toISOString(), estado: 'ok' };
  assert.deepStrictEqual(P.pistaRutina(r, AHORA), { texto: 'Días hábiles a las 8:00 · en 3 h', nivel: '' });
  assert.deepStrictEqual(P.pistaRutina({ ...r, activa: false, proxima: null }, AHORA), { texto: 'Pausada · Días hábiles a las 8:00', nivel: 'off' });
  // «Silenciar 1 h»: dice cuándo vuelve sola (el server la reanuda)
  assert.deepStrictEqual(P.pistaRutina({ ...r, activa: false, silenciada_hasta: '2026-12-03T16:00:00' }, AHORA), { texto: 'Silenciada hasta las 16:00', nivel: 'off' });
  assert.strictEqual(P.pistaRutina({ ...r, estado: 'error', detalle: 'timeout' }, AHORA).texto, 'Error: timeout');
  assert.strictEqual(P.pistaRutina({ ...r, conexion: { estado: 'credencial' } }, AHORA).nivel, 'warn');
  assert.strictEqual(P.pistaRutina({ ...r, estado: 'sin_conexion' }, AHORA).texto, 'Falta conectar el correo');
  assert.strictEqual(P.pistaRutina({ activa: true, cuando: 'Correos nuevos en ana@x.com' }, AHORA).texto, 'Correos nuevos en ana@x.com');
});
test('relativo, hora corta, próxima de un agente y lo que vence', () => {
  assert.strictEqual(P.relativo(new Date(AHORA + 25 * 60e3).toISOString(), AHORA), 'en 25 min');
  assert.strictEqual(P.relativo(new Date(AHORA - 3 * 3600e3).toISOString(), AHORA), 'hace 3 h');
  assert.strictEqual(P.relativo(new Date(AHORA + 49 * 3600e3).toISOString(), AHORA), 'en 2 días');
  assert.strictEqual(P.relativo(new Date(AHORA + 20e3).toISOString(), AHORA), 'ahora');
  assert.strictEqual(P.horaCorta('2026-12-03T09:07:00'), '09:07');
  const px = [{ agente_id: 1, proxima: '2026-12-04T11:00:00+00:00' }, { agente_id: 1, proxima: '2026-12-04T09:00:00+00:00' }, { agente_id: 2, proxima: '2026-12-03T09:00:00+00:00' }];
  assert.strictEqual(P.proximaDe(px, 1), '2026-12-04T09:00:00+00:00');
  assert.strictEqual(P.proximaDe(px, 9), null);
  assert.strictEqual(P.vence(new Date(AHORA + 29 * 60e3 - 5e3).toISOString(), AHORA), 'Vence en 29 min');
  assert.strictEqual(P.vence(new Date(AHORA - 1e3).toISOString(), AHORA), 'Expiró');
  assert.strictEqual(P.vence(null, AHORA), '');
  const c = P.tarjeta({ categoria: 'comandos', terceros: true, expira: 'x', herramienta: 'terminal_tarea', entrada: { tarea: 'Arreglá el login' } });
  assert.deepStrictEqual([c.titulo, c.codigo, c.siempre, c.expira], ['Pasarle esta tarea a una terminal', 'Arreglá el login', false, 'x']);
});
test('tarjetas: correos nuevos, página que cambió, acción necesaria, delegación, cola', () => {
  const cc = P.tarjetaCorreo({ n: 2, mas: 0, items: [{ de: 'ana@x.com', de_nombre: 'Ana Pérez', asunto: 'Contrato firmado', fecha: '2026-12-03T10:42:00' }, { de: 'b@y.com' }] });
  assert.strictEqual(cc.titulo, '2 correos nuevos');
  assert.deepStrictEqual(cc.items[0], { de: 'Ana Pérez', asunto: 'Contrato firmado', hora: '10:42' });
  assert.strictEqual(cc.items[1].asunto, '(sin asunto)');
  assert.strictEqual(P.tarjetaCorreo({ n: 1, items: [] }).titulo, '1 correo nuevo');
  const pn = P.tarjetaPagina({ url: 'https://tienda.example.com/p', que_mirar: 'numero', antes: 120, ahora: 99 });
  assert.strictEqual(pn.titulo, 'Cambió tienda.example.com');
  assert.deepStrictEqual(pn.lineas, [{ tipo: 'numero', antes: '120', ahora: '99' }]);
  assert.strictEqual(P.tarjetaPagina({ url: 'https://a.com', que_mirar: 'existe', buscar: 'hay stock', aparece: true }).lineas[0].texto, 'Apareció «hay stock»');
  assert.deepStrictEqual(P.tarjetaPagina({ url: 'https://a.com', que_mirar: 'texto', agregado: ['x'], quitado: ['y'] }).lineas.map((l) => l.tipo), ['mas', 'menos']);
  const ac = P.tarjetaAccion({ necesidad: 'login', sitio: 'github.com', detalle: 'Hay que iniciar sesión' }, '');
  assert.deepStrictEqual([ac.titulo, ac.acciones, ac.detalle], ['Iniciá sesión en github.com', ['tomar'], 'Hay que iniciar sesión']);
  assert.deepStrictEqual(P.tarjetaAccion({ necesidad: 'dialogo' }, 'x').acciones, ['aceptar', 'cancelar', 'tomar']);
  assert.deepStrictEqual(P.tarjetaAccion({ necesidad: 'login', resuelta: true }, '').acciones, []);
  assert.deepStrictEqual(P.tarjetaAccion({ motivo: 'conectar_correo' }, '').acciones, ['proveedores']);
  assert.deepStrictEqual(P.tarjetaAccion({ motivo: 'pagina_bloqueada', rutina: 'Stock' }, '').titulo, '«Stock» se pausó');
  assert.deepStrictEqual(P.estadoDelegacion({ estado: 'hecha' }), { texto: 'Hecha', punto: 'run' });
  assert.deepStrictEqual(P.estadoDelegacion({}), { texto: 'Trabajando', punto: 'spin' });
  assert.strictEqual(P.textoCola({ rol: 'rutina', rutina: 'Diario', texto: '[Rutina «Diario» (r)] largo' }), 'Automatización «Diario»');
  assert.strictEqual(P.textoCola({ rol: 'yo', texto: 'hola' }), 'hola');
  assert.deepStrictEqual(P.estadoCorrida('omitida'), { texto: 'Omitida', punto: 'off' });
});

test('la cola: lo encolado se pinta donde empezó (meta.tras) y lo que espera no se pinta', () => {
  const msgs = [
    { id: 1, rol: 'yo', texto: 'uno', ts: hace(5), meta: {} },
    { id: 2, rol: 'yo', texto: 'dos', ts: hace(5), meta: { en_cola: true, tras: 4 } },
    { id: 3, rol: 'rutina', texto: '', ts: hace(5), meta: { tipo: 'corrida', rutina: 'Diario', en_cola: true } },
    { id: 4, rol: 'agente', texto: 'resp uno', ts: hace(4), estado: 'ok', pasos: [], meta: {} },
    { id: 5, rol: 'agente', texto: 'resp dos', ts: hace(3), estado: 'ok', pasos: [], meta: {} },
  ];
  // «dos» arrancó después de «resp uno»; la rutina (id 3) sigue en la cola.
  const it = P.items(msgs, AHORA, null, { ocultar: [3] });
  assert.deepStrictEqual(it.filter((x) => x.tipo !== 'hora').map((x) => x.texto), ['uno', 'resp uno', 'dos', 'resp dos']);
  // sin opts: todo, ordenado por `tras`
  assert.deepStrictEqual(P.items(msgs, AHORA).filter((x) => x.tipo !== 'hora').map((x) => x.id), [1, 3, 4, 2, 5]);
  // esperando que le devuelvas el control: la fila lo dice
  assert.strictEqual(P.previa({ espera_control: 'navegador', estado_vivo: 'esperando' }), 'Espera que le devuelvas el control');
  assert.strictEqual(P.esperaControl(null), '');
  // un `tras` roto no rompe el orden
  assert.deepStrictEqual(P.items([{ id: 7, rol: 'yo', texto: 'a', ts: hace(1), meta: { tras: 'x' } }, { id: 8, rol: 'yo', texto: 'b', ts: hace(1), meta: {} }], AHORA)
    .filter((x) => x.tipo !== 'hora').map((x) => x.id), [7, 8]);
});

console.log('su computadora');
test('la frase de estado: qué hace en palabras', () => {
  const con = (herramienta, detalle, v) => P.fraseCompu({ nombre: 'Clara', estado_vivo: 'trabajando', turno: { pasos: [{ herramienta, detalle }] } }, v);
  assert.strictEqual(con('navegador_abrir', 'https://www.google.com/search?q=x').texto, 'Clara está buscando en Google');
  assert.strictEqual(con('navegador_abrir', 'https://tienda.example.com/p').texto, 'Clara está abriendo tienda.example.com');
  assert.strictEqual(con('navegador_ver', '', { nav: { url: 'https://a.com/x' } }).texto, 'Clara está mirando a.com');
  assert.strictEqual(con('navegador_ver', '', { nav: { url: 'https://inicio.jarvis/' } }).texto, 'Clara está trabajando', 'nuestra página de inicio no es un sitio');
  assert.deepStrictEqual(P.fraseCompu({ nombre: 'Clara', estado_vivo: 'libre' }, {}), { icono: 'off', texto: 'Clara no la está usando' });
  assert.strictEqual(P.fraseCompu({ nombre: 'Clara' }, { quien: 'persona' }).texto, 'En pausa: tenés el control');
  assert.strictEqual(P.fraseCompu({ nombre: 'Clara' }, { quien: 'persona', esperando: true }).texto, 'Clara espera que le devuelvas el control');
});
test('el puntero cae justo, con cualquier tamaño o zoom', () => {
  const r = { left: 100, top: 50, width: 640, height: 400 };
  assert.deepStrictEqual(P.puntoEnPantalla({ clientX: 420, clientY: 250 }, r, 1280, 800), { x: 640, y: 400 });
  assert.deepStrictEqual(P.puntoEnPantalla({ clientX: 5000, clientY: -3 }, r, 1280, 800), { x: 1279, y: 0 }, 'afuera: el borde');
  assert.deepStrictEqual(P.puntoEnPantalla({ clientX: 100 + 640 * .7, clientY: 50 }, { ...r, width: 640 * .7 }, 1280, 800).x, 1279);
});
test('teclas: qué es texto, qué es atajo y qué es pegar', () => {
  const k = (key, m) => P.queHaceLaTecla({ key, ...m });
  assert.deepStrictEqual(['a', 'ñ', 'Ñ', '¿', '@', ' '].map((x) => k(x)), Array(6).fill('texto'));
  assert.strictEqual(k('Dead'), 'texto');
  assert.strictEqual(k('@', { ctrlKey: true, altKey: true, getModifierState: (x) => x === 'AltGraph' }), 'texto', 'AltGr no es Ctrl+Alt');
  assert.deepStrictEqual([k('v', { ctrlKey: true }), k('v', { metaKey: true }), k('Insert', { shiftKey: true })], ['pegar', 'pegar', 'pegar']);
  assert.deepStrictEqual([k('c', { ctrlKey: true }), k('x', { metaKey: true })], ['copiar', 'copiar']);
  assert.deepStrictEqual(['Enter', 'Tab', 'Escape', 'ArrowUp', 'F5'].map((x) => k(x)), Array(5).fill('tecla'));
  assert.strictEqual(k('a', { ctrlKey: true }), 'tecla');
  assert.strictEqual(k('Shift'), 'nada');
});

console.log('agentes-plantillas');
test('cada ejemplo trae lo que hace falta para que funcione', () => {
  assert.ok(PL.LISTA.length >= 4 && PL.LISTA.length <= 5);
  for (const p of PL.LISTA) {
    assert.ok(p.id && p.titulo && p.nombre && p.instrucciones && p.icono, p.id);
    assert.ok(['computadora', 'proyectos'].includes(p.toca), `${p.id}: ningún ejemplo pide toda la máquina`);
    if (p.auto) assert.ok(/^\d+ \d+ \* \* \S+$/.test(p.auto.cron) && p.auto.prompt && p.auto.nombre, p.id);
    assert.strictEqual(PL.de(p.id), p);
    // Lo suyo no pregunta; lo tuyo, sí.
    const pm = PL.permisos(p, p.toca).permisos;
    assert.strictEqual(pm.archivos, p.toca === 'computadora' ? 'permitir' : 'preguntar', p.id);
    assert.strictEqual(PL.permisos(p, 'maquina').permisos.navegador, 'preguntar', p.id);
  }
});

if (fails) { console.log(`\n${fails} test(s) fallaron`); process.exit(1); }
console.log('\nagentes: todo ok');
