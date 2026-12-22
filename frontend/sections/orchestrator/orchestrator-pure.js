'use strict';
/* JARVIS — Jarvis chat: pure logic (Node tests). What to suggest on an empty chat from
   the project's real state, and what to offer when an answer fails. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JarvisChatPure = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const SHELL = new Set(['manual', 'shell', 'bash', '']);
  const espera = (a) => a.estado === 'esperando' || (a.atencion && a.atencion.motivo === 'espera');
  const fallo = (a) => !!(a.atencion && ['error', 'bloqueado'].includes(a.atencion.motivo));

  /** Three things worth asking right now: [{icono, plantilla, x?}] («{x}» = a terminal's
   *  name or a number). `terminales` = the project's live ones (GET /api/agentes),
   *  `cambios` = files changed in git. What needs you first, then what there is to do. */
  function sugerencias({ terminales = [], cambios = 0 } = {}) {
    const ias = terminales.filter((a) => a && !a.segundo_plano && !SHELL.has(String(a.tipo_ia || '')));
    const out = [];
    const con = (a, icono, plantilla) => { if (a) out.push({ icono, plantilla, x: a.nombre }); };
    con(ias.find(espera), 'message', '¿Qué está preguntando {x}?');
    con(ias.find(fallo), 'alert', '¿Por qué falló {x}?');
    if (ias.some((a) => a.estado === 'trabajando')) out.push({ icono: 'terminal', plantilla: '¿Cómo van las terminales?' });
    if (cambios > 1) out.push({ icono: 'git-branch', plantilla: 'Resumime los {x} archivos que cambiaron', x: cambios });
    if (!ias.length) out.push({ icono: 'terminal', plantilla: 'Abrí una terminal con Claude Code' });
    out.push({ icono: 'info', plantilla: 'Contame de qué se trata este proyecto' },
      { icono: 'list-checks', plantilla: 'Buscá errores y arreglalos en una terminal nueva' },
      { icono: 'check', plantilla: 'Escribí tests para lo que todavía no tiene' });
    return out.slice(0, 3);
  }

  /** Error code of the engine (core/orq_cli.diagnosticar) → the button that fixes it. */
  function remedio(codigo) {
    if (codigo === 'login') return { texto: 'Conectar mi cuenta', hacer: 'cuentas' };
    if (codigo === 'limite') return { texto: 'Usar otra cuenta', hacer: 'cuentas' };
    if (codigo === 'no_instalado' || codigo === 'no_cli') return { texto: 'Instalar Claude Code', hacer: 'instalar' };
    return { texto: 'Reintentar', hacer: 'reintentar' };
  }

  return { sugerencias, remedio };
});
