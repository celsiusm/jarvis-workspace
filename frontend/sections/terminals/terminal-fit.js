'use strict';
// JARVIS — window.TerminalFit: how many columns and rows fit in a tile, and applying them.
//
// Two traps it exists for:
//  · The canvas is drawn in DEVICE pixels and the browser rounds its buffer. One pixel too many is
//    a whole row that is never painted: the last one, where the agent's prompt is.
//  · The app's own zoom (`zoom` on <html>, shared/escala.js) doesn't change devicePixelRatio nor the
//    units of mouse events, and xterm 5.3 knows nothing about it: rows would be missing at 80 %, and a
//    selection would land some rows away. `enganchar` teaches it the real ratio.
(function (global) {
  // tmux is never told a smaller size (it would wrap everything letter by letter), so xterm must
  // never have one either: a tiny tile cuts its content instead.
  const MIN_COLS = 20, MIN_ROWS = 5;

  /** client*: width and height with the padding (pad*) included, both in the unit of the cell. */
  function dimsReales(clientW, clientH, padW, padH, cellW, cellH) {
    const caben = (total, cel, min) => (cel > 0 && total > 0 ? Math.max(min, Math.floor(total / cel)) : min);
    return { cols: caben(clientW - padW, cellW, MIN_COLS), rows: caben(clientH - padH, cellH, MIN_ROWS) };
  }
  /** The same in device pixels. `factor` = device px per CSS px; when it is not whole the buffer is
   *  rounded, so one pixel is kept aside. */
  function dimsDispositivo(clientW, clientH, padW, padH, cellDevW, cellDevH, factor) {
    const f = (Number.isFinite(factor) && factor > 0) ? factor : 1, margen = Number.isInteger(f) ? 0 : 1;
    return dimsReales((clientW - padW) * f - margen, (clientH - padH) * f - margen, 0, 0, cellDevW, cellDevH);
  }

  // ── On a terminal (uses internals of xterm 5.3, vendored) ────────
  const zoom = () => { const z = parseFloat(document.documentElement.style.zoom); return z > 0 ? z : 1; };
  const factor = () => zoom() * (global.devicePixelRatio || 1);
  /** Its cell in device pixels, or null until the renderer has measured it. */
  function celda(term) {
    const c = term._core?._renderService?.dimensions?.device?.cell;
    return c?.width > 0 && c.height > 0 ? { width: c.width, height: c.height } : null;
  }

  /** Once per terminal, after open(). */
  function enganchar(term) {
    const core = term._core;
    Object.defineProperty(core._coreBrowserService, 'dpr', { configurable: true, get: factor });
    // Mouse → cell: the event comes in screen pixels and the cell is in CSS ones. getCoords is the
    // selection and the links; getMouseReportCoords, what a program with the mouse is told.
    for (const metodo of ['getCoords', 'getMouseReportCoords']) {
      const orig = core._mouseService[metodo].bind(core._mouseService);
      core._mouseService[metodo] = (event, el, ...resto) => {
        const z = zoom();
        if (z === 1) return orig(event, el, ...resto);
        const r = el.getBoundingClientRect();
        return orig(Object.create(event, { clientX: { value: r.left + (event.clientX - r.left) / z }, clientY: { value: r.top + (event.clientY - r.top) / z } }), el, ...resto);
      };
    }
    // The bar is hidden by CSS; measuring 0, xterm would keep 15 px for it.
    core.viewport.scrollBarWidth = 0;
  }
  /** The zoom moved since the last time: the cell has to be measured again. */
  function cambioElZoom(inst) {
    const z = zoom();
    if (inst.zoom === z) return false;
    inst.zoom = z;
    inst.term._core._renderService.handleDevicePixelRatioChange();
    return true;
  }

  /** Too small to be worth a size: hidden, or a sliver. It keeps the last good one. */
  const muyChica = (el) => el.clientWidth < 60 || el.clientHeight < 40;

  /** Gives `term` the size of its tile. false = the renderer hasn't measured its cell yet. */
  function ajustar(term, container) {
    let c = celda(term);
    if (!c) return false;
    const css = getComputedStyle(container), px = (x) => parseFloat(css[x]) || 0;
    const padW = px('paddingLeft') + px('paddingRight'), padH = px('paddingTop') + px('paddingBottom');
    // With the zoom, resizing makes xterm measure its cell again and it may come out taller: the
    // count has to be made with the new one.
    for (let i = 0; i < 3; i++) {
      const { cols, rows } = dimsDispositivo(container.clientWidth, container.clientHeight, padW, padH, c.width, c.height, factor());
      if (cols !== term.cols || rows !== term.rows) term.resize(cols, rows);
      const n = celda(term);
      if (!n || (n.width === c.width && n.height === c.height)) break;
      c = n;
    }
    // Last word, with the buffer the browser really made.
    const lienzo = container.querySelector('canvas');
    if (lienzo?.width && lienzo.height) {
      const cols = Math.max(MIN_COLS, Math.min(term.cols, Math.floor((lienzo.width + 0.5) / c.width)));
      const rows = Math.max(MIN_ROWS, Math.min(term.rows, Math.floor((lienzo.height + 0.5) / c.height)));
      if (cols !== term.cols || rows !== term.rows) term.resize(cols, rows);
    }
    return true;
  }

  const api = { MIN_COLS, MIN_ROWS, dimsReales, dimsDispositivo, enganchar, cambioElZoom, muyChica, ajustar };
  global.TerminalFit = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
