// JARVIS — the face of an agent: a soft shape in its colour with two eyes. Always still: what
// the agent is doing is said by the mark next to it (P.estado), never by its face.
// Pure UMD: svg() returns a string (the sidebar and the search use it too).
(function (global) {
  'use strict';

  const COLORES = ['azul', 'turquesa', 'verde', 'ambar', 'naranja', 'rojo', 'marron', 'gris'];
  const nombre = (c) => ({ ambar: 'ámbar', marron: 'marrón' }[c] || c);      // as a screen reader says it
  // Still drawn for whoever has them (their tokens stay in tokens.css); no longer offered.
  const VIEJOS = { violeta: 'azul', rosa: 'rojo', amarillo: 'ambar', grafito: 'gris' };

  // Agents saved without a colour always get the same one.
  function colorDe(a) {
    const c = a && a.color;
    if (COLORES.includes(c)) return c;
    return VIEJOS[c] || COLORES[Math.abs(Number(a && a.id) || 0) % COLORES.length];
  }

  function svg(a, opts) {
    const s = (opts && opts.size) || 18;
    return `<svg class="ag-av c-${colorDe(a)}" width="${s}" height="${s}" viewBox="0 0 20 20" aria-hidden="true">`
      + '<rect class="ag-piel" x="1" y="1" width="18" height="18" rx="7.5"/>'
      + '<rect class="ag-ojo" x="6" y="7" width="2.4" height="5" rx="1.2"/><rect class="ag-ojo" x="11.6" y="7" width="2.4" height="5" rx="1.2"/></svg>';
  }

  const api = { COLORES, nombre, colorDe, svg };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.JarvisAgentesAvatar = api;
})(typeof window !== 'undefined' ? window : globalThis);
