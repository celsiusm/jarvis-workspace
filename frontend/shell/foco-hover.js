'use strict';
// ─── El mouse apunta: a quién le hablás y a dónde van las teclas ─────────────
// Pasar el mouse por una terminal alcanza para dictarle (shell/voz.js pregunta
// acá) y, tras un ratito quieto encima, también se lleva el teclado. Caso real
// (pedido 2026-07-23): dictás/pegás un mensaje en una terminal, queda escrito en
// el prompt del agente, y para mandarlo tenías que clickear la card antes de
// apretar Enter.
//   FocoHover.hover()   qué hay bajo el cursor AHORA: {type:'terminal',id} | {type:'jarvis'} | null
//   FocoHover.fijado()  lo último apuntado: un click, o el mouse quieto encima
//   FocoHover.fijar(d) · FocoHover.esEditable(el) · FocoHover.idDeCard(el)

(function (root) {

  // Mudar el foco es más invasivo que apuntar la voz: si estás tipeando en una
  // terminal, rozar el mouse contra la card de al lado NO se lleva las teclas
  // hasta que pares. Ventana desde la última tecla, y cada tecla la renueva:
  // 800 ms es 3-4× el hueco entre teclas de un tipeo corrido (queda protegido
  // de punta a punta) y no se hace notar cuando movés el mouse a propósito para
  // seguir escribiendo en otra terminal.
  const GRACIA_TIPEO_MS = 800;

  // Entradas (ya resueltas por el caller):
  //   hoverTermId        — terminal bajo el cursor (ya pasó el dwell) o null
  //   foco               — dónde está el teclado: 'terminal' | 'editable' | 'libre'
  //                        ('editable' = composer de Jarvis, editor, inputs, iframes)
  //   focoTermId         — si foco==='terminal', cuál
  //   desdeUltimaTeclaMs — ms desde la última tecla tipeada en una terminal
  // Devuelve el id a enfocar, o null = no tocar el foco.
  function decidirFocoPorHover({ hoverTermId, foco, focoTermId, desdeUltimaTeclaMs }) {
    // Cursor fuera de toda terminal: el foco se queda donde está (no lo
    // devolvemos al vacío — si salís de la card y seguís tipeando, le seguís
    // hablando a la misma terminal, igual que el destino de la voz).
    if (hoverTermId == null) return null;
    // Un campo de texto en uso es intocable: lo que estás escribiendo ahí no se
    // puede ir a un PTY por apoyar el mouse en otro lado.
    if (foco === 'editable') return null;
    // Ya está enfocada.
    if (foco === 'terminal' && focoTermId === hoverTermId) return null;
    // Tipeando en otra terminal: esperá a que pare.
    if (foco === 'terminal' && (desdeUltimaTeclaMs ?? Infinity) < GRACIA_TIPEO_MS) return null;
    return hoverTermId;
  }

  // Cuánto hay que quedarse sobre una terminal para que quede APUNTADA al salir
  // el cursor. Cruzarla de paso no deja residuo; apoyarse encima sí. (El hover en
  // curso vale desde el primer milisegundo.)
  const HOVER_DWELL_MS = 200;

  const mismo = (a, b) => a?.type === b?.type && a?.id === b?.id;

  // Only a mouse that MOVES points. When cards move under a still cursor (a new
  // terminal, a dialog that closes, a panel that opens) the browser also fires
  // pointerover, with the coordinates it already had: acting on it took the
  // keyboard away from the terminal just opened, and what you typed went to the
  // agent that happened to end up under the mouse.
  const seMovio = (antes, ahora) => !antes || antes.x !== ahora.x || antes.y !== ahora.y;

  const api = { decidirFocoPorHover, seMovio, GRACIA_TIPEO_MS, HOVER_DWELL_MS };
  api._pure = api;
  root.FocoHover = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  // ── DOM ──
  let _fijado = { type: 'jarvis' };
  let _hover = null;
  const terminal = (id) => root.terminalesXterm?.get(id);

  // id de la terminal de una card del DOM (o null si el elemento no está en una).
  function idDeCard(el) {
    const id = parseInt(el?.closest?.('.terminal-card[id^="terminal-card-"]')?.id.slice('terminal-card-'.length), 10);
    return Number.isNaN(id) ? null : id;
  }
  function esEditable(el) {
    return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || !!el.isContentEditable);
  }
  function _bajo(el) {
    const id = idDeCard(el);
    if (id != null) return { type: 'terminal', id };
    return el?.closest?.('#orch-panel') ? { type: 'jarvis' } : null;
  }

  // Click → apuntado. Capture: para llegar primero, y para que xterm no se coma
  // el evento.
  document.addEventListener('click', (e) => {
    const d = _bajo(e.target);
    if (!d) return;
    _fijado = d;
    if (d.type === 'terminal') root.TerminalAura?.apagar?.(d.id);   // ya la viste: chau aura
  }, true);

  // Hover → dos tiempos: lo que hay bajo el cursor vale al instante (apuntar y
  // hablar tiene que ser inmediato); quedarse quieto encima lo APUNTA de verdad,
  // así el destino sobrevive a que el mouse se vaya al vacío.
  let _dwell = 0;
  function _pasar(nuevo) {
    if (mismo(nuevo, _hover)) return;
    _hover = nuevo;
    clearTimeout(_dwell);
    if (!nuevo) return;
    _dwell = setTimeout(() => {
      _fijado = nuevo;
      if (nuevo.type === 'terminal') _enfocar(nuevo.id);
    }, HOVER_DWELL_MS);
  }
  const _oir = { capture: true, passive: true };
  let _xy = null, _quieto = false;   // last real position · the cards moved, the mouse didn't
  document.addEventListener('pointerover', (e) => {
    const ahora = { x: e.clientX, y: e.clientY };
    if (seMovio(_xy, ahora)) { _xy = ahora; _quieto = false; _pasar(_bajo(e.target)); }
    else if (!mismo(_bajo(e.target), _hover)) { _quieto = true; _pasar(null); }
  }, _oir);
  document.addEventListener('pointermove', (e) => {
    const ahora = { x: e.clientX, y: e.clientY };
    if (!seMovio(_xy, ahora)) return;
    _xy = ahora;
    if (_quieto) { _quieto = false; _pasar(_bajo(e.target)); }
  }, _oir);
  // El cursor se fue de la ventana (relatedTarget null): nada bajo el mouse.
  document.addEventListener('pointerout', (e) => { if (!e.relatedTarget) _pasar(null); }, _oir);

  let _ultimaTecla = 0;   // última tecla tipeada CON el foco en una terminal
  document.addEventListener('keydown', () => {
    if (document.activeElement?.closest?.('.terminal-card')) _ultimaTecla = performance.now();
  }, _oir);

  // Dónde está el teclado ahora mismo: 'terminal' | 'editable' | 'libre'.
  // Ojo con el orden: el helper textarea de xterm ES un <textarea>, así que la
  // terminal se chequea ANTES que lo editable.
  function _foco() {
    const a = document.activeElement;
    if (!a || a === document.body) return 'libre';
    if (a.closest?.('.terminal-card')) return 'terminal';
    return a.tagName === 'IFRAME' || esEditable(a) ? 'editable' : 'libre';
  }

  let _reintento = 0;
  function _enfocar(id) {
    clearTimeout(_reintento);
    const foco = _foco();
    const desde = _ultimaTecla ? performance.now() - _ultimaTecla : Infinity;
    const destino = decidirFocoPorHover({
      hoverTermId: id, foco,
      focoTermId: foco === 'terminal' ? idDeCard(document.activeElement) : null,
      desdeUltimaTeclaMs: desde,
    });
    if (destino == null) {
      // Si lo único que frenó la mudanza fue el tipeo reciente en OTRA terminal,
      // reintentar al vencer la gracia: dejás de tipear con el cursor ya puesto en
      // la otra card y el teclado se muda solo, sin tener que menear el mouse.
      if (foco === 'terminal' && desde < GRACIA_TIPEO_MS) {
        _reintento = setTimeout(() => { if (mismo(_hover, { type: 'terminal', id })) _enfocar(id); },
          GRACIA_TIPEO_MS - desde + 20);
      }
      return;
    }
    // SOLO el foco: `.activa` (la card seleccionada) sigue siendo del CLICK, a
    // pedido del usuario 2026-07-23. Pasar el mouse no es seleccionar.
    terminal(destino)?.term?.focus();
  }

  Object.assign(api, {
    hover: () => _hover, fijado: () => _fijado, fijar: (d) => { _fijado = d; }, idDeCard, esEditable,
  });

})(typeof window !== 'undefined' ? window : globalThis);
