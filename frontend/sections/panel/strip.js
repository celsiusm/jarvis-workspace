'use strict';
// Lógica pura del toggle de la franja. La parte DOM/localStorage vive en
// workspace.js (toggleStrip). Acá solo la transición de estado, testeable.
(function (global) {
  // Below this width (CSS px, app scale applied) the full sidebar (248 px)
  // leaves too little for the workspace: it folds to the 52 px rail on its own.
  const ANCHO_ANGOSTO = 720;
  const pure = {
    ANCHO_ANGOSTO,
    nextStripHidden(current, action) {
      if (action === 'toggle') return !current;
      if (action === 'show')   return false;
      if (action === 'hide')   return true;
      return current;
    },
    /** Is the sidebar a rail right now? `guardada` = the saved Ctrl+B choice;
     *  `expandidaAngosto` = Ctrl+B pressed while narrow (for the moment only). */
    railEfectivo(guardada, anchoCss, expandidaAngosto) {
      const angosto = Number.isFinite(anchoCss) && anchoCss < ANCHO_ANGOSTO;
      if (angosto) return !expandidaAngosto;
      return !!guardada;
    },
  };
  global.JarvisStrip = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
})(typeof window !== 'undefined' ? window : globalThis);
