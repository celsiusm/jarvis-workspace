'use strict';
// JARVIS — window.JarvisVoz: dictation. Hold the key, speak, release: what you said is
// typed where you point (a terminal, an entry box, a chat). Two taps keep it on; Esc
// cancels. The microphone of an entry box does the same with a click.
//
//   JarvisVoz.alternar(textarea?)    start / finish with a button; with a textarea, the
//                                    text goes there, at the caret
//   JarvisVoz.apretar() · soltar() · cancelar() · grabando() · destino()
//   window event `jw-voz` {grabando, caja}: a button can show that it is listening
//
// The KEY does nothing until the person turns it on (Ajustes → Avisos y voz) and it never
// opens a dialog: Alt is also Alt+Tab, Alt+B… A click on a microphone is a question: if
// something is missing, that is when it is explained.
//
// Pure decisions: voz-pure.js. Which key it is: controles.js. What the mouse points at:
// foco-hover.js. What is on screen: `window.JarvisVozHost` (workspace.js): proyecto() ·
// terminales() → ids · activa() → id · nombre(id) · escribir(id, text) → '' or why not ·
// jarvis: { visible(), caja(), abrir(), enviar(text) } · agente: { caja(), nombre() }.
//
// Rules that don't break:
//   · The microphone and the speech model are touched only when the person asks to dictate,
//     and once it is known that it can be transcribed. Never on load, focus or hover.
//   · Each dictation is its own from end to end (target, audio, text) and they arrive in
//     order: starting another one never loses nor overwrites the previous.
(function (global) {
  const P = global.JarvisVozPure;
  const C = global.JarvisControls;
  const H = () => global.JarvisVozHost;
  const T = (s) => global.JarvisI18n?.t?.(s) ?? s;

  // '1' on · '0' off · nothing: on only if this Jarvis can already transcribe (whoever
  // dictated before this setting existed keeps their key).
  const K_TECLA = 'jarvis.voz.tecla';
  const preferencia = () => { try { return localStorage.getItem(K_TECLA); } catch { return null; } };
  const recordar = (v) => { try { localStorage.setItem(K_TECLA, v); } catch { /* no storage */ } };

  // People let go of the key BEFORE finishing the last word: it keeps listening until
  // there are COLA_SILENCIO_MS of silence, COLA_MAX_MS at most. COLA_MIN_MS lets the last
  // sound reach the recorder. Without a meter (no WebAudio) it waits the maximum.
  const COLA_MAX_MS = 2000, COLA_MIN_MS = 400, COLA_SILENCIO_MS = 700;
  // Opening the microphone from scratch takes 1-3 s on Windows and ate the start of each
  // sentence: it stays open for a minute after a dictation.
  const MIC_CALIENTE_MS = 60_000;
  const MAX_REVIVIDAS = 3;          // a microphone that is really dead isn't reopened for ever
  // Against hanging, not for speed: late is better than lost. The local engine takes a
  // while to load the first time.
  const TOPE_MS = 30_000, TOPE_FRIO_MS = 150_000;
  const AUDIO_MIN = 1024;           // less than this is only the header of the file
  // A quick press (Alt+Tab, Alt+B) never gets to show anything on screen.
  const ASOMA_MS = P.TOQUE_MS + 20;

  let actual = null;                // the dictation being recorded, or in its tail
  let pedido = null;                // { caja } when a button started it
  let entregas = Promise.resolve(); // they arrive in the order they were said
  let avisadoBluetooth = false;     // once per visit

  // ═══ The key ═══
  const tecla = P.crearTecla({
    reloj: () => performance.now(),
    empezar, enviar: soltarDictado, descartar: () => descartar(actual),
    fijar: () => pildora.fijado(),
    toque: () => { if (preferencia() === '1') pildora.decir(T('Mantené {k} y hablá. Dos toques lo dejan fijo.').replace('{k}', () => C.label('mic-ptt')), 'pista', destino()); },
  });
  const esLaTecla = (e) => !C.capturando() && preferencia() !== '0' && C.esAtajo('mic-ptt', e);

  // In a text field the key waits to be a hold: writing also uses Alt.
  let _enTexto = 0;
  const soltarEspera = () => { const habia = !!_enTexto; clearTimeout(_enTexto); _enTexto = 0; return habia; };

  // Capture: before xterm or a dialog takes the event.
  document.addEventListener('keydown', (e) => {
    if (C.capturando()) return;       // Ajustes is waiting for a key
    if (e.code === 'Escape' && tecla.activa()) {
      e.preventDefault(); e.stopImmediatePropagation();     // this Esc closes nothing else
      _bip('fin');
      tecla.cancelar();
      return;
    }
    if (!esLaTecla(e)) { soltarEspera(); tecla.otraTecla(); return; }
    if (!tecla.activa()) {
      if (global.ui.hayDialogo()) return;
      const enTexto = global.FocoHover.esEditable(e.target) && !e.target.classList?.contains('xterm-helper-textarea');
      if (enTexto) {
        if (C.esModificadora(e.code) && !e.repeat) { soltarEspera(); _enTexto = setTimeout(() => { _enTexto = 0; tecla.apretar(); }, P.TOQUE_MS); }
        return;
      }
    }
    e.preventDefault();
    if (!e.repeat) tecla.apretar();
  }, true);
  document.addEventListener('keyup', (e) => {
    if (soltarEspera() || !tecla.activa() || !esLaTecla(e)) return;
    // A lone Alt opens the browser's menu on Windows when it is released, and the focus leaves the page.
    e.preventDefault();
    tecla.soltar();
  }, true);
  document.addEventListener('mousedown', (e) => {
    if (!esLaTecla(e)) return;
    // Left, middle and right respect what can be clicked; back and forward are free. (xterm
    // moves its own textarea under the cursor on every middle or right click.)
    const clickeable = e.target.closest?.('button, a, input, textarea:not(.xterm-helper-textarea), select, .dialog-scrim');
    if (!tecla.activa() && e.button < 3 && clickeable) return;
    e.preventDefault();
    tecla.apretar();
  }, true);
  document.addEventListener('mouseup', (e) => { if (tecla.activa() && esLaTecla(e)) tecla.soltar(); }, true);
  window.addEventListener('blur', () => { soltarEspera(); tecla.irse({
    enIframe: document.activeElement?.tagName === 'IFRAME', huboVoz: !!actual?.vozTs,
  }); });

  // Hidden or closed tab: a pinned dictation is finished (and sent) BEFORE letting go of the
  // microphone, which is never held in the background.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    if (tecla.fija()) tecla.soltar();
    mic.soltar(true);
  });
  window.addEventListener('pagehide', () => mic.soltar(true));

  // ═══ The microphone ═══
  const mic = {
    stream: null, reloj: 0,
    async abrir() {
      clearTimeout(this.reloj);
      if (this.stream?.getAudioTracks().some((t) => t.readyState === 'live')) return this.stream;
      // Explicit, not {audio: true}: with echo cancellation Chrome takes the microphone
      // through Windows' «communications» path and degrades it for every other program. The
      // three filters also clip the start of the words (measured: worse text with them).
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      return this.stream;
    },
    enfriar() {
      clearTimeout(this.reloj);
      this.reloj = setTimeout(() => this.soltar(), MIC_CALIENTE_MS);
    },
    soltar(yaMismo) {
      if (!yaMismo && actual) { this.enfriar(); return; }      // never in the middle of a dictation
      clearTimeout(this.reloj);
      this.stream?.getTracks().forEach((t) => t.stop());
      this.stream = null;
    },
  };

  // ═══ Can it be transcribed? ═══
  let _listo = false;
  async function motor() {        // 'listo', or why not: 'descargando' | 'sin_modelo' | 'sin_motor'
    if (_listo) return 'listo';
    try {
      const r = await fetch('/api/voice/setup');
      const d = r.ok ? await r.json() : { lista: true };    // if this fails, the transcription will say why
      _listo = d.lista === true;
      return _listo ? 'listo' : d.local;
    } catch { return 'listo'; }
  }
  // Asked for by a click on a microphone: what is missing, and the way to have it.
  async function guia(falta) {
    const bajar = falta === 'sin_modelo';
    const v = await global.ui.dialogo({
      titulo: T('Falta un paso para dictar'), ancho: 'sm',
      descripcion: T(bajar
        ? 'Tu voz se transcribe en esta computadora. La primera vez hay que bajar el motor: 640 MB, una sola vez; después anda sin internet. Si preferís no bajarlo, Groq lo hace gratis en sus servidores.'
        : 'El motor de voz de esta computadora no está instalado. Groq transcribe gratis en sus servidores: alcanza con crear una clave.'),
      acciones: [{ texto: T('Usar Groq'), valor: 'groq', primaria: !bajar },
        ...(bajar ? [{ texto: T('Bajar el motor'), valor: 'bajar', primaria: true }] : [])],
    });
    if (v === 'groq') global.JarvisGroqSetup?.abrir?.();
    if (v !== 'bajar') return;
    const r = await fetch('/api/voice/local', { method: 'POST' }).catch(() => null);
    if (r?.ok) { global.toast?.(T('Bajando el motor de voz. Te aviso cuando esté.'), 'info', 6000); return; }   // live event `voz_motor`
    const d = await r?.json().catch(() => null);
    global.toast?.(d?.detail || T('No se pudo empezar la descarga. Probá de nuevo.'), 'error', 9000);
  }
  function sinMotor(motivo) {
    _listo = false;
    global.toast?.(motivo, 'error', 12000,
      { accion: { texto: T('Usar Groq'), alHacer: () => global.JarvisGroqSetup?.abrir?.() } });
  }
  // The server loads the local model while the person speaks. If it won't be able to, stop
  // here and say why.
  async function calentar(yo) {
    let d = null;
    try { const r = await fetch('/api/voice/prewarm', { method: 'POST' }); if (r.ok) d = await r.json(); } catch { /* the transcription will say it */ }
    yo.frio = d?.estado === 'cargando';
    if (d?.estado !== 'error' || yo.descartado || yo !== actual) return;
    tecla.abortar();
    descartar(yo);
    sinMotor(d.error || T('El motor de voz no arrancó.'));
  }

  // ═══ One dictation ═══
  const visible = (el) => !!el?.offsetParent;
  // The entry box that has the caret, unless the mouse is over ANOTHER terminal.
  function cajaConFoco() {
    const a = document.activeElement;
    if (!a || !(a.tagName === 'TEXTAREA' || a.tagName === 'INPUT') || a.type === 'password' || a.classList?.contains('xterm-helper-textarea')) return null;
    const h = global.FocoHover.hover();
    if (h?.type === 'terminal' && !document.getElementById(`terminal-card-${h.id}`)?.contains?.(a)) return null;
    return a;
  }
  function destino() {
    const h = H(), caja = pedido?.caja || cajaConFoco();
    if (caja) return { type: 'caja', caja };
    return P.resolverDestino({
      agente:          !!h.agente.caja(),
      proyectoAbierto: !!h.proyecto(),
      jarvisVisible:   h.jarvis.visible(),
      fijado:          global.FocoHover.fijado(),
      hover:           global.FocoHover.hover(),
      terminales:      h.terminales(),
      activaId:        h.activa(),
    });
  }
  function nombreDe(d) {
    if (d.type === 'terminal') return H().nombre(d.id);
    return d.type === 'agente' ? H().agente.nombre() : d.type === 'jarvis' ? 'Jarvis' : T('Te escucho');
  }
  function lugarDe(d) {
    if (d?.type === 'caja') return d.caja.closest('.cmp') || d.caja;
    if (d?.type === 'terminal') return document.getElementById(`terminal-card-${d.id}`);
    return document.getElementById(d?.type === 'agente' ? 'jw-agente-main' : 'orch-panel');
  }
  const avisar = (yo, grabando) => {
    if (!!yo.anunciado === grabando) return;
    yo.anunciado = grabando;
    window.dispatchEvent(new CustomEvent('jw-voz', { detail: { grabando, caja: yo.destino.caja || null } }));
  };

  // false = nobody to talk to (the key is free again).
  function empezar() {
    actual?.cerrar?.();                 // the tail of the previous one closes now and goes its way
    const d = destino();
    if (d?.type !== 'caja' && global.JarvisPagina?.abierta?.()) return false;      // Ajustes or Memoria cover the rest
    if (!d) {
      if (!pedido && preferencia() !== '1') return false;      // they haven't turned the key on: not a word
      // Two different reasons: no project open, or SEVERAL terminals and the mouse on none.
      pildora.decir(T(H().proyecto() ? 'Poné el mouse sobre una terminal para hablarle'
                                     : 'Abrí un proyecto para hablarle a Jarvis'), 'avisa');
      return false;
    }
    const yo = actual = { destino: d, boton: !!pedido, partes: [], pico: 0, clips: 0, vozTs: 0, revividas: 0, desde: performance.now() };
    grabar(yo);
    return true;
  }

  async function grabar(yo) {
    if (!_listo) {
      const m = await motor();
      if (!yo.boton && preferencia() === null && m !== 'descargando') recordar(m === 'listo' ? '1' : '0');
      if (yo.descartado) return;
      if (m !== 'listo') {
        tecla.abortar();
        descartar(yo);
        if (yo.boton && m !== 'descargando') guia(m);
        else if (yo.boton || preferencia() === '1') {
          pildora.decir(T(m === 'descargando' ? 'El motor de voz se está descargando. Te aviso cuando esté.'
            : 'Falta el motor de voz: bajalo en Ajustes → Avisos y voz.'), 'avisa', yo.destino);
        }
        return;
      }
    }
    yo.asoma = setTimeout(() => {
      if (yo.descartado || yo.soltado) return;
      pildora.grabar(yo);
      if (tecla.fija()) pildora.fijado();
      avisar(yo, true);
    }, yo.boton ? 0 : Math.max(0, ASOMA_MS - (performance.now() - yo.desde)));
    calentar(yo);
    let stream;
    try { stream = await mic.abrir(); } catch (e) {
      tecla.abortar();
      descartar(yo);
      pildora.decir(T(P.motivoMicrofono(e, global.isSecureContext !== false)), 'avisa', yo.destino);
      return;
    }
    if (yo.descartado) { mic.enfriar(); return; }
    if (yo.soltado) {      // released while the microphone was still opening: nothing was recorded
      mic.enfriar();
      if (actual === yo) actual = null;
      pildora.decir(T('El micrófono recién se estaba abriendo. Probá de nuevo.'), 'avisa', yo.destino);
      return;
    }
    armar(yo, stream);
    yo.bip = setTimeout(() => { yo.bip = 0; _bip('inicio'); }, ASOMA_MS);      // once it can't be a tap
  }

  // Puts a recorder on `stream`: at the start, and when the microphone comes back.
  function armar(yo, stream) {
    const trozos = [];
    const rec = yo.rec = new MediaRecorder(stream);
    yo.etiqueta = stream.getAudioTracks()[0]?.label || '';
    rec.ondataavailable = (e) => { if (e.data.size) trozos.push(e.data); };
    rec.onstop = () => {
      medidor.parar();
      yo.rec = null;
      const audio = new Blob(trozos, { type: 'audio/webm' });
      if (audio.size >= AUDIO_MIN) yo.partes.push(audio);
      const que = P.alPararRecorder(yo);
      if (que === 'enviar') transcribirYEntregar(yo);
      else if (que === 'revivir') revivir(yo);
    };
    rec.start();
    medidor.empezar(yo, stream);
  }

  // The recorder stopped BY ITSELF with the key down (the device dropped). It isn't a
  // release: it is armed again and what was said so far stays in `partes`.
  async function revivir(yo) {
    if (document.visibilityState === 'hidden') { tecla.soltar(); return; }
    let stream = null;
    if (++yo.revividas <= MAX_REVIVIDAS) {
      console.warn(`[voz] the microphone dropped in the middle; reconnecting (${yo.revividas}/${MAX_REVIVIDAS})`);
      mic.soltar(true);
      try { stream = await mic.abrir(); } catch { /* below */ }
    }
    if (yo.descartado || yo.soltado) { mic.enfriar(); return; }   // the release already sent what there was
    if (stream) { armar(yo, stream); return; }
    pildora.decir(T('El micrófono se cortó. Al soltar se manda lo que llegaste a decir.'), 'avisa', yo.destino);
  }

  function soltarDictado() {
    const yo = actual;
    if (!yo || yo.soltado) return;
    yo.soltado = true;
    avisar(yo, false);
    if (yo.bip) { clearTimeout(yo.bip); yo.bip = 0; } else if (yo.rec) _bip('fin');
    if (!yo.rec) {
      // The microphone was still opening (grabar() says so) or died and never came back:
      // a partial dictation is better than none.
      if (yo.partes.length) transcribirYEntregar(yo);
      return;
    }
    // For the person it ended HERE; the tail goes on underneath.
    pildora.pensar(yo);
    const t0 = performance.now();
    const mirar = setInterval(() => {
      const ahora = performance.now();
      if (ahora - t0 >= COLA_MIN_MS && yo.vozTs && ahora - yo.vozTs >= COLA_SILENCIO_MS) yo.cerrar?.();
    }, 120);
    const tope = setTimeout(() => yo.cerrar?.(), COLA_MAX_MS);
    yo.cerrar = () => {
      yo.cerrar = null;
      clearInterval(mirar);
      clearTimeout(tope);
      // The recorder's onstop sends it: only then does the audio exist.
      try { yo.rec?.stop(); } catch { /* already stopped */ }
      setTimeout(() => transcribirYEntregar(yo), 1500);     // in case onstop never comes
    };
  }

  // Stops WITHOUT sending (a tap, Alt+Tab, Esc).
  function descartar(yo) {
    if (!yo) return;
    yo.descartado = true;
    clearTimeout(yo.bip);
    clearTimeout(yo.asoma);
    avisar(yo, false);
    try { yo.rec?.stop(); } catch { /* already stopped */ }
    if (actual === yo) { actual = null; pildora.ocultar(); }
    mic.enfriar();
  }

  // ═══ Text ═══
  function transcribirYEntregar(yo) {
    if (yo.enviado || yo.descartado) return;
    yo.enviado = true;
    mic.enfriar();
    const texto = transcribir(yo);       // leaves now; the delivery waits for its turn
    entregas = entregas.then(async () => {
      let aviso = '';
      try { aviso = await entregar(yo, await texto); } catch (e) { aviso = T('No se pudo escribir lo que dictaste: {m}').replace('{m}', () => e.message); }
      if (actual === yo) { actual = null; pildora.ocultar(); }
      if (!aviso) return;
      if (actual) global.toast?.(aviso, 'warning');      // already speaking again: the pill belongs to that one
      else pildora.decir(aviso, 'avisa', yo.destino);
    });
  }

  // Each part goes in its own request (two webm files can't be glued) and the texts are
  // joined in order. Never rejects.
  async function transcribir(yo) {
    if (!yo.partes.length) return { texto: '' };
    const corte = new AbortController();
    const tope = setTimeout(() => corte.abort(), yo.frio ? TOPE_FRIO_MS : TOPE_MS);
    const una = async (audio) => {
      const fd = new FormData();
      fd.append('audio', audio, 'audio.webm');
      try {
        const r = await fetch('/api/voice/transcribe', { method: 'POST', body: fd, signal: corte.signal });
        const d = await r.json().catch(() => ({}));
        if (r.ok) return { texto: (d.text || '').trim() };
        // 503 = the local model doesn't load: the detail says why and how to fix it.
        return r.status === 503 ? { sinMotor: d.detail } : { error: T('No se pudo transcribir. Probá de nuevo.') };
      } catch {
        return { error: T(corte.signal.aborted ? 'La transcripción tardó demasiado. Probá de nuevo.'
                                               : 'Se cortó la conexión con Jarvis mientras transcribía.') };
      }
    };
    const rs = await Promise.all(yo.partes.map(una));
    clearTimeout(tope);
    return {
      texto: rs.map((r) => r.texto).filter(Boolean).join(' '),
      error: rs.find((r) => r.error)?.error,
      sinMotor: rs.find((r) => r.sinMotor)?.sinMotor,
    };
  }

  const _AVISO_MIC = {
    bajo:      'El micrófono se escuchó muy bajo: acercate o subí el nivel de entrada.',
    saturado:  'El micrófono satura: bajá el nivel de entrada.',
    bluetooth: 'Auricular Bluetooth en modo llamada: se escucha peor. Mejor uno con cable o USB.',
  };

  // Leaves the text where it goes. Returns what to say ('' = nothing).
  async function entregar(yo, r) {
    const d = yo.destino;
    const diag = P.diagnosticoMic({
      picoDb: yo.pico > 0 ? 20 * Math.log10(yo.pico) : null, clips: yo.clips, etiqueta: yo.etiqueta,
    });
    const texto = P.corregirJerga(r.texto);
    if (!texto) {
      if (r.sinMotor) { sinMotor(r.sinMotor); return ''; }
      // If the capture was bad, saying so is more useful than «I didn't get that».
      return r.error || T(_AVISO_MIC[diag] || 'No te entendí. Probá de nuevo.');
    }
    if (d.type === 'terminal') {
      // A terminal seen as a chat has its own entry box.
      const caja = document.getElementById(`terminal-card-${d.id}`)?.querySelector?.('textarea.cmp-ta');
      if (visible(caja)) insertar(caja, texto);
      else {
        const motivo = H().escribir(d.id, texto + ' ');      // so the next one doesn't stick to this
        if (motivo) return T(motivo);
      }
    } else if (d.type === 'jarvis' && d.manosLibres) {
      // Nothing on screen but Jarvis to talk to: it is sent, and the panel opens to see the answer.
      H().jarvis.abrir();
      global.FocoHover.fijar({ type: 'jarvis' });
      H().jarvis.enviar(texto);
    } else {
      const caja = d.type === 'caja' ? d.caja : H()[d.type].caja();
      if (!caja?.isConnected) return T('El lugar donde ibas a escribir ya no está. Dijiste: «{x}»').replace('{x}', () => texto);
      insertar(caja, texto);
    }
    // It arrived, but the capture is eating words: say so all the same.
    if (diag === 'saturado') return T(_AVISO_MIC.saturado);
    if (diag === 'bluetooth' && !avisadoBluetooth) { avisadoBluetooth = true; return T(_AVISO_MIC.bluetooth); }
    return '';
  }

  // At the caret, never over what was written, as if typed: Ctrl+Z undoes it and the box
  // hears `input` (its height, its button, its draft).
  function insertar(caja, texto) {
    caja.focus();
    const antes = caja.value.slice(0, caja.selectionStart ?? caja.value.length);
    const x = (antes && !/\s$/.test(antes) ? ' ' : '') + texto;
    if (document.execCommand?.('insertText', false, x)) return;
    const i = caja.selectionStart ?? caja.value.length, j = caja.selectionEnd ?? i;
    caja.value = caja.value.slice(0, i) + x + caja.value.slice(j);
    caja.setSelectionRange(i + x.length, i + x.length);
    caja.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // ═══ The meter ═══
  // Reads the real stream: moves the bars of the pill, knows when the person stopped
  // talking (the tail) and how well the microphone is heard.
  const medidor = {
    ctx: null, cuadro: 0,
    empezar(yo, stream) {
      this.parar();
      let analizador;
      try {
        this.ctx = new (global.AudioContext || global.webkitAudioContext)();
        analizador = this.ctx.createAnalyser();
        analizador.fftSize = 256;
        analizador.smoothingTimeConstant = 0.55;
        this.ctx.createMediaStreamSource(stream).connect(analizador);
      } catch { this.ctx = null; return; }      // no Web Audio: it dictates all the same, without bars
      const espectro = new Uint8Array(analizador.frequencyBinCount);
      const onda = new Float32Array(analizador.fftSize);
      const quieto = global.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const barras = quieto ? [] : pildora.barras();
      const alto = barras.map(() => 0);
      const tick = () => {
        analizador.getFloatTimeDomainData(onda);
        let max = 0;
        for (const x of onda) {
          const a = Math.abs(x);
          if (a > max) max = a;
          if (a >= 0.99) yo.clips++;
        }
        if (max > yo.pico) yo.pico = max;
        // Is there VOICE in this frame? Relative to the loudest of this dictation (25 %), with
        // a floor of 0.004 (≈ -48 dBFS, in step with the silence trim of voice.py): works the
        // same with a quiet microphone and from a distance.
        if (max > Math.max(0.004, yo.pico * 0.25)) yo.vozTs = performance.now();
        if (barras.length) {
          analizador.getByteFrequencyData(espectro);
          const nuevo = P.flujo(espectro, barras.length);
          barras.forEach((b, i) => {
            alto[i] = P.suavizar(alto[i], nuevo[i]);
            b.style.transform = `scaleY(${(0.14 + alto[i] * 0.86).toFixed(3)})`;
          });
        }
        this.cuadro = requestAnimationFrame(tick);
      };
      tick();
    },
    parar() {
      cancelAnimationFrame(this.cuadro);
      this.ctx?.close().catch(() => {});
      this.ctx = null;
    },
  };

  // Two soft notes, up to start and down to finish: the person looks elsewhere while
  // speaking. Silent with the sound off.
  function _bip(cual) {
    if (!global.JarvisSonido?.get?.()) return;
    global.JarvisSonido.tocar(cual === 'inicio'
      ? [{ freq: 587.33, start: 0, dur: 0.07 }, { freq: 880.00, start: 0.06, dur: 0.11 }]
      : [{ freq: 784.00, start: 0, dur: 0.07 }, { freq: 523.25, start: 0.06, dur: 0.12 }], 'sine', 0.10);
  }

  // ═══ The pill ═══
  // It sits ON TOP of whoever is listening (never below: it would cover the line where the
  // text is going to land) and says who it is and how to finish.
  const pildora = {
    el: null, reloj: 0,
    armar() {
      if (this.el) return this.el;
      const el = this.el = document.createElement('div');
      el.id = 'jw-voz';
      el.className = 'voz';
      el.setAttribute('role', 'status');
      el.setAttribute('data-i18n-skip', '');       // the texts arrive translated
      el.innerHTML = `<span class="voz-orbe">${global.icon('mic', 15)}</span>`
        + `<span class="voz-ondas" aria-hidden="true">${'<i></i>'.repeat(13)}</span>`
        + '<span class="voz-txt"></span><span class="voz-pista"></span>';
      document.body.appendChild(el);
      return el;
    },
    barras() { return [...this.armar().querySelectorAll('.voz-ondas i')]; },
    mostrar(modo, texto, pista, lugar) {
      const el = this.armar();
      clearTimeout(this.reloj);
      el.dataset.modo = modo;
      el.querySelector('.voz-txt').textContent = texto;
      el.querySelector('.voz-pista').textContent = pista || '';
      if (lugar !== undefined) this.ubicar(lugar);
      this.encajar();
      el.classList.add('visible');
    },
    // Nothing is cut in half on a narrow terminal: first the waves go, then the name (the
    // pill is already on top of it) and only then how to finish.
    encajar() {
      const el = this.el, pista = el.querySelector('.voz-pista');
      el.dataset.sin = '';
      for (const sin of ['ondas', 'ondas txt', 'pista']) {
        if (pista.scrollWidth <= pista.clientWidth) return;
        el.dataset.sin = sin;
      }
    },
    // Centred at the top of the terminal or chat; above an entry box; at the bottom of the
    // window without a target in sight.
    ubicar(lugar) {
      const el = this.el, z = global.JarvisEscala?.zoom?.() || 1;
      const r = lugar?.offsetParent ? lugar.getBoundingClientRect() : null;
      const caja = !!r && r.height < 260 && !/^(terminal-card-|jw-agente|orch-)/.test(lugar.id);
      el.classList.toggle('sobre', !!r && !caja);
      el.classList.toggle('arriba', caja);
      el.dataset.en = lugar?.id || '';
      el.style.left = r ? `${(r.left + r.width / 2) / z}px` : '';
      el.style.top = r ? `${r.top / z}px` : '';
      el.style.maxWidth = r ? `${Math.max(180, r.width / z - 16)}px` : '';
    },
    grabar(yo) {
      this.mostrar('graba', nombreDe(yo.destino), T('soltá {k} para terminar').replace('{k}', () => C.label('mic-ptt')), lugarDe(yo.destino));
    },
    fijado() {
      if (!this.el || !actual) return;
      this.el.querySelector('.voz-pista').textContent = actual.boton ? T('Tocá el micrófono para terminar · Esc cancela')
        : T('{k} termina · Esc cancela').replace('{k}', () => C.label('mic-ptt'));
      this.encajar();
    },
    pensar(yo) { this.mostrar('piensa', T(yo.frio ? 'Preparando el motor de voz…' : 'Transcribiendo…')); },
    decir(texto, modo, d) {
      this.mostrar(modo, texto, '', d ? lugarDe(d) : null);
      this.reloj = setTimeout(() => { if (!actual) this.ocultar(); }, Math.min(9000, 1800 + texto.length * 45));
    },
    ocultar() { this.el?.classList.remove('visible'); },
  };

  global.JarvisVoz = {
    apretar: () => { if (preferencia() !== '0') tecla.apretar(); },
    soltar: () => tecla.soltar(),
    alternar(caja) {
      if (tecla.activa()) { tecla.soltar(); return; }
      pedido = { caja: caja || null };
      tecla.apretar();
      pedido = null;
      tecla.fijarYa();
    },
    cancelar: () => tecla.cancelar(),
    grabando: () => tecla.activa(),
    destino,
  };
})(window);
