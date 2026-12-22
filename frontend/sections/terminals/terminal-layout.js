// JARVIS — TerminalLayout: the terminal mosaic. It ALWAYS fills the grid.
//
// Every card is a rect in fractions of the grid ({id: {x, y, w, h}}, 0–1). Who
// decides the rects:
//   · automatic (default): as few rows as it takes for every card to be readable
//     (LEGIBLE_W), recomputed whenever the grid changes size — opening the dock
//     turns three thin columns into 2 + 1 and back;
//   · the person: a distribution from the picker (`_dist`, re-applied when
//     terminals come and go) or walls moved by hand (`_propio`). That choice is
//     kept; only if a card would become unusable (< ESTRECHO_W) a temporary
//     arrangement shows until there is room again, and the button says so.
// Drag a header = swap two cards (or drop it on the picker); drag a wall = one
// side grows, the other gives. Pure logic is testable in Node; the DOM engine
// only installs itself in the browser.
(function (global) {
  'use strict';

  // App scale: mouse events come in SCREEN pixels, the grid is measured in CSS ones.
  const _zoomApp = () => (global.JarvisEscala && global.JarvisEscala.zoom) ? global.JarvisEscala.zoom() : 1;

  const MIN_W = 160, MIN_H = 90;          // walls never squeeze a card below this (px)
  // Under this a card can't be read comfortably: the automatic arrangement adds a row.
  const LEGIBLE_W = 340, LEGIBLE_H = 250;
  // Under this it is unusable (xterm < 20 columns, tmux ignores those resizes; the
  // height is the header + the 5 minimum rows): even a person's choice steps aside.
  const ESTRECHO_W = 180, ESTRECHO_H = 165;
  // Gutter between cards: the --terminal-gap token (terminals.css).
  const GAP = (typeof document !== 'undefined' && typeof getComputedStyle === 'function')
    ? (parseInt(getComputedStyle(document.documentElement).getPropertyValue('--terminal-gap'), 10) || 8)
    : 8;

  // ── Pure logic ───────────────────────────────────────────────────
  function clampF(it, minW, minH) {
    const w = Math.max(minW, Math.min(1, it.w));
    const h = Math.max(minH, Math.min(1, it.h));
    return { x: Math.max(0, Math.min(1 - w, it.x)), y: Math.max(0, Math.min(1 - h, it.y)), w, h };
  }
  // Valida un `free` PERSISTIDO antes de usarlo (localStorage es input no confiable:
  // versiones viejas, escrituras a medias, otra resolución). Descarta entradas
  // no-numéricas o degeneradas y clampa el resto al contenedor. Jamás revienta.
  function sanearFreeF(free, minW, minH) {
    const out = {};
    if (!free || typeof free !== 'object') return out;
    const num = v => typeof v === 'number' && isFinite(v);
    for (const id of Object.keys(free)) {
      const f = free[id];
      if (!f || typeof f !== 'object') continue;
      if (!num(f.x) || !num(f.y) || !num(f.w) || !num(f.h)) continue;
      if (f.w <= 0 || f.h <= 0) continue;
      out[id] = clampF({ x: f.x, y: f.y, w: f.w, h: f.h }, minW, minH);
    }
    return out;
  }

  // Estira las cards hacia el ESPACIO LIBRE (pedido 2026-07-02: en modo vertical
  // las columnas ocupan SIEMPRE toda la altura; al cerrar/cargar no quedan bandas
  // muertas — p.ej. 6 columnas a media altura con la banda de abajo vacía, herencia
  // de un layout de 2 filas). Por eje: primero SNAP al borde del obstáculo previo
  // (izq/arriba, procesando en orden para que los ya corridos sean firmes), después
  // CRECER hasta el próximo obstáculo (der/abajo). Solo crece/corre hacia el hueco —
  // JAMÁS achica a nadie. Pura: no muta la entrada.
  function expandirF(free) {
    const EPS = 1e-4;
    const out = {};
    for (const id of Object.keys(free || {})) out[id] = { ...free[id] };
    const ids = Object.keys(out);
    const cruzaY = (a, b) => a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS;
    const cruzaX = (a, b) => a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS;
    const pasada = (cruza, pos, dim) => {
      ids.slice().sort((p, q) => out[p][pos] - out[q][pos]).forEach(id => {
        const f = out[id];
        let borde = 0;
        for (const o of ids) {
          if (o === id) continue;
          const g = out[o];
          if (cruza(f, g) && g[pos] + g[dim] <= f[pos] + EPS) borde = Math.max(borde, g[pos] + g[dim]);
        }
        f[pos] = borde;
      });
      for (const id of ids) {
        const f = out[id];
        let borde = 1;
        for (const o of ids) {
          if (o === id) continue;
          const g = out[o];
          if (cruza(f, g) && g[pos] >= f[pos] + f[dim] - EPS) borde = Math.min(borde, g[pos]);
        }
        f[dim] = borde - f[pos];
      }
    };
    pasada(cruzaY, 'x', 'w');   // ancho: reclama huecos horizontales (columna cerrada)
    pasada(cruzaX, 'y', 'h');   // alto: reclama bandas muertas (columnas a alto completo)
    return out;
  }


  // ── Paredes ACOPLADAS (pedido 2026-07-02) ────────────────────────
  // El resize libre por esquinas se ELIMINÓ: agrandar una terminal se hace
  // arrastrando la PARED que comparte con su vecina — una crece y la otra se
  // achica EXACTAMENTE lo mismo, el patrón nunca se rompe y no quedan huecos.
  // deriveWallsF encuentra las paredes: cada borde compartido entre dos cards
  // es un tramo; los tramos sobre la misma línea se FUSIONAN SOLO si comparten
  // una card (su borde es UNA línea: si una card abarca varias vecinas, mover
  // solo un tramo rompería el tiling). Tramos que apenas se TOCAN en la juntura
  // de dos bandas (sin card compartida) quedan SEPARADOS — pedido 2026-07-03:
  // agrandar una terminal de abajo no mueve las de arriba aunque sus bordes
  // caigan en la misma vertical. moverParedF desplaza la pared con clamp al
  // mínimo por card (una card ya bajo el mínimo no cede más, pero sí crece).
  function deriveWallsF(free) {
    const EPS = 2e-3;
    const ids = Object.keys(free || {});
    const tramos = { v: [], h: [] };
    for (const i of ids) for (const j of ids) {
      if (i === j) continue;
      const a = free[i], b = free[j];
      if (Math.abs(a.x + a.w - b.x) < EPS && a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS)
        tramos.v.push({ pos: b.x, d0: Math.max(a.y, b.y), d1: Math.min(a.y + a.h, b.y + b.h), antes: i, despues: j });
      if (Math.abs(a.y + a.h - b.y) < EPS && a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS)
        tramos.h.push({ pos: b.y, d0: Math.max(a.x, b.x), d1: Math.min(a.x + a.w, b.x + b.w), antes: i, despues: j });
    }
    const walls = [];
    for (const type of ['v', 'h']) {
      const resto = tramos[type].sort((p, q) => (p.pos - q.pos) || (p.d0 - q.d0));
      while (resto.length) {
        const t = resto.shift();
        const w = { type, pos: t.pos, d0: t.d0, d1: t.d1, antes: new Set([t.antes]), despues: new Set([t.despues]) };
        for (let creció = true; creció;) {
          creció = false;
          for (let k = 0; k < resto.length; k++) {
            const p = resto[k];
            if (Math.abs(p.pos - w.pos) < EPS && (w.antes.has(p.antes) || w.despues.has(p.despues))) {
              w.d0 = Math.min(w.d0, p.d0); w.d1 = Math.max(w.d1, p.d1);
              w.antes.add(p.antes); w.despues.add(p.despues);
              resto.splice(k--, 1); creció = true;
            }
          }
        }
        walls.push({ type, pos: w.pos, d0: w.d0, d1: w.d1, antes: [...w.antes], despues: [...w.despues] });
      }
    }
    return walls;
  }

  // Poda posiciones de terminales que YA NO existen, SIN tocar las protegidas
  // (guardadas esperando su add() durante la carga de un proyecto). El bug de
  // "cambio de posición, navego a otro proyecto, vuelvo y se perdió" salía de
  // podar el free guardado ANTES de que las terminales se re-agregaran.
  function podarFreeF(free, vivos, protegidos) {
    const viv = new Set((vivos || []).map(String));
    const out = {};
    for (const id of Object.keys(free || {}))
      if (viv.has(id) || (protegidos && protegidos.has(id))) out[id] = free[id];
    return out;
  }

  // Qué borde/esquina de qué card controla qué pared (las agarraderas viven EN
  // la terminal — pedido 2026-07-03: sin barritas en el gutter). Para cada pared,
  // las cards del lado "antes" la agarran por su borde der/aba y las del lado
  // "despues" por izq/arr. Esquinas inferiores (sw/se) donde confluyen una pared
  // v y una h en la misma card (arrastran las dos a la vez, tipo ventana).
  function bordesF(walls) {
    const bordes = [];
    (walls || []).forEach((w, i) => {
      for (const id of w.antes) bordes.push({ id: String(id), lado: w.type === 'v' ? 'der' : 'aba', wall: i });
      for (const id of w.despues) bordes.push({ id: String(id), lado: w.type === 'v' ? 'izq' : 'arr', wall: i });
    });
    const por = {};
    for (const b of bordes) (por[b.id] = por[b.id] || {})[b.lado] = b.wall;
    const esquinas = [];
    for (const id of Object.keys(por)) {
      const p = por[id];
      if (p.izq != null && p.aba != null) esquinas.push({ id, esquina: 'sw', wallV: p.izq, wallH: p.aba });
      if (p.der != null && p.aba != null) esquinas.push({ id, esquina: 'se', wallV: p.der, wallH: p.aba });
    }
    return { bordes, esquinas };
  }

  function moverParedF(free, wall, delta, minW, minH) {
    const pos = wall.type === 'v' ? 'x' : 'y';
    const dim = wall.type === 'v' ? 'w' : 'h';
    const min = wall.type === 'v' ? minW : minH;
    const margen = id => Math.max(0, free[id][dim] - Math.min(min, free[id][dim]));
    const t = Math.max(-Math.min(...wall.antes.map(margen)),
                       Math.min(Math.min(...wall.despues.map(margen)), delta));
    if (!t) return free;
    const out = {};
    for (const id of Object.keys(free)) out[id] = { ...free[id] };
    for (const id of wall.antes) out[id][dim] += t;
    for (const id of wall.despues) { out[id][pos] += t; out[id][dim] -= t; }
    return out;
  }

  // ── Arrangements: the picker's catalogue, per number of terminals ─
  function _cols(n) {                          // n columnas, alto completo
    const out = [];
    for (let i = 0; i < n; i++) out.push({ x: i / n, y: 0, w: 1 / n, h: 1 });
    return out;
  }
  function _rowsOf(counts) {                    // filas de igual alto; counts[r] columnas
    const R = counts.length, out = [];
    for (let r = 0; r < R; r++) {
      const c = counts[r];
      for (let i = 0; i < c; i++) out.push({ x: i / c, y: r / R, w: 1 / c, h: 1 / R });
    }
    return out;
  }
  function _bigLeft(n) {                        // 1 principal (mitad izq) + (n-1) apiladas a la der
    const out = [{ x: 0, y: 0, w: 0.5, h: 1 }];
    const m = n - 1;
    for (let i = 0; i < m; i++) out.push({ x: 0.5, y: i / m, w: 0.5, h: 1 / m });
    return out;
  }
  // Catálogo curado por N (1..12). Cada entrada: { key, label(ES), cells }.
  function snapPresets(n) {
    n = Math.max(1, Math.min(12, n | 0));
    const P = (key, label, cells) => ({ key, label, cells });
    switch (n) {
      case 1:  return [P('full', 'Pantalla completa', _cols(1))];
      case 2:  return [P('cols', 'Lado a lado', _cols(2)),
                       P('rows', 'Arriba y abajo', _rowsOf([1, 1]))];
      case 3:  return [P('cols', '3 columnas', _cols(3)),
                       P('main', 'Principal + 2', _bigLeft(3)),
                       P('2-1', '2 arriba · 1 abajo', _rowsOf([2, 1])),
                       P('1-2', '1 arriba · 2 abajo', _rowsOf([1, 2]))];
      case 4:  return [P('grid', 'Cuadrícula 2×2', _rowsOf([2, 2])),
                       P('cols', '4 columnas', _cols(4)),
                       P('main', 'Principal + 3', _bigLeft(4)),
                       P('3-1', '3 arriba · 1 abajo', _rowsOf([3, 1]))];
      case 5:  return [P('3-2', '3 · 2', _rowsOf([3, 2])),
                       P('2-3', '2 · 3', _rowsOf([2, 3])),
                       P('main', 'Principal + 4', _bigLeft(5)),
                       P('cols', '5 columnas', _cols(5))];
      // De N≥6 en adelante NO hay "Principal + N" (_bigLeft): la terminal grande
      // ocupa media pantalla y las 5+ restantes quedan apiladas tan finitas que "ya
      // no se ven" (pedido del usuario). El main vive solo de +2 a +4 (N=3,4,5).
      // Los conteos altos ofrecen ≥3 opciones REALMENTE distintas (espejos
      // bottom-heavy incluidos) — pedido 2026-07-08: "que haya otros, pero no tan
      // iguales al mismo" (con 2 opciones, elegida una quedaba UNA alternativa).
      case 6:  return [P('grid', 'Cuadrícula 3×2', _rowsOf([3, 3])),
                       P('4-2', '4 · 2', _rowsOf([4, 2])),
                       P('2-4', '2 · 4', _rowsOf([2, 4])),
                       P('cols', '6 columnas', _cols(6))];
      case 7:  return [P('4-3', '4 · 3', _rowsOf([4, 3])),
                       P('3-4', '3 · 4', _rowsOf([3, 4])),
                       P('5-2', '5 · 2', _rowsOf([5, 2])),
                       P('3-2-2', '3 · 2 · 2', _rowsOf([3, 2, 2]))];
      case 8:  return [P('grid', 'Cuadrícula 4×2', _rowsOf([4, 4])),
                       P('5-3', '5 · 3', _rowsOf([5, 3])),
                       P('3-3-2', '3 · 3 · 2', _rowsOf([3, 3, 2])),
                       P('2-3-3', '2 · 3 · 3', _rowsOf([2, 3, 3]))];
      case 9:  return [P('grid', 'Cuadrícula 3×3', _rowsOf([3, 3, 3])),
                       P('5-4', '5 · 4', _rowsOf([5, 4])),
                       P('4-5', '4 · 5', _rowsOf([4, 5])),
                       P('6-3', '6 · 3', _rowsOf([6, 3]))];
      case 10: return [P('grid', 'Cuadrícula 5×2', _rowsOf([5, 5])),
                       P('6-4', '6 · 4', _rowsOf([6, 4])),
                       P('4-6', '4 · 6', _rowsOf([4, 6])),
                       P('4-3-3', '4 · 3 · 3', _rowsOf([4, 3, 3]))];
      case 11: return [P('6-5', '6 · 5', _rowsOf([6, 5])),
                       P('5-6', '5 · 6', _rowsOf([5, 6])),
                       P('4-4-3', '4 · 4 · 3', _rowsOf([4, 4, 3])),
                       P('3-4-4', '3 · 4 · 4', _rowsOf([3, 4, 4]))];
      default: return [P('grid', 'Cuadrícula 6×2', _rowsOf([6, 6])),
                       P('4x3', 'Cuadrícula 4×3', _rowsOf([4, 4, 4])),
                       P('6-3-3', '6 · 3 · 3', _rowsOf([6, 3, 3]))];
    }
  }
  // Coloca la arrastrada en la zona elegida; el resto (orden actual, sin la
  // arrastrada) rellena las celdas libres en orden. Devuelve un `_free` nuevo.
  function applyPreset(cells, orderedIds, draggedId, zoneIndex) {
    const dragged = String(draggedId);
    const n = cells.length;
    let zi = zoneIndex | 0;
    if (zi < 0 || zi >= n) zi = 0;
    const rest = orderedIds.map(String).filter(id => id !== dragged);
    const free = {};
    let ri = 0;
    for (let i = 0; i < n; i++) {
      const id = (i === zi) ? dragged : rest[ri++];
      if (id == null) continue;              // menos ids que celdas: no forzar
      const c = cells[i];
      free[id] = { x: c.x, y: c.y, w: c.w, h: c.h };
    }
    return free;
  }
  // A distribution remembered as a family that works for any N: `{k:'rows', r, heavy?}`
  // (r balanced rows; heavy:'bottom' = the extra cards go to the last ones) or
  // `{k:'main'}` (one big + the rest). null = automatic.
  function balancedRowsCells(n, R, heavy) {
    n = Math.max(1, n | 0);
    R = Math.max(1, Math.min(R | 0, n));       // no más filas que terminales
    const base = Math.floor(n / R), extra = n % R;
    const counts = [];
    for (let r = 0; r < R; r++)
      counts.push(base + ((heavy === 'bottom' ? r >= R - extra : r < extra) ? 1 : 0));
    return _rowsOf(counts);
  }
  // Nº de filas distintas de un arreglo de celdas (por su `y`, redondeado — evita
  // que el error de float parta una fila en dos).
  function distinctYCount(cells) {
    const ys = new Set();
    for (const c of cells) ys.add(Math.round(c.y * 1000));
    return Math.max(1, ys.size);
  }
  // Columnas por fila de un arreglo de celdas en orden de lectura: [4,3] = 4 arriba
  // y 3 abajo. Base de la orientación (heavy) y de los tests del catálogo.
  function rowCountsOf(cells) {
    const counts = [];
    let refY = null;
    for (const c of cells || []) {
      const y = Math.round(c.y * 1000);
      if (refY === null || y !== refY) { counts.push(0); refY = y; }
      counts[counts.length - 1]++;
    }
    return counts.length ? counts : [0];
  }
  // Descriptor de familia a partir del preset elegido. Todo el catálogo mapea:
  // main → principal+resto; cols/full → 1 fila; el resto → su nº de filas + la
  // ORIENTACIÓN del peso (bottom si la última fila es más densa que la primera).
  // El top queda implícito (sin campo) para que los descriptores v4 ya persistidos
  // sigan siendo válidos e iguales.
  function distFromPreset(key, cells) {
    if (key === 'main') return { k: 'main' };
    if (key === 'cols' || key === 'full') return { k: 'rows', r: 1 };
    const counts = rowCountsOf(cells || []);
    const d = { k: 'rows', r: Math.max(1, counts.length) };
    if (counts.length > 1 && counts[0] < counts[counts.length - 1]) d.heavy = 'bottom';
    return d;
  }
  // Celdas de una distribución a un conteo N. `main` degrada a 2 filas balanceadas
  // fuera de su rango legible (2..5) — misma regla que el catálogo, que saca "main"
  // con N≥6. `null` (auto) devuelve null → el caller usa la lógica vertical.
  function distCells(dist, n) {
    n = Math.max(1, n | 0);
    if (!dist) return null;
    if (dist.k === 'main') return (n >= 2 && n <= 5) ? _bigLeft(n) : balancedRowsCells(n, 2);
    return balancedRowsCells(n, dist.r || 1, dist.heavy);
  }
  // ids (en orden de lectura) → celdas EXACTAS, una por id. Es lo que hace que
  // "lo que el tile muestra sea lo que queda": el click del panel aplica las
  // celdas del preset tal cual, sin re-balancear (fix 2026-07-08).
  function cellsToFree(cells, orderedIds) {
    const list = (orderedIds || []).map(String);
    const free = {};
    for (let i = 0; i < (cells || []).length && i < list.length; i++) {
      const c = cells[i];
      free[list[i]] = { x: c.x, y: c.y, w: c.w, h: c.h };
    }
    return free;
  }
  // ¿El layout real (`free`) ES este preset? Compara rect a rect en orden de
  // lectura con tolerancia. Para marcar `.sel` en el panel: el activo es el que
  // MATCHEA lo que se ve — nunca dos a la vez, y ninguno si el usuario movió
  // paredes a mano (layout custom: honesto).
  function presetMatchesFree(cells, free, eps) {
    eps = eps || 0.01;
    const ids = Object.keys(free || {});
    if (!cells || ids.length !== cells.length || !ids.length) return false;
    const orden = ids.sort((a, b) =>
      (Math.round(free[a].y * 1000) - Math.round(free[b].y * 1000)) || (free[a].x - free[b].x));
    for (let i = 0; i < orden.length; i++) {
      const f = free[orden[i]], c = cells[i];
      if (Math.abs(f.x - c.x) > eps || Math.abs(f.y - c.y) > eps ||
          Math.abs(f.w - c.w) > eps || Math.abs(f.h - c.h) > eps) return false;
    }
    return true;
  }
  // Filtra el preset en el que el layout YA está (pedido 2026-07-08: "que
  // detecte en qué tipo de layout estás y no salga el mismo"): ofrecer lo que
  // ya tenés es ruido — el panel muestra solo alternativas REALES. Un layout
  // custom (paredes movidas) no matchea ninguno → se ofrecen todos, incluido
  // el "limpio" del que partiste (sirve para volver a él).
  function sinPresetActual(presets, free) {
    return (presets || []).filter(p => !presetMatchesFree(p.cells, free));
  }
  // Aplica una distribución a un conjunto de ids (orden de lectura → celdas en
  // orden). `_free` nuevo, o null si dist=auto (que decida el caller).
  function applyDistribution(dist, orderedIds, n) {
    const cells = distCells(dist, n != null ? n : orderedIds.length);
    if (!cells) return null;
    return cellsToFree(cells, orderedIds);
  }

  /** How many rows let `n` cards measure at least minW × minH in a W×H grid: the
   *  FEWEST that do, or the best compromise when none does. */
  function mejorFilas(n, W, H, gap, minW, minH) {
    let mejor = -1, mejorR = 1;
    for (let R = 1; R <= n; R++) {
      const cw = W / Math.ceil(n / R) - gap, ch = H / R - gap;
      if (cw >= minW && ch >= minH) return R;
      const nota = Math.min(cw / minW, ch / minH);
      if (nota > mejor + 1e-9) { mejor = nota; mejorR = R; }
    }
    return mejorR;
  }

  /** The automatic arrangement of `ids` for a grid of W×H px. */
  function arregloAuto(ids, W, H, gap) {
    const n = (ids || []).length;
    if (!n) return {};
    return cellsToFree(balancedRowsCells(n, mejorFilas(n, W, H, gap || 0, LEGIBLE_W, LEGIBLE_H)), ids);
  }

  /** Reading order (top → bottom, left → right) of an arrangement. */
  function ordenDe(free) {
    return Object.keys(free || {}).sort((a, b) =>
      (Math.round(free[a].y * 1000) - Math.round(free[b].y * 1000)) || (free[a].x - free[b].x));
  }

  /** Is it an even grid (same height rows, same width cards in each)? Layouts saved
   *  before `propio` existed: uneven = walls somebody moved. */
  function esParejo(free) {
    const filas = new Map();
    const ids = Object.keys(free || {});
    for (const id of ids) {
      const k = Math.round(free[id].y * 1000);
      if (!filas.has(k)) filas.set(k, []);
      filas.get(k).push(free[id]);
    }
    return [...filas.values()].every((fila) => fila.every((c) =>
      Math.abs(c.w - 1 / fila.length) < 0.01 && Math.abs(c.h - 1 / filas.size) < 0.01));
  }

  /** The person's arrangement doesn't fit (some card under ESTRECHO_W px): the
   *  temporary one, same reading order. null = it fits. Never persisted. */
  function ajusteEstrecho(free, W, H, gap) {
    const ids = Object.keys(free || {});
    const g = gap || 0;
    if (ids.length < 2 || !(W > 0) || !(H > 0) || ids.every((id) => free[id].w * W - g >= ESTRECHO_W)) return null;
    return cellsToFree(balancedRowsCells(ids.length, mejorFilas(ids.length, W, H, g, ESTRECHO_W, ESTRECHO_H)), ordenDe(free));
  }

  /** Walks the reading order: the card after/before `id` (wraps). */
  function vecina(ids, id, delta) {
    const n = (ids || []).length;
    if (!n) return null;
    const i = ids.indexOf(String(id));
    return ids[i < 0 ? 0 : ((i + delta) % n + n) % n];
  }

  const pure = {
    MIN_W, MIN_H, GAP, LEGIBLE_W, ESTRECHO_W,
    sanearFreeF, expandirF, deriveWallsF, bordesF, moverParedF, podarFreeF,
    snapPresets, applyPreset, balancedRowsCells, rowCountsOf, distinctYCount, distFromPreset, distCells,
    cellsToFree, presetMatchesFree, sinPresetActual, applyDistribution,
    mejorFilas, arregloAuto, ordenDe, esParejo, ajusteEstrecho, vecina,
  };

  // ── DOM engine (browser only) ────────────────────────────────────
  if (typeof document !== 'undefined') {
    const t = (s) => (global.JarvisI18n && global.JarvisI18n.t ? global.JarvisI18n.t(s) : s);
    const _cardEl = (id) => document.getElementById(`terminal-card-${id}`);
    let _gridEl = null, _gridObs = null, _projectId = null, _refitCb = null;
    let _ids = [];                 // cards in the grid, in reading order
    let _free = {};                // their rects (fractions)
    let _dist = null;              // distribution chosen in the picker, or null
    let _propio = false;           // walls moved by hand
    let _estrecho = null;          // temporary arrangement while there is no room
    let _maxId = null;             // Foco: this card fills the grid, the rest hide
    let _interacting = false;
    let _ordenGuardado = null;     // saved reading order, while the cards of a project arrive
    let _restaurando = new Set();  // saved rects waiting for their card
    let _settleT = 0;

    const _esAuto = () => !_dist && !_propio;
    const _gridW = () => (_gridEl ? _gridEl.clientWidth : 0);
    const _gridH = () => (_gridEl ? _gridEl.clientHeight : 0);

    // ── Persistence (per project) ─
    function _persistKey() { return `jarvis.terminals.layout.${_projectId}`; }
    function _persistir() {
      try { localStorage.setItem(_persistKey(), JSON.stringify({ v: 4, dist: _dist, propio: _propio, free: _free })); } catch (_) {}
      try { global.dispatchEvent(new CustomEvent('jw-mosaico')); } catch (_) {}
    }
    // localStorage is untrusted input: validate everything.
    function _cargar() {
      let o = null;
      try { o = JSON.parse(localStorage.getItem(_persistKey()) || 'null'); } catch (_) {}
      const free = expandirF(sanearFreeF(o && o.free, 0.02, 0.02));
      const dist = (o && o.v === 4) ? _distSano(o.dist) : null;
      const propio = !dist && (o && typeof o.propio === 'boolean' ? o.propio : !esParejo(free));
      return { free, dist, propio };
    }
    function _distSano(d) {
      if (!d || typeof d !== 'object') return null;
      if (d.k === 'main') return { k: 'main' };
      const r = d.r | 0;
      if (d.k !== 'rows' || r < 1 || r > 12) return null;
      return d.heavy === 'bottom' ? { k: 'rows', r, heavy: 'bottom' } : { k: 'rows', r };
    }

    // Cards arrive one by one; 1.5 s after the last one, saved rects nobody claimed
    // belong to dead terminals.
    function _armarSettle() { clearTimeout(_settleT); _settleT = setTimeout(_asentar, 1500); }
    function _asentar() {
      if (_interacting) { _armarSettle(); return; }
      _restaurando.clear();
      _ordenGuardado = null;
      const antes = Object.keys(_free).length;
      _free = podarFreeF(_free, _ids, null);
      if (Object.keys(_free).length === antes) return;
      if (_dist) _free = applyDistribution(_dist, _ids, _ids.length) || _free;
      else if (_propio) _free = expandirF(_free);
      render(); _refit(null, true); _persistir();
    }

    // Rects for the cards there are now, according to who decides.
    function _acomodar() {
      if (_dist) _free = applyDistribution(_dist, _ids, _ids.length) || {};
      else { _propio = false; _free = arregloAuto(_ids, _gridW() || 1600, _gridH() || 900, GAP); }
    }

    // ── Painting ─
    function _observar() {
      if (_gridObs || !_gridEl || typeof ResizeObserver === 'undefined') return;
      // Always reposition when the grid changes size (window, dock, rail): render()
      // only writes left/top/width/height. The costly part — refitting xterm and
      // telling tmux — is gated on its side (isInteracting + a per-card observer).
      _gridObs = new ResizeObserver(() => render());
      _gridObs.observe(_gridEl);
    }

    function _poner(el, x, y, w, h) {
      el.style.position = 'absolute';
      el.style.left = x + 'px'; el.style.top = y + 'px';
      el.style.width = w + 'px'; el.style.height = h + 'px';
      el.classList.toggle('t-narrow', w < 300);     // terminals.css compacts the header
      el.classList.toggle('t-xnarrow', w < 190);
    }

    function _rectsPx(W, H) {
      const out = {}, g = GAP / 2, base = _estrecho || _free;
      for (const id in base) {
        const f = base[id];
        out[id] = { x: Math.round(f.x * W + g), y: Math.round(f.y * H + g),
                    w: Math.round(f.w * W - GAP), h: Math.round(f.h * H - GAP) };
      }
      return out;
    }

    function render() {
      if (!_gridEl) return;
      _observar();
      const foco = _maxId !== null && _ids.includes(_maxId);
      _gridEl.classList.toggle('en-foco', foco);   // before measuring: Foco has no outer margin
      const W = _gridW(), H = _gridH();
      if (!(W > 0 && H > 0)) return;          // hidden: the observer calls back when it shows
      if (foco) {
        _renderAsas();
        for (const id of _ids) {
          const el = _cardEl(id);
          if (!el) continue;
          // display:none, never a tiny box: a hidden xterm keeps its last good size
          el.style.display = id === _maxId ? '' : 'none';
          if (id === _maxId) _poner(el, 0, 0, W, H);
        }
        return;
      }
      if (_esAuto() && !_rz) _free = Object.assign({}, _free, arregloAuto(_ids, W, H, GAP));
      const vivas = {};
      for (const id of _ids) if (_free[id]) vivas[id] = _free[id];
      _estrecho = _esAuto() ? null : ajusteEstrecho(vivas, W, H, GAP);
      _renderAsas();
      _syncBtn();
      const rects = _rectsPx(W, H);
      for (const id of _ids) {
        const el = _cardEl(id), r = rects[id];
        if (!el) continue;
        el.style.display = '';
        if (r && !(_drag && _drag.id === id)) _poner(el, r.x, r.y, r.w, r.h);   // the dragged one moves by transform
      }
    }

    // Refit xterm. force (a discrete action: arrange, focus, drop): two passes, so the
    // FINAL size is measured even if layout settles late. Without force: one pass, and
    // none while something is being dragged (a refit per frame = a storm of resizes).
    function _refit(ids, force) {
      if (!_refitCb || (_interacting && !force)) return;
      const lista = ids || _ids.slice();
      const run = (f) => lista.forEach((id) => { try { _refitCb(Number(id), f); } catch (_) {} });
      if (!force) { setTimeout(() => run(false), 60); return; }
      requestAnimationFrame(() => run(true));
      setTimeout(() => run(true), 240);
    }

    const _cambio = (a, b) => !a || ['x', 'y', 'w', 'h'].some((k) => Math.abs(a[k] - b[k]) > 1e-6);
    function _aplicarCambio(antes, siempre) {
      render();
      const tocadas = Object.keys(_free).filter((k) => _cambio(antes[k], _free[k]));
      const lista = [...new Set([...tocadas, ...(siempre || [])])];
      if (lista.length) _refit(lista, true);      // only the cards whose rect changed
      _persistir();
    }

    // ── Walls: grabbed from the card's own edges and bottom corners ─
    // Nodes are pooled by index, not recreated: during a drag the pointer capture
    // lives in the node.
    const EDGE_PX = 8, ESQ_PX = 16, CHROME_PX = 34;
    let _asas = [], _walls = [];
    function _renderAsas() {
      const out = [];
      _walls = [];
      if (_maxId === null && !_estrecho) {       // (temporary arrangement: nothing to drag)
        _walls = deriveWallsF(podarFreeF(_free, _ids, null));
        const rects = _rectsPx(_gridW(), _gridH());
        const { bordes, esquinas } = bordesF(_walls);
        for (const b of bordes) {
          const r = rects[b.id];
          if (!r || b.lado === 'arr') continue;   // the top edge is the header
          if (b.lado === 'aba') out.push({ cls: 't-edge t-edge-h', w1: b.wall, x: r.x, y: r.y + r.h - EDGE_PX, w: r.w, h: EDGE_PX });
          else out.push({ cls: 't-edge t-edge-v', w1: b.wall, x: b.lado === 'izq' ? r.x : r.x + r.w - EDGE_PX,
            y: r.y + CHROME_PX, w: EDGE_PX, h: Math.max(0, r.h - CHROME_PX) });
        }
        for (const q of esquinas) {               // last: they win the pointer over the edges
          const r = rects[q.id];
          if (r) out.push({ cls: `t-edge ${q.esquina === 'se' ? 't-edge-nwse' : 't-edge-nesw'}`, w1: q.wallV, w2: q.wallH,
            x: q.esquina === 'sw' ? r.x : r.x + r.w - ESQ_PX, y: r.y + r.h - ESQ_PX, w: ESQ_PX, h: ESQ_PX });
        }
      }
      while (_asas.length < out.length) {
        const el = document.createElement('div');
        el.addEventListener('pointerdown', _onAsaDown);
        _gridEl.appendChild(el);
        _asas.push(el);
      }
      while (_asas.length > out.length) _asas.pop().remove();
      out.forEach((d, i) => {
        const el = _asas[i];
        el.className = d.cls;
        el._w1 = d.w1; el._w2 = d.w2;
        el.style.left = d.x + 'px'; el.style.top = d.y + 'px';
        el.style.width = d.w + 'px'; el.style.height = d.h + 'px';
      });
    }

    function _interaccion(on) {
      _interacting = on;
      document.body.classList.toggle('tl-resizing', on);
    }

    let _rz = null;
    function _onAsaDown(e) {
      if (_maxId !== null || e.button !== 0) return;
      const el = e.currentTarget;
      e.preventDefault(); e.stopPropagation();
      el.setPointerCapture?.(e.pointerId);
      const paredes = [el._w1, el._w2].filter((i) => i != null).map((i) => _walls[i]);
      _rz = { paredes, liveIds: [...new Set(paredes.flatMap((w) => [...w.antes, ...w.despues]))], liveT: 0, movio: false,
              base: { ..._free }, startX: e.clientX, startY: e.clientY, raf: 0, W: _gridW(), H: _gridH() };
      _interaccion(true);
      _gridEl.addEventListener('pointermove', _onAsaMove);
      _gridEl.addEventListener('pointerup', _onAsaUp, { once: true });
    }
    function _onAsaMove(e) {
      if (!_rz) return;
      const { W, H } = _rz, z = _zoomApp();
      const dx = (e.clientX - _rz.startX) / z, dy = (e.clientY - _rz.startY) / z;
      let f = _rz.base;
      for (const w of _rz.paredes) f = moverParedF(f, w, w.type === 'v' ? dx / W : dy / H, MIN_W / W, MIN_H / H);
      if (f !== _rz.base) { _rz.movio = true; if (!_dist) _propio = true; }     // from now on it is the person's
      _free = f;
      cancelAnimationFrame(_rz.raf);
      _rz.raf = requestAnimationFrame(() => {
        if (!_rz) return;
        render();
        // The content follows the drag: only the cards involved, at most every 180 ms
        // (refitTerminal only resizes tmux when columns/rows really change).
        const ahora = performance.now();
        if (_refitCb && ahora - _rz.liveT >= 180) {
          _rz.liveT = ahora;
          for (const id of _rz.liveIds) { try { _refitCb(Number(id), true); } catch (_) {} }
        }
      });
    }
    function _onAsaUp() {
      if (!_rz) return;
      cancelAnimationFrame(_rz.raf);
      const { liveIds, movio } = _rz;
      _gridEl.removeEventListener('pointermove', _onAsaMove);
      _rz = null;
      _interaccion(false);
      render();
      if (movio) { _refit(liveIds, true); _persistir(); }
    }

    // ── Drag a header: swap two cards, or drop it on a zone of the picker ─
    const DRAG_THRESHOLD = 5;   // px: less than this is a click, not a drag
    const SNAP_BAND = 108;      // px from the top of the grid where the picker appears
    const SNAP_HYST = 28;       // px of slack before it hides (no flicker)
    let _drag = null;
    function _onPointerDown(e) {
      if (e.button !== 0 || _maxId !== null || _estrecho || _ids.length < 2) return;
      const chrome = e.target.closest('.terminal-chrome');
      if (!chrome || e.target.closest('button, input, [contenteditable]')) return;
      const card = chrome.closest('.terminal-card');
      const id = card ? card.id.replace('terminal-card-', '') : null;
      if (!_ids.includes(id)) return;
      e.preventDefault();
      card.setPointerCapture?.(e.pointerId);
      // Nothing moves yet: the drag starts past DRAG_THRESHOLD (a shaky click must not
      // move a card). The geometry is fixed while dragging: measured once, here.
      _drag = { id, startX: e.clientX, startY: e.clientY, card, target: null, started: false,
                gridRect: _gridEl.getBoundingClientRect(), rects: _rectsPx(_gridW(), _gridH()) };
      _gridEl.addEventListener('pointermove', _onPointerMove);
      _gridEl.addEventListener('pointerup', _onPointerUp, { once: true });
    }
    function _bajoElCursor(clientX, clientY) {
      const z = _zoomApp();
      const x = (clientX - _drag.gridRect.left) / z, y = (clientY - _drag.gridRect.top) / z;
      return _ids.find((id) => {
        const r = _drag.rects[id];
        return id !== _drag.id && r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
      }) || null;
    }
    function _apuntar(id) {
      if (id === _drag.target) return;
      if (_drag.target) _cardEl(_drag.target)?.classList.remove('swap-target');
      _drag.target = id;
      if (id) _cardEl(id)?.classList.add('swap-target');
    }
    function _onPointerMove(e) {
      if (!_drag) return;
      const z = _zoomApp();
      const dx = (e.clientX - _drag.startX) / z, dy = (e.clientY - _drag.startY) / z;
      if (!_drag.started) {
        if (Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return;
        _drag.started = true;
        _interaccion(true);
        _drag.card.classList.add('dragging');
        // The picker shows when you come NEAR the top; grabbing a card that already
        // is up there arms it once you leave (it doesn't jump at you).
        _drag.snapArmed = _drag.startY > _drag.gridRect.top + SNAP_BAND * z;
      }
      _drag.card.style.transform = `translate(${dx}px, ${dy}px)`;
      _updateSnapReveal(e.clientY);
      if (_updateSnapHover(e.clientX, e.clientY)) { _apuntar(null); return; }
      _apuntar(_bajoElCursor(e.clientX, e.clientY));
    }
    function _soltarCard() {
      const c = _drag.card;
      c.style.transform = '';
      c.classList.remove('dragging');
      if (_drag.target) _cardEl(_drag.target)?.classList.remove('swap-target');
      _drag = null;
    }
    function _onPointerUp() {
      if (!_drag) return;
      _gridEl.removeEventListener('pointermove', _onPointerMove);
      if (!_drag.started) { _drag = null; return; }
      const { id, target, snap } = _drag;
      const antes = _free;
      _interaccion(false);
      _hideSnapBar();
      _soltarCard();
      if (snap) {                               // the dragged one takes that zone, the rest fill in order
        _free = applyPreset(snap.cells, _ids, id, snap.zone);
        _dist = distFromPreset(snap.key, snap.cells); _propio = false;
        _ids = ordenDe(_free);
        _stampGhost(snap.cells, snap.zone);
        _aplicarCambio(antes, [id]);
      } else if (target) {
        _free = { ..._free, [id]: _free[target], [target]: _free[id] };
        const i = _ids.indexOf(id), j = _ids.indexOf(target);
        _ids[i] = target; _ids[j] = id;
        _aplicarCambio(antes, [id, target]);
      } else render();
    }
    // A pointercancel (gesture, window switch) has no handler of its own: without this
    // the interaction flag stayed on and terminals never refitted again.
    function _backstop() {
      if (!_drag && !_rz) return;
      _hideSnapBar(true);
      _hideGhost(true);
      _gridEl.removeEventListener('pointermove', _onPointerMove);
      _gridEl.removeEventListener('pointermove', _onAsaMove);
      if (_drag) _soltarCard();
      _rz = null;
      _interaccion(false);
      render(); _refit();
    }

    // ── The picker («Disposición»): tiles that draw each arrangement ─
    // Opened by the bar's button (click a tile) or by dragging a card to the top of
    // the grid (drop it on a zone).
    let _snapBar = null, _dispPresets = null, _dispOpen = false;
    function _ensureSnapBar() {
      if (_snapBar) return _snapBar;
      const bar = document.createElement('div');
      bar.className = 'tsnap-bar';
      bar.hidden = true;
      bar.addEventListener('click', (e) => {
        const tile = _dispOpen && e.target.closest('.tsnap-tile');
        if (!tile) return;
        const p = _dispPresets[Number(tile.dataset.tile)];
        if (p) _elegirPreset(p);
        _closeDispPanel();
      });
      // Hovering a tile projects that arrangement on the real grid.
      bar.addEventListener('pointerover', (e) => {
        const tile = _dispOpen && e.target.closest('.tsnap-tile');
        const p = tile && _dispPresets[Number(tile.dataset.tile)];
        if (p) { _showGhost(p.cells, -1); _setHint(p.label); }
      });
      bar.addEventListener('pointerleave', () => { if (_dispOpen) { _hideGhost(); _setHint(bar.dataset.hintDef || ''); } });
      document.body.appendChild(bar);
      _snapBar = bar;
      return bar;
    }
    /** Applies EXACTLY what the tile draws and remembers the family. */
    function _elegirPreset(p) {
      const antes = _free;
      if (p.key === 'auto') { _dist = null; _propio = false; }
      else { _dist = distFromPreset(p.key, p.cells); _propio = false; }
      _free = cellsToFree(p.cells, _ids);
      _stampGhost(p.cells, -1);
      _aplicarCambio(antes, null);
    }

    // ── Proyección FANTASMA sobre el grid (blueprint del arreglo futuro) ────────
    // Mientras el cursor está sobre una zona del panel (o sobre un tile en modo
    // pick), el grid REAL muestra el arreglo que va a quedar: celdas en trazo
    // sutil + la zona destino encendida con el acento. Al soltar/click, el
    // blueprint hace un pulso de "sellado" y se desvanece. pointer-events:none →
    // invisible para elementFromPoint/hitTest; ≤12 nodos, solo opacity (barato).
    let _ghostEl = null, _ghostHideT = 0;
    function _ensureGhost() {
      if (_ghostEl && _ghostEl.parentNode === _gridEl) return _ghostEl;
      if (_ghostEl) _ghostEl.remove();
      const g = document.createElement('div');
      g.className = 'tsnap-ghost';
      g.hidden = true;
      g.setAttribute('aria-hidden', 'true');
      _gridEl.appendChild(g);
      _ghostEl = g;
      return g;
    }
    function _showGhost(cells, zone) {
      if (!_gridEl || !cells) return;
      const g = _ensureGhost();
      if (_ghostHideT) { clearTimeout(_ghostHideT); _ghostHideT = 0; }
      let h = '';
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        h += `<i class="${i === zone ? 'tg-dest' : ''}" style="left:${(c.x * 100).toFixed(3)}%;top:${(c.y * 100).toFixed(3)}%;width:${(c.w * 100).toFixed(3)}%;height:${(c.h * 100).toFixed(3)}%"></i>`;
      }
      g.innerHTML = h;
      g.classList.remove('tsnap-stamp');
      if (g.hidden) { g.hidden = false; void g.offsetWidth; }   // reflow → fade desde 0
      g.classList.add('tsnap-ghost-on');
    }
    function _hideGhost(immediate) {
      const g = _ghostEl;
      if (!g) return;
      g.classList.remove('tsnap-ghost-on', 'tsnap-stamp');
      if (g.hidden) return;
      if (_ghostHideT) { clearTimeout(_ghostHideT); _ghostHideT = 0; }
      const reduce = (typeof matchMedia === 'function') && matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (immediate || reduce) { g.hidden = true; return; }
      // Mismo esquema que el panel: sacar del DOM al terminar el fade (timeout, no
      // transitionend) — un fantasma a opacity:0 pero visible no molesta al hit-test
      // (pointer-events:none), pero sí ensucia el DOM del grid.
      _ghostHideT = setTimeout(() => {
        _ghostHideT = 0;
        if (!g.classList.contains('tsnap-ghost-on')) g.hidden = true;
      }, 240);
    }
    // Pulso de confirmación: el blueprint "sella" el arreglo elegido y se va.
    function _stampGhost(cells, zone) {
      if (!_gridEl || !cells) return;
      const reduce = (typeof matchMedia === 'function') && matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduce) { _hideGhost(true); return; }
      _showGhost(cells, zone);
      _ghostEl.classList.add('tsnap-stamp');
      if (_ghostHideT) clearTimeout(_ghostHideT);
      _ghostHideT = setTimeout(() => { _ghostHideT = 0; _hideGhost(); }, 430);
    }
    // Hint dinámico: en reposo el microcopy del modo; sobre una zona/tile, el
    // NOMBRE del preset (sabés qué vas a aplicar sin mirar la etiqueta chica).
    function _setHint(txt) {
      const b = _snapBar && _snapBar.querySelector('.tsnap-hint b');
      if (b && txt && b.textContent !== txt) b.textContent = txt;
    }
    // CLAVA el ancho del hint al texto MÁS LARGO que puede mostrar (default +
    // todos los labels), medido UNA vez por apertura. Sin esto, el swap del hint
    // cambiaba el ancho del bar y — centrado con translateX(-50%) — el panel se
    // RE-CENTRABA: los tiles se corrían bajo el cursor, la zona hover cambiaba,
    // el hint cambiaba de nuevo… lazo de "baila y hace múltiples selecciones"
    // (video del usuario 2026-07-08). El bar tiene que estar EN el DOM y visible
    // (hidden=false) para que offsetWidth mida de verdad.
    function _lockHintWidth(bar, presets) {
      const b = bar.querySelector('.tsnap-hint b');
      if (!b) return;
      const def = b.textContent;
      b.style.width = '';
      let w = b.offsetWidth;
      for (const p of presets) { b.textContent = p.label; w = Math.max(w, b.offsetWidth); }
      b.textContent = def;
      b.style.width = Math.ceil(w) + 'px';
    }
    function _snapZonesHTML(cells) {
      let h = '';
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        h += `<span class="tsnap-zone" data-zone="${i}" style="left:${(c.x * 100).toFixed(3)}%;top:${(c.y * 100).toFixed(3)}%;width:${(c.w * 100).toFixed(3)}%;height:${(c.h * 100).toFixed(3)}%"><i></i></span>`;
      }
      return h;
    }

    // Same markup for both modes; `tag` = button (pick) or span (drop zones).
    function _pintarBarra(presets, hint, tag) {
      const bar = _ensureSnapBar();
      clearTimeout(bar._hideT); bar._hideT = 0;
      bar.dataset.hintDef = hint;
      bar.classList.toggle('tsnap-pick', tag === 'button');
      bar.innerHTML = `<span class="tsnap-hint"><b>${hint}</b></span><span class="tsnap-rail">${presets.map((p, i) =>
        `<${tag}${tag === 'button' ? ' type="button"' : ''} class="tsnap-tile" data-tile="${i}"><span class="tsnap-frame">${_snapZonesHTML(p.cells)}</span><span class="tsnap-label">${p.label}</span></${tag}>`).join('')}</span>`;
      if (bar.hidden) { bar.hidden = false; void bar.offsetWidth; }
      _lockHintWidth(bar, presets);
      // Centered over the grid, inside the window (`left` is the bar's CENTER).
      const z = _zoomApp(), g = _gridEl.getBoundingClientRect(), mitad = bar.offsetWidth / 2;
      const max = global.innerWidth / z - mitad - 8;
      bar.style.top = Math.round(g.top / z + 12) + 'px';
      bar.style.left = Math.round(Math.max(mitad + 8, Math.min(max, (g.left + g.width / 2) / z))) + 'px';
      bar.classList.add('tsnap-open');
    }
    const _snapShown = () => !!_snapBar && !_snapBar.hidden && _snapBar.classList.contains('tsnap-open');
    function _updateSnapReveal(clientY) {
      const z = _zoomApp(), top = _drag.gridRect.top, banda = SNAP_BAND * z;
      if (clientY > top + banda + SNAP_HYST * z) {
        _drag.snapArmed = true;
        if (_snapShown()) _hideSnapBar();
      } else if (clientY <= top + banda && _drag.snapArmed && !_snapShown()) {
        _drag.presets = sinPresetActual(snapPresets(_ids.length), _free);
        if (_drag.presets.length) _pintarBarra(_drag.presets, t('Soltá en una zona'), 'span');
      }
    }
    function _clearSnapHover() {
      if (!_snapBar) return;
      _snapBar.querySelector('.tsnap-tile.hot')?.classList.remove('hot');
      _snapBar.querySelector('.tsnap-zone.on')?.classList.remove('on');
      if (_drag && _drag.snap) { _hideGhost(); _setHint(_snapBar.dataset.hintDef || ''); _drag.snap = null; }
    }
    /** true = the pointer is over the picker (no swap underneath). */
    function _updateSnapHover(clientX, clientY) {
      if (!_snapShown()) return false;
      const b = _snapBar.getBoundingClientRect();
      if (clientX < b.left || clientX > b.right || clientY < b.top || clientY > b.bottom) { _clearSnapHover(); return false; }
      const el = document.elementFromPoint(clientX, clientY);
      const zona = el?.closest?.('.tsnap-zone'), tile = el?.closest?.('.tsnap-tile');
      if (!zona || !tile || !_drag.presets) { _clearSnapHover(); return true; }
      const ti = Number(tile.dataset.tile), zi = Number(zona.dataset.zone);
      if (_drag.snap && _drag.snap.tile === ti && _drag.snap.zone === zi) return true;
      _clearSnapHover();
      const p = _drag.presets[ti];
      _drag.snap = { tile: ti, zone: zi, cells: p.cells, key: p.key };
      tile.classList.add('hot');
      zona.classList.add('on');
      _showGhost(p.cells, zi);
      _setHint(p.label);
      return true;
    }
    function _hideSnapBar(yaMismo) {
      if (!_snapBar) return;
      _clearSnapHover();
      const bar = _snapBar;
      bar.classList.remove('tsnap-open');
      if (bar.hidden) return;
      clearTimeout(bar._hideT);
      if (yaMismo) { bar.hidden = true; return; }
      bar._hideT = setTimeout(() => { if (!bar.classList.contains('tsnap-open')) bar.hidden = true; }, 200);
    }

    function _onDocDisp(e) { if (!_snapBar.contains(e.target) && !e.target.closest?.('#jw-layout-btn')) _closeDispPanel(); }
    function _onKeyDisp(e) { if (e.key === 'Escape') { e.stopPropagation(); _closeDispPanel(); } }
    function _closeDispPanel() {
      if (!_dispOpen) return;
      _dispOpen = false;
      document.removeEventListener('pointerdown', _onDocDisp, true);
      document.removeEventListener('keydown', _onKeyDisp, true);
      _hideSnapBar();
      if (!(_ghostEl && _ghostEl.classList.contains('tsnap-stamp'))) _hideGhost();   // the stamp fades by itself
      _syncBtn();
    }
    function _openDispPanel() {
      if (!_gridEl || _ids.length < 2 || _maxId !== null) return;
      // The arrangement on screen isn't offered: every tile is a real change.
      const auto = { key: 'auto', label: t('Automática'), cells: [] };
      const af = arregloAuto(_ids, _gridW(), _gridH(), GAP);
      auto.cells = _ids.map((id) => af[id]);
      _dispPresets = [...(_esAuto() ? [] : [auto]),
        ...sinPresetActual(snapPresets(_ids.length), _free).map((p) => ({ ...p, label: t(p.label) }))];
      _dispOpen = true;
      _pintarBarra(_dispPresets, t('Elegí una disposición'), 'button');
      _syncBtn();
      setTimeout(() => {
        document.addEventListener('pointerdown', _onDocDisp, true);
        document.addEventListener('keydown', _onKeyDisp, true);
      }, 0);
    }
    function _syncBtn() {
      const b = document.getElementById('jw-layout-btn');
      if (!b) return;
      b.setAttribute('aria-pressed', String(_dispOpen));
      b.dataset.tip = _estrecho
        ? t('Falta ancho para tu disposición: por ahora se ve en {n} filas').replace('{n}', distinctYCount(Object.values(_estrecho)))
        : t('Disposición de las terminales');
    }

    global.TerminalLayout = {
      _pure: pure,
      setRefitCallback(fn) { _refitCb = fn; },
      setContainer(el) { _gridEl = el; },
      enableInteractions() {
        if (!_gridEl || _gridEl._tlWired) return;
        _gridEl._tlWired = true;
        _gridEl.addEventListener('pointerdown', _onPointerDown);
        global.addEventListener('pointerup', _backstop);
        global.addEventListener('pointercancel', _backstop);
      },
      /** Open / close the picker (the bar's «Disposición» button). */
      abrirDisposicion() { if (_dispOpen) _closeDispPanel(); else _openDispPanel(); },
      isInteracting() { return _interacting; },
      // External drags (dock splitter): with the flag on, relayoutAll() only paints.
      setInteracting(on) { _interacting = !!on; },
      render,
      relayoutAll() { render(); _refit(); },
      /** Cards in reading order. */
      orden() { return _ids.slice(); },
      init(projectId, gridEl) {
        _projectId = projectId;
        if (gridEl) _gridEl = gridEl;
        _closeDispPanel();
        _hideSnapBar(true);
        _hideGhost(true);
        _drag = null; _rz = null; _estrecho = null; _maxId = null;
        _interaccion(false);         // a drag cut by the navigation must not gate the refits forever
        _ids = [];
        ({ free: _free, dist: _dist, propio: _propio } = _cargar());
        _ordenGuardado = ordenDe(_free);
        _restaurando = new Set(_ordenGuardado);
        _armarSettle();
        render();
      },
      onProjectChanged(projectId) { global.TerminalLayout.init(projectId, _gridEl); },
      add(id) {
        id = String(id);
        const pos = (x) => { const i = _ordenGuardado ? _ordenGuardado.indexOf(x) : -1; return i < 0 ? Infinity : i; };
        if (!_ids.includes(id)) {
          let i = _ids.length;
          while (i > 0 && pos(_ids[i - 1]) > pos(id)) i--;
          _ids.splice(i, 0, id);
        }
        const guardada = _restaurando.delete(id) && _free[id];
        if (_restaurando.size || _ordenGuardado) _armarSettle();
        if (guardada) { render(); _refit([id], true); return; }     // back where it was, nobody else moves
        const antes = _free;
        _acomodar();
        _aplicarCambio(antes, [id]);
      },
      remove(id) {
        id = String(id);
        _restaurando.delete(id);
        if (_maxId === id) _maxId = null;
        _ids = _ids.filter((x) => x !== id);
        const antes = _free;
        _acomodar();
        _aplicarCambio(antes, null);
      },
      /** Foco: one card fills the grid. The others keep their size untouched. */
      maximize(id) {
        const antes = _maxId;
        _maxId = String(id);
        _closeDispPanel();
        render();
        if (antes !== _maxId) _refit([_maxId], true);
      },
      restore() {
        if (_maxId === null) return;
        _maxId = null;
        render();
        _refit(null, true);
      },
      maximizada() { return _maxId; },
    };
  }

  // ── Export for Node (tests) ──────────────────────────────────────
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
})(typeof window !== 'undefined' ? window : globalThis);
