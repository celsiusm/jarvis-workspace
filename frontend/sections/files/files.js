// JARVIS — window.JarvisArchivos: la pestaña «Archivos» del panel derecho.
// Árbol del proyecto con lo que cambió (M/A/D por archivo, punto en la carpeta
// que tiene cambios), filtro, «Cambios» (solo lo modificado), crear / subir /
// eliminar y un pie «N archivos con cambios · Revisar →». Tocás un archivo y se
// abre en el editor, que se acomoda pegado a la izquierda de este panel.
// Por debajo de 240 px pasa a modo compacto (acciones en «⋯», chips de ícono).
// Datos: /files/tree (cache del shell) + /files/git-status (cada 4 s, solo
// mientras se ve). Las acciones las pone el shell (window.JarvisArchivosHost).
(function (global) {
  'use strict';

  // ── Lógica pura ───────────────────────────────────────────────────
  // Código de git (projects_files._mapear_xy) → marca a mostrar.
  const _MARCAS = {
    M: { letra: 'M', cls: 'm' }, R: { letra: 'R', cls: 'm' },
    A: { letra: 'A', cls: 'a' }, C: { letra: 'A', cls: 'a' }, U: { letra: 'A', cls: 'a' },
    D: { letra: 'D', cls: 'd' },
  };
  function marcaDe(code) { return _MARCAS[code] || null; }

  /** Carpetas que contienen algún cambio (todas las ancestras de cada archivo). */
  function carpetasConCambios(files) {
    const out = new Set();
    for (const p of Object.keys(files || {})) {
      const partes = p.split('/');
      for (let i = 1; i < partes.length; i++) out.add(partes.slice(0, i).join('/'));
    }
    return out;
  }
  function contarCambios(files) { return Object.keys(files || {}).length; }

  const _orden = (a, b) => (a.type === b.type ? a.name.toLowerCase().localeCompare(b.name.toLowerCase()) : (a.type === 'dir' ? -1 : 1));
  /** Copia del árbol con los archivos BORRADOS (D) agregados donde estaban, para
   *  que «Cambios» los muestre aunque ya no existan en disco. */
  function conBorrados(nodes, files) {
    const copia = (ns) => (ns || []).map((n) => (n.type === 'dir' ? { ...n, children: copia(n.children) } : { ...n }));
    const raiz = copia(nodes);
    for (const [path, code] of Object.entries(files || {})) {
      if (code !== 'D') continue;
      const partes = path.split('/');
      let nivel = raiz;
      for (let i = 0; i < partes.length - 1; i++) {
        const rel = partes.slice(0, i + 1).join('/');
        let d = nivel.find((n) => n.type === 'dir' && n.name === partes[i]);
        if (!d) { d = { name: partes[i], path: rel, type: 'dir', children: [] }; nivel.push(d); nivel.sort(_orden); }
        nivel = d.children || (d.children = []);
      }
      const nombre = partes[partes.length - 1];
      if (!nivel.some((n) => n.name === nombre)) { nivel.push({ name: nombre, path, type: 'file', borrado: true }); nivel.sort(_orden); }
    }
    return raiz;
  }

  /** Filas visibles del árbol, aplanadas: [{path, name, tipo, depth, abierta,
   *  marca, cambios (carpeta con cambios), borrado}]. Con filtro o «Cambios»
   *  quedan solo las coincidencias y sus carpetas, todas abiertas. */
  function filas(nodes, opts) {
    const o = opts || {};
    const files = o.files || {};
    const q = String(o.filtro || '').trim().toLowerCase();
    const filtrando = !!q || !!o.soloCambios;
    const abiertas = o.abiertas || new Set();
    const conCambios = carpetasConCambios(files);
    const pasa = (n) => (!q || n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q))
      && (!o.soloCambios || !!files[n.path]);
    const memo = new Map();
    const tieneAlgo = (n) => {
      if (n.type !== 'dir') return pasa(n);
      if (memo.has(n.path)) return memo.get(n.path);
      const r = (n.children || []).some(tieneAlgo);
      memo.set(n.path, r);
      return r;
    };
    const out = [];
    const recorrer = (ns, depth) => {
      for (const n of ns || []) {
        if (filtrando && !tieneAlgo(n)) continue;
        if (n.type === 'dir') {
          const abierta = filtrando || abiertas.has(n.path);
          out.push({ path: n.path, name: n.name, tipo: 'dir', depth, abierta, marca: null, cambios: conCambios.has(n.path), borrado: false });
          if (abierta) recorrer(n.children, depth + 1);
        } else {
          out.push({ path: n.path, name: n.name, tipo: 'file', depth, abierta: false, marca: marcaDe(files[n.path]), cambios: false, borrado: !!n.borrado });
        }
      }
    };
    recorrer(nodes, 0);
    return out;
  }

  /** Carpetas a abrir para que `path` quede a la vista. */
  function ancestros(path) {
    const partes = String(path || '').split('/');
    const out = [];
    for (let i = 1; i < partes.length; i++) out.push(partes.slice(0, i).join('/'));
    return out;
  }

  const pure = { marcaDe, carpetasConCambios, contarCambios, conBorrados, filas, ancestros };
  global.JarvisArchivosPure = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  // ── Motor DOM ─────────────────────────────────────────────────────
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const H = () => global.JarvisArchivosHost || {};
  const COMPACTO = 240;
  const IC = {
    chev: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    dir: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" opacity=".85"/></svg>',
    file: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3v5h5"/></svg>',
    nf: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3v5h5M12 11v6M9 14h6"/></svg>',
    nd: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/><path d="M12 10.5v5M9.5 13h5"/></svg>',
    up: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5M5 20h14"/></svg>',
    re: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.3-5.6L20 9M20 4v5h-5"/></svg>',
    mas: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>',
    lupa: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>',
    cambios: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="6" cy="6" r="2.3"/><circle cx="18" cy="18" r="2.3"/><path d="M6 8.3V15a3 3 0 0 0 3 3h6.7"/></svg>',
    tacho: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 6.5h17M9.5 6V4.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V6M6 6.5l1 13a1 1 0 0 0 1 .9h8a1 1 0 0 0 1-.9l1-13"/></svg>',
  };
  // Tono del ícono por extensión (solo matiz; la luminancia la da el tema).
  const _TONO = { js: 85, mjs: 85, ts: 230, tsx: 230, jsx: 85, py: 240, md: 260, html: 30, htm: 30, css: 200, scss: 200, json: 60, sh: 140, yml: 330, yaml: 330 };

  let _el = null, _pid = null, _arbol = null, _git = { git: false, branch: null, files: {} };
  let _filtro = '', _soloCambios = false, _sel = null, _nuevo = null, _pollT = null, _menu = null;
  const _abiertas = new Map();      // pid → Set de carpetas abiertas
  const _sucios = new Set();        // paths con cambios sin guardar en el editor
  const _abiertasDe = () => { const k = String(_pid); if (!_abiertas.has(k)) _abiertas.set(k, new Set()); return _abiertas.get(k); };
  const _pane = () => document.getElementById('jw-pane-files');
  const _visible = () => { const p = _pane(); return !!p && !p.hidden && !document.hidden; };
  const _pidActual = () => new URLSearchParams(location.search).get('id');

  function _armar() {
    const pane = _pane();
    if (!pane || _el) return;
    _el = document.createElement('div');
    _el.className = 'fx';
    _el.innerHTML = `
      <div class="fx-head">
        <span class="fx-t"><b class="fx-proy" data-i18n-skip></b><small class="fx-sub" data-i18n-skip></small></span>
        <span class="fx-acts">
          <button type="button" data-fx="nuevo-archivo" title="${esc(t('Nuevo archivo'))}" aria-label="${esc(t('Nuevo archivo'))}">${IC.nf}</button>
          <button type="button" data-fx="nueva-carpeta" title="${esc(t('Nueva carpeta'))}" aria-label="${esc(t('Nueva carpeta'))}">${IC.nd}</button>
          <button type="button" data-fx="subir" title="${esc(t('Subir archivos, carpeta o ZIP'))}" aria-label="${esc(t('Subir archivos, carpeta o ZIP'))}">${IC.up}</button>
          <button type="button" data-fx="refrescar" title="${esc(t('Refrescar'))}" aria-label="${esc(t('Refrescar'))}">${IC.re}</button>
          <button type="button" class="fx-mas" data-fx="mas" title="${esc(t('Más acciones'))}" aria-label="${esc(t('Más acciones'))}">${IC.mas}</button>
        </span>
      </div>
      <div class="fx-bar">
        <label class="fx-filtro">${IC.lupa}<input type="text" placeholder="${esc(t('Filtrar archivos'))}" autocomplete="off" spellcheck="false" aria-label="${esc(t('Filtrar archivos'))}"></label>
        <button type="button" class="fx-chip" data-fx="cambios" aria-pressed="false" title="${esc(t('Ver solo lo que cambió'))}">${IC.cambios}<span>${esc(t('Cambios'))}</span></button>
      </div>
      <div class="fx-tree" role="tree" data-i18n-skip></div>
      <div class="fx-foot"><span class="fx-fl"></span><span class="fx-fc"></span><button type="button" data-fx="revisar">${esc(t('Revisar'))} →</button></div>`;
    pane.appendChild(_el);
    const tree = _el.querySelector('.fx-tree');
    _el.addEventListener('click', _onClick);
    tree.addEventListener('contextmenu', (e) => {
      const r = e.target.closest('.fx-r.file');
      if (!r || !/\.zip$/i.test(r.dataset.name || '')) return;
      e.preventDefault();
      H().menuZip?.(e.clientX, e.clientY, r.dataset.path, r.dataset.name);
    });
    tree.addEventListener('keydown', _onTecla);
    const inp = _el.querySelector('.fx-filtro input');
    let deb = 0;
    inp.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(() => { _filtro = inp.value; _pintar(); }, 90); });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Escape') { inp.value = ''; _filtro = ''; _pintar(); inp.blur(); } });
    H().cablearDrop?.(tree);
    // Modo compacto por ANCHO del panel (no del viewport).
    if (global.ResizeObserver) new ResizeObserver(() => _el.classList.toggle('compacto', _el.clientWidth > 0 && _el.clientWidth < COMPACTO)).observe(_el);
    // El editor avisa qué archivo muestra y cuáles quedaron sin guardar.
    global.addEventListener('jarvis:editor', (e) => {
      const d = e.detail || {};
      if (d.tipo === 'activo') { _sel = d.path || null; if (_sel) _revelar(_sel); _pintar(); }
      else if (d.tipo === 'sucio') { if (d.sucio) _sucios.add(d.path); else _sucios.delete(d.path); _pintar(); }
    });
    global.addEventListener('jarvis:lang', () => { if (_el) { _el.remove(); _el = null; _armar(); _pintarTodo(); } });
  }

  function _revelar(path) {
    const ab = _abiertasDe();
    for (const a of ancestros(path)) ab.add(a);
  }

  // ── Render ───────────────────────────────────────────────────────
  function _pintarTodo() { _pintarCabeza(); _pintar(); }
  function _pintarCabeza() {
    if (!_el) return;
    const n = contarCambios(_git.files);
    _el.querySelector('.fx-proy').textContent = (_arbol && _arbol.name) || '';
    const sub = _el.querySelector('.fx-sub');
    sub.innerHTML = _git.git
      ? `${esc(_git.branch || 'HEAD')}${n ? ` · <em>${esc(t(n === 1 ? '1 cambio' : '{n} cambios').replace('{n}', n))}</em>` : ''}`
      : esc(t('Sin git'));
    const foot = _el.querySelector('.fx-foot');
    foot.hidden = !_git.git;
    _el.querySelector('.fx-fl').textContent = n ? t(n === 1 ? '1 archivo con cambios' : '{n} archivos con cambios').replace('{n}', n) : t('Sin cambios');
    _el.querySelector('.fx-fc').textContent = n ? t(n === 1 ? '1 cambio' : '{n} cambios').replace('{n}', n) : t('Sin cambios');
    foot.querySelector('[data-fx="revisar"]').hidden = !n;
    const chip = _el.querySelector('[data-fx="cambios"]');
    chip.setAttribute('aria-pressed', String(_soloCambios));
    chip.classList.toggle('on', _soloCambios);
    chip.disabled = !_git.git;
  }

  function _pintar() {
    if (!_el) return;
    const tree = _el.querySelector('.fx-tree');
    if (!_arbol) { tree.innerHTML = `<div class="fx-vacio">${esc(t('Cargando…'))}</div>`; return; }
    const protegido = !!_arbol.protegido, creados = new Set(_arbol.creados || []);
    const nodos = _soloCambios ? conBorrados(_arbol.children, _git.files) : (_arbol.children || []);
    const lista = filas(nodos, { abiertas: _abiertasDe(), filtro: _filtro, soloCambios: _soloCambios, files: _git.files });
    const html = [];
    if (_nuevo) {
      html.push(`<div class="fx-r fx-nuevo" style="padding-left:6px"><span class="fx-ic">${_nuevo === 'carpeta' ? IC.dir : IC.file}</span>
        <input class="fx-nuevo-in" type="text" spellcheck="false" autocomplete="off" placeholder="${esc(t(_nuevo === 'carpeta' ? 'nombre-carpeta' : 'nombre.ext'))}"></div>`);
    }
    for (const f of lista) {
      const pad = 4 + f.depth * 14 + (f.tipo === 'file' ? 12 : 0);
      const borrable = !f.borrado && (!protegido || creados.has(f.path));
      const del = borrable ? `<button type="button" class="fx-del" data-fx="eliminar" tabindex="-1" title="${esc(t(f.tipo === 'dir' ? 'Eliminar carpeta' : 'Eliminar archivo'))}" aria-label="${esc(t(f.tipo === 'dir' ? 'Eliminar carpeta' : 'Eliminar archivo'))}">${IC.tacho}</button>` : '';
      if (f.tipo === 'dir') {
        html.push(`<div class="fx-r dir${f.abierta ? '' : ' cerrada'}" role="treeitem" aria-expanded="${f.abierta}" tabindex="-1" data-path="${esc(f.path)}" data-name="${esc(f.name)}" data-tipo="dir" style="padding-left:${pad}px">
          <span class="fx-ch">${IC.chev}</span><span class="fx-ic">${IC.dir}</span><span class="fx-n">${esc(f.name)}</span>${f.cambios ? `<span class="fx-pt" title="${esc(t('Tiene cambios'))}"></span>` : ''}${del}</div>`);
      } else {
        const ext = (f.name.split('.').pop() || '').toLowerCase();
        const cls = ['fx-r', 'file', f.marca ? f.marca.cls === 'm' ? 'mod' : f.marca.cls === 'a' ? 'add' : 'del' : '', f.path === _sel ? 'sel' : '', _sucios.has(f.path) ? 'sucio' : ''].filter(Boolean).join(' ');
        html.push(`<div class="${cls}" role="treeitem" tabindex="-1" data-path="${esc(f.path)}" data-name="${esc(f.name)}" data-tipo="file"${f.borrado ? ' data-borrado="1"' : ''} style="padding-left:${pad}px;--fx-h:${_TONO[ext] ?? 260}">
          <span class="fx-ic fx-ic-f">${IC.file}</span><span class="fx-n">${esc(f.name)}</span>${f.marca ? `<span class="fx-g ${f.marca.cls}">${f.marca.letra}</span>` : ''}${del}</div>`);
      }
    }
    if (!lista.length && !_nuevo) {
      html.push(`<div class="fx-vacio">${esc(t(_soloCambios ? 'No hay cambios sin commitear.' : (_filtro ? 'Ningún archivo coincide.' : 'El proyecto no tiene archivos todavía.')))}</div>`);
    }
    tree.innerHTML = html.join('');
    const inp = tree.querySelector('.fx-nuevo-in');
    if (inp) {
      inp.focus();
      let hecho = false;
      const cancelar = () => { if (hecho) return; hecho = true; _nuevo = null; _pintar(); };
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); cancelar(); }
        else if (e.key === 'Enter') {
          e.preventDefault();
          const nombre = inp.value.trim();
          if (!nombre) { cancelar(); return; }
          hecho = true;
          const tipo = _nuevo === 'carpeta' ? 'folder' : 'file';
          _nuevo = null;
          Promise.resolve(H().crear?.(nombre, tipo)).finally(() => refrescar());
        }
      });
      inp.addEventListener('blur', () => setTimeout(cancelar, 120));
    }
  }

  // ── Acciones ─────────────────────────────────────────────────────
  function _onClick(e) {
    const b = e.target.closest('[data-fx]');
    if (b) {
      const a = b.dataset.fx;
      if (a === 'eliminar') {
        e.stopPropagation();
        const r = b.closest('.fx-r');
        H().eliminar?.(r.dataset.path, r.dataset.tipo, r.dataset.name);
        return;
      }
      if (a === 'nuevo-archivo' || a === 'nueva-carpeta') { _nuevo = a === 'nueva-carpeta' ? 'carpeta' : 'archivo'; _pintar(); return; }
      if (a === 'subir') { H().subir?.(b); return; }
      if (a === 'refrescar') { refrescar(true); return; }
      if (a === 'mas') { _abrirMenu(b); return; }
      if (a === 'cambios') { _soloCambios = !_soloCambios; _pintarTodo(); return; }
      if (a === 'revisar') { global.JarvisDock?.open?.('review'); return; }
      return;
    }
    const r = e.target.closest('.fx-r');
    if (!r || r.classList.contains('fx-nuevo')) return;
    _activar(r);
  }
  function _activar(r) {
    const path = r.dataset.path;
    if (r.dataset.tipo === 'dir') {
      if (_filtro || _soloCambios) return;   // filtrando, todo queda abierto
      const ab = _abiertasDe();
      if (ab.has(path)) ab.delete(path); else ab.add(path);
      _pintar();
      _el.querySelector(`.fx-r[data-path="${CSS.escape(path)}"]`)?.focus({ preventScroll: true });
      return;
    }
    if (r.dataset.borrado) { global.JarvisDock?.open?.('review'); global.JarvisReview?.verArchivo?.(path); return; }
    _sel = path;
    _pintar();
    H().abrir?.(path);
  }
  function _onTecla(e) {
    const r = e.target.closest('.fx-r');
    if (!r || r.classList.contains('fx-nuevo')) return;
    const todas = [...this.querySelectorAll('.fx-r:not(.fx-nuevo)')];
    const i = todas.indexOf(r);
    if (e.key === 'ArrowDown') { e.preventDefault(); todas[Math.min(i + 1, todas.length - 1)]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); todas[Math.max(i - 1, 0)]?.focus(); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); _activar(r); }
    else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && r.dataset.tipo === 'dir') {
      const abierta = _abiertasDe().has(r.dataset.path);
      if ((e.key === 'ArrowRight') !== abierta) { e.preventDefault(); _activar(r); }
    }
  }

  function _abrirMenu(anchor) {
    if (!_menu) {
      _menu = document.createElement('div');
      _menu.className = 'fx-menu';
      _menu.hidden = true;
      document.body.appendChild(_menu);
      document.addEventListener('pointerdown', (e) => { if (!_menu.hidden && !_menu.contains(e.target) && !e.target.closest('.fx-mas')) _menu.hidden = true; }, true);
      _menu.addEventListener('click', (e) => {
        const b = e.target.closest('[data-m]');
        if (!b) return;
        _menu.hidden = true;
        const m = b.dataset.m;
        if (m === 'subir') { H().subir?.(anchor); return; }
        if (m === 'refrescar') { refrescar(true); return; }
        _nuevo = m === 'nueva-carpeta' ? 'carpeta' : 'archivo';
        _pintar();
      });
    }
    if (!_menu.hidden) { _menu.hidden = true; return; }
    const it = (m, ic, txt) => `<button type="button" data-m="${m}">${ic}<span>${esc(t(txt))}</span></button>`;
    _menu.innerHTML = it('nuevo-archivo', IC.nf, 'Nuevo archivo') + it('nueva-carpeta', IC.nd, 'Nueva carpeta')
      + it('subir', IC.up, 'Subir archivos, carpeta o ZIP') + it('refrescar', IC.re, 'Refrescar');
    _menu.hidden = false;
    const z = global.JarvisEscala?.zoom?.() || 1;
    const r = anchor.getBoundingClientRect();
    const w = _menu.offsetWidth;
    _menu.style.top = `${r.bottom / z + 4}px`;
    _menu.style.left = `${Math.max(8, r.right / z - w)}px`;
  }

  // ── Datos ────────────────────────────────────────────────────────
  // No project (an agent open with no workspace: ?agente=<id>): nothing to ask
  // git about — and the poll stops (it fired 422s at /projects/null/… forever).
  const _sinProyecto = (pid) => !pid || pid === 'null' || pid === 'undefined';
  async function _cargarGit() {
    if (!_pid) _pid = _pidActual();
    const pid = _pid;
    if (_sinProyecto(pid)) { clearInterval(_pollT); _pollT = 0; return; }
    try {
      const r = await fetch(`/api/projects/${encodeURIComponent(pid)}/files/git-status`);
      if (!r.ok || pid !== _pid) return;
      const d = await r.json();
      const antes = JSON.stringify(_git);
      _git = { git: !!d.git, branch: d.branch || null, files: d.files || {} };
      if (JSON.stringify(_git) !== antes) {
        _pintarTodo();
        global.dispatchEvent(new CustomEvent('jarvis:git-archivos', { detail: { pid, git: _git } }));
      }
    } catch (_) { /* sin red: queda lo último */ }
  }
  async function refrescar(forzar) {
    if (!_pid) _pid = _pidActual();
    const pid = _pid;
    const data = await (H().arbol?.(!!forzar) ?? null);
    if (pid !== _pid) return;
    if (data) _arbol = data;
    _pintarTodo();
    _cargarGit();
  }
  function _poll() {
    clearInterval(_pollT);
    _pollT = 0;
    if (_sinProyecto(_pid || _pidActual())) return;
    _pollT = setInterval(() => { if (_visible()) _cargarGit(); }, 4000);
  }

  // ── API ──────────────────────────────────────────────────────────
  global.JarvisArchivos = {
    /** «Mostrame los archivos»: abre la pestaña (Ctrl+E, la tarjeta Editor). */
    mostrar() { global.JarvisDock?.open?.('files'); },
    /** La pestaña quedó a la vista (onTabShown del dock). */
    mostrarEnPane() {
      _armar();
      const pid = _pidActual();
      if (pid !== _pid) { _pid = pid; _arbol = null; _git = { git: false, branch: null, files: {} }; }
      _pintarTodo();
      refrescar(false);
      _poll();
    },
    /** El shell recargó el árbol (crear, subir, borrar). */
    refrescar(pid, data) {
      if (String(pid) !== String(_pid)) return;
      if (data) _arbol = data;
      _pintarTodo();
      _cargarGit();
    },
    onProjectChanged(pid) {
      _pid = _sinProyecto(pid) ? null : String(pid); _arbol = null; _sel = null; _nuevo = null; _filtro = ''; _soloCambios = false;
      _git = { git: false, branch: null, files: {} };
      _sucios.clear();
      if (_el) { _el.querySelector('.fx-filtro input').value = ''; _pintarTodo(); }
      if (_visible()) { refrescar(false); _poll(); }
    },
    /** Estado git de un archivo ('M'|'A'|'D'|…|undefined) y la rama (los usa el editor). */
    estado: (path) => _git.files[path],
    rama: () => _git.branch,
    git: () => _git,
    recargarGit: () => _cargarGit(),
  };
})(typeof window !== 'undefined' ? window : globalThis);
