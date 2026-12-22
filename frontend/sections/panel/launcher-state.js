// JARVIS — Lógica pura compartida por «Nueva terminal» y «Nuevo proyecto»: el
// tope de terminales por proyecto y qué selector de carpeta usar (el del sistema
// o el explorador de Jarvis).
(function (global) {
  'use strict';

  const MAX_TERMINALES = 12;  // espejo de plotspace/routers/terminals.py (MAX_TERMINALES)

  // ¿Con qué selector se elige la carpeta? El del SISTEMA si el servidor puede abrirlo
  // en esta máquina (cap = GET /api/fs/nativo); si no, el explorador propio de Jarvis
  // (respaldo). Si lo que falta es una herramienta instalable (zenity en Linux) se avisa
  // UNA vez cómo instalarla.
  function planSelector(cap, yaAvisado) {
    if (cap && cap.disponible) return { usar: 'nativo', avisar: false };
    const instalable = !!cap && cap.razon === 'falta_herramienta' && !!cap.ayuda;
    return { usar: 'web', avisar: instalable && !yaAvisado };
  }

  // Qué decirle a la persona mientras el diálogo del sistema está abierto (puede
  // abrirse DETRÁS del navegador). Devuelve la clave del texto, no el texto.
  function pistaEspera(entorno) {
    return entorno === 'wsl' ? 'wsl' : entorno === 'macos' ? 'macos' : 'linux';
  }

  const pure = { MAX_TERMINALES, planSelector, pistaEspera };
  global.JarvisLauncherState = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
})(typeof window !== 'undefined' ? window : globalThis);
