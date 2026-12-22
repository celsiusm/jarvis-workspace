'use strict';
// The palette keeps its promises: text 4.5:1 and meaningful edges 3:1 on every surface
// they can sit on, in dark, light and high contrast. Values are read from tokens.css.
const assert = require('node:assert');
const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'tokens.css'), 'utf8');

function bloque(selector) {
  const i = css.indexOf(selector);
  assert.ok(i >= 0, `missing block ${selector}`);
  const cuerpo = css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i));
  return Object.fromEntries([...cuerpo.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
}
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (c) => c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const sobre = (fondo, capa, alfa) => fondo.map((v, i) => v * (1 - alfa) + capa[i] * alfa);

const oscuro = bloque(':root, .tone-dark');
const claro = bloque(':root[data-mode="light"], :root[data-mode="light"][data-terminal="clara"]');
const temas = {
  oscuro: [oscuro, [255, 255, 255], 0.1],
  claro: [claro, [11, 26, 38], 0.09],
  'oscuro, contraste alto': [{ ...oscuro, ...bloque(':root[data-contrast="high"]') }, [255, 255, 255], 0.1],
  'claro, contraste alto': [{ ...claro, ...bloque(':root[data-mode="light"][data-contrast="high"]') }, [11, 26, 38], 0.09],
};
for (const [nombre, [t, capa, alfa]] of Object.entries(temas)) {
  const c = (k) => rgb(t[k]);
  const lisas = { content: c('content'), chrome: c('chrome'), raised: c('raised'), field: c('field') };
  const todas = { ...lisas, 'raised-hover': c('raised-hover'), 'chrome selected': sobre(c('chrome'), capa, alfa) };
  const exige = (k, superficies, minimo) => {
    for (const [s, f] of Object.entries(superficies)) assert.ok(ratio(c(k), f) >= minimo, `${nombre}: --${k} on ${s} is ${ratio(c(k), f).toFixed(2)}, needs ${minimo}`);
  };
  for (const k of ['text', 'muted', 'link', 'wait', 'err', 'ok']) exige(k, todas, 4.5);
  exige('accent-line', todas, 3);
  exige('control', lisas, 3);
  for (const [a, b] of [['on-accent', 'accent'], ['on-accent', 'accent-hover'], ['on-err', 'err-solid'], ['wait', 'wait-bg'], ['err', 'err-bg'], ['ok', 'ok-bg'],
    ['text', 'wait-bg'], ['muted', 'wait-bg'], ['tip-fg', 'tip-bg'], ['tip-muted', 'tip-bg']]) exige(a, { [b]: c(b) }, 4.5);
  if (nombre.includes('alto')) { exige('muted', todas, 7); exige('control', lisas, 4.5); }
}
// The other accents, text on their fill and the focus line.
for (const [sel, base] of [[':root[data-accent="teal"]', oscuro], [':root[data-accent="ink"]', oscuro],
  [':root[data-mode="light"][data-accent="teal"]', claro], [':root[data-mode="light"][data-accent="ink"]', claro]]) {
  const t = { ...base, ...bloque(sel) };
  assert.ok(ratio(rgb(t['on-accent']), rgb(t.accent)) >= 4.5, `${sel}: text on the fill`);
  assert.ok(ratio(rgb(t['on-accent']), rgb(t['accent-hover'])) >= 4.5, `${sel}: text on the hovered fill`);
  for (const s of ['content', 'chrome', 'raised']) assert.ok(ratio(rgb(t['accent-line']), rgb(t[s])) >= 3, `${sel}: focus line on ${s}`);
}
console.log('OK tokens-contraste');
