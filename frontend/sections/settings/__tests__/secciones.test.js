'use strict';
// Ajustes: old deep links land somewhere sensible, and the search finds every row.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../secciones.js');

// ── resolver ──
assert.deepStrictEqual(S.resolver('cuentas'), { sec: 'cuentas', fila: null });
assert.deepStrictEqual(S.resolver('modelos'), { sec: 'cuentas', fila: 'Otros modelos' });
assert.deepStrictEqual(S.resolver('apariencia'), { sec: 'general', fila: 'Modo' });
assert.strictEqual(S.resolver('Teclado').sec, 'atajos');
for (const raro of [undefined, null, '', 'nada-que-ver']) assert.strictEqual(S.resolver(raro).sec, S.SECCIONES[0].id);
const ids = S.SECCIONES.map((s) => s.id);
for (const [k, [sec, fila]] of Object.entries(S.VIEJAS)) {
  assert.ok(ids.includes(sec), `«${k}» lands on a page that exists`);
  if (fila) assert.ok(S.FILAS.some(([s, f]) => s === sec && f === fila), `«${k}» points to a row that exists`);
}

// ── every row the search promises is painted with that data-key ──
const fuentes = ['settings.js', 'cuentas.js', 'modelos.js', 'computadora.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
for (const [sec, fila] of S.FILAS) {
  assert.ok(ids.includes(sec));
  if (fila === S.SECCIONES.find((s) => s.id === sec).label) continue;       // the whole page
  assert.ok(fuentes.includes(`'${fila}'`), `«${fila}» is a row of the page`);
}

// ── search: accents don't matter, in both languages ──
const hits = (q, t) => S.filtrar(S.buscables(t), q).map((r) => r.fila || r.sec);
assert.strictEqual(hits('tamano')[0], 'Tamaño');
assert.strictEqual(hits('TAMAÑO')[0], 'Tamaño');
assert.strictEqual(hits('groq')[0], 'Quién transcribe');
assert.strictEqual(hits('ollama')[0], 'Otros modelos');
assert.strictEqual(hits('atajos')[0], 'atajos');
assert.strictEqual(hits('shortcuts')[0], 'atajos');
assert.strictEqual(hits('oscuro')[0], 'Modo');
assert.strictEqual(hits('cuenta limite')[0], 'Cuando una cuenta llega al límite');
assert.strictEqual(hits('size', (s) => (s === 'Tamaño' ? 'Size' : s))[0], 'Tamaño');
assert.deepStrictEqual(hits('zzzz'), []);
assert.deepStrictEqual(hits('  '), []);

console.log('ok  settings/secciones');
