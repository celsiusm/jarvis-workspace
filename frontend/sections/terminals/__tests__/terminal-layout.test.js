'use strict';
// Where each terminal goes: the pure part, and the engine against a tiny fake grid.
//   node frontend/sections/terminals/__tests__/terminal-layout.test.js
const assert = require('assert');
const L = require('../terminal-layout.js');
const solapan = (a, b, eps = 0.003) => a.x < b.x + b.w - eps && b.x < a.x + a.w - eps && a.y < b.y + b.h - eps && b.y < a.y + a.h - eps;
const filasDe = (f) => {
  const m = new Map();
  for (const r of Object.values(f)) { const k = Math.round(r.y * 1000); m.set(k, (m.get(k) || 0) + 1); }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
};

// ══ The automatic arrangement: as few rows as it takes to READ every card ═════
{
  const auto = (n, W, H) => filasDe(L.arregloAuto(Array.from({ length: n }, (_, i) => String(i + 1)), W, H, 8));
  assert.deepStrictEqual(auto(3, 1170, 840), [3], 'wide: three columns');
  assert.deepStrictEqual(auto(3, 790, 840), [2, 1], 'the dock opened: 2 + 1, not three 255 px slivers');
  assert.deepStrictEqual(auto(2, 500, 840), [1, 1], 'narrow: one over the other');
  assert.deepStrictEqual(auto(4, 468, 648), [2, 2], 'not four strips of five lines');
  assert.deepStrictEqual(auto(9, 1170, 840), [3, 3, 3]);
  assert.deepStrictEqual(auto(12, 2500, 1200), [6, 6]);
  assert.deepStrictEqual(auto(1, 300, 300), [1]);
  assert.deepStrictEqual(L.arregloAuto([], 800, 600, 8), {});
  // nothing fits: the best compromise, always a full tiling
  const t = L.arregloAuto(['a', 'b', 'c', 'd'], 300, 300, 8);
  assert.ok(Math.abs(Object.values(t).reduce((s, r) => s + r.w * r.h, 0) - 1) < 1e-6);
}

// ══ Every arrangement is a full tiling, in reading order ══════════════════════
for (let n = 1; n <= 12; n++) for (const d of [{ k: 'main' }, ...[1, 2, 3, 4, 20].flatMap((r) => [{ k: 'rows', r }, { k: 'rows', r, heavy: 'bottom' }])]) {
  const c = L.distCells(d, n), que = `${JSON.stringify(d)} × ${n}`;
  assert.strictEqual(c.length, n, que);
  assert.ok(Math.abs(c.reduce((s, r) => s + r.w * r.h, 0) - 1) < 1e-6, `${que}: covers it all`);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) assert.ok(!solapan(c[i], c[j]), `${que}: ${i} over ${j}`);
}
{
  assert.strictEqual(L.distCells(null, 5), null, 'automatic decides by size, not by family');
  assert.deepStrictEqual(filasDe(L.filas(8, 3)), [3, 3, 2]);
  assert.deepStrictEqual(filasDe(L.filas(8, 3, 'bottom')), [2, 3, 3]);
  assert.deepStrictEqual(filasDe(L.filas(3, 9)), [1, 1, 1]);
  assert.ok(L.distCells({ k: 'main' }, 5)[0].h === 1 && L.distCells({ k: 'main' }, 6)[0].h === 0.5, 'six: no giant one with slivers beside it');
}

// ══ Order ═════════════════════════════════════════════════════════════════════
{
  assert.deepStrictEqual(L.ordenDe({ c: { x: 0, y: 0.5 }, b: { x: 0.5, y: 0 }, a: { x: 0, y: 0 } }), ['a', 'b', 'c']);
  assert.strictEqual(L.vecina(['a', 'b', 'c'], 'c', 1), 'a');
  assert.strictEqual(L.vecina(['a', 'b', 'c'], 'a', -1), 'c');
  assert.strictEqual(L.vecina(['a', 'b'], 'zz', 1), 'a');
  assert.strictEqual(L.vecina([], 'a', 1), null);
  assert.deepStrictEqual(L.mover(['a', 'b', 'c'], 'a', 2), ['b', 'c', 'a']);
  assert.deepStrictEqual(L.mover(['a', 'b', 'c'], 'c', 0), ['c', 'a', 'b']);
  assert.deepStrictEqual(L.mover(['a', 'b', 'c'], 'b', 99), ['a', 'c', 'b']);
}

