// JARVIS — window.TerminalRaton: selection and wheel in a terminal (internals of xterm 5.3, vendored).
//
// Whose is the mouse? If the program asked for it (Claude Code, vim, htop, less) it is the program's:
// it draws its own selection and copies by itself (OSC 52). With Shift, or in a shell, the
// selection is xterm's. Asked on every event: programs take it and let it go as they run.
(function (global) {
  'use strict';

  function _seleccion(inst) {
    const { id, term } = inst, sel = term._core._selectionService, raton = term._core.coreMouseService;
    // Programs ask for the mouse again several times a second, and each time xterm turned its
    // selection off and cleared it.
    sel.disable = () => { sel._enabled = false; };
    sel.shouldForceSelection = (ev) => !!ev?.shiftKey || !raton.areMouseEventsActive;
    const enviar = raton.triggerMouseEvent.bind(raton);
    raton.triggerMouseEvent = (ev) => {
      if (ev.button !== 4) return ev.shift ? false : enviar(ev);
      const limpiar = sel.clearSelection;      // the wheel is not typing: the selection stays
      sel.clearSelection = () => {};
      try { return enviar(ev); } finally { sel.clearSelection = limpiar; }
    };
    term.parser.registerOscHandler(52, (data) => {
      const b64 = String(data).split(';').pop();
      if (b64 && b64 !== '?') {
        try { global.TerminalPapel.copioElPrograma(id, new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))); } catch { /* not base64 */ }
      }
      return true;
    });
  }

  function _rueda(inst, on) {
    const { term, container } = inst, F = global.TerminalFlow;
    let ultimo = null, apretado = false, lineas = 0, raf = 0, curada = -Infinity;
    on(container, 'mousemove', (e) => { ultimo = e; });
    on(container, 'mousedown', (e) => { if (e.button === 0) apretado = true; }, { capture: true });
    on(window, 'mouseup', () => { apretado = false; });
    on(container, 'wheel', (e) => {
      if (e._jarvis) return;
      const destino = F.decidirDestinoRueda({
        alt: term.buffer.active.type === 'alternate', mouseActivo: term._core.coreMouseService.areMouseEventsActive,
        wsAbierto: inst.abierta(), observador: ES_OBSERVADOR, msDesdeHeal: performance.now() - curada });
      if (destino === 'nada') return;
      if (destino === 'heal') { curada = performance.now(); inst.resembrar(); return; }
      if (destino === 'app') {
        // One step of the wheel is one line for most programs: send it as many times as we scroll.
        for (let i = 1; i < F.FACTOR_RUEDA; i++) {
          const copia = new WheelEvent('wheel', e);
          copia._jarvis = true;
          e.target.dispatchEvent(copia);
        }
        return;
      }
      // Ours: tmux has the mouse on and would go into its copy mode without a word.
      e.preventDefault();
      e.stopPropagation();
      lineas += F.lineasDeRueda({ deltaY: e.deltaY, deltaMode: e.deltaMode, rows: term.rows, turbo: e.altKey });
      raf ||= requestAnimationFrame(() => {
        raf = 0;
        const n = Math.trunc(lineas);
        if (!n) return;
        lineas -= n;                                   // a touchpad moves by fractions
        term.scrollLines(n);
        if (apretado && ultimo) term._core._selectionService._handleMouseMove(ultimo);      // the selection follows
      });
    }, { passive: false, capture: true });
  }

  global.TerminalRaton = { montar(inst, on) { _seleccion(inst); _rueda(inst, on); } };
})(window);
