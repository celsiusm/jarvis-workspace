// JARVIS — the key you press in a shell shows at once, without waiting for it to come back from
// the server. Only shells: a CLI redraws its screen from where IT believes the cursor is, and
// writing on it would break it.
//
// What comes back is compared with what was painted:
//  · the same character: it is already there, skip it;
//  · anything else (the shell redraws its line with RELATIVE moves when you go through the history
//    or edit in the middle): first erase what was painted and not confirmed, or every redraw
//    would land one column off;
//  · nothing in `esperaMs`: a password. Erase it and stop painting until something comes back.
//    The usual prompts of secrets don't even start.
// `crearEcoLocal` keeps the accounts (pure); `montar` wires it to a terminal.
(function (global) {
  'use strict';

  function esCharImprimible(ch) {
    if (typeof ch !== 'string' || ch.length !== 1) return false;
    const code = ch.charCodeAt(0);
    // Out: control, halves of a surrogate pair, and combining marks.
    if (code < 0x20) return false;
    if (code >= 0x7f && code <= 0x9f) return false;
    if (code >= 0xd800 && code <= 0xdfff) return false;
    if (code >= 0x0300 && code <= 0x036f) return false;
    return true;
  }

  // Text before the cursor that asks for a secret. Wide on purpose: a wrong yes is a key that
  // waits for the server; a wrong no shows a password for a moment.
  const RE_SECRETO = new RegExp(
    '\\b(?:password|passwd|passphrase|passcode|contrase[ñn]a|clave|frase|secret|token|key|credencial(?:es)?|credentials?|' +
    'pin|otp|cvv|verification code|c[oó]digo)\\b[^\\n]{0,80}[:：?]\\s*$', 'i');
  function esPromptSecreto(textoAntesDelCursor) {
    return typeof textoAntesDelCursor === 'string' && RE_SECRETO.test(textoAntesDelCursor);
  }

  /** Is it safe to paint a key NOW? Not over a program that has the screen or the mouse, not
   *  while there is output still to paint (`inbufN`: the key would go before it), nor at the edge of the
   *  row or in the middle of the line (the shell inserts, we would overwrite). */
  function puedePredecir({ alt, mouse, inbufN, cursorX, cols, textoLinea } = {}) {
    if (alt) return false;
    if (mouse) return false;
    if (inbufN > 0) return false;
    if (Number.isFinite(cols) && Number.isFinite(cursorX) && cursorX >= cols - 1) return false;
    const txt = typeof textoLinea === 'string' ? textoLinea : '';
    const cx = Number.isFinite(cursorX) ? cursorX : txt.length;
    if (txt.replace(/\s+$/, '').length > cx) return false;
    if (esPromptSecreto(txt.slice(0, cx))) return false;
    return true;
  }

  function crearEcoLocal(opts) {
    const o = opts || {};
    const maxPendientes = Number.isFinite(o.maxPendientes) ? o.maxPendientes : 16;
    // Without an answer in this time there is no echo. A slow one costs a blink, never wrong text.
    const esperaMs = Number.isFinite(o.esperaMs) ? o.esperaMs : 300;
    // {ch, pintado, t}: pintado = false is a probe, noted while suspended to find out that the echo is back.
    let pendientes = [];
    let suspendido = false;

    /** true = paint it. */
    function predecir(ch, ahora) {
      if (pendientes.length >= maxPendientes) return false;
      if (!esCharImprimible(ch)) return false;
      const t = Number.isFinite(ahora) ? ahora : 0;
      if (suspendido) { pendientes.push({ ch, pintado: false, t }); return false; }
      pendientes.push({ ch, pintado: true, t });
      return true;
    }

    /** Output of the server against what is pending: `salida` = what is left to write (without the
     *  characters already painted, `saltear`), after erasing `undo` of them. */
    function conciliar(data) {
      if (pendientes.length === 0) return { saltear: 0, undo: 0, salida: data };
      let i = 0;
      let confirmo = false;
      let salida = '';
      let saltear = 0;
      while (pendientes.length > 0 && i < data.length && data[i] === pendientes[0].ch) {
        const p = pendientes.shift();
        confirmo = true;
        if (p.pintado) saltear++; else salida += data[i];
        i++;
      }
      if (confirmo) suspendido = false;
      let undo = 0;
      if (pendientes.length > 0 && i < data.length) {
        for (const p of pendientes) if (p.pintado) undo++;
        pendientes = [];
      }
      // (nothing left of `data` and still some pending: the echo comes in pieces)
      salida += data.slice(i);
      return { saltear, undo, salida };
    }

    /** Forgets everything pending; returns how many are painted. */
    function flush() {
      let n = 0;
      for (const p of pendientes) if (p.pintado) n++;
      pendientes = [];
      return n;
    }

    /** The oldest one waited too long: how many to erase, and it stops painting. 0 = nothing to do. */
    function vencer(ahora) {
      if (pendientes.length === 0) return 0;
      if (!(ahora - pendientes[0].t >= esperaMs)) return 0;
      let n = 0;
      for (const p of pendientes) if (p.pintado) n++;
      pendientes = [];
      suspendido = true;
      return n;
    }

    return {
      predecir,
      conciliar,
      flush,
      vencer,
      esperaMs,
      pendientesN() { return pendientes.length; },
      pintadosN() { let n = 0; for (const p of pendientes) if (p.pintado) n++; return n; },
      suspendido() { return suspendido; },
    };
  }

  /** On a terminal. `tecla(data)` before sending what was typed; `llega(datos)` → what to write. */
  function montar(inst) {
    const { term } = inst, eco = crearEcoLocal();
    let timer = 0;
    const borrar = (n) => (n > 0 ? `\x1b[${n}D\x1b[K` : '');
    const puede = () => {
      const buf = term.buffer.active, linea = buf.getLine(buf.baseY + buf.cursorY);
      return puedePredecir({
        alt: buf.type === 'alternate', mouse: term.modes.mouseTrackingMode !== 'none', inbufN: inst.pendiente(),
        // (what was painted a moment ago may not be in the buffer yet: xterm writes later)
        cursorX: buf.cursorX + eco.pintadosN(), cols: term.cols, textoLinea: linea ? linea.translateToString(true) : '' });
    };
    const vencer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (inst.cerrando) return;
        const n = eco.vencer(performance.now());
        if (n) term.write(borrar(n)); else if (eco.pendientesN()) vencer();
      }, eco.esperaMs + 20);
    };
    return {
      tecla(data) {
        if (!esCharImprimible(data)) { const b = borrar(eco.flush()); if (b) term.write(b); return; }   // it will redraw
        if (!puede()) return;
        if (eco.predecir(data, performance.now())) term.write(data);
        vencer();
      },
      llega(datos) { const p = eco.conciliar(datos); return borrar(p.undo) + p.salida; },
    };
  }

  const api = { crearEcoLocal, esCharImprimible, esPromptSecreto, puedePredecir, montar };
  global.TerminalEcoLocal = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
