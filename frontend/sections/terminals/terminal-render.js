'use strict';
// JARVIS — window.TerminalRender: terminals that go blank although their text is there.
//
// xterm paints a canvas on an animation frame, and only the rows it thinks changed. So it stays blank when:
//  · something wiped the canvas (changing its size does) and the frame is late: with many terminals parsing
//    in the background, frames wait for SECONDS while timers and messages go on (`pintarYa`, `blindarRenderStarvation`);
//  · the browser dropped the picture of a hidden canvas, or the GPU was reset, and nobody told xterm
//    (`repintarAlMostrar`, `blindarContextoCanvas`);
//  · the canvas addon sets the size again a frame or two later, by a rounding of a pixel (`blindarWipeCanvas`).
// All of it leans on internals of xterm 5.3 (vendored) and falls back to term.refresh().
(function (global) {

  const STARVE_MS = 50;

  function _svc(term) {
    try { return (term && term._core && term._core._renderService) || null; } catch (_) { return null; }
  }

  function _fallbackRefresh(term) {
    try { term.refresh(0, (term.rows || 1) - 1); } catch (_) {}
  }

  /** Paints the whole screen NOW, in this same task, so a wiped canvas is never shown. Call it right after a
   *  change of size. xterm pauses what it believes is off screen; `aunPausado` skips that when we know better
   *  (it was just shown and it hasn't noticed). Returns 'sync' | 'fallback' | 'noop'. */
  function pintarYa(term, aunPausado) {
    if (!term) return 'noop';
    const svc = _svc(term);
    const deb = svc && svc._renderDebouncer;
    if (!svc || !deb || typeof deb._innerRefresh !== 'function' ||
        typeof deb.refresh !== 'function' || typeof svc.refreshRows !== 'function' ||
        (svc._isPaused === true && !aunPausado)) {
      _fallbackRefresh(term);
      return 'fallback';
    }
    try {
      if (svc._isPaused === true) {
        deb.refresh(0, (term.rows || 1) - 1, term.rows || 1);
      } else {
        svc.refreshRows(0, (term.rows || 1) - 1);
      }
      // (the frame it has just asked for would paint it twice)
      const win = deb._parentWindow;
      if (deb._animationFrame !== undefined && win && typeof win.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(deb._animationFrame);
        deb._animationFrame = undefined;
      }
      deb._innerRefresh();
      return 'sync';
    } catch (_) {
      _fallbackRefresh(term);
      return 'fallback';
    }
  }

  /** If a frame hasn't come in `ms`, a timer paints instead. In the usual case the frame comes first and
   *  nothing is painted twice. Returns false if xterm's internals are not the expected ones. */
  function blindarRenderStarvation(term, ms) {
    const espera = ms || STARVE_MS;
    const svc = _svc(term);
    const deb = svc && svc._renderDebouncer;
    const win = deb && deb._parentWindow;
    if (!deb || !win || typeof win.setTimeout !== 'function' ||
        typeof deb.refresh !== 'function' || typeof deb._innerRefresh !== 'function') return false;
    if (deb._jrvBlindado) return true;
    deb._jrvBlindado = true;

    const refreshOrig = deb.refresh.bind(deb);
    const innerOrig = deb._innerRefresh.bind(deb);

    const desarmar = () => {
      if (deb._jrvTimer !== undefined) { win.clearTimeout(deb._jrvTimer); deb._jrvTimer = undefined; }
    };

    deb._innerRefresh = function () { desarmar(); innerOrig(); };

    deb.refresh = function (a, b, c) {
      refreshOrig(a, b, c);
      if (deb._animationFrame !== undefined && deb._jrvTimer === undefined) {
        deb._jrvTimer = win.setTimeout(() => {
          deb._jrvTimer = undefined;
          if (deb._animationFrame === undefined) return;
          try { win.cancelAnimationFrame(deb._animationFrame); } catch (_) {}
          deb._animationFrame = undefined;
          deb._innerRefresh();
        }, espera);
      }
    };
    return true;
  }

  /** Only from hidden to shown (null = it is the first time it is seen: xterm is painting it). */
  function debeRepintarAlMostrar(antes, ahora) {
    return antes === false && ahora === true;
  }

  /** Paints again when the tile is shown. Returns the observer, to disconnect. */
  function repintarAlMostrar(term, elemento) {
    if (!term || !elemento || typeof IntersectionObserver === 'undefined' ||
        typeof requestAnimationFrame === 'undefined') return null;
    let visible = null;
    const io = new IntersectionObserver(entries => {
      const e = entries[entries.length - 1];
      const ahora = !!(e && e.isIntersecting);
      const antes = visible;
      visible = ahora;
      if (!debeRepintarAlMostrar(antes, ahora)) return;
      _fallbackRefresh(term);
      requestAnimationFrame(() => pintarYa(term));
    }, { threshold: 0 });
    try { io.observe(elemento); } catch (_) { return null; }
    return io;
  }

  /** The browser gave a canvas back empty. Returns how many layers it watches. */
  function blindarContextoCanvas(term, elemento) {
    if (!term || !elemento || typeof elemento.querySelectorAll !== 'function') return 0;
    let n = 0;
    try {
      elemento.querySelectorAll('canvas').forEach(c => {
        c.addEventListener('contextrestored', () => pintarYa(term));
        n++;
      });
    } catch (_) { /* nothing to watch */ }
    return n;
  }

  /** Setting width or height empties a canvas, whoever does it: paint before it is shown. Returns the observer. */
  function blindarWipeCanvas(term, elemento) {
    if (!term || !elemento || typeof MutationObserver === 'undefined' ||
        typeof elemento.querySelectorAll !== 'function') return null;
    let capas;
    try { capas = elemento.querySelectorAll('canvas'); } catch (_) { return null; }
    if (!capas || !capas.length) return null;
    const mo = new MutationObserver(() => {
      let visible = true;
      try { visible = elemento.offsetParent !== null; } catch (_) {}
      pintarYa(term, visible);
    });
    try {
      capas.forEach(c => mo.observe(c, { attributes: true, attributeFilter: ['width', 'height'] }));
    } catch (_) { /* the rest stays watched */ }
    return mo;
  }

  /** Right before term.dispose(): frames xterm doesn't cancel would read what is already gone. */
  function apagarViewport(term) {
    try {
      const vp = term && term._core && term._core.viewport;
      if (!vp) return;
      // The canvas addon puts xterm's DOM renderer back as it goes: made for a terminal that is
      // going away too, nobody would take its nodes off <body>.
      const rs = _svc(term);
      if (rs) { rs.setRenderer = () => {}; rs.handleResize = () => {}; }
      if (term._core._createRenderer) term._core._createRenderer = () => null;
      const id = vp._refreshAnimationFrame;
      if (id != null) {
        const w = (term._core._coreBrowserService && term._core._coreBrowserService.window) || global;
        try { w.cancelAnimationFrame(id); } catch (_) {}
        vp._refreshAnimationFrame = null;
      }
      const nada = () => {};
      vp.syncScrollArea = nada;
      vp._refresh = nada;
      vp._innerRefresh = nada;
    } catch (_) { /* other internals: nothing to stop */ }
  }

  const api = { STARVE_MS, pintarYa, blindarRenderStarvation, apagarViewport,
                debeRepintarAlMostrar, repintarAlMostrar, blindarContextoCanvas,
                blindarWipeCanvas };
  global.TerminalRender = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
