// JARVIS — window.TerminalTema: the colours and the font of the terminals.
//   colores()  xterm's theme, from the --term-* tokens (shared/tokens.css). Fixed: the 16 ANSI
//              colours have a meaning of their own and don't follow the accent.
//   FUENTE · cargada() · lista (promise)
(function (global) {
  'use strict';
  let _colores = null;
  function colores() {
    if (_colores) return _colores;
    const css = getComputedStyle(document.documentElement), tok = (n) => css.getPropertyValue(n).trim();
    _colores = { background: tok('--screen'), foreground: tok('--term-fg'), cursor: tok('--term-cursor'), cursorAccent: tok('--screen'), selectionBackground: tok('--term-sel') };
    for (const c of ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']) {
      _colores[c] = tok(`--term-${c}`);
      _colores[`bright${c[0].toUpperCase()}${c.slice(1)}`] = tok(`--term-${c}-b`);
    }
    return _colores;
  }
  // (one beat later: the new mode's styles have to be computed first)
  global.addEventListener('theme-changed', () => setTimeout(() => {
    _colores = null;
    for (const inst of global.terminalesXterm?.values() || []) inst.term.options.theme = colores();
  }, 20));

  // xterm measures its cell with the font there is when it opens: opening with the fallback
  // leaves every column off. So the cards wait for it, but not for ever.
  const FUENTE = '"JetBrains Mono", ui-monospace, monospace', SONDA = '13px "JetBrains Mono"';
  const lista = document.fonts.load(SONDA).catch(() => {});
  global.TerminalTema = { colores, FUENTE, lista, cargada: () => document.fonts.check(SONDA) };
  global.esperarFuenteTerminal = (topeMs = 1500) => Promise.race([lista, new Promise((r) => setTimeout(r, topeMs))]);
})(window);
