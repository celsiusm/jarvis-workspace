// JARVIS — window.JarvisDock: the panel on the right, «what they did».
// Tabs Cambios · Archivos · Navegador · Jarvis; their contents live in workspace.html
// and are shown or hidden, never rebuilt. The panel has ONE width per project; while a
// file or a page is open it takes about half of the room (`pedirLugar`) and goes back
// when it closes. CSS keeps the terminals' region at 340 px or more (panel.css).
// The width is never animated: each step would reflow every xterm.
(function (global) {
  'use strict';

  // ── Pure ──────────────────────────────────────────────────────────
  const TABS = ['review', 'files', 'preview', 'jarvis'];
  const MIN = 300, TERMINAL = 340;

  /** What the person drags stays between a usable panel and a usable terminal. */
  function acotar(px, contenido) {
    const max = contenido ? Math.max(MIN, contenido - TERMINAL) : Infinity;
    return Math.min(max, Math.max(MIN, Math.round(px)));
  }

  /** Reducer. State: { abierto, tab, max, nuevo: {tab: true} }. */
  function siguiente(s, a) {
    const n = { abierto: s.abierto, tab: s.tab, max: s.max, nuevo: { ...s.nuevo } };
    switch (a.tipo) {
      case 'abrir':
        n.abierto = true;
        if (TABS.includes(a.tab)) n.tab = a.tab;
        delete n.nuevo[n.tab];
        return n;
      case 'cerrar':
        n.abierto = n.max = false;
        return n;
      case 'alternar':
        return siguiente(s, { tipo: s.abierto ? 'cerrar' : 'abrir' });
      case 'avisar':                       // something new in a tab nobody is looking at
        if (TABS.includes(a.tab) && !(s.abierto && s.tab === a.tab)) n.nuevo[a.tab] = true;
        return n;
      case 'maximizar':
        n.max = !!a.valor && s.abierto;
        return n;
      default:
        return n;
    }
  }
  /** A stored tab that no longer exists falls back to the first. */
  const tabValida = (t) => (TABS.includes(t) ? t : TABS[0]);

  const pure = { TABS, MIN, TERMINAL, acotar, siguiente, tabValida };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  // ── State ─────────────────────────────────────────────────────────
  const $ = (id) => document.getElementById(id);
  const leer = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  const guardar = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, String(v)); } catch (_) {} };
  const numero = (k) => { const n = parseInt(leer(k), 10); return Number.isFinite(n) ? n : null; };

  let _pid = null, _cb = {}, _cableado = false;
  let _s = { abierto: false, tab: TABS[0], max: false, nuevo: {} };
  // Dragged by the person; null = the default of panel.css.
  let _ancho = null, _anchoAmplio = null;
  const _lugar = new Set();              // who has something open that needs room
  // An agent's view shows its own context here, open or not and as wide as it was left.
  let _modo = 'proyecto';
  const K_AG = 'jarvis.dock.agente.open', K_AG_W = 'jarvis.dock.agente.w', AG_ANCHO = 340;
  const _ag = { abierto: leer(K_AG) !== '0', ancho: numero(K_AG_W) || AG_ANCHO };

  const K = (que) => `jarvis.dock.${que}.${_pid}`;
  const _amplio = () => _modo === 'proyecto' && _s.abierto && _lugar.size > 0;

  function _restaurar() {
    // Who had something open says so again when it loads; until then, as it was.
    _lugar.clear();
    for (const q of (leer(K('lugar')) || '').split(',').filter(Boolean)) _lugar.add(q);
    _ancho = numero(K('width')) ?? numero('jarvis.dock.width');
    _anchoAmplio = numero(K('width-amplio'));
    _s = { abierto: leer(K('open')) === '1', tab: tabValida(leer(K('tab'))), max: false, nuevo: {} };
  }
  function _persistir() {
    if (_modo === 'agente') { guardar(K_AG, _ag.abierto ? '1' : '0'); guardar(K_AG_W, _ag.ancho); return; }
    if (_pid == null) return;
    guardar(K('open'), _s.abierto ? '1' : '0');
    guardar(K('tab'), _s.tab);
    guardar(K('width'), _ancho);
    guardar(K('width-amplio'), _anchoAmplio);
    guardar(K('lugar'), [..._lugar].join(',') || null);
  }

  // ── Painting ──────────────────────────────────────────────────────
  const _px = (n) => (n == null ? '' : `${n}px`);
  let _firma = '', _tabVista = null;
  function _pintar() {
    const dock = $('jw-dock'), cont = $('jw-content');
    if (!dock || !cont) return;
    const agente = _modo === 'agente';
    const abierto = agente ? _ag.abierto : _s.abierto, max = !agente && _s.max, amplio = _amplio();
    // Whoever folds the list to make room does it now, before anything is measured.
    global.dispatchEvent(new CustomEvent('jw-panel', { detail: { abierto, amplio, max, ancho: (agente ? _ag.ancho : _ancho) || undefined } }));
    dock.hidden = !abierto;
    dock.classList.toggle('jw-dock--agente', agente);
    cont.classList.toggle('jw-panel-amplio', amplio);
    cont.classList.toggle('jw-panel-max', max);
    const w = agente ? _ag.ancho : _ancho;
    cont.style.setProperty('--dock-w', _px(w));
    cont.style.setProperty('--dock-wa', _px(_anchoAmplio));
    const sp = $('jw-dock-splitter');
    if (sp) sp.hidden = !abierto;
    const host = $('jw-agente-dock');
    if (host) host.hidden = !agente;

    for (const b of document.querySelectorAll('.jw-tab')) {
      const activa = _s.tab === b.dataset.tab;
      b.setAttribute('aria-selected', String(activa));
      b.tabIndex = activa ? 0 : -1;
      const punto = b.querySelector('.dot');
      if (punto) punto.hidden = !_s.nuevo[b.dataset.tab];
    }
    for (const p of document.querySelectorAll('.jw-pane')) p.hidden = !(!agente && _s.abierto && p.dataset.pane === _s.tab);

    const bMax = $('jw-dock-max'), tip = max ? 'Volver al tamaño normal' : 'Agrandar el panel';
    if (bMax && bMax.dataset.de !== tip) {
      bMax.dataset.de = tip;
      bMax.dataset.tip = tip;
      bMax.setAttribute('aria-label', tip);
      bMax.dataset.tipKbd = max ? 'Esc' : '';
      bMax.innerHTML = global.icon ? global.icon(max ? 'minimize' : 'maximize', 15) : '';
      bMax.setAttribute('aria-pressed', String(max));
    }
    $('jw-dock-toggle')?.setAttribute('aria-pressed', String(abierto));
    const punto = $('jw-dock-badge');
    if (punto) punto.hidden = agente || _s.abierto || !Object.keys(_s.nuevo).length;

    // Maximized it covers the terminals without touching their size: nothing to refit.
    const firma = [abierto, amplio, w, _anchoAmplio, agente].join();
    if (firma !== _firma) {
      _firma = firma;
      global.TerminalLayout?.relayoutAll?.();
      _cb.onResized?.();
    }
    const vista = !agente && _s.abierto ? _s.tab : null;
    if (vista !== _tabVista) {
      _tabVista = vista;
      if (vista) _cb.onTabShown?.(vista);
    }
  }

  function _hacer(a) {
    if (_modo === 'agente') {
      if (a.tipo === 'avisar') { _s = siguiente(_s, a); return; }
      if (a.tipo === 'maximizar') return;
      _ag.abierto = a.tipo === 'alternar' ? !_ag.abierto : a.tipo === 'abrir';
    } else _s = siguiente(_s, a);
    const dock = $('jw-dock'), dentro = !!dock && dock.contains(document.activeElement);
    _pintar();
    _persistir();
    if (dentro && dock.hidden) {                         // the keyboard was in it: to a terminal
      document.activeElement.blur?.();                  // the browser only lets go when it paints
      global.JarvisTarjetas?.enfocar?.();
      if (document.activeElement === document.body) $('jw-dock-toggle')?.focus();
    }
  }

  // ── The line between the terminals and the panel ──────────────────
  // While it is dragged the mosaic only repaints (setInteracting): one refit, and one
  // redraw of each CLI, on release.
  function _arrastrar(ev) {
    if (ev.button) return;
    ev.preventDefault();
    const sp = ev.currentTarget, cont = $('jw-content'), total = cont.clientWidth;
    const inicio = ev.clientX, base = $('jw-dock').offsetWidth, amplio = _amplio();
    let raf = 0;
    sp.setPointerCapture?.(ev.pointerId);
    sp.classList.add('drag');
    document.body.classList.add('jw-resizing');
    global.TerminalLayout?.setInteracting?.(true);
    const mover = (e) => {
      const dx = inicio - e.clientX;       // screen px; the width is written in CSS px
      const px = acotar(base + (global.JarvisEscala?.aCss?.(dx) ?? dx), total);
      if (_modo === 'agente') _ag.ancho = px;
      else if (!amplio) _ancho = px;
      else { _anchoAmplio = px; if (_ancho > px) _ancho = px; }     // the open file never gets less than the tree
      raf = raf || requestAnimationFrame(() => {
        raf = 0;
        cont.style.setProperty('--dock-w', _px(_modo === 'agente' ? _ag.ancho : _ancho));
        cont.style.setProperty('--dock-wa', _px(_anchoAmplio));
        global.TerminalLayout?.relayoutAll?.();
      });
    };
    const soltar = () => {
      cancelAnimationFrame(raf);
      sp.removeEventListener('pointermove', mover);
      sp.removeEventListener('pointerup', soltar);
      sp.removeEventListener('pointercancel', soltar);
      sp.classList.remove('drag');
      document.body.classList.remove('jw-resizing');
      global.TerminalLayout?.setInteracting?.(false);
      _firma = '';
      _pintar();
      _persistir();
    };
    sp.addEventListener('pointermove', mover);
    sp.addEventListener('pointerup', soltar);
    sp.addEventListener('pointercancel', soltar);
  }

  function _cablear() {
    if (_cableado) return;
    _cableado = true;
    const tira = $('jw-dock-tabs');
    tira?.addEventListener('click', (e) => {
      const b = e.target.closest('.jw-tab');
      if (!b) return;
      // The tab you are already in goes back to its start (Archivos → the tree).
      if (_s.abierto && _s.tab === b.dataset.tab) global.dispatchEvent(new CustomEvent('jw-panel-otra-vez', { detail: { tab: _s.tab } }));
      else _hacer({ tipo: 'abrir', tab: b.dataset.tab });
    });
    tira?.addEventListener('keydown', (e) => {
      const paso = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!paso || !e.target.classList.contains('jw-tab')) return;
      e.preventDefault();
      const tab = TABS[(TABS.indexOf(_s.tab) + paso + TABS.length) % TABS.length];
      _hacer({ tipo: 'abrir', tab });
      tira.querySelector(`[data-tab="${tab}"]`)?.focus();
    });
    $('jw-dock-close')?.addEventListener('click', () => _hacer({ tipo: 'cerrar' }));
    $('jw-dock-max')?.addEventListener('click', () => _hacer({ tipo: 'maximizar', valor: !_s.max }));
    $('jw-dock-toggle')?.addEventListener('click', () => _hacer({ tipo: 'alternar' }));
    const sp = $('jw-dock-splitter');
    sp?.addEventListener('pointerdown', _arrastrar);
    sp?.addEventListener('dblclick', () => {
      if (_modo === 'agente') _ag.ancho = AG_ANCHO; else if (_amplio()) _anchoAmplio = null; else _ancho = null;
      _pintar();
      _persistir();
    });
  }

  function _abrir(tab) {
    if (tab && _modo === 'agente') global.JarvisShell?.abrirProyecto?.();   // synchronous: the mode changes first
    _hacer({ tipo: 'abrir', tab });
  }
  function _proyecto(pid) {
    _pid = String(pid);
    _restaurar();
    _tabVista = null;
    _pintar();
  }

  global.JarvisDock = {
    _pure: pure,
    /** cb: onTabShown(tab) · onResized(). */
    init(cb) { _cb = cb || {}; _cablear(); },
    /** Open on `tab`, or where it was. */
    open: _abrir,
    setTab: _abrir,
    close() { _hacer({ tipo: 'cerrar' }); },
    toggle() { _hacer({ tipo: 'alternar' }); },
    isOpen: () => (_modo === 'agente' ? _ag.abierto : _s.abierto),
    activeTab: () => (_modo !== 'agente' && _s.abierto ? _s.tab : null),
    /** A dot on a tab nobody is looking at. */
    notify(tab) { _hacer({ tipo: 'avisar', tab }); },
    setMaximized(v) { _hacer({ tipo: 'maximizar', valor: v }); },
    isMaximized: () => _s.max,
    /** Somebody wants to see a terminal: a maximized panel steps aside. */
    dejarVer() { if (_s.max) _hacer({ tipo: 'maximizar', valor: false }); },
    /** `quien` ('archivo', 'pagina') has something open that needs about half of the room. */
    pedirLugar(quien, si, pid) {
      if (pid != null && String(pid) !== _pid) {         // that section changed project first
        const otro = new Set((leer(`jarvis.dock.lugar.${pid}`) || '').split(',').filter(Boolean));
        if (si) otro.add(quien); else otro.delete(quien);
        guardar(`jarvis.dock.lugar.${pid}`, [...otro].join(',') || null);
        return;
      }
      if (_lugar.has(quien) === !!si) return;
      if (si) _lugar.add(quien); else _lugar.delete(quien);
      _pintar();
      _persistir();
    },
    /** 'proyecto' | 'agente' (JarvisShell): an agent's view shows #jw-agente-dock. */
    setModo(m) {
      const nuevo = m === 'agente' ? 'agente' : 'proyecto';
      if (nuevo === _modo) return;
      _modo = nuevo;
      _pintar();
    },
    /** The first project, or another one: its own panel, as it was left. */
    setProject: _proyecto,
    onProjectChanged: _proyecto,
  };
})(typeof window !== 'undefined' ? window : globalThis);