// ══ «Acomodar…»: only what can be used, and never the same thing twice ════════
{
  const op = (n, W, H) => L.acomodos(n, W, H).map((a) => a.label);
  assert.deepStrictEqual(op(1, 1200, 800), []);
  assert.deepStrictEqual(op(2, 1200, 800), ['Automático', 'Una debajo de la otra'], 'side by side IS the automatic one');
  assert.deepStrictEqual(op(2, 500, 800), ['Automático', 'Una al lado de la otra']);
  assert.deepStrictEqual(op(4, 1190, 850), ['Automático', 'Una al lado de la otra', 'Una debajo de la otra', 'Una grande y las demás al lado']);
  assert.ok(!op(6, 1190, 850).includes('Una al lado de la otra'), 'six columns of 190 px are of no use to anybody');
  assert.ok(op(6, 1190, 850).includes('En tres filas'));
  assert.deepStrictEqual(op(3, 300, 300), ['Automático']);
}

// ══ Px: flush tiles, one line, whole device pixels at any zoom ════════════════
{
  const casos = [[1, 1], [0.8, 1], [1.25, 1], [1.1, 1], [1, 2], [0.9, 1.5]];
  for (const [zoom, dpr] of casos) for (const [W, H] of [[1192, 862], [1187, 733], [1003, 699]]) {
    const paso = 1 / (zoom * dpr), entero = (v) => Math.abs(v / paso - Math.round(v / paso)) < 1e-6;
    const r = L.rectsPx(L.cellsToFree(L.filas(7, 2), ['a', 'b', 'c', 'd', 'e', 'f', 'g']), W, H, 1, paso);
    assert.ok(r.a.x === 0 && r.a.y === 0, 'no line at the outer edge');
    assert.ok(Math.abs(r.d.x + r.d.w - W) < 1e-9 && Math.abs(r.g.y + r.g.h - H) < 1e-9);
    const linea = r.b.x - (r.a.x + r.a.w), abajo = r.e.y - (r.a.y + r.a.h);
    for (const l of [linea, abajo, r.c.x - (r.b.x + r.b.w), r.g.x - (r.f.x + r.f.w)]) {
      assert.ok(l > 0 && entero(l), `line of ${l / paso} device px at ${zoom}×${dpr}`);
      assert.ok(Math.abs(l - linea) < 1e-6, 'they are all the same');
    }
    for (const k of 'bcefg') assert.ok(entero(r[k].x) && entero(r[k].y), 'tiles start on a pixel');
  }
}

