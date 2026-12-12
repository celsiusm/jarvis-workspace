// JARVIS — Lógica pura compartida por «Nueva terminal» y «Nuevo proyecto»:
// el lote de terminales a crear, el tope por proyecto y qué selector de
// carpeta usar (el del sistema o el explorador de Jarvis).
(function (global) {
  'use strict';

  const MAX_TERMINALES = 12;  // espejo de plotspace/routers/terminals.py (MAX_TERMINALES)
  const CLI_ORDEN  = ['claude', 'codex', 'opencode', 'qwen', 'antigravity', 'grok', 'cursor', 'pi', 'manual'];
  const CLI_LABELS = { claude: 'Claude Code', codex: 'Codex',
                       opencode: 'OpenCode', qwen: 'Qwen Code',
                       antigravity: 'Antigravity', grok: 'Grok Build',
                       cursor: 'Cursor', pi: 'Pi',
                       manual: 'Shell' };

  // {tipo: cantidad} → lote para POST /terminals/batch, con nombres numerados
  // a partir de las terminales que ya hay (`desde`).
  function loteDesdeContadores(counts, desde = 0) {
    const lote = [];
    for (const tipo of CLI_ORDEN) {
      const n = ((counts && counts[tipo]) | 0);
      for (let i = 0; i < n; i++) {
        lote.push({ nombre: `${CLI_LABELS[tipo]} #${desde + lote.length + 1}`, tipo_ia: tipo });
      }
    }
    return lote;
  }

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

  const pure = { MAX_TERMINALES, CLI_ORDEN, CLI_LABELS, loteDesdeContadores, planSelector, pistaEspera };
  global.JarvisLauncherState = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
})(typeof window !== 'undefined' ? window : globalThis);
