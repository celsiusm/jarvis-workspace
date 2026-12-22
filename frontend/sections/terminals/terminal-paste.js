// JARVIS — what a paste in a terminal becomes (pure; the listeners: terminal-papel.js).
(function (global) {
  'use strict';

  /** 'texto' | 'archivos' | 'nada'. Text always wins: copying cells of a spreadsheet or a piece of
   *  a web page puts both a picture and the text in the clipboard, and people want the text. */
  function planDePaste({ texto, items } = {}) {
    if (texto) return 'texto';
    return [...(items || [])].some((it) => it && it.kind === 'file') ? 'archivos' : 'nada';
  }

  /** A screenshot in the clipboard has no useful name. */
  function nombrePegado({ nombre, mime, ts } = {}) {
    return nombre || `clipboard-${ts}.${((mime || '').split('/')[1] || 'png').toLowerCase()}`;
  }

  /** What to send if uploading a pasted image fails: an agent can read the clipboard by itself
   *  (Ctrl+V, slow but it works); a shell can't → null. */
  const siFalla = (tipoIa) => (tipoIa === 'manual' ? null : '\x16');

  /** Wrap the text in the paste marks? Only if the program asked for them (ESC[?2004h): a
   *  password prompt, `cat` or `read` would get them as typed keys. `visto`: xterm saw that mode
   *  set or cleared; until then (tmux doesn't repeat it when you attach) assume it is on. */
  function debeEnvolverPaste({ visto, activo } = {}) {
    return visto ? !!activo : true;
  }

  /** Text → what travels. A paste mark INSIDE the text would close the paste early and the rest
   *  would run as typed commands: it goes out. */
  function prepararPaste(texto, envolver) {
    const limpio = String(texto).replace(/\r?\n/g, '\r').replace(/\x1b\[20[01]~/g, '');
    return envolver === false ? limpio : `\x1b[200~${limpio}\x1b[201~`;
  }

  /** Paths of dropped files, ready to paste: a shell needs quotes around the odd ones. */
  function rutasParaPegar(rutas, tipoIa) {
    const comillas = (r) => (tipoIa === 'manual' && /[^\w@%+=:,./-]/.test(r) ? `'${r.replace(/'/g, "'\\''")}'` : r);
    return rutas.map(comillas).join(' ');
  }

  const api = { planDePaste, nombrePegado, siFalla, debeEnvolverPaste, prepararPaste, rutasParaPegar };
  global.TerminalPaste = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
