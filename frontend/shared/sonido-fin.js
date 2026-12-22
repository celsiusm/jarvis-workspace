// JARVIS — window.JarvisSonido: two sounds, «finished» and «needs you», drawn with WebAudio
// (no files, no network). On or off in Ajustes → Avisos y voz (`jarvis.sonidoTareas`).
//   JarvisSonido.termino(id)   «finished», once per terminal
//   JarvisSonido.necesita()    «needs you»
//   JarvisSonido.get() · set(on) · tocar(notas, tipo, gain)
(function (global) {
  'use strict';

  const TERMINO = { tipo: 'sine', gain: .16, notas: [      // C5 → E5 → G5, going up
    { freq: 523.25, start: 0.00, dur: 0.12 },
    { freq: 659.25, start: 0.10, dur: 0.12 },
    { freq: 783.99, start: 0.20, dur: 0.18 },
  ] };
  const NECESITA = { tipo: 'triangle', gain: .18, notas: [      // two low ones, going down
    { freq: 392.00, start: 0.00, dur: 0.16 },
    { freq: 311.13, start: 0.14, dur: 0.22 },
  ] };

  // PURE: once per terminal within a window of time, and several that finish together one
  // after the other, so that each is heard.
  const VENTANA_MS = 8000, SEPARACION_MS = 650;
  function crearTurnos() {
    const ultimo = new Map();
    let proximo = 0;
    return (id, ahora) => {                // → ms to wait, or null (already rang)
      const k = String(id ?? '?');
      if (ahora - (ultimo.get(k) ?? -Infinity) < VENTANA_MS) return null;
      ultimo.set(k, ahora);
      const cuando = Math.max(ahora, proximo);
      proximo = cuando + SEPARACION_MS;
      return cuando - ahora;
    };
  }

  const pure = { TERMINO, NECESITA, crearTurnos, VENTANA_MS, SEPARACION_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  const K = 'jarvis.sonidoTareas';
  let _on = true;
  try { _on = localStorage.getItem(K) !== 'off'; } catch { /* no storage: on */ }

  let _ctx = null;
  function _contexto() {
    if (!_ctx) {
      try { _ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
    }
    if (_ctx.state === 'suspended') _ctx.resume().catch(() => {});
    return _ctx;
  }
  // A browser plays nothing until the person touches the page, and an AudioContext born from
  // a live event stays mute: it is created on the first gesture.
  for (const ev of ['keydown', 'pointerdown']) {
    window.addEventListener(ev, _contexto, { once: true, capture: true, passive: true });
  }

  /** notas = [{freq, start, dur}]; soft attack and fall, so it doesn't click. */
  function tocar(notas, tipo = 'sine', gain = 0.16) {
    const ctx = _contexto();
    if (!ctx) return;
    for (const n of notas) {
      const osc = ctx.createOscillator(), g = ctx.createGain();
      const ini = ctx.currentTime + n.start, fin = ini + n.dur;
      osc.type = tipo;
      osc.frequency.value = n.freq;
      g.gain.setValueAtTime(0.0001, ini);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), ini + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, fin);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(ini); osc.stop(fin + 0.02);
    }
  }
  const sonar = (s) => { if (_on) tocar(s.notas, s.tipo, s.gain); };
  const _turno = crearTurnos();

  global.JarvisSonido = {
    get: () => _on,
    set(v) {
      _on = !!v;
      try { localStorage.setItem(K, _on ? 'on' : 'off'); } catch { /* no storage */ }
      sonar(TERMINO);        // what was just turned on is heard
    },
    termino(id) { const ms = _turno(id, Date.now()); if (ms !== null) setTimeout(sonar, ms, TERMINO); },
    necesita: () => sonar(NECESITA),
    tocar,
  };
})(typeof window !== 'undefined' ? window : globalThis);
