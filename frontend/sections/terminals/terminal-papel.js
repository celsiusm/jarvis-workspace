// JARVIS — window.TerminalPapel: what goes in and out of a terminal through the clipboard, the
// files dropped on it, and its right-click menu. Pure part: terminal-paste.js.
(function (global) {
  'use strict';
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const aviso = (texto, tipo, ms) => global.toast?.(t(texto), tipo, ms, { asunto: 'portapapeles' });
  const P = () => global.TerminalPaste;
  const _inst = (id) => global.terminalesXterm?.get(Number(id));

  // ── Out ──────────────────────────────────────────────────────────
  /** The browser refuses the clipboard API without focus or over plain http: the old way then. */
  function _copiarViejo(texto) {
    const ta = document.createElement('textarea'), foco = document.activeElement;
    ta.value = texto;
    ta.readOnly = true;
    ta.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { /* said below */ }
    ta.remove();
    foco?.focus?.({ preventScroll: true });
    aviso(ok ? 'Copiado' : 'No se pudo copiar', ok ? 'success' : 'error', 1400);
  }
  function copiar(texto) {
    if (!texto) return false;
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(texto).then(() => aviso('Copiado', 'success', 1400), () => _copiarViejo(texto));
    else _copiarViejo(texto);
    return true;
  }
  /** A CLI with the mouse copies by itself what you select in it (OSC 52): it lands in the
   *  system clipboard, it is said, and «Copiar» of the menu copies it again. */
  function copioElPrograma(id, texto) {
    if (!texto) return;
    const inst = _inst(id);
    if (inst) inst._copiado = texto;
    copiar(texto);
  }
  const _queCopiar = (inst) => (inst.term.hasSelection() ? inst.term.getSelection() : inst.term.buffer.active.type === 'alternate' ? inst._copiado || '' : '');

  // ── In ───────────────────────────────────────────────────────────
  function pegar(id, texto) {
    const inst = _inst(id);
    if (!texto || !inst) return;
    const envolver = P().debeEnvolverPaste({ visto: inst.vioPaste, activo: inst.term.modes.bracketedPasteMode });
    inst.escribir(P().prepararPaste(texto, envolver));
    inst.term.scrollToBottom();
  }
  /** «Pegar» of the menu: the text there is, else the image (uploaded, and its path is pasted). */
  async function pegarDelPortapapeles(id) {
    try {
      if (!navigator.clipboard.read) { pegar(id, await navigator.clipboard.readText()); return; }
      const todo = await navigator.clipboard.read(), con = (x) => todo.find((it) => it.types.some((y) => y.startsWith(x)));
      const texto = con('text/plain'), img = con('image/');
      if (texto) pegar(id, await (await texto.getType('text/plain')).text());
      else if (img) await pegarArchivos(id, [await img.getType(img.types.find((x) => x.startsWith('image/')))]);
    } catch (_) { aviso('El navegador no dejó leer el portapapeles: pegá con Ctrl+V', 'warning', 5000); }
  }
  /** Uploads a file to this machine and returns its path, for the CLI to read: the browser
   *  doesn't say where a file is. */
  async function subir(file, id, nombre) {
    const fd = new FormData();
    fd.append('archivo', file, nombre || P().nombrePegado({ nombre: file.name, mime: file.type, ts: Date.now() }));
    const r = await fetch(`/api/terminals/${id}/upload-media`, { method: 'POST', body: fd });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error(typeof d?.detail === 'string' ? d.detail : `HTTP ${r.status}`);
    return d.path;
  }
  async function pegarArchivos(id, archivos, pegados) {
    const inst = _inst(id);
    try { pegar(id, P().rutasParaPegar(await Promise.all(archivos.map((f) => subir(f, id))), inst.tipoIa) + (archivos.length > 1 ? ' ' : '')); }
    catch (e) {
      const otra = pegados && P().siFalla(inst.tipoIa);
      if (otra) inst.escribir(otra);
      else global.toast?.(t('No se pudo subir: {m}').replace('{m}', () => e.message), 'error', 7000);
    }
  }

  /** The listeners of one terminal. `on` = addEventListener that ends with it. */
  function montar(inst, on) {
    const { id, container, term } = inst;
    // xterm keeps the paste mode, but not whether it was ever told: tmux doesn't say it on attach.
    for (const final of ['h', 'l']) term.parser.registerCsiHandler({ prefix: '?', final }, (ps) => {
      if (ps.some((p) => (Array.isArray(p) ? p[0] : p) === 2004)) inst.vioPaste = true;
      return false;
    });
    on(container, 'paste', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const texto = e.clipboardData?.getData('text/plain'), plan = P().planDePaste({ texto, items: e.clipboardData?.items });
      if (plan === 'texto') pegar(id, texto);
      else if (plan === 'archivos') pegarArchivos(id, [...e.clipboardData.files], true);
    }, { capture: true });
    // Ctrl + right click keeps the browser's own menu.
    on(container, 'contextmenu', (e) => { if (!e.ctrlKey) { e.preventDefault(); menu({ x: e.clientX, y: e.clientY }, id); } });

    let cartel = null;
    const quitar = () => { cartel?.remove(); cartel = null; };
    const encima = (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      if (cartel) return;
      cartel = document.createElement('div');
      cartel.className = 'term-drop';
      cartel.innerHTML = `<span>${global.icon('download', 16)}<b></b></span>`;
      cartel.querySelector('b').textContent = t('Soltalo acá');
      container.appendChild(cartel);
    };
    on(container, 'dragenter', encima);
    on(container, 'dragover', encima);
    // (xterm's own layers send dragleave when the file moves from one to another)
    on(container, 'dragleave', (e) => { if (!container.contains(e.relatedTarget)) quitar(); });
    on(container, 'drop', (e) => {
      e.preventDefault();
      quitar();
      const archivos = [...(e.dataTransfer.files || [])];
      if (archivos.length) pegarArchivos(id, archivos); else pegar(id, e.dataTransfer.getData('text/plain'));
      global.JarvisTarjetas?.activar?.(id);
    });
  }

  // ── Menu ─────────────────────────────────────────────────────────
  /** Clears the screen and its history, here and in tmux (or a reload would bring it back). */
  function limpiar(id) {
    const ws = _inst(id)?.ws;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'limpiar' }));
  }
  /** What makes sense on the content of a terminal. A CLI that takes the whole screen has no
   *  history here: searching and clearing are its own. */
  function pantalla(id) {
    const inst = _inst(id);
    if (!inst || inst.term.buffer.active.type === 'alternate') return [];
    return [
      { label: t('Buscar'), icon: 'search', kbd: 'Ctrl Shift G', onSelect: () => global.JarvisBuscarTerminal.abrir(id) },
      { label: t('Limpiar'), icon: 'eraser', onSelect: () => { limpiar(id); global.JarvisTarjetas?.enfocar?.(); } },
    ];
  }
  /** Right click on the content. */
  function menu(punto, id) {
    const inst = _inst(id);
    if (!inst) return;
    const texto = _queCopiar(inst);              // now: opening the menu may clear the selection
    const de = global.JarvisTarjetas.acciones(id), sobra = new Set(['Renombrar', 'Cerrar las demás'].map(t));
    global.ui.menu(punto, [
      { label: t('Copiar'), icon: 'copy', kbd: 'Ctrl C', disabled: !texto, onSelect: () => copiar(texto) },
      { label: t('Pegar'), icon: 'clipboard', kbd: 'Ctrl V', onSelect: () => pegarDelPortapapeles(id) },
      { label: t('Seleccionar todo'), icon: 'list-checks', onSelect: () => inst.term.selectAll() },
      '-', ...de.filter((x) => !sobra.has(x.label)),
    ]);
  }

  global.TerminalPapel = { montar, copiar, copioElPrograma, pegar, pegarDelPortapapeles, subir, limpiar, menu };
  global.JarvisTerminalMenu = { pantalla };
  /** Pastes at the prompt of a terminal WITHOUT sending it (the browser's «Mandar»). false = it
   *  isn't connected. */
  global.pegarEnTerminal = (id, texto) => {
    if (_inst(id)?.ws?.readyState !== WebSocket.OPEN) return false;
    pegar(Number(id), texto);
    return true;
  };
  global.subirImagenTerminal = subir;
})(window);
