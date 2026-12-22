// JARVIS — «Memoria del proyecto» (window.JarvisMemory): what the AIs know about this
// project. A view of its own (settings/pagina.js): the notes on the left, the open note in
// the middle; read it, correct it, write one, delete it. The notes are files in
// .jarvis/memory/ that the agents read before working and write when they learn something;
// their frontmatter stays out of sight (memory-meta.js partir/armar keep it).
// API: { init, onProjectChanged, abrir() }.
(() => {
  'use strict';
  const M = window.JarvisMemoryMeta;
  const esc = window.JarvisMarkdown.escapar;
  const _t = (s) => window.JarvisI18n?.t?.(s) ?? s;
  const ic = (n, s = 16) => window.icon?.(n, s) || '';

  let _projectId = null;
  let _vista     = null;      // the open view, or null
  let _gen       = 0;         // stale answers are dropped
  let _memorias  = null;      // null = loading
  let _edges     = [];
  let _error     = '';
  let _slug      = null;      // open note
  let _modo      = 'ver';     // 'ver' | 'editar' | 'nueva'
  let _query     = '';
  let _fuente    = null;      // source of the open note
  let _borrador  = null;      // {modo, slug, titulo, cuerpo, fuente}: what was being written when the view closed

  const $ = (s) => _vista?.el.querySelector(s) || null;
  const _url = (slug) => `/api/projects/${_projectId}/memory${slug ? '/' + encodeURIComponent(slug) : ''}`;
  const _mem = (slug) => (_memorias || []).find((m) => m.slug === slug);
  const _visibles = () => M.lista(_memorias, _query);
  const _md = (src) => window.JarvisMarkdown.html(M.partir(src).cuerpo, {
    // A link to a note that doesn't exist (yet) is just its text.
    nota: (t) => { const s = M.slugDeLink(t), m = _mem(s); return m ? `<button type="button" class="link mem-link" data-ir="${s}">${esc(m.titulo)}</button>` : t; },
  });

  async function _pedir(url, method, body) {
    const r = await fetch(url, body === undefined ? { method } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error((d && d.detail) || `HTTP ${r.status}`), { status: r.status });
    return d;
  }
  async function _cargar() {
    const gen = _gen;
    _error = '';
    try {
      const d = await _pedir(_url());
      if (gen !== _gen) return false;
      _memorias = d.memorias || []; _edges = d.edges || [];
    } catch (e) { if (gen !== _gen) return false; _memorias = _memorias || []; _error = String(e?.message || e); }
    return true;
  }

  /* ── The view ── */
  async function abrir() {
    if (_projectId == null) { window.toast?.(_t('Abrí un proyecto para ver su memoria.'), 'info'); return; }
    if (_vista) return;
    _vista = window.JarvisPagina.abrir({ id: 'memoria', nombre: 'Memoria del proyecto', tecla: _tecla, alCerrar: _alCerrar });
    _vista.lista.innerHTML = `
      <h2 class="mem-t">${esc(_t('Memoria del proyecto'))}</h2>
      <button class="btn" id="mem-nueva" type="button">${ic('plus')}${esc(_t('Nueva nota'))}</button>
      <span class="input-wrap" id="mem-busca">${ic('search', 14)}<input type="text" class="input input--sm" id="mem-q" placeholder="${esc(_t('Buscar en las notas'))}"
        value="${esc(_query)}" autocomplete="off" spellcheck="false" aria-label="${esc(_t('Buscar en las notas'))}"></span>
      <div class="mem-list" id="mem-list" role="listbox" aria-label="${esc(_t('Notas'))}"></div>`;
    const q = $('#mem-q');
    q.addEventListener('input', () => { _query = q.value; _pintarLista(); });
    q.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); q.blur(); _mover(_slug ? 0 : 1); }
      else if (e.key === 'Enter' && _visibles()[0]) { e.preventDefault(); _ir(_visibles()[0].slug); }
    });
    _vista.el.addEventListener('click', _onClick);
    _modo = _borrador?.modo || 'ver';
    if (_borrador?.slug) _slug = _borrador.slug;
    _pintar();
    const gen = _gen;
    if (!(await _cargar()) || gen !== _gen || !_vista) return;
    if (!_mem(_slug)) { _slug = _visibles()[0]?.slug || null; if (_modo === 'editar') { _modo = 'ver'; _borrador = null; } }
    _pintar();
  }
  // Closing never asks: what was half written is there on coming back.
  function _alCerrar() {
    if (_sucio()) _borrador = { modo: _modo, slug: _modo === 'editar' ? _slug : null, titulo: $('#mem-titulo').value, cuerpo: $('#mem-c').value, fuente: _fuente };
    _gen++; _vista = null;
  }
  function _reset() { _borrador = null; _memorias = null; _edges = []; _error = ''; _slug = null; _modo = 'ver'; _query = ''; }

  // Something written and not saved?
  const _original = () => (_modo === 'editar' ? { titulo: M.partir(_fuente).titulo || _mem(_slug)?.titulo || '', cuerpo: M.partir(_fuente).cuerpo.trim() } : { titulo: '', cuerpo: '' });
  function _sucio() {
    const t = $('#mem-titulo'), c = $('#mem-c');
    if (_modo === 'ver' || !t || !c) return false;
    const o = _original();
    return t.value.trim() !== o.titulo || c.value.trim() !== o.cuerpo;
  }
  async function _dejar() {
    if (!_sucio()) return true;
    return !!(await window.confirmar?.(_t('Lo que escribiste no se guardó.'), { titulo: _t('¿Descartar los cambios?'), confirmText: _t('Descartar'), cancelText: _t('Cancelar'), peligro: true }));
  }

  async function _onClick(e) {
    const ir = e.target.closest('[data-ir]');
    if (ir) { if (await _dejar()) { _borrador = null; _ir(ir.dataset.ir, true); } return; }
    if (e.target.closest('#mem-nueva')) { if (_modo !== 'nueva' && await _dejar()) _crear(); return; }
    const hacer = { editar: _editar, borrar: _borrar, cancelar: _cancelar, guardar: _guardar, primera: _crear,
      reintentar: () => { _memorias = null; _pintar(); _cargar().then((ok) => ok && _pintar()); } };
    hacer[e.target.closest('[data-mem]')?.dataset.mem]?.();
  }

  /* ── List ── */
  function _pintar() { if (_vista) { _pintarLista(); _pintarNota(); } }

  function _pintarLista() {
    const cont = $('#mem-list');
    if (!cont) return;
    const vacia = !!_memorias && !_memorias.length;
    $('#mem-nueva').hidden = vacia && _modo !== 'nueva'; $('#mem-busca').hidden = vacia;       // the empty page has its own button
    if (_memorias === null) { cont.innerHTML = '<p class="mem-nada"><span class="spinner"></span></p>'; return; }
    if (_error) {
      cont.innerHTML = `<p class="mem-nada">${esc(_t('No se pudo leer la memoria: {m}').replace('{m}', () => _error))}</p>
        <button type="button" class="btn btn--sm" data-mem="reintentar">${esc(_t('Reintentar'))}</button>`;
      return;
    }
    const lista = _visibles();
    cont.innerHTML = lista.length || vacia ? lista.map((m) => `
      <button type="button" class="row mem-row${M.vigente(m) ? '' : ' vieja'}" role="option" data-ir="${esc(m.slug)}" aria-selected="${m.slug === _slug && _modo !== 'nueva'}">
        <span class="row__title" data-i18n-skip>${esc(m.titulo)}</span></button>`).join('')
      : `<p class="mem-nada">${esc(_t('Ninguna nota dice «{x}».').replace('{x}', () => _query.trim()))}</p>`;
  }

  function _ir(slug, scroll) {
    if (!slug) return;
    _slug = slug; _modo = 'ver';
    _vista?.el.querySelectorAll('.mem-row').forEach((r) => {
      const on = r.dataset.ir === slug;
      r.setAttribute('aria-selected', String(on));
      if (on && scroll) r.scrollIntoView({ block: 'nearest' });
    });
    _pintarNota();
  }
  function _mover(d) {
    const xs = _visibles().map((m) => m.slug);
    if (!xs.length) return;
    const i = xs.indexOf(_slug);
    _ir(xs[i < 0 ? 0 : Math.max(0, Math.min(xs.length - 1, i + d))], true);
  }

  /* ── Note ── */
  async function _pintarNota() {
    const v = _vista?.hoja;
    if (!v) return;
    if (_modo !== 'ver') { _pintarEditor(v); return; }
    if (!_mem(_slug)) {
      v.innerHTML = _memorias && !_memorias.length && !_error ? `<div class="mem-vacio"><div class="empty-state">${ic('brain', 20)}
        <p class="empty-state__title">${esc(_t('Todavía no hay notas'))}</p>
        <p class="empty-state__desc">${esc(_t('Lo que una IA aprende de este proyecto queda anotado acá, y las demás lo leen antes de trabajar. También podés escribir vos.'))}</p>
        <div class="empty-state__actions"><button type="button" class="btn btn--primary" data-mem="primera">${esc(_t('Escribir una nota'))}</button></div></div></div>` : '';
      return;
    }
    const slug = _slug, gen = _gen;
    let mem;
    try { mem = await _pedir(_url(slug)); }
    catch (e) {
      if (gen === _gen && slug === _slug) v.innerHTML = `<div class="mem-doc"><p class="mem-nada">${esc(_t('No se pudo leer la nota: {m}').replace('{m}', () => e.message))}</p></div>`;
      return;
    }
    if (gen !== _gen || slug !== _slug || _modo !== 'ver' || !_vista) return;
    _fuente = mem.contenido || '';
    const rel = M.relacionadas(slug, _edges, _memorias).map((s) =>
      `<button type="button" class="link mem-link" data-ir="${esc(s)}" data-i18n-skip>${esc(_mem(s).titulo)}</button>`);
    const cuando = M.fechaRelativa(mem.actualizado || mem.creado, null, _t);
    v.innerHTML = `<article class="mem-doc">
        <header class="mem-cab"><h1 data-i18n-skip>${esc(mem.titulo)}</h1>
          <button type="button" class="btn" data-mem="editar">${esc(_t('Editar'))}</button>
          <button type="button" class="btn btn--ghost" data-mem="borrar">${esc(_t('Eliminar'))}</button></header>
        <p class="mem-meta" data-i18n-skip>${[M.nota(mem, _t), M.autor(mem, _t), cuando].filter(Boolean).map(esc).join(' · ')}</p>
        <div class="md" data-i18n-skip>${_md(_fuente) || `<p>${esc(_t('Está vacía.'))}</p>`}</div>
        ${rel.length ? `<p class="mem-rel"><span>${esc(_t('Relacionadas'))}</span> ${rel.join('<span aria-hidden="true"> · </span>')}</p>` : ''}
      </article>`;
    v.scrollTop = 0;
  }

  // The deleted note can come back for as long as its toast is on screen.
  async function _borrar() {
    const m = _mem(_slug), src = _fuente;
    if (!m) return;
    const xs = _visibles().map((x) => x.slug), i = xs.indexOf(m.slug);
    try { await _pedir(_url(m.slug), 'DELETE'); }
    catch (e) { window.toast?.(_t('No se pudo eliminar: {m}').replace('{m}', () => e.message), 'error'); return; }
    _slug = xs[i + 1] || xs[i - 1] || null;
    if (await _cargar()) _pintar();
    window.toast?.(_t('Nota eliminada'), 'success', null, { accion: { texto: _t('Deshacer'), alHacer: async () => {
      const { titulo, cuerpo } = M.partir(src);
      try {
        const r = await _pedir(_url(), 'POST', { titulo: titulo || m.titulo, contenido: cuerpo });
        await _pedir(_url(r.slug), 'PUT', { contenido: src });          // its other fields (author, dates) too
        _slug = r.slug;
      } catch (e) { window.toast?.(_t('No se pudo guardar: {m}').replace('{m}', () => e.message), 'error'); return; }
      if (await _cargar()) _pintar();
    } } });
  }

  /* ── Editor: a title and a text, for an old note and for a new one ── */
  function _editar() { if (_modo === 'ver' && _mem(_slug) && _fuente != null) { _modo = 'editar'; _pintar(); } }
  function _crear() { _borrador = null; _modo = 'nueva'; _pintar(); }
  async function _cancelar() { if (await _dejar()) { _borrador = null; _modo = 'ver'; _pintar(); } }

  function _pintarEditor(v) {
    if (_borrador?.fuente != null) _fuente = _borrador.fuente;
    const { titulo, cuerpo } = _borrador || _original();
    v.innerHTML = `<div class="mem-doc mem-ed">
        <header class="mem-cab"><input class="input" type="text" id="mem-titulo" maxlength="120" autocomplete="off" value="${esc(titulo)}"
            placeholder="${esc(_t('Título: de qué trata'))}" aria-label="${esc(_t('Título'))}">
          <button class="btn btn--ghost" data-mem="cancelar" type="button">${esc(_t('Cancelar'))}</button>
          <button class="btn btn--primary" data-mem="guardar" id="mem-guardar" type="button" data-tip="${esc(_t('Guardar'))}" data-tip-kbd="Ctrl S">${esc(_t('Guardar'))}</button></header>
        <textarea class="textarea" id="mem-c" spellcheck="true" aria-label="${esc(_t('Texto de la nota'))}"
          placeholder="${esc(_t('Lo que tienen que saber: una decisión, un comando, algo que ya salió mal…'))}"></textarea></div>`;
    const t = v.querySelector('#mem-titulo'), c = v.querySelector('#mem-c'), b = v.querySelector('#mem-guardar');
    c.value = cuerpo;
    const listo = () => { b.disabled = !t.value.trim(); };
    listo();
    t.addEventListener('input', listo);
    // After the title comes the text, not the buttons that sit next to it.
    t.addEventListener('keydown', (e) => { if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) { e.preventDefault(); c.focus(); } });
    if (_modo === 'nueva') t.focus(); else { c.focus(); c.setSelectionRange(0, 0); c.scrollTop = 0; }
  }

  async function _guardar() {
    const titulo = $('#mem-titulo')?.value.trim(), cuerpo = $('#mem-c')?.value ?? '', b = $('#mem-guardar');
    if (!titulo) { $('#mem-titulo')?.focus(); return; }
    if (b?.getAttribute('aria-busy') === 'true') return;
    b?.setAttribute('aria-busy', 'true');
    const nueva = _modo === 'nueva';
    let r;
    const editada = (sobre) => _pedir(_url(_slug), 'PUT', { contenido: M.armar(M.partir(_fuente).front, titulo, cuerpo), sobre });
    try {
      r = nueva ? await _pedir(_url(), 'POST', { titulo, contenido: cuerpo }) : await editada(_fuente).catch(async (e) => {
        if (e.status !== 409) throw e;
        // The AIs write here too: what one of them added meanwhile isn't lost without asking.
        const ok = await window.confirmar(_t('La cambió una IA. Si guardás la tuya, lo que agregó se pierde.'),
          { titulo: _t('La nota cambió mientras la editabas'), confirmText: _t('Guardar la mía'), peligro: true });
        return ok ? editada() : null;
      });
      if (!r) { b?.removeAttribute('aria-busy'); return; }
    } catch (e) { b?.removeAttribute('aria-busy'); window.toast?.(_t('No se pudo guardar: {m}').replace('{m}', () => _t(e.message)), 'error'); return; }
    if (nueva) { _slug = r.slug; _query = ''; const q = $('#mem-q'); if (q) q.value = ''; }
    _modo = 'ver'; _borrador = null;
    if (await _cargar()) { _pintar(); $('.mem-row[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }
    const parecida = nueva && _mem((r.similares || [])[0]);
    if (parecida) window.toast?.(_t('Guardada. Se parece a «{x}»: quizás convenga juntarlas.').replace('{x}', () => parecida.titulo), 'info');
  }

  /* ── Keys (the view passes them first) → true when used ── */
  function _tecla(e) {
    const enCampo = /^(INPUT|TEXTAREA)$/.test(e.target?.tagName || '');
    if (_modo !== 'ver' && (e.ctrlKey || e.metaKey) && (e.code === 'KeyS' || e.key === 'Enter')) { _guardar(); return true; }
    if (e.key === 'Escape') {
      if (_modo !== 'ver') { _cancelar(); return true; }
      if (e.target?.id === 'mem-q' && e.target.value) { e.target.value = _query = ''; _pintarLista(); return true; }
      return false;
    }
    if (enCampo || e.ctrlKey || e.metaKey || e.altKey || _modo !== 'ver') return false;
    if (e.key === '/') { $('#mem-q')?.focus(); return true; }
    if (e.key === 'ArrowDown') { _mover(1); return true; }
    if (e.key === 'ArrowUp') { _mover(-1); return true; }
    return false;
  }

  window.JarvisMemory = {
    init(projectId) { _projectId = projectId; },
    onProjectChanged(projectId) {
      if (String(projectId) === String(_projectId)) return;
      _vista?.cerrar(false);
      _projectId = projectId; _reset();
    },
    abrir,
  };
})();
