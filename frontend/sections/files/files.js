// JARVIS — window.JarvisArchivos: the panel's «Archivos» tab. One field that finds files
// by name and text inside them, «Nuevo», and the tree with what changed marked. A click
// opens the file here, in place of the tree (sections/editor/).
//
// Nothing is polled while the tab is out of sight. In sight, one request every 4 s: what
// git says of each file, and whether the open ones moved on disk.
(function (global) {
  'use strict';
  const P = global.JarvisArchivosPure;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const T = (tpl, v) => {
    const s = global.JarvisI18n?.t ? global.JarvisI18n.t(tpl) : tpl;
    return v ? s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : s;
  };
  const ico = (n, px = 16) => (global.icon ? global.icon(n, px) : '');
  const CHEV = '<svg class="fx-chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
  const CADA_MS = 4000;

  let _pid = null, _el = null, _arbol = null, _git = {}, _reloj = 0, _aDonde = null;
  let _sel = '', _activo = null, _sucios = new Set();      // row chosen · file in the editor · not saved
  let _edita = null;                                       // {que: 'archivo'|'carpeta', dir} | {que: 'renombrar', path}
  let _hallado = null;                                     // {q, nombres, texto: [...]|null, mas}
  const _abiertas = new Map();                             // project → folders open
  const abiertas = () => { if (!_abiertas.has(_pid)) _abiertas.set(_pid, new Set()); return _abiertas.get(_pid); };
  const pane = () => document.getElementById('jw-pane-files');
  const visible = () => { const p = pane(); return !!p && !p.hidden && !document.hidden; };
  const nodo = (path) => {
    let ns = _arbol?.children, n = null;
    for (const c of [...P.ancestros(path), path]) { n = (ns || []).find((x) => x.path === c); ns = n?.children; }
    return n || null;
  };
  const $ = (s) => _el.querySelector(s);

  async function _pedir(ruta, cuerpo, metodo, pid = _pid) {
    const r = await fetch(`/api/projects/${encodeURIComponent(pid)}/files${ruta}`, { method: metodo || (cuerpo ? 'POST' : 'GET'),
      ...(cuerpo ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) } : {}) });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d) throw new Error(typeof d?.detail === 'string' ? d.detail : `HTTP ${r.status}`);
    return d;
  }
  const _mal = (e) => { global.toast?.(String(e.message || e), 'error'); };

  // ── The frame ─────────────────────────────────────────────────────
  function _armar() {
    if (_el || !pane()) return;
    _el = document.createElement('div');
    _el.className = 'fx';
    _el.innerHTML = `<div class="fx-barra">
        <span class="input-wrap">${ico('search', 14)}<input class="input input--sm" type="text" placeholder="Buscar archivos o texto" aria-label="Buscar archivos o texto" autocomplete="off" spellcheck="false"></span>
        <button class="btn" type="button" data-fx="nuevo" aria-haspopup="menu">${ico('plus', 14)}<span>Nuevo</span></button></div>
      <div class="fx-lista" role="tree" tabindex="-1" data-i18n-skip></div>`;
    pane().prepend(_el);
    const lista = $('.fx-lista'), inp = $('input');
    _el.addEventListener('click', _click);
    lista.addEventListener('contextmenu', (e) => {
      const r = e.target.closest('.fx-r[data-path]');
      if (!r) return;
      e.preventDefault();
      _elegir(r.dataset.path);
      _menuDe(r.dataset.path, { x: e.clientX, y: e.clientY });
    });
    lista.addEventListener('keydown', _tecla);
    _cablearArrastre(lista);
    let espera = 0;
    inp.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(() => _buscar(inp.value), 160); });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (inp.value) { inp.value = ''; _buscar(''); } else inp.blur(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); lista.querySelector('[data-fila]')?.focus(); }
      else if (e.key === 'Enter') { e.preventDefault(); lista.querySelector('[data-fila]')?.click(); }
    });
    global.addEventListener('jw-editor', (e) => {
      const { activo, sucios } = e.detail;
      if (activo && activo !== _activo) { _sel = activo; P.ancestros(activo).forEach((c) => abiertas().add(c)); }
      _activo = activo;
      _sucios = new Set(sucios);
      _pintar();
    });
    global.addEventListener('jarvis:lang', _pintar);
  }

  // ── Painting ──────────────────────────────────────────────────────
  function _pintar() {
    if (!_el) return;
    const lista = $('.fx-lista');
    if (_edita && lista.querySelector('.fx-in')) return;           // a name is being written: it waits
    if (_hallado) { lista.innerHTML = _htmlHallado(); return; }
    if (!_arbol) { lista.innerHTML = '<p class="fx-nada"><span class="spinner"></span></p>'; return; }
    const foco = document.activeElement?.closest?.('.fx-r')?.dataset.path;
    const filas = P.filas(_arbol.children, { abiertas: abiertas(), files: _git.files, hueco: _edita && _edita.que !== 'renombrar' ? _edita : null });
    lista.innerHTML = filas.map((f) => (f.tipo === 'hueco' ? _htmlNombre(f.depth) : f.path === _edita?.path ? _htmlNombre(f.depth, f) : _htmlFila(f))).join('')
      || `<div class="empty-state">${ico('folder', 20)}<p class="empty-state__title">${esc(T('El proyecto está vacío'))}</p><p class="empty-state__desc">${esc(T('Soltá archivos acá o creá uno con «Nuevo».'))}</p></div>`;
    if (_edita) _cablearNombre(lista.querySelector('.fx-in'));
    else if (foco) lista.querySelector(`.fx-r[data-path="${CSS.escape(foco)}"]`)?.focus({ preventScroll: true });
  }
  function _htmlFila(f) {
    const dir = f.tipo === 'dir', elegida = f.path === _sel;
    return `<div class="fx-r${dir && f.abierta ? ' abierta' : ''}${_sucios.has(f.path) ? ' sucio' : ''}" role="treeitem" tabindex="${elegida ? 0 : -1}" draggable="true" data-fila data-path="${esc(f.path)}" data-tipo="${f.tipo}"
      aria-selected="${elegida}"${dir ? ` aria-expanded="${f.abierta}"` : ''} aria-level="${f.depth + 1}" style="--nivel:${f.depth}">${dir ? CHEV : '<span class="fx-chev"></span>'}${ico(dir ? 'folder' : 'file', 15)}<span class="fx-n">${esc(f.name)}</span>${
      f.marca ? `<span class="fx-m">${esc(T(f.marca))}</span>` : f.cambios && !f.abierta ? `<span class="fx-m" data-tip="${esc(T('Tiene cambios adentro'))}"><span class="dot"></span></span>` : ''}
      <button type="button" class="btn-icon btn-icon--sm" data-fx="mas" tabindex="-1" aria-haspopup="menu" aria-label="${esc(T('Más acciones'))}">${ico('dots-h', 14)}</button></div>`;
  }
  /** The row where a name is written: a new thing, or `f` renamed. */
  function _htmlNombre(depth, f) {
    const carpeta = f ? f.tipo === 'dir' : _edita.que === 'carpeta';
    return `<div class="fx-r fx-r--nombre" style="--nivel:${depth}"><span class="fx-chev"></span>${ico(carpeta ? 'folder' : 'file', 15)}
      <input class="fx-in" type="text" spellcheck="false" autocomplete="off" value="${esc(f?.name || '')}" aria-label="${esc(T('Nombre'))}" placeholder="${esc(T(carpeta ? 'Nombre de la carpeta' : 'Nombre del archivo'))}"></div>`;
  }
  function _htmlHallado() {
    const h = _hallado, marcar = (s, i) => (i < 0 ? esc(s) : `${esc(s.slice(0, i))}<mark>${esc(s.slice(i, i + h.q.length))}</mark>${esc(s.slice(i + h.q.length))}`);
    const buscando = h.texto === null;
    const nombres = h.nombres.map((a) => `<button type="button" class="fx-r fx-r--h" data-fila data-abrir="${esc(a.path)}">${ico('file', 15)}<span class="fx-n">${marcar(a.name, a.name.toLowerCase().indexOf(h.q.toLowerCase()))}</span><small>${esc(P.carpetaDe(a.path))}</small></button>`).join('');
    const texto = P.porArchivo(h.texto || []).map((g) => `<div class="fx-g"><span class="fx-n">${esc(P.nombreDe(g.path))}</span><small>${esc(P.carpetaDe(g.path))}</small></div>${
      g.lineas.map((l) => `<button type="button" class="fx-r fx-r--l" data-fila data-abrir="${esc(g.path)}" data-linea="${l.linea}"><i>${l.linea}</i><code>${marcar(l.texto, l.ini)}</code></button>`).join('')}`).join('');
    if (!nombres && !texto && !buscando) return `<p class="fx-nada">${esc(T('Nada con «{q}»', { q: h.q }))}</p>`;
    return (nombres ? `<h3 class="fx-t">${esc(T('Archivos'))}</h3>${nombres}` : '')
      + (texto || buscando ? `<h3 class="fx-t">${esc(T('En el texto'))}${buscando ? '<span class="spinner"></span>' : ''}</h3>${texto}` : '')
      + (h.mas ? `<p class="fx-nada">${esc(T('Hay más: escribí algo más preciso.'))}</p>` : '');
  }

  // ── Search ────────────────────────────────────────────────────────
  async function _buscar(valor) {
    const q = valor.trim(), pid = _pid;
    if (!q) { _hallado = null; _pintar(); return; }
    const este = _hallado = { q, nombres: P.porNombre(global.JarvisAbrirRapido?.aplanar?.(_arbol?.children) || [], q), texto: q.length < 2 ? [] : null, mas: false };
    _edita = null;
    _pintar();
    if (este.texto) return;
    const d = await _pedir(`/buscar?q=${encodeURIComponent(q)}`).catch(() => ({ resultados: [], mas: false }));
    if (_hallado !== este || pid !== _pid) return;
    este.texto = d.resultados; este.mas = d.mas;
    _pintar();
  }

  // ── Clicks and keys ───────────────────────────────────────────────
  function _elegir(path) {
    _sel = path;
    for (const r of _el.querySelectorAll('.fx-r[data-path]')) { const si = r.dataset.path === path; r.setAttribute('aria-selected', String(si)); r.tabIndex = si ? 0 : -1; }
  }
  function _activar(r) {
    if (r.dataset.abrir) { global.JarvisAbrirArchivo(r.dataset.abrir, r.dataset.linea ? Number(r.dataset.linea) : undefined); return; }
    const { path, tipo } = r.dataset;
    _elegir(path);
    if (tipo !== 'dir') { global.JarvisAbrirArchivo(path); return; }
    const ab = abiertas();
    if (!ab.delete(path)) ab.add(path);
    _pintar();
    _el.querySelector(`.fx-r[data-path="${CSS.escape(path)}"]`)?.focus({ preventScroll: true });
  }
  function _click(e) {
    const b = e.target.closest('[data-fx]'), r = e.target.closest('.fx-r');
    if (b?.dataset.fx === 'nuevo') { _menuNuevo(b, e.detail === 0); return; }
    if (b) { _elegir(r.dataset.path); _menuDe(r.dataset.path, b); return; }
    if (r?.dataset.fila != null) _activar(r);
    else if (e.target.classList.contains('fx-lista')) _elegir('');            // the empty part: the project itself
  }
  function _tecla(e) {
    const r = e.target.closest('[data-fila]');
    if (!r || e.target.closest('.fx-in')) return;
    const todas = [..._el.querySelectorAll('[data-fila]')], i = todas.indexOf(r), { path, tipo } = r.dataset;
    const ir = (n) => { e.preventDefault(); if (n) { if (n.dataset.path) _elegir(n.dataset.path); n.focus(); } };
    if (e.key === 'ArrowDown') ir(todas[i + 1]);
    else if (e.key === 'ArrowUp') { if (i) ir(todas[i - 1]); else { e.preventDefault(); $('input').focus(); } }
    else if ((e.key === 'Enter' || e.key === ' ') && e.target === r) { e.preventDefault(); _activar(r); }
    else if (!path || e.ctrlKey || e.metaKey || e.altKey) return;
    else if (e.key === 'ArrowRight' && tipo === 'dir') { if (r.getAttribute('aria-expanded') === 'false') { e.preventDefault(); _activar(r); } else ir(todas[i + 1]); }
    else if (e.key === 'ArrowLeft') { if (r.getAttribute('aria-expanded') === 'true') { e.preventDefault(); _activar(r); } else ir(todas.find((x) => x.dataset.path === P.carpetaDe(path))); }
    else if (e.key === 'F2') { e.preventDefault(); _renombrar(path); }
    else if (e.key === 'Delete') { e.preventDefault(); _eliminar(path); }
  }

  // ── What can be done ──────────────────────────────────────────────
  /** Where a new thing goes: the chosen folder, or the folder of the chosen file. */
  const _aca = () => { const n = nodo(_sel); return !n ? '' : n.type === 'dir' ? n.path : P.carpetaDe(n.path); };
  /** In Jarvis's own tree only what was created from here moves or goes away. */
  const _mio = (path) => !_arbol?.protegido || (_arbol.creados || []).includes(path);

  function _menuNuevo(ancla, teclado) {
    const dir = _aca(), pid = _pid, subir = (tipo) => () => global.JarvisSubir.elegir(tipo, pid, dir).then((ps) => _llegaron(ps, pid));
    global.ui.menu(ancla, [
      ...(dir ? [{ group: T('En {c}', { c: dir }) }] : []),
      { label: T('Archivo'), icon: 'file', onSelect: () => _nuevo('archivo', dir) },
      { label: T('Carpeta'), icon: 'folder', onSelect: () => _nuevo('carpeta', dir) },
      '-',
      { label: T('Subir archivos…'), icon: 'upload', onSelect: subir('archivos') },
      { label: T('Subir una carpeta…'), icon: 'upload', onSelect: subir('carpeta') },
      { label: T('Subir un ZIP y extraerlo…'), icon: 'archive', onSelect: subir('zip') },
    ], { alinear: 'end', teclado });
  }
  function _menuDe(path, ancla) {
    const n = nodo(path);
    if (!n) return;
    const dir = n.type === 'dir';
    global.ui.menu(ancla, [
      ...(dir ? [{ label: T('Archivo nuevo acá'), icon: 'file', onSelect: () => _nuevo('archivo', path) }, { label: T('Carpeta nueva acá'), icon: 'folder', onSelect: () => _nuevo('carpeta', path) }, '-'] : []),
      ...(!dir && _git.files?.[path] ? [{ label: T('Ver cambios'), icon: 'git-branch', onSelect: () => { global.JarvisDock?.open?.('review'); global.JarvisReview?.verArchivo?.(path); } }, '-'] : []),
      ...(_mio(path) ? [{ label: T('Renombrar'), icon: 'edit', kbd: 'F2', onSelect: () => _renombrar(path) }, { label: T('Mover a…'), icon: 'folder', onSelect: () => _moverA(path) }] : []),
      { label: T('Copiar la ruta'), icon: 'copy', onSelect: () => navigator.clipboard.writeText(path).then(() => global.toast?.(T('Ruta copiada'), 'success'), () => global.toast?.(path, 'info')) },
      ...(/\.zip$/i.test(path) && !dir ? [{ label: T('Extraer acá'), icon: 'archive', onSelect: () => { const pid = _pid; _pedir('/extract-zip', { path }).then((d) => _llegaron(d.subidos, pid), _mal); } }] : []),
      ...(_mio(path) ? ['-', { label: T('Eliminar'), icon: 'trash', danger: true, onSelect: () => _eliminar(path) }] : []),
    ]);
  }
  // The person may be in another project by the time an answer comes: what it says is about
  // the one it was asked for (`pid`).
  function _llegaron(paths, pid) {
    if (!paths?.length || pid !== _pid) return;
    P.ancestros(paths[0]).forEach((c) => abiertas().add(c));
    _sel = paths[0];
    refrescar();
  }

  function _nuevo(que, dir) {
    global.JarvisEditor?.verArbol?.();
    $('input').value = '';
    _hallado = null;
    if (dir) { P.ancestros(dir).forEach((c) => abiertas().add(c)); abiertas().add(dir); }
    _edita = { que, dir };
    _pintar();
  }
  function _renombrar(path) {
    if (!_mio(path)) return;
    _edita = { que: 'renombrar', path };
    _pintar();
  }
  /** Enter, or leaving the field, keeps the name; Esc or nothing written drops it. */
  function _cablearNombre(inp) {
    if (!inp) { _edita = null; return; }
    const e = _edita, viejo = inp.value, punto = viejo.lastIndexOf('.');
    inp.focus();
    inp.setSelectionRange(0, punto > 0 && nodo(e.path)?.type === 'file' ? punto : viejo.length);
    inp.scrollIntoView({ block: 'nearest' });
    let hecho = false;
    const salir = () => { if (_edita !== e) return; hecho = true; _edita = null; _pintar(); };
    const aceptar = async () => {
      if (hecho || _edita !== e) return;
      const v = P.nombreValido(inp.value);
      if (!inp.value.trim() || inp.value === viejo) { salir(); return; }
      if (v.error) { inp.setAttribute('aria-invalid', 'true'); global.toast?.(T(v.error), 'warning'); return; }
      hecho = inp.readOnly = true;
      const ok = e.que === 'renombrar' ? await _mover(e.path, P.unir(P.carpetaDe(e.path), v.nombre)) : await _crear(e.que, P.unir(e.dir, v.nombre));
      if (ok) { salir(); return; }
      hecho = inp.readOnly = false;                            // «Ya existe»: the name stays there to be fixed
      inp.setAttribute('aria-invalid', 'true');
      inp.focus();
    };
    inp.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); aceptar(); }
      else if (ev.key === 'Escape') { ev.preventDefault(); salir(); }
    });
    inp.addEventListener('input', () => inp.removeAttribute('aria-invalid'));
    inp.addEventListener('blur', () => {
      if (hecho || !document.hasFocus()) return;
      if (inp.getAttribute('aria-invalid') === 'true') salir(); else aceptar();
    });
  }
  async function _crear(que, path) {
    const pid = _pid;
    try {
      if (que === 'carpeta') await _pedir('/mkdir', { path }); else await _pedir('/save', { path, content: '', crear: true });
    } catch (e) { _mal(e); return false; }
    if (pid !== _pid) return true;
    P.ancestros(path).forEach((c) => abiertas().add(c));
    _sel = path;
    _edita = null;
    await refrescar();
    if (que !== 'carpeta' && pid === _pid) global.JarvisAbrirArchivo(path);
    return true;
  }
  async function _mover(de, a, pid = _pid) {
    if (de === a) return true;
    let d;
    try { d = await _pedir('/mover', { de, a }, 'POST', pid); } catch (e) { _mal(e); return false; }
    if (pid !== _pid) return true;
    const ab = abiertas(), tras = global.JarvisEditorPure.trasMover;
    for (const c of [...ab]) { const n = tras(c, de, d.path); if (n != null) { ab.delete(c); ab.add(n); } }
    P.ancestros(d.path).forEach((c) => ab.add(c));
    _sel = d.path;
    _edita = null;
    global.JarvisEditor?.alMover?.(de, d.path);
    await refrescar();
    return true;
  }
  async function _moverA(path) {
    const caja = _aDonde = document.createElement('div'), carpetas = [], pid = _pid;
    caja.className = 'field';
    (function andar(ns) { for (const n of ns || []) if (n.type === 'dir' && !n.enlace && n.path !== path) { carpetas.push(n.path); andar(n.children); } })(_arbol.children);
    caja.innerHTML = `<label class="field__label" for="fx-destino">${esc(T('Carpeta de destino'))}</label><input class="input input--mono" id="fx-destino" list="fx-carpetas" spellcheck="false" autocomplete="off" placeholder="${esc(T('Vacío = la carpeta del proyecto'))}" value="${esc(P.carpetaDe(path))}">
      <datalist id="fx-carpetas">${carpetas.slice(0, 400).map((c) => `<option value="${esc(c)}">`).join('')}</datalist>`;
    await global.ui.dialogo({ titulo: T('Mover «{n}»', { n: P.nombreDe(path) }), cuerpo: caja, ancho: 'sm',
      acciones: [{ texto: T('Cancelar'), valor: null }, { texto: T('Mover'), valor: 'ok', primaria: true }],
      alAceptar: async () => {
        const v = caja.querySelector('input').value.trim(), d = v ? P.nombreValido(v) : { nombre: '' };
        if (d.error) { _mal(T(d.error)); return undefined; }
        return (await _mover(path, P.unir(d.nombre, P.nombreDe(path)), pid)) || undefined;
      } });
  }
  async function _eliminar(path) {
    const pid = _pid, n = P.nombreDe(path);
    if (!_mio(path) || (await global.JarvisEditor?.antesDeBorrar?.(path)) === false) return;
    let d;
    try { d = await _pedir(`?path=${encodeURIComponent(path)}`, null, 'DELETE', pid); } catch (e) { _mal(e); return; }
    if (pid === _pid) {
      global.JarvisEditor?.alBorrar?.(path);
      if (_sel === path) _sel = P.carpetaDe(path);
      refrescar();
    }
    global.toast?.(T('Eliminaste «{n}»', { n }), 'info', 12000, { accion: { texto: T('Deshacer'), alHacer: async () => {
      try { await _pedir('/restaurar', { id: d.deshacer }, 'POST', pid); } catch (e) { _mal(e); return; }
      if (pid === _pid) { _sel = path; refrescar(); } else global.toast?.(T('«{n}» volvió a su lugar', { n }), 'success');
    } } });
  }

  // ── Dragging: rows between folders, files from the computer ───────
  function _cablearArrastre(lista) {
    let que = null, sobre = null;
    const deAfuera = (e) => [...e.dataTransfer.types].includes('Files');
    const destino = (e) => { const r = e.target.closest('.fx-r[data-path]'); return !r ? '' : r.dataset.tipo === 'dir' ? r.dataset.path : P.carpetaDe(r.dataset.path); };
    const marcar = (dir) => {
      if (dir === sobre) return;
      sobre = dir;
      for (const r of lista.querySelectorAll('.encima')) r.classList.remove('encima');
      lista.classList.toggle('encima', dir === '');
      if (dir) lista.querySelector(`.fx-r[data-path="${CSS.escape(dir)}"]`)?.classList.add('encima');
    };
    const sirve = (e) => {
      if (deAfuera(e)) return true;
      const dir = destino(e);
      return !!que && dir !== P.carpetaDe(que) && dir !== que && !dir.startsWith(que + '/');
    };
    lista.addEventListener('dragstart', (e) => {
      const r = e.target.closest('.fx-r[data-path]');
      if (!r) return;
      que = _mio(r.dataset.path) ? r.dataset.path : null;
      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData('text/plain', r.dataset.path);
    });
    lista.addEventListener('dragend', () => { que = null; marcar(null); });
    lista.addEventListener('dragover', (e) => { if (!sirve(e)) { marcar(null); return; } e.preventDefault(); e.stopPropagation(); marcar(destino(e)); });
    lista.addEventListener('dragleave', (e) => { if (!lista.contains(e.relatedTarget)) marcar(null); });
    lista.addEventListener('drop', (e) => {
      if (!sirve(e)) return;
      e.preventDefault(); e.stopPropagation();
      const dir = destino(e);
      marcar(null);
      if (deAfuera(e)) { const pid = _pid; global.JarvisSubir.soltar(e.dataTransfer, pid, dir).then((ps) => _llegaron(ps, pid)); }
      else _mover(que, P.unir(dir, P.nombreDe(que)));
      que = null;
    });
  }

  // ── Data ──────────────────────────────────────────────────────────
  async function refrescar() {
    const pid = _pid;
    if (!pid) return;
    const [d] = await Promise.all([_pedir('/tree').catch(() => null), _leerGit()]);
    if (pid !== _pid || !d) return;
    _arbol = d;
    _pintar();
  }
  async function _leerGit() {
    const pid = _pid, E = global.JarvisEditor;
    if (!pid) return;
    const abiertos = E?.abiertos?.() || [];
    const d = await _pedir(`/git-status${abiertos.length ? `?${abiertos.map((p) => `abierto=${encodeURIComponent(p)}`).join('&')}` : ''}`).catch(() => null);
    if (!d || pid !== _pid) return;
    const antes = _git.files;
    _git = { files: d.files || {} };
    if (d.disco) E.alDisco(d.disco);
    if (JSON.stringify(_git.files) === JSON.stringify(antes)) return;
    if (_arbol && antes && P.cambioElArbol(antes, _git.files)) refrescar(); else _pintar();
  }
  function _latir() {
    clearInterval(_reloj);
    _reloj = setInterval(() => { if (visible()) _leerGit(); }, CADA_MS);
  }

  function onProjectChanged(pid) {
    const nuevo = !pid || pid === 'null' ? null : String(pid);
    if (nuevo === _pid) return;
    _aDonde?.closest('.dialog')?.querySelector('.dialog__close')?.click();
    _pid = nuevo; _arbol = null; _git = {}; _sel = ''; _activo = null; _edita = null; _hallado = null;
    _sucios.clear();
    global.JarvisEditor?.onProjectChanged?.(_pid);
    if (_el) { $('input').value = ''; $('.fx-lista').innerHTML = ''; _pintar(); }
  }

  document.addEventListener('visibilitychange', () => { if (_el && visible()) _leerGit(); });
  global.JarvisArchivos = {
    /** The tab is in sight (JarvisDock.onTabShown). */
    mostrarEnPane() {
      if (_pid == null) onProjectChanged(global.JarvisProyecto?.()?.id ?? new URLSearchParams(location.search).get('id'));
      _armar();
      _pintar();
      global.JarvisEditor.mostrar();
      refrescar();
      _latir();
    },
    onProjectChanged,
    /** What git says of one file: its letter, or undefined. */
    estado: (path) => P.codigoDe(_git.files, path),
    recargarGit: _leerGit,
  };
})(window);