// ══ The engine: who decides the arrangement ═══════════════════════════════════
(async () => {
  const nodo = () => ({ style: {}, dataset: {}, className: '', addEventListener() {}, removeEventListener() {}, remove() {}, setPointerCapture() {},
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); },
      toggle(c, on) { if (on) this._s.add(c); else this._s.delete(c); } } });
  const cards = {};
  const grid = Object.assign(nodo(), { clientWidth: 1200, clientHeight: 840, appendChild() {} });
  globalThis.document = { createElement: nodo, body: nodo(), getElementById: (id) => cards[id] || null, removeEventListener() {} };
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 1);
  const guardado = {};
  globalThis.localStorage = { setItem: (k, v) => { guardado[k] = String(v); }, getItem: (k) => (k in guardado ? guardado[k] : null) };
  delete require.cache[require.resolve('../terminal-layout.js')];
  require('../terminal-layout.js');
  const TL = globalThis.TerminalLayout;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pone = (id) => { cards[`terminal-card-${id}`] = nodo(); TL.add(id); };
  const ancho = (id) => parseInt(cards[`terminal-card-${id}`].style.width, 10);
  const visible = (id) => cards[`terminal-card-${id}`].style.display !== 'none';
  const leer = (pid) => JSON.parse(guardado[`jarvis.terminals.layout.${pid}`]);
  let refits = [];
  TL.setRefitCallback((id) => refits.push(id));

  // automatic: reacts to the size of the grid, both ways, and keeps the order
  TL.init(1, grid);
  ['7', '8', '9'].forEach(pone);
  assert.deepStrictEqual([ancho('7'), ancho('8'), ancho('9')], [400, 399, 399]);
  grid.clientWidth = 790; TL.render();
  assert.deepStrictEqual([ancho('7'), ancho('8'), ancho('9')], [395, 394, 790]);
  grid.clientWidth = 1200; TL.render();
  assert.strictEqual(ancho('9'), 399);
  TL.remove('8');
  assert.deepStrictEqual([ancho('7'), ancho('9')], [600, 599]);
  assert.deepStrictEqual([leer(1).dist, leer(1).propio], [null, false]);

  // a drag of the dock's splitter only paints; the refit comes once, at the end
  await sleep(300);
  refits = [];
  TL.setInteracting(true); TL.relayoutAll(); TL.relayoutAll(); await sleep(100);
  assert.deepStrictEqual(refits, []);
  TL.setInteracting(false); TL.relayoutAll(); await sleep(100);
  assert.deepStrictEqual(refits, [7, 9]);

  // «Deshacer»: a closed one comes back to its place, not to the end
  TL.add('8');
  assert.deepStrictEqual(TL.orden(), ['7', '8', '9']);
  TL.remove('7'); pone('10'); TL.add('7');
  assert.deepStrictEqual(TL.orden(), ['7', '8', '9', '10'], 'also when somebody came meanwhile');
  TL.mover('10', 1);
  assert.deepStrictEqual(TL.orden(), ['7', '10', '8', '9']);
  assert.ok(cards['terminal-card-10'].style.left === '601px' && cards['terminal-card-10'].style.top === '0px', 'the tab moved, and its tile with it');
  assert.deepStrictEqual(TL.acomodos().filter((a) => a.actual).map((a) => a.label), ['Automático']);
  TL.acomodos().find((a) => a.label === 'Una al lado de la otra').aplicar();
  assert.deepStrictEqual([leer(1).dist, ancho('9')], [{ k: 'rows', r: 1 }, 299]);
  assert.deepStrictEqual(TL.acomodos().filter((a) => a.actual).map((a) => a.label), ['Una al lado de la otra']);
  TL.acomodos()[0].aplicar();
  TL.remove('10'); TL.remove('8');
  await sleep(300);

  // «Una»: one card fills the grid, the others are hidden and nobody refits them
  refits = [];
  TL.maximize('9');
  assert.ok(visible('9') && !visible('7') && ancho('9') === 1200 && grid.classList.contains('en-una'));
  await sleep(300);
  assert.deepStrictEqual([...new Set(refits)], [9]);
  TL.maximize('7');
  assert.ok(visible('7') && !visible('9'));
  TL.restore();
  assert.ok(visible('7') && visible('9') && ancho('7') === 600 && !grid.classList.contains('en-una'));

  // the person's walls survive a small window (only a temporary arrangement shows)
  guardado['jarvis.terminals.layout.2'] = JSON.stringify({ v: 4, dist: null, propio: true,
    free: { a: { x: 0, y: 0, w: 0.75, h: 1 }, b: { x: 0.75, y: 0, w: 0.25, h: 1 } } });
  TL.init(2, grid);
  pone('b'); pone('a');                                    // they arrive in any order
  assert.deepStrictEqual(TL.orden(), ['a', 'b']);
  assert.deepStrictEqual([ancho('a'), ancho('b')], [900, 299], '75/25 as saved: 299 px is thin but it is their choice');
  grid.clientWidth = 600; TL.render();
  assert.deepStrictEqual([ancho('a'), ancho('b')], [300, 299], '149 px is unusable: temporary');
  grid.clientWidth = 1200; TL.render();
  assert.deepStrictEqual([ancho('a'), ancho('b')], [900, 299], 'and theirs is back');
  // a chosen distribution is re-applied when a terminal arrives
  guardado['jarvis.terminals.layout.3'] = JSON.stringify({ v: 4, dist: { k: 'rows', r: 2 }, propio: false, free: {} });
  TL.init(3, grid);
  ['1', '2', '3'].forEach(pone);
  assert.deepStrictEqual(filasDe(leer(3).free), [2, 1]);
  // a saved rect of a dead terminal doesn't leave a hole
  guardado['jarvis.terminals.layout.4'] = JSON.stringify({ v: 4, dist: { k: 'rows', r: 1 }, propio: false,
    free: L.cellsToFree(L.filas(3, 1), ['x', 'muerta', 'z']) });
  TL.init(4, grid);
  pone('x'); pone('z');
  await sleep(1600);
  assert.deepStrictEqual([ancho('x'), ancho('z')], [600, 599]);
  console.log('OK engine (automatic · undo · order · one · the person\'s choice)');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });


