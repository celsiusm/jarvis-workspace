'use strict';
// Settings: old deep links land somewhere sensible, and the search finds every row.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../secciones.js');
const { rankear } = require('../../../shell/paleta.js');

// ── resolver ──
assert.deepStrictEqual(S.resolver('cuentas'), { sec: 'cuentas', fila: null });
assert.deepStrictEqual(S.resolver('modelos'), { sec: 'cuentas', fila: 'Otras compañías' });
assert.strictEqual(S.resolver('computadora').sec, 'agentes');
assert.strictEqual(S.resolver('Teclado').sec, 'atajos');
assert.strictEqual(S.resolver('extensiones').sec, 'memoria');
for (const raro of [undefined, null, '', 'nada-que-ver']) assert.strictEqual(S.resolver(raro).sec, S.SECCIONES[0].id);
const ids = S.SECCIONES.map((s) => s.id);
for (const [k, [sec, fila]] of Object.entries(S.VIEJAS)) {
  assert.ok(ids.includes(sec), `«${k}» lands in a section that exists`);
  if (fila) assert.ok(S.FILAS.some(([s, f]) => s === sec && f === fila), `«${k}» points to a row that exists`);
}

// ── every row the search promises is painted with that data-key ──
const fuentes = ['settings.js', 'cuentas.js', 'modelos.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
for (const [sec, fila] of S.FILAS) {
  assert.ok(ids.includes(sec));
  if (['atajos', 'agentes', 'memoria'].includes(sec)) continue;       // whole pages, no row to jump to
  assert.ok(fuentes.includes(`'${fila}'`), `«${fila}» is a row of the page`);
}

// ── search: fuzzy, accent-insensitive, in both languages ──
const primero = (q, t) => { const r = rankear(S.buscables(t), q)[0]; return r && [r.sec, r.fila]; };
assert.deepStrictEqual(primero('tamano'), ['apariencia', 'Tamaño']);
assert.deepStrictEqual(primero('groq'), ['voz', 'Transcripción más rápida con Groq']);
assert.strictEqual(primero('ollama')[1], 'Otras compañías');
assert.deepStrictEqual(primero('atajos'), ['atajos', null]);
assert.strictEqual(primero('shortcuts')[0], 'atajos');
assert.deepStrictEqual(primero('volume', (s) => (s === 'Volumen' ? 'Volume' : s)), ['avisos', 'Volumen']);
assert.strictEqual(rankear(S.buscables(), 'zzzzqqq').length, 0);

console.log('ok  settings/secciones');
