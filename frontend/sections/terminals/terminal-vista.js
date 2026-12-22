'use strict';
// JARVIS — window.JarvisVista: «Todas | Una» (#jw-vista). Todas = every terminal side by side;
// Una = one at full size and the rest as tabs over it, with their name and state. Remembered
// per project (localStorage `jarvis.terminales.vista.<pid>`). TerminalLayout does the work: a
// hidden terminal is display:none, keeps its size, and refits when it is shown.
(function (root) {
  /** What is really on screen: «Una» needs at least two terminals. `ids` in reading order; a
   *  remembered terminal that is gone falls back to the first. PURE. */
  function resolver(modo, foco, ids) {
    const lista = (ids || []).map(String);
    if (modo !== 'una' || lista.length < 2) return { modo: 'todas', foco: null };
    return { modo: 'una', foco: lista.includes(String(foco)) ? String(foco) : lista[0] };
  }
  /** Saved value → {modo, foco} (untrusted input). PURE. */
  function leer(crudo) {
    try {
      const o = JSON.parse(crudo || 'null');
      if (o && o.m === 'foco') return { modo: 'una', foco: /^\d+$/.test(String(o.id)) ? String(o.id) : null };
    } catch (_) { /* broken: the default */ }
    return { modo: 'todas', foco: null };
  }
  /** Where a dragged tab lands: `centros` = the middle of each of the others, in order. PURE. */
  const lugar = (centros, x) => centros.filter((c) => c < x).length;
  const _pure = { resolver, leer, lugar };
  root.JarvisVista = { _pure };
  if (typeof module !== 'undefined' && module.exports) module.exports = _pure;
  if (typeof document === 'undefined') return;

  const t = (s) => (root.JarvisI18n?.t ? root.JarvisI18n.t(s) : s);
  const esc = (s) => root.ui.esc(s);
  const TL = () => root.TerminalLayout, JT = () => root.JarvisTarjetas;
  let _pid = null, _modo = 'todas', _foco = null, _tabs = null, _firma = '';

  const _clave = () => `jarvis.terminales.vista.${_pid}`;
  function _guardar() {
    try {
      if (_modo === 'una') localStorage.setItem(_clave(), JSON.stringify({ m: 'foco', id: _foco }));
      else localStorage.removeItem(_clave());
    } catch (_) { /* no storage */ }
  }
  const _ids = () => TL()?.orden?.() || [];
  const _real = () => resolver(_modo, _foco, _ids());

  function onProjectChanged(pid) {
    _pid = pid;
    let crudo = null;
    try { crudo = localStorage.getItem(_clave()); } catch (_) { /* no storage */ }
    ({ modo: _modo, foco: _foco } = leer(crudo));
    JT()?.onProjectChanged?.(pid);
    aplicar();
  }

  /** Puts the region the way the choice says. Safe any time something changed (a terminal came
   *  or went, a project loaded). */
  function aplicar() {
    const r = _real();
    if (r.modo === 'una') TL().maximize(r.foco); else TL()?.restore?.();
    const seg = document.getElementById('jw-vista');
    if (seg) {
      seg.hidden = _ids().length < 2;
      seg.querySelectorAll('[data-vista]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.vista === r.modo)));
    }
    pintar();
  }

  /** Only this terminal (or, already in «Una», switch to it), with the keyboard in it. */
  function ver(id) {
    if (id == null) return;
    root.JarvisDock?.dejarVer?.();
    if (_ids().length > 1) {
      _modo = 'una'; _foco = String(id);
      _guardar();
      aplicar();
    }
    JT()?.activar?.(id);
  }
  function todas() {
    if (_modo === 'todas') return;
    const id = _real().foco;
    _modo = 'todas';
    _guardar();
    aplicar();
    if (id) JT()?.activar?.(id);
  }
  function _actual() {
    const ids = _ids(), a = JT()?.activa?.();
    return _real().foco || (ids.includes(a) ? a : ids[0]);
  }
  function alternar() { if (_real().modo === 'una') todas(); else ver(_actual()); }
  /** Next / previous terminal, in both views. */
  function mover(delta) {
    const ids = _ids();
    if (ids.length < 2) return;
    const id = TL()._pure.vecina(ids, _actual(), delta);
    if (_real().modo === 'una') ver(id); else JT()?.activar?.(id);
  }

  // ── The tabs of «Una» ────────────────────────────────────────────
  function _montar() {
    if (_tabs) return _tabs;
    const panel = document.querySelector('.panel-terminales');
    if (!panel) return null;
    _tabs = document.createElement('div');
    _tabs.className = 't-tabs';
    _tabs.hidden = true;
    _tabs.innerHTML = '<div class="t-tabs__l" role="tablist" data-i18n-skip></div><div class="t-tabs__f"></div>';
    panel.insertBefore(_tabs, panel.firstChild);
    const lista = _tabs.firstChild;
    _tabs.addEventListener('mousedown', (e) => e.preventDefault());      // the keyboard stays in the terminal
    _tabs.addEventListener('click', (e) => {
      if (JT()?.alternarVista?.(e)) return;
      const act = e.target.closest('[data-act]')?.dataset.act, id = _real().foco;
      if (act === 'nueva') root.JarvisNuevoAgente?.();
      else if (act === 'menu') JT()?.menu?.(e.target.closest('[data-act]'), id, e.detail === 0);
      else if (act === 'reabrir') JT()?.reabrir?.(id);
      else if (act === 'cerrar') JT()?.cerrar?.(e.target.closest('.t-tab').dataset.id);
      else if (e.detail === 0) { const tab = e.target.closest('.t-tab'); if (tab) ver(tab.dataset.id); }
    });
    lista.addEventListener('pointerdown', _alApretar);
    lista.addEventListener('auxclick', (e) => { const tab = e.button === 1 && e.target.closest('.t-tab'); if (tab) { e.preventDefault(); JT()?.cerrar?.(tab.dataset.id); } });
    lista.addEventListener('wheel', (e) => { if (!e.deltaX) lista.scrollLeft += e.deltaY; }, { passive: true });
    lista.addEventListener('scroll', _bordes, { passive: true });
    new ResizeObserver(() => { _mostrarActual(); _bordes(); }).observe(lista);
    lista.addEventListener('dblclick', (e) => { const tab = e.target.closest('.t-tab'); if (tab && !e.target.closest('[data-act]')) JT()?.renombrar?.(tab.dataset.id); });
    lista.addEventListener('keydown', (e) => {
      const tab = e.target.closest('.t-tab');
      if (tab && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); ver(tab.dataset.id); }
    });
    _tabs.addEventListener('contextmenu', (e) => { const tab = e.target.closest('.t-tab'); if (tab && !e.ctrlKey) { e.preventDefault(); JT()?.menu?.({ x: e.clientX, y: e.clientY }, tab.dataset.id); } });
    return _tabs;
  }
  /** The open tab is always in sight, and a faded edge says there are more. */
  function _mostrarActual() { _tabs?.querySelector('.t-tab[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  function _bordes() {
    const l = _tabs.firstChild;
    l.classList.toggle('mas-izq', l.scrollLeft > 1);
    l.classList.toggle('mas-der', l.scrollLeft + l.clientWidth < l.scrollWidth - 1);
  }

  // Press = switch to it (like any tab); keep pressing and move = reorder. Esc puts it back.
  function _alApretar(e) {
    const tab = e.button === 0 && !e.target.closest('[data-act]') && e.target.closest('.t-tab');
    if (!tab) return;
    const id = tab.dataset.id, x0 = e.clientX, lista = _tabs.firstChild;
    if (id !== _real().foco) ver(id);
    let d = null;
    const zoom = () => root.JarvisEscala?.zoom?.() || 1;
    const mueve = (ev) => {
      if (!d) {
        if (Math.abs(ev.clientX - x0) < 6) return;
        const el = lista.querySelector(`.t-tab[data-id="${id}"]`), rs = [...lista.children].map((x) => ({ x, r: x.getBoundingClientRect() }));
        const yo = rs.find((r) => r.x === el);
        d = { el, i: rs.indexOf(yo), a: yo.r.width, otras: rs.filter((r) => r !== yo), scroll: lista.scrollLeft, medio: yo.r.left + yo.r.width / 2 };
        el.classList.add('se-mueve');
        lista.classList.add('reordenando');
      }
      const dx = ev.clientX - x0, corre = lista.scrollLeft - d.scroll;
      d.el.style.transform = `translateX(${dx / zoom()}px)`;
      d.j = lugar(d.otras.map((o) => o.r.left + o.r.width / 2 - corre), d.medio + dx);
      d.otras.forEach((o, k) => { const s = (k >= d.j ? 1 : 0) - (k >= d.i ? 1 : 0); o.x.style.transform = s ? `translateX(${s * d.a / zoom()}px)` : ''; });
    };
    const fin = (mover) => {
      document.removeEventListener('pointermove', mueve);
      document.removeEventListener('pointerup', suelta);
      document.removeEventListener('pointercancel', cancela);
      document.removeEventListener('keydown', esc_, true);
      if (!d) return;
      lista.classList.remove('reordenando');
      [...lista.children].forEach((x) => { x.style.transform = ''; x.classList.remove('se-mueve'); });
      if (mover && d.j != null && d.j !== d.i) TL().mover(id, d.j);
      d = null;
    };
    const suelta = () => fin(true), cancela = () => fin(false);
    const esc_ = (ev) => { if (ev.key === 'Escape' && d) { ev.preventDefault(); ev.stopImmediatePropagation(); fin(false); } };
    document.addEventListener('pointermove', mueve);
    document.addEventListener('pointerup', suelta);
    document.addEventListener('pointercancel', cancela);
    document.addEventListener('keydown', esc_, true);
  }

  function pintar() {
    const r = _real(), el = r.modo === 'una' ? _montar() : _tabs;
    if (!el) return;
    el.hidden = r.modo !== 'una';
    if (el.hidden) { _firma = ''; return; }
    if (el.firstChild.classList.contains('reordenando')) return;
    const nada = { nombre: '', detalle: '', estado: '', texto: '', tipo: 'manual' };
    const tabs = _ids().map((id) => {
      const v = JT()?.vista?.(id) || nada, on = id === r.foco;
      // the open one also says what it is doing; the others, only their state
      return `<div class="t-tab" role="tab" tabindex="${on ? 0 : -1}" aria-selected="${on}" data-id="${esc(id)}" data-estado="${v.estado}"
          data-tip="${esc(v.detalle && !on ? `${v.nombre} · ${v.detalle}` : v.nombre)}">
          <span class="t-logo">${root.cliLogo ? root.cliLogo(v.tipo, 15) : ''}</span><span class="t-name">${esc(v.nombre)}</span>
          ${on && v.detalle ? `<span class="t-detalle">${esc(v.detalle)}</span>` : ''}${JT()?.marca?.(v) || ''}
          <button class="btn-icon btn-icon--sm t-tab__x" type="button" data-act="cerrar" tabindex="-1" aria-label="${esc(t('Cerrar'))}" data-tip="${esc(t('Cerrar'))}">${root.icon('x', 12)}</button>
        </div>`;
    }).join('');
    const cerrada = JT()?.vista?.(r.foco)?.cerrada;
    const fin = `<button class="btn-icon btn-icon--sm" type="button" data-act="nueva" aria-label="Nueva terminal" data-tip="Nueva terminal" data-tip-kbd="Ctrl \\">${root.icon('plus', 14)}</button>
       <span class="t-hueco"></span>
       ${cerrada ? '<button class="btn btn--sm" type="button" data-act="reabrir">Volver a abrir</button>' : JT()?.interruptor?.(r.foco) || ''}
       <button class="btn-icon btn-icon--sm" type="button" data-act="menu" aria-label="Más acciones" data-tip="Más acciones">${root.icon('dots-h', 14)}</button>`;
    // The strip is the header of the terminal under it: dark over a dark one.
    el.classList.toggle('tone-dark', !!document.getElementById(`terminal-card-${r.foco}`)?.classList.contains('tone-dark'));
    if (tabs + fin === _firma) return;
    _firma = tabs + fin;
    el.firstChild.innerHTML = tabs;
    el.lastChild.innerHTML = fin;
    _mostrarActual();
    _bordes();
  }

  /** Columns × rows of the terminal on screen in «Una»: what one that attaches while hidden is
   *  born with (terminal.js), so showing it needs no resize. */
  function medida() {
    const id = _real().foco, inst = id && terminales.get(Number(id));
    return inst && inst._lastCols ? { cols: inst.term.cols, rows: inst.term.rows } : null;
  }

  function init(pid) {
    document.getElementById('jw-vista')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-vista]');
      if (b) { if (b.dataset.vista === 'una') ver(_actual()); else todas(); }
    });
    root.addEventListener('jw-mosaico', pintar);          // two terminals traded places: the tabs follow
    root.addEventListener('jarvis:lang', () => { _firma = ''; aplicar(); });
    onProjectChanged(pid);
  }

  // Ctrl+Shift+F: all ⇄ one. Ctrl+Shift+←/→: previous / next. A terminal has no use for them;
  // taken before xterm sees them.
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey) return;
    const flecha = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!flecha && e.code !== 'KeyF') return;
    if (root.JarvisShell?.modo?.() === 'agente' || root.ui.hayDialogo() || root.JarvisPagina?.abierta?.() || root.JarvisPaleta?.abierta?.()) return;
    const a = document.activeElement;
    if (flecha && root.FocoHover?.esEditable?.(a) && !a.classList.contains('xterm-helper-textarea')) return;   // there it selects words
    e.preventDefault();
    e.stopImmediatePropagation();
    if (flecha) mover(flecha); else alternar();
  }, true);

  Object.assign(root.JarvisVista, { init, onProjectChanged, aplicar, ver, todas, alternar, mover, pintar, medida,
    enFoco: () => _real().modo === 'una' });
})(typeof window !== 'undefined' ? window : globalThis);
