// JARVIS — the one way to open a file from anywhere: a link in a terminal, «Cambios»,
// the search, an agent's message. It loads with the page; the rest of «Archivos» and the
// editor come the first time they are used.
(function (global) {
  'use strict';

  /** `ruta`: relative to the project, or absolute inside it. → false if it is outside. */
  global.JarvisAbrirArchivo = (ruta, linea, col) => {
    const rel = global.JarvisAbrirRapido?.normalizarRuta?.(ruta, global.JarvisProyecto?.()?.ruta || '');
    if (!rel) {
      const s = 'Ese archivo está fuera del proyecto';
      global.toast?.(global.JarvisI18n?.t?.(s) ?? s, 'info');
      return false;
    }
    global.JarvisDock?.open?.('files');
    global.JarvisEditor?.abrir?.(rel, { linea, col });
    return true;
  };
})(window);
