'use strict';
const assert = require('node:assert');
const P = require('../conversacion-pure.js');

const per = (id, texto = id, x = {}) => ({ id, tipo: 'persona', texto, entrega: 'enviado', ts: '2026-01-01T10:00:00Z', ...x });
const txt = (id, md, x = {}) => ({ id, tipo: 'texto', md, ...x });
const paso = (id, clase, archivo, x = {}) => ({ id, tipo: 'paso', clase, archivo, herramienta: 'T', detalle: archivo, estado: 'ok', ...x });
const K = (bs) => bs.map((b) => b.k + (b.vivo ? '*' : '')).join(' ');

// ── The model: turns, queue, rewinds, earlier pages ──
{
  const m = P.crear();
  [per('a'), txt('b', 'Voy a leer.'), paso('c', 'leer', '/p/app.js'), txt('d', 'Listo.')].forEach(m.poner);
  m.poner(per('e'));
  assert.deepStrictEqual(m.turnos.map((t) => t.items.map((x) => x.id)), [['a', 'b', 'c', 'd'], ['e']]);
  m.sucios.clear();
  m.poner(paso('c', 'leer', '/p/app.js', { estado: 'error' }));
  assert.deepStrictEqual([...m.sucios], [m.turnos[0].id], 'only its turn is painted again');
  assert.strictEqual(m.turnos[0].items[2].estado, 'error', 'replaced in its place');
  // queued: apart; read mid-turn: it becomes a turn; sent later with another id: quitar + poner
  m.poner(per('cola:1', 'y además', { entrega: 'en_cola' }));
  assert.strictEqual(m.cola.length, 1); assert.strictEqual(m.turnos.length, 2);
  m.poner(per('cola:1', 'y además'));
  assert.strictEqual(m.cola.length, 0); assert.strictEqual(m.turnos.length, 3);
  // rewind: an empty turn goes away
  m.quitar(['cola:1', 'nadie']);
  assert.strictEqual(m.turnos.length, 2);
  // earlier page, without repeating what is already here
  m.anteponer([per('z1'), txt('z2', 'x'), per('z3'), per('a')]);
  assert.deepStrictEqual(m.turnos.map((t) => t.items[0].id), ['z1', 'z3', 'a', 'e']);
  assert.deepStrictEqual(m.textos(), ['z1', 'z3', 'a', 'e']);
  // a command of yours opens a turn too: it is not part of the last answer
  const k = P.crear(); [per('a'), txt('b', 'x'), { id: 'c', tipo: 'comando', texto: '/model' }, txt('d', 'y')].forEach(k.poner);
  assert.deepStrictEqual(k.turnos.map((t) => t.items.length), [2, 2]);
  // it can start in the middle of an answer
  const n = P.crear(); n.poner(txt('q', 'hola')); assert.strictEqual(n.turnos.length, 1);
}

// ── Blocks ──
{
  const turno = { id: 't1', items: [per('a'), txt('b', 'Voy a leer.'), paso('c', 'leer', '/p/app.js'), txt('d', 'Lo cambio.'),
    paso('e', 'editar', '/p/app.js', { mas: 2, menos: 1 }), paso('f', 'editar', '/p/app.js', { mas: 3, menos: 0, ts: '2026-01-01T10:00:48Z' }), txt('g', 'Listo.')] };
  const hecho = P.bloques(turno);
  assert.strictEqual(K(hecho), 'persona trabajo texto archivos', 'a finished turn: one line of work and the answer');
  assert.deepStrictEqual(hecho[1].items.map((x) => x.id), ['b', 'c', 'd', 'e', 'f']);
  assert.strictEqual(hecho[1].ms, 48000);
  assert.deepStrictEqual(hecho[3].archivos, [{ ruta: '/p/app.js', nombre: 'app.js', mas: 5, menos: 1, nuevo: false }]);
  assert.strictEqual(K(P.bloques(turno, { activo: true })), 'persona texto trabajo texto trabajo texto trabajo*', 'while it runs, what it says stays');
  const corto = { id: 't2', items: turno.items.slice(0, 5) };
  assert.strictEqual(K(P.bloques(corto, { activo: true })), 'persona texto trabajo texto trabajo*', 'its last steps are the live line');
  // a long explanation in the middle is an answer, not a note
  const largo = { id: 't3', items: [per('a'), paso('c', 'leer', '/p/a'), txt('d', 'x'.repeat(300)), paso('e', 'comando'), txt('g', 'Listo.')] };
  assert.strictEqual(K(P.bloques(largo)), 'persona trabajo texto trabajo texto');
  // words with no steps are not work
  assert.strictEqual(K(P.bloques({ id: 't4', items: [per('a'), txt('b', 'Hola'), txt('c', 'Hola')] })), 'persona texto texto');
  // questions, plans and notices are never folded
  assert.strictEqual(K(P.bloques({ id: 't5', items: [per('a'), paso('c', 'leer', 'x'), { id: 'q', tipo: 'pregunta' }, paso('d', 'leer', 'y'), { id: 'z', tipo: 'aviso' }] })), 'persona trabajo pregunta trabajo aviso');
  // the id of a line doesn't change while steps arrive: it stays open if you opened it
  assert.strictEqual(P.bloques(corto, { activo: true })[2].id, P.bloques(turno, { activo: true })[2].id);
  assert.strictEqual(P.archivos([paso('e', 'editar', '/p/a', { estado: 'error', mas: 3 })]).length, 0, 'an edit that failed changed nothing');
}
assert.strictEqual(P.esNarracion('Voy a leer el archivo.'), true);
assert.strictEqual(P.esNarracion('Encontré esto:\n\n- uno\n- dos'), false);
assert.strictEqual(P.esNarracion('```js\nx\n```'), false);

