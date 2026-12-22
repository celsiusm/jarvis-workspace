// JARVIS — JarvisDock: el Panel Único dockeado a la derecha del mosaico.
// Header de pestañas (texto; íconos cuando no entra) + splitter contra las terminales + maximizar.
// Espeja el patrón window.TerminalLayout: lógica pura
// (sin DOM, testeable en Node) + motor DOM (solo navegador). Los contenidos de
// cada pestaña NO se reescriben: sus contenedores ya viven en workspace.html y
// se alternan con el atributo `hidden` (display:none) — NUNCA animar width.
(function (global) {
  'use strict';

  // ── Constantes ────────────────────────────────────────────────────
  const DEFAULT_W = 420, MIN_W = 300, MAX_FRAC = 0.70;   // what the person dragged always wins
  const DEFAULT_TAB = 'preview';
  // Pestañas donde ⤢ (maximizar) tiene sentido (contrato §2.4).
  // 'jarvis' incluido: el orquestador se despliega a pantalla completa (su
  // layout es editorial-responsive por container-query) además de vivir
  // angosto en el dock como panel lateral.
  const MAXIMIZABLE = new Set(['preview', 'jarvis', 'review']);   // 'editor' retirado del dock (→ editor deslizante)

  // ── Lógica pura (sin DOM) ──────────────────────────────────────────
  // clampWidth: el dock vive entre MIN_W y MAX_FRAC del ancho del contenido.
  // El tope nunca baja de MIN_W (contenedor angosto → gana el mínimo usable).
  function clampWidth(px, contentW) {
    const max = Math.max(MIN_W, Math.round((contentW || 0) * MAX_FRAC));
    return Math.min(max, Math.max(MIN_W, Math.round(px)));
  }
  /** Width of a dock nobody has resized: 420, or a bit less in a small window so the
   *  terminals keep their room (360 still fits the tabs' names). */
  function anchoDefecto(contentW) {
    return contentW ? Math.min(DEFAULT_W, Math.max(360, Math.round(contentW * 0.36))) : DEFAULT_W;
  }

  // badgeTotal: suma de todos los badges de pestaña (alimenta el badge del ▣).
  function badgeTotal(badges) {
    let t = 0;
    for (const k in badges) t += (badges[k] | 0);
    return t;
  }

  // ¿La pestaña está realmente "vista" ahora mismo? (dock abierto y activa).
  function _activaVisible(s, tab) { return s.open && s.tab === tab; }

  // restoreTab: decide la pestaña activa al restaurar. Una pestaña persistida
  // OCULTA (visible[tab] === false: una que ya no existe, como 'web' o 'mobile')
  // cae a DEFAULT; `pending` informa cuál se pidió.
  function restoreTab(persistedTab, visible) {
    const tab = persistedTab || DEFAULT_TAB;
    if (visible && visible[tab] === false) return { tab: DEFAULT_TAB, pending: tab };
    return { tab, pending: null };
  }

  // nextState: reductor PURO. Devuelve un estado NUEVO (no muta la entrada).
  function nextState(state, action) {
    const s = {
      open: state.open, tab: state.tab, width: state.width,
      maximized: state.maximized,
      badges: Object.assign({}, state.badges),
      visible: Object.assign({}, state.visible),
    };
    switch (action.type) {
      case 'open': {
        s.open = true;
        // No abrir en una pestaña explícitamente oculta: se respeta la
        // tab actual/default en su lugar.
        if (action.tab && s.visible[action.tab] !== false) s.tab = action.tab;
        // abrir limpia el badge de la pestaña que queda activa
        s.badges[s.tab] = 0;
        if (!MAXIMIZABLE.has(s.tab)) s.maximized = false;
        return s;
      }
      case 'close':
        s.open = false; s.maximized = false; return s;
      case 'toggle':
        return nextState(s, { type: s.open ? 'close' : 'open' });
      case 'setTab': {
        // No activar una pestaña explícitamente oculta.
        if (s.visible[action.tab] === false) return s;
        s.open = true;
        s.tab = action.tab;
        s.badges[action.tab] = 0;              // verla la marca como leída
        if (!MAXIMIZABLE.has(s.tab)) s.maximized = false;
        return s;
      }
      case 'notify': {
        const n = (action.n == null) ? 1 : action.n;
        if (_activaVisible(s, action.tab)) return s;   // ya la está mirando
        s.badges[action.tab] = (s.badges[action.tab] | 0) + n;
        return s;
      }
      case 'setMax':
        if (!MAXIMIZABLE.has(s.tab)) { s.maximized = false; return s; }
        s.maximized = !!action.value; return s;
      case 'setWidth':
        s.width = clampWidth(action.px, action.contentW);
        return s;
      case 'resetWidth':
        s.width = anchoDefecto(action.contentW);
        return s;
      case 'setTabVisible': {
        s.visible[action.tab] = !!action.value;
        // si oculto la pestaña activa, caigo a la default (cualquier falsy oculta)
        if (!action.value && s.tab === action.tab) {
          s.tab = DEFAULT_TAB;
          if (!MAXIMIZABLE.has(s.tab)) s.maximized = false;
        }
        return s;
      }
      default:
        return s;
    }
  }

  const pure = { nextState, badgeTotal, clampWidth, anchoDefecto, restoreTab,
                 DEFAULT_W, MIN_W, MAX_FRAC, DEFAULT_TAB, MAXIMIZABLE };

  global.JarvisDock = Object.assign(global.JarvisDock || {}, { _pure: pure });

  // ── Motor DOM (solo navegador) ─────────────────────────────────────
  if (typeof document !== 'undefined') {
    let _projectId = null;
    let _cb = {};                         // { onTabShown, onResized }
    let _state = {
      open: false, tab: DEFAULT_TAB, width: DEFAULT_W, maximized: false,
      // web: false — el builder salió del dock (overlay #jw-webbuilder).
      // NO quitar la clave: 'visible salvo false explícito' — con false,
      // un jarvis.dock.tab persistido en 'web' degrada a DEFAULT_TAB.
      // editor: false — el editor Monaco salió del dock; lo reemplaza el editor
      // deslizante (#jw-editor / window.JarvisSlideEditor). Con false, un
      // jarvis.dock.tab persistido en 'editor' degrada a DEFAULT_TAB.
      // mobile/tasks: false — Mobile Studio y el monitor «Tareas» se eliminaron
      // (2026-12); mismo criterio.
      badges: {}, visible: { mobile: false, preview: true, jarvis: true,
        editor: false, tasks: false, review: true, files: true, web: false },
    };
    let _wired = false;
    // Agent mode (JarvisShell.abrirAgente): the dock shows #jw-agente-dock (the
    // agent's context) instead of the project tabs. Its open state and width are
    // its own (global, not per project) so each view keeps its shape.
    let _modo = 'proyecto';
    const K_AG_OPEN = 'jarvis.dock.agente.open', K_AG_W = 'jarvis.dock.agente.w';
    let _ag = { open: true, width: 340 };
    try {
      if (localStorage.getItem(K_AG_OPEN) === '0') _ag.open = false;
      const w = parseInt(localStorage.getItem(K_AG_W), 10);
      if (!Number.isNaN(w)) _ag.width = Math.max(MIN_W, w);
    } catch (_) {}
    const _persistAg = () => { try { localStorage.setItem(K_AG_OPEN, _ag.open ? '1' : '0'); localStorage.setItem(K_AG_W, String(_ag.width)); } catch (_) {} };

    const $ = (id) => document.getElementById(id);
    const _dock = () => $('jw-dock');
    const _content = () => $('jw-content');
    const _contentW = () => (_content() ? _content().clientWidth : 0);

    // ── localStorage (claves del contrato) ──────────────────────────
    const _kOpen  = () => `jarvis.dock.open.${_projectId}`;
    const _kTab   = () => `jarvis.dock.tab.${_projectId}`;
    const K_WIDTH = 'jarvis.dock.width';   // legado: fallback para proyectos sin ancho propio
    // Ancho POR PROYECTO (pedido 2026-07-07): ensanchar el panel en un proyecto
    // no debe ensancharlo en los demás. El K_WIDTH global queda como default
    // heredado (solo lectura) para proyectos que aún no tienen ancho propio.
    const _kWidth = () => `jarvis.dock.width.${_projectId}`;
    // (La franja usa 'jarvis.strip.hidden' pero la maneja la Fase 1; el dock no.)

    function _persist() {
      if (_projectId == null) return;   // init, before setProject: nothing goes under '.null'
      try {
        localStorage.setItem(_kOpen(), _state.open ? '1' : '0');
        localStorage.setItem(_kTab(), _state.tab);
        localStorage.setItem(_kWidth(), String(_state.width));
      } catch (_) {}
    }

    // Carga el estado open/tab/ancho del proyecto actual (todo por-proyecto;
    // el ancho cae al K_WIDTH global heredado si el proyecto no tiene el suyo).
    function _restore() {
      let width = anchoDefecto(_contentW());
      try {
        let w = _projectId != null ? parseInt(localStorage.getItem(_kWidth()), 10) : NaN;
        if (Number.isNaN(w)) w = parseInt(localStorage.getItem(K_WIDTH), 10);
        // Con el DOM sin medir (_contentW()=0) NO clampear contra el 70%:
        // colapsaría cualquier ancho guardado a MIN_W. Se re-clampea al render.
        if (!Number.isNaN(w)) {
          const cw = _contentW();
          width = cw ? clampWidth(w, cw) : Math.max(MIN_W, Math.round(w));
        }
      } catch (_) {}
      let open = false, persisted = DEFAULT_TAB;
      // Las claves open/tab son por-proyecto: sin _projectId (init antes de
      // setProject) NO leer 'jarvis.dock.*.null' — el width sí es global y ya cargó.
      if (_projectId != null) try {
        open = localStorage.getItem(_kOpen()) === '1';
        const t = localStorage.getItem(_kTab());
        if (t) persisted = t;
      } catch (_) {}
      // maximized arranca siempre en false.
      const visible = Object.assign({}, _state.visible);
      // restoreTab: una pestaña persistida que ya no existe (oculta: 'web',
      // 'editor', 'mobile') cae a DEFAULT.
      const r = restoreTab(persisted, visible);
      _state = { open, tab: r.tab, width, maximized: false,
        badges: {}, visible };
    }

    // ── Dispatch: aplica una acción pura y re-renderiza ─────────────
    function _dispatch(action) {
      if (_modo === 'agente') {
        if (action.type === 'open' || action.type === 'close' || action.type === 'toggle') {
          _ag.open = action.type === 'toggle' ? !_ag.open : action.type === 'open';
          _persistAg();
          _renderAgente();
          return;
        }
        if (action.type !== 'notify') return;   // project tabs don't exist in agent mode
      }
      const prev = _state;
      _state = nextState(_state, action);
      _render(prev);
      _persist();
    }

    // ── Render: vuelca el estado al DOM del contrato ────────────────
    function _renderAgente() {
      const dock = _dock();
      if (!dock) return;
      dock.classList.add('jw-dock--agente');
      dock.classList.remove('jw-dock--max');
      dock.hidden = !_ag.open;
      dock.style.width = clampWidth(_ag.width, _contentW() || 2000) + 'px';
      const splitter = $('jw-dock-splitter');
      if (splitter) splitter.hidden = !_ag.open;
      const host = $('jw-agente-dock');
      if (host) host.hidden = false;
      const toggle = $('jw-dock-toggle');
      if (toggle) { toggle.classList.toggle('activo', _ag.open); toggle.setAttribute('aria-pressed', _ag.open ? 'true' : 'false'); }
      const tbadge = $('jw-dock-badge');
      if (tbadge) tbadge.hidden = true;
    }

    function _render(prev) {
      const dock = _dock();
      if (!dock) return;
      if (_modo === 'agente') { _renderAgente(); return; }
      dock.classList.remove('jw-dock--agente');

      // Visibilidad del dock + splitter
      dock.hidden = !_state.open;
      const splitter = $('jw-dock-splitter');
      if (splitter) splitter.hidden = !_state.open || _state.maximized;

      // Ancho (px inline; NUNCA transición de width — regla xterm).
      // Maximizado: sin width inline para que mande el CSS de .jw-dock--max.
      dock.style.width = _state.maximized ? '' : (_state.width + 'px');

      // Maximizado: clase que lo lleva a position:fixed inset:0 (CSS)
      dock.classList.toggle('jw-dock--max', _state.maximized);

      // Pestañas: visibilidad (hidden), activa, badge por pestaña
      document.querySelectorAll('.jw-tab').forEach((btn) => {
        const tab = btn.dataset.tab;
        const vis = _state.visible[tab] !== false;
        btn.hidden = !vis;
        btn.classList.toggle('activa', _state.open && _state.tab === tab);
        btn.setAttribute('aria-selected', (_state.open && _state.tab === tab) ? 'true' : 'false');
        const b = btn.querySelector('.jw-badge');
        if (b) b.hidden = (_state.badges[tab] | 0) === 0;   // unread = a dot, never a number
      });

      // Panes: solo el activo visible (display:none vía hidden)
      document.querySelectorAll('.jw-pane').forEach((p) => {
        p.hidden = !(_state.open && p.dataset.pane === _state.tab);
      });

      // ⤢ visible solo en editor|preview; ✕ siempre
      const max = $('jw-dock-max');
      if (max) {
        max.hidden = !MAXIMIZABLE.has(_state.tab);
        max.classList.toggle('activo', _state.maximized);
        max.setAttribute('aria-pressed', _state.maximized ? 'true' : 'false');
        const tip = _state.maximized ? 'Restaurar panel' : 'Maximizar panel';
        max.setAttribute('data-tip', tip);
        max.setAttribute('aria-label', tip);
        max.setAttribute('data-tip-kbd', _state.maximized ? 'Esc' : '');
      }

      // Toggle ▣ del bar: estado on/off + badge suma
      const toggle = $('jw-dock-toggle');
      if (toggle) {
        toggle.classList.toggle('activo', _state.open);
        toggle.setAttribute('aria-pressed', _state.open ? 'true' : 'false');
      }
      const tbadge = $('jw-dock-badge');
      if (tbadge) tbadge.hidden = badgeTotal(_state.badges) === 0;

      // Callbacks de relayout/refit: se disparan cuando cambia algo que
      // afecta el espacio del mosaico o el contenido de un pane.
      const abrioOcerro = !prev || prev.open !== _state.open || prev.maximized !== _state.maximized
        || prev.width !== _state.width;
      // "Pane recién visible": cambia la tab O el dock se abre — en ambos
      // casos el contenido necesita su refit (Monaco/iframe), a propósito.
      const cambioTab = !prev || prev.tab !== _state.tab || prev.open !== _state.open;

      if (abrioOcerro) {
        // El mosaico se re-adapta solo (ResizeObserver), pero forzamos refit.
        global.TerminalLayout?.relayoutAll?.();
        _cb.onResized?.();
      }
      if (cambioTab && _state.open) {
        _cb.onTabShown?.(_state.tab);
      }

      // Maximizar/restaurar: onResized (arriba) ya dispara el relayout; el preview
      // (screencast) no requiere refit (spec §4.1). El refit diferido era del
      // editor Monaco del dock, que se retiró.
    }

    // _El toggle de la franja es de la Fase 1 — JarvisDock no lo toca._
    // (La franja, su botón #jw-strip-hide, el atajo Ctrl+B, la persistencia
    //  'jarvis.strip.hidden' y la clase body.jw-strip-off los implementa
    //  workspace.js en la Fase 1 Task 3. Acá NO se redefine nada de eso.)

    // ── Splitter (drag horizontal) — patrón terminal-layout.js:284-340 ─
    let _rz = null;
    function _onSplitterDown(e) {
      if (_state.maximized) return;
      e.preventDefault(); e.stopPropagation();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      // Marcar la interacción en TerminalLayout: durante el drag SOLO se
      // re-renderiza el mosaico (las cards siguen al mouse); ningún fit ni
      // resize viaja a tmux hasta soltar. Sin esto, relayoutAll() refiteaba
      // por frame → resize+SIGWINCH por frame → el TUI (Claude Code) redibuja
      // su banner en cada uno y tritura el scrollback. Mismo patrón que los
      // divisores internos del grid (terminal-layout.js _onDividerDown).
      global.TerminalLayout?.setInteracting?.(true);
      _rz = { startX: e.clientX, baseW: _modo === 'agente' ? _ag.width : _state.width, raf: 0 };
      document.getElementById('jw-dock-splitter')?.classList.add('drag');
      document.addEventListener('pointermove', _onSplitterMove);
      document.addEventListener('pointerup', _onSplitterUp, { once: true });
      // pointercancel: gesto interrumpido (touch/menú contextual) — sin esto
      // quedaría colgado el pointermove en document y la clase jw-resizing.
      document.addEventListener('pointercancel', _onSplitterUp, { once: true });
      document.body.classList.add('jw-resizing');
    }
    function _onSplitterMove(e) {
      if (!_rz) return;
      // El dock está a la DERECHA: arrastrar a la izquierda lo agranda. El delta
      // llega en píxeles de PANTALLA y el ancho se escribe en píxeles CSS: con la
      // Escala puesta hay que traducirlo o el borde se escapa del cursor (a 125%
      // el dock crecía 125px por cada 100 de arrastre).
      const dx = global.JarvisEscala?.aCss?.(_rz.startX - e.clientX) ?? (_rz.startX - e.clientX);
      const px = clampWidth(_rz.baseW + dx, _contentW());
      if (_modo === 'agente') _ag.width = px;
      else _state = Object.assign({}, _state, { width: px });
      const dock = _dock();
      if (dock) dock.style.width = px + 'px';   // px directos, sin transición
      const sp = document.getElementById('jw-dock-splitter');
      if (sp) sp.dataset.px = `${px} px`;
      // Re-render del mosaico throttleado por rAF mientras se arrastra
      // (con setInteracting(true), relayoutAll() solo renderiza — no refitea).
      if (_rz.raf) cancelAnimationFrame(_rz.raf);
      _rz.raf = requestAnimationFrame(() => {
        _rz.raf = 0;
        global.TerminalLayout?.relayoutAll?.();
      });
    }
    function _onSplitterUp() {
      if (!_rz) return;
      if (_rz.raf) cancelAnimationFrame(_rz.raf);
      _rz = null;
      document.removeEventListener('pointermove', _onSplitterMove);
      document.removeEventListener('pointerup', _onSplitterUp);
      document.removeEventListener('pointercancel', _onSplitterUp);
      document.body.classList.remove('jw-resizing');
      document.getElementById('jw-dock-splitter')?.classList.remove('drag');
      if (_modo === 'agente') _persistAg(); else _persist();
      // Liberar la interacción ANTES del relayout: este es el refit ÚNICO
      // del drag (un solo resize a tmux, un solo redraw del TUI).
      global.TerminalLayout?.setInteracting?.(false);
      // Refit forzado al soltar (mosaico + contenido del pane activo).
      global.TerminalLayout?.relayoutAll?.();
      _cb.onResized?.();
    }

    // ── Wire único de todos los controles del dock/strip ────────────
    function _wire() {
      if (_wired) return;
      _wired = true;

      // Pestañas
      document.querySelectorAll('.jw-tab').forEach((btn) => {
        btn.addEventListener('click', () => {
          _dispatch({ type: 'setTab', tab: btn.dataset.tab });
        });
      });
      // Acciones del header del dock
      $('jw-dock-close')?.addEventListener('click', () => _dispatch({ type: 'close' }));
      $('jw-dock-max')?.addEventListener('click', () => _dispatch({ type: 'setMax', value: !_state.maximized }));
      // Toggle ▣ del bar
      $('jw-dock-toggle')?.addEventListener('click', () => _dispatch({ type: 'toggle' }));
      // (La franja —#jw-strip-hide / #jw-strip-home y Ctrl+B— la maneja la Fase 1;
      //  JarvisDock no cablea esos controles.)
      // Splitter
      const sp = $('jw-dock-splitter');
      if (sp) {
        sp.addEventListener('pointerdown', _onSplitterDown);
        sp.addEventListener('dblclick', () => _dispatch({ type: 'resetWidth', contentW: _contentW() }));
      }
    }

    // ── Superficie pública (contrato) ───────────────────────────────
    Object.assign(global.JarvisDock = global.JarvisDock || {}, {
      _pure: pure,
      init(cb) {
        _cb = cb || {};
        _wire();
        _restore();
        _render(null);
      },
      // A project tab asked for from agent mode (Ctrl+J, «Revisar cambios»…)
      // brings the project view back first (JarvisShell flips the mode synchronously).
      open(tab)  { if (tab && _modo === 'agente') global.JarvisShell?.abrirProyecto?.(); _dispatch({ type: 'open', tab }); },
      close()    { _dispatch({ type: 'close' }); },
      toggle()   { _dispatch({ type: 'toggle' }); },
      setTab(t)  { if (_modo === 'agente') global.JarvisShell?.abrirProyecto?.(); _dispatch({ type: 'setTab', tab: t }); },
      notify(t, n = 1) { _dispatch({ type: 'notify', tab: t, n }); },
      setMaximized(v) { _dispatch({ type: 'setMax', value: v }); },
      isOpen()   { return _modo === 'agente' ? _ag.open : _state.open; },
      /** 'proyecto' | 'agente' (JarvisShell). Agent mode shows #jw-agente-dock. */
      setModo(m) {
        const nuevo = m === 'agente' ? 'agente' : 'proyecto';
        if (nuevo === _modo) return;
        _modo = nuevo;
        const host = $('jw-agente-dock');
        if (host) host.hidden = _modo !== 'agente';
        if (_modo === 'agente') { _renderAgente(); return; }
        const dock = _dock();
        if (dock) dock.classList.remove('jw-dock--agente');
        _render(null);
        if (_state.open) _cb.onTabShown?.(_state.tab);
      },
      activeTab(){ return (_modo !== 'agente' && _state.open) ? _state.tab : null; },
      isMaximized() { return _state.maximized; },
      // Al cambiar de proyecto: re-apuntar y restaurar open/tab del nuevo.
      onProjectChanged(projectId) {
        _projectId = String(projectId);
        _restore();
        _render(null);
        if (_state.open) _cb.onTabShown?.(_state.tab);
      },
      // Primer init de proyecto (lo llama workspace.js tras conocer projectId).
      setProject(projectId) { _projectId = String(projectId); _restore(); _render(null); },
    });
  }

  // ── Export para Node (tests) ───────────────────────────────────────
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
})(typeof window !== 'undefined' ? window : globalThis);
