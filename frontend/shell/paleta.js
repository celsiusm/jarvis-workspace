// JARVIS — window.JarvisPaleta: the command palette (Ctrl+K). One place for
// everything: Terminales · Proyectos · Agentes · Acciones (every action a person may
// want, with its shortcut) · Archivos (type its name, or a leading «/» for files only:
// Ctrl+Shift+P) · Configuración (sections, and each setting when you search it).
// Ranking is pure (`_pure`, tests in shell/__tests__/paleta.test.js; Settings' own
// search uses it too); the sources are read from the public surfaces of the other
// modules when it opens (nothing is cached here).
(function (global) {
  'use strict';

  // ── Pure ───────────────────────────────────────────────────────────
  function normalizar(s) {
    return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }
  const SEP = ' /-_.·:';

  /** How well `q` matches `texto`: null = no match; otherwise {s, pos} where a
   *  higher s is better and pos are the matched character indexes.
   *  exact > prefix > word start > substring > subsequence (compact ones only:
   *  letters scattered along a sentence are not a match). `difuso` = false → no
   *  subsequence (long texts: keywords, paths). */
  function puntaje(q, texto, difuso = true) {
    const nq = normalizar(q).trim();
    const nt = normalizar(texto);
    if (!nq) return { s: 0, pos: [] };
    if (!nt) return null;
    const rango = (i) => Array.from({ length: nq.length }, (_, k) => i + k);
    if (nt === nq) return { s: 1000, pos: rango(0) };
    let i = nt.indexOf(nq);
    if (i === 0) return { s: 900 - Math.min(nt.length, 90), pos: rango(0) };
    while (i > 0) {
      if (SEP.includes(nt[i - 1])) return { s: 700 - Math.min(i, 90), pos: rango(i) };
      i = nt.indexOf(nq, i + 1);
    }
    i = nt.indexOf(nq);
    if (i > 0) return { s: 500 - Math.min(i, 90), pos: rango(i) };
    if (!difuso) return null;
    // subsequence: every query char in order (spaces ignored)
    const pos = [];
    let ti = 0, huecos = 0, prev = -1;
    for (const c of nq.replace(/\s+/g, '')) {
      const f = nt.indexOf(c, ti);
      if (f === -1) return null;
      if (prev >= 0) huecos += f - prev - 1;
      pos.push(f); prev = f; ti = f + 1;
    }
    if (huecos > pos.length * 3) return null;
    return { s: Math.max(1, 200 - huecos * 4 - pos[0]), pos };
  }

  /** Items {grupo, titulo, buscar?} ranked for q. Without q: the input order,
   *  `porGrupo` per group (not the ones marked soloBuscando). With q: title matches weigh more than the extra
   *  search text (meta, keywords); best first, ties keep the input order. */
  function rankear(items, q, opts = {}) {
    const max = opts.max || 60;
    const porGrupo = opts.porGrupo || 8;
    const lista = Array.isArray(items) ? items : [];
    if (!normalizar(q).trim()) {
      const cuenta = {};
      return lista.filter((it) => {
        if (it.soloBuscando) return false;
        cuenta[it.grupo] = (cuenta[it.grupo] || 0) + 1;
        return cuenta[it.grupo] <= porGrupo;
      })
        .map((it) => Object.assign({}, it, { score: 0, pos: [] }));
    }
    const out = [];
    lista.forEach((it, i) => {
      const a = puntaje(q, it.titulo);
      const b = it.buscar ? puntaje(q, it.buscar, false) : null;
      const sa = a ? a.s : -1, sb = b ? b.s * 0.6 : -1;
      if (sa < 0 && sb < 0) return;
      out.push(Object.assign({}, it, { score: Math.max(sa, sb), pos: sa >= sb ? a.pos : [], _i: i }));
    });
    out.sort((x, y) => (y.score - x.score) || (x._i - y._i));
    return out.slice(0, max);
  }

  /** Ranked rows → [{grupo, items}]; groups in the order their best row appears
   *  (with no query: the order of `orden`). */
  function agrupar(filas, orden) {
    const grupos = [];
    const por = new Map();
    for (const f of filas || []) {
      if (!por.has(f.grupo)) { const g = { grupo: f.grupo, items: [] }; por.set(f.grupo, g); grupos.push(g); }
      por.get(f.grupo).items.push(f);
    }
    if (Array.isArray(orden) && (filas || []).every((f) => !f.score)) {
      grupos.sort((a, b) => orden.indexOf(a.grupo) - orden.indexOf(b.grupo));
    }
    return grupos;
  }

  /** Wrap-around move for ↑/↓. */
  function mover(i, delta, total) {
    if (!total) return 0;
    return ((i + delta) % total + total) % total;
  }

  /** «/texto» = file search. Returns the file query or null. */
  function consultaArchivos(q) {
    const s = String(q || '');
    return s.startsWith('/') ? s.slice(1).trim() : null;
  }

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);
  /** Escaped HTML of `texto` with `pos` wrapped in <mark>. */
  function resaltar(texto, pos) {
    const set = new Set(pos || []);
    let out = '';
    const s = String(texto == null ? '' : texto);
    for (let i = 0; i < s.length; i++) out += set.has(i) ? `<mark>${esc(s[i])}</mark>` : esc(s[i]);
    return out.replace(/<\/mark><mark>/g, '');
  }

  const GRUPOS = ['Terminales', 'Proyectos', 'Agentes', 'Acciones', 'Archivos', 'Configuración'];
  const pure = { normalizar, puntaje, rankear, agrupar, mover, consultaArchivos, resaltar, GRUPOS };
  global.JarvisPaletaPure = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  // ── DOM ────────────────────────────────────────────────────────────
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const ico = (n, s = 16) => (global.icon ? global.icon(n, s) : '');
  const SVG = {
    folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>',
    search: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    grilla: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/></svg>',
    toggle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h13M16 3l4 4-4 4M17 17H4M8 13l-4 4 4 4"/></svg>',
    panel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></svg>',
    sidebar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>',
    review: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="18" r="2.5"/><circle cx="6" cy="6" r="2.5"/><path d="M13 6h3a2 2 0 0 1 2 2v7.5M6 8.5V21"/></svg>',
    moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/></svg>',
  };
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || '');
  const kbd = (s) => (isMac ? s.replace(/Ctrl /g, '⌘').replace(/Shift /g, '⇧').replace(/Alt /g, '⌥') : s);

  function _proyectoActual() { return global.JarvisShell?.proyecto?.() || new URLSearchParams(location.search).get('id') || null; }

  function _items() {
    const out = [];
    const S = global.JarvisShell;
    const ir = (fn) => () => { cerrar(); fn(); };
    // Proyectos (sidebar order; archived last)
    (global.JarvisProyectos?.() || []).forEach((p, i) => {
      const ini = global.JarvisSidebarPure?.inicial?.(p.nombre) || '?';
      out.push({
        grupo: 'Proyectos', titulo: p.nombre, meta: p.branch || '', buscar: `${p.branch || ''} ${p.ruta || ''}`,
        icono: `<span class="pal-tile" aria-hidden="true">${esc(ini)}</span>`,
        kbd: i < 9 && p.seccion !== 'archived' ? kbd(`Ctrl ${i + 1}`) : '',
        accion: ir(() => S ? S.abrirProyecto(p.id) : global.JarvisIrAProyecto?.(p.id)),
      });
    });
    // Agentes (persistent bots)
    (global.JarvisSidebar?.bots?.() || []).filter((a) => !a.archivado).forEach((a) => {
      const av = global.JarvisAgentesAvatar?.svg ? global.JarvisAgentesAvatar.svg(a, { size: 16, quieto: true }) : ico('message');
      out.push({ grupo: 'Agentes', titulo: a.nombre, meta: '', buscar: a.instrucciones || '',
        icono: av, accion: ir(() => S?.abrirAgente(a.id)) });
    });
    // Terminales (the live ones of every project; background services are not places)
    const NT = global.JarvisNombreTerminal;
    const actual = String(_proyectoActual());
    const vivas = (global.JarvisSidebar?.agentes?.() || []).filter((x) => !x.segundo_plano);
    vivas.sort((x, y) => (String(y.project_id) === actual) - (String(x.project_id) === actual));
    vivas.forEach((x) => {
      const n = NT ? NT.partes({ nombre: x.nombre, titulo: x.titulo, tarea: x.tarea?.texto }) : { principal: x.nombre, detalle: '' };
      const donde = String(x.project_id) === actual ? '' : x.proyecto || '';
      out.push({ grupo: 'Terminales', titulo: n.principal, meta: [n.detalle, donde].filter(Boolean).join(' · '),
        buscar: `${n.detalle} ${x.proyecto || ''} ${x.tipo_ia || ''}`, icono: global.cliLogo ? global.cliLogo(x.tipo_ia, 16) : ico('terminal'),
        accion: ir(async () => {
          if (S?.modo?.() === 'agente') await S.abrirProyecto(x.project_id);
          global.JarvisIrATerminal?.(x.project_id, x.id);
        }) });
    });

    // Acciones: [title, icon, shortcut, what it does, other words for it, only if…]
    const D = global.JarvisDock;
    const enProyecto = async () => { if (S?.modo?.() === 'agente') await S.abrirProyecto(); };
    const panel = (tab) => async () => { await enProyecto(); D?.setTab?.(tab); };
    const claro = global.JarvisThemes?.modoEfectivo?.() === 'light';
    const hay = !!_proyectoActual();
    const T = global.TerminalLayout;
    [
      ['Nueva terminal', 'plus', 'Ctrl \\', async () => { await enProyecto(); global.JarvisNuevoAgente?.(); }, 'abrir claude codex gemini shell consola new terminal'],
      ['Nuevo agente', 'plus', '', () => global.JarvisAgentes?.nuevo?.(), 'crear asistente bot new agent'],
      ['Nuevo proyecto', SVG.folder, 'Ctrl T', () => global.abrirLauncher?.(), 'abrir carpeta github clonar new project open folder'],
      ['Publicar los cambios', SVG.review, '', () => global.JarvisPublicar.abrir(), 'commit push pull request pr subir git publish ship', !!global.JarvisPublicar?.abrir],
      ['Ejecutar el proyecto', 'play', '', () => global.JarvisServicios.abrir(), 'servidor servicios dev server npm run localhost start', !!global.JarvisServicios?.abrir],
      ['Ver los cambios', SVG.review, '', panel('review'), 'git diff revisar commit changes', hay],
      ['Hablar con Jarvis', 'sparkle', 'Ctrl J', panel('jarvis'), 'chat pedir ask', hay],
      ['Abrir el navegador', 'globe', '', panel('preview'), 'web preview localhost ver la página browser', hay],
      ['Ir a un archivo…', 'file', 'Ctrl Shift P', () => setTimeout(() => abrir('/'), 0), 'buscar archivo open file', hay],
      ['Abrir archivos y editor', 'edit', 'Ctrl E', async () => { await enProyecto(); global.JarvisAbrirEditor?.(); }, 'código code editor files', hay],
      ['Ver la Bandeja', 'message', '', () => global.JarvisSidebar?.abrir?.(), 'avisos preguntas pendientes inbox'],
      [global.JarvisVista?.enFoco?.() ? 'Ver todas las terminales' : 'Ver una terminal en grande', 'maximize', 'Ctrl Shift F', async () => { await enProyecto(); global.JarvisVista?.alternar?.(); }, 'mosaico foco maximizar pantalla completa focus', hay && !!global.JarvisVista],
      ['Elegir la disposición de las terminales', SVG.grilla, '', async () => { await enProyecto(); T?.abrirDisposicion?.(document.getElementById('jw-layout-btn')); }, 'layout mosaico columnas grilla tamaño', hay && !!T?.abrirDisposicion],
      ['Reacomodar las terminales', 'refresh', '', async () => { await enProyecto(); global.JarvisDisposicion?.redistribuir?.(); }, 'redistribuir ordenar layout reset', hay && !!global.JarvisDisposicion],
      ['Ir del proyecto al último agente, y volver', SVG.toggle, 'Ctrl .', () => S?.alternar?.(), 'cambiar vista switch'],
      ['Mostrar u ocultar el panel derecho', SVG.panel, 'Ctrl P', () => D?.toggle?.(), 'dock panel'],
      ['Mostrar u ocultar la barra lateral', SVG.sidebar, 'Ctrl B', () => global.toggleStrip?.(), 'sidebar'],
      [claro ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro', SVG.moon, '', () => global.JarvisThemes?.aplicar?.({ modo: claro ? 'dark' : 'light' }), 'tema apariencia noche theme dark light mode'],
      ['Buscar actualizaciones', 'download', '', () => global.JarvisUpdater?.buscarYAvisar?.(), 'versión nueva update version', !!global.JarvisUpdater?.buscarYAvisar],
    ].forEach(([titulo, icono, kb, fn, extra, si = true]) => {
      if (si) out.push({ grupo: 'Acciones', titulo: t(titulo), icono: icono.startsWith('<') ? icono : ico(icono), kbd: kb ? kbd(kb) : '', buscar: `${titulo} ${extra}`, accion: ir(fn) });
    });

    // Configuración: its sections, and each setting once you type
    const C = global.JarvisSettingsSecciones;
    (C ? C.buscables(t) : []).forEach((f) => out.push({
      grupo: 'Configuración', titulo: f.titulo, meta: f.meta || '', buscar: f.buscar, soloBuscando: !!f.fila,
      icono: ico(C.SECCIONES.find((x) => x.id === f.sec).icon), accion: ir(() => global.JarvisSettings?.open?.(f.sec, f.fila)),
    }));
    return out;
  }

  // Files of the current project (lazy, per open) for «/…»
  let _archivos = null, _archivosPid = null, _archivosP = null;
  function _cargarArchivos() {
    const pid = _proyectoActual();
    if (!pid) return Promise.resolve([]);
    if (_archivos && _archivosPid === pid) return Promise.resolve(_archivos);
    if (_archivosP) return _archivosP;
    _archivosP = fetch(`/api/projects/${encodeURIComponent(pid)}/files/tree`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { _archivos = global.JarvisAbrirRapido?.aplanar?.(d?.children) || []; _archivosPid = pid; return _archivos; })
      .catch(() => [])
      .finally(() => { _archivosP = null; });
    return _archivosP;
  }

  let _scrim = null, _input = null, _lista = null, _filas = [], _sel = 0, _prevFoco = null, _todos = [];

  function _filasArchivos(q, max = 40) {
    const F = global.JarvisAbrirRapido;
    if (!_archivos || !F) return [];
    const res = q ? F.filtrar(q, _archivos, max) : _archivos.slice(0, 40).map((a) => Object.assign({}, a, { posiciones: [] }));
    return res.map((a) => ({
      grupo: 'Archivos', titulo: a.name, meta: a.path === a.name ? '' : a.path.slice(0, -a.name.length - 1), icono: ico('file'), score: 1, pos: [],
      accion: () => { cerrar(); global.JarvisAbrirArchivo?.(a.path); },
    }));
  }

  function _pintar() {
    if (!_lista) return;
    const q = _input.value;
    const qa = consultaArchivos(q);
    // Without «/», the files whose NAME has what you typed come along too.
    const nq = normalizar(q).trim();
    const filas = qa !== null ? _filasArchivos(qa) : rankear(_todos, q)
      .concat(nq.length > 1 ? _filasArchivos(q.trim(), 200).filter((f) => normalizar(f.titulo).includes(nq)).slice(0, 5) : []);
    _filas = filas;
    if (_sel >= filas.length) _sel = 0;
    if (!filas.length) {
      const msg = qa !== null
        ? (_archivos ? t('Sin archivos para «{x}»').replace('{x}', qa) : t('Cargando…'))
        : t('Sin resultados para «{x}»').replace('{x}', q.trim());
      _lista.innerHTML = `<div class="pal-vacio" data-i18n-skip>${esc(msg)}</div>`;
      return;
    }
    let i = 0;
    _lista.innerHTML = agrupar(filas, GRUPOS).map((g) => `<div class="pal-group">${esc(t(g.grupo))}</div>` + g.items.map((f) => {
      const k = i++;
      return `<button class="pal-row" type="button" role="option" data-i="${k}" aria-selected="${k === _sel}" tabindex="-1">
        <span class="pal-ic">${f.icono || ''}</span>
        <span class="pal-t" data-i18n-skip>${resaltar(f.titulo, f.pos)}</span>
        ${f.meta ? `<span class="pal-m" data-i18n-skip>${esc(f.meta)}</span>` : ''}
        ${f.kbd ? `<span class="kbd" data-i18n-skip>${esc(f.kbd)}</span>` : ''}
      </button>`;
    }).join('')).join('');
    // agrupar() may reorder groups: rebuild _filas in DOM order so ↑/↓ follow the screen
    const orden = [];
    agrupar(filas, GRUPOS).forEach((g) => orden.push(...g.items));
    _filas = orden;
    _lista.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }

  function _seleccionar(i) {
    _sel = i;
    _lista.querySelectorAll('.pal-row').forEach((r) => r.setAttribute('aria-selected', String(+r.dataset.i === i)));
    _lista.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }

  function abrir(inicial) {
    if (_scrim) { if (inicial != null) { _input.value = inicial; _sel = 0; _pintar(); } _input.focus(); return; }
    _prevFoco = document.activeElement;
    _todos = _items();
    _scrim = document.createElement('div');
    _scrim.className = 'pal-scrim';
    _scrim.innerHTML = `<div class="pal" role="dialog" aria-modal="true" aria-label="${esc(t('Buscar'))}">
        <div class="pal-in">${SVG.search}<input type="text" spellcheck="false" autocomplete="off" role="combobox" aria-expanded="true"
          placeholder="${esc(t('Buscá o escribí qué querés hacer…'))}"></div>
        <div class="pal-list" role="listbox"></div>
        <div class="pal-foot"><span><span class="kbd">↑↓</span>${esc(t('navegar'))}</span><span><span class="kbd">↵</span>${esc(t('abrir'))}</span><span><span class="kbd">/</span>${esc(t('solo archivos'))}</span><span><span class="kbd">Esc</span>${esc(t('cerrar'))}</span></div>
      </div>`;
    document.body.appendChild(_scrim);
    _input = _scrim.querySelector('input');
    _lista = _scrim.querySelector('.pal-list');
    _input.value = inicial || '';
    _sel = 0;
    _input.addEventListener('input', () => {
      _sel = 0;
      if (_input.value.trim().length > 1 || consultaArchivos(_input.value) !== null) _cargarArchivos().then((f) => { if (_scrim && f.length) _pintar(); });
      _pintar();
    });
    _input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); _seleccionar(mover(_sel, e.key === 'ArrowDown' ? 1 : -1, _filas.length)); return; }
      if (e.key === 'Enter') { e.preventDefault(); _filas[_sel]?.accion?.(); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); }
    });
    _lista.addEventListener('mousemove', (e) => {
      const r = e.target.closest('.pal-row');
      if (r && +r.dataset.i !== _sel) _seleccionar(+r.dataset.i);
    });
    _lista.addEventListener('click', (e) => {
      const r = e.target.closest('.pal-row');
      if (r) _filas[+r.dataset.i]?.accion?.();
    });
    _scrim.addEventListener('pointerdown', (e) => { if (e.target === _scrim) cerrar(); });
    if (consultaArchivos(_input.value) !== null) _cargarArchivos().then(() => { if (_scrim) _pintar(); });
    _pintar();
    _input.focus();
    _input.setSelectionRange(_input.value.length, _input.value.length);
  }

  function cerrar() {
    if (!_scrim) return;
    _scrim.remove();
    _scrim = _input = _lista = null;
    _filas = []; _todos = [];
    _archivos = null;   // the tree changes: re-read on the next «/»
    const f = _prevFoco; _prevFoco = null;
    try { if (f && f.isConnected) f.focus({ preventScroll: true }); } catch (_) { /* foco perdido */ }
  }

  global.JarvisPaleta = { _pure: pure, abrir, cerrar, abierta: () => !!_scrim };
})(typeof window !== 'undefined' ? window : globalThis);
