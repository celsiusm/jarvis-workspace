'use strict';
// JARVIS — one terminal: an xterm.js on its tile, connected by WebSocket to its tmux session.
//   crearTerminal(containerId, id, tipoIa) · desconectarTerminal(id): only the view, the session
//   goes on · reconectarTerminal(id) · refitTerminal(id, force)
//
// One file per job around it: terminal-tema (colours, font) · terminal-fit (its size) · terminal-raton
// (wheel, selection) · terminal-teclas (keys) · terminal-papel (clipboard, files, menu) ·
// terminal-links · terminal-flow (when output is painted, pure) · terminal-render (canvases that go
// blank) · terminal-nudge (a CLI that leaves its screen blank) · terminal-eco-local (the key shows at
// once) · terminal-consultas · attach-queue (they open two at a time).

const terminales = new Map();             // id → what crearTerminal makes
window.terminalesXterm = terminales;      // other sections and the browser tests

// ?qa=1: looks without touching. The server attaches it read-only and without taking the size: a
// browser test must not resize or type in the person's terminals.
const ES_OBSERVADOR = new URLSearchParams(location.search).has('qa');

// ─── The page comes and goes ─────────────────────────────────────
(function () {
  // In the background the browser may drop what a canvas had painted: the text is there, and
  // nothing paints it until something changes.
  let ultima = 0;
  const repintar = () => {
    if (performance.now() - ultima < 500) return;
    ultima = performance.now();
    for (const { container, term } of terminales.values()) if (container.offsetParent !== null) window.TerminalRender.pintarYa(term);
  };
  window.addEventListener('focus', repintar);
  document.addEventListener('visibilitychange', () => {
    const v = document.visibilityState === 'visible';
    let n = 0;
    for (const inst of terminales.values()) {
      // The server lets more output through to a page that is being looked at.
      if (!inst.mandar({ type: 'visible', v })) continue;
      if (v && inst.atrasada) setTimeout(inst.ponerAlDia, 150 * n++);      // one by one: N screens at once freeze the page
    }
    if (v) repintar();
  });
})();

