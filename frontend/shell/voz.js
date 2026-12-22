'use strict';
// ─── Voz: dictar ─────────────────────────────────────────────────────────────
// Mantenés la tecla, hablás, soltás: el texto queda escrito en la terminal (o el
// chat) que estás apuntando. Dos toques dejan el dictado fijo; Esc lo cancela.
// Se carga cuando la página ya está quieta, o al primer apretón (controles.js).
//
//   JarvisVoz.apretar() / soltar()   lo que hace la tecla
//   JarvisVoz.alternar()             empezar / terminar con un botón (dictado fijo)
//   JarvisVoz.cancelar() · grabando() · destino()
//
// Las decisiones puras (destino, toques, medidor, jerga) están en voz-pure.js; qué
// tecla es, en controles.js; a qué apunta el mouse, en foco-hover.js. Lo que hay en
// la pantalla lo presta workspace.js en `window.JarvisVozHost`:
//   proyecto() · terminales() → ids · activa() → id · nombre(id) · escribir(id, texto)
//   → '' o el motivo · jarvis: { visible(), caja(), estado(s), abrir(), enviar(t), mandar() }
//   · agente: { caja(), nombre() }          (caja = el <textarea> del chat)
//
// Reglas que no se rompen:
//   · El micrófono y el modelo de voz se tocan SOLO al apretar la tecla, y después de
//     saber que se puede transcribir. Nunca al cargar, con el foco o con el mouse:
//     alguien que no usa la voz veía el pedido de permiso y la luz de «micrófono en
//     uso» sin haber tocado nada.
//   · Cada dictado es suyo de punta a punta (destino, audio, texto) y se entregan en
//     orden: empezar otro nunca pierde ni pisa el anterior.
(function (global) {
  const P = global.JarvisVozPure;
  const C = global.JarvisControls;
  const H = () => global.JarvisVozHost;
  const T = (s) => global.JarvisI18n?.t?.(s) ?? s;

  // Preferencias (⚙ → Voz).
  const _pref = (k, def) => {
    try { const v = localStorage.getItem('jarvis.voz.' + k); return v === null ? def : v === '1' || v === 'on'; }
    catch { return def; }
  };
  const quiere = {
    traducir: () => _pref('traducir', false),       // el dictado sale en inglés
    enviar:   () => _pref('autoenviar', false),     // manda el mensaje a Jarvis sin apretar ↵
    bip:      () => _pref('sonido', true),          // un tono al empezar y al terminar
  };

  // Cola al soltar: el usuario suele soltar ANTES de terminar de decir la última
  // palabra (pedido 2026-07-09), así que se sigue capturando hasta que haya
  // COLA_SILENCIO_MS de silencio, con COLA_MAX_MS de tope. COLA_MIN_MS evita
  // cerrar antes de que el último fonema llegue al recorder. Sin medidor (sin
  // WebAudio) espera el tope: nunca corta a ciegas.
  const COLA_MAX_MS = 2000, COLA_MIN_MS = 400, COLA_SILENCIO_MS = 700;
  // El micrófono queda abierto un minuto tras dictar: abrirlo de cero tarda ~1-3 s
  // en Windows/WSL y se comía el arranque de cada frase.
  const MIC_CALIENTE_MS = 60_000;
  const MAX_REVIVIDAS = 3;          // mic muerto de verdad: no loopear re-abriéndolo
  // Topes anti-cuelgue, no de UX: preferimos entregar tarde antes que perder lo
  // dictado. El motor local, la primera vez, tarda en cargar.
  const TOPE_MS = 30_000, TOPE_FRIO_MS = 150_000;
  const AUDIO_MIN = 1024;           // menos que esto no es audio, es el encabezado

  let actual = null;                // el dictado en curso o en su cola
  let entregas = Promise.resolve(); // los dictados llegan en el orden en que se dijeron
  let avisadoBluetooth = false;     // una vez por sesión

  // ═══ La tecla ═══
  const tecla = P.crearTecla({
    reloj: () => performance.now(),
    empezar, enviar: soltarDictado, descartar: () => descartar(actual),
    fijar: () => pildora.fijado(),
    toque: () => pildora.decir(T('Mantené {k} y hablá. Dos toques lo dejan fijo.').replace('{k}', () => C.label('mic-ptt')), 'pista', destino()),
  });

  // Capture: antes de que xterm o un modal se coman el evento.
  document.addEventListener('keydown', (e) => {
    if (C.capturando()) return;       // Configuración está esperando una tecla
    if (e.code === 'Escape' && tecla.activa()) {
      // Que este Esc no des-maximice una card, cierre algo ni llegue al PTY.
      e.preventDefault(); e.stopImmediatePropagation();
      _bip('fin');
      tecla.cancelar();
      return;
    }
    if (!C.esAtajo('mic-ptt', e)) { tecla.otraTecla(); return; }
    if (!tecla.activa()) {
      if (document.querySelector('.dialog-scrim')) return;      // un diálogo es dueño del teclado
      const enTexto = global.FocoHover.esEditable(e.target) && !e.target.closest?.('.terminal-card');
      if (enTexto && !C.esModificadora(e.code)) return;
    }
    e.preventDefault();
    if (!e.repeat) tecla.apretar();
  }, true);
  document.addEventListener('keyup', (e) => {
    if (!tecla.activa() || !C.esAtajo('mic-ptt', e)) return;
    // Sin esto, soltar Alt "suelto" abre el menú del navegador (Chrome/Edge en
    // Windows lo decide en el keyup) y el foco se va de la página: el próximo
    // Ctrl+A ya no le pega al chat donde acabás de dictar.
    e.preventDefault();
    tecla.soltar();
  }, true);
  document.addEventListener('mousedown', (e) => {
    if (C.capturando() || !C.esAtajo('mic-ptt', e)) return;
    // Izquierdo/medio/derecho: respetar lo que se puede clickear. Atrás/adelante
    // no los usa nadie para otra cosa. (El textarea de xterm no cuenta: xterm lo pone
    // debajo del cursor en cada click del medio o derecho.)
    const clickeable = e.target.closest?.('button, a, input, textarea:not(.xterm-helper-textarea), select, .dialog-scrim');
    if (!tecla.activa() && e.button < 3 && clickeable) return;
    e.preventDefault();
    tecla.apretar();
  }, true);
  document.addEventListener('mouseup', (e) => { if (tecla.activa() && C.esAtajo('mic-ptt', e)) tecla.soltar(); }, true);
  window.addEventListener('blur', () => tecla.irse({
    enIframe: document.activeElement?.tagName === 'IFRAME', huboVoz: !!actual?.vozTs,
  }));

  // Pestaña oculta o cerrada: un dictado fijo se termina (y se manda) ANTES de
  // soltar el micrófono — cortarlo primero perdería lo dicho — y el micrófono se
  // suelta en el acto: jamás tomado en segundo plano.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    if (tecla.fija()) tecla.soltar();
    mic.soltar(true);
  });
  window.addEventListener('pagehide', () => mic.soltar(true));

  // ═══ El micrófono ═══
  const mic = {
    stream: null, reloj: 0,
    async abrir() {
      clearTimeout(this.reloj);
      if (this.stream?.getAudioTracks().some((t) => t.readyState === 'live')) return this.stream;
      // Constraints EXPLÍCITOS (no {audio:true}): con echoCancellation, Chrome enruta la
      // captura por el pipeline "communications" de Windows (AEC + ducking), que
      // monopoliza y degrada el mic para las demás apps. Sin AEC/NS/AGC no se bombea la
      // ganancia ni se recorta el arranque de las palabras. OJO: AGC en true SE PROBÓ el
      // 2026-07-09 y el dictado salió "pésimo": no volver a prenderlo sin medirlo.
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      return this.stream;
    },
    // Rearmar la ventana caliente: en cada dictado, y si vence a mitad de uno.
    enfriar() {
      clearTimeout(this.reloj);
      this.reloj = setTimeout(() => this.soltar(), MIC_CALIENTE_MS);
    },
    soltar(yaMismo) {
      // JAMÁS con un dictado en curso: la ventana venciendo a mitad de uno largo
      // cortaba el propio mic del usuario ("el micrófono se cortó", 2026-07-17).
      if (!yaMismo && actual) { this.enfriar(); return; }
      clearTimeout(this.reloj);
      this.stream?.getTracks().forEach((t) => t.stop());
      this.stream = null;
    },
  };

  // ═══ ¿Se puede transcribir? ═══
  // Se pregunta al primer apretón (y otra vez mientras no se pueda). Sin motor —ni el de
  // esta computadora ni Groq— no se abre el micrófono: se ofrece cómo tener uno.
  let _listo = false;
  async function motor() {        // 'listo', o por qué no: 'descargando' | 'sin_modelo' | 'sin_motor'
    if (_listo) return 'listo';
    try {
      const r = await fetch('/api/voice/setup');
      const d = r.ok ? await r.json() : { lista: true };    // si esto falla, que lo diga la transcripción
      _listo = d.lista === true;
      return _listo ? 'listo' : d.local;
    } catch { return 'listo'; }
  }
  async function guia(falta) {
    const bajar = falta === 'sin_modelo';
    const v = await global.ui.dialogo({
      titulo: T('Falta un paso para dictar'), ancho: 'sm',
      descripcion: T(bajar
        ? 'Tu voz se transcribe en esta computadora. La primera vez hay que bajar el motor (640 MB); después anda sin internet. Si preferís, Groq lo hace en sus servidores: es gratis y más rápido.'
        : 'El motor de voz de esta computadora no está instalado. Groq transcribe en sus servidores: es gratis y alcanza con crear una clave.'),
      acciones: [{ texto: T('Usar Groq'), valor: 'groq', primaria: !bajar },
        ...(bajar ? [{ texto: T('Bajar el motor'), valor: 'bajar', primaria: true }] : [])],
    });
    if (v === 'groq') global.JarvisGroqSetup?.abrir?.();
    if (v !== 'bajar') return;
    const r = await fetch('/api/voice/local', { method: 'POST' }).catch(() => null);
    if (r?.ok) { global.toast?.(T('Bajando el motor de voz. Te aviso cuando esté.'), 'info', 6000); return; }   // evento `voz_motor`
    const d = await r?.json().catch(() => null);
    global.toast?.(d?.detail || T('No se pudo empezar la descarga. Probá de nuevo.'), 'error', 9000);
  }
  function sinMotor(motivo) {
    _listo = false;
    global.toast?.(motivo, 'error', 12000,
      { accion: { texto: T('Usar Groq'), alHacer: () => global.JarvisGroqSetup?.abrir?.() } });
  }
  // Mientras hablás, el server carga el modelo local (con Groq no hay nada que
  // cargar). Si no va a poder, se corta acá y se dice por qué.
  async function calentar(yo) {
    let d = null;
    try { const r = await fetch('/api/voice/prewarm', { method: 'POST' }); if (r.ok) d = await r.json(); } catch { /* lo dirá la transcripción */ }
    yo.frio = d?.estado === 'cargando';
    if (d?.estado !== 'error' || yo.descartado || yo !== actual) return;
    tecla.abortar();
    descartar(yo);
    sinMotor(d.error || T('El motor de voz no arrancó.'));
  }

  // ═══ Un dictado ═══
  function destino() {
    const h = H(), jarvis = h.jarvis.caja();
    return P.resolverDestino({
      agente:          !!h.agente.caja(),
      proyectoAbierto: !!h.proyecto(),
      // Jarvis "visible" = el panel abierto en su pestaña (con Jarvis oculto la voz
      // se la queda una terminal — bug histórico "Jarvis oculto seguía recibiendo").
      jarvisVisible:   h.jarvis.visible(),
      fijado:          global.FocoHover.fijado(),
      hover:           global.FocoHover.hover(),
      terminales:      h.terminales(),
      activaId:        h.activa(),
      focoJarvis:      !!jarvis && !!document.activeElement?.closest?.('#orch-panel'),
    });
  }
  function nombreDe(d) {
    if (d.type === 'terminal') return H().nombre(d.id);
    return d.type === 'agente' ? H().agente.nombre() : 'Jarvis';
  }
  function lugarDe(d) {
    if (d?.type === 'terminal') return document.getElementById(`terminal-card-${d.id}`);
    return document.getElementById(d?.type === 'agente' ? 'jw-agente-main' : 'orch-panel');
  }
  // El chat muestra que te escucha / que está pensando. Solo se apaga lo que este
  // dictado prendió: un toque no puede borrar el «pensando» de una consulta en curso.
  function estadoJarvis(yo, s) {
    if (yo.destino.type !== 'jarvis' || (s === 'idle' && !yo.enChat)) return;
    yo.enChat = s !== 'idle';
    H().jarvis.estado(s);
  }

  // false = no hay a quién hablarle (la tecla vuelve a estar libre).
  function empezar() {
    actual?.cerrar?.();                 // la cola del anterior se cierra ya y sigue su camino
    const d = destino();
    if (!d) {
      // Dos motivos distintos: sin proyecto abierto, o con VARIAS terminales y el
      // cursor en el vacío (con el mouse encima de una, o con una sola, hay destino).
      pildora.decir(T(H().proyecto() ? 'Poné el mouse sobre una terminal para hablarle'
                                     : 'Abrí un proyecto para hablarle a Jarvis'), 'avisa');
      return false;
    }
    const yo = actual = { destino: d, partes: [], pico: 0, clips: 0, vozTs: 0, revividas: 0 };
    grabar(yo);
    return true;
  }

  async function grabar(yo) {
    if (!_listo) {
      const m = await motor();
      if (yo.descartado) return;
      if (m !== 'listo') {
        tecla.abortar();
        descartar(yo);
        if (m === 'descargando') pildora.decir(T('El motor de voz se está descargando. Te aviso cuando esté.'), 'avisa', yo.destino);
        else guia(m);
        return;
      }
    }
    pildora.grabar(yo.destino);
    if (tecla.fija()) pildora.fijado();
    calentar(yo);
    if (quiere.traducir()) traductor();        // que esté listo cuando termines de hablar
    let stream;
    try { stream = await mic.abrir(); } catch (e) {
      tecla.abortar();
      descartar(yo);
      pildora.decir(T(P.motivoMicrofono(e, global.isSecureContext !== false)), 'avisa', yo.destino);
      return;
    }
    if (yo.descartado) { mic.enfriar(); return; }
    if (yo.soltado) {      // soltó mientras el mic todavía se abría: no hay nada grabado
      mic.enfriar();
      if (actual === yo) actual = null;
      pildora.decir(T('El micrófono recién se estaba abriendo. Probá de nuevo.'), 'avisa', yo.destino);
      return;
    }
    armar(yo, stream);
    estadoJarvis(yo, 'recording');
    // El tono espera a que esto deje de poder ser un toque.
    yo.bip = setTimeout(() => { yo.bip = 0; _bip('inicio'); }, P.TOQUE_MS + 20);
  }

  // Arma el recorder sobre `stream`. Lo comparten el arranque y la resurrección.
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

  // El recorder se detuvo SOLO con la tecla aún apretada (el track del mic cayó). No es
  // soltar: se re-arma la captura y lo dicho hasta ahí queda en `partes`.
  async function revivir(yo) {
    if (document.visibilityState === 'hidden') { tecla.soltar(); return; }
    let stream = null;
    if (++yo.revividas <= MAX_REVIVIDAS) {
      console.warn(`[voz] el micrófono se cortó a mitad del dictado; reconectando (${yo.revividas}/${MAX_REVIVIDAS})`);
      mic.soltar(true);
      try { stream = await mic.abrir(); } catch { /* sigue abajo */ }
    }
    if (yo.descartado || yo.soltado) { mic.enfriar(); return; }   // soltar ya mandó lo que había
    if (stream) { armar(yo, stream); return; }
    // Reconectarlo es silencioso; no poder, no: el resto del dictado se pierde.
    pildora.decir(T('El micrófono se cortó. Al soltar se manda lo que llegaste a decir.'), 'avisa', yo.destino);
  }

  function soltarDictado() {
    const yo = actual;
    if (!yo || yo.soltado) return;
    yo.soltado = true;
    if (yo.bip) { clearTimeout(yo.bip); yo.bip = 0; } else if (yo.rec) _bip('fin');
    if (!yo.rec) {
      // El mic se estaba abriendo (grabar() lo dice) o se cayó y no volvió: mejor
      // un dictado parcial que perderlo.
      if (yo.partes.length) transcribirYEntregar(yo);
      return;
    }
    // Para el usuario el dictado terminó ACÁ: la píldora lo muestra ya, y la cola
    // sigue capturando por abajo.
    pildora.pensar(yo);
    estadoJarvis(yo, 'processing');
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
      // El envío lo hace el ONSTOP del recorder: recién ahí existe el audio.
      try { yo.rec?.stop(); } catch { /* ya estaba parado */ }
      setTimeout(() => transcribirYEntregar(yo), 1500);     // red: por si el onstop se pierde
    };
  }

  // Frenar SIN transcribir ni enviar (un toque, un Alt+Tab, Esc).
  function descartar(yo) {
    if (!yo) return;
    yo.descartado = true;
    clearTimeout(yo.bip);
    try { yo.rec?.stop(); } catch { /* ya parado */ }
    if (actual === yo) { actual = null; pildora.ocultar(); }
    estadoJarvis(yo, 'idle');
    mic.enfriar();
  }

  // ═══ Texto ═══
  function transcribirYEntregar(yo) {
    if (yo.enviado || yo.descartado) return;
    yo.enviado = true;
    mic.enfriar();
    const texto = transcribir(yo);       // sale ya; la entrega espera su turno
    entregas = entregas.then(async () => {
      let aviso = '';
      try { aviso = await entregar(yo, await texto); } catch (e) { aviso = T('No se pudo escribir lo que dictaste: {m}').replace('{m}', () => e.message); }
      if (actual === yo) { actual = null; pildora.ocultar(); }
      if (!aviso) return;
      if (actual) global.toast?.(aviso, 'warning');      // ya está hablando de nuevo: la píldora es de ese
      else pildora.decir(aviso, 'avisa', yo.destino);
    });
  }

  // Cada parte va en su propio pedido (dos webm no se pueden concatenar crudos:
  // ffmpeg solo leería el primero) y los textos se unen en orden. Nunca rechaza.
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
        // 503 = el modelo local no carga: el detalle dice por qué y cómo se arregla.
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

  // Deja el texto en su destino. Devuelve qué avisar ('' = nada).
  async function entregar(yo, r) {
    const d = yo.destino;
    estadoJarvis(yo, 'idle');       // Jarvis no acepta mensajes mientras "procesa"
    const diag = P.diagnosticoMic({
      picoDb: yo.pico > 0 ? 20 * Math.log10(yo.pico) : null, clips: yo.clips, etiqueta: yo.etiqueta,
    });
    let texto = P.corregirJerga(r.texto);
    if (!texto) {
      if (r.sinMotor) { sinMotor(r.sinMotor); return ''; }
      // Si la captura estuvo mal, lo útil es decir eso, no «no te entendí».
      return r.error || T(_AVISO_MIC[diag] || 'No te entendí. Probá de nuevo.');
    }
    if (quiere.traducir()) texto = await traducir(texto);
    if (d.type === 'terminal') {
      const motivo = H().escribir(d.id, texto + ' ');      // para que el próximo no quede pegado
      if (motivo) return T(motivo);
    } else if (d.type === 'agente') {
      const caja = H().agente.caja();
      if (!caja) return T('El chat del agente ya no está abierto.');
      anexar(caja, texto);
    } else if (d.manosLibres) {
      // Hablaste al aire, sin el chat a la vista: se manda derecho y el panel se abre
      // para que veas la respuesta. No pasa por la caja de texto: pisaría un borrador
      // que no estás viendo.
      H().jarvis.abrir();
      global.FocoHover.fijar({ type: 'jarvis' });
      H().jarvis.enviar(texto);
    } else {
      anexar(H().jarvis.caja(), texto);
      if (quiere.enviar()) H().jarvis.mandar();
    }
    // Llegó bien, pero la captura recorta palabras: decirlo igual.
    if (diag === 'saturado') return T(_AVISO_MIC.saturado);
    if (diag === 'bluetooth' && !avisadoBluetooth) { avisadoBluetooth = true; return T(_AVISO_MIC.bluetooth); }
    return '';
  }

  // El dictado se suma a lo que ya estaba escrito, nunca lo pisa. El evento `input`
  // avisa a la caja (alto, botón de enviar, borrador).
  function anexar(caja, texto) {
    caja.value = caja.value.trim() ? caja.value.replace(/\s+$/, '') + ' ' + texto : texto;
    caja.dispatchEvent(new Event('input', { bubbles: true }));
    caja.focus();
    caja.setSelectionRange(caja.value.length, caja.value.length);
  }

  // ═══ Traducir a inglés ═══
  // Primero en el navegador (Chrome 138+: instantáneo, sin red; el paquete de idioma
  // baja una vez) y si no, el server (~0,5 s). Si los dos fallan va en español:
  // nunca te quedás sin el texto.
  let _traductor = null;
  function traductor() {
    if (!_traductor) {
      _traductor = (async () => {
        const par = { sourceLanguage: 'es', targetLanguage: 'en' };
        if (!global.Translator?.create || await global.Translator.availability(par) === 'unavailable') return null;
        return global.Translator.create(par);
      })().catch(() => null);
    }
    return _traductor;
  }
  async function traducir(texto) {
    try {
      const local = await (await traductor())?.translate(texto);
      if (local?.trim()) return local.trim();
    } catch { _traductor = Promise.resolve(null); }
    try {
      const r = await fetch('/api/voice/translate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: texto }),
      });
      const d = r.ok ? await r.json() : null;
      if (d?.text?.trim()) return d.text.trim();
    } catch { /* sin red */ }
    global.toast?.(T('No pude traducirlo: va en español.'), 'warning');
    return texto;
  }

  // ═══ El medidor ═══
  // Un AnalyserNode sobre el stream real: mueve las barras de la píldora, sabe cuándo
  // dejaste de hablar (la cola) y qué tan bien entra el micrófono (el diagnóstico).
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
      } catch { this.ctx = null; return; }      // sin Web Audio: se dicta igual, sin barras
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
        // ¿Este cuadro tiene VOZ? Umbral RELATIVO al pico del dictado (25%) con piso
        // absoluto: anda igual con un mic bajo (picos ~0.02) que con uno sano. Piso
        // 0.004 (≈-48dBFS, pedido 2026-07-17 "que me escuche más de lejos"): alineado
        // con el recorte de silencio del server (-50dB, voice.py _RECORTE).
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

  // Dos notas suaves: suben al empezar, bajan al terminar.
  function _bip(cual) {
    if (!quiere.bip()) return;
    global.JarvisSonido?.tocar(cual === 'inicio'
      ? [{ freq: 587.33, start: 0, dur: 0.07 }, { freq: 880.00, start: 0.06, dur: 0.11 }]
      : [{ freq: 784.00, start: 0, dur: 0.07 }, { freq: 523.25, start: 0.06, dur: 0.12 }], 'sine', 0.10);
  }

  // ═══ La píldora ═══
  // Aparece ENCIMA de quien te escucha (no abajo: taparía el renglón donde va a caer
  // el texto) y dice a quién le hablás y cómo se termina.
  const pildora = {
    el: null, reloj: 0,
    armar() {
      if (this.el) return this.el;
      const el = this.el = document.createElement('div');
      el.id = 'jw-voz';
      el.className = 'voz';
      el.setAttribute('role', 'status');
      el.setAttribute('data-i18n-skip', '');       // los textos llegan ya traducidos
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
    // En una card angosta nada se corta a la mitad: primero se van las ondas, después
    // el nombre (la píldora ya está encima de quien escucha) y recién al final cómo
    // se termina.
    encajar() {
      const el = this.el, pista = el.querySelector('.voz-pista');
      el.dataset.sin = '';
      for (const sin of ['ondas', 'ondas txt', 'pista']) {
        if (pista.scrollWidth <= pista.clientWidth) return;
        el.dataset.sin = sin;
      }
    },
    // Centrada arriba de la card (o el chat) del destino; sin destino a la vista, abajo
    // al centro de la ventana.
    ubicar(lugar) {
      const el = this.el, z = global.JarvisEscala?.zoom?.() || 1;
      const r = lugar?.offsetParent ? lugar.getBoundingClientRect() : null;
      el.classList.toggle('sobre', !!r);
      el.dataset.en = lugar?.id || '';
      el.style.left = r ? `${(r.left + r.width / 2) / z}px` : '';
      el.style.top = r ? `${r.top / z}px` : '';
      el.style.maxWidth = r ? `${Math.max(180, r.width / z - 16)}px` : '';
    },
    grabar(d) {
      this.mostrar('graba', nombreDe(d), T('soltá {k} para terminar').replace('{k}', () => C.label('mic-ptt')), lugarDe(d));
    },
    fijado() {
      if (!this.el || !actual) return;
      this.el.querySelector('.voz-pista').textContent = T('{k} termina · Esc cancela').replace('{k}', () => C.label('mic-ptt'));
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
    apretar: () => tecla.apretar(),
    soltar: () => tecla.soltar(),
    alternar() { if (tecla.activa()) tecla.soltar(); else { tecla.apretar(); tecla.fijarYa(); } },
    cancelar: () => tecla.cancelar(),
    grabando: () => tecla.activa(),
    destino,
  };
})(window);
