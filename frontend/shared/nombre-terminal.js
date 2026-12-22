'use strict';
/* ═══════════════════════════════════════════════════════════════
   JARVIS — how a terminal is named everywhere (cards, sidebar, inbox,
   palette). The person's name for it goes FIRST («Frontend»); what it is
   doing right now is the detail next to it. The CLI's own window title is
   only used as the detail, and only when it says something: «Claude Code»,
   the shell prompt or the folder path say nothing.
═══════════════════════════════════════════════════════════════ */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JarvisNombreTerminal = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const GENERICOS = /^(claude( code)?|codex( cli)?|opencode|open code|qwen( code)?|gemini( cli)?|antigravity|grok( cli)?|cursor( agent)?|agent|pi|bash|zsh|sh|fish|tmux|terminal|node|python3?|ready|new session|untitled)$/i;

  /** The live title without spinners/decoration, or '' when it says nothing. */
  function limpiarTitulo(titulo) {
    const t = String(titulo || '').replace(/^[^\p{L}\p{N}/~.¿¡"'«(\[]+/u, '').replace(/\s+/g, ' ').trim();
    if (!t || GENERICOS.test(t)) return '';
    if (/^[^\s@]+@[^\s:]+(:.*)?$/.test(t)) return '';        // user@host:~/path
    if (/^(~|\.{0,2}\/|[A-Za-z]:\\)[^\s]*$/.test(t)) return '';  // a bare path
    return t;
  }

  /** {principal, detalle} for a terminal row {nombre, titulo, tarea}. */
  function partes(t) {
    const nombre = String((t && t.nombre) || '').trim();
    const vivo = limpiarTitulo(t && t.titulo);
    const tarea = String((t && t.tarea) || '').replace(/\s+/g, ' ').trim();
    const detalle = vivo || tarea;
    // A terminal named after its task («Agregá un carrito») doesn't repeat it.
    const repite = detalle.toLowerCase().startsWith(nombre.toLowerCase());
    return { principal: nombre || detalle || 'Terminal', detalle: nombre && !repite ? detalle : '' };
  }

  return { partes, limpiarTitulo };
});
