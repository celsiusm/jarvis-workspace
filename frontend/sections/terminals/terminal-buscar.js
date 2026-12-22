'use strict';
// JARVIS — window.JarvisBuscarTerminal: find in the output of a terminal (Ctrl+Shift+G).
// It searches what xterm keeps (5000 lines). A CLI that takes the whole screen keeps its
// history to itself: there it says so and offers the Chat, which has it.
(function (root) {
  /** Matches of `q` in `filas` ({texto, sigue}: `sigue` = it goes on from the row above), top to
   *  bottom: [{fila, i, n}] with `i`/`n` in characters of that row's LOGICAL line, whose rows
   *  are [fila, …]. Upper and lower case are the same unless `q` has capitals. PURE. */
  function coincidencias(filas, q) {
    const out = [];
    if (!q) return out;
    const exacto = q !== q.toLowerCase(), aguja = exacto ? q : q.toLowerCase();
    for (let f = 0; f < filas.length;) {
      let g = f + 1, linea = filas[f].texto;
      while (g < filas.length && filas[g].sigue) linea += filas[g++].texto;
      const donde = exacto ? linea : linea.toLowerCase();
      for (let i = donde.indexOf(aguja); i >= 0; i = donde.indexOf(aguja, i + aguja.length)) {
        // the row where it starts, and the place in it
        let k = f, resto = i;
        while (resto >= filas[k].texto.length && k + 1 < g) resto -= filas[k++].texto.length;
        out.push({ fila: k, i: resto, n: aguja.length });
      }
      f = g;
    }
    return out;
  }
  const _pure = { coincidencias };
  root.JarvisBuscarTerminal = { _pure };
  if (typeof module !== 'undefined' && module.exports) module.exports = _pure;
  if (typeof document === 'undefined') return;

  const t = (s) => (root.JarvisI18n?.t ? root.JarvisI18n.t(s) : s);
  let _abierta = null;       // {id, term, el, inp, n, lista, k}

  function _filas(term) {
    const b = term.buffer.active, out = [];
    // Untrimmed when the next row goes on: the space at the edge is part of the line.
    for (let y = 0; y < b.length; y++) out.push({ texto: b.getLine(y).translateToString(!b.getLine(y + 1)?.isWrapped), sigue: b.getLine(y).isWrapped });
    return out;
  }
  /** Characters → columns: a wide one takes two. */
  function _columnas(linea, hasta) {
    let c = 0;
    for (let i = 0; i < hasta;) {
      const cel = linea.getCell(c);
      if (!cel) return c + (hasta - i);
      i += cel.getChars().length || 1;
      c += cel.getWidth() || 1;
    }
    return c;
  }
  function _ir(k) {
    const a = _abierta, total = a.lista.length;
    a.k = total ? (k + total) % total : -1;
    a.n.textContent = !a.inp.value ? '' : total ? t('{i} de {n}').replace('{i}', a.k + 1).replace('{n}', total) : t('Nada');
    a.el.classList.toggle('sin-nada', !!a.inp.value && !total);
    if (!total) { a.term.clearSelection(); return; }
    const m = a.lista[a.k], linea = a.term.buffer.active.getLine(m.fila);
    const c0 = _columnas(linea, m.i), c1 = Math.max(c0 + 1, _columnas(linea, m.i + m.n));
    a.term.select(c0, m.fila, c1 - c0);
    a.term.scrollToLine(Math.max(0, m.fila - Math.floor(a.term.rows / 2)));
  }
  /** From the newest: what you look for in a terminal has usually just gone by. */
  function _buscar() { _abierta.lista = coincidencias(_filas(_abierta.term), _abierta.inp.value); _ir(_abierta.lista.length - 1); }

  function cerrar(volver = true) {
    const a = _abierta;
    if (!a) return;
    _abierta = null;
    a.el.remove();
    if (volver) root.JarvisTarjetas?.enfocarVista?.(a.id);
  }

  function abrir(id = root.FocoHover?.idDeCard?.(document.activeElement) ?? root.JarvisTarjetas?.activa?.()) {
    const inst = root.terminalesXterm?.get(Number(id)), JT = root.JarvisTarjetas;
    if (!inst) return;
    if (JT.vistaDe(id) === 'chat' && root.JarvisConversacion?.soporte?.(inst.tipoIa) === 'completo') return;
    if (inst.term.buffer.active.type === 'alternate') {
      const chat = root.JarvisConversacion?.soporte?.(inst.tipoIa) === 'completo';
      root.toast?.(t('Este programa ocupa toda la pantalla: acá no queda historial donde buscar.'), 'info', 7000,
        { asunto: 'buscar', accion: chat ? { texto: t('Ver la conversación'), alHacer: () => JT.cambiarVista(id, 'chat') } : undefined });
      return;
    }
    if (_abierta?.id === Number(id)) { _abierta.inp.select(); return; }
    cerrar(false);
    const el = document.createElement('div');
    el.className = 'term-buscar';
    el.innerHTML = `<input class="input input--sm" type="text" spellcheck="false" autocomplete="off" placeholder="Buscar" aria-label="Buscar en la terminal">
      <span class="term-buscar__n" role="status" data-i18n-skip></span>
      <button class="btn-icon btn-icon--sm" type="button" data-b="-1" aria-label="Más arriba" data-tip="Más arriba" data-tip-kbd="Enter">${root.icon('arrow-up', 14)}</button>
      <button class="btn-icon btn-icon--sm" type="button" data-b="1" aria-label="Más abajo" data-tip="Más abajo" data-tip-kbd="Shift Enter">${root.icon('arrow-down', 14)}</button>
      <button class="btn-icon btn-icon--sm" type="button" data-b="x" aria-label="Cerrar" data-tip="Cerrar" data-tip-kbd="Esc">${root.icon('x', 14)}</button>`;
    inst.container.appendChild(el);
    const inp = el.querySelector('input');
    _abierta = { id: Number(id), term: inst.term, el, inp, n: el.querySelector('.term-buscar__n'), lista: [], k: -1 };
    // It lives over the terminal, whose listeners take the paste, the wheel and the keys.
    for (const ev of ['paste', 'mousedown', 'mouseup', 'dblclick', 'contextmenu', 'wheel']) el.addEventListener(ev, (e) => e.stopPropagation());
    const sel = inst.term.getSelection();
    if (sel && !sel.includes('\n') && sel.length < 80) inp.value = sel.trim();
    inp.addEventListener('input', _buscar);
    el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); cerrar(); }
      else if (e.key === 'Enter' && e.target === inp) { e.preventDefault(); _ir(_abierta.k + (e.shiftKey ? 1 : -1)); }
    });
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = e.target.closest('[data-b]')?.dataset.b;
      if (b === 'x') cerrar(); else if (b) { _ir(_abierta.k + Number(b)); inp.focus(); }
    });
    inp.focus(); inp.select();
    if (inp.value) _buscar();
  }

  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.code !== 'KeyG') return;
    if (root.JarvisShell?.modo?.() === 'agente' || root.ui.hayDialogo() || root.JarvisPagina?.abierta?.() || root.JarvisPaleta?.abierta?.()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    abrir();
  }, true);

  Object.assign(root.JarvisBuscarTerminal, { abrir, cerrar, olvidar: (id) => { if (_abierta?.id === Number(id)) cerrar(false); } });
})(typeof window !== 'undefined' ? window : globalThis);