// ─── Create ──────────────────────────────────────────────────────
/** `intento`: how many times in a row it has tried to come back by itself. */
function crearTerminal(containerId, terminalId, tipoIa = 'manual', intento = 0) {
  const container = document.getElementById(containerId);
  if (!container) return null;
  const { TerminalFit: Fit, TerminalRender: Render, TerminalTema: Tema, TerminalAttach: Attach } = window;
  Attach.entrada.admitir(terminalId);

  const term = new Terminal({
    theme: Tema.colores(),
    fontFamily: Tema.FUENTE, fontSize: 13, lineHeight: 1.15,      // the size never shrinks: a narrow tile has fewer columns
    cursorStyle: 'block', cursorBlink: false,                      // nine blinking cursors keep the page painting for ever
    scrollback: 5000,
    convertEol: true,
    allowProposedApi: true,
    fastScrollModifier: 'alt', scrollSensitivity: 3,
    linkHandler: { activate: (_e, uri) => window.TerminalLinks.abrir(uri) },
  });
  const ac = new AbortController();
  const inst = {
    id: terminalId, tipoIa, term, container, ac, intento,
    ws: null, cols: 0, rows: 0,            // the size tmux knows
    t: {},                                 // timers, all cleared when it goes away
    observadores: [],
    ultimaTecla: -Infinity,
    pendiente: () => 0,                    // output that arrived and is not painted yet
    abierta: () => inst.ws?.readyState === WebSocket.OPEN,
    mandar(obj) { if (inst.abierta()) inst.ws.send(JSON.stringify(obj)); return inst.abierta(); },
    /** What the person types or pastes. Without a connection yet it waits its turn. */
    escribir(data) { if (!inst.mandar({ type: 'input', data }) && !ES_OBSERVADOR) Attach.entrada.guardar(terminalId, data); },
    /** The whole screen again, from tmux: it lands on a clean terminal or it would be twice. */
    resembrar() { if (inst.abierta()) { term.reset(); inst.mandar({ type: 'refresh' }); } },
  };
  // Ends with this instance: reconnecting makes another one on the same tile.
  const on = (el, ev, fn, o) => el.addEventListener(ev, fn, { ...o, signal: ac.signal });

  // The widths of tmux and bash (an emoji is two columns), or every redraw after one is off.
  term.loadAddon(new Unicode11Addon.Unicode11Addon());
  term.unicode.activeVersion = '11';
  term.open(container);
  Fit.enganchar(term);
  // The canvas renderer: as fast as it needs to be with many terminals, and without the limit of ~16
  // WebGL contexts per page, after which the oldest go black.
  try { term.loadAddon(new CanvasAddon.CanvasAddon()); } catch (_) { /* the slow one of xterm */ }
  if (!Tema.cargada()) Tema.lista.then(() => {
    if (inst.cerrando) return;
    term.options.fontFamily = 'monospace';          // (it only measures again if it changes)
    term.options.fontFamily = Tema.FUENTE;
    term.clearTextureAtlas?.();
    refitTerminal(terminalId, true);
  });
  window.TerminalLinks.montar(term);
  window.TerminalConsultas.silenciar(term);
  Render.blindarRenderStarvation(term);
  Render.blindarContextoCanvas(term, container);
  inst.observadores.push(Render.repintarAlMostrar(term, container), Render.blindarWipeCanvas(term, container));
  term.onScroll(() => term.refresh(0, term.rows - 1));
  window.TerminalRaton.montar(inst, on);
  window.TerminalTeclas.montar(inst);
  window.TerminalPapel.montar(inst, on);
  on(container, 'click', () => term.focus());         // (which one is the current: terminal-tarjeta.js)

  const eco = tipoIa === 'manual' ? window.TerminalEcoLocal.montar(inst) : null;
  term.onData((data) => {
    if (window.TerminalConsultas.esRespuestaDeTerminal(data)) return;
    if (inst.abierta()) { inst.ultimaTecla = performance.now(); eco?.tecla(data); }
    inst.escribir(data);
    term.scrollToBottom();
  });

  const espera = document.createElement('div');
  espera.className = 'term-conectando';
  espera.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
  container.appendChild(espera);
  inst.quitarEspera = () => espera.remove();
  inst.t.espera = setTimeout(inst.quitarEspera, 6000);

  // It connects once it has its real size: born at 80 columns and resized a moment later, a CLI
  // would draw itself twice, one over the other.
  (function abrir(quedan) {
    requestAnimationFrame(() => {
      if (inst.cerrando) return;
      const conectar = () => Attach.pedir(terminalId, () => _conectar(inst, eco));
      if (Fit.muyChica(container)) {
        // Hidden («Una» shows another): born with the size of the one on screen, so showing it changes nothing.
        const m = window.JarvisVista?.medida?.();
        if (m) term.resize(m.cols, m.rows);
        if (m || quedan <= 0) conectar(); else setTimeout(() => abrir(quedan - 1), 50);
      } else if (Fit.ajustar(term, container) || quedan <= 0) conectar();
      else abrir(quedan - 1);                         // the renderer hasn't measured its cell yet
    });
  })(20);

  const tamano = new ResizeObserver(() => {
    if (window.TerminalLayout?.isInteracting?.() || Fit.muyChica(container)) return;
    clearTimeout(inst.t.tamano);
    inst.t.tamano = setTimeout(() => refitTerminal(terminalId), 80);
  });
  tamano.observe(container);
  inst.observadores.push(tamano);

  terminales.set(terminalId, inst);
  return inst;
}

// ─── Connect ─────────────────────────────────────────────────────
// What arrives is not written to xterm at once but gathered and painted once per frame: with many
// agents talking, a write per message is most of the work. And a redraw is never painted in halves
// (TerminalFlow.cortarFrameSync), or it shows as black bands.
const TOPE_COLA = 8 * 1024 * 1024;      // more than this pending: throw it away and ask for the screen
const TANDA = 512 * 1024;               // more than this: paint without waiting for the frame
const MITAD_MS = 150, MITAD_TOTAL_MS = 1000, MITAD_BYTES = 2 * 1024 * 1024;    // how long half a redraw may wait
const CORTINA_MS = 400;
const RAFAGA = 128 * 1024;

