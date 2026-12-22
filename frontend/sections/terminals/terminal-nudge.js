'use strict';
// JARVIS — window.TerminalNudge: Claude Code at full screen sometimes doesn't draw its conversation
// again (idle, after a change of size, or after attaching): only the strip below is there and the rest is
// blank. It is blank in the program too, so painting again here gives nothing back. What does is
// the wheel, so we send it: one step up and one down, as a real one would go. Only to a program at full screen that has the
// mouse, and only when the screen shows that hole; a program that is fine just draws itself once more.
(function (global) {

  const FRACCION_HUECO = 0.4;    // of the screen
  const COOLDOWN_MS = 3000;
  const MIN_FILAS = 8;

  /** A run of empty rows over 40 % of the screen WITH something below it (an empty terminal has
   *  nothing below). */
  function firmaTranscriptVacio(filas) {
    if (!filas || !filas.length || filas.length < MIN_FILAS) return false;
    let mejorRun = 0, finMejor = -1, run = 0;
    for (let i = 0; i < filas.length; i++) {
      const vacia = !filas[i] || !String(filas[i]).trim();
      if (vacia) {
        run++;
        if (run > mejorRun) { mejorRun = run; finMejor = i; }
      } else {
        run = 0;
      }
    }
    if (mejorRun < Math.ceil(filas.length * FRACCION_HUECO)) return false;
    for (let i = finMejor + 1; i < filas.length; i++) {
      if (filas[i] && String(filas[i]).trim()) return true;
    }
    return false;
  }

  function debeNudgear(s) {
    if (!s) return false;
    if (!s.alt || !s.mouse || !s.firma) return false;
    if (s.msDesdeNudge != null && s.msDesdeNudge <= COOLDOWN_MS) return false;
    return true;
  }

  /** The two steps, as xterm builds a real one (action 0 = up), at the middle of the screen. */
  function eventosRueda(cols, rows) {
    const col = Math.max(0, Math.floor((cols || 2) / 2) - 1);
    const row = Math.max(0, Math.floor((rows || 2) / 2) - 1);
    const base = { col, row, x: 0, y: 0, ctrl: false, alt: false, shift: false, button: 4 };
    return [
      Object.assign({}, base, { action: 0 }),
      Object.assign({}, base, { action: 1 }),
    ];
  }

  /** It also happens without a change of size, so somebody looks every 2.5 s. If the hole stays:
   *  first ask tmux for its screen ('seed': the mistake could be ours), then the wheel ('rueda'), then give up
   *  until it is seen fine again. */
  function vigilanteTick(prev, firma) {
    const fase = (prev && typeof prev.fase === 'string') ? prev.fase : 'idle';
    const consec = (prev && typeof prev.consec === 'number') ? prev.consec : 0;
    if (!firma) return { fase: 'idle', consec: 0, accion: null };
    const n = consec + 1;
    if (fase === 'idle') {
      if (n >= 2) return { fase: 'seed', consec: n, accion: 'seed' };
      return { fase: 'idle', consec: n, accion: null };
    }
    if (fase === 'seed')   return { fase: 'rueda', consec: n, accion: 'rueda' };
    if (fase === 'rueda')  return { fase: 'rendido', consec: n, accion: 'rendido' };
    return { fase: 'rendido', consec: n, accion: null };
  }

  // ── On the terminals ─────────────────────────────────────────────
  /** {alt, mouse, firma} of the screen of `inst`. */
  function _mirar({ term, container }) {
    const buf = term.buffer.active, alt = buf.type === 'alternate', mouse = term._core.coreMouseService.areMouseEventsActive;
    if (!alt || !mouse || container.offsetParent === null) return { alt, mouse, firma: false };
    const filas = [];
    for (let i = 0; i < term.rows; i++) filas.push(buf.getLine(buf.viewportY + i)?.translateToString(true) || '');
    return { alt, mouse, firma: firmaTranscriptVacio(filas) };
  }
  function _rueda(inst) {
    const raton = inst.term._core.coreMouseService, [sube, baja] = eventosRueda(inst.term.cols, inst.term.rows);
    inst.empujon = performance.now();
    raton.triggerMouseEvent(sube);
    setTimeout(() => { if (!inst.cerrando) raton.triggerMouseEvent(baja); }, 90);
  }
  /** After a change of size, once the program had time to draw. */
  function trasResize(inst, segunda = false) {
    clearTimeout(inst.t.empujon);
    inst.t.empujon = setTimeout(() => {
      if (ES_OBSERVADOR || inst.cerrando) return;
      const v = _mirar(inst), hace = inst.empujon ? performance.now() - inst.empujon : null;
      if (!global.TerminalLayout?.isInteracting?.() && debeNudgear({ ...v, msDesdeNudge: hace })) _rueda(inst);
      else if (v.alt && v.mouse && !segunda) trasResize(inst, true);
    }, segunda ? 750 : 650);
  }
  if (typeof document !== 'undefined') setInterval(() => {
    if (ES_OBSERVADOR || document.visibilityState !== 'visible' || global.TerminalLayout?.isInteracting?.()) return;
    for (const inst of global.terminalesXterm.values()) {
      if (inst.cerrando) continue;
      inst.vigila = vigilanteTick(inst.vigila, _mirar(inst).firma);
      if (inst.vigila.accion === 'seed') inst.mandar({ type: 'refresh' });
      else if (inst.vigila.accion === 'rueda') _rueda(inst);
    }
  }, 2500);

  const api = { FRACCION_HUECO, COOLDOWN_MS, firmaTranscriptVacio, debeNudgear, eventosRueda, vigilanteTick, trasResize };
  global.TerminalNudge = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
