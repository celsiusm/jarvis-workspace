'use strict';
// ─── Atajos configurables: la tecla de voz y «Nueva terminal rápida» ─────────
// window.JarvisControls: qué tecla (o botón del mouse) tiene cada uno, cómo se
// lee, y la captura de «Cambiar» en Configuración → Voz / Teclado. Acá también
// se frenan los botones atrás/adelante del mouse (el navegador se iría de la
// página). Quien USA los atajos: shell/voz.js y shell/workspace.js.
//
// Binding (localStorage `jarvis.control.<id>`): { type: 'key', value: e.code } |
// { type: 'mouse', value: e.button } | null (sin atajo). e.code = robusto al
// layout del teclado.
//
// Captura — regla: el binding se toma APRETANDO DONDE SEA, también encima del
// propio botón de reasignar (antes se ignoraba todo mousedown que cayera sobre
// él, así que para asignar Mouse·adelante había que salirse del botón — no era
// descubrible). La única excepción es el click IZQUIERDO sobre la UI de la
// captura (reasignar, reset, cerrar): ese click es la UI operándose a sí misma —
// notablemente el segundo click de un doble-click, que si no dejaba la tecla de
// voz en "click izquierdo" y con eso el workspace inusable.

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

  function esModificadora(code) { return /^(Alt|Control|Shift|Meta)(Left|Right)?$/.test(code || ''); }

  // ¿`eventCode` es la tecla `bindingCode`? Un modificador vale de los dos lados.
  function coincide(bindingCode, eventCode) {
    if (bindingCode === eventCode) return true;
    if (!esModificadora(bindingCode) || !esModificadora(eventCode)) return false;
    // AltGr (AltRight) es tecla de ESCRITURA en teclados latinos (en Windows
    // dispara ControlLeft+AltRight). No debe matchear por familia un binding
    // AltLeft, sino interrumpe el tipeo de símbolos como @ } { etc. Quien
    // elija AltRight explícito sigue funcionando por el match exacto de arriba.
    if (eventCode === 'AltRight') return false;
    const fam = (c) => c.replace(/(Left|Right)$/, '');
    return fam(bindingCode) === fam(eventCode);
  }

  const _TECLAS = {
    AltLeft: 'Alt', AltRight: 'Alt der', ControlLeft: 'Ctrl', ControlRight: 'Ctrl der',
    ShiftLeft: 'Shift', ShiftRight: 'Shift der', MetaLeft: 'Cmd', MetaRight: 'Cmd der',
    Space: 'Espacio', Escape: 'Esc', Backquote: '`', Backslash: '\\',
    ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
  };
  const _BOTONES = ['Click izquierdo', 'Click medio', 'Click derecho', 'Mouse · atrás', 'Mouse · adelante'];
  // Cómo se lee un binding (en español; quien lo muestra lo traduce).
  function etiqueta(b) {
    if (!b) return 'Sin asignar';
    if (b.type === 'mouse') return _BOTONES[b.value] || `Mouse · botón ${b.value}`;
    return _TECLAS[b.value] || String(b.value).replace(/^(Key|Digit)/, '');
  }

  // Lo guardado → binding. Corrupto o ausente → el de fábrica; `null` guardado
  // = la persona lo dejó sin atajo.
  function leer(crudo, fabrica) {
    if (!crudo) return { ...fabrica };
    try {
      const b = JSON.parse(crudo);
      if (b === null) return null;
      return b.type && b.value !== undefined ? { type: b.type, value: b.value } : { ...fabrica };
    } catch { return { ...fabrica }; }
  }

  const api = { esBotonLateral, decisionMouse, debeTragar, decisionTecla, esModificadora, coincide, etiqueta, leer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  // ═══ El registro ═══
  const CONTROLES = [
    { id: 'mic-ptt', label: 'Hablar', mode: 'hold', fabrica: { type: 'key', value: 'AltLeft' },
      desc: 'Mantenela apretada y hablá. Dos toques dejan el dictado fijo; Esc lo cancela.' },
    { id: 'quick-terminal', label: 'Nueva terminal rápida', mode: 'press', fabrica: { type: 'key', value: 'Backslash' },
      desc: 'Con Ctrl + esta tecla se abre el selector de terminales.' },
  ];
  const T = (s) => root.JarvisI18n?.t?.(s) ?? s;
  const _de = (id) => CONTROLES.find((c) => c.id === id);
  const _clave = (id) => `jarvis.control.${id}`;
  const _bindings = {};
  for (const c of CONTROLES) {
    let crudo = null;
    try { crudo = localStorage.getItem(_clave(c.id)); } catch { /* storage bloqueado: el de fábrica */ }
    _bindings[c.id] = leer(crudo, c.fabrica);
  }

  function _poner(id, binding) {
    _bindings[id] = binding;
    try { localStorage.setItem(_clave(id), JSON.stringify(binding)); } catch (e) { console.warn('No se pudo guardar el atajo', id, e); }
    _avisar();
  }
  function _avisar() {
    JarvisControls.onCambio?.();
    window.dispatchEvent(new Event('jw-controles'));   // las teclas dibujadas en la pantalla de inicio
  }

  // ¿Este evento (keydown/keyup/mousedown/mouseup) es el atajo `id`?
  function esAtajo(id, e) {
    const b = _bindings[id];
    if (!b) return false;
    return e.type[0] === 'k' ? b.type === 'key' && coincide(b.value, e.code)
                             : b.type === 'mouse' && e.button === b.value;
  }

  // ═══ La captura («Cambiar») ═══
  // Selectores de la UI de captura: el botón que la abre y los controles que
  // tienen que seguir respondiendo al click izquierdo mientras se espera.
  const _SEL_BOTON_BIND = '.set-keybind, .control-keybind, .kb-k';
  const _SEL_UI_CAPTURA = '.set-keybind-reset, .control-clear, .settings-close, .gq-btn, .gq-mouse';

  let _captura = null;     // terminar() de la captura en curso (una por vez)

  function capturar(id) {
    const ctrl = _de(id);
    if (!ctrl) return;
    // Reabrir la captura (segundo click en el botón) desarma la anterior: sin esto
    // quedaban dos juegos de listeners escuchando el mismo apretón.
    _captura?.();

    // Si no hay botón visible la captura igual procede: el binding se guarda y
    // onCambio() repinta la fila.
    const btn = document.querySelector(`.set-keybind[data-id="${id}"], .control-keybind[data-id="${id}"]`);
    if (btn) {
      btn.classList.add('capturando');
      btn.innerHTML = '<span class="settings-keybind-listening"></span><span class="settings-keybind-hint"></span>';
      btn.children[0].textContent = T('Apretá tecla o botón del mouse…');
      btn.children[1].textContent = T('Esc cancela');
    }
    // Un control 'press' (Ctrl + tecla) solo admite teclado: un botón del mouse
    // guardaría un binding que no dispara nunca.
    const conMouse = ctrl.mode !== 'press';
    let tomado = false;     // ya tomamos un mousedown: su mouseup/click vienen en camino

    const onKey = (e) => {
      e.preventDefault();
      e.stopPropagation();       // Esc cancela la captura, no cierra Configuración
      if (e.key === 'Escape') { terminar(); _avisar(); return; }
      // The Ctrl of «Ctrl + Y» is not the key; a chord the workspace already uses
      // or a key you type with is refused with the reason, and it keeps listening.
      const d = decisionTecla({ code: e.code, modo: ctrl.mode });
      if (d.accion === 'esperar') return;
      if (d.accion === 'rechazar') {
        root.toast?.(d.motivo === 'ocupado'
          ? T('{k} ya se usa. Probá otra tecla.').replace('{k}', d.atajo)
          : T('Esa tecla se usa para escribir. Probá Alt, Ctrl o una tecla de función.'), 'warning', 4000);
        return;
      }
      terminar();
      _poner(id, { type: 'key', value: e.code });
    };
    const onMouse = (e) => {
      if (decisionMouse({
        button: e.button,
        enBotonBind: !!e.target?.closest?.(_SEL_BOTON_BIND),
        enUiCaptura: !!e.target?.closest?.(_SEL_UI_CAPTURA),
      }) !== 'bindear') return;
      e.preventDefault();
      e.stopPropagation();
      tomado = true;
      terminar();
      _poner(id, { type: 'mouse', value: e.button });
    };
    // Después del mousedown, el browser dispara mouseup + auxclick + click. Los de
    // atrás/adelante navegan; y el click del apretón que ACABAMOS de tomar volvería
    // a pegarle al botón de reasignar, reabriendo la captura.
    const _COLA = ['mouseup', 'auxclick', 'click', 'contextmenu'];
    const soltarCola = () => _COLA.forEach((t) => document.removeEventListener(t, silenciar, true));
    const silenciar = (e) => {
      if (debeTragar({ button: e.button, capturado: tomado })) { e.preventDefault(); e.stopPropagation(); }
      if (tomado && e.type === 'mouseup') setTimeout(soltarCola, 50);   // el click llega justo detrás
    };
    const reloj = setTimeout(() => { terminar(); _avisar(); }, 15000);
    const terminar = () => {
      if (_captura !== terminar) return;
      _captura = null;
      clearTimeout(reloj);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onMouse, true);
      if (!tomado) soltarCola();     // si no, la suelta el mouseup de ese apretón
    };
    _captura = terminar;
    document.addEventListener('keydown', onKey, true);
    if (conMouse) {
      document.addEventListener('mousedown', onMouse, true);
      _COLA.forEach((t) => document.addEventListener(t, silenciar, true));
    }
  }

  const JarvisControls = {
    list: () => CONTROLES.map(({ id, label, desc, mode }) => ({ id, label, desc, mode })),
    binding: (id) => (_bindings[id] ? { ..._bindings[id] } : null),
    label: (id) => T(etiqueta(_bindings[id])),
    esAtajo, esModificadora,
    capturar,
    capturando: () => !!_captura,
    cancelarCaptura: () => { if (_captura) { _captura(); _avisar(); } },
    setBinding: (id, b) => {
      if (!_de(id) || !b?.type || (b.type === 'mouse' && !Number.isFinite(Number(b.value)))) return;
      // Un chip del picker elige el botón sin pasar por el mousedown de captura:
      // hay que cortar la escucha para que el botón deje de decir "Apretá…".
      _captura?.();
      _poner(id, b.type === 'mouse' ? { type: 'mouse', value: Number(b.value) } : { type: 'key', value: b.value });
    },
    reset: (id) => {
      const c = _de(id);
      if (!c) return;
      try { localStorage.removeItem(_clave(id)); } catch { /* nada guardado */ }
      _bindings[id] = { ...c.fabrica };
      _avisar();
    },
    onCambio: null,   // la fila de Configuración que se repinta sola
    _pure: api,
  };
  root.JarvisControls = JarvisControls;

  // ═══ Atrás/adelante del mouse ═══
  // SIEMPRE preventDefault mientras la app está abierta: no hay navegación
  // accidental, y el apretón llega a la tecla de voz si está en esos botones.
  // Capture: antes que cualquier otro listener. ('click': algunos navegadores
  // también lo disparan para estos botones.)
  for (const t of ['mousedown', 'mouseup', 'auxclick', 'click']) {
    document.addEventListener(t, (e) => { if (esBotonLateral(e.button)) { e.preventDefault(); e.stopPropagation(); } }, true);
  }

  // ═══ La voz llega después de las terminales ═══
  // shell/voz.js se carga con la página quieta. Si aprietan la tecla antes, se
  // trae en ese momento y, si sigue apretada, empieza a grabar.
  let _apretada = false;
  const _antesDeVoz = (e) => {
    if (root.JarvisVoz || !root.JarvisCargar || _captura || !esAtajo('mic-ptt', e)) return;
    _apretada = e.type === 'keydown' || e.type === 'mousedown';
    if (_apretada && !e.repeat) {
      e.preventDefault();
      root.JarvisCargar('voz').then(() => { if (_apretada) root.JarvisVoz?.apretar(); }, () => {});
    }
  };
  for (const t of ['keydown', 'keyup', 'mousedown', 'mouseup']) document.addEventListener(t, _antesDeVoz, true);

})(typeof window !== 'undefined' ? window : globalThis);