// ── Words ──
assert.strictEqual(P.resumen([paso('1', 'leer', '/a/x.js'), paso('2', 'leer', '/a/y.js'), paso('3', 'leer', '/a/y.js'), paso('4', 'editar', '/a/x.js'), paso('5', 'comando'), paso('6', 'comando')]),
  'Leyó 2 archivos, editó x.js, corrió 2 comandos');
assert.strictEqual(P.resumen([paso('1', 'leer', 'a'), paso('2', 'leer', 'b'), paso('3', 'editar', 'a'), paso('4', 'editar', 'b')]), 'Leyó 2 archivos, editó 2');
assert.strictEqual(P.resumen([paso('1', 'leer', 'a'), paso('3', 'editar', 'a'), paso('4', 'editar', 'b')]), 'Leyó a, editó 2 archivos');
assert.strictEqual(P.resumen([{ tipo: 'pensamiento' }]), 'Pensó');
assert.strictEqual(P.resumen([paso('1', 'mcp', null, { herramienta: 'mcp__github__list_prs' })]), 'Usó github · list_prs');
assert.strictEqual(P.ahora([paso('1', 'leer', '/a/x.js'), paso('2', 'comando', null, { detalle: 'npm test', estado: 'corriendo' })]), 'Corriendo npm test');
assert.strictEqual(P.ahora([paso('1', 'leer', '/a/x.js')]), 'Pensando');
assert.strictEqual(P.resumen([paso('1', 'otro', null, { herramienta: 'Skill', detalle: 'revisar' })]), 'Usó revisar');
assert.deepStrictEqual(P.paso(paso('1', 'comando', null, { detalle: 'npm test', estado: 'error' })), { verbo: 'Corrió', que: 'npm test', fin: 'falló' });
assert.deepStrictEqual(P.paso(paso('1', 'editar', '/a/x.js', { estado: 'denegado' })), { verbo: 'Quiso editar', que: 'x.js', fin: 'no lo dejaste' });
assert.strictEqual(P.resumen([paso('1', 'editar', '/a/x.js', { estado: 'error' }), paso('2', 'editar', '/a/y.js'), paso('3', 'comando', null, { estado: 'denegado' })]),
  'Editó y.js, quiso editar x.js, quiso correr un comando', 'what did not happen is not told as done');
for (const [ms, s] of [[400, ''], [null, ''], [48000, '48 s'], [60000, '1 min'], [125000, '2 min 5 s'], [3600000, '1 h'], [4320000, '1 h 12 min']]) assert.strictEqual(P.tiempo(ms), s);

// ── Model, mode, commands ──
for (const [id, s] of [['claude-opus-4-5-20251101', 'Opus 4.5'], ['claude-sonnet-5-6', 'Sonnet 5.6'], ['claude-3-5-haiku-20241022', 'Haiku 3.5'], ['claude-opus-4-20250514', 'Opus 4'],
  ['claude-opus-5-6[1m]', 'Opus 5.6'], ['gpt-6-sol', 'GPT-6-sol'], ['<synthetic>', ''], [null, '']]) assert.strictEqual(P.modelo(id), s, id);
const mo = (salida, texto = '/model x') => P.modeloDicho({ tipo: 'comando', texto, salida });
assert.strictEqual(mo('Set model to `Haiku 5.5` and saved as your default for new sessions'), 'Haiku 5.5');
assert.strictEqual(mo('Kept model as `Sonnet 5.6 (default)`'), 'Sonnet 5.6');
assert.strictEqual(mo('Set model to `Haiku 5.5`', '/compact'), ''); assert.strictEqual(mo('Unknown model'), '');
assert.strictEqual(P.modo('plan'), 'Solo planea'); assert.strictEqual(P.modo('otro'), '');
for (const s of ['/compact', '/model opus', '! ls', '/mi:comando x']) assert.ok(P.esComando(s), s);
for (const s of ['/home/ana/x.js mirá esto', '/ x', 'hola /compact', '!']) assert.ok(!P.esComando(s), s);

