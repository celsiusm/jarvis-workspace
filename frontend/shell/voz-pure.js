'use strict';
// ─── Voz: las decisiones puras del dictado (sin DOM, testeadas en Node) ──────
//   1 · a quién le va el dictado        3 · el medidor de la píldora
//   2 · la tecla: mantener, tocar,      4 · la jerga del workspace y el
//       doble toque, soltar                 diagnóstico del micrófono
// El motor (micrófono, píldora, envío) es shell/voz.js.

(function (root) {

  // ═══ 1 · Destino ═══

  // Regla de oro (pedido 2026-07-23): el MOUSE apunta. Tener el cursor sobre una
  // terminal alcanza para hablarle — no hace falta clickearla. El destino se
  // congela al empezar a grabar: mover el mouse mientras dictás NUNCA desvía el
  // mensaje en curso.
  //
  // Entradas (todas ya resueltas por el caller, sin tocar el DOM acá):
  //   agente          — se está viendo el chat de un agente: las terminales
  //                     quedan tapadas y el dictado va a ese chat
  //   proyectoAbierto — hay workspace abierto (el chat necesita project_id)
  //   jarvisVisible   — el dock está abierto en la pestaña 'jarvis'
  //   fijado          — último destino apuntado (click o hover con dwell)
  //   hover           — qué hay bajo el cursor AHORA: {type:'terminal',id} |
  //                     {type:'jarvis'} | null
  //   terminales      — ids de las terminales vivas
  //   activaId        — id de la terminal marcada `.activa` (última clickeada)
  //   focoJarvis      — el foco del teclado está en el composer de Jarvis
  // Devuelve el destino o null (sin destino: el caller avisa y no graba).
  function resolverDestino({ agente, proyectoAbierto, jarvisVisible, fijado, hover,
                             terminales, activaId, focoJarvis }) {
    if (agente) return { type: 'agente' };
    if (!proyectoAbierto) return null;
    const vivas = Array.isArray(terminales) ? terminales : [];
    const vive  = (id) => id != null && vivas.includes(id);

    // 1. El cursor sobre una terminal MANDA, clickeada o no (vale desde el
    //    primer instante: apuntar y hablar tiene que ser inmediato). Gana
    //    incluso sobre el foco del composer, que es un estado pegajoso e
    //    invisible —pudiste haber clickeado el chat hace diez minutos— mientras
    //    que el mouse encima de la card es intención de AHORA. Y antes de soltar
    //    el PTT la píldora dice a quién le estás hablando.
    if (hover?.type === 'terminal' && vive(hover.id)) return { type: 'terminal', id: hover.id };

    // 2. Con el cursor fuera de toda terminal, escribir en el chat manda: el
    //    dictado anexa al texto que estás tipeando ahí.
    if (focoJarvis) return { type: 'jarvis' };
    if (hover?.type === 'jarvis') return { type: 'jarvis' };

    // 3. Sin cursor encima de nada: vale el último apuntado (click o dwell).
    if (fijado?.type === 'terminal' && vive(fijado.id)) return { type: 'terminal', id: fijado.id };

    // 4. Fijado en Jarvis (o terminal que murió). Con el chat a la vista, suyo.
    if (jarvisVisible) return { type: 'jarvis' };

    // 5. Jarvis oculto: la voz se la queda una terminal.
    if (vive(activaId)) return { type: 'terminal', id: activaId };
    // Pantalla de arranque (ninguna terminal): hablar al aire ES hablarle a
    // Jarvis — pedís "creame dos terminales" y el orquestador lo ejecuta sin
    // abrir el dock. `manosLibres` = el usuario no está mirando el chat.
    if (!vivas.length) return { type: 'jarvis', manosLibres: true };
    // Una sola terminal: no hay ambigüedad, es ella (antes pedía "seleccioná
    // una terminal" teniendo una sola en pantalla).
    if (vivas.length === 1) return { type: 'terminal', id: vivas[0] };
    // Varias y ninguna referencia: sin destino (el caller avisa).
    return null;
  }

  // ═══ 2 · La tecla ═══
  // Una sola regla para teclas y botones del mouse. La grabación arranca CON el
  // apretón (esperar a saber si era un toque se comía la primera palabra) y al
  // soltar se decide: corta (< TOQUE_MS) fue un toque y se descarta; dos toques
  // seguidos dejan el dictado FIJADO (seguís grabando con las manos libres: el
  // próximo toque termina, Esc cancela); lo demás fue un dictado.

  const TOQUE_MS = 220;
  // Ventana máxima entre los DOS toques para que cuente como doble.
  const DOBLE_TOQUE_MS = 450;

  // `ultimo` = 0 significa "nunca hubo toque": jamás es doble (sin este guard,
  // un primer toque con performance.now() chico al arrancar la página caería
  // dentro de la ventana por accidente).
  function esDobleToque(ahora, ultimo) {
    if (!ultimo || ultimo <= 0) return false;
    const dt = ahora - ultimo;
    return dt > 0 && dt <= DOBLE_TOQUE_MS;
  }

  // La máquina de estados de la tecla de voz. `reloj` = performance.now; los
  // demás son avisos: empezar() (false = no se pudo), enviar(), descartar(),
  // fijar(), toque().
  function crearTecla({ reloj, empezar, enviar, descartar, fijar, toque }) {
    let activa = false, fija = false, desde = 0, ultimo = 0;
    const corta = () => reloj() - desde < TOQUE_MS;
    const cerrar = (aviso) => { activa = false; fija = false; aviso(); };
    return {
      activa: () => activa,
      fija: () => fija,
      apretar() {                       // repeticiones y el toque que cierra un fijado: nada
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
      // Otra tecla apenas apretada ésta: era un atajo (Alt+Tab, AltGr…), no un dictado.
      otraTecla() { if (activa && !fija && corta()) cerrar(descartar); },
      // La ventana perdió el foco. Fijado + foco en un IFRAME de esta página (Web
      // Preview) = estás paseando por el workspace: sigue. Si no, se corta: jamás
      // un micrófono abierto fuera de la página. Sin voz todavía (un Alt+Tab
      // lento) no hay nada que mandar.
      irse({ enIframe, huboVoz }) {
        if (!activa || (fija && enIframe)) return;
        cerrar(!fija && (corta() || !huboVoz) ? descartar : enviar);
      },
      fijarYa() { if (activa && !fija) { fija = true; fijar(); } },   // un botón de micrófono, sin tecla
      cancelar() { if (activa) cerrar(descartar); },
      abortar() { activa = false; fija = false; },    // el dictado murió por su cuenta
    };
  }

  // onstop del MediaRecorder. El track del mic puede morir SOLO con la tecla
  // apretada (flapping del dispositivo en Windows, un BT cambiando de perfil).
  // Eso NO es soltar: tratarlo como tal mandaba el mensaje a mitad del dictado
  // (bug 2026-07-17). 'revivir' = re-armar la captura, sin enviar.
  function alPararRecorder({ descartado, soltado }) {
    if (descartado) return 'nada';
    return soltado ? 'enviar' : 'revivir';
  }

  // ═══ 3 · Medidor ═══

  function _clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

  // "Flow state" simétrico para el waveform de voz: en vez de bandas contiguas
  // (donde solo los graves —donde vive la voz— se mueven), reparte así para que
  // TODAS las barras bailen:
  //   - simetría centro→bordes (look de visualizador de voz tipo Siri),
  //   - centro = graves (voz), bordes = agudos por una curva log,
  //   - una envolvente por VOLUMEN global que levanta todas las barras al hablar,
  //   - una campana que realza el centro.
  // freqData = getByteFrequencyData (0..255). Devuelve nBarras alturas 0..1.
  function flujo(freqData, nBarras) {
    let out = [];
    let n = freqData ? freqData.length : 0;
    if (!nBarras || nBarras < 1) return out;
    if (!n) { for (let k = 0; k < nBarras; k++) out.push(0); return out; }
    // Energía global con boost (la voz rara vez satura el espectro a 255).
    let sum = 0;
    for (let i = 0; i < n; i++) sum += freqData[i];
    let energia = _clamp01((sum / n) / 255 * 3.4);
    let mitad = (nBarras - 1) / 2;
    for (let b = 0; b < nBarras; b++) {
      let d = mitad > 0 ? Math.abs(b - mitad) / mitad : 0;          // 0 centro .. 1 borde
      // Banda log: centro→graves, borde→agudos (recorta el tramo superior casi mudo).
      let idx = Math.min(n - 1, Math.floor(Math.pow(d, 1.6) * (n * 0.55)));
      let banda = freqData[idx] / 255;
      let ventana = 0.35 + 0.65 * Math.pow(Math.cos(d * Math.PI / 2), 1.3); // 1 centro .. .35 borde
      out.push(_clamp01((banda * 0.45 + energia * 0.85) * ventana));
    }
    return out;
  }

  // Suavizado asimétrico: ataque rápido (sube), release lento (baja) — da el
  // movimiento orgánico de un VU real (salta con la voz, cae despacio).
  function suavizar(prev, next, sube, baja) {
    if (sube == null) sube = 0.5;
    if (baja == null) baja = 0.18;
    let f = next > prev ? sube : baja;
    return prev + (next - prev) * f;
  }

  // ═══ 4 · Jerga y micrófono ═══
  // El modo de fallo REAL del dictado es la jerga técnica en inglés dentro del
  // español ("hacé commit" → "hace que mid"): lo cometen TODOS los modelos de
  // STT probados (benchmark 2026-07-09). La palanca es corregir el TEXTO acá:
  // 0 ms, 0 RAM, sin tokens.
  // Para sumar una corrección nueva: agregá su regla a REGLAS (los errores se
  // cazan de dictados reales mal transcritos). Regla de diseño: CONSERVADOR —
  // solo secuencias que no son español válido, o gateadas por contexto (p.ej.
  // "comité"/"merch" solo tras una forma de "hacer": "el comité de vecinos" y
  // "la sección de merch" son español legítimo y no se tocan).

  // Límite de palabra consciente del español: \b de JS es ASCII y cree que hay
  // borde entre "t" y "é" (p.ej. cazaría el "comit" DENTRO de "comité").
  const L = 'a-záéíóúüñ';
  function regla(patron, reemplazo) {
    return [new RegExp(`(?<![${L}])(?:${patron})(?![${L}])`, 'gi'), reemplazo];
  }

  // Formas de "hacer" (hacé, hace, hacer, hacele, haga, hagan…) para las reglas
  // gateadas por contexto. Grupo con captura: el reemplazo preserva el verbo.
  const HACER = `(hac[${L}]*|hag[${L}]*)`;

  const REGLAS = [
    // commit — el error medido en todos los modelos ("que mid") + fonetizaciones
    regla('que\\s+mid', 'commit'),
    regla(`${HACER}(\\s+(?:un|una|el)\\s+|\\s+)comité(s?)`, '$1$2commit$3'),
    regla('comits?', 'commit'),

    // nombres de CLIs / herramientas
    regla('yarvis|yarbis|jarbis|harvis|iarvis|jarvis', 'Jarvis'),
    regla('[ck]l[ao]u?de?\\s+cou?de?', 'Claude Code'),
    regla('claude', 'Claude'),
    regla('[ck][óo]dex', 'Codex'),
    regla('g[ée]minis?|yemini|llemini', 'Gemini'),
    regla('kwen|quen|cu[ée]n', 'qwen'),
    regla('open\\s?code', 'opencode'),
    regla('anti\\s?gravit[iy]', 'antigravity'),
    regla('t[ei]\\s?mux|t\\s?mux', 'tmux'),

    // términos de dev partidos o fonetizados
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

    // errores REALES de data/dictados.log (2026-07-10): el SR fonetiza la
    // jerga de UI al español más cercano
    regla('mokap|mok\\s?ap|mock\\s?up', 'mockup'),
    regla('scroll\\s?bar|escrol\\s?bar', 'scrollbar'),
    regla('web\\s?builder', 'Web Builder'),
    // "sidebar" → "saldívar" (apellido real: gateado por artículo/determinante,
    // igual que comité/merch) + fonetizaciones directas sin ambigüedad
    regla(`(el|la|del|al|este|ese)\\s+sald[íi]var`, '$1 sidebar'),
    regla('s[áa]id\\s?bar|said\\s?bar', 'sidebar'),
    regla('o\\s+k', 'ok'),   // "O k perfecto" — la "k" suelta no es español
  ];

  // Aplica todas las reglas al texto dictado. Pura e idempotente (las salidas
  // canónicas no re-matchean ninguna regla).
  function corregirJerga(texto) {
    let t = (texto == null) ? '' : String(texto);
    for (const [re, rep] of REGLAS) t = t.replace(re, rep);
    return t;
  }

  // ── Diagnóstico de captura ─────────────────────────────────────────────────
  // Con métricas del AnalyserNode del PTT (pico en dBFS + muestras clipeadas) y
  // la etiqueta del dispositivo, detecta las 3 causas típicas de dictado malo
  // que NINGÚN modelo arregla. Umbrales de la literatura: sano = picos −12…−6;
  // muy bajo = picos < −24; clipping = |x| ≥ 0.99. "Hands-Free" en la etiqueta
  // = auricular Bluetooth en perfil HFP (audio telefónico de 8-16 kHz).
  function diagnosticoMic({ picoDb, clips, etiqueta } = {}) {
    if (/hands-?free/i.test(etiqueta || '')) return 'bluetooth';
    if (typeof picoDb !== 'number') return null;
    if ((clips || 0) >= 3) return 'saturado';
    if (picoDb < -24) return 'bajo';
    return null;
  }

  // Por qué no se pudo abrir el micrófono, en palabras. `err` = lo que tiró
  // getUserMedia; `seguro` = window.isSecureContext.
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
