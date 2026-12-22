'use strict';
// JARVIS — window.JarvisControls: the two shortcuts a person can change, the voice key and
// «Nueva terminal»: which key (or mouse button) each has, how it reads, and the capture of
// «Cambiar» in Ajustes. It also stops the back/forward buttons of the mouse, which would
// leave the page. Used by shell/voz.js and shell/teclas.js.
//
// Binding (localStorage `jarvis.control.<id>`): { type: 'key', value: e.code } |
// { type: 'mouse', value: e.button } | null (no shortcut). e.code doesn't depend on the layout.
//
// Capturing takes whatever is pressed ANYWHERE, also over the button that started it. The
// one exception is a LEFT click on the capture's own controls: that is the person operating
// them (the second click of a double click would leave the voice key on «left click»).

(function (root) {

  // Side buttons of the mouse (3 = back, 4 = forward): the browser would leave the page.
  function esBotonLateral(button) { return button === 3 || button === 4; }

  /** Is this mousedown the new binding? `enBotonBind`: on the button that opens the capture;
   *  `enUiCaptura`: on the controls that stay alive during it. → 'bindear' | 'ignorar' */
  function decisionMouse({ button, enBotonBind, enUiCaptura }) {
    if (button !== 0) return 'bindear';                    // any other than left: anywhere
    if (enBotonBind || enUiCaptura) return 'ignorar';      // a left click there operates the capture
    return 'bindear';
  }

  /** Swallow this mouseup/auxclick/click? `capturado`: the rest of the press that was just
   *  taken, which would hit the button and open the capture again. */
  function debeTragar({ button, capturado }) {
    return !!capturado || esBotonLateral(button);
  }

  // ── Keys ─────────────────────────────────────────────────────────────────
  const _MODIFICADOR = /^(?:(?:Control|Shift|Alt|Meta|OS)(?:Left|Right)|AltGraph)$/;
  // Ctrl + these is already something: a shortcut of the app (shell/teclas.js), or what
  // every field, shell and browser uses.
  const _CTRL_OCUPADO = {
    KeyB: 'Ctrl B', KeyT: 'Ctrl T', KeyK: 'Ctrl K', Period: 'Ctrl .', Comma: 'Ctrl ,',
    KeyP: 'Ctrl P', KeyJ: 'Ctrl J', KeyE: 'Ctrl E',
    KeyC: 'Ctrl C', KeyV: 'Ctrl V', KeyX: 'Ctrl X', KeyZ: 'Ctrl Z', KeyA: 'Ctrl A',
    KeyW: 'Ctrl W', KeyR: 'Ctrl R',
  };
  for (let d = 1; d <= 9; d++) _CTRL_OCUPADO['Digit' + d] = 'Ctrl ' + d;
  // A key you type with: as the voice key (held) it would start dictation mid-word.
  const _ESCRITURA = /^(?:Key[A-Z]|Digit\d|Space|Enter|Tab|Backspace|Delete|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash|IntlBackslash|IntlRo|IntlYen|Arrow(?:Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/;

  /** Is this keydown the new binding? `modo`: 'press' (Ctrl + key) | 'hold' (voice).
   *  → {accion: 'bindear' | 'esperar'} | {accion: 'rechazar', motivo: 'ocupado' | 'escritura', atajo} */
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

  /** Is `eventCode` the key `bindingCode`? A modifier counts on both sides. */
  function coincide(bindingCode, eventCode) {
    if (bindingCode === eventCode) return true;
    if (!esModificadora(bindingCode) || !esModificadora(eventCode)) return false;
    // AltGr (AltRight) types symbols on many keyboards: it is the voice key only if it was chosen itself.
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
  /** How a binding reads, in Spanish (whoever shows it translates it). */
  function etiqueta(b) {
    if (!b) return 'Sin asignar';
    if (b.type === 'mouse') return _BOTONES[b.value] || `Mouse · botón ${b.value}`;
    return _TECLAS[b.value] || String(b.value).replace(/^(Key|Digit)/, '');
  }

  /** What is stored → binding. Broken or missing: the default; a stored `null`: no shortcut. */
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

  // ── The two of them ───────────────────────────────────────────────
  const CONTROLES = [
    { id: 'mic-ptt', label: 'Hablar', mode: 'hold', fabrica: { type: 'key', value: 'AltLeft' },
      desc: 'Mantenela apretada y hablá. Dos toques dejan el dictado fijo; Esc lo cancela.' },
    { id: 'quick-terminal', label: 'Nueva terminal', mode: 'press', fabrica: { type: 'key', value: 'Backslash' },
      desc: 'Con Ctrl + esta tecla se abre el selector de terminales.' },
  ];
  const T = (s) => root.JarvisI18n?.t?.(s) ?? s;
  const _de = (id) => CONTROLES.find((c) => c.id === id);
  const _clave = (id) => `jarvis.control.${id}`;
  const _bindings = {};
  for (const c of CONTROLES) {
    let crudo = null;
    try { crudo = localStorage.getItem(_clave(c.id)); } catch { /* no storage: the default */ }
    _bindings[c.id] = leer(crudo, c.fabrica);
  }

  function _poner(id, binding) {
    _bindings[id] = binding;
    try { localStorage.setItem(_clave(id), JSON.stringify(binding)); } catch (e) { console.warn('No se pudo guardar el atajo', id, e); }
    _avisar();
  }
  function _avisar() {
    JarvisControls.onCambio?.();
    window.dispatchEvent(new Event('jw-controles'));
  }

  /** Is this event (keydown/keyup/mousedown/mouseup) the shortcut `id`? */
  function esAtajo(id, e) {
    const b = _bindings[id];
    if (!b) return false;
    return e.type[0] === 'k' ? b.type === 'key' && coincide(b.value, e.code)
                             : b.type === 'mouse' && e.button === b.value;
  }

  // ── The capture («Cambiar») ───────────────────────────────────────
  // The button that opens it, and the controls that still answer a left click meanwhile.
  const _SEL_BOTON_BIND = '.set-keybind, .control-keybind, .kb-k';
  const _SEL_UI_CAPTURA = '.set-keybind-reset, .control-clear, .settings-close, .gq-btn, .gq-mouse';

  let _captura = null;     // the one under way (one at a time): its terminar()

  function capturar(id) {
    const ctrl = _de(id);
    if (!ctrl) return;
    // Opened again: the previous one's listeners go first.
    _captura?.();

    // Without a button on screen it works the same: whoever shows the row repaints it.
    const btn = document.querySelector(`.set-keybind[data-id="${id}"], .control-keybind[data-id="${id}"]`);
    if (btn) {
      btn.classList.add('capturando');
      btn.innerHTML = '<span class="settings-keybind-listening"></span><span class="settings-keybind-hint"></span>';
      btn.children[0].textContent = T('Apretá tecla o botón del mouse…');
      btn.children[1].textContent = T('Esc cancela');
    }
    // Ctrl + a mouse button would never fire.
    const conMouse = ctrl.mode !== 'press';
    let tomado = false;     // a mousedown was taken: its mouseup and click are on their way

    const onKey = (e) => {
      e.preventDefault();
      e.stopPropagation();       // Esc cancels the capture, it doesn't close Ajustes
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
    // After the mousedown come mouseup, auxclick and click: back/forward would navigate, and
    // the click would hit the button again and reopen the capture.
    const _COLA = ['mouseup', 'auxclick', 'click', 'contextmenu'];
    const soltarCola = () => _COLA.forEach((t) => document.removeEventListener(t, silenciar, true));
    const silenciar = (e) => {
      if (debeTragar({ button: e.button, capturado: tomado })) { e.preventDefault(); e.stopPropagation(); }
      if (tomado && e.type === 'mouseup') setTimeout(soltarCola, 50);   // the click comes right behind
    };
    const reloj = setTimeout(() => { terminar(); _avisar(); }, 15000);
    const terminar = () => {
      if (_captura !== terminar) return;
      _captura = null;
      clearTimeout(reloj);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onMouse, true);
      if (!tomado) soltarCola();     // otherwise that press's mouseup does it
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
      // Chosen from a list, without a press: stop listening.
      _captura?.();
      _poner(id, b.type === 'mouse' ? { type: 'mouse', value: Number(b.value) } : { type: 'key', value: b.value });
    },
    reset: (id) => {
      const c = _de(id);
      if (!c) return;
      try { localStorage.removeItem(_clave(id)); } catch { /* nothing stored */ }
      _bindings[id] = { ...c.fabrica };
      _avisar();
    },
    onCambio: null,   // Ajustes repaints its row
    _pure: api,
  };
  root.JarvisControls = JarvisControls;

  // ── Back and forward of the mouse ─────────────────────────────────
  // Always stopped, so nobody leaves by accident and the voice key can be one of them.
  // (Some browsers also fire `click` for them.)
  for (const t of ['mousedown', 'mouseup', 'auxclick', 'click']) {
    document.addEventListener(t, (e) => { if (esBotonLateral(e.button)) { e.preventDefault(); e.stopPropagation(); } }, true);
  }

  // ── The voice loads after the terminals ───────────────────────────
  // If its key is pressed before, it is fetched then and starts recording if still pressed.
  let _apretada = false;
  const _antesDeVoz = (e) => {
    if (root.JarvisVoz || !root.JarvisCargar || _captura || !esAtajo('mic-ptt', e)) return;
    try { if (localStorage.getItem('jarvis.voz.tecla') === '0') return; } catch { /* no storage: voz.js decides */ }   // dictation is off
    _apretada = e.type === 'keydown' || e.type === 'mousedown';
    if (_apretada && !e.repeat) {
      e.preventDefault();
      root.JarvisCargar('voz').then(() => { if (_apretada) root.JarvisVoz?.apretar(); }, () => {});
    }
  };
  for (const t of ['keydown', 'keyup', 'mousedown', 'mouseup']) document.addEventListener(t, _antesDeVoz, true);

})(typeof window !== 'undefined' ? window : globalThis);
