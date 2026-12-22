// JARVIS — window.TerminalConsultas: xterm.js answers no questions. CLIs ask the terminal things when they start
// (what are you, where is the cursor, which colours): the real terminal is tmux, and it answers. xterm would
// answer too, and its answer would reach the CLI as if somebody had typed it: a loose letter in the prompt.
// `silenciar` takes the questions away from xterm; `esRespuestaDeTerminal` is the net behind it, for what no
// keyboard can produce. (The cursor position is not in the net: it is the same as Shift+F3.)
(function (global) {
  'use strict';

  const CSI_CONSULTAS = [
    { final: 'c' },                                     // DA1
    { prefix: '>', final: 'c' },                        // DA2
    { prefix: '=', final: 'c' },                        // DA3
    { final: 'n' },                                     // DSR (status, cursor)
    { prefix: '?', final: 'n' },                        // DSR DEC (?6n …)
    { intermediates: '$', final: 'p' },                 // DECRQM ANSI
    { prefix: '?', intermediates: '$', final: 'p' },    // DECRQM DEC
    { prefix: '>', final: 'q' },                        // XTVERSION
  ];
  const DCS_CONSULTAS = [{ intermediates: '$', final: 'q' }];   // DECRQSS
  const OSC_COLORES = [4, 10, 11, 12];   // palette, text, background, cursor

  /** Asking for a colour (`?`), not setting it. */
  function esConsultaOsc(data) {
    return String(data == null ? '' : data).split(';').some(p => p.trim() === '?');
  }

  function silenciar(term) {
    const p = term && term.parser;
    if (!p) return 0;
    let n = 0;
    try {
      for (const id of CSI_CONSULTAS) { p.registerCsiHandler(id, () => true); n++; }
      for (const id of DCS_CONSULTAS) { p.registerDcsHandler(id, () => true); n++; }
      for (const code of OSC_COLORES) { p.registerOscHandler(code, (data) => esConsultaOsc(data)); n++; }
    } catch (_) { /* the net is left */ }
    return n;
  }

  // DA, DECRQM, colours and DECRQSS, one or several together.
  const RE_RESPUESTA = /^(?:\x1b\[[?>=][\d;]*c|\x1b\[\??\d+;\d+\$y|\x1b\]\d+;(?:\d+;)?rgb:[0-9a-fA-F/]+(?:\x07|\x1b\\)|\x1bP[01]\$r[^\x1b]*\x1b\\)+$/;

  function esRespuestaDeTerminal(data) {
    return RE_RESPUESTA.test(String(data || ''));
  }

  const api = { silenciar, esConsultaOsc, esRespuestaDeTerminal, CSI_CONSULTAS, DCS_CONSULTAS, OSC_COLORES };
  global.TerminalConsultas = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
