// JARVIS — window.TerminalPapel: what goes in and out of a terminal through the clipboard, and
// its right-click menu. How a paste is wrapped and what wins between text and image:
// terminal-paste.js (pure).
(function (global) {
  'use strict';
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const aviso = (texto, tipo, ms) => global.toast?.(t(texto), tipo, ms, { asunto: 'portapapeles' });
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
    // Bracketed only if the program asked for it: without that, a password pasted in sudo
    // arrived as «^[[200~…».
    const envolver = inst.term._jvEnvolverPaste ? inst.term._jvEnvolverPaste() : true;
    global.mandarEntrada(id, inst.ws, global.TerminalPaste.prepararPaste(texto, envolver));
    inst.term.scrollToBottom();
  }
  /** «Pegar» of the menu: the text there is, else the image, uploaded (its path is pasted). */
  async function pegarDelPortapapeles(id) {
    try {
      if (navigator.clipboard.read) {
        for (const it of await navigator.clipboard.read()) {
          if (it.types.includes('text/plain')) { pegar(id, await (await it.getType('text/plain')).text()); return; }
          const img = it.types.find((x) => x.startsWith('image/'));
          if (img) {
            const nombre = global.TerminalPaste.nombreImagenPegada({ nombre: '', mime: img, ts: Date.now() });
            pegar(id, await subir(await it.getType(img), id, nombre));
            return;
          }
        }
        return;
      }
      pegar(id, await navigator.clipboard.readText());
    } catch (_) { aviso('El navegador no dejó leer el portapapeles: pegá con Ctrl+V', 'warning', 5000); }
  }
  /** Uploads an image or a video and returns its path on disk, for the CLI to read: the
   *  browser doesn't say where a file is. An image goes as JSON; a video, streamed. */
  async function subir(file, id, nombre) {
    let r;
    if (/^video\//i.test(file.type || '')) {
      const fd = new FormData();
      fd.append('archivo', file, nombre || file.name || 'video.mp4');
      r = await fetch(`/api/terminals/${id}/upload-media`, { method: 'POST', body: fd });
    } else {
      const url = await new Promise((ok, mal) => { const l = new FileReader(); l.onload = () => ok(l.result); l.onerror = mal; l.readAsDataURL(file); });
      r = await fetch(`/api/terminals/${id}/upload-image`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image_base64: url.split(',')[1], filename: nombre }) });
    }
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error(typeof d?.detail === 'string' ? d.detail : `HTTP ${r.status}`);
    return d.path;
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

  global.TerminalPapel = { copiar, copioElPrograma, pegar, pegarDelPortapapeles, subir, limpiar, menu };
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
