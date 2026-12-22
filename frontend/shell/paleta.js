// JARVIS — window.JarvisPaleta: the search (Ctrl+K). It opens where the field of the title
// bar is and finds terminals, projects, agents, actions, files and settings. Before typing
// it shows the few likely things. It offers only what can work right now and never anything
// that destroys; what it doesn't find can be asked to a new terminal. `abrir({archivos: true})`
// (Ctrl+P, or typing «/» first) looks only for files.
// Ranking is pure (tests in shell/__tests__/paleta.test.js; Settings uses it too); the
// sources are the public surfaces of the other modules, read when it opens.
(function (global) {
  'use strict';

  // ── Pure ───────────────────────────────────────────────────────────
  function normalizar(s) {
    return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }
  const SEP = ' /-_.·:';
  const DIFUSO_MAX = 200;      // the best a scattered match can score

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
    if (huecos > pos.length * 1.5) return null;
    return { s: Math.max(1, DIFUSO_MAX - huecos * 4 - pos[0]), pos };
  }

  /** Items {grupo, titulo, buscar?} ranked for q. Without q: the ones marked `inicio`, in
   *  the order given, `porGrupo` per group. With q: a match in the title weighs more than
   *  one in the other words; best first, ties keep the order. */
  function rankear(items, q, opts = {}) {
    const max = opts.max || 60;
    const porGrupo = opts.porGrupo || 5;
    const lista = Array.isArray(items) ? items : [];
    if (!normalizar(q).trim()) {
      const cuenta = {};
      return lista.filter((it) => {
        if (!it.inicio) return false;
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
    // The letters are there as written: the ones that only have them scattered are noise.
    const exactas = out.filter((it) => it.score > DIFUSO_MAX);
    return (exactas.length ? exactas : out).slice(0, max);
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

  /** Is what was typed a request rather than a search? «agregá un carrito» is; «carrito» isn't. */
  const esPedido = (q) => String(q || '').trim().split(/\s+/).length >= 3;

  const GRUPOS = ['Terminales', 'Acciones', 'Proyectos', 'Agentes', 'Archivos', 'Ajustes'];
  const pure = { normalizar, puntaje, rankear, agrupar, mover, resaltar, esPedido, GRUPOS };
  global.JarvisPaletaPure = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  // ── What can be found ──────────────────────────────────────────────
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const ico = (n) => global.icon(n, 16);
  const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const SVG = {
    cambios: svg('<circle cx="18" cy="18" r="2.5"/><circle cx="6" cy="6" r="2.5"/><path d="M13 6h3a2 2 0 0 1 2 2v7.5M6 8.5V21"/>'),
    grilla: svg('<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>'),
    panel: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>'),
    lista: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>'),
    luna: svg('<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>'),
  };

  function _items() {
    const out = [];
    const S = global.JarvisShell, D = global.JarvisDock, E = global.JarvisEstados, V = global.JarvisVista;
    const pid = S?.proyecto?.() ?? null, hay = pid != null, aqui = String(pid);

    // Terminals of every project: the ones that need you, then the ones of this project.
    const NT = global.JarvisNombreTerminal;
    const peso = (f) => (E._pure.URGENCIA[f.marca] || 0) * (f.marca === 'trabajando' ? 0 : 10) + (String(f.project_id) === aqui ? 1 : 0);
    E.filas().filter((f) => !f.servicio).sort((a, b) => peso(b) - peso(a)).forEach((f) => {
      const n = NT.partes({ nombre: f.nombre, titulo: f.titulo, tarea: f.tarea?.texto });
      const donde = String(f.project_id) === aqui ? '' : f.proyecto || '';
      out.push({ grupo: 'Terminales', inicio: true, titulo: n.principal, marca: E.palabra(f.marca), estado: f.marca, meta: donde || n.detalle,
        buscar: `${n.detalle} ${f.proyecto || ''} ${f.tipo_ia || ''}`, icono: global.cliLogo(f.tipo_ia, 16),
        accion: () => global.JarvisIrATerminal(f.project_id, f.id) });
    });

    const P = global.JarvisPublicar, cambios = P?.estado?.()?.n || 0, R = global.JarvisServicios;
    const enProyecto = (fn) => async () => { if (S.modo() === 'agente') await S.abrirProyecto(); fn(); };
    const pestana = (tab) => enProyecto(() => D?.open?.(tab));
    const claro = global.JarvisThemes?.modoEfectivo?.() === 'light';
    const accion = (titulo, icono, fn, { kbd = '', mas = '', si = true, inicio = false } = {}) => {
      if (si) out.push({ grupo: 'Acciones', inicio, titulo: t(titulo), icono: icono.startsWith('<') ? icono : ico(icono), kbd, buscar: `${titulo} ${mas}`, accion: fn });
    };
    accion('Nueva terminal', 'plus', () => global.JarvisNuevoAgente(), { kbd: 'Ctrl \\', si: hay, inicio: true, mas: 'abrir claude codex consola shell new terminal' });
    accion('Ir a un archivo', 'file', () => abrir({ archivos: true }), { kbd: 'Ctrl P', si: hay, inicio: true, mas: 'abrir buscar open file' });
    accion('Ver los cambios', SVG.cambios, pestana('review'), { si: hay, inicio: cambios > 0, mas: 'git diff revisar changes review' });
    accion('Ejecutar el proyecto', 'play', enProyecto(() => R.ejecutarPrincipal()), { si: hay && !!R?.principal?.(), inicio: true, mas: 'servidor dev server npm run localhost start run' });
    if (hay) (R?._pure?.abribles(R.lista()) || []).forEach((x) => accion(t('Abrir {x}').replace('{x}', `localhost:${x.puerto}`), 'globe', enProyecto(() => R.abrirEnNavegador(x.url)), { inicio: true, mas: `${x.nombre} página ver web open` }));
    accion('Abrir proyecto', 'folder', () => global.JarvisProyectoNuevo.abrir(), { kbd: 'Ctrl Shift O', inicio: !hay, mas: 'nuevo carpeta github clonar new project open folder' });
    accion('Guardar los cambios', SVG.cambios, enProyecto(() => P.abrir()), { si: hay && cambios > 0, mas: 'publicar commit push pull request pr subir git save publish ship' });
    accion('Hablar con Jarvis', 'sparkle', pestana('jarvis'), { kbd: 'Ctrl Shift J', si: hay, mas: 'chat pedir ask' });
    accion('Abrir el navegador', 'globe', pestana('preview'), { si: hay, mas: 'web preview localhost página browser' });
    accion('Ver los archivos', 'folder', pestana('files'), { si: hay, mas: 'árbol código code files' });
    accion('Memoria del proyecto', 'file', () => global.JarvisMemory.abrir(), { si: hay && !!global.JarvisMemory?.abrir, mas: 'notas aprendido memory notes' });
    accion(V?.enFoco?.() ? 'Ver todas las terminales' : 'Ver una terminal en grande', SVG.grilla, enProyecto(() => V.alternar()),
      { kbd: 'Ctrl Shift F', si: hay && global.terminalesXterm?.size > 1, mas: 'maximizar mosaico foco una todas focus grid' });
    accion('Crear agente', 'plus', () => global.JarvisAgentes?.nuevo?.(), { mas: 'nuevo asistente bot new agent' });
    accion('Mostrar u ocultar el panel', SVG.panel, () => D?.toggle?.(), { kbd: 'Ctrl Shift E', si: hay, mas: 'dock panel derecho' });
    accion('Plegar o desplegar la lista', SVG.lista, () => global.JarvisPlegado.alternar(), { kbd: 'Ctrl Shift B', mas: 'barra lateral sidebar' });
    accion(claro ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro', SVG.luna, () => global.JarvisThemes?.aplicar?.({ modo: claro ? 'dark' : 'light' }), { mas: 'tema apariencia noche theme dark light mode' });
    accion('Buscar actualizaciones', 'download', () => global.JarvisUpdater?.buscarYAvisar?.(), { mas: 'versión nueva update version' });
    if (hay) (P?.opciones?.() || []).forEach((o) => { if (o?.label && o.onSelect && !o.disabled) out.push({ grupo: 'Acciones', titulo: o.label, meta: 'GitHub', icono: ico(o.icon || 'external-link'), buscar: 'github', accion: o.onSelect }); });

    global.JarvisLista.todos().forEach((p, i) => {
      if (String(p.id) === aqui && S.modo() !== 'agente') return;
      out.push({ grupo: 'Proyectos', inicio: p.seccion !== 'archived', titulo: p.nombre, meta: p.seccion === 'archived' ? t('Archivado') : '', buscar: `${p.branch || ''} ${p.ruta || ''}`,
        icono: ico('folder'), kbd: p.seccion !== 'archived' && i < 9 ? `Ctrl ${i + 1}` : '', accion: () => S.abrirProyecto(p.id) });
    });
    (global.JarvisSidebar?.bots?.() || []).forEach((a) => out.push({ grupo: 'Agentes', titulo: a.nombre, buscar: a.instrucciones || '',
      icono: global.JarvisAgentesAvatar?.svg?.(a, { size: 16 }) || ico('message'), accion: () => S.abrirAgente(a.id) }));

    out.push({ grupo: 'Ajustes', titulo: t('Ajustes'), buscar: 'configuración preferencias opciones settings', icono: ico('settings'), kbd: 'Ctrl ,',
      accion: () => global.JarvisSettings?.open?.() });
    const C = global.JarvisSettingsSecciones;
    (C ? C.buscables(t) : []).forEach((f) => out.push({ grupo: 'Ajustes', titulo: f.titulo, meta: f.meta || '', buscar: f.buscar,
      icono: ico(C.SECCIONES.find((x) => x.id === f.sec)?.icon || 'sliders'), accion: () => global.JarvisSettings?.open?.(f.sec, f.fila) }));
    return out;
  }

  // Files of the open project, read once per opening.
  let _archivos = null, _pedido = null;
  function _leerArchivos() {
    const pid = global.JarvisShell?.proyecto?.();
    if (_archivos || pid == null) return Promise.resolve();
    _pedido = _pedido || fetch(`/api/projects/${encodeURIComponent(pid)}/files/tree`).then((r) => (r.ok ? r.json() : null))
      .then((d) => { _archivos = global.JarvisAbrirRapido.aplanar(d?.children); }).catch(() => { _archivos = []; }).finally(() => { _pedido = null; });
    return _pedido;
  }
  function _filasArchivos(q, max) {
    const F = global.JarvisAbrirRapido;
    return (q ? F.filtrar(q, _archivos || [], max) : (_archivos || []).slice(0, max)).map((a) => ({ grupo: 'Archivos', titulo: a.name,
      meta: a.path === a.name ? '' : a.path.slice(0, -a.name.length - 1), icono: ico('file'), score: 1, pos: [], accion: () => global.JarvisAbrirArchivo?.(a.path) }));
  }

  // ── On screen ──────────────────────────────────────────────────────
  let _el = null, _input = null, _lista = null, _filas = [], _sel = 0, _foco = null, _todos = [], _soloArchivos = false;

  function _buscar(q) {
    if (_soloArchivos) return _filasArchivos(q, 40);
    const nq = normalizar(q);
    const filas = rankear(_todos, q);
    if (nq.length > 1) filas.push(..._filasArchivos(q, 200).filter((f) => normalizar(f.titulo).includes(nq)).slice(0, 5));
    if (nq && global.JarvisShell?.proyecto?.() != null && (!filas.length || esPedido(q))) {
      filas.push({ grupo: '', titulo: t('Pedírselo a una terminal nueva'), meta: q, icono: ico('plus'), score: 1, pos: [], accion: () => global.JarvisNuevoAgente({ tarea: q }) });
    }
    return filas;
  }

  function _pintar() {
    if (!_el) return;
    const q = _input.value.trim();
    const grupos = agrupar(_buscar(q), GRUPOS);
    _filas = grupos.flatMap((g) => g.items);              // ↑ ↓ follow the screen
    if (_sel >= _filas.length) _sel = 0;
    if (!_filas.length) {
      const nada = _soloArchivos && !_archivos ? t('Cargando…') : t('Sin resultados para «{x}»').replace('{x}', () => q);
      _lista.innerHTML = `<div class="pal-vacio">${esc(nada)}</div>`;
      _input.removeAttribute('aria-activedescendant');
      return;
    }
    let i = 0;
    _lista.innerHTML = grupos.map((g) => (g.grupo ? `<div class="pal-group">${esc(t(g.grupo))}</div>` : '') + g.items.map((f) => {
      const k = i++;
      return `<button class="pal-row" type="button" role="option" id="pal-${k}" data-i="${k}" aria-selected="${k === _sel}" tabindex="-1">
        <span class="pal-ic">${f.icono || ''}</span><span class="pal-t">${resaltar(f.titulo, f.pos)}</span>
        <span class="pal-m">${esc(f.meta || '')}</span>${f.marca ? `<span class="pal-marca" data-estado="${f.estado}">${esc(f.marca)}</span>` : ''}${f.kbd ? `<span class="kbd">${esc(global.ui.kbd(f.kbd))}</span>` : ''}
      </button>`;
    }).join('')).join('');
    _seleccionar(_sel);
  }
  function _seleccionar(i) {
    _sel = i;
    _lista.querySelectorAll('.pal-row').forEach((r) => r.setAttribute('aria-selected', String(+r.dataset.i === i)));
    _lista.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    _input.setAttribute('aria-activedescendant', `pal-${i}`);
  }
  function _elegir(i) {
    const f = _filas[i];
    if (!f) return;
    cerrar();
    f.accion();
  }

  /** Over the field of the title bar, centred on it and inside the window. */
  function _ubicar() {
    const campo = document.getElementById('jw-buscar')?.getBoundingClientRect(), caja = _el.querySelector('.pal');
    const z = global.JarvisEscala?.zoom?.() || 1, ancho = innerWidth / z, w = caja.offsetWidth;
    const centro = campo ? (campo.left + campo.width / 2) / z : ancho / 2;
    caja.style.left = `${Math.max(8, Math.min(centro - w / 2, ancho - w - 8))}px`;
  }

  function _modo(archivos) {
    _soloArchivos = archivos;
    _input.placeholder = t(archivos ? 'Nombre del archivo…' : 'Buscá o escribí qué querés hacer…');
    _sel = 0;
    if (archivos) _leerArchivos().then(_pintar);
  }

  function abrir({ archivos = false } = {}) {
    if (_el) { _input.value = ''; _modo(archivos); _pintar(); _input.focus(); return; }
    _foco = document.activeElement;
    _todos = _items();
    _el = document.createElement('div');
    _el.className = 'pal-scrim';
    _el.dataset.i18nSkip = '';
    _el.innerHTML = `<div class="pal" role="dialog" aria-modal="true" aria-label="${esc(t('Buscar'))}">
        <div class="pal-in">${ico('search')}<input type="text" spellcheck="false" autocomplete="off" role="combobox" aria-expanded="true" aria-controls="pal-lista"></div>
        <div class="pal-list" id="pal-lista" role="listbox"></div></div>`;
    document.body.appendChild(_el);
    _input = _el.querySelector('input');
    _lista = _el.querySelector('.pal-list');
    _input.addEventListener('input', () => {
      if (!_soloArchivos && _input.value === '/') { _input.value = ''; _modo(true); }
      _sel = 0;
      if (_input.value.trim().length > 1) _leerArchivos().then(_pintar);
      _pintar();
    });
    _input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (_filas.length) _seleccionar(mover(_sel, e.key === 'ArrowDown' ? 1 : -1, _filas.length)); }
      else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); _elegir(_sel); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); }
      else if (e.key === 'Backspace' && _soloArchivos && !_input.value) { _modo(false); _pintar(); }
      else if (e.key === 'Tab') e.preventDefault();
    });
    _lista.addEventListener('mousemove', (e) => { const r = e.target.closest('.pal-row'); if (r && +r.dataset.i !== _sel) _seleccionar(+r.dataset.i); });
    _lista.addEventListener('click', (e) => { const r = e.target.closest('.pal-row'); if (r) _elegir(+r.dataset.i); });
    _el.addEventListener('pointerdown', (e) => { if (e.target === _el) { e.preventDefault(); cerrar(); } });
    global.addEventListener('resize', _ubicar);
    _modo(archivos);
    _ubicar();
    _pintar();
    _input.focus();
  }

  function cerrar() {
    if (!_el) return;
    global.removeEventListener('resize', _ubicar);
    _el.remove();
    _el = _input = _lista = _archivos = null;
    _filas = _todos = [];
    if (_foco?.isConnected) _foco.focus({ preventScroll: true });
    _foco = null;
  }

  global.JarvisPaleta = { _pure: pure, abrir, cerrar, abierta: () => !!_el };
})(typeof window !== 'undefined' ? window : globalThis);
