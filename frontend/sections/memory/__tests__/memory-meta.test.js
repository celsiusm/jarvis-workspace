'use strict';
const assert = require('node:assert');
const M = require('../memory-meta.js');

const mems = [
  { slug: 'deck-viejo', titulo: 'Command Deck', resumen: 'se quitó', tags: [], estado: 'Lápida', actualizado: '2026-12-20' },
  { slug: 'puertos', titulo: 'Regla de puertos', resumen: 'El 3000 es de Jarvis', tags: ['entorno'], estado: 'vigente', actualizado: '2026-12-01' },
  { slug: 'xterm-foco', titulo: 'La sesión pierde el foco', resumen: 'refit al maximizar', tags: ['xterm'], creado: '2026-12-10' },
  { slug: 'raro', titulo: 'Raro', estado: 'obsoleta' },
];
const slugs = (q) => M.lista(mems, q).map((m) => m.slug);

// ── the list: what holds first, newest first; retired ones at the end ──
assert.deepStrictEqual(slugs(''), ['xterm-foco', 'puertos', 'deck-viejo', 'raro']);
assert.deepStrictEqual(slugs('SESION foco'), ['xterm-foco'], 'every word, no accents, no case');
assert.deepStrictEqual(slugs('3000'), ['puertos'], 'searches the summary');
assert.deepStrictEqual(slugs('entorno'), ['puertos'], '…and the tags');
assert.deepStrictEqual(slugs('nada que ver'), []);
assert.deepStrictEqual(M.lista(null, ''), []);

assert.strictEqual(M.nota(mems[1]), '');
assert.strictEqual(M.nota(mems[0]), 'Se descartó: no volver a hacerlo');
assert.strictEqual(M.nota(mems[3]), 'Ya no se usa');
assert.strictEqual(M.autor({ autor: 'usuario' }), 'La escribiste vos');
assert.strictEqual(M.autor({ autor: 'scan-automatico' }), 'La escribió Jarvis');
assert.strictEqual(M.autor({ autor: 'Tests' }), 'La escribió Tests');
assert.strictEqual(M.autor({}), '');

const edges = [{ from: 'xterm-foco', to: 'puertos' }, { from: 'puertos', to: 'xterm-foco' }, { from: 'deck-viejo', to: 'puertos' }, { from: 'puertos', to: 'no-existe' }];
assert.deepStrictEqual(M.relacionadas('puertos', edges, mems), ['xterm-foco', 'deck-viejo'], 'both ways, once, only the ones that exist');
assert.deepStrictEqual(M.relacionadas('raro', edges, mems), []);

// ── the editor sees a title and a body; the rest of the frontmatter survives ──
{
  const src = '---\ntitulo: "Regla de puertos"\ntags: [entorno]\nestado: vigente\n---\n\nEl 3000 es de Jarvis.\n';
  const p = M.partir(src);
  assert.deepStrictEqual(p, { front: 'tags: [entorno]\nestado: vigente', titulo: 'Regla de puertos', cuerpo: 'El 3000 es de Jarvis.\n' });
  assert.strictEqual(M.armar(p.front, 'Puertos', 'Usá otro.'), '---\ntitulo: Puertos\ntags: [entorno]\nestado: vigente\n---\n\nUsá otro.\n');
  assert.strictEqual(M.partir(M.armar(p.front, 'a\nestado: archivo', 'x')).titulo, 'a estado: archivo', 'a title cannot inject a field');
  assert.deepStrictEqual(M.partir('sin nada'), { front: null, titulo: '', cuerpo: 'sin nada' });
  assert.strictEqual(M.armar(null, '', 'sin nada'), 'sin nada\n', 'a plain file stays plain');
}

const hoy = new Date('2026-09-28T15:00:00');
const f = (x) => M.fechaRelativa(x, hoy);
assert.deepStrictEqual(['2026-09-28', '2026-09-27', '2026-09-23', '2026-09-01', '2026-06-01', '2024-09-01', '', 'cualquiera'].map(f),
  ['hoy', 'ayer', 'hace 5 d', 'hace 4 sem', 'hace 4 mes', 'hace 2 a', '', 'cualquiera']);
assert.strictEqual(M.slugDeLink('Diseño & Craft'), 'diseno-craft');
assert.strictEqual(M.slugDeLink('flow-control'), 'flow-control');

console.log('memory-meta: ok');
