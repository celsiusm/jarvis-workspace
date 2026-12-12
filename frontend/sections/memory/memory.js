// JARVIS — Shared project memory (UI), slimmed down 2026-12.
//
// The human's window onto .jarvis/memory/: a searchable LIST grouped by
// category (with a state filter and the linter's HEALTH summary as filter
// toggles) and a READER that renders the note, its links and backlinks, with
// an in-place markdown EDITOR and a «new memory» composer. It renders inside
// Settings → Memoria (settings.js calls montar/desmontar and forwards keys to
// tecla()); the old full-screen overlay, the graph, the Live swarm map and
// the summary dashboard were removed (agents write memories as files; the
// sidebar and `jv estado` already show the live swarm).
//
// Exposes window.JarvisMemory = { init, onProjectChanged, abrir, montar,
// desmontar, tecla }. Pure logic: memory-meta.js (JarvisMemoryMeta).
(() => {
  let _projectId = null;
  let _root      = null;          // host element while mounted
  let _gen       = 0;             // mount generation (stale responses are dropped)
  let _memorias  = [];
  let _edges     = [];
  let _salud     = null;          // /memory/salud (linter)
  let _cargando  = false;
  let _error     = '';

  let _slug      = null;          // open memory
  let _modo      = 'ver';         // reader: 'ver' | 'editar' | 'nueva'
  let _leyendo   = false;         // narrow: the reader covers the list
  let _query     = '';
  let _estado    = 'todas';
  let _saludK    = null;          // active health filter (problem kind)
  let _visibles  = [];            // visible order (arrow navigation)

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const _t = (s) => (window.JarvisI18n && window.JarvisI18n.t) ? window.JarvisI18n.t(s) : s;
  const M = () => window.JarvisMemoryMeta;
  const ic = (n, s = 16) => (typeof window.icon === 'function' ? window.icon(n, s) : '');
  const $ = (sel) => _root?.querySelector(sel) || null;
  const CHEV = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

  // Health problem kinds → the label of the filter toggle (plural) and of
  // the mark on one memory (singular).
  const SALUD = {
    rotos:      ['links rotos', 'link roto'],
    citas:      ['citas muertas', 'cita muerta'],
    huerfanas:  ['huérfanas', 'huérfana'],
    contrato:   ['no cumplen el contrato', 'contrato incompleto'],
    choques:    ['choques', 'choque'],
    cuarentena: ['en cuarentena', 'en cuarentena'],
    duplicados: ['duplicadas', 'duplicada'],
  };
  const ESTADOS = [['todas', 'Todas'], ['vigente', 'Vigentes'], ['leccion', 'Lecciones'],
    ['lapida', 'Lápidas'], ['obsoleta', 'Obsoletas'], ['archivo', 'Archivo']];

  /* ══ Data ════════════════════════════════════════════════════════ */
  async function _cargar() {
    const pid = _projectId, gen = _gen;
    _cargando = true; _error = '';
    const pMem = fetch(`/api/projects/${pid}/memory`).catch(() => null);
    const pSalud = fetch(`/api/projects/${pid}/memory/salud`).catch(() => null);
    try {
      const r = await pMem;
      if (!r) throw new Error(_t('sin respuesta del servidor'));
      if (!r.ok) {
        let det = '';
        try { det = (await r.json()).detail || ''; } catch { /* not JSON */ }
        throw new Error(`HTTP ${r.status}${det ? ' · ' + det : ''}`);
      }
      const data = await r.json();
      if (gen !== _gen) return false;
      _memorias = data.memorias || [];
      _edges = data.edges || [];
      M().fijarCategorias?.(data.categorias);   // the PROJECT's categories (fallback: the built-in list)
    } catch (e) { if (gen === _gen) _error = String((e && e.message) || e); }
    try {
      const rs = await pSalud;
      if (gen === _gen) _salud = rs && rs.ok ? await rs.json() : null;
    } catch { _salud = null; }
    _cargando = false;
    return gen === _gen;
  }

  const _mem = (slug) => _memorias.find(m => m.slug === slug);
  const _filtradas = () => M().filtrar(_memorias, {
    q: _query, estado: _estado, slugs: _saludK ? M().slugsDe(_salud, _saludK) : null,
  });
  // Category order (canonical), freshest first inside each one.
  function _orden(mems) {
    const orden = M().contarCategorias(_memorias).map(c => c.id);
    const fecha = (m) => m.actualizado || m.creado || '';
    return [...mems].sort((a, b) =>
      orden.indexOf(a.categoria || 'sin-clasificar') - orden.indexOf(b.categoria || 'sin-clasificar')
      || fecha(b).localeCompare(fecha(a)) || a.titulo.localeCompare(b.titulo));
  }
  const _md = (src) => M().markdown(src, { wikiIcon: '' });
  const _estadoLabel = (m) => {
    const e = M().estadoDe(m);
    return e === 'lapida' ? _t('lápida') : e === 'obsoleta' ? _t('obsoleta') : e === 'archivo' ? _t('archivo') : '';
  };

  /* ══ Mount ═══════════════════════════════════════════════════════ */
  async function montar(el, opts = {}) {
    desmontar();
    _root = el;
    if (opts.projectId != null && String(opts.projectId) !== String(_projectId)) {
      _projectId = opts.projectId; _reset();
    }
    _modo = 'ver'; _leyendo = false;
    const gen = ++_gen;
    if (_projectId == null) {
      el.innerHTML = `<div class="empty-state sx-empty">${ic('folder', 20)}
        <p class="empty-state__title">${esc(_t('Sin proyecto abierto'))}</p>
        <p class="empty-state__desc">${esc(_t('La memoria es de cada proyecto: abrí uno para verla.'))}</p></div>`;
      return;
    }
    el.innerHTML = `
      <div class="mem-cq"><div class="mem" id="mem">
        <aside class="mem-side" aria-label="${esc(_t('Memorias'))}">
          <div class="mem-tools">
            <span class="input-wrap mem-find">
              ${ic('search', 14)}
              <input type="text" class="input input--sm" id="mem-q" placeholder="${esc(_t('Buscar en la memoria'))}"
                     value="${esc(_query)}" autocomplete="off" spellcheck="false" aria-label="${esc(_t('Buscar en la memoria'))}">
              <span class="kbd">/</span>
            </span>
            <button class="btn-icon" id="mem-nueva" type="button" data-tip="${esc(_t('Nueva memoria'))}" data-tip-kbd="N"
                    aria-label="${esc(_t('Nueva memoria'))}">${ic('plus', 16)}</button>
          </div>
          <div class="mem-filtros" id="mem-filtros"></div>
          <div class="mem-list" id="mem-list" role="listbox" aria-label="${esc(_t('Memorias'))}">
            <p class="sx-loading"><span class="spinner"></span>${esc(_t('Cargando…'))}</p>
          </div>
        </aside>
        <section class="mem-reader" id="mem-reader" aria-live="polite"></section>
      </div></div>`;
    $('#mem-q').addEventListener('input', (e) => { _query = e.target.value; _pintarLista(); });
    $('#mem-q').addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); e.target.blur(); _mover(_slug ? 0 : 1); }
      else if (e.key === 'Enter' && _visibles[0]) { e.preventDefault(); _abrir(_visibles[0]); }
    });
    $('#mem-nueva').addEventListener('click', _crear);
    $('#mem-list').addEventListener('click', (e) => {
      const r = e.target.closest('[data-slug]');
      if (r) _abrir(r.dataset.slug);
    });
    $('#mem-filtros').addEventListener('click', _onFiltro);
    if (!(await _cargar()) || gen !== _gen || !_root) return;
    if (!_slug || !_mem(_slug)) _slug = _orden(_filtradas())[0]?.slug || null;
    _pintarTodo();
  }

  function desmontar() {
    _gen++;
    _root = null;
  }

  function _reset() {
    _memorias = []; _edges = []; _salud = null; _error = '';
    _slug = null; _modo = 'ver'; _leyendo = false;
    _query = ''; _estado = 'todas'; _saludK = null;
  }

  function _pintarTodo() {
    if (!_root) return;
    _pintarFiltros();
    _pintarLista();
    _pintarLector();
  }

  /* ── Filters: state (menu) + health summary (toggles) ── */
  function _pintarFiltros() {
    const f = $('#mem-filtros');
    if (!f) return;
    if (!_memorias.length) { f.innerHTML = ''; return; }
    const cuenta = M().contarEstados(_memorias);
    const est = ESTADOS.find(([k]) => k === _estado) || ESTADOS[0];
    const punt = _salud ? M().puntajeSalud(_salud, _memorias.length) : null;
    const probs = M().problemasSalud(_salud);
    f.innerHTML = `
      <div class="mem-filtros-l">
        <button class="btn btn--ghost btn--sm mem-estado" id="mem-estado" type="button" aria-haspopup="menu"
                data-tip="${esc(_t('Filtrar por estado'))}">${esc(_t(est[1]))}<span class="mem-n">${cuenta[est[0]] ?? 0}</span>${CHEV}</button>
        ${punt ? `<span class="mem-salud" data-tip="${esc(_t('Lo que revisa el linter de .jarvis/memory/: links rotos, citas a archivos borrados, huérfanas, contrato, choques lápida-vigente, cuarentena y duplicadas'))}">
          <span class="dot ${punt.conProblemas ? 'dot--work' : 'dot--run'}"></span>${esc(_t('{s} de {n} sin problemas').replace('{s}', punt.sanas).replace('{n}', _memorias.length))}</span>` : ''}
      </div>
      ${probs.length ? `<div class="mem-probs" role="group" aria-label="${esc(_t('Salud de la memoria'))}">
        ${probs.map(p => `<button type="button" class="mem-prob${M().esProblema(p.k) ? '' : ' mem-prob--info'}" data-k="${p.k}" aria-pressed="${_saludK === p.k}">
          <b>${p.n}</b>${esc(_t(SALUD[p.k] ? SALUD[p.k][p.n === 1 ? 1 : 0] : p.k))}</button>`).join('')}
      </div>` : ''}`;
  }

  function _onFiltro(e) {
    const p = e.target.closest('.mem-prob');
    if (p) {
      _saludK = _saludK === p.dataset.k ? null : p.dataset.k;
      _pintarFiltros(); _pintarLista();
      return;
    }
    const b = e.target.closest('#mem-estado');
    if (!b || !window.ui?.menu) return;
    const cuenta = M().contarEstados(_memorias);
    window.ui.menu(b, ESTADOS.filter(([k]) => k === 'todas' || cuenta[k]).map(([k, l]) => ({
      label: _t(l), hint: String(cuenta[k] ?? 0), checked: _estado === k,
      onSelect: () => { _estado = k; _pintarFiltros(); _pintarLista(); },
    })), { lado: 'bottom', alinear: 'start', teclado: e.detail === 0 });
  }

  /* ── List ── */
  function _pintarLista() {
    const cont = $('#mem-list');
    if (!cont) return;
    if (_error && !_memorias.length) {
      cont.innerHTML = `<p class="sx-error"><span class="dot dot--err"></span>${esc(_t('No pude leer la memoria del proyecto.'))}</p>
        <p class="mem-err-det" data-i18n-skip>${esc(_error)}</p>
        <button type="button" class="btn btn--sm" id="mem-reintentar">${ic('refresh', 14)}${esc(_t('Reintentar'))}</button>`;
      cont.querySelector('#mem-reintentar').addEventListener('click', async () => {
        cont.innerHTML = `<p class="sx-loading"><span class="spinner"></span>${esc(_t('Cargando…'))}</p>`;
        if (await _cargar()) _pintarTodo();
      });
      return;
    }
    if (!_memorias.length) {
      _visibles = [];
      cont.innerHTML = `<p class="mem-vacio">${esc(_t('Todavía no hay memorias.'))}</p>`;
      return;
    }
    const lista = _orden(_filtradas());
    _visibles = lista.map(m => m.slug);
    if (!lista.length) {
      cont.innerHTML = `<p class="mem-vacio">${esc(_t('Sin coincidencias.'))}</p>
        <button type="button" class="btn btn--ghost btn--sm" id="mem-limpiar">${esc(_t('Limpiar filtros'))}</button>`;
      cont.querySelector('#mem-limpiar').addEventListener('click', () => {
        _query = ''; _estado = 'todas'; _saludK = null;
        const q = $('#mem-q'); if (q) q.value = '';
        _pintarFiltros(); _pintarLista();
      });
      return;
    }
    const marcas = M().marcasSalud(_salud);
    const porCat = {};
    for (const m of lista) { const c = m.categoria || 'sin-clasificar'; porCat[c] = (porCat[c] || 0) + 1; }
    let html = '', cat = null;
    for (const m of lista) {
      const c = m.categoria || 'sin-clasificar';
      if (c !== cat) {
        html += `<h4 class="mem-cat">${esc(_t(M().categoria(c).nombre))}<span>${porCat[c]}</span></h4>`;
        cat = c;
      }
      const est = _estadoLabel(m);
      const leccion = M().esLeccion(m);
      const mk = (marcas[m.slug] || []).filter(M().esProblema);   // orphan = info, no dot
      const meta = [M().fechaRelativa(m.actualizado || m.creado), est, leccion ? _t('lección') : ''].filter(Boolean).join(' · ');
      html += `
        <button type="button" class="row row--2l mem-row${est ? ' apagada' : ''}" role="option" data-slug="${esc(m.slug)}"
                aria-selected="${m.slug === _slug}">
          <span class="row__text">
            <span class="row__title" data-i18n-skip>${esc(m.titulo)}</span>
            <span class="row__meta">${esc(meta)}</span>
          </span>
          ${mk.length ? `<span class="dot dot--work" data-tip="${esc(mk.map(k => _t(SALUD[k] ? SALUD[k][1] : k)).join(' · '))}"></span>` : ''}
        </button>`;
    }
    cont.innerHTML = html;
  }

  function _marcarSeleccion(scroll) {
    _root?.querySelectorAll('.mem-row').forEach(r => {
      const on = r.dataset.slug === _slug;
      r.setAttribute('aria-selected', String(on));
      if (on && scroll) r.scrollIntoView({ block: 'nearest' });
    });
  }

  function _abrir(slug, opts) {
    if (!slug) return;
    _slug = slug; _modo = 'ver'; _leyendo = true;
    _marcarSeleccion(opts && opts.scroll);
    _pintarLector();
  }

  function _mover(d) {
    if (!_visibles.length) return;
    const i = _visibles.indexOf(_slug);
    const j = i < 0 ? 0 : Math.max(0, Math.min(_visibles.length - 1, i + d));
    _abrir(_visibles[j], { scroll: true });
  }

  /* ── Reader ── */
  async function _pintarLector() {
    const v = $('#mem-reader');
    if (!v) return;
    $('#mem')?.classList.toggle('leyendo', _leyendo);
    if (_modo === 'nueva') { _pintarNueva(v); return; }
    if (!_slug || !_mem(_slug)) { _pintarBienvenida(v); return; }
    const slug = _slug, pid = _projectId, modo = _modo, gen = _gen;
    if (v.dataset.slug !== slug) v.innerHTML = `<p class="sx-loading mem-pad"><span class="spinner"></span>${esc(_t('Cargando…'))}</p>`;
    let mem;
    try {
      const r = await fetch(`/api/projects/${pid}/memory/${encodeURIComponent(slug)}`);
      if (gen !== _gen || slug !== _slug || modo !== _modo) return;
      if (!r.ok) {
        v.innerHTML = `<p class="sx-error mem-pad"><span class="dot dot--err"></span>${esc(_t('No se pudo cargar.'))}</p>`;
        return;
      }
      mem = await r.json();
    } catch { return; }
    if (gen !== _gen || slug !== _slug || modo !== _modo) return;
    v.dataset.slug = slug;
    if (_modo === 'editar') _pintarEditor(v, mem, slug, pid);
    else _pintarDoc(v, mem, slug, pid);
  }

  function _pintarBienvenida(v) {
    v.dataset.slug = '';
    const vacio = !_memorias.length;
    v.innerHTML = `
      <div class="empty-state">
        ${ic('brain', 20)}
        <p class="empty-state__title">${esc(_t(vacio ? 'Todavía no hay memorias' : 'Elegí una memoria'))}</p>
        <p class="empty-state__desc">${esc(_t(vacio
          ? 'Las memorias son hechos del proyecto que los agentes leen antes de trabajar. Las escriben ellos al descubrir algo; también podés crear una vos.'
          : 'Con ↑ ↓ te movés por la lista, con / buscás y con E editás.'))}</p>
        ${vacio ? `<div class="empty-state__actions"><button type="button" class="btn btn--primary" id="mem-primera">${ic('plus', 16)}${esc(_t('Crear la primera'))}</button></div>` : ''}
      </div>`;
    v.querySelector('#mem-primera')?.addEventListener('click', _crear);
  }

  function _barra(slug, extra) {
    return `
      <div class="mem-bar">
        <button type="button" class="btn-icon btn-icon--sm mem-volver" id="mem-volver" data-tip="${esc(_t('Volver a la lista'))}"
                aria-label="${esc(_t('Volver a la lista'))}">${ic('undo', 14)}</button>
        <code class="mem-ruta" data-i18n-skip>${slug ? `.jarvis/memory/${esc(slug)}.md` : '.jarvis/memory/'}</code>
        <span class="mem-bar-acc">${extra}</span>
      </div>`;
  }

  function _pintarDoc(v, mem, slug, pid) {
    const Mt = M();
    const cat = Mt.categoria(mem.categoria);
    const marcas = Mt.marcasSalud(_salud)[slug] || [];
    const vec = Mt.conexiones(slug, _edges, _memorias);
    const est = _estadoLabel(mem);
    const meta = [_t(cat.nombre), mem.autor,
      mem.creado ? _t('creada {f}').replace('{f}', mem.creado) : '',
      mem.actualizado ? _t('actualizada {f}').replace('{f}', Mt.fechaRelativa(mem.actualizado)) : '']
      .filter(Boolean);
    const vecino = (s) => {
      const m = _mem(s);
      return m ? `<button type="button" class="row mem-vec" data-ir="${esc(s)}">${ic('file', 16)}
        <span class="row__title" data-i18n-skip>${esc(m.titulo)}</span><span class="row__meta">${esc(_t(Mt.categoria(m.categoria).nombre))}</span></button>` : '';
    };
    const salientes = vec.salientes.map(vecino).join('') + vec.rotos.map(s => `
      <div class="row mem-vec roto">${ic('alert', 16)}<span class="row__title" data-i18n-skip>${esc(s)}</span><span class="row__meta">${esc(_t('no existe'))}</span></div>`).join('');
    const entrantes = vec.entrantes.map(vecino).join('');
    v.innerHTML = _barra(slug, `
        <button type="button" class="btn-icon btn-icon--sm" id="mem-copiar" data-tip="${esc(_t('Copiar el enlace'))} [[${esc(slug)}]]"
                aria-label="${esc(_t('Copiar el enlace'))}">${ic('copy', 14)}</button>
        <button type="button" class="btn-icon btn-icon--sm" id="mem-borrar" data-tip="${esc(_t('Borrar'))}"
                aria-label="${esc(_t('Borrar'))}">${ic('trash', 14)}</button>
        <button type="button" class="btn btn--sm" id="mem-editar" data-tip="${esc(_t('Editar'))}" data-tip-kbd="E">${ic('edit', 14)}${esc(_t('Editar'))}</button>`) + `
      <div class="mem-scroll">
        <article class="mem-doc">
          <h2 class="mem-doc-t" data-i18n-skip>${esc(mem.titulo)}</h2>
          <p class="mem-doc-meta" data-i18n-skip>${meta.map(esc).join(' · ')}</p>
          ${(est || Mt.esLeccion(mem) || marcas.length || (mem.tags || []).length) ? `<div class="mem-doc-tags">
            ${est ? `<span class="tag">${esc(est)}</span>` : ''}
            ${Mt.esLeccion(mem) ? `<span class="tag">${esc(_t('lección'))}</span>` : ''}
            ${marcas.map(k => `<span class="mem-mark">${Mt.esProblema(k) ? '<span class="dot dot--work"></span>' : ''}${esc(_t(SALUD[k] ? SALUD[k][1] : k))}</span>`).join('')}
            ${(mem.tags || []).filter(t => String(t).toLowerCase() !== 'leccion').map(t => `<span class="tag" data-i18n-skip>#${esc(t)}</span>`).join('')}
          </div>` : ''}
          <div class="mem-prosa" data-i18n-skip>${_md(mem.contenido) || '<p class="mem-vacio">—</p>'}</div>
          ${(salientes || entrantes) ? `
          <footer class="mem-vecinos">
            <section><h3 class="group-title">${esc(_t('Enlaza a'))}</h3>${salientes || `<p class="mem-vacio">${esc(_t('No enlaza a otras memorias.'))}</p>`}</section>
            <section><h3 class="group-title">${esc(_t('Citada por'))}</h3>${entrantes || `<p class="mem-vacio">${esc(_t('Ninguna memoria la cita todavía.'))}</p>`}</section>
          </footer>` : ''}
        </article>
      </div>`;

    v.querySelector('#mem-volver').addEventListener('click', () => { _leyendo = false; $('#mem')?.classList.remove('leyendo'); });
    v.querySelectorAll('.mem-wikilink').forEach(b => b.addEventListener('click', () => {
      const t = b.dataset.link;
      const destino = _mem(Mt.slugDeLink(t)) || _memorias.find(m => m.titulo === t);
      if (destino) _abrir(destino.slug, { scroll: true });
      else window.toast?.(_t('No existe (todavía) la memoria "{s}"').replace('{s}', t), 'info');
    }));
    v.querySelectorAll('[data-ir]').forEach(b => b.addEventListener('click', () => _abrir(b.dataset.ir, { scroll: true })));
    v.querySelector('#mem-copiar').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(`[[${slug}]]`); window.toast?.(_t('Copiado: [[{s}]]').replace('{s}', slug), 'success'); }
      catch { window.toast?.(_t('No pude copiar al portapapeles'), 'error'); }
    });
    v.querySelector('#mem-borrar').addEventListener('click', async () => {
      if (!(await window.confirmar?.(_t('¿Borrar la memoria "{t}"?').replace('{t}', mem.titulo),
        { peligro: true, confirmText: _t('Borrar'), titulo: _t('Borrar memoria') }))) return;
      const r = await fetch(`/api/projects/${pid}/memory/${encodeURIComponent(slug)}`, { method: 'DELETE' }).catch(() => null);
      if (!r || !r.ok) { window.toast?.(_t('No se pudo borrar.'), 'error'); return; }
      const i = _visibles.indexOf(slug);
      _slug = _visibles[i + 1] || _visibles[i - 1] || null;
      if (_slug === slug) _slug = null;
      _leyendo = false;
      if (await _cargar()) _pintarTodo();
      window.toast?.(_t('Memoria borrada.'), 'success');
    });
    v.querySelector('#mem-editar').addEventListener('click', _editar);
  }

  function _editar() {
    if (!_slug || _modo !== 'ver') return;
    _modo = 'editar'; _leyendo = true;
    _pintarLector();
  }

  // Editor: markdown source (with frontmatter) + live preview.
  function _pintarEditor(v, mem, slug, pid) {
    v.innerHTML = _barra(slug, `
        <span class="mem-hint"><span class="kbd">Ctrl S</span>${esc(_t('guardar'))}<span class="kbd">Esc</span>${esc(_t('cancelar'))}</span>
        <button class="btn btn--sm btn--ghost" id="mem-cancelar" type="button">${esc(_t('Cancelar'))}</button>
        <button class="btn btn--sm btn--primary" id="mem-guardar" type="button">${esc(_t('Guardar'))}</button>`) + `
      <div class="mem-ed">
        <textarea class="textarea mem-src" id="mem-src" spellcheck="false" aria-label="${esc(_t('Contenido de la memoria'))}" data-i18n-skip></textarea>
        <div class="mem-prev mem-prosa" id="mem-prev" data-i18n-skip></div>
      </div>`;
    const ta = v.querySelector('#mem-src');
    const prev = v.querySelector('#mem-prev');
    ta.value = mem.contenido || '';
    let tPrev = null;
    const refrescar = () => { prev.innerHTML = _md(ta.value) || '<p class="mem-vacio">—</p>'; };
    refrescar();
    ta.addEventListener('input', () => { clearTimeout(tPrev); tPrev = setTimeout(refrescar, 120); });
    ta.focus();
    ta.setSelectionRange(0, 0);
    const guardar = async () => {
      const btn = v.querySelector('#mem-guardar');
      btn.setAttribute('aria-busy', 'true');
      const r = await fetch(`/api/projects/${pid}/memory/${encodeURIComponent(slug)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contenido: ta.value }),
      }).catch(() => null);
      btn.removeAttribute('aria-busy');
      if (!r || !r.ok) { window.toast?.(_t('No se pudo guardar.'), 'error'); return; }
      _modo = 'ver';
      if (await _cargar()) _pintarTodo();
      window.toast?.(_t('Memoria guardada.'), 'success');
    };
    ta.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); guardar(); }
    });
    v.querySelector('#mem-volver').addEventListener('click', _cancelar);
    v.querySelector('#mem-cancelar').addEventListener('click', _cancelar);
    v.querySelector('#mem-guardar').addEventListener('click', guardar);
  }

  function _cancelar() {
    _modo = 'ver';
    _leyendo = !!_slug && _leyendo;
    _pintarLector();
  }

  // New memory: title + tags + content (+ preview). Category is inferred from
  // the tags by the backend; author = user; state = vigente.
  function _crear() {
    if (!_root || _projectId == null) return;
    _modo = 'nueva'; _leyendo = true;
    _pintarLector();
  }

  function _pintarNueva(v) {
    v.dataset.slug = '';
    v.innerHTML = _barra('', `
        <span class="mem-hint"><span class="kbd">Ctrl ↵</span>${esc(_t('crear'))}<span class="kbd">Esc</span>${esc(_t('cancelar'))}</span>
        <button class="btn btn--sm btn--ghost" id="mem-cancelar" type="button">${esc(_t('Cancelar'))}</button>
        <button class="btn btn--sm btn--primary" id="mem-crear" type="button" disabled>${esc(_t('Crear'))}</button>`) + `
      <div class="mem-ed mem-compo">
        <div class="mem-form">
          <label class="field"><span class="field__label">${esc(_t('Título'))}</span>
            <input type="text" class="input" id="mem-n-titulo" maxlength="120" autocomplete="off"
                   placeholder="${esc(_t('Corto y específico'))}"></label>
          <label class="field"><span class="field__label">${esc(_t('Tags'))}</span>
            <input type="text" class="input" id="mem-n-tags" autocomplete="off"
                   placeholder="${esc(_t('separados por coma — ej. xterm, foco'))}"></label>
          <div class="field"><span class="field__label" id="mem-n-cat-l">${esc(_t('Categoría'))}</span>
            <button type="button" class="btn btn--sm mem-n-cat" id="mem-n-cat" aria-haspopup="menu"
                    aria-labelledby="mem-n-cat-l mem-n-cat"><span>${esc(_t('Automática (por los tags)'))}</span>${CHEV}</button></div>
          <label class="field mem-form-cont"><span class="field__label">${esc(_t('Contenido'))}</span>
            <textarea class="textarea mem-src" id="mem-n-cont" spellcheck="false"
                      placeholder="${esc(_t('Qué hay que saber (markdown; enlazá otras memorias con [[slug]])'))}"></textarea></label>
          <p class="field__hint">${esc(_t('autor: usuario · estado: vigente'))}</p>
        </div>
        <div class="mem-prev mem-prosa" id="mem-prev" data-i18n-skip></div>
      </div>`;
    const tit = v.querySelector('#mem-n-titulo');
    const tags = v.querySelector('#mem-n-tags');
    const cont = v.querySelector('#mem-n-cont');
    const prev = v.querySelector('#mem-prev');
    const btn = v.querySelector('#mem-crear');
    const listaTags = () => tags.value.split(/[,\n]/).map(s => s.trim().replace(/^#/, '')).filter(Boolean);
    // Category: inferred from the tags by default; a note that matches none
    // was born «contrato incompleto», so the person can pick it here.
    let categoria = '';
    const btnCat = v.querySelector('#mem-n-cat');
    btnCat.addEventListener('click', (e) => {
      if (!window.ui?.menu) return;
      window.ui.menu(btnCat, [
        { label: _t('Automática (por los tags)'), checked: !categoria, onSelect: () => elegirCat('') },
        '-',
        ...(M().categorias?.() || M().CATEGORIAS).map(c => ({ label: _t(c.nombre), checked: categoria === c.id, onSelect: () => elegirCat(c.id) })),
      ], { lado: 'bottom', alinear: 'start', teclado: e.detail === 0 });
    });
    const elegirCat = (id) => {
      categoria = id;
      btnCat.querySelector('span').textContent = id ? _t(M().categoria(id).nombre) : _t('Automática (por los tags)');
      btnCat.focus();
    };
    const refrescar = () => {
      btn.disabled = !tit.value.trim();
      prev.innerHTML = `<h2 class="mem-doc-t">${esc(tit.value.trim()) || `<span class="mem-fantasma">${esc(_t('Sin título'))}</span>`}</h2>
        ${listaTags().length ? `<div class="mem-doc-tags">${listaTags().map(t => `<span class="tag">#${esc(t)}</span>`).join('')}</div>` : ''}
        ${_md(cont.value)}`;
    };
    refrescar();
    let tPrev = null;
    [tit, tags, cont].forEach(el => el.addEventListener('input', () => { clearTimeout(tPrev); tPrev = setTimeout(refrescar, 90); }));
    tit.addEventListener('input', () => { btn.disabled = !tit.value.trim(); });
    tit.focus();
    const crear = async () => {
      const titulo = tit.value.trim();
      if (!titulo) { tit.focus(); return; }
      btn.setAttribute('aria-busy', 'true');
      const r = await fetch(`/api/projects/${_projectId}/memory`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ titulo, contenido: cont.value || '', tags: listaTags(), categoria }),
      }).catch(() => null);
      btn.removeAttribute('aria-busy');
      if (!r || !r.ok) {
        const e = r ? await r.json().catch(() => ({})) : {};
        window.toast?.(e.detail || _t('No se pudo crear.'), 'error');
        return;
      }
      const { slug, similares } = await r.json();
      _modo = 'ver';
      if (await _cargar()) { _slug = slug; _pintarTodo(); _marcarSeleccion(true); }
      window.toast?.(_t('Memoria creada.'), 'success');
      if ((similares || []).length) {
        window.toast?.(_t('Ojo: se parece a {s} — ¿no convenía actualizar esa?').replace('{s}', similares.slice(0, 3).join(', ')), 'warning', 7000);
      }
    };
    [tit, tags, cont].forEach(el => el.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); crear(); }
      else if (e.key === 'Enter' && el === tit) { e.preventDefault(); tags.focus(); }
      else if (e.key === 'Enter' && el === tags) { e.preventDefault(); cont.focus(); }
    }));
    btn.addEventListener('click', crear);
    v.querySelector('#mem-volver').addEventListener('click', _cancelar);
    v.querySelector('#mem-cancelar').addEventListener('click', _cancelar);
  }

  /* ══ Keys (Settings forwards every keydown while Memoria is open) ══
     → true when Memoria consumed the key (Settings then does nothing). */
  function tecla(e) {
    if (!_root || !_root.isConnected) return false;
    if (document.querySelector('.ob-confirm-overlay, .menu')) return false;   // a dialog/menu owns the keys
    const t = e.target;
    const enCampo = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName || '') || t?.isContentEditable;
    if (e.key === 'Escape') {
      if (_modo === 'editar' || _modo === 'nueva') { e.preventDefault(); e.stopPropagation(); _cancelar(); return true; }
      if (enCampo && t.id === 'mem-q' && t.value) {
        e.preventDefault(); e.stopPropagation();
        t.value = ''; _query = ''; _pintarLista(); return true;
      }
      // Narrow: the reader covers the list → Esc goes back to the list first.
      const side = $('.mem-side');
      if (_leyendo && side && getComputedStyle(side).display === 'none') {
        e.preventDefault(); e.stopPropagation();
        _leyendo = false; $('#mem')?.classList.remove('leyendo'); return true;
      }
      return false;
    }
    if (enCampo || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === '/') { e.preventDefault(); const s = $('#mem-q'); s?.focus(); s?.select(); return true; }
    if (_modo !== 'ver') return false;
    if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); _mover(1); return true; }
    if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); _mover(-1); return true; }
    if (e.key === 'e' && _slug) { e.preventDefault(); _editar(); return true; }
    if (e.key === 'n') { e.preventDefault(); _crear(); return true; }
    return false;
  }

  /* ══ Public API ═════════════════════════════════════════════════ */
  window.JarvisMemory = {
    init(projectId) { _projectId = projectId; },
    onProjectChanged(projectId) {
      if (String(projectId) !== String(_projectId)) { _projectId = projectId; _reset(); }
    },
    // Old entry point: Memoria now lives in Settings.
    abrir() { window.JarvisSettings?.open?.('memoria'); },
    montar, desmontar, tecla,
  };
})();
