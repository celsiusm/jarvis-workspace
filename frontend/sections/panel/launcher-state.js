// JARVIS — pure helpers of «Nueva terminal» and «Abrir proyecto»: how many terminals fit
// in a project, and which folder picker to use (the system's or Jarvis's own).
(function (global) {
  'use strict';

  const MAX_TERMINALES = 12;  // the same as in plotspace/routers/terminals.py

  // The system's picker if the server can open it on this machine (cap = GET
  // /api/fs/nativo), or Jarvis's. When only a tool is missing (zenity on Linux), how to
  // install it is said once.
  function planSelector(cap, yaAvisado) {
    if (cap && cap.disponible) return { usar: 'nativo', avisar: false };
    const instalable = !!cap && cap.razon === 'falta_herramienta' && !!cap.ayuda;
    return { usar: 'web', avisar: instalable && !yaAvisado };
  }

  // Which hint goes with the system's dialog while it is open: it can open BEHIND the
  // browser. A key, not the text.
  function pistaEspera(entorno) {
    return entorno === 'wsl' ? 'wsl' : entorno === 'macos' ? 'macos' : 'linux';
  }

  const pure = { MAX_TERMINALES, planSelector, pistaEspera };
  global.JarvisLauncherState = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
})(typeof window !== 'undefined' ? window : globalThis);
