// JARVIS — window.TerminalAttach: terminals connect two at a time. Opening a project with nine of them
// parsed nine screens of thousands of lines at once and froze the page for seconds. A turn ends when the first
// data arrives, the socket closes, the tile goes away or time is up: the queue never gets stuck.
//   pedir(id, fn) · listo(id) · cancelar(id) · estado() · entrada (what is typed meanwhile)
(function (global) {
  'use strict';

  const CONCURRENCIA = 2;
  const TIMEOUT_SLOT_MS = 6000;

  function crearCola(opts) {
    const conc = (opts && Number.isFinite(opts.concurrencia) && opts.concurrencia > 0)
      ? opts.concurrencia : CONCURRENCIA;
    const tmo = (opts && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0)
      ? opts.timeoutMs : TIMEOUT_SLOT_MS;
    const espera = [];           // [{id, fn}], first come first served
    const activos = new Map();   // id → timer
    let usada = false, hechos = 0;      // for the progress shown after an update

    function _despachar() {
      while (activos.size < conc && espera.length) {
        const { id, fn } = espera.shift();
        activos.set(id, setTimeout(() => listo(id), tmo));
        try { fn(); } catch (_) { listo(id); }
      }
    }

    /** Asking again (a reconnection) takes the place of what `id` had. */
    function pedir(id, fn) {
      usada = true;
      cancelar(id);
      espera.push({ id, fn });
      _despachar();
    }

    function listo(id) {
      const t = activos.get(id);
      if (t === undefined) return;
      clearTimeout(t);
      activos.delete(id);
      hechos++;
      _despachar();
    }

    function cancelar(id) {
      const i = espera.findIndex(e => e.id === id);
      if (i >= 0) espera.splice(i, 1);
      listo(id);
    }

    function estado() { return { pendientes: espera.length, activos: activos.size, usada, hechos }; }

    return { pedir, listo, cancelar, estado };
  }

  // ─── Keys typed before the socket is open ────────────────────────────────────
  // The card is on screen (and takes the focus) a moment before its WebSocket
  // opens, and again while an automatic reconnection waits. What is typed then
  // waits here, in order, one entry per keystroke (joined, an agent would read
  // "text + Enter" as a paste). Old keys expire: nobody wants a line typed a
  // minute ago to run by itself.
  const ENTRADA_VENCE_MS = 30000;
  const ENTRADA_MAX = 64 * 1024;

  function crearEntrada(opts) {
    const o = opts || {};
    const ahora = o.ahora || (() => Date.now());
    const vence = o.venceMs || ENTRADA_VENCE_MS;
    const max = o.max || ENTRADA_MAX;
    const esperan = new Map();      // id → [{data, ts}]
    const cortadas = new Set();     // ids whose card says "disconnected": typing there is not for later
    return {
      /** Keep `data` for when `id` opens. false = not kept (closed for good, or too much). */
      guardar(id, data) {
        if (!data || cortadas.has(id)) return false;
        const l = esperan.get(id) || [];
        if (l.reduce((n, e) => n + e.data.length, 0) + data.length > max) return false;
        l.push({ data, ts: ahora() });
        esperan.set(id, l);
        return true;
      },
      /** What was waiting for `id`, in order; empties it. */
      tomar(id) {
        const l = esperan.get(id) || [];
        esperan.delete(id);
        return l.filter((e) => ahora() - e.ts <= vence).map((e) => e.data);
      },
      cortar(id) { esperan.delete(id); cortadas.add(id); },
      admitir(id) { cortadas.delete(id); },
    };
  }

  const api = { CONCURRENCIA, TIMEOUT_SLOT_MS, crearCola, ENTRADA_VENCE_MS, ENTRADA_MAX, crearEntrada };
  const _cola = crearCola();
  api.pedir = (id, fn) => _cola.pedir(id, fn);
  api.listo = (id) => _cola.listo(id);
  api.cancelar = (id) => _cola.cancelar(id);
  api.estado = () => _cola.estado();
  api.entrada = crearEntrada();

  global.TerminalAttach = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
