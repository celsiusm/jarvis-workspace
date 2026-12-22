'use strict';
// JARVIS — window.FocoHover: the mouse points. Resting it on a terminal is enough to dictate to it
// (shell/voz.js asks here) and, after a moment, to type in it: you write or dictate something in a
// terminal and press Enter without clicking first. Pointing is not selecting: the current terminal
// changes only with a click.
//   hover()   what is under the cursor NOW: {type: 'terminal', id} | {type: 'jarvis'} | null
//   fijado()  the last thing pointed at: a click, or the mouse resting on it
//   fijar(d) · esEditable(el) · idDeCard(el)
(function (root) {
  // Typing in a terminal, brushing the next one with the mouse doesn't take the keys away until
  // you stop: 3-4 times the gap between keys of somebody typing.
  const GRACIA_TIPEO_MS = 800;
  // How long the mouse has to rest on a terminal. Crossing it leaves no trace.
  const HOVER_DWELL_MS = 200;

  /** Which terminal gets the keyboard, or null = leave it where it is. PURE.
   *  hoverTermId: the one under the mouse, already rested on · foco: where the keyboard is,
   *  'terminal' | 'editable' (any box you write in: a chat, a file, a field) | 'libre' ·
   *  focoTermId: which terminal · desdeUltimaTeclaMs: since the last key typed in a terminal. */
  function decidirFocoPorHover({ hoverTermId, foco, focoTermId, desdeUltimaTeclaMs }) {
    if (hoverTermId == null) return null;                 // off every terminal: you keep talking to the last one
    if (foco === 'editable') return null;                 // what you are writing there can't end in a terminal
    if (foco === 'terminal' && focoTermId === hoverTermId) return null;
    if (foco === 'terminal' && (desdeUltimaTeclaMs ?? Infinity) < GRACIA_TIPEO_MS) return null;
    return hoverTermId;
  }

  const mismo = (a, b) => a?.type === b?.type && a?.id === b?.id;
  // Only a mouse that MOVES points. When tiles move under a still cursor (a new terminal, a
  // panel that opens) the browser fires pointerover too, with the coordinates it already had.
  const seMovio = (antes, ahora) => !antes || antes.x !== ahora.x || antes.y !== ahora.y;

  const api = { decidirFocoPorHover, seMovio, GRACIA_TIPEO_MS, HOVER_DWELL_MS };
  api._pure = api;
  root.FocoHover = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  let _fijado = { type: 'jarvis' };
  let _hover = null;

  function idDeCard(el) {
    const id = parseInt(el?.closest?.('.terminal-card[id^="terminal-card-"]')?.id.slice('terminal-card-'.length), 10);
    return Number.isNaN(id) ? null : id;
  }
  const esEditable = (el) => !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || !!el.isContentEditable);
  function _bajo(el) {
    const id = idDeCard(el);
    if (id != null) return { type: 'terminal', id };
    return el?.closest?.('#orch-panel') ? { type: 'jarvis' } : null;
  }

  document.addEventListener('click', (e) => { const d = _bajo(e.target); if (d) _fijado = d; }, true);

  // What is under the cursor counts at once (point and talk); resting on it is what stays
  // when the mouse goes away.
  let _dwell = 0;
  function _pasar(nuevo) {
    if (mismo(nuevo, _hover)) return;
    _hover = nuevo;
    clearTimeout(_dwell);
    if (nuevo) _dwell = setTimeout(() => { _fijado = nuevo; if (nuevo.type === 'terminal') _enfocar(nuevo.id); }, HOVER_DWELL_MS);
  }
  const _oir = { capture: true, passive: true };
  let _xy = null, _quieto = false;   // last real position · the tiles moved, the mouse didn't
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
  document.addEventListener('pointerout', (e) => { if (!e.relatedTarget) _pasar(null); }, _oir);   // it left the window

  // A terminal has the keyboard only through xterm's own field: a chat box or a rename field
  // inside a tile is something you write in.
  const _esTerminal = (a) => !!a?.classList?.contains('xterm-helper-textarea');
  let _ultimaTecla = 0;
  document.addEventListener('keydown', () => { if (_esTerminal(document.activeElement)) _ultimaTecla = performance.now(); }, _oir);

  function _foco() {
    const a = document.activeElement;
    if (!a || a === document.body) return 'libre';
    if (_esTerminal(a)) return 'terminal';
    return a.tagName === 'IFRAME' || esEditable(a) ? 'editable' : 'libre';
  }

  let _reintento = 0;
  function _enfocar(id) {
    clearTimeout(_reintento);
    const foco = _foco(), desde = _ultimaTecla ? performance.now() - _ultimaTecla : Infinity;
    const destino = decidirFocoPorHover({ hoverTermId: id, foco, desdeUltimaTeclaMs: desde,
      focoTermId: foco === 'terminal' ? idDeCard(document.activeElement) : null });
    if (destino != null) { root.JarvisTarjetas?.enfocarVista?.(destino, { hover: true }); return; }
    // Only your typing held it back: when it stops, with the mouse still there, it moves.
    if (foco === 'terminal' && desde < GRACIA_TIPEO_MS) {
      _reintento = setTimeout(() => { if (mismo(_hover, { type: 'terminal', id })) _enfocar(id); }, GRACIA_TIPEO_MS - desde + 20);
    }
  }

  Object.assign(api, { hover: () => _hover, fijado: () => _fijado, fijar: (d) => { _fijado = d; }, idDeCard, esEditable });
})(typeof window !== 'undefined' ? window : globalThis);
