// JARVIS — «Memoria del proyecto» (window.JarvisMemory), inside Settings.
// What do the agents know about this project? A searchable list of notes and the note:
// read it, edit it, delete it, write one. The notes are files in .jarvis/memory/ that the
// agents read before working and write when they learn something; their frontmatter stays
// out of sight (memory-meta.js partir/armar keep it).
// settings.js calls montar/desmontar and forwards keys to tecla(). Text: shared/markdown.js.
(() => {
  'use strict';
  const M = window.JarvisMemoryMeta;
  const esc = window.JarvisMarkdown.escapar;
  const _t = (s) => window.JarvisI18n?.t?.(s) ?? s;
  const ic = (n, s = 16) => window.icon?.(n, s) || '';
  const VOLVER = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6"/></svg>';

  let _projectId = null;
  let _root      = null;      // host while mounted
  let _gen       = 0;         // stale responses are dropped
  let _memorias  = null;      // null = loading
  let _edges     = [];
  let _error     = '';
  let _slug      = null;      // open note
  let _modo      = 'ver';     // 'ver' | 'editar' | 'nueva'
  let _leyendo   = false;     // narrow: the note covers the list
  let _query     = '';
  let _fuente    = null;      // source of the open note
  let _borrador  = null;      // {modo, slug, titulo, cuerpo}: what was being written when Settings closed

  const $ = (s) => _root?.querySelector(s) || null;
  const _url = (slug) => `/api/projects/${_projectId}/memory${slug ? '/' + encodeURIComponent(slug) : ''}`;
  const _mem = (slug) => (_memorias || []).find((m) => m.slug === slug);
  const _visibles = () => M.lista(_memorias, _query);
  const _md = (src) => window.JarvisMarkdown.html(M.partir(src).cuerpo, {
    // A link to a note that doesn't exist (yet) is just its text.
    nota: (t) => { const s = M.slugDeLink(t), m = _mem(s); return m ? `<button type="button" class="link mem-link" data-ir="${s}">${esc(m.titulo)}</button>` : t; },
  });

  async function _pedir(url, opts) {
    const r = await fetch(url, opts);
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error((d && d.detail) || `HTTP ${r.status}`);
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

  /* ── Mount ── */
  async function montar(el, opts = {}) {
    desmontar();
    _root = el;
    if (opts.projectId != null && String(opts.projectId) !== String(_projectId)) { _projectId = opts.projectId; _reset(); }
    _modo = _borrador?.modo || 'ver'; _leyendo = _modo !== 'ver';
    if (_borrador?.slug) _slug = _borrador.slug;
    const gen = _gen;
    if (_projectId == null) {
      el.innerHTML = `<div class="empty-state"><p class="empty-state__title">${esc(_t('Abrí un proyecto para ver su memoria'))}</p></div>`;
      return;
    }
    el.innerHTML = `
      <div class="mem-cq"><div class="mem" id="mem">
        <aside class="mem-side" aria-label="${esc(_t('Notas'))}">
          <div class="mem-tools">
            <span class="input-wrap mem-find">${ic('search', 14)}<input type="text" class="input" id="mem-q" placeholder="${esc(_t('Buscar en las notas'))}"
              value="${esc(_query)}" autocomplete="off" spellcheck="false" aria-label="${esc(_t('Buscar en las notas'))}"></span>
            <button class="btn" id="mem-nueva" type="button">${ic('plus', 16)}${esc(_t('Nota'))}</button>
          </div>
          <div class="mem-list" id="mem-list" role="listbox" aria-label="${esc(_t('Notas'))}"></div>
        </aside>
        <section class="mem-reader" id="mem-reader"></section>
      </div></div>`;
    $('#mem-q').addEventListener('input', (e) => { _query = e.target.value; _pintarLista(); });
    $('#mem-q').addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); e.target.blur(); _mover(_slug ? 0 : 1); }
      else if (e.key === 'Enter' && _visibles()[0]) { e.preventDefault(); _abrir(_visibles()[0].slug); }
    });
    $('#mem-nueva').addEventListener('click', _crear);
    _root.addEventListener('click', _onClick);
    _pintar();
    if (!(await _cargar()) || gen !== _gen || !_root) return;
    if (!_mem(_slug)) { _slug = _visibles()[0]?.slug || null; if (_modo === 'editar') { _modo = 'ver'; _borrador = null; } }
    _pintar();
  }

  function desmontar() {
    if (_sucio()) _borrador = { modo: _modo, slug: _modo === 'editar' ? _slug : null, titulo: $('#mem-t').value, cuerpo: $('#mem-c').value, fuente: _fuente };
    _root?.removeEventListener('click', _onClick);
    _gen++; _root = null;
  }
  function _reset() { _borrador = null; _memorias = null; _edges = []; _error = ''; _slug = null; _modo = 'ver'; _leyendo = false; _query = ''; }

  // Something written and not saved?
  const _original = () => (_modo === 'editar' ? { titulo: M.partir(_fuente).titulo || _mem(_slug)?.titulo || '', cuerpo: M.partir(_fuente).cuerpo.trim() } : { titulo: '', cuerpo: '' });
  function _sucio() {
    const t = $('#mem-t'), c = $('#mem-c');
    if (_modo === 'ver' || !t || !c) return false;
    const o = _original();
    return t.value.trim() !== o.titulo || c.value.trim() !== o.cuerpo;
  }
  async function _dejar() {
    return !_sucio() || !!(await window.confirmar?.(_t('Lo que escribiste no se guardó.'), { titulo: _t('¿Descartar los cambios?'), confirmText: _t('Descartar'), peligro: true }));
  }

  async function _onClick(e) {
    const ir = e.target.closest('[data-ir]');
    if (ir) { if (await _dejar()) { _borrador = null; _abrir(ir.dataset.ir, true); } return; }
    const a = e.target.closest('[data-mem]')?.dataset.mem;
    if (a === 'volver') { _leyendo = false; if (_modo !== 'ver') _cancelar(); else $('#mem')?.classList.remove('leyendo'); }
    else if (a === 'editar') _editar();
    else if (a === 'borrar') _borrar();
    else if (a === 'cancelar') _cancelar();
    else if (a === 'guardar') _guardar();
    else if (a === 'primera') _crear();
    else if (a === 'reintentar') { _memorias = null; _pintar(); _cargar().then((ok) => ok && _pintar()); }
  }

  /* ── List ── */
  function _pintar() { if (_root) { _pintarLista(); _pintarNota(); } }

  function _pintarLista() {
    const cont = $('#mem-list');
    if (!cont) return;
    $('.mem-tools').hidden = !!_memorias && !_memorias.length;       // the empty state has its own button
    if (_memorias === null) { cont.innerHTML = `<p class="sx-loading"><span class="spinner"></span>${esc(_t('Cargando…'))}</p>`; return; }
    if (_error) {
      cont.innerHTML = `<p class="mem-vacio">${esc(_t('No se pudo leer la memoria: {m}').replace('{m}', _error))}</p>
        <button type="button" class="btn btn--sm" data-mem="reintentar">${esc(_t('Reintentar'))}</button>`;
      return;
    }
    const lista = _visibles();
    cont.innerHTML = lista.length || !_memorias.length ? lista.map((m) => `
      <button type="button" class="row row--2l mem-row${M.vigente(m) ? '' : ' vieja'}" role="option" data-ir="${esc(m.slug)}" aria-selected="${m.slug === _slug && _modo !== 'nueva'}">
        <span class="row__text"><span class="row__title" data-i18n-skip>${esc(m.titulo)}</span>
          <span class="row__meta" data-i18n-skip>${esc(M.nota(m, _t) || (m.resumen || '').replace(/[*`]/g, ''))}</span></span></button>`).join('')
      : `<p class="mem-vacio">${esc(_t('Ninguna nota dice «{x}».').replace('{x}', _query.trim()))}</p>`;
  }

  function _abrir(slug, scroll) {
    if (!slug) return;
    _slug = slug; _modo = 'ver'; _leyendo = true;
    _root?.querySelectorAll('.mem-row').forEach((r) => {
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
    _abrir(xs[i < 0 ? 0 : Math.max(0, Math.min(xs.length - 1, i + d))], true);
  }

  /* ── Note ── */
  const _barra = (acciones) => `<div class="mem-bar">
      <button type="button" class="btn-icon btn-icon--sm mem-volver" data-mem="volver" data-tip="${esc(_t('Volver a la lista'))}" aria-label="${esc(_t('Volver a la lista'))}">${VOLVER}</button>
      ${acciones}</div>`;

  async function _pintarNota() {
    const v = $('#mem-reader');
    if (!v) return;
    $('#mem')?.classList.toggle('leyendo', _leyendo);
    if (_modo !== 'ver') { _pintarEditor(v); return; }
    if (!_mem(_slug)) {
      v.innerHTML = _memorias && !_memorias.length && !_error ? `<div class="empty-state">${ic('brain', 20)}
        <p class="empty-state__title">${esc(_t('Todavía no hay notas'))}</p>
        <p class="empty-state__desc">${esc(_t('Cuando un agente descubre algo del proyecto lo anota acá, y los demás ya no tienen que averiguarlo. También podés escribir vos.'))}</p>
        <div class="empty-state__actions"><button type="button" class="btn btn--primary" data-mem="primera">${ic('plus', 16)}${esc(_t('Escribir una nota'))}</button></div></div>` : '';
      return;
    }
    const slug = _slug, gen = _gen;
    let mem;
    try { mem = await _pedir(_url(slug)); }
    catch (e) {
      if (gen === _gen && slug === _slug) v.innerHTML = `<p class="sx-error mem-pad"><span class="dot dot--err"></span>${esc(_t('No se pudo leer la nota: {m}').replace('{m}', e.message))}</p>`;
      return;
    }
    if (gen !== _gen || slug !== _slug || _modo !== 'ver') return;
    _fuente = mem.contenido || '';
    const rel = M.relacionadas(slug, _edges, _memorias).map((s) =>
      `<button type="button" class="link mem-link" data-ir="${esc(s)}" data-i18n-skip>${esc(_mem(s).titulo)}</button>`);
    const cuando = M.fechaRelativa(mem.actualizado || mem.creado, null, _t);
    v.innerHTML = _barra(`<code class="mem-ruta" data-i18n-skip>.jarvis/memory/${esc(slug)}.md</code>
        <button type="button" class="btn btn--sm btn--ghost" data-mem="borrar">${esc(_t('Borrar'))}</button>
        <button type="button" class="btn btn--sm" data-mem="editar">${esc(_t('Editar'))}</button>`) + `
      <div class="mem-scroll"><article class="mem-doc">
        <h2 class="mem-doc-t" data-i18n-skip>${esc(mem.titulo)}</h2>
        <p class="mem-doc-meta" data-i18n-skip>${[M.nota(mem, _t), M.autor(mem, _t), cuando].filter(Boolean).map(esc).join(' · ')}</p>
        <div class="md mem-prosa" data-i18n-skip>${_md(_fuente) || `<p>${esc(_t('Está vacía.'))}</p>`}</div>
        ${rel.length ? `<p class="mem-rel"><span>${esc(_t('Relacionadas'))}</span> ${rel.join('<span aria-hidden="true"> · </span>')}</p>` : ''}
      </article></div>`;
    v.querySelector('.mem-scroll').scrollTop = 0;
  }

  async function _borrar() {
    const m = _mem(_slug);
    if (!m || !(await window.confirmar?.(_t('Los agentes dejan de tenerla en cuenta. El archivo se borra del proyecto.'),
      { titulo: _t('¿Borrar «{x}»?').replace('{x}', m.titulo), confirmText: _t('Borrar'), peligro: true }))) return;
    const xs = _visibles().map((x) => x.slug), i = xs.indexOf(m.slug);
    try { await _pedir(_url(m.slug), { method: 'DELETE' }); }
    catch (e) { window.toast?.(_t('No se pudo borrar: {m}').replace('{m}', e.message), 'error'); return; }
    _slug = xs[i + 1] || xs[i - 1] || null;
    _leyendo = false;
    if (await _cargar()) _pintar();
    window.toast?.(_t('Nota borrada'), 'success');
  }

  /* ── Editor: a title and a text, for an old note and for a new one ── */
  function _editar() { if (_modo === 'ver' && _mem(_slug) && _fuente != null) { _modo = 'editar'; _leyendo = true; _pintar(); } }
  function _crear() { if (_root && _projectId != null) { _modo = 'nueva'; _leyendo = true; _pintar(); } }
  async function _cancelar() { if (await _dejar()) { _borrador = null; _modo = 'ver'; _leyendo = _leyendo && !!_mem(_slug); _pintar(); } }

  function _pintarEditor(v) {
    if (_borrador?.fuente != null) _fuente = _borrador.fuente;
    const { titulo, cuerpo } = _borrador || _original();
    v.innerHTML = _barra(`<span class="mem-ruta"></span>
        <button class="btn btn--sm btn--ghost" data-mem="cancelar" type="button" data-tip="${esc(_t('Cancelar'))}" data-tip-kbd="Esc">${esc(_t('Cancelar'))}</button>
        <button class="btn btn--sm btn--primary" data-mem="guardar" id="mem-guardar" type="button" data-tip="${esc(_t('Guardar'))}" data-tip-kbd="Ctrl S">${esc(_t('Guardar'))}</button>`) + `
      <div class="mem-ed">
        <input type="text" class="mem-ed-t" id="mem-t" maxlength="120" autocomplete="off" value="${esc(titulo)}"
               placeholder="${esc(_t('Título: de qué trata'))}" aria-label="${esc(_t('Título'))}">
        <textarea class="mem-ed-c" id="mem-c" spellcheck="true" aria-label="${esc(_t('Texto de la nota'))}"
                  placeholder="${esc(_t('Qué tienen que saber tus agentes: una decisión, un comando, algo que ya salió mal…'))}"></textarea>
      </div>`;
    const t = v.querySelector('#mem-t'), c = v.querySelector('#mem-c'), b = v.querySelector('#mem-guardar');
    c.value = cuerpo;
    const listo = () => { b.disabled = !t.value.trim(); };
    listo();
    t.addEventListener('input', listo);
    t.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); c.focus(); } });
    v.querySelector('.mem-ed').addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 's' || e.key === 'Enter')) { e.preventDefault(); e.stopPropagation(); _guardar(); }
    });
    if (_modo === 'nueva') t.focus(); else { c.focus(); c.setSelectionRange(0, 0); c.scrollTop = 0; }
  }

  async function _guardar() {
    const titulo = $('#mem-t')?.value.trim(), cuerpo = $('#mem-c')?.value ?? '', b = $('#mem-guardar');
    if (!titulo) { $('#mem-t')?.focus(); return; }
    if (b?.getAttribute('aria-busy') === 'true') return;
    b?.setAttribute('aria-busy', 'true');
    const nueva = _modo === 'nueva';
    const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    let r;
    try {
      r = nueva ? await _pedir(_url(), json('POST', { titulo, contenido: cuerpo }))
        : await _pedir(_url(_slug), json('PUT', { contenido: M.armar(M.partir(_fuente).front, titulo, cuerpo) }));
    } catch (e) { b?.removeAttribute('aria-busy'); window.toast?.(_t('No se pudo guardar: {m}').replace('{m}', _t(e.message)), 'error'); return; }
    if (nueva) { _slug = r.slug; _query = ''; const q = $('#mem-q'); if (q) q.value = ''; }
    _modo = 'ver'; _borrador = null;
    if (await _cargar()) { _pintar(); $('.mem-row[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }
    const parecida = nueva && _mem((r.similares || [])[0]);
    window.toast?.(parecida ? _t('Guardada. Se parece a «{x}»: quizás convenga juntarlas.').replace('{x}', parecida.titulo) : _t('Nota guardada'), parecida ? 'info' : 'success');
  }

  /* ── Keys (Settings forwards every keydown) → true when consumed ── */
  function tecla(e) {
    if (!_root || !_root.isConnected || document.querySelector('.dialog-scrim, .menu')) return false;
    const usar = (fn) => { e.preventDefault(); e.stopPropagation(); fn(); return true; };
    const enCampo = /^(INPUT|TEXTAREA)$/.test(e.target?.tagName || '');
    if (e.key === 'Escape') {
      if (_modo !== 'ver') return usar(() => { _cancelar(); });
      if (e.target?.id === 'mem-q' && e.target.value) return usar(() => { e.target.value = _query = ''; _pintarLista(); });
      // narrow: the note covers the list → back to it first
      if (_leyendo && $('.mem-side') && getComputedStyle($('.mem-side')).display === 'none') return usar(() => { _leyendo = false; $('#mem').classList.remove('leyendo'); });
      return false;
    }
    if (enCampo || e.ctrlKey || e.metaKey || e.altKey || _modo !== 'ver') return false;
    if (e.target?.closest?.('.sx-nav')) return false;            // ↑ ↓ there move between sections
    if (e.key === '/') return usar(() => { $('#mem-q')?.focus(); $('#mem-q')?.select(); });
    if (e.key === 'ArrowDown') return usar(() => _mover(1));
    if (e.key === 'ArrowUp') return usar(() => _mover(-1));
    return false;
  }

  window.JarvisMemory = {
    init(projectId) { _projectId = projectId; },
    onProjectChanged(projectId) { if (String(projectId) !== String(_projectId)) { _projectId = projectId; _reset(); } },
    montar, desmontar, tecla,
  };
})();
