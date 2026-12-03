'use strict';
// ─── Captura de bindings del PTT: las decisiones puras del mouse ─────────────
// Cuando el usuario aprieta "tocá para reasignar" (Configuración → Voz), el motor
// de workspace.js escucha el próximo apretón para guardarlo como binding. Acá
// vive el criterio de QUÉ apretón cuenta — sin DOM, testeable en Node.
//
// Regla: el binding se toma APRETANDO DONDE SEA, también encima del propio botón
// de reasignar (antes se ignoraba todo mousedown que cayera sobre él, así que
// para asignar Mouse·adelante había que salirse del botón — no era descubrible).
// La única excepción es el click IZQUIERDO sobre la UI de la captura (el botón de
// reasignar, el reset, el cerrar): ese click es la UI operándose a sí misma —
// notablemente el segundo click de un doble-click, que si no dejaba el
// push-to-talk en "click izquierdo" y con eso el workspace inusable.
// Patrón UMD _pure, espeja a ptt-fijado.js.

(function (root) {

  // Botones laterales del mouse (3=atrás, 4=adelante): el browser navega con
  // ellos, así que su acción default se cancela SIEMPRE mientras la app vive.
  function esBotonLateral(button) { return button === 3 || button === 4; }

  // ¿Este mousedown se guarda como binding?
  //   button      — e.button (0=izq, 1=medio, 2=der, 3=atrás, 4=adelante)
  //   enBotonBind — el apretón cayó sobre el botón que abre la captura
  //   enUiCaptura — cayó sobre el reset / cerrar (la UI que sigue viva mientras capturamos)
  // → 'bindear' | 'ignorar'
  function decisionMouse({ button, enBotonBind, enUiCaptura }) {
    if (button !== 0) return 'bindear';                    // medio/der/atrás/adelante: donde sea
    if (enBotonBind || enUiCaptura) return 'ignorar';      // el click izq es la UI, no un binding
    return 'bindear';
  }

  // ¿Hay que comerse este mouseup/auxclick/click?
  //   capturado — ya tomamos el mousedown de ESTE apretón: sus eventos de cierre
  //               todavía vienen en camino y le pegarían al botón de reasignar,
  //               reabriendo la captura recién cerrada.
  function debeTragar({ button, capturado }) {
    return !!capturado || esBotonLateral(button);
  }

  // ── Keys ─────────────────────────────────────────────────────────────────
  const _MODIFICADOR = /^(?:(?:Control|Shift|Alt|Meta|OS)(?:Left|Right)|AltGraph)$/;
  // Ctrl + these is already something: the workspace's fixed shortcuts (keep in
  // sync with _ATAJOS_FIJOS in sections/settings/settings.js) and the editing /
  // browser ones every field and terminal needs.
  const _CTRL_OCUPADO = {
    KeyB: 'Ctrl B', KeyT: 'Ctrl T', KeyK: 'Ctrl K', Period: 'Ctrl .', Comma: 'Ctrl ,',
    KeyP: 'Ctrl P', KeyJ: 'Ctrl J', KeyE: 'Ctrl E',
    KeyC: 'Ctrl C', KeyV: 'Ctrl V', KeyX: 'Ctrl X', KeyZ: 'Ctrl Z', KeyA: 'Ctrl A',
    KeyW: 'Ctrl W', KeyR: 'Ctrl R',
  };
  for (let d = 1; d <= 9; d++) _CTRL_OCUPADO['Digit' + d] = 'Ctrl ' + d;
  // A key you type with: as the voice key (held) it would start dictation mid-word.
  const _ESCRITURA = /^(?:Key[A-Z]|Digit\d|Space|Enter|Tab|Backspace|Delete|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash|IntlBackslash|IntlRo|IntlYen|Arrow(?:Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/;

  // ¿Este keydown se guarda como binding?
  //   code — e.code · modo — 'press' (Ctrl + tecla: «Nueva terminal rápida») | 'hold' (voz)
  // → { accion: 'bindear' } | { accion: 'esperar' } (seguir escuchando)
  //   | { accion: 'rechazar', motivo: 'ocupado', atajo } | { accion: 'rechazar', motivo: 'escritura' }
  function decisionTecla({ code, modo }) {
    if (!code || code === 'Unidentified') return { accion: 'esperar' };
    if (modo === 'press') {
      if (_MODIFICADOR.test(code)) return { accion: 'esperar' };   // the Ctrl of «Ctrl + Y»
      if (_CTRL_OCUPADO[code]) return { accion: 'rechazar', motivo: 'ocupado', atajo: _CTRL_OCUPADO[code] };
      return { accion: 'bindear' };
    }
    if (_ESCRITURA.test(code)) return { accion: 'rechazar', motivo: 'escritura' };
    return { accion: 'bindear' };
  }

  const api = { esBotonLateral, decisionMouse, debeTragar, decisionTecla };
  api._pure = api;

  root.PttCaptura = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

})(typeof window !== 'undefined' ? window : globalThis);
