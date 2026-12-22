/* ════════════════════════════════════════════════════════════════
   JarvisSonido — two sounds: «finished» and «needs you».

   Drawn with WebAudio (no files, no network). On/off is localStorage
   `jarvis.sonidoTareas` ('off' = silent) and the volume
   `jarvis.sonidoTareas.vol` (5–100 %), both in ⚙ → Avisos.

     JarvisSonido.evento('TASK_DONE')     an agent's event, if sound is on
     JarvisSonido.termino(terminalId)     «finished», once per terminal
     JarvisSonido.probar('TASK_DONE')     plays even with sound off (⚙)
     JarvisSonido.tocar(notas, tipo, gain)
═══════════════════════════════════════════════════════════════ */
(function (global) {
  'use strict';

  const K_ON = 'jarvis.sonidoTareas';
  const K_VOL = 'jarvis.sonidoTareas.vol';
  const VOL_DEFAULT = 40, VOL_MIN = 5, VOL_MAX = 100;
  const GANANCIA_MAX = 0.4;     // 100% → -8 dBFS: margen para notas que se solapan

  // C5 → E5 → G5 ascendente: "terminé bien".
  const TERMINO = { tipo: 'sine', notas: [
    { freq: 523.25, start: 0.00, dur: 0.12 },
    { freq: 659.25, start: 0.10, dur: 0.12 },
    { freq: 783.99, start: 0.20, dur: 0.18 },
  ] };
  // Dos graves descendentes, apenas más fuertes: "te necesito".
  const TE_NECESITA = { tipo: 'triangle', peso: 1.125, notas: [
    { freq: 392.00, start: 0.00, dur: 0.16 },
    { freq: 311.13, start: 0.14, dur: 0.22 },
  ] };
  // VIGILANCIA = a watcher of an agent brought something (sections/agentes).
  const SONIDOS = { TASK_DONE: TERMINO, VIGILANCIA: TERMINO, TASK_BLOCKED: TE_NECESITA, TASK_ERROR: TE_NECESITA };

  function volValido(v) {
    const n = Math.round(Number(v));
    if (v === null || v === '' || !Number.isFinite(n)) return VOL_DEFAULT;
    return Math.min(VOL_MAX, Math.max(VOL_MIN, n));
  }

  // PURE: what to play for an event → {notas, tipo, gain} | null (no sound).
  function plan(evento, { vol } = {}) {
    const s = Object.prototype.hasOwnProperty.call(SONIDOS, evento) ? SONIDOS[evento] : null;
    return s && { notas: s.notas, tipo: s.tipo, gain: GANANCIA_MAX * volValido(vol ?? null) / 100 * (s.peso || 1) };
  }

  // PURE: el "terminé" llega por dos caminos (la quietud del pane y el
  // TASK_DONE del protocolo): suena una sola vez por terminal y ventana, y si
  // varias terminan juntas las campanitas se escalonan para no pisarse (antes
  // la ventana era global y de 3 agentes sonaba uno solo).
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

  const pure = { plan, volValido, crearTurnos, VOL_DEFAULT, VOL_MIN, VOL_MAX, VENTANA_MS, SEPARACION_MS };
  global.JarvisSonidoFin = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  // Storage can be blocked: then the defaults, and what's set lasts the session.
  const _leer = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  const _guardar = (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} };
  let _on = _leer(K_ON) !== 'off';
  let _vol = volValido(_leer(K_VOL));

  let _ctx = null;
  function _contexto() {
    if (!_ctx) {
      try { _ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
    }
    if (_ctx.state === 'suspended') _ctx.resume().catch(() => {});
    return _ctx;
  }
  // Los navegadores NO dejan sonar audio hasta que el usuario interactúa con la
  // página: un AudioContext creado en el primer aviso (que llega por WebSocket, sin
  // gesto) nace suspendido y, tras un F5 sin tocar nada, el "terminé" caía MUDO.
  // Se crea en el primer gesto; si el navegador lo vuelve a suspender (una pestaña
  // dormida mucho rato), _contexto() lo reanuda.
  for (const ev of ['keydown', 'pointerdown']) {
    window.addEventListener(ev, _contexto, { once: true, capture: true, passive: true });
  }

  // notas = [{freq, start, dur}], con ataque y caída suaves para que no "clickee".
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
  function probar(evento = 'TASK_DONE') {
    const p = plan(evento, { vol: _vol });
    if (p) tocar(p.notas, p.tipo, p.gain);
  }
  const evento = (ev) => { if (_on) probar(ev); };

  const _turno = crearTurnos();

  global.JarvisSonido = {
    get: () => _on,
    set: (v) => {
      _on = !!v;
      _guardar(K_ON, _on ? 'on' : 'off');
      if (_on) probar('TASK_DONE');        // se oye lo que acabás de prender
    },
    prefs: () => ({ vol: _vol }),
    setPrefs: (p) => { if (p && p.vol !== undefined) { _vol = volValido(p.vol); _guardar(K_VOL, String(_vol)); } },
    termino: (id) => {
      const espera = _turno(id, Date.now());
      if (espera !== null) setTimeout(evento, espera, 'TASK_DONE');
    },
    evento, probar, tocar,
  };
})(typeof window !== 'undefined' ? window : globalThis);
