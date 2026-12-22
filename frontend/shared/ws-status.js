// JARVIS — window.WsStatus: the live connection, said only when it is NOT there
// (`#jw-ws-dot` in the title bar), and how long to wait before trying again.
(function (global) {
  'use strict';

  /** 1.5 s, 3, 6, 12, 24, 30 at most. PURE. */
  const proximoDelay = (intentos) => Math.min(1500 * Math.pow(2, Math.max(0, intentos | 0)), 30000);

  global.WsStatus = { _pure: { proximoDelay },
    /** Is it on screen that the connection is down? Then nobody else says it. */
    dicho: () => document.getElementById('jw-ws-dot')?.hidden === false,
    /** 'conectado' | 'reconectando' | 'caido' */
    set(estado) {
      const el = document.getElementById('jw-ws-dot');
      if (!el) return;
      el.dataset.estado = estado;
      el.hidden = estado === 'conectado';
      el.title = estado === 'conectado' ? '' : estado === 'reconectando' ? 'Reconectando…' : 'Sin conexión con Jarvis';
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