// ══ sanearFreeF: el layout persistido se VALIDA al cargar (nada crudo al DOM) ═
{
  const P = L;
  // Rects válidos pasan clampeados (idénticos si ya están en rango).
  const ok = { a: { x: 0, y: 0, w: 0.5, h: 1 }, b: { x: 0.5, y: 0, w: 0.5, h: 1 } };
  assert.deepStrictEqual(P.sanearFreeF(ok, 0.02, 0.02), ok);

  // Basura: no-objeto, campos faltantes, NaN/Infinity, w/h <= 0 → se DESCARTAN.
  const sucio = {
    a: { x: 0, y: 0, w: 0.5, h: 1 },
    b: null,
    c: 'hola',
    d: { x: 0, y: 0 },                            // sin w/h
    e: { x: NaN, y: 0, w: 0.5, h: 1 },
    f: { x: 0, y: 0, w: Infinity, h: 1 },
    g: { x: 0, y: 0, w: 0, h: 1 },                // degenerada
    h: { x: 0, y: 0, w: -0.3, h: 0.5 },           // negativa
  };
  assert.deepStrictEqual(Object.keys(P.sanearFreeF(sucio, 0.02, 0.02)), ['a']);

  // Fuera de rango: se clampa adentro del contenedor.
  const fuera = P.sanearFreeF({ a: { x: 0.9, y: -2, w: 0.5, h: 3 } }, 0.02, 0.02);
  assert.deepStrictEqual(fuera.a, { x: 0.5, y: 0, w: 0.5, h: 1 });
  assert.ok(fuera.a.x + fuera.a.w <= 1.0001 && fuera.a.y >= 0);

  // Entrada no-objeto → {} (jamás revienta).
  assert.deepStrictEqual(P.sanearFreeF(null, 0.02, 0.02), {});
  assert.deepStrictEqual(P.sanearFreeF('x', 0.02, 0.02), {});

  console.log('OK sanearFreeF (layout persistido validado)');
}

// ══ expandirF: las cards ESTIRAN hacia el espacio libre (pedido 2026-07-02:
// en modo vertical las columnas ocupan SIEMPRE toda la altura; al cerrar o
// cargar no quedan bandas muertas). Solo crece/corre hacia el hueco — jamás
// achica a nadie. ═══════════════════════════════════════════════════════════
{
  const P = L;
  const ov = solapan;
  const ap = (a, b) => Math.abs(a - b) < 1e-9;

  // Caso del usuario: 6 columnas a media altura + banda inferior muerta
  // (herencia de un layout de 2 filas) → TODAS estiran a alto completo.
  const seis = {};
  for (let i = 0; i < 6; i++) seis[String(i + 1)] = { x: i / 6, y: 0, w: 1 / 6, h: 0.5 };
  const e6 = P.expandirF(seis);
  for (const id in e6) {
    assert.ok(ap(e6[id].y, 0) && ap(e6[id].h, 1), `columna ${id} a alto completo`);
    assert.ok(ap(e6[id].x, seis[id].x) && ap(e6[id].w, seis[id].w), `columna ${id} conserva su ancho`);
  }
  assert.deepStrictEqual(seis['1'], { x: 0, y: 0, w: 1 / 6, h: 0.5 }, 'entrada sin mutar');

  // Layout que YA llena todo → idéntico (no molesta a nadie).
  const lleno = { a: { x: 0, y: 0, w: 0.5, h: 1 }, b: { x: 0.5, y: 0, w: 0.5, h: 0.5 }, c: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } };
  assert.deepStrictEqual(P.expandirF(lleno), lleno);

  // Stack con huecos arriba/entre/abajo → la columna se llena sin solapar,
  // preservando el orden vertical.
  const stack = { a: { x: 0, y: 0.1, w: 1, h: 0.2 }, b: { x: 0, y: 0.6, w: 1, h: 0.2 } };
  const es = P.expandirF(stack);
  assert.ok(ap(es.a.y, 0), 'a sube al tope');
  assert.ok(ap(es.b.y, es.a.y + es.a.h), 'b pegada debajo de a');
  assert.ok(ap(es.b.y + es.b.h, 1), 'b llega al fondo');
  assert.ok(!ov(es.a, es.b), 'sin solape');

  // Se cerró la columna izquierda (banda incompatible, absorber devolvía null):
  // las de la derecha reclaman también el ANCHO libre.
  const der = { b: { x: 0.5, y: 0, w: 0.5, h: 0.5 }, c: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } };
  const ed = P.expandirF(der);
  assert.ok(ap(ed.b.x, 0) && ap(ed.b.w, 1), 'b toma todo el ancho');
  assert.ok(ap(ed.c.x, 0) && ap(ed.c.w, 1), 'c toma todo el ancho');
  assert.ok(!ov(ed.b, ed.c), 'sin solape');

  // Hueco al MEDIO de una banda: se reparte sin solapar ni dejar espacio.
  const medio = { a: { x: 0, y: 0, w: 0.3, h: 1 }, b: { x: 0.6, y: 0, w: 0.4, h: 1 } };
  const em = P.expandirF(medio);
  assert.ok(ap(em.a.x, 0), 'a queda en el borde');
  assert.ok(ap(em.b.x, em.a.x + em.a.w), 'b pegada a a');
  assert.ok(ap(em.a.w + em.b.w, 1), 'entre las dos cubren el ancho');
  assert.ok(!ov(em.a, em.b), 'sin solape');

  // Una sola card chica → pantalla completa. Vacío → {}. Nunca revienta.
  assert.deepStrictEqual(P.expandirF({ solo: { x: 0.3, y: 0.3, w: 0.3, h: 0.3 } }), { solo: { x: 0, y: 0, w: 1, h: 1 } });
  assert.deepStrictEqual(P.expandirF({}), {});
  assert.deepStrictEqual(P.expandirF(null), {});

  console.log('OK expandirF (estirar al espacio libre)');
}