function _conectar(inst, eco) {
  const { id, term, container, t } = inst, F = window.TerminalFlow, Attach = window.TerminalAttach, Render = window.TerminalRender;
  if (inst.cerrando) { Attach.listo(id); return; }
  inst.cols = term.cols >= 20 ? term.cols : 80;
  inst.rows = term.rows >= 5 ? term.rows : 24;
  const ws = inst.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/terminal/${id}`
    + `?cols=${inst.cols}&rows=${inst.rows}&fc=1${ES_OBSERVADOR ? '&observer=1' : ''}`);
  const visible = () => document.visibilityState === 'visible';

  // The server stops reading when too much is unconfirmed: xterm throws data away past 50 MB, and half
  // an escape sequence breaks the screen for good. So: confirmed only once it is really painted.
  const contador = F.crearContadorAck();
  const confirmar = (n) => { const bytes = contador.procesado(n); if (bytes > 0 && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ack', bytes })); };

  let cola = '', agendada = 0, llego = 0;
  let vencida = false, sinPintar = 0;      // half a redraw: it waited enough · since when nothing is painted
  let cortina = 0;                         // until when a change of size is painted all together
  let escrito = 0;
  const tirar = () => { confirmar(cola.length); cola = ''; vencida = false; cortina = 0; clearTimeout(t.mitad); };
  const deNuevo = () => { tirar(); inst.resembrar(); };

  const volcar = () => {
    agendada = 0;
    if (inst.cerrando || !cola) { cola = ''; return; }
    const ahora = performance.now();
    if (cortina) {
      if (ahora < cortina && ahora - llego < 45) { clearTimeout(t.cortina); t.cortina = setTimeout(volcar, 48); return; }
      cortina = 0;
    }
    if (cola.length > TOPE_COLA) { deNuevo(); return; }
    const { listo, resto } = F.cortarFrameSync(cola, { forzar: vencida || cola.length > MITAD_BYTES || (sinPintar > 0 && ahora - sinPintar > MITAD_TOTAL_MS) });
    cola = resto;
    vencida = false;
    clearTimeout(t.mitad);
    if (resto) t.mitad = setTimeout(() => { vencida = true; volcar(); }, MITAD_MS);
    if (!listo) { sinPintar ||= ahora; return; }
    sinPintar = 0;
    term.write(listo, () => confirmar(listo.length));
    // After a burst the canvas may be left with an old frame: paint once more when it calms down.
    escrito += listo.length;
    if (escrito < RAFAGA) return;
    clearTimeout(t.rafaga);
    t.rafaga = setTimeout(() => {
      escrito = 0;
      if (visible() && !window.TerminalLayout?.isInteracting?.()) Render.pintarYa(term);
    }, 650);
  };
  const agendar = () => {
    if (agendada) return;
    // At once if you just typed (it is the echo of your key) or there is a lot; if not, with the frame.
    const ya = F.decidirDrenado({ inbufN: cola.length, flushSize: TANDA, visible: visible(), msDesdeInput: performance.now() - inst.ultimaTecla });
    agendada = ya ? -1 : requestAnimationFrame(volcar);
    if (ya) queueMicrotask(volcar);
  };

  inst.pendiente = () => cola.length;
  /** tmux was told a new size: it answers «clear» and then the content. Painted apart, every
   *  terminal blinks black. */
  inst.bajarCortina = () => { cortina = performance.now() + CORTINA_MS; };
  inst.empezarDeNuevo = deNuevo;
  /** What a hidden page let go by. */
  inst.ponerAlDia = () => { if (inst.atrasada && !inst.cerrando && visible()) { inst.atrasada = false; deNuevo(); } };
  inst.atrasada = false;

  ws.onopen = () => {
    if (term.cols !== inst.cols || term.rows !== inst.rows) _avisarTamano(inst);
    inst.mandar({ type: 'visible', v: visible() });
    for (const d of Attach.entrada.tomar(id)) inst.escribir(d);
  };

  let primero = true;
  ws.onmessage = (e) => {
    if (primero) {
      primero = false;
      inst.quitarEspera();
      Attach.listo(id);                                  // the next one in line
      t.sana = setTimeout(() => { inst.intento = 0; }, 5000);      // it lived: it may try again as many times
      requestAnimationFrame(() => refitTerminal(id, true));
    }
    cola += eco ? eco.llega(e.data) : e.data;
    llego = performance.now();
    inst.pintor = F.marcarPintorTui(inst.pintor, e.data);
    // A hidden page paints nothing: keeping minutes of output froze it for seconds on coming back.
    if (F.decidirBacklogOculto({ visible: visible(), inbufN: cola.length, seedPendiente: inst.atrasada, observador: ES_OBSERVADOR }) === 'descartar') {
      tirar();
      inst.atrasada = true;
    } else agendar();
  };

  ws.onclose = (e) => {
    inst.quitarEspera();
    Attach.listo(id);
    const Avisos = window.JarvisTerminalAvisos;
    switch (F.decidirReintento({ cerrando: !!inst.cerrando, codigo: e.code, recargando: !!window.JarvisUpdater?.recargando, autoIntento: inst.intento })) {
      case 'desplazado': Avisos.enOtraVentana(id); break;
      case 'terminada': window.JarvisTarjetas.soltar(id); break;
      case 'programar':
        // The session is in tmux: coming back is always safe. The usual reason is the server restarting.
        t.reintento = setTimeout(() => {
          if (!container.isConnected || window.JarvisUpdater?.recargando) return;
          if (visible()) reconectarTerminal(id, inst.intento + 1); else Avisos.cortada(id);
        }, window.WsStatus?._pure?.proximoDelay?.(inst.intento) ?? 1500);
        break;
      case 'overlay': Avisos.cortada(id); break;
    }
  };
}

// ─── Go away, come back ──────────────────────────────────────────
function desconectarTerminal(terminalId) {
  const inst = terminales.get(terminalId);
  if (!inst) return;
  inst.cerrando = true;
  window.TerminalAttach.cancelar(terminalId);
  Object.values(inst.t).forEach(clearTimeout);
  window.JarvisBuscarTerminal?.olvidar(terminalId);
  inst.ac.abort();
  inst.observadores.forEach((o) => o?.disconnect());
  inst.ws?.close();
  window.TerminalRender.apagarViewport(inst.term);
  try { inst.term.dispose(); } catch (_) { /* half made */ }
  terminales.delete(terminalId);
}

/** A new connection to the same session, on the same tile. The keyboard stays with it. */
function reconectarTerminal(terminalId, intento = 0) {
  const inst = terminales.get(Number(terminalId));
  if (!inst || !inst.container.isConnected) return;
  const { container, tipoIa } = inst, a = document.activeElement;
  const suyo = container.contains(a) || !a || a === document.body;
  window.JarvisTerminalAvisos?.quitar(terminalId);
  desconectarTerminal(terminalId);
  crearTerminal(container.id, terminalId, tipoIa, intento);
  if (suyo) window.JarvisTarjetas?.enfocar?.();
}

// ─── Its size ────────────────────────────────────────────────────
/** Tells tmux the size of `inst`. Noted only when it was really sent: noting it before left tmux at
 *  another size for good. */
function _avisarTamano(inst) {
  const { cols, rows } = inst.term;
  if (inst.mandar({ type: 'resize', rows, cols })) { inst.cols = cols; inst.rows = rows; }
}

/** Gives a terminal the size of its tile, if it changed. `force`: even while something is being
 *  dragged, and measuring again. */
function refitTerminal(terminalId, force = false) {
  const inst = terminales.get(Number(terminalId));
  if (!inst) return;
  const { term, container, t } = inst, { TerminalFit: Fit, TerminalFlow: F } = window;
  const zoom = Fit.cambioElZoom(inst), W = container.clientWidth, H = container.clientHeight;
  if (Fit.muyChica(container)) return;
  if (!force && (window.TerminalLayout?.isInteracting?.() || (!zoom && inst.ancho === W && inst.alto === H))) return;

  // At the end → it stays at the end. When a tile grows the browser cuts the scroll BEFORE this, and
  // xterm takes it for the person going up to read: that is why the DOM is asked too.
  const buf = term.buffer.active, vista = container.querySelector('.xterm-viewport');
  const alFinal = buf.viewportY >= buf.baseY || vista.scrollTop + vista.clientHeight >= vista.scrollHeight - 2;
  if (!Fit.ajustar(term, container)) return;
  inst.ancho = W; inst.alto = H;
  if (alFinal) for (const ms of [40, 160]) setTimeout(() => {
    if (inst.cerrando) return;
    term._core._bufferService.isUserScrolling = false;
    term.scrollToBottom();
  }, ms);

  if ((term.cols !== inst.cols || term.rows !== inst.rows) && inst.abierta()) {
    _avisarTamano(inst);
    inst.bajarCortina();
    // A CLI that draws on the normal screen by differences (Grok) never covers what xterm wrapped
    // again: its screen is asked for once it has drawn.
    clearTimeout(t.sparse);
    if (F.debeSanearSparsePrimary({ alt: buf.type === 'alternate', vioSync2026: !!inst.pintor?.vioSync2026, vioAltScreen: !!inst.pintor?.vioAltScreen,
      observador: ES_OBSERVADOR, wsAbierto: true })) t.sparse = setTimeout(inst.empezarDeNuevo, F.SPARSE_SANEAR_MS);
    window.TerminalNudge.trasResize(inst);
  }
  // In this same task: changing size wiped the canvas.
  window.TerminalRender.pintarYa(term);
}
window.refitTerminal = refitTerminal;
