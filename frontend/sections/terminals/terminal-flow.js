// JARVIS — when what arrives from a terminal is painted, thrown away or waited for. Pure: the socket is in
// terminal.js, and the wheel in terminal-raton.js.
//
// Why there is flow control: xterm 5.3 keeps up to 50 MB waiting to be parsed and then THROWS DATA AWAY, and a
// hidden page parses once a second or less while the messages keep coming at full speed. Half an escape
// sequence breaks the screen until it is asked for again. So the page confirms what is already parsed, and the
// server stops reading when about 1 MB is unconfirmed.
(function (global) {
  'use strict';

  const UMBRAL_ACK = 65536;

  /** Counts what was parsed on ONE connection: 0 until there is enough to be worth confirming. */
  function crearContadorAck(umbral) {
    const u = (Number.isFinite(umbral) && umbral > 0) ? umbral : UMBRAL_ACK;
    let acumulado = 0;
    return {
      procesado(n) {
        if (!Number.isFinite(n) || n <= 0) return 0;
        acumulado += n;
        if (acumulado < u) return 0;
        const total = acumulado;
        acumulado = 0;
        return total;
      },
    };
  }

  // Output this soon after a key is its echo: it doesn't wait for the frame.
  const VENTANA_ECO_MS = 180;

  /** true = paint now, false = with the next frame. Now: the echo of a key, or a lot waiting. Never on a hidden
   *  page: its frozen frames are what keeps xterm's queue small. */
  function decidirDrenado({ inbufN, flushSize, visible, msDesdeInput, ventanaEcoMs }) {
    if (!visible) return false;
    if (inbufN >= flushSize) return true;
    const v = Number.isFinite(ventanaEcoMs) ? ventanaEcoMs : VENTANA_ECO_MS;
    return Number.isFinite(msDesdeInput) && msDesdeInput >= 0 && msDesdeInput < v;
  }

  // ── The wheel ──
  const FACTOR_RUEDA = 3;
  const FACTOR_RUEDA_TURBO = 15;   // with Alt
  /** Lines to scroll, with fractions: the caller adds them up, so a touchpad loses nothing.
   *  deltaMode: 0 = pixels, 1 = lines, 2 = pages. */
  function lineasDeRueda({ deltaY, deltaMode, rows, turbo }) {
    if (!Number.isFinite(deltaY)) return 0;
    const base = deltaMode === 1 ? deltaY
               : deltaMode === 2 ? deltaY * rows
               : deltaY / 18;
    return base * (turbo ? FACTOR_RUEDA_TURBO : FACTOR_RUEDA);
  }

  // ── The socket closed: what now? ──
  const CODIGO_DESPLAZADO = 4010;    // another window took it: trying again would be a fight
  const CODIGO_TERMINADA = 4404;     // its session is over: there is nothing to come back to
  /** 'nada' (on purpose, or the page is about to reload) | 'desplazado' | 'terminada' | 'programar' | 'overlay'. */
  function decidirReintento({ cerrando, codigo, recargando, autoIntento, maxAuto }) {
    if (cerrando) return 'nada';
    if (codigo === CODIGO_DESPLAZADO) return 'desplazado';
    if (codigo === CODIGO_TERMINADA) return 'terminada';
    if (recargando) return 'nada';
    const max = Number.isFinite(maxAuto) ? maxAuto : 3;
    return ((autoIntento | 0) < max) ? 'programar' : 'overlay';
  }

  // ── Whose is the wheel? ──
  // A program at full screen that doesn't seem to want the mouse may be one whose modes were lost when the page
  // attached: its scroll would be dead. Asking tmux for the screen again brings them back; not more than once in a while,
  // because `less` really doesn't want it.
  const HEAL_RUEDA_MS = 10000;

  function decidirRuedaAlt({ mouseActivo, wsAbierto, observador, msDesdeHeal }) {
    if (mouseActivo) return 'app';
    if (observador || !wsAbierto) return 'nada';
    return (msDesdeHeal >= HEAL_RUEDA_MS) ? 'heal' : 'nada';
  }

  /** 'app' | 'xterm' (our scrollback) | 'heal' | 'nada'. A program that has the mouse gets the wheel also on the
   *  normal screen (Grok). */
  function decidirDestinoRueda({ alt, mouseActivo, wsAbierto, observador, msDesdeHeal }) {
    if (mouseActivo) return 'app';
    if (!alt) return 'xterm';
    return decidirRuedaAlt({ mouseActivo: false, wsAbierto, observador, msDesdeHeal });
  }

  // ── A CLI that draws by differences on the NORMAL screen (Grok) ──
  // After a change of size xterm wraps the lines again and the CLI, which only writes what changed, never covers the
  // pieces. Its screen has to be asked for. (On the alternate screen nothing is wrapped; in a shell it is what one wants.)
  const SPARSE_SANEAR_MS = 280;

  function marcarPintorTui(prev, chunk) {
    const s = typeof chunk === 'string' ? chunk : '';
    return {
      vioSync2026: !!(prev && prev.vioSync2026) || s.includes('\x1b[?2026h'),
      vioAltScreen: !!(prev && prev.vioAltScreen) || s.includes('\x1b[?1049h'),
    };
  }

  function debeSanearSparsePrimary({ alt, vioSync2026, vioAltScreen, observador, wsAbierto }) {
    if (observador || !wsAbierto) return false;
    if (alt || vioAltScreen) return false;
    return !!vioSync2026;
  }

  // ── A hidden page ──
  // Its frames are frozen, so what arrives piles up, and parsing minutes of it on coming back froze the app for
  // seconds. Over this, it is thrown away and the screen asked for when the page is seen again.
  const CAP_BACKLOG_OCULTO = 512 * 1024;

  // (never for an observer: the server ignores its requests and it would stay blank)
  function decidirBacklogOculto({ visible, inbufN, seedPendiente, cap, observador }) {
    if (visible || observador) return 'acumular';
    if (seedPendiente) return 'descartar';
    const c = (Number.isFinite(cap) && cap > 0) ? cap : CAP_BACKLOG_OCULTO;
    return (inbufN > c) ? 'descartar' : 'acumular';
  }

  // ── Never half a redraw ──
  // A CLI wraps each redraw in marks: «synchronized output» (?2026h … l), or it hides the cursor and shows it
  // at the end (?25l … h). xterm 5.3 ignores the first ones, and painting between them shows black bands or a cursor that
  // blinks. So what is open is kept until it closes; the caller has limits for the ones that never do.
  const MARCA_SYNC_H = '\x1b[?2026h';
  const MARCA_SYNC_L = '\x1b[?2026l';
  const MARCA_HIDE = '\x1b[?25l';
  const MARCA_SHOW = '\x1b[?25h';
  const _MARCAS = [MARCA_SYNC_H, MARCA_SYNC_L, MARCA_HIDE, MARCA_SHOW];
  const _PREFIJO_MAX = MARCA_SYNC_H.length - 1;

  /** Where the redraw that is still open starts, or -1. */
  function _aperturaSinCierre(buf, abre, cierra) {
    const ultimoCierre = buf.lastIndexOf(cierra);
    return buf.indexOf(abre, ultimoCierre === -1 ? 0 : ultimoCierre + 1);
  }

  /** {listo: to paint now, resto: to keep}. `forzar`: it waited enough. */
  function cortarFrameSync(buf, opts) {
    if (typeof buf !== 'string' || buf === '') return { listo: buf || '', resto: '' };
    if (opts && opts.forzar) return { listo: buf, resto: '' };
    const abierto2026 = _aperturaSinCierre(buf, MARCA_SYNC_H, MARCA_SYNC_L);
    const abiertoCursor = _aperturaSinCierre(buf, MARCA_HIDE, MARCA_SHOW);
    let corte = abierto2026;
    if (abiertoCursor !== -1 && (corte === -1 || abiertoCursor < corte)) corte = abiertoCursor;
    if (corte !== -1) return { listo: buf.slice(0, corte), resto: buf.slice(corte) };
    // A mark cut in two by the network: the next piece says which one it was.
    const maxCola = Math.min(_PREFIJO_MAX, buf.length);
    for (let k = maxCola; k >= 1; k--) {
      const cola = buf.slice(buf.length - k);
      if (_MARCAS.some(m => m.length > k && m.startsWith(cola))) {
        return { listo: buf.slice(0, buf.length - k), resto: cola };
      }
    }
    return { listo: buf, resto: '' };
  }

  const api = { UMBRAL_ACK, VENTANA_ECO_MS, FACTOR_RUEDA, FACTOR_RUEDA_TURBO,
                CODIGO_DESPLAZADO, CODIGO_TERMINADA,
                MARCA_SYNC_H, MARCA_SYNC_L, HEAL_RUEDA_MS,
                MARCA_HIDE, MARCA_SHOW, CAP_BACKLOG_OCULTO,
                crearContadorAck, decidirDrenado, lineasDeRueda,
                decidirReintento, decidirRuedaAlt, decidirDestinoRueda,
                SPARSE_SANEAR_MS, marcarPintorTui, debeSanearSparsePrimary,
                cortarFrameSync, decidirBacklogOculto };
  global.TerminalFlow = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