// ══ Paredes ACOPLADAS (pedido 2026-07-02): el resize libre se elimina — agrandar
// una terminal = arrastrar la PARED compartida: una crece y la vecina se achica
// exactamente lo mismo; el patrón nunca se rompe, no quedan huecos. ═════════════
{
  const P = L;
  const ap = (a, b) => Math.abs(a - b) < 1e-9;

  // 3 columnas → 2 paredes verticales de alto completo.
  const cols = { a: { x: 0, y: 0, w: 1 / 3, h: 1 }, b: { x: 1 / 3, y: 0, w: 1 / 3, h: 1 }, c: { x: 2 / 3, y: 0, w: 1 / 3, h: 1 } };
  const vs = P.deriveWallsF(cols).filter(w => w.type === 'v');
  assert.strictEqual(vs.length, 2, '3 columnas → 2 paredes');
  const w1 = vs.find(w => Math.abs(w.pos - 1 / 3) < 1e-3);
  assert.deepStrictEqual([w1.antes, w1.despues], [['a'], ['b']], 'pared a|b');
  assert.ok(ap(w1.d0, 0) && ap(w1.d1, 1), 'pared de alto completo');

  // Mover +0.1: a crece, b se corre y achica LO MISMO; c byte-idéntica.
  const m = P.moverParedF(cols, w1, 0.1, 0.05, 0.05);
  assert.ok(ap(m.a.w, 1 / 3 + 0.1), 'a creció');
  assert.ok(ap(m.b.x, 1 / 3 + 0.1) && ap(m.b.w, 1 / 3 - 0.1), 'b cedió exactamente lo mismo');
  assert.deepStrictEqual(m.c, cols.c, 'c intacta');
  assert.deepStrictEqual(cols.a, { x: 0, y: 0, w: 1 / 3, h: 1 }, 'entrada sin mutar');

  // Clamp: la vecina nunca baja del mínimo; delta 0 o imposible → mismo objeto.
  const mc = P.moverParedF(cols, w1, 0.9, 0.1, 0.1);
  assert.ok(mc.b.w >= 0.1 - 1e-9, 'b topa en el mínimo');
  assert.ok(ap(mc.a.w + mc.b.w, 2 / 3), 'la suma se conserva');
  assert.strictEqual(P.moverParedF(cols, w1, 0, 0.1, 0.1), cols, 'delta 0 → no-op');

  // 6 columnas arriba + 1 full-width abajo: UNA pared horizontal (las 6 de un
  // lado, la 7ª del otro) — moverla ajusta la banda ENTERA sin romper el patrón.
  const seis = {};
  for (let i = 0; i < 6; i++) seis[String(i + 1)] = { x: i / 6, y: 0, w: 1 / 6, h: 0.5 };
  seis['7'] = { x: 0, y: 0.5, w: 1, h: 0.5 };
  const ws = P.deriveWallsF(seis);
  const hs = ws.filter(w => w.type === 'h');
  assert.strictEqual(hs.length, 1, 'una sola pared horizontal');
  assert.strictEqual(hs[0].antes.length, 6, 'las 6 de arriba');
  assert.deepStrictEqual(hs[0].despues, ['7'], 'la 7ª abajo');
  assert.ok(ap(hs[0].d0, 0) && ap(hs[0].d1, 1), 'cruza todo el ancho');
  // las paredes verticales de arriba solo llegan hasta la banda (0.5)
  const vt = ws.filter(w => w.type === 'v');
  assert.strictEqual(vt.length, 5, '5 paredes entre las 6 columnas');
  for (const w of vt) assert.ok(w.d1 <= 0.5 + 1e-3, 'pared vertical corta en la banda');
  const mh = P.moverParedF(seis, hs[0], 0.2, 0.05, 0.05);
  assert.ok(ap(mh['3'].h, 0.7), 'las de arriba crecen');
  assert.ok(ap(mh['7'].y, 0.7) && ap(mh['7'].h, 0.3), 'la de abajo cede');

  // T-junction: A (alto completo) | B arriba + C abajo → UNA pared fusionada;
  // moverla mantiene el tiling (B y C se mueven juntas, sin solape ni hueco).
  const t = { A: { x: 0, y: 0, w: 0.5, h: 1 }, B: { x: 0.5, y: 0, w: 0.5, h: 0.5 }, C: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } };
  const wt = P.deriveWallsF(t).filter(w => w.type === 'v');
  assert.strictEqual(wt.length, 1, 'pared fusionada (no una por par)');
  assert.deepStrictEqual([wt[0].antes, wt[0].despues.slice().sort()], [['A'], ['B', 'C']]);
  const mt = P.moverParedF(t, wt[0], -0.1, 0.05, 0.05);
  assert.ok(ap(mt.A.w, 0.4), 'A cedió');
  assert.ok(ap(mt.B.x, 0.4) && ap(mt.C.x, 0.4) && ap(mt.B.w, 0.6) && ap(mt.C.w, 0.6), 'B y C juntas');
  assert.ok(!solapan(mt.A, mt.B, 0.003) && !solapan(mt.A, mt.C, 0.003), 'sin solape');

  // Paredes en la MISMA línea que solo se TOCAN en la juntura de bandas (sin
  // card compartida) NO se fusionan (pedido 2026-07-03: agrandar una terminal
  // de abajo no tiene que mover las de arriba). 6 arriba + 3 abajo: los bordes
  // de abajo (⅓, ⅔) coinciden con bordes de arriba (2/6, 4/6) → separadas.
  const bandas = {};
  for (let i = 0; i < 6; i++) bandas[String(i + 1)] = { x: i / 6, y: 0, w: 1 / 6, h: 0.5 };
  for (let i = 0; i < 3; i++) bandas['b' + i] = { x: i / 3, y: 0.5, w: 1 / 3, h: 0.5 };
  const wb = P.deriveWallsF(bandas).filter(w => w.type === 'v');
  assert.strictEqual(wb.length, 7, '5 paredes arriba + 2 abajo (nada fusionado)');
  const en13 = wb.filter(w => Math.abs(w.pos - 1 / 3) < 1e-3);
  assert.strictEqual(en13.length, 2, 'en x=1/3 hay DOS paredes (arriba y abajo)');
  const abajo13 = en13.find(w => w.d0 > 0.4);
  assert.deepStrictEqual([abajo13.antes, abajo13.despues], [['b0'], ['b1']], 'la de abajo es solo b0|b1');
  const mm = P.moverParedF(bandas, abajo13, 0.1, 0.05, 0.05);
  assert.deepStrictEqual(mm['3'], bandas['3'], 'arriba NO se toca');
  assert.ok(ap(mm.b0.w, 1 / 3 + 0.1) && ap(mm.b1.x, 1 / 3 + 0.1), 'abajo sí se acopla');

  // Vacío / una sola card → sin paredes.
  assert.deepStrictEqual(P.deriveWallsF({}), []);
  assert.deepStrictEqual(P.deriveWallsF({ solo: { x: 0, y: 0, w: 1, h: 1 } }), []);

  console.log('OK deriveWallsF/moverParedF (paredes acopladas)');
}

