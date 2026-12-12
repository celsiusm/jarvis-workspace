// JARVIS — Indicador de estado del WebSocket de eventos (Sprint 3).
// El WS ya reconectaba (3s fijo); esto le da backoff exponencial + un dot
// visible en la barra que aparece SOLO cuando NO está conectado (regla
// idle-pip: cero ruido cuando todo está sano).
(function (global) {
  'use strict';

  // Backoff exponencial: 1.5s, 3s, 6s, 12s, 24s, cap 30s. El 1er intento bajó de
  // 3s→1.5s: un blip del server (reinicio rápido) reconecta el doble de rápido. Puro/testeable.
  function proximoDelay(intentos) {
    const n = Math.max(0, intentos | 0);
    return Math.min(1500 * Math.pow(2, n), 30000);
  }

  const pure = { proximoDelay };
  global.WsStatus = Object.assign(global.WsStatus || {}, { _pure: pure });
  if (typeof document === 'undefined') return;  // tests Node: solo _pure

  function _dot() { return document.getElementById('jw-ws-dot'); }

  // estado ∈ 'conectado' | 'reconectando' | 'caido'
  global.WsStatus.set = (estado) => {
    const el = _dot();
    if (!el) return;
    el.dataset.estado = estado;
    if (estado === 'conectado') { el.hidden = true; el.removeAttribute('title'); return; }
    el.hidden = false;
    el.title = estado === 'reconectando' ? 'Reconectando…' : 'Sin conexión con el server';
  };
})(typeof window !== 'undefined' ? window : globalThis);

// Account-rotation honesty (agent_watch v1 contract): after cuenta_rotada, restart the terminal.
(function (global) {
  'use strict';
  if (typeof document === 'undefined') return;
  var ES_OLD = 'llegó al límite de uso: rotado de';
  var ES_HINT = '. Reiniciá esa terminal para usar la cuenta nueva.';
  var EN_OLD = 'hit its usage limit: rotated from';
  var EN_HINT = '. Restart that terminal to use the new account.';
  function enhance(msg) {
    if (typeof msg !== 'string') return msg;
    if (msg.indexOf(ES_OLD) >= 0 && msg.indexOf('Reiniciá esa terminal') < 0) {
      return msg.replace(/\.?\s*$/, '') + ES_HINT;
    }
    if (msg.indexOf(EN_OLD) >= 0 && msg.indexOf('Restart that terminal') < 0) {
      return msg.replace(/\.?\s*$/, '') + EN_HINT;
    }
    return msg;
  }
  function wrapToast() {
    if (typeof global.toast !== 'function' || global.toast.__rotationHonesty) return;
    var inner = global.toast;
    function toast(mensaje, tipo, duracion, opts) {
      var m = enhance(mensaje);
      var d = duracion;
      if (typeof m === 'string' && (m.indexOf('Reiniciá esa terminal') >= 0 || m.indexOf('Restart that terminal') >= 0)) {
        if (d == null || d < 9000) d = 9000;
      }
      return inner(m, tipo, d, opts);
    }
    toast.__rotationHonesty = true;
    global.toast = toast;
  }
  if (global.JarvisI18n && typeof global.JarvisI18n.agregar === 'function') {
    global.JarvisI18n.agregar({
      '{n} llegó al límite de uso: rotado de {de} a {a}.':
        '{n} hit its usage limit: rotated from {de} to {a}. Restart that terminal to use the new account.',
      '{n} llegó al límite de uso: rotado de {de} a {a}. Reiniciá esa terminal para usar la cuenta nueva.':
        '{n} hit its usage limit: rotated from {de} to {a}. Restart that terminal to use the new account.'
    });
  }
  wrapToast();
  var n = 0;
  var t = setInterval(function () {
    wrapToast();
    if (++n > 40) clearInterval(t);
  }, 100);
})(typeof window !== 'undefined' ? window : globalThis);
