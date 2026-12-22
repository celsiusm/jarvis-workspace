'use strict';
// JARVIS — Two ways to look at the terminals: «Mosaico» (all of them, side by
// side) and «Foco» (one at full size, the rest as tabs on top with their name and
// state). Remembered per project (localStorage `jarvis.terminales.vista.<pid>`).
// The layout engine does the work (TerminalLayout.maximize / restore): a hidden
// terminal is display:none and keeps its size; it refits when it is shown.
(function (root) {
  /** What is really on screen: Foco needs at least two terminals. `ids` in reading
   *  order; a remembered terminal that is gone falls back to the first. PURE. */
  function resolver(modo, foco, ids) {
    const lista = (ids || []).map(String);
    if (modo !== 'foco' || lista.length < 2) return { modo: 'mosaico', foco: null };
    return { modo: 'foco', foco: lista.includes(String(foco)) ? String(foco) : lista[0] };
  }
  /** Saved value → {modo, foco} (untrusted input). PURE. */
  function leer(crudo) {
    try {
      const o = JSON.parse(crudo || 'null');
      if (o && o.m === 'foco') return { modo: 'foco', foco: /^\d+$/.test(String(o.id)) ? String(o.id) : null };
    } catch (_) { /* broken: the default */ }
    return { modo: 'mosaico', foco: null };
  }
  const _pure = { resolver, leer };
  root.JarvisVista = { _pure };
  if (typeof module !== 'undefined' && module.exports) module.exports = _pure;
  if (typeof document === 'undefined') return;

  const t = (s) => (root.JarvisI18n?.t ? root.JarvisI18n.t(s) : s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TL = () => root.TerminalLayout;
  const JT = () => root.JarvisTarjetas;
  let _pid = null, _modo = 'mosaico', _foco = null, _tabs = null, _firma = '';

  const _clave = () => `jarvis.terminales.vista.${_pid}`;
  function _guardar() {
    try {
      if (_modo === 'foco') localStorage.setItem(_clave(), JSON.stringify({ m: 'foco', id: _foco }));
      else localStorage.removeItem(_clave());
    } catch (_) { /* no storage */ }
  }

  function onProjectChanged(pid) {
    _pid = pid;
    let crudo = null;
    try { crudo = localStorage.getItem(_clave()); } catch (_) { /* no storage */ }
    ({ modo: _modo, foco: _foco } = leer(crudo));
    aplicar();
  }

  const _real = () => resolver(_modo, _foco, TL()?.orden?.() || []);

  /** Puts the grid the way the mode says. Safe to call any time something changed
   *  (a terminal came or went, a project loaded). */
  function aplicar() {
    const ids = TL()?.orden?.() || [];
    const r = _real();
    if (r.modo === 'foco') TL().maximize(r.foco); else TL()?.restore?.();
    const seg = document.getElementById('jw-vista'), lay = document.getElementById('jw-layout-btn');
    if (seg) {
      seg.hidden = ids.length < 2;
      seg.querySelectorAll('[data-vista]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.vista === r.modo)));
    }
    if (lay) lay.classList.toggle('oculto', ids.length < 2 || r.modo === 'foco');   // nothing to arrange
    pintar();
  }

  /** Foco on this terminal (or, already in Foco, switch to it). */
  function ver(id) {
    if (id == null) return;
    if ((TL()?.orden?.() || []).length < 2) { JT()?.activar?.(id); return; }      // alone it already has it all
    _modo = 'foco'; _foco = String(id);
    _guardar();
    aplicar();
    JT()?.activar?.(id);
  }
  function mosaico() {
    if (_modo === 'mosaico') return;
    const id = _real().foco;
    _modo = 'mosaico';
    _guardar();
    aplicar();
    if (id) JT()?.activar?.(id);
  }
  function _actual() {
    const activa = document.querySelector('.terminal-card.activa');
    return _real().foco || (activa ? activa.id.replace('terminal-card-', '') : (TL()?.orden?.() || [])[0]);
  }
  function alternar() { if (_real().modo === 'foco') mosaico(); else ver(_actual()); }
  /** Next / previous terminal, in both views. */
  function mover(delta) {
    const ids = TL()?.orden?.() || [];
    if (ids.length < 2) return;
    const id = root.TerminalLayout._pure.vecina(ids, _actual(), delta);
    if (_real().modo === 'foco') ver(id); else JT()?.activar?.(id);
  }

  // ── The tabs of Foco ───────────────────────────────────────────────
  function _montar() {
    if (_tabs) return _tabs;
    const panel = document.querySelector('.panel-terminales');
    if (!panel) return null;
    _tabs = document.createElement('div');
    _tabs.className = 't-tabs tone-dark';
    _tabs.dataset.i18nSkip = '';
    _tabs.hidden = true;
    _tabs.innerHTML = '<div class="t-tabs__l" role="tablist"></div><div class="t-tabs__f"></div>';
    panel.insertBefore(_tabs, panel.firstChild);
    _tabs.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]');
      if (act) {
        if (act.dataset.act === 'nueva') root.JarvisNuevoAgente?.();
        else if (act.dataset.act === 'menu') JT()?.menu?.(act, _real().foco, e.detail === 0);
        else if (act.dataset.act === 'cerrar') JT()?.cerrar?.(act.closest('.t-tab').dataset.id);
        return;
      }
      const tab = e.target.closest('.t-tab');
      if (tab) ver(tab.dataset.id);
    });
    _tabs.addEventListener('auxclick', (e) => { const tab = e.button === 1 && e.target.closest('.t-tab'); if (tab) { e.preventDefault(); JT()?.cerrar?.(tab.dataset.id); } });
    _tabs.addEventListener('wheel', (e) => { if (!e.deltaX) _tabs.querySelector('.t-tabs__l').scrollLeft += e.deltaY; }, { passive: true });
    _tabs.addEventListener('dblclick', (e) => { const tab = e.target.closest('.t-tab'); if (tab && !e.target.closest('[data-act]')) JT()?.renombrar?.(tab.dataset.id); });
    _tabs.addEventListener('contextmenu', (e) => { const tab = e.target.closest('.t-tab'); if (tab && !e.ctrlKey) { e.preventDefault(); JT()?.menu?.({ x: e.clientX, y: e.clientY }, tab.dataset.id); } });
    return _tabs;
  }

  function pintar() {
    const r = _real();
    const el = r.modo === 'foco' ? _montar() : _tabs;
    if (!el) return;
    el.hidden = r.modo !== 'foco';
    if (el.hidden) { _firma = ''; return; }
    const html = (TL().orden()).map((id) => {
      const v = JT()?.vista?.(id) || { nombre: JT()?.nombre?.(id) || id, detalle: '', estado: '', texto: '', tipo: 'manual' };
      const on = id === r.foco;
      // the open one also says what it is doing; the others, only if they need you
      const extra = v.texto ? `<span class="t-aviso">${esc(v.texto)}</span>` : on && v.detalle ? `<span class="t-detalle">${esc(v.detalle)}</span>` : '';
      return `<div class="t-tab" role="tab" tabindex="${on ? 0 : -1}" aria-selected="${on}" data-id="${esc(id)}" data-estado="${v.estado}"
          data-tip="${esc(v.detalle && !on ? `${v.nombre} · ${v.detalle}` : v.nombre)}">
          <span class="t-logo">${root.cliLogo ? root.cliLogo(v.tipo, 16) : ''}<span class="t-estado" aria-hidden="true"></span></span>
          <span class="t-name">${esc(v.nombre)}</span>${extra}
          <button class="btn-icon btn-icon--sm t-tab__x" type="button" data-act="cerrar" tabindex="-1" aria-label="${esc(t('Cerrar terminal'))}" data-tip="${esc(t('Cerrar terminal'))}">${root.icon('x', 12)}</button>
        </div>`;
    }).join('');
    if (html === _firma) return;
    _firma = html;
    el.querySelector('.t-tabs__l').innerHTML = html;
    el.querySelector('.t-tabs__f').innerHTML =
      `<button class="btn-icon btn-icon--sm" type="button" data-act="nueva" data-tip="${esc(t('Nueva terminal'))}" data-tip-kbd="Ctrl \\" aria-label="${esc(t('Nueva terminal'))}">${root.icon('plus', 14)}</button>
       <button class="btn-icon btn-icon--sm" type="button" data-act="menu" data-tip="${esc(t('Más acciones'))}" aria-label="${esc(t('Más acciones'))}">${root.icon('dots-h', 14)}</button>`;
    el.querySelector('.t-tab[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /** Columns × rows of the terminal in Foco: what a terminal that attaches while
   *  hidden is born with (terminal.js), so showing it needs no resize. */
  function medida() {
    const id = _real().foco;
    const inst = id && terminales.get(Number(id));
    return inst && inst._lastCols ? { cols: inst.term.cols, rows: inst.term.rows } : null;
  }

  function init(pid) {
    document.getElementById('jw-vista')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-vista]');
      if (!b) return;
      if (b.dataset.vista === 'foco') ver(_actual()); else mosaico();
    });
    document.getElementById('jw-layout-btn')?.addEventListener('click', () => TL()?.abrirDisposicion?.());
    root.addEventListener('jw-mosaico', pintar);          // cards swapped: the tabs follow the order
    root.addEventListener('jarvis:lang', () => { _firma = ''; aplicar(); });
    onProjectChanged(pid);
  }

  // Ctrl+Shift+F: Mosaico ⇄ Foco. Ctrl+Shift+←/→: next / previous terminal. Chosen
  // because a terminal has no use for them (Ctrl+M IS Enter); captured before xterm.
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey) return;
    const flecha = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!flecha && e.code !== 'KeyF') return;
    if (root.JarvisShell?.modo?.() === 'agente' || document.querySelector('.dialog-scrim, .pal-scrim:not([hidden]), .jw-settings:not([hidden])')) return;
    const ae = document.activeElement;
    const escribe = ae && !ae.classList.contains('xterm-helper-textarea') && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable);
    if (flecha && escribe) return;                       // there it selects words
    e.preventDefault();
    e.stopImmediatePropagation();
    if (flecha) mover(flecha); else alternar();
  }, true);

  Object.assign(root.JarvisVista, { init, onProjectChanged, aplicar, ver, mosaico, alternar, mover, pintar, medida,
    enFoco: () => _real().modo === 'foco' });
})(typeof window !== 'undefined' ? window : globalThis);