// ══ podarFreeF: limpiar posiciones de terminales muertas SIN tocar las que
// están esperando su add() (carga de proyecto) — el bug de "cambio de posición,
// navego a otro proyecto, vuelvo y se perdió" salía de podar de más. ═════════
{
  const P = L;
  const free = {
    viva:      { x: 0,   y: 0, w: 0.4, h: 1 },
    esperando: { x: 0.4, y: 0, w: 0.3, h: 1 },
    muerta:    { x: 0.7, y: 0, w: 0.3, h: 1 },
  };
  // vivas = en el layout; protegidas = guardadas esperando su add().
  const out = P.podarFreeF(free, ['viva'], new Set(['esperando']));
  assert.deepStrictEqual(Object.keys(out).sort(), ['esperando', 'viva'], 'muerta podada, esperando protegida');
  assert.deepStrictEqual(out.viva, free.viva);
  // Sin protegidas: poda todo lo que no esté vivo.
  assert.deepStrictEqual(Object.keys(P.podarFreeF(free, ['viva'], null)), ['viva']);
  // Ids numéricos vs string: se normaliza.
  assert.deepStrictEqual(Object.keys(P.podarFreeF({ 7: { x: 0, y: 0, w: 1, h: 1 } }, [7], null)), ['7']);
  // Entradas vacías: jamás revienta.
  assert.deepStrictEqual(P.podarFreeF(null, [], null), {});
  console.log('OK podarFreeF (poda protegida)');
}

