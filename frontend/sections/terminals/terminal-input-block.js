'use strict';
// JARVIS — window.TerminalInputBlock: what you have written at the prompt, found in the rows of the screen
// (Ctrl+A in terminal-teclas.js). Pure.
//   lineas = [{text, isWrapped}] · cursorRow = the row of the cursor · tipo = 'manual' for a shell
// The cursor is always inside the prompt, so it is looked for from there: up to its sign (❯ › >), down
// while the lines go on.
const PROMPT_RE = /^\s*[❯›>](?:\s|$)/;
// The frame of a CLI (┃ is the left edge of OpenCode)
const BORDE_RE = /^\s*[─╭╰│╮╯═┃]/;
const MAX_SCAN = 40;

function detectarBloqueInput(lineas, cursorRow, tipo) {
  if (!Array.isArray(lineas) || lineas.length === 0) return null;
  const last = lineas.length - 1;
  const cur = Math.max(0, Math.min(cursorRow, last));

  let start = cur;
  while (start > 0 && lineas[start].isWrapped) start--;

  if (tipo === 'manual') {
    let end = cur;
    while (end < last && lineas[end + 1].isWrapped) end++;
    return { start, end };
  }

  // Up to the row with the sign. A frame on the way = we left the prompt.
  if (!PROMPT_RE.test(lineas[start].text)) {
    for (let r = start - 1, n = 0; r >= 0 && n < MAX_SCAN; r--, n++) {
      const t = lineas[r].text;
      if (BORDE_RE.test(t)) break;
      if (PROMPT_RE.test(t)) {
        // An agent quotes with «>» too: it is the prompt only if every row down to here is its continuation.
        let contiguo = true;
        for (let k = r + 1; k <= start; k++) {
          if (!(lineas[k].isWrapped || /^\s{2}\S/.test(lineas[k].text))) { contiguo = false; break; }
        }
        if (contiguo) start = r;
        break;
      }
    }
  }

  // Down: wrapped rows, and the new lines of the same message (two spaces in Claude Code).
  let end = cur;
  for (let r = cur + 1; r <= last; r++) {
    const t = lineas[r].text;
    if (BORDE_RE.test(t)) break;
    if (lineas[r].isWrapped || /^\s{2}\S/.test(t)) { end = r; continue; }
    break;
  }
  return { start, end };
}

/** Its text, without the sign, the indentation nor the cuts of the screen. */
function extraerTextoInput(lineas, bloque, tipo) {
  if (!bloque) return '';
  const partes = [];
  for (let r = bloque.start; r <= bloque.end; r++) {
    let t = lineas[r].text;
    if (r === bloque.start) {
      t = tipo === 'manual'
        ? t.replace(/^.*?[$#]\s/, '')
        : t.replace(PROMPT_RE, '');
    } else if (!lineas[r].isWrapped) {
      t = t.replace(/^\s{2}/, '');
    }
    if (lineas[r].isWrapped && partes.length) partes[partes.length - 1] += t;
    else partes.push(t);
  }
  return partes.join('\n').replace(/\s+$/, '');
}

const TerminalInputBlock = { detectarBloqueInput, extraerTextoInput };
if (typeof module !== 'undefined' && module.exports) module.exports = TerminalInputBlock;
if (typeof window !== 'undefined') window.TerminalInputBlock = TerminalInputBlock;
