// JARVIS — window.JarvisArchivos: the panel's «Archivos» tab. The project's tree
// with what changed marked (new / modified, a dot on the folders that contain it),
// a search box and one «Agregar» menu (new file or folder, upload). Click a file
// and it opens in the editor, left of this panel; «⋯» or right click has the rest.
// Data: /files/tree (the shell's cache) + /files/git-status every 4 s only while
// visible; the tree reloads by itself when files appear or go. The actions come
// from the shell (window.JarvisArchivosHost).
(function (global) {
  'use strict';

  // ── Lógica pura ───────────────────────────────────────────────────
  // Código de git (projects_files._mapear_xy) → marca a mostrar.
  const _MARCAS = {
    M: { cls: 'm', texto: 'Modificado' }, R: { cls: 'm', texto: 'Modificado' },
    A: { cls: 'a', texto: 'Nuevo' }, C: { cls: 'a', texto: 'Nuevo' }, U: { cls: 'a', texto: 'Nuevo' },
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
  /** The files on disk may differ from the tree on screen: some appeared or went
   *  (a commit also clears the marks: cheap to re-read once). */
  function cambioElArbol(antes, ahora) {
    const k = (f) => Object.keys(f || {}).filter((p) => f[p] !== 'M').sort().join('\n');
    return k(antes) !== k(ahora);
  }

  /** Visible rows of the tree, flat: [{path, name, tipo, depth, abierta, marca,
   *  cambios (folder with changes inside)}]. With a filter only the matches and
   *  their folders remain, all open. */
  function filas(nodes, opts) {
    const o = opts || {};
    const files = o.files || {};
    const q = String(o.filtro || '').trim().toLowerCase();
    const abiertas = o.abiertas || new Set();
    const conCambios = carpetasConCambios(files);
    const pasa = (n) => n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q);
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
        if (q && !tieneAlgo(n)) continue;
        if (n.type === 'dir') {
          const abierta = !!q || abiertas.has(n.path);
          out.push({ path: n.path, name: n.name, tipo: 'dir', depth, abierta, marca: null, cambios: conCambios.has(n.path) });
          if (abierta) recorrer(n.children, depth + 1);
        } else {
          out.push({ path: n.path, name: n.name, tipo: 'file', depth, abierta: false, marca: marcaDe(files[n.path]), cambios: false });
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

  const pure = { marcaDe, carpetasConCambios, cambioElArbol, filas, ancestros };
  global.JarvisArchivosPure = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  // ── Motor DOM ─────────────────────────────────────────────────────
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const H = () => global.JarvisArchivosHost || {};
  const ic = (n, px = 16) => (global.icon ? global.icon(n, px) : '');
  const CHEV = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

  let _el = null, _pid = null, _arbol = null, _git = { git: false, branch: null, files: {} };
  let _filtro = '', _sel = null, _nuevo = null, _pollT = null;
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
      <div class="fx-bar">
        <label class="fx-filtro">${ic('search', 14)}<input type="text" placeholder="Buscar archivo" autocomplete="off" spellcheck="false" aria-label="Buscar archivo"></label>
        <button class="btn btn--sm" type="button" data-fx="agregar" aria-haspopup="menu">${ic('plus', 14)}<span>Agregar</span></button>
      </div>
      <div class="fx-tree" role="tree" data-i18n-skip></div>`;
    pane.appendChild(_el);
    const tree = _el.querySelector('.fx-tree');
    _el.addEventListener('click', _onClick);
    tree.addEventListener('contextmenu', (e) => {
      const r = e.target.closest('.fx-r[data-path]');
      if (!r) return;
      e.preventDefault();
      _menuDe(r, { x: e.clientX, y: e.clientY });
    });
    tree.addEventListener('keydown', _onTecla);
    const inp = _el.querySelector('.fx-filtro input');
    let deb = 0;
    inp.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(() => { _filtro = inp.value; _pintar(); }, 90); });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Escape') { inp.value = ''; _filtro = ''; _pintar(); inp.blur(); } });
    H().cablearDrop?.(tree);
    // El editor avisa qué archivo muestra y cuáles quedaron sin guardar.
    global.addEventListener('jarvis:editor', (e) => {
      const d = e.detail || {};
      if (d.tipo === 'activo') { _sel = d.path || null; if (_sel) _revelar(_sel); _pintar(); }
      else if (d.tipo === 'sucio') { if (d.sucio) _sucios.add(d.path); else _sucios.delete(d.path); _pintar(); }
    });
    global.addEventListener('jarvis:lang', () => { _pintar(); });
  }

  function _revelar(path) {
    const ab = _abiertasDe();
    for (const a of ancestros(path)) ab.add(a);
  }

  // ── Render ───────────────────────────────────────────────────────
  function _pintar() {
    if (!_el) return;
    const tree = _el.querySelector('.fx-tree');
    if (!_arbol) { tree.innerHTML = `<div class="fx-vacio">${esc(t('Cargando…'))}</div>`; return; }
    const lista = filas(_arbol.children || [], { abiertas: _abiertasDe(), filtro: _filtro, files: _git.files });
    const html = [];
    if (_nuevo) {
      html.push(`<div class="fx-r fx-nuevo" style="padding-left:6px"><span class="fx-ch"></span><span class="fx-ic">${ic(_nuevo === 'carpeta' ? 'folder' : 'file')}</span>
        <input class="fx-nuevo-in" type="text" spellcheck="false" autocomplete="off" placeholder="${esc(t(_nuevo === 'carpeta' ? 'Nombre de la carpeta' : 'Nombre del archivo'))}"></div>`);
    }
    for (const f of lista) {
      const pad = 4 + f.depth * 16;
      const mas = `<button type="button" class="btn-icon btn-icon--sm fx-mas" data-fx="mas" tabindex="-1" aria-haspopup="menu" aria-label="${esc(t('Más acciones'))}" data-tip="${esc(t('Más acciones'))}">${ic('dots-h', 14)}</button>`;
      const comun = `tabindex="-1" data-path="${esc(f.path)}" data-name="${esc(f.name)}" data-tipo="${f.tipo}" style="padding-left:${pad}px"`;
      if (f.tipo === 'dir') {
        html.push(`<div class="fx-r dir${f.abierta ? '' : ' cerrada'}" role="treeitem" aria-expanded="${f.abierta}" ${comun}>
          <span class="fx-ch">${CHEV}</span><span class="fx-ic">${ic('folder')}</span><span class="fx-n">${esc(f.name)}</span>${f.cambios ? `<span class="fx-pt" data-tip="${esc(t('Tiene cambios'))}"></span>` : ''}${mas}</div>`);
      } else {
        const cls = ['fx-r', 'file', f.path === _sel ? 'sel' : '', _sucios.has(f.path) ? 'sucio' : ''].filter(Boolean).join(' ');
        html.push(`<div class="${cls}" role="treeitem" ${comun}>
          <span class="fx-ch"></span><span class="fx-ic">${ic('file')}</span><span class="fx-n">${esc(f.name)}</span>${f.marca ? `<span class="fx-g ${f.marca.cls}">${esc(t(f.marca.texto))}</span>` : ''}${mas}</div>`);
      }
    }
    if (!lista.length && !_nuevo) {
      html.push(`<div class="fx-vacio">${esc(t(_filtro ? 'Ningún archivo coincide.' : 'El proyecto no tiene archivos todavía.'))}</div>`);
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
      if (b.dataset.fx === 'agregar') _menuAgregar(b);
      else _menuDe(b.closest('.fx-r'), b);
      return;
    }
    const r = e.target.closest('.fx-r');
    if (!r || r.classList.contains('fx-nuevo')) return;
    _activar(r);
  }
  function _activar(r) {
    const path = r.dataset.path;
    if (r.dataset.tipo === 'dir') {
      if (_filtro) return;   // searching: everything stays open
      const ab = _abiertasDe();
      if (ab.has(path)) ab.delete(path); else ab.add(path);
      _pintar();
      _el.querySelector(`.fx-r[data-path="${CSS.escape(path)}"]`)?.focus({ preventScroll: true });
      return;
    }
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

  function _menuAgregar(b) {
    const nuevo = (que) => () => { _nuevo = que; _pintar(); };
    global.ui?.menu?.(b, [
      { label: t('Archivo nuevo'), icon: 'file', onSelect: nuevo('archivo') },
      { label: t('Carpeta nueva'), icon: 'folder', onSelect: nuevo('carpeta') },
      { separator: true },
      { label: t('Subir archivos'), icon: 'upload', onSelect: () => H().subir?.('files') },
      { label: t('Subir una carpeta'), icon: 'upload', onSelect: () => H().subir?.('dir') },
      { label: t('Subir un ZIP y extraerlo'), icon: 'archive', onSelect: () => H().subir?.('zip') },
    ], { alinear: 'end' });
  }
  /** What can be done with one row: «⋯» on it, or right click. */
  function _menuDe(r, donde) {
    if (!r) return;
    const { path, name, tipo } = r.dataset;
    const borrable = !_arbol?.protegido || (_arbol.creados || []).includes(path);
    global.ui?.menu?.(donde, [
      ...(tipo === 'file' && _git.files[path] ? [{ label: t('Ver qué cambió'), icon: 'git-branch', onSelect: () => { global.JarvisDock?.open?.('review'); global.JarvisReview?.verArchivo?.(path); } }] : []),
      { label: t('Copiar la ruta'), icon: 'copy', onSelect: () => navigator.clipboard.writeText(path).then(() => global.toast?.(t('Ruta copiada'), 'success'), () => global.toast?.(path, 'info')) },
      ...(/\.zip$/i.test(name) ? [{ label: t('Extraer acá'), icon: 'archive', onSelect: () => H().extraer?.(path) }] : []),
      ...(borrable ? [{ separator: true }, { label: t('Eliminar'), icon: 'trash', danger: true, onSelect: () => H().eliminar?.(path, tipo, name) }] : []),
    ]);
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
      const antes = _git;
      _git = { git: !!d.git, branch: d.branch || null, files: d.files || {} };
      if (JSON.stringify(_git) !== JSON.stringify(antes)) {
        if (antes.git && cambioElArbol(antes.files, _git.files)) refrescar(true); else _pintar();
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
    _pintar();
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
      _pintar();
      refrescar(true);
      _poll();
    },
    /** El shell recargó el árbol (crear, subir, borrar). */
    refrescar(pid, data) {
      if (String(pid) !== String(_pid)) return;
      if (data) _arbol = data;
      _pintar();
      _cargarGit();
    },
    onProjectChanged(pid) {
      _pid = _sinProyecto(pid) ? null : String(pid); _arbol = null; _sel = null; _nuevo = null; _filtro = '';
      _git = { git: false, branch: null, files: {} };
      _sucios.clear();
      if (_el) { _el.querySelector('.fx-filtro input').value = ''; _pintar(); }
      if (_visible()) { refrescar(false); _poll(); }
    },
    /** Git state of one file ('M'|'A'|'U'|…|undefined): the editor's tabs use it. */
    estado: (path) => _git.files[path],
    recargarGit: () => _cargarGit(),
  };
})(typeof window !== 'undefined' ? window : globalThis);