// ═════════ ajusteEstrecho: sin lugar, las cards se reacomodan en más filas ═════════
// Con 9 terminales (6 arriba · 3 abajo) y el editor abierto, la grilla quedaba en
// ~460 px y cada card de arriba medía ~50 px: xterm de 6 columnas (tmux ignora <20)
// = basura ilegible. Mientras el lugar no alcanza, se muestra un arreglo TEMPORAL
// en más filas (mismo orden de lectura); el guardado vuelve solo al haber lugar.
{
  const P = L;
  const nueve = {};
  for (let i = 0; i < 6; i++) nueve[String(i + 1)] = { x: i / 6, y: 0, w: 1 / 6, h: 0.5 };
  for (let i = 0; i < 3; i++) nueve[String(i + 7)] = { x: i / 3, y: 0.5, w: 1 / 3, h: 0.5 };
  const filas = filasDe;
  // Con lugar (1190 px): el arreglo de la persona queda tal cual.
  assert.strictEqual(P.ajusteEstrecho(nueve, 1190, 857, 6), null, 'con lugar no se toca');
  // Sin lugar (466 px, editor abierto): menos columnas, todas >= el piso de ancho.
  const t = P.ajusteEstrecho(nueve, 466, 857, 6);
  assert.ok(t, 'sin lugar hay arreglo temporal');
  assert.deepStrictEqual(Object.keys(t).sort(), Object.keys(nueve).sort(), 'las mismas terminales');
  for (const id of Object.keys(t)) assert.ok(t[id].w * 466 - 6 >= P.ESTRECHO_W, 'card ' + id + ' angosta');
  assert.deepStrictEqual(filas(t), [2, 2, 2, 2, 1]);
  // Mismo orden de lectura: la 1 arriba a la izquierda, la 9 al final.
  assert.ok(t['1'].x === 0 && t['1'].y === 0);
  assert.ok(t['9'].y >= t['8'].y);
  // La menor cantidad de filas que entra: 1032 px (ventana de 1280) -> sigue en 2 filas.
  const t2 = P.ajusteEstrecho(nueve, 1032, 857, 6);
  assert.ok(t2, 'a 1032 px la fila de 6 no entra');
  assert.deepStrictEqual(filas(t2), [5, 4]);
  // Ni el alto alcanza: el mejor compromiso, nunca null ni NaN.
  const t3 = P.ajusteEstrecho(nueve, 200, 200, 6);
  assert.ok(t3 && Object.values(t3).every(f => Number.isFinite(f.x) && f.w > 0));
  // Una sola terminal, o sin medida: nada que reacomodar.
  assert.strictEqual(P.ajusteEstrecho({ a: { x: 0, y: 0, w: 1, h: 1 } }, 100, 100, 6), null);
  assert.strictEqual(P.ajusteEstrecho(nueve, 0, 0, 6), null);
  assert.strictEqual(P.ajusteEstrecho(null, 500, 500, 6), null);
  console.log('OK ajusteEstrecho (reacomodo temporal sin lugar)');
}
