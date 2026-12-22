// JARVIS — TerminalLayout: where each terminal goes. Together they always fill the region.
//
// Every tile is a rect in fractions of the region ({id: {x, y, w, h}}, 0–1). Who decides:
//   · automatic (default): as few rows as it takes for every tile to be readable, computed
//     again whenever the region changes size — opening the panel turns 3 columns into 2 + 1;
//   · the person: «Acomodar…» in a terminal's menu (`_dist`, applied again when terminals come
//     and go) or lines moved by hand (`_propio`). That choice is kept; only when a tile would
//     be unusable (< ESTRECHO_W) a temporary arrangement shows until there is room again.
// Drag a header = two terminals trade places; drag a line = one side grows, the other gives;
// Esc = never mind. Pure logic is tested in Node; the engine installs itself in the browser.
(function (global) {
  'use strict';

  // Mouse events come in SCREEN pixels, the region is measured in CSS ones.
  const _zoomApp = () => (global.JarvisEscala && global.JarvisEscala.zoom) ? global.JarvisEscala.zoom() : 1;

  const MIN_W = 160, MIN_H = 90;                // a line never squeezes a tile below this (px)
  const LEGIBLE_W = 340, LEGIBLE_H = 250;       // the automatic arrangement adds a row under this
  // Unusable: xterm < 20 columns (tmux ignores those sizes), the header + 5 rows. Even a
  // person's choice steps aside.
  const ESTRECHO_W = 180, ESTRECHO_H = 165;

  // ── Pure logic ───────────────────────────────────────────────────
  function clampF(it, minW, minH) {
    const w = Math.max(minW, Math.min(1, it.w));
    const h = Math.max(minH, Math.min(1, it.h));
    return { x: Math.max(0, Math.min(1 - w, it.x)), y: Math.max(0, Math.min(1 - h, it.y)), w, h };
  }
  /** Saved rects (localStorage: untrusted) → the ones that make sense, inside the region. */
  function sanearFreeF(free, minW, minH) {
    const out = {};
    if (!free || typeof free !== 'object') return out;
    for (const id of Object.keys(free)) {
      const f = free[id];
      if (!f || typeof f !== 'object' || ![f.x, f.y, f.w, f.h].every(Number.isFinite) || f.w <= 0 || f.h <= 0) continue;
      out[id] = clampF(f, minW, minH);
    }
    return out;
  }

  /** Stretches the tiles over any empty space (somebody closed): per axis, first snap to the
   *  previous obstacle, then grow to the next. It never shrinks anybody. */
  function expandirF(free) {
    const EPS = 1e-4;
    const out = {};
    for (const id of Object.keys(free || {})) out[id] = { ...free[id] };
    const ids = Object.keys(out);
    const cruzaY = (a, b) => a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS;
    const cruzaX = (a, b) => a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS;
    const pasada = (cruza, pos, dim) => {
      ids.slice().sort((p, q) => out[p][pos] - out[q][pos]).forEach((id) => {
        const f = out[id];
        let borde = 0;
        for (const o of ids) if (o !== id && cruza(f, out[o]) && out[o][pos] + out[o][dim] <= f[pos] + EPS) borde = Math.max(borde, out[o][pos] + out[o][dim]);
        f[pos] = borde;
      });
      for (const id of ids) {
        const f = out[id];
        let borde = 1;
        for (const o of ids) if (o !== id && cruza(f, out[o]) && out[o][pos] >= f[pos] + f[dim] - EPS) borde = Math.min(borde, out[o][pos]);
        f[dim] = borde - f[pos];
      }
    };
    pasada(cruzaY, 'x', 'w');
    pasada(cruzaX, 'y', 'h');
    return out;
  }

  /** The lines between tiles that can be dragged: {type 'v'|'h', pos, d0, d1, antes, despues}.
   *  Stretches of one line are the same line only if they share a tile: growing a terminal
   *  below doesn't move the ones above that happen to end at the same x. */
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
        for (let crecio = true; crecio;) {
          crecio = false;
          for (let k = 0; k < resto.length; k++) {
            const p = resto[k];
            if (Math.abs(p.pos - w.pos) < EPS && (w.antes.has(p.antes) || w.despues.has(p.despues))) {
              w.d0 = Math.min(w.d0, p.d0); w.d1 = Math.max(w.d1, p.d1);
              w.antes.add(p.antes); w.despues.add(p.despues);
              resto.splice(k--, 1); crecio = true;
            }
          }
        }
        walls.push({ type, pos: w.pos, d0: w.d0, d1: w.d1, antes: [...w.antes], despues: [...w.despues] });
      }
    }
    return walls;
  }

  /** Only the living, and the ones waiting for their card while a project loads. */
  function podarFreeF(free, vivos, protegidos) {
    const viv = new Set((vivos || []).map(String));
    const out = {};
    for (const id of Object.keys(free || {})) if (viv.has(id) || (protegidos && protegidos.has(id))) out[id] = free[id];
    return out;
  }

  /** Moves a line `delta` (a fraction): one side grows exactly what the other gives, down to
   *  the minimum. */
  function moverParedF(free, wall, delta, minW, minH) {
    const pos = wall.type === 'v' ? 'x' : 'y';
    const dim = wall.type === 'v' ? 'w' : 'h';
    const min = wall.type === 'v' ? minW : minH;
    const margen = (id) => Math.max(0, free[id][dim] - Math.min(min, free[id][dim]));
    const t = Math.max(-Math.min(...wall.antes.map(margen)), Math.min(Math.min(...wall.despues.map(margen)), delta));
    if (!t) return free;
    const out = {};
    for (const id of Object.keys(free)) out[id] = { ...free[id] };
    for (const id of wall.antes) out[id][dim] += t;
    for (const id of wall.despues) { out[id][pos] += t; out[id][dim] -= t; }
    return out;
  }

  // ── Arrangements ─────────────────────────────────────────────────
  // One is remembered as a family that works for any number: `{k: 'rows', r, heavy?}` (r rows
  // as even as possible; heavy: 'bottom' = the extra ones go last) or `{k: 'main'}` (a big one
  // and the rest beside it). null = automatic.
  function filas(n, R, heavy) {
    n = Math.max(1, n | 0);
    R = Math.max(1, Math.min(R | 0, n));
    const base = Math.floor(n / R), extra = n % R, out = [];
    for (let r = 0; r < R; r++) {
      const c = base + ((heavy === 'bottom' ? r >= R - extra : r < extra) ? 1 : 0);
      for (let i = 0; i < c; i++) out.push({ x: i / c, y: r / R, w: 1 / c, h: 1 / R });
    }
    return out;
  }
  function grandeYResto(n) {
    const out = [{ x: 0, y: 0, w: 0.5, h: 1 }];
    for (let i = 0; i < n - 1; i++) out.push({ x: 0.5, y: i / (n - 1), w: 0.5, h: 1 / (n - 1) });
    return out;
  }
  function distCells(dist, n) {
    n = Math.max(1, n | 0);
    if (!dist) return null;
    if (dist.k === 'main') return (n >= 2 && n <= 5) ? grandeYResto(n) : filas(n, 2);   // more would be slivers
    return filas(n, dist.r || 1, dist.heavy);
  }
  /** ids in reading order → one cell each. */
  function cellsToFree(cells, ids) {
    const free = {};
    (ids || []).slice(0, (cells || []).length).forEach((id, i) => { const c = cells[i]; free[String(id)] = { x: c.x, y: c.y, w: c.w, h: c.h }; });
    return free;
  }

  /** How many rows let `n` tiles measure at least minW × minH: the FEWEST that do, or the
   *  best compromise when none does. */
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
  function arregloAuto(ids, W, H, gap) {
    const n = (ids || []).length;
    return n ? cellsToFree(filas(n, mejorFilas(n, W, H, gap || 0, LEGIBLE_W, LEGIBLE_H)), ids) : {};
  }

  /** Reading order (top → bottom, left → right). */
  function ordenDe(free) {
    return Object.keys(free || {}).sort((a, b) => (Math.round(free[a].y * 1000) - Math.round(free[b].y * 1000)) || (free[a].x - free[b].x));
  }

  /** The person's arrangement doesn't fit: the temporary one, same reading order. null = it
   *  fits. Never saved. */
  function ajusteEstrecho(free, W, H, gap) {
    const ids = Object.keys(free || {});
    const g = gap || 0;
    if (ids.length < 2 || !(W > 0) || !(H > 0) || ids.every((id) => free[id].w * W - g >= ESTRECHO_W)) return null;
    return cellsToFree(filas(ids.length, mejorFilas(ids.length, W, H, g, ESTRECHO_W, ESTRECHO_H)), ordenDe(free));
  }

  const _iguales = (a, b) => a.length === b.length && a.every((c, i) => ['x', 'y', 'w', 'h'].every((k) => Math.abs(c[k] - b[i][k]) < 0.01));
  /** The arrangements worth offering for `n` terminals in W × H: [{dist, label (Spanish)}].
   *  Only ones where every tile can be used, and never two that look the same. */
  function acomodos(n, W, H) {
    if (n < 2) return [];
    const out = [{ dist: null, label: 'Automático', cells: filas(n, mejorFilas(n, W, H, 0, LEGIBLE_W, LEGIBLE_H)) }];
    const probar = (dist, label) => {
      const cells = distCells(dist, n);
      if (cells.every((c) => c.w * W >= 240 && c.h * H >= ESTRECHO_H) && !out.some((o) => _iguales(o.cells, cells))) out.push({ dist, label, cells });
    };
    probar({ k: 'rows', r: 1 }, 'Una al lado de la otra');
    probar({ k: 'rows', r: n }, 'Una debajo de la otra');
    if (n >= 3 && n <= 5) probar({ k: 'main' }, 'Una grande y las demás al lado');
    if (n >= 4) probar({ k: 'rows', r: 2 }, 'En dos filas');
    if (n >= 6) probar({ k: 'rows', r: 3 }, 'En tres filas');
    return out.map(({ dist, label }) => ({ dist, label }));
  }

  /** The one after/before `id` in reading order (wraps). */
  function vecina(ids, id, delta) {
    const n = (ids || []).length;
    if (!n) return null;
    const i = ids.indexOf(String(id));
    return ids[i < 0 ? 0 : ((i + delta) % n + n) % n];
  }
  /** `id` moved to position `i`. */
  function mover(ids, id, i) {
    const resto = ids.filter((x) => x !== String(id));
    resto.splice(Math.max(0, Math.min(resto.length, i)), 0, String(id));
    return resto;
  }

  /** Fractions → px, flush: neighbours share an edge and the line is the first `linea` px of
   *  the one after it. Everything lands on whole device pixels (`paso` = CSS px per device
   *  px), or at 80 % a line would blur or vanish. */
  function rectsPx(free, W, H, linea, paso) {
    const p = paso || 1, r = (v) => Math.round(v / p) * p;
    const grosor = Math.max(1, Math.round(linea / p)) * p;
    const lado = (a, b, T) => { const i = a < 1e-6 ? 0 : r(a * T) + grosor, f = b > 1 - 1e-6 ? T : r(b * T); return [i, f - i]; };
    const out = {};
    for (const id of Object.keys(free || {})) {
      const f = free[id], [x, w] = lado(f.x, f.x + f.w, W), [y, h] = lado(f.y, f.y + f.h, H);
      out[id] = { x, y, w, h };
    }
    return out;
  }

  const pure = { LEGIBLE_W, ESTRECHO_W, sanearFreeF, expandirF, deriveWallsF, moverParedF, podarFreeF, filas, distCells, cellsToFree,
    mejorFilas, arregloAuto, ordenDe, ajusteEstrecho, acomodos, vecina, mover, rectsPx };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  // ── Engine ───────────────────────────────────────────────────────
  const _cardEl = (id) => document.getElementById(`terminal-card-${id}`);
  // The width of the line: a token, so CSS and this agree.
  const GAP = (typeof getComputedStyle === 'function'
    && parseInt(getComputedStyle(document.documentElement).getPropertyValue('--terminal-gap'), 10)) || 1;
  let _gridEl = null, _gridObs = null, _projectId = null, _refitCb = null;
  let _ids = [];                 // in reading order
  let _free = {};                // their rects (fractions)
  let _dist = null;              // arrangement the person chose, or null
  let _propio = false;           // lines moved by hand
  let _estrecho = null;          // temporary arrangement while there is no room
  let _sola = null;              // «Una»: this one fills the region, the rest are hidden
  let _interacting = false;
  let _ordenGuardado = null;     // saved reading order, while the cards of a project arrive
  let _restaurando = new Set();  // saved rects waiting for their card
  let _settleT = 0;
  const _quitadas = new Map();   // closed terminal → how everything was, for «Deshacer»

  const _esAuto = () => !_dist && !_propio;
  const _gridW = () => (_gridEl ? _gridEl.clientWidth : 0);
  const _gridH = () => (_gridEl ? _gridEl.clientHeight : 0);

  // ── Saved per project ─
  const _persistKey = () => `jarvis.terminals.layout.${_projectId}`;
  function _persistir() {
    try { localStorage.setItem(_persistKey(), JSON.stringify({ v: 4, dist: _dist, propio: _propio, free: _free })); } catch (_) { /* no storage */ }
    try { global.dispatchEvent(new CustomEvent('jw-mosaico')); } catch (_) { /* Node */ }
  }
  function _distSana(d) {
    if (!d || typeof d !== 'object') return null;
    if (d.k === 'main') return { k: 'main' };
    const r = d.r | 0;
    if (d.k !== 'rows' || r < 1 || r > 12) return null;
    return d.heavy === 'bottom' ? { k: 'rows', r, heavy: 'bottom' } : { k: 'rows', r };
  }
  function _cargar() {
    let o = null;
    try { o = JSON.parse(localStorage.getItem(_persistKey()) || 'null'); } catch (_) { /* broken: automatic */ }
    const dist = (o && o.v === 4) ? _distSana(o.dist) : null;
    return { free: expandirF(sanearFreeF(o && o.free, 0.02, 0.02)), dist, propio: !dist && !!(o && o.propio === true) };
  }

  // Cards arrive one by one; 1.5 s after the last, saved rects nobody claimed belong to
  // terminals that are gone.
  function _armarSettle() { clearTimeout(_settleT); _settleT = setTimeout(_asentar, 1500); }
  function _asentar() {
    if (_interacting) { _armarSettle(); return; }
    _restaurando.clear();
    _ordenGuardado = null;
    const antes = Object.keys(_free).length;
    _free = podarFreeF(_free, _ids, null);
    if (Object.keys(_free).length === antes) return;
    if (_dist) _free = cellsToFree(distCells(_dist, _ids.length), _ids);
    else if (_propio) _free = expandirF(_free);
    render(); _refit(null, true); _persistir();
  }

  function _acomodar() {
    if (_dist) _free = cellsToFree(distCells(_dist, _ids.length), _ids);
    else { _propio = false; _free = arregloAuto(_ids, _gridW() || 1600, _gridH() || 900, GAP); }
  }

  // ── Painting ─
  function _observar() {
    if (_gridObs || !_gridEl || typeof ResizeObserver === 'undefined') return;
    // Only positions here; the costly part (refit xterm, tell tmux) is gated on its side.
    _gridObs = new ResizeObserver(() => render());
    _gridObs.observe(_gridEl);
  }
  function _poner(el, r) {
    const s = el.style;
    s.position = 'absolute';
    s.left = `${r.x}px`; s.top = `${r.y}px`; s.width = `${r.w}px`; s.height = `${r.h}px`;
  }
  const _px = (W, H) => rectsPx(_estrecho || _free, W, H, GAP, 1 / (_zoomApp() * (global.devicePixelRatio || 1)));

  function render() {
    if (!_gridEl) return;
    _observar();
    const sola = _sola !== null && _ids.includes(_sola);
    _gridEl.classList.toggle('en-una', sola);
    const W = _gridW(), H = _gridH();
    if (!(W > 0 && H > 0)) return;          // hidden: the observer calls back when it shows
    if (sola) {
      _renderAsas(null);
      for (const id of _ids) {
        const el = _cardEl(id);
        if (!el) continue;
        // display:none, never a tiny box: a hidden xterm keeps its last good size
        el.style.display = id === _sola ? '' : 'none';
        if (id === _sola) _poner(el, { x: 0, y: 0, w: W, h: H });
      }
      return;
    }
    if (_esAuto() && !_rz) _free = Object.assign({}, _free, arregloAuto(_ids, W, H, GAP));
    const vivas = {};
    for (const id of _ids) if (_free[id]) vivas[id] = _free[id];
    _estrecho = _esAuto() ? null : ajusteEstrecho(vivas, W, H, GAP);
    const rects = _px(W, H);
    _renderAsas({ W, H });
    for (const id of _ids) {
      const el = _cardEl(id);
      if (!el) continue;
      el.style.display = '';
      if (rects[id] && !(_drag && _drag.id === id)) _poner(el, rects[id]);   // the dragged one moves by transform
    }
  }

  // Refit xterm. force (something discrete: arrange, one, drop): twice, so the FINAL size is
  // measured even if layout settles late. Without it: once, and never while something is
  // being dragged (a refit per frame = a storm of resizes).
  function _refit(ids, force) {
    if (!_refitCb || (_interacting && !force)) return;
    const lista = ids || _ids.slice();
    const run = (f) => lista.forEach((id) => { try { _refitCb(Number(id), f); } catch (_) { /* on its way out */ } });
    if (!force) { setTimeout(() => run(false), 60); return; }
    requestAnimationFrame(() => run(true));
    setTimeout(() => run(true), 240);
  }

  const _cambio = (a, b) => !a || ['x', 'y', 'w', 'h'].some((k) => Math.abs(a[k] - b[k]) > 1e-6);
  function _aplicarCambio(antes, siempre) {
    render();
    const lista = [...new Set([...Object.keys(_free).filter((k) => _cambio(antes[k], _free[k])), ...(siempre || [])])];
    if (lista.length) _refit(lista, true);      // only the ones whose rect changed
    _persistir();
  }

  // ── Lines ─ (nodes are reused, not made again: a drag holds the pointer capture of one)
  const ASA_PX = 7;
  let _asas = [], _walls = [];
  function _renderAsas(m) {
    _walls = m && !_estrecho ? deriveWallsF(podarFreeF(_free, _ids, null)) : [];
    while (_asas.length < _walls.length) {
      const el = document.createElement('div');
      el.addEventListener('pointerdown', _onAsaDown);
      _gridEl.appendChild(el);
      _asas.push(el);
    }
    while (_asas.length > _walls.length) _asas.pop().remove();
    _walls.forEach((w, i) => {
      const el = _asas[i], T = w.type === 'v' ? m.W : m.H, L = w.type === 'v' ? m.H : m.W;
      el.className = `t-linea t-linea--${w.type}`;
      const c = Math.round(w.pos * T - (ASA_PX - 1) / 2), a = Math.round(w.d0 * L), b = Math.round((w.d1 - w.d0) * L);
      _poner(el, w.type === 'v' ? { x: c, y: a, w: ASA_PX, h: b } : { x: a, y: c, w: b, h: ASA_PX });
    });
  }

  function _interaccion(on) {
    _interacting = on;
    document.body.classList.toggle('tl-resizing', on);
    if (on) document.addEventListener('keydown', _onEsc, true); else document.removeEventListener('keydown', _onEsc, true);
  }
  function _onEsc(e) {
    if (e.key !== 'Escape' || (!_drag && !_rz)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    _cancelar();
  }

  let _rz = null;
  function _onAsaDown(e) {
    if (_sola !== null || e.button !== 0) return;
    const el = e.currentTarget, w = _walls[_asas.indexOf(el)];
    if (!w) return;
    e.preventDefault(); e.stopPropagation();
    el.setPointerCapture?.(e.pointerId);
    _rz = { w, ids: [...new Set([...w.antes, ...w.despues])], liveT: 0, movio: false, base: { ..._free }, eraPropio: _propio,
      startX: e.clientX, startY: e.clientY, raf: 0, W: _gridW(), H: _gridH() };
    _interaccion(true);
    _gridEl.addEventListener('pointermove', _onAsaMove);
    _gridEl.addEventListener('pointerup', _onAsaUp, { once: true });
  }
  function _onAsaMove(e) {
    if (!_rz) return;
    const { W, H, w } = _rz, z = _zoomApp();
    const f = moverParedF(_rz.base, w, w.type === 'v' ? (e.clientX - _rz.startX) / z / W : (e.clientY - _rz.startY) / z / H, MIN_W / W, MIN_H / H);
    if (f !== _rz.base) { _rz.movio = true; if (!_dist) _propio = true; }     // from now on it is the person's
    _free = f;
    cancelAnimationFrame(_rz.raf);
    _rz.raf = requestAnimationFrame(() => {
      if (!_rz) return;
      render();
      // The content follows the drag: only the ones involved, every 180 ms at most.
      const ahora = performance.now();
      if (_refitCb && ahora - _rz.liveT >= 180) {
        _rz.liveT = ahora;
        for (const id of _rz.ids) { try { _refitCb(Number(id), true); } catch (_) { /* on its way out */ } }
      }
    });
  }
  function _soltarLinea() {
    cancelAnimationFrame(_rz.raf);
    _gridEl.removeEventListener('pointermove', _onAsaMove);
    const r = _rz;
    _rz = null;
    _interaccion(false);
    return r;
  }
  function _onAsaUp() {
    if (!_rz) return;
    const { ids, movio } = _soltarLinea();
    render();
    if (movio) { _refit(ids, true); _persistir(); }
  }

  // ── Dragging a header: two terminals trade places ─
  const DRAG_THRESHOLD = 5;   // px: less than this is a click
  let _drag = null;
  function _onPointerDown(e) {
    if (e.button !== 0 || _sola !== null || _estrecho || _ids.length < 2) return;
    const chrome = e.target.closest('.terminal-chrome');
    if (!chrome || e.target.closest('button, input, [contenteditable]')) return;
    const card = chrome.closest('.terminal-card');
    const id = card ? card.id.replace('terminal-card-', '') : null;
    if (!_ids.includes(id)) return;
    e.preventDefault();
    card.setPointerCapture?.(e.pointerId);
    _drag = { id, startX: e.clientX, startY: e.clientY, card, target: null, started: false,
              gridRect: _gridEl.getBoundingClientRect(), rects: _px(_gridW(), _gridH()) };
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
      _drag.hueco = document.createElement('div');       // the place it leaves
      _drag.hueco.className = 't-lugar';
      _poner(_drag.hueco, _drag.rects[_drag.id]);
      _gridEl.appendChild(_drag.hueco);
    }
    _drag.card.style.transform = `translate(${dx}px, ${dy}px)`;
    _apuntar(_bajoElCursor(e.clientX, e.clientY));
  }
  function _soltarCard() {
    const { card, target, started, hueco } = _drag;
    hueco?.remove();
    card.style.transform = '';
    card.classList.remove('dragging');
    if (target) _cardEl(target)?.classList.remove('swap-target');
    _gridEl.removeEventListener('pointermove', _onPointerMove);
    _drag = null;
    if (started) _interaccion(false);
  }
  function _onPointerUp() {
    if (!_drag) return;
    const { id, target, started } = _drag;
    _soltarCard();
    if (!started) return;
    if (!target) { render(); return; }
    const antes = _free, i = _ids.indexOf(id), j = _ids.indexOf(target);
    _free = { ..._free, [id]: _free[target], [target]: _free[id] };
    _ids[i] = target; _ids[j] = id;
    _aplicarCambio(antes, [id, target]);
  }
  /** Esc, or the browser took the pointer away: everything back as it was. */
  function _cancelar() {
    if (_drag) { _soltarCard(); render(); }
    if (_rz) {
      const { base, eraPropio, ids, movio } = _soltarLinea();
      _free = base; _propio = eraPropio;
      render();
      if (movio) _refit(ids, true);
    }
  }

  global.TerminalLayout = {
    _pure: pure,
    setRefitCallback(fn) { _refitCb = fn; },
    setContainer(el) { _gridEl = el; },
    enableInteractions() {
      if (!_gridEl || _gridEl._tlWired) return;
      _gridEl._tlWired = true;
      _gridEl.addEventListener('pointerdown', _onPointerDown);
      global.addEventListener('pointercancel', _cancelar);
      // A release outside the region never reaches it: without this the flag would stay on
      // and no terminal would ever refit again.
      global.addEventListener('pointerup', () => setTimeout(() => { if (_drag) _onPointerUp(); if (_rz) _onAsaUp(); }, 0));
    },
    isInteracting() { return _interacting; },
    /** A drag from outside (the panel's splitter): with it on, relayoutAll() only paints. */
    setInteracting(on) { _interacting = !!on; },
    render,
    relayoutAll() { render(); _refit(); },
    /** In reading order. */
    orden() { return _ids.slice(); },
    /** «Acomodar…»: [{label, actual, aplicar()}], only choices that make sense right now. */
    acomodos() {
      const de = (d) => JSON.stringify(d && { k: d.k, r: d.r || 0 });
      return acomodos(_ids.length, _gridW(), _gridH()).map(({ dist, label }) => ({ label, actual: !_propio && de(dist) === de(_dist), aplicar() {
        const antes = _free;
        _dist = dist; _propio = false;
        _acomodar();
        _aplicarCambio(antes, null);
      } }));
    },
    /** `id` to position `i` of the reading order (the tabs of «Una» dragged). */
    mover(id, i) {
      const antes = _free, nuevo = mover(_ids, id, i);
      if (nuevo.join() === _ids.join()) return;
      const lugares = _ids.map((x) => _free[x]);
      _ids = nuevo;
      _free = Object.fromEntries(_ids.map((x, k) => [x, lugares[k]]));
      _aplicarCambio(antes, null);
    },
    init(projectId, gridEl) {
      _projectId = projectId;
      if (gridEl) _gridEl = gridEl;
      _drag = null; _rz = null; _estrecho = null; _sola = null;
      _interaccion(false);         // a drag cut by the navigation must not gate the refits for ever
      _ids = [];
      _quitadas.clear();
      ({ free: _free, dist: _dist, propio: _propio } = _cargar());
      _ordenGuardado = ordenDe(_free);
      _restaurando = new Set(_ordenGuardado);
      _armarSettle();
      render();
    },
    onProjectChanged(projectId) { global.TerminalLayout.init(projectId, _gridEl); },
    add(id) {
      id = String(id);
      const previa = _quitadas.get(id), antes = _free;
      _quitadas.delete(id);
      if (previa && !_ids.includes(id)) {
        // «Deshacer»: exactly as it was if nothing else changed; if not, at least its place in the order.
        if (previa.ids.filter((x) => x !== id).join() === _ids.join()) ({ ids: _ids, free: _free, dist: _dist, propio: _propio } = previa);
        else { _ids.splice(Math.min(previa.ids.indexOf(id), _ids.length), 0, id); _acomodar(); }
        _aplicarCambio(antes, [id]);
        return;
      }
      const pos = (x) => { const i = _ordenGuardado ? _ordenGuardado.indexOf(x) : -1; return i < 0 ? Infinity : i; };
      if (!_ids.includes(id)) {
        let i = _ids.length;
        while (i > 0 && pos(_ids[i - 1]) > pos(id)) i--;
        _ids.splice(i, 0, id);
      }
      const guardada = _restaurando.delete(id) && _free[id];
      if (_restaurando.size || _ordenGuardado) _armarSettle();
      if (guardada) { render(); _refit([id], true); return; }     // back where it was, nobody else moves
      _acomodar();
      _aplicarCambio(antes, [id]);
    },
    remove(id) {
      id = String(id);
      if (_ids.includes(id)) _quitadas.set(id, { ids: _ids.slice(), free: { ..._free }, dist: _dist, propio: _propio });
      _restaurando.delete(id);
      if (_sola === id) _sola = null;
      _ids = _ids.filter((x) => x !== id);
      const antes = _free;
      _acomodar();
      _aplicarCambio(antes, null);
    },
    /** «Una»: one fills the region. The others keep their size untouched. */
    maximize(id) {
      const antes = _sola;
      _sola = String(id);
      render();
      if (antes !== _sola) _refit([_sola], true);
    },
    restore() {
      if (_sola === null) return;
      _sola = null;
      render();
      _refit(null, true);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