{
  const l = ['/model', '/compact', '/mi-model', '/memory'].map((nombre) => ({ nombre }));
  assert.deepStrictEqual(P.filtrarComandos(l, 'm').map((x) => x.nombre), ['/model', '/mi-model', '/memory', '/compact']);
  assert.deepStrictEqual(P.filtrarComandos(l, 'model').map((x) => x.nombre), ['/model', '/mi-model']);
  assert.strictEqual(P.filtrarComandos(null, 'x').length, 0);
}
assert.strictEqual(P.cambio({ antes: 'a', despues: 'b\nc' }), '- a\n+ b\n+ c');
assert.strictEqual(P.cambio(null), '');
assert.deepStrictEqual(P.lineasDiff([{ archivo: 'x', lineas: ['@@ -1 +1 @@', ' a', '-b', '@@ -9 +9 @@', '+c'] }]), [' a', '-b', '⋯', '+c']);

// ── A pending question → what the box asks ──
assert.deepStrictEqual(P.preguntas(null), []);
{
  const [q] = P.preguntas({ via: 'hook', clase: 'permiso', herramienta: 'Bash', detalle: 'npm test', que: 'Corre los tests', siempre: { reglas: ['Bash(npm test:*)'] } });
  assert.strictEqual(q.titulo, '¿Corre este comando?'); assert.strictEqual(q.codigo, 'npm test');
  assert.deepStrictEqual(q.opciones.map((o) => o.valor), ['permitir', 'siempre', 'negar']);
  assert.strictEqual(P.preguntas({ via: 'hook', clase: 'permiso', herramienta: 'Edit', detalle: '/p/app.js', siempre: null })[0].opciones.length, 2, 'no «always» where the CLI has none');
  assert.strictEqual(P.preguntas({ via: 'hook', clase: 'permiso', herramienta: 'Edit', detalle: '/p/app.js' })[0].titulo, '¿Edita app.js?');
  const dos = P.preguntas({ via: 'hook', clase: 'pregunta', preguntas: [{ question: '¿A?', options: [{ label: 'x', description: 'd' }] }, { question: '¿B?', multiSelect: true, options: [] }] });
  assert.deepStrictEqual(dos.map((x) => [x.clave, x.paso, x.varias]), [['¿A?', '1 de 2', false], ['¿B?', '2 de 2', true]]);
  assert.ok(dos[0].opciones[1].pideTexto, 'you can always answer something else');
  assert.deepStrictEqual(P.preguntas({ via: 'teclas', clase: 'menu', titulo: 'Switch model?', opciones: [{ tecla: '1', texto: 'Yes' }] })[0].opciones, [{ valor: '1', texto: 'Yes' }]);
  // Asked before the Chat was open, so it is read off the screen: the conversation knows what each option means.
  const item = { tipo: 'pregunta', preguntas: [{ question: '¿Dónde lo guardo?', options: [{ label: 'SQLite', description: 'Un archivo' }] }] };
  const menu = { via: 'teclas', clase: 'menu', titulo: '¿Dónde lo guardo?', detalle: 'Ask · Base', opciones: [{ tecla: '1', texto: 'SQLite' }, { tecla: '2', texto: 'Type something else' }] };
  const [m] = P.preguntas(menu, undefined, item);
  assert.deepStrictEqual([m.detalle, m.opciones.map((o) => o.detalle || '')], ['', ['Un archivo', '']]);
  assert.strictEqual(P.preguntas({ ...menu, titulo: 'Otra' }, undefined, item)[0].detalle, 'Ask · Base', 'another question: what the screen says');
}
{
  const una = P.preguntas({ via: 'teclas', clase: 'menu', titulo: '¿Qué base?', opciones: [{ tecla: '1', texto: 'SQLite' }, { tecla: '2', texto: 'Type something else' }] })[0];
  assert.ok(una.opciones[1].valor === '2' && una.opciones[1].texto === 'Otra respuesta' && una.opciones[1].pideTexto, 'its own field is ours, with its key');
  const corta = { via: 'teclas', clase: 'menu', titulo: 'Would you like to run the following command?', detalle: '$ touch', opciones: [{ tecla: '1', texto: 'Yes' }] };
  const [orden] = P.preguntas(corta, undefined, { tipo: 'paso', clase: 'comando', detalle: 'touch /un/camino/largo.txt', que: '¿Puedo?' });
  assert.deepStrictEqual([orden.codigo, orden.detalle], ['touch /un/camino/largo.txt', '¿Puedo?'], 'you say yes to the whole command');
  const varias = P.preguntas({ via: 'teclas', clase: 'menu', titulo: '¿Qué partes?', opciones: [{ tecla: '1', texto: '[ ] API' }, { tecla: '2', texto: '[✔] Web' }] })[0];
  assert.ok(!varias.opciones.length && varias.detalle, 'several at once can only be marked in the terminal');
}
assert.deepStrictEqual(P.preguntas({ id: 'pantalla', via: 'teclas', clase: 'panel', titulo: '', opciones: [] })[0].opciones.map((o) => o.valor), ['esc'], 'a screen nobody can read can at least be closed');
console.log('conversacion.test.js OK');
