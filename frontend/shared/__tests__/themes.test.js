'use strict';
// Appearance: Mode × Accent × Contrast. Pure logic of shared/themes.js.
const assert = require('node:assert');
const T = require('../themes.js');

// ── The three settings ──
assert.deepStrictEqual(T.MODOS, ['system', 'light', 'dark']);
assert.deepStrictEqual(T.ACENTOS, ['blue', 'teal', 'ink']);
// No violet, pink or magenta accent.
for (const a of T.ACENTOS) assert.ok(!/violet|pink|magenta|purple|rosa/.test(a), `acento prohibido: ${a}`);
const _hue = (hex) => {   // HSL hue of a #rrggbb swatch (enough to rule out 255–350°)
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d < 0.08) return null;   // neutral
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};
const _css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'tokens.css'), 'utf8');
for (const a of T.ACENTOS) {
  // every swatch and every accent fill in tokens.css (dark + light) stays out of 255–350°
  const vals = [..._css.matchAll(new RegExp(`--swatch-${a}:\\s*(#[0-9a-f]{6})`, 'gi'))].map((m) => m[1]);
  assert.strictEqual(vals.length, 2, `--swatch-${a} (oscuro + claro)`);
  for (const v of vals) {
    const h = _hue(v);
    assert.ok(h === null || h < 255 || h > 350, `muestra ${a} cae en violeta/rosa (h=${h})`);
  }
}
for (const m of _css.matchAll(/--(?:accent(?:-line|-hover)?|link):\s*(#[0-9a-f]{6})/gi)) {
  const h = _hue(m[1]);
  assert.ok(h === null || h < 255 || h > 350, `acento ${m[1]} cae en violeta/rosa (h=${h})`);
}
assert.deepStrictEqual(T.CONTRASTES, ['std', 'high']);
assert.deepStrictEqual({ ...T.DEFAULT }, { modo: 'system', acento: 'blue', contraste: 'std' });
for (const k of ['modo', 'acento', 'contraste']) {
  const lista = { modo: T.MODOS, acento: T.ACENTOS, contraste: T.CONTRASTES }[k];
  assert.deepStrictEqual(Object.keys(T.NOMBRES[k]), lista, `nombres de ${k}`);
}
assert.deepStrictEqual(T.META_COLOR, { dark: _css.match(/--chrome:\s*(#\w+)/)[1], light: [..._css.matchAll(/--chrome:\s*(#\w+)/g)][1][1] });

// ── normalizar: any input → complete and valid ──
assert.deepStrictEqual(T.normalizar(null), { modo: 'system', acento: 'blue', contraste: 'std' });
assert.deepStrictEqual(T.normalizar('dark'), { modo: 'system', acento: 'blue', contraste: 'std' });
assert.deepStrictEqual(T.normalizar({ modo: 'light' }), { modo: 'light', acento: 'blue', contraste: 'std' });
assert.deepStrictEqual(
  T.normalizar({ modo: 'dark', acento: 'teal', contraste: 'high' }),
  { modo: 'dark', acento: 'teal', contraste: 'high' },
);
assert.deepStrictEqual(
  T.normalizar({ modo: 'sepia', acento: 'violet', contraste: 'max', extra: 1 }),
  { modo: 'system', acento: 'blue', contraste: 'std' },   // junk per field → default, unknown keys dropped
);

// accents of older installs → the nearest one that exists
for (const [viejo, nuevo] of [['sky', 'blue'], ['green', 'teal'], ['orange', 'blue'], ['mono', 'ink'], ['constructor', 'blue']]) {
  assert.strictEqual(T.normalizar({ acento: viejo }).acento, nuevo, viejo);
}

// ── arrancar: what to boot with from raw localStorage ──
// fresh user: defaults, nothing to persist
assert.deepStrictEqual(T.arrancar(null, null), {
  apariencia: { modo: 'system', acento: 'blue', contraste: 'std' }, migrado: false,
});
// old theme only → migrated and must be persisted
assert.deepStrictEqual(T.arrancar(null, 'sakura'), {
  apariencia: { modo: 'dark', acento: 'blue', contraste: 'std' }, migrado: true,
});
// an appearance saved with a retired accent falls back to Blue
assert.deepStrictEqual(T.arrancar('{"modo":"dark","acento":"pink"}', null).apariencia,
  { modo: 'dark', acento: 'blue', contraste: 'std' });
assert.deepStrictEqual(T.arrancar(null, 'alba'), {
  apariencia: { modo: 'light', acento: 'blue', contraste: 'std' }, migrado: true,
});
// a saved appearance always wins over the old theme
assert.deepStrictEqual(T.arrancar('{"modo":"light","acento":"green","contraste":"high"}', 'violeta'), {
  apariencia: { modo: 'light', acento: 'teal', contraste: 'high' }, migrado: false,
});
// corrupt saved JSON → falls back to the old theme
assert.deepStrictEqual(T.arrancar('{nope', 'oro'), {
  apariencia: { modo: 'dark', acento: 'blue', contraste: 'std' }, migrado: true,
});
assert.deepStrictEqual(T.arrancar('"dark"', null).apariencia, { modo: 'system', acento: 'blue', contraste: 'std' });

// ── resolverModo: System follows the OS ──
assert.strictEqual(T.resolverModo('dark', false), 'dark');
assert.strictEqual(T.resolverModo('light', true), 'light');
assert.strictEqual(T.resolverModo('system', true), 'dark');
assert.strictEqual(T.resolverModo('system', false), 'light');
assert.strictEqual(T.resolverModo('system', undefined), 'dark');   // unknown preference → dark

// ── atributos: what goes on <html> ──
assert.deepStrictEqual(T.atributos(T.DEFAULT, true), {
  'data-mode': 'dark', 'data-accent': null, 'data-contrast': null,
});
assert.deepStrictEqual(T.atributos({ modo: 'system', acento: 'ink', contraste: 'high' }, false), {
  'data-mode': 'light', 'data-accent': 'ink', 'data-contrast': 'high',
});
assert.deepStrictEqual(T.atributos({ modo: 'dark', acento: 'blue' }, false), {
  'data-mode': 'dark', 'data-accent': null, 'data-contrast': null,
});

// ── Old keys cleaned on boot ──
assert.deepStrictEqual(T.CLAVES_VIEJAS, ['jarvis.theme', 'jarvis.tinte', 'jarvis.glass', 'jarvis.fondo']);

// ── tokens.css carries a block per accent × mode and the contrast blocks ──
const fs = require('node:fs');
const path = require('node:path');
const css = fs.readFileSync(path.join(__dirname, '..', 'tokens.css'), 'utf8');
for (const a of T.ACENTOS.filter((x) => x !== 'blue')) {
  assert.ok(css.includes(`:root[data-accent="${a}"]`), `falta el acento ${a} (oscuro)`);
  assert.ok(css.includes(`:root[data-mode="light"][data-accent="${a}"]`), `falta el acento ${a} (claro)`);
}
assert.ok(css.includes(':root[data-mode="light"] {'), 'falta el modo claro');
assert.ok(css.includes(':root[data-contrast="high"]'), 'falta el contraste alto');
assert.ok(!/data-theme=/.test(css), 'tokens.css no debe tener reglas de los temas viejos');
assert.ok(!/data-accent="(violet|pink)"/.test(css), 'sin acentos violeta/rosa');
assert.ok(!/fonts\.googleapis/.test(css), 'sin Google Fonts');

console.log('themes.test.js OK');
