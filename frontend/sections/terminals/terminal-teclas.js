// JARVIS — window.TerminalTeclas: the keys a terminal takes before the program does.
//   Ctrl+C  copies if something is selected; if not, it interrupts      Ctrl+V  pastes
//   Ctrl+Shift+C / V  the same where a program uses those               Shift+Enter  a new line
//   Ctrl+A  selects what you wrote at the prompt, like in any text box: then Ctrl+C copies it,
//           Backspace or Delete clears it, Esc lets it go (terminal-input-block.js finds it)
(function (global) {
  'use strict';
  const MODIFICADORES = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph']);
  // Empties the prompt line by line: to the end, delete to the start, join with the one above.
  // Nothing happens if it is empty and it never interrupts an agent (Ctrl+C and Esc Esc would).
  const VACIAR = '\x05\x15\x7f'.repeat(20);

  /** What is written at the prompt, selected; returns its clean text or null. */
  function _seleccionarEntrada({ term, tipoIa }) {
    const buf = term.buffer.active, cur = buf.baseY + buf.cursorY;
    const desde = Math.max(0, cur - 60), hasta = Math.min(buf.length - 1, cur + 30), filas = [];
    for (let r = desde; r <= hasta; r++) {
      const l = buf.getLine(r);
      // Untrimmed when the next row goes on: the space at the edge is part of the line.
      filas.push({ text: l ? l.translateToString(!buf.getLine(r + 1)?.isWrapped) : '', isWrapped: !!l?.isWrapped });
    }
    // A CLI shows a grey suggestion after the cursor: it is not something you wrote. (The cell of
    // the cursor itself is painted in reverse: its colour tells nothing.)
    if (tipoIa !== 'manual') {
      const l = buf.getLine(cur);
      const gris = (c) => !!c && c.getChars().trim() !== '' && (c.isDim() || (c.isFgPalette() && (c.getFgColor() >= 232 || c.getFgColor() === 8)));
      if (l && [0, 1, 2].some((k) => gris(l.getCell(buf.cursorX + k)))) {
        filas[cur - desde].text = l.translateToString(true, 0, buf.cursorX);
        for (let r = cur + 1 - desde; filas[r]?.isWrapped; r++) filas[r] = { text: '', isWrapped: false };
      }
    }
    const IB = global.TerminalInputBlock, bloque = IB.detectarBloqueInput(filas, cur - desde, tipoIa);
    const texto = bloque && IB.extraerTextoInput(filas, bloque, tipoIa);
    if (!texto) return null;
    term.selectLines(desde + bloque.start, desde + bloque.end);
    return texto;
  }

  function montar(inst) {
    const { id, term } = inst;
    let entrada = null;                      // text of a selection made with Ctrl+A
    term.onSelectionChange(() => { entrada = null; });

    term.attachCustomKeyEventHandler((e) => {
      if (global._jarvisHandleControlKey?.(e)) return false;
      if (e.type !== 'keydown') return true;
      // xterm takes any key as input and clears the selection: a modifier alone is not one.
      if (MODIFICADORES.has(e.key)) return false;
      const nuestra = () => { e.preventDefault(); return false; };
      const ctrl = e.ctrlKey && !e.altKey && !e.metaKey, es = (l) => e.code === `Key${l}` || e.key.toUpperCase() === l;

      if (entrada && term.hasSelection()) {
        if (e.key === 'Escape') { term.clearSelection(); return nuestra(); }
        if ((e.key === 'Backspace' || e.key === 'Delete') && !e.altKey && !e.metaKey) {
          term.clearSelection();
          inst.escribir(VACIAR);
          return nuestra();
        }
        if (!(ctrl && (es('C') || es('A')))) term.clearSelection();
      }

      if (ctrl && es('C')) {
        if (entrada) global.TerminalPapel.copiar(entrada);        // it stays selected: copy, then clear
        else if (term.hasSelection()) { global.TerminalPapel.copiar(term.getSelection()); term.clearSelection(); }
        else if (!e.shiftKey) return true;
        return nuestra();
      }
      if (ctrl && es('V')) {
        if (!e.shiftKey) return false;       // not prevented: the browser fires its own «paste»
        global.TerminalPapel.pegarDelPortapapeles(id);
        return nuestra();
      }
      if (ctrl && !e.shiftKey && es('A')) { entrada = _seleccionarEntrada(inst); return nuestra(); }
      if ((e.key === 'Enter' || e.code === 'NumpadEnter') && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.stopPropagation();
        // As if it was pasted: every CLI takes that as a line break and not as «send».
        inst.escribir(inst.tipoIa === 'manual' ? '\x16\x0a' : '\x1b[200~\r\x1b[201~');
        return nuestra();
      }
      return true;
    });
  }
  global.TerminalTeclas = { montar };
})(window);
