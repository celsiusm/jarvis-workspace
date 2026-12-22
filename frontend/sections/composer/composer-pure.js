// JARVIS — what the entry box decides, without a DOM (used by composer.js).
(function (global) {
  'use strict';

  /** What is being completed at the caret: «@file» anywhere after a space, «/command»
   *  only as the first thing written. → { tipo, q, desde } or null. */
  function disparador(texto, pos) {
    const antes = String(texto || '').slice(0, pos);
    const c = /^\/([^\s/]*)$/.exec(antes);
    if (c) return { tipo: 'comando', q: c[1], desde: 0 };
    const m = /(^|\s)@([^\s@]*)$/.exec(antes);
    return m ? { tipo: 'mencion', q: m[2], desde: pos - m[2].length - 1 } : null;
  }

  /** ↑/↓ over what was sent before. `i` is where you are (lista.length = your own text).
   *  Moves only when the box is empty or still shows, untouched, what ↑ brought.
   *  → { i, texto } or null (the key belongs to the caret). */
  function pasoHistorial(tecla, { lista, i, texto }) {
    const n = (lista || []).length;
    const en = i == null || i > n ? n : i;
    if (!n || (en === n ? texto !== '' : texto !== lista[en])) return null;
    if (tecla === 'ArrowUp') return en > 0 ? { i: en - 1, texto: lista[en - 1] } : null;
    if (tecla === 'ArrowDown') return en < n ? { i: en + 1, texto: en + 1 < n ? lista[en + 1] : '' } : null;
    return null;
  }

  /** What the button at the right does now. */
  function accion({ texto, adjuntos = 0, trabajando = false, bloqueado = false, puedeVacio = false }) {
    const hay = !!String(texto || '').trim() || adjuntos > 0;
    if (trabajando && !hay) return 'frenar';
    if (bloqueado || (!hay && !puedeVacio)) return 'nada';
    return trabajando ? 'encolar' : 'enviar';
  }

  /** A paste this long is a document, not something you read in a box. */
  const esPegadoLargo = (t) => t.length > 6000 || (t.match(/\n/g) || []).length > 100;

  /** Height of the text: its content, between one line and `max` lines. */
  function alto(contenido, linea, max) {
    const tope = Math.round(linea * max);
    return { px: Math.min(Math.max(contenido, linea), tope), scroll: contenido > tope + 1 };
  }

  /** ↑/↓ in a list that wraps; null = that key doesn't move it. */
  function mover(i, tecla, total) {
    if (!total) return null;
    if (tecla === 'ArrowDown') return (i + 1) % total;
    if (tecla === 'ArrowUp') return (i - 1 + total) % total;
    return null;
  }

  /** «1»–«9» → index of that option, or null. */
  const numero = (tecla, total) => (/^[1-9]$/.test(tecla) && Number(tecla) <= total ? Number(tecla) - 1 : null);

  // Drafts: one object { place: { t: text, a: attachments, ts } }, the 40 newest places.
  const MAX_LUGARES = 40;
  function guardarBorrador(todos, lugar, { texto, adjuntos = [] }, ts) {
    const out = { ...(todos && typeof todos === 'object' ? todos : {}) };
    delete out[lugar];
    if (texto || adjuntos.length) out[lugar] = { t: texto, ts, ...(adjuntos.length ? { a: adjuntos } : {}) };
    const claves = Object.keys(out);
    if (claves.length <= MAX_LUGARES) return out;
    claves.sort((x, y) => (out[y].ts || 0) - (out[x].ts || 0));
    return Object.fromEntries(claves.slice(0, MAX_LUGARES).map((k) => [k, out[k]]));
  }
  function leerBorrador(todos, lugar) {
    const b = todos && typeof todos === 'object' ? todos[lugar] : null;
    return { texto: b && typeof b.t === 'string' ? b.t : '', adjuntos: b && Array.isArray(b.a) ? b.a : [] };
  }

  /** Which option starts highlighted: the first one that doesn't ask you to write. */
  function opcionInicial(opciones) {
    const i = (opciones || []).findIndex((o) => !o.pideTexto);
    return i < 0 ? 0 : i;
  }

  const pure = { disparador, pasoHistorial, accion, esPegadoLargo, alto, mover, numero, guardarBorrador, leerBorrador, opcionInicial, MAX_LUGARES };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  else global.JarvisComposerPure = pure;
})(typeof window !== 'undefined' ? window : globalThis);
