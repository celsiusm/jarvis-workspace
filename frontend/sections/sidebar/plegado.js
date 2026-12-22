// JARVIS — window.JarvisPlegado: when the list on the left is folded (44 px: logos with
// their state). The person's choice (Ctrl+Shift+B) is remembered; besides, it folds by
// itself when the window is narrow or the open panel leaves the terminals without room, and
// comes back when that ends. Rules: sidebar-pure.js debePlegarse.
(function (global) {
  'use strict';
  const P = global.JarvisSidebarPure;
  const CLAVE = 'jarvis.strip.hidden';
  let _panel = { abierto: false, amplio: false };
  let _abiertaIgual = false;        // unfolded by hand while it should be folded: until that ends

  const _elegida = () => { try { return localStorage.getItem(CLAVE) === '1'; } catch { return false; } };
  const _debe = () => P.debePlegarse({ ancho: window.innerWidth / (global.JarvisEscala?.zoom?.() || 1),
    panel: _panel.abierto, amplio: _panel.amplio, anchoPanel: _panel.ancho });

  function aplicar() {
    const debe = _debe();
    if (!debe) _abiertaIgual = false;
    const plegada = debe ? !_abiertaIgual : _elegida();
    if (plegada === document.body.classList.contains('jw-rail')) return;
    document.body.classList.toggle('jw-rail', plegada);
    document.getElementById('jw-plegar')?.setAttribute('aria-expanded', String(!plegada));
    global.TerminalLayout?.relayoutAll?.();      // in one step: animating the width would reflow every terminal
  }
  function alternar() {
    const abrir = document.body.classList.contains('jw-rail');
    if (_debe()) _abiertaIgual = abrir;
    else try { localStorage.setItem(CLAVE, abrir ? '0' : '1'); } catch { /* for this visit only */ }
    aplicar();
  }

  // The panel says it before it measures its own room.
  global.addEventListener('jw-panel', (e) => { _panel = Object.assign({ abierto: false, amplio: false }, e.detail); aplicar(); });
  let _raf = 0;
  global.addEventListener('resize', () => { cancelAnimationFrame(_raf); _raf = requestAnimationFrame(aplicar); });
  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('jw-plegar')?.addEventListener('click', alternar);
    aplicar();
  });
  global.JarvisPlegado = { alternar, aplicar };
})(window);
