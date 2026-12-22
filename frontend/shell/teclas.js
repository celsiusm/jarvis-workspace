// JARVIS — window.JarvisTeclas: the shortcuts of the whole app, in one table. Settings →
// Atajos lists THIS table (`lista()`), so what it says is what works.
//
// Rule: each one works with a terminal focused, or it isn't a shortcut. The letters a shell
// or a CLI uses (Ctrl+B, C, D, E, J, L, R, T, W…) are left to them, and so are the chords a
// browser never hands over (Ctrl+N, T, W and their Shift; Firefox keeps Ctrl+Shift+P too).
// Listened to in the capture phase: before xterm, and before the browser's own.
(function (global) {
  'use strict';

  // `ctrl` + `shift` + key. `aca: false` = its owner handles it; here only to be listed.
  const TABLA = [
    { id: 'buscar', letra: 'k', que: 'Buscar' },
    { id: 'archivo', letra: 'p', que: 'Ir a un archivo' },
    { id: 'terminal', control: 'quick-terminal', que: 'Nueva terminal' },
    { id: 'vista', shift: true, letra: 'f', que: 'Todas las terminales o una', aca: false },
    { id: 'vecina', shift: true, codigo: 'ArrowLeft', kbd: 'Ctrl Shift ← →', que: 'Terminal anterior o siguiente', aca: false },
    { id: 'buscar-terminal', shift: true, letra: 'g', que: 'Buscar en la terminal', aca: false },
    { id: 'panel', shift: true, letra: 'e', que: 'Mostrar u ocultar el panel' },
    { id: 'lista', shift: true, letra: 'b', que: 'Plegar o desplegar la lista' },
    { id: 'jarvis', shift: true, letra: 'j', que: 'Hablar con Jarvis' },
    { id: 'abrir-proyecto', shift: true, letra: 'o', que: 'Abrir proyecto' },
    { id: 'proyecto', digito: true, kbd: 'Ctrl 1 … 9', que: 'Ir a un proyecto de la lista' },
    { id: 'alternar', signo: '.', codigo: 'Period', que: 'Del proyecto al último agente, y volver' },
    { id: 'ajustes', signo: ',', codigo: 'Comma', que: 'Ajustes' },
  ];

  /** Which shortcut an event is ({id, n}), or null. PURE. */
  function atajoDe(e) {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
    const k = String(e.key || '').toLowerCase();
    // the letter as typed (Dvorak, AZERTY); the physical key when the layout has no such letter
    const letra = (l) => k === l || (!/^[a-z]$/.test(k) && e.code === `Key${l.toUpperCase()}`);
    for (const a of TABLA) {
      if (a.control || !!a.shift !== !!e.shiftKey) continue;
      if (a.letra ? letra(a.letra) : a.digito ? /^[1-9]$/.test(k) || /^Digit[1-9]$/.test(e.code || '') : a.signo === k || a.codigo === e.code) {
        return a.digito ? { id: a.id, n: Number(/^[1-9]$/.test(k) ? k : e.code.slice(5)) } : { id: a.id };
      }
    }
    return null;
  }

  const _escrito = (a) => a.kbd || `Ctrl ${a.shift ? 'Shift ' : ''}${(a.letra || a.signo).toUpperCase()}`;
  const _pure = { TABLA, atajoDe };
  if (typeof module !== 'undefined' && module.exports) module.exports = _pure;
  if (typeof document === 'undefined') return;

  const HACER = {
    buscar: () => (global.JarvisPaleta?.abierta?.() ? global.JarvisPaleta.cerrar() : global.JarvisPaleta?.abrir?.()),
    archivo: () => global.JarvisPaleta?.abrir?.({ archivos: true }),
    terminal: () => global.JarvisNuevoAgente(),
    panel: () => global.JarvisDock?.toggle?.(),
    lista: () => global.JarvisPlegado.alternar(),
    jarvis: () => { global.JarvisDock?.setTab?.('jarvis'); global.JarvisChatVista?.foco?.(); },
    'abrir-proyecto': () => global.JarvisProyectoNuevo.abrir(),
    proyecto: ({ n }) => { const p = global.JarvisLista.todos().filter((x) => x.seccion !== 'archived')[n - 1]; if (p) global.JarvisShell.abrirProyecto(p.id); },
    alternar: () => global.JarvisShell?.alternar?.(),
    ajustes: () => global.JarvisSettings?.open?.(),
  };
  // These open over whatever is there; for the rest, a page open on top (Ajustes, Memoria) steps aside.
  const SOBRE_AJUSTES = new Set(['buscar', 'archivo', 'ajustes']);

  document.addEventListener('keydown', (e) => {
    if (global.JarvisControls.capturando()) return;       // Settings is asking for a new key
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
    const a = mod && global.JarvisControls.esAtajo('quick-terminal', e) ? { id: 'terminal' } : atajoDe(e);
    if (!a || !HACER[a.id]) return;
    if (global.ui.hayDialogo()) { if (a.id === 'archivo') e.preventDefault(); return; }    // it owns the keyboard (and no print window)
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    if (!SOBRE_AJUSTES.has(a.id)) { global.JarvisPagina?.cerrar?.(); global.JarvisPaleta?.cerrar?.(); }
    HACER[a.id](a);
  }, true);

  // terminal.js asks before sending a key to the program: true = it is ours.
  global._jarvisHandleControlKey = (e) => !global.JarvisControls.capturando()
    && (!!atajoDe(e) || global.JarvisControls.esAtajo('mic-ptt', e));

  global.JarvisTeclas = { _pure,
    /** [{kbd, que}] in Spanish; `control` = the person can change it (JarvisControls). */
    lista: () => TABLA.map((a) => ({ id: a.id, que: a.que, control: a.control || null,
      kbd: a.control ? `Ctrl ${global.JarvisControls.label(a.control)}` : _escrito(a) })) };
})(typeof window !== 'undefined' ? window : globalThis);
