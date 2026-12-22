'use strict';
// JARVIS — the pure decisions of dictation (no DOM, Node tests); the engine is shell/voz.js.
//   1 · who gets it   2 · the key: hold, tap, double tap   3 · the meter of the pill
//   4 · the words of this app, and what is wrong with the microphone
(function (root) {

  // ═══ 1 · Who gets it ═══
  // The MOUSE points (owner's rule): having the cursor over a terminal is enough to talk to
  // it, no click needed. It freezes when the recording starts: moving the mouse while
  // speaking never diverts it. (The entry box that has the caret is decided before, in voz.js.)
  //   agente          the chat of an agent is on screen: the terminals are covered
  //   proyectoAbierto there is a project (the Jarvis chat needs one)
  //   jarvisVisible   the panel is open on the Jarvis tab
  //   fijado          the last thing pointed at (a click, or the mouse resting on it)
  //   hover           what is under the cursor NOW: {type:'terminal',id} | {type:'jarvis'} | null
  //   terminales      ids of the live terminals · activaId: the last one clicked
  // Returns the target, or null (nobody: the caller says so and doesn't record).
  function resolverDestino({ agente, proyectoAbierto, jarvisVisible, fijado, hover, terminales, activaId }) {
    if (agente) return { type: 'agente' };
    if (!proyectoAbierto) return null;
    const vivas = Array.isArray(terminales) ? terminales : [];
    const vive  = (id) => id != null && vivas.includes(id);

    // Under the cursor, clicked or not, from the first instant.
    if (hover?.type === 'terminal' && vive(hover.id)) return { type: 'terminal', id: hover.id };
    if (hover?.type === 'jarvis') return { type: 'jarvis' };
    // Over nothing: the last one pointed at, if it is still alive.
    if (fijado?.type === 'terminal' && vive(fijado.id)) return { type: 'terminal', id: fijado.id };
    if (jarvisVisible) return { type: 'jarvis' };
    if (vive(activaId)) return { type: 'terminal', id: activaId };
    // No terminals at all: talking to the air IS talking to Jarvis («open two terminals»),
    // who does it without the chat in sight (`manosLibres`).
    if (!vivas.length) return { type: 'jarvis', manosLibres: true };
    if (vivas.length === 1) return { type: 'terminal', id: vivas[0] };
    return null;       // several and no hint
  }

  // ═══ 2 · The key ═══
  // One rule for keys and mouse buttons. Recording starts WITH the press (waiting to know
  // whether it was a tap ate the first word) and the release decides: short = a tap, thrown
  // away; two taps in a row pin it (hands free: the next tap ends it, Esc cancels);
  // anything else was a dictation.

  const TOQUE_MS = 220;
  const DOBLE_TOQUE_MS = 450;

  // `ultimo` = 0 means «never tapped»: not a double, however small the clock is after loading.
  function esDobleToque(ahora, ultimo) {
    if (!ultimo || ultimo <= 0) return false;
    const dt = ahora - ultimo;
    return dt > 0 && dt <= DOBLE_TOQUE_MS;
  }

  // The state machine of the key. `reloj` = performance.now; the rest are notices: empezar()
  // (false = it couldn't), enviar(), descartar(), fijar(), toque().
  function crearTecla({ reloj, empezar, enviar, descartar, fijar, toque }) {
    let activa = false, fija = false, desde = 0, ultimo = 0;
    const corta = () => reloj() - desde < TOQUE_MS;
    const cerrar = (aviso) => { activa = false; fija = false; aviso(); };
    return {
      activa: () => activa,
      fija: () => fija,
      apretar() {                       // repeats, and the tap that ends a pinned one: nothing
        if (activa) return;
        activa = true; fija = false; desde = reloj();
        if (empezar() === false) activa = false;
      },
      soltar() {
        if (!activa) return;
        if (fija || !corta()) { ultimo = 0; cerrar(enviar); return; }
        const ahora = reloj();
        if (esDobleToque(ahora, ultimo)) { ultimo = 0; fija = true; fijar(); return; }
        ultimo = ahora;
        cerrar(descartar);
        toque();
      },
      // Another key right after this one: it was a shortcut (Alt+Tab, AltGr…).
      otraTecla() { if (activa && !fija && corta()) cerrar(descartar); },
      // The window lost the focus. Pinned + focus in an IFRAME of this page = walking around
      // the workspace: goes on. Otherwise it is cut: never an open microphone outside the
      // page. With no voice yet (a slow Alt+Tab) there is nothing to send.
      irse({ enIframe, huboVoz }) {
        if (!activa || (fija && enIframe)) return;
        cerrar(!fija && (corta() || !huboVoz) ? descartar : enviar);
      },
      fijarYa() { if (activa && !fija) { fija = true; fijar(); } },   // a microphone button, no key
      cancelar() { if (activa) cerrar(descartar); },
      abortar() { activa = false; fija = false; },    // the dictation died on its own
    };
  }

  // The recorder stopped. With the key still down it is the device that dropped, not a
  // release: 'revivir' = arm it again without sending.
  function alPararRecorder({ descartado, soltado }) {
    if (descartado) return 'nada';
    return soltado ? 'enviar' : 'revivir';
  }

  // ═══ 3 · The meter ═══

  function _clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

  // Symmetric waveform: the centre takes the low bands (where the voice is), the edges the
  // high ones on a log curve, and the overall volume lifts them all, so every bar moves.
  // freqData = getByteFrequencyData (0..255) → nBarras heights 0..1.
  function flujo(freqData, nBarras) {
    let out = [];
    let n = freqData ? freqData.length : 0;
    if (!nBarras || nBarras < 1) return out;
    if (!n) { for (let k = 0; k < nBarras; k++) out.push(0); return out; }
    let sum = 0;
    for (let i = 0; i < n; i++) sum += freqData[i];
    let energia = _clamp01((sum / n) / 255 * 3.4);
    let mitad = (nBarras - 1) / 2;
    for (let b = 0; b < nBarras; b++) {
      let d = mitad > 0 ? Math.abs(b - mitad) / mitad : 0;          // 0 centre .. 1 edge
      let idx = Math.min(n - 1, Math.floor(Math.pow(d, 1.6) * (n * 0.55)));
      let banda = freqData[idx] / 255;
      let ventana = 0.35 + 0.65 * Math.pow(Math.cos(d * Math.PI / 2), 1.3);
      out.push(_clamp01((banda * 0.45 + energia * 0.85) * ventana));
    }
    return out;
  }

  // Rises fast, falls slowly.
  function suavizar(prev, next, sube, baja) {
    if (sube == null) sube = 0.5;
    if (baja == null) baja = 0.18;
    let f = next > prev ? sube : baja;
    return prev + (next - prev) * f;
  }

  // ═══ 4 · Words and microphone ═══
  // What speech models really get wrong is the technical English inside Spanish («hacé
  // commit» → «hace que mid»): all of them, so it is fixed in the TEXT, at no cost. Add a
  // rule for each mistake heard in real dictations, and be conservative: only sequences that
  // aren't valid Spanish, or tied to their context («comité» and «merch» only after a form of
  // «hacer»: «el comité de vecinos» stays as it is).

  // JS's \b is ASCII and sees a border between «t» and «é».
  const L = 'a-záéíóúüñ';
  function regla(patron, reemplazo) {
    return [new RegExp(`(?<![${L}])(?:${patron})(?![${L}])`, 'gi'), reemplazo];
  }

  // The forms of «hacer», captured so that the verb stays.
  const HACER = `(hac[${L}]*|hag[${L}]*)`;

  const REGLAS = [
    regla('que\\s+mid', 'commit'),
    regla(`${HACER}(\\s+(?:un|una|el)\\s+|\\s+)comité(s?)`, '$1$2commit$3'),
    regla('comits?', 'commit'),

    // the programs
    regla('yarvis|yarbis|jarbis|harvis|iarvis|jarvis', 'Jarvis'),
    regla('[ck]l[ao]u?de?\\s+cou?de?', 'Claude Code'),
    regla('claude', 'Claude'),
    regla('[ck][óo]dex', 'Codex'),
    regla('g[ée]minis?|yemini|llemini', 'Gemini'),
    regla('kwen|quen|cu[ée]n', 'qwen'),
    regla('open\\s?code', 'opencode'),
    regla('anti\\s?gravit[iy]', 'antigravity'),
    regla('t[ei]\\s?mux|t\\s?mux', 'tmux'),

    // development words, split or spelt as they sound
    regla('front[\\s-]?end', 'frontend'),
    regla('back[\\s-]?end', 'backend'),
    regla('dash\\s?boa?rd?', 'dashboard'),
    regla('work[\\s-]?flo[uw]?w?', 'workflow'),
    regla('local\\s?host', 'localhost'),
    regla('puch', 'push'),
    regla('deploi|diploi', 'deploy'),
    regla(`${HACER}(\\s+(?:un|una|el)\\s+|\\s+)merch`, '$1$2merge'),
    regla('canban|camban|kanb[áa]n', 'kanban'),
    regla('previu|prebiu|pre\\s?viu', 'preview'),
    regla('mokap|mok\\s?ap|mock\\s?up', 'mockup'),
    regla('scroll\\s?bar|escrol\\s?bar', 'scrollbar'),
    regla('web\\s?builder', 'Web Builder'),
    // «Saldívar» is also a surname: only after an article
    regla(`(el|la|del|al|este|ese)\\s+sald[íi]var`, '$1 sidebar'),
    regla('s[áa]id\\s?bar|said\\s?bar', 'sidebar'),
    regla('o\\s+k', 'ok'),
  ];

  // Idempotent: what comes out matches no rule.
  function corregirJerga(texto) {
    let t = (texto == null) ? '' : String(texto);
    for (const [re, rep] of REGLAS) t = t.replace(re, rep);
    return t;
  }

  // The three usual causes of a bad dictation that no model can fix. Healthy = peaks at
  // −12…−6 dBFS; too low under −24; clipping at |x| ≥ 0.99. «Hands-Free» in the name =
  // a Bluetooth headset in phone mode (8-16 kHz).
  function diagnosticoMic({ picoDb, clips, etiqueta } = {}) {
    if (/hands-?free/i.test(etiqueta || '')) return 'bluetooth';
    if (typeof picoDb !== 'number') return null;
    if ((clips || 0) >= 3) return 'saturado';
    if (picoDb < -24) return 'bajo';
    return null;
  }

  // Why the microphone didn't open, in words. `seguro` = window.isSecureContext.
  function motivoMicrofono(err, seguro) {
    if (!seguro) return 'El navegador solo presta el micrófono en localhost o con https.';
    const n = (err && err.name) || '';
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'El micrófono está bloqueado. Permitilo desde el candado de la barra de direcciones.';
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No encontré ningún micrófono conectado.';
    if (n === 'NotReadableError' || n === 'AbortError') return 'Otro programa está usando el micrófono.';
    return 'No pude abrir el micrófono.';
  }

  const api = { resolverDestino, TOQUE_MS, DOBLE_TOQUE_MS, esDobleToque, crearTecla,
                alPararRecorder, flujo, suavizar, corregirJerga, diagnosticoMic, motivoMicrofono };
  root.JarvisVozPure = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

})(typeof window !== 'undefined' ? window : globalThis);
