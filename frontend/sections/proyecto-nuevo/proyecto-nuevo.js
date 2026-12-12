// JARVIS — «Nuevo proyecto» (window.JarvisProyectoNuevo), versión sencilla:
// dos caminos y nada más —
//   1. Buscar la carpeta en tu PC: el diálogo del SISTEMA (GET /api/fs/nativo +
//      POST /api/fs/elegir) y, si no hay, el explorador de Jarvis (/api/fs/list).
//   2. Pegar el link de GitHub (o cualquier git): POST /api/projects/clonar lo
//      clona en ~/projects/<repo> y lo registra.
// Al terminar entra al proyecto y abre «Nueva terminal» para poner las terminales
// (window.JarvisIrAProyecto(id, {nuevo: true}), workspace.js).
// La parte pura (nombre del repo de un link, carpeta, duplicados) la testea Node.
(function (global) {
  'use strict';

  // ── Lógica pura ───────────────────────────────────────────────────
  const _SEG = /^[A-Za-z0-9._-]+$/;
  /** Nombre del repo de un link pegado (https, sin esquema o SSH); null si no es un repo. */
  function repoDeLink(link) {
    let s = String(link == null ? '' : link).trim();
    if (!s || /\s/.test(s)) return null;
    let ruta;
    const ssh = s.match(/^[\w.-]+@([\w.-]+):(.+)$/);
    if (ssh) ruta = ssh[2];
    else {
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
        if (!/^https?:\/\//i.test(s)) return null;           // file://, ssh://… no
        s = s.replace(/^https?:\/\//i, '');
      }
      const i = s.indexOf('/');
      if (i <= 0 || !/^[\w-]+(\.[\w-]+)+(:\d+)?$/.test(s.slice(0, i))) return null;   // tiene que empezar con un host
      ruta = s.slice(i + 1);
    }
    const partes = ruta.split(/[?#]/)[0].split('/').filter(Boolean);
    if (partes.length < 2) return null;                      // github.com/usuario (sin repo)
    const repo = partes[1].replace(/\.git$/i, '');
    if (!repo || repo === '.' || repo === '..' || !_SEG.test(repo) || !_SEG.test(partes[0])) return null;
    return repo;
  }

  /** Último segmento de una ruta (el nombre del proyecto). */
  function nombreDeCarpeta(ruta) {
    const s = String(ruta || '').trim();
    return s.replace(/\/+$/, '').split('/').pop() || s;
  }

  const _norm = (r) => String(r || '').replace(/\/+$/, '');
  /** El proyecto ya registrado en esa ruta (para no duplicarlo), o null. */
  function proyectoConRuta(lista, ruta) {
    if (!Array.isArray(lista)) return null;
    const r = _norm(ruta);
    return lista.find((p) => _norm(p.ruta) === r) || null;
  }

  /** Ruta de una carpeta de esta PC pegada en el campo del link («/home/…»,
   *  «~/…» con el home conocido, «file:///…»); null si no lo es. */
  function rutaLocalDe(texto, home) {
    let s = String(texto == null ? '' : texto).trim();
    if (!s) return null;
    if (/^file:\/\//i.test(s)) {
      try { s = decodeURIComponent(s.replace(/^file:\/\//i, '')); } catch (_) { return null; }
    }
    if (s === '~' || s.startsWith('~/')) {
      if (!home) return null;
      s = String(home).replace(/\/+$/, '') + s.slice(1);
    }
    if (!s.startsWith('/')) return null;
    return s.length > 1 ? (s.replace(/\/+$/, '') || '/') : s;
  }

  const pure = { repoDeLink, nombreDeCarpeta, proyectoConRuta, rutaLocalDe };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  // ── Motor DOM ─────────────────────────────────────────────────────
  const t = (s) => (global.JarvisI18n && global.JarvisI18n.t ? global.JarvisI18n.t(s) : s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const IC = {
    x: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    carpeta: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>',
    flecha: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>',
    link: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/></svg>',
    arriba: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
    dir: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" opacity=".8"/></svg>',
  };
  const PISTAS = {
    linux: 'Si no lo ves, puede haber quedado detrás del navegador.',
    wsl: 'Se abre en Windows: si no lo ves, buscalo en la barra de tareas.',
    macos: 'Si no lo ves, puede haber quedado detrás del navegador.',
  };

  let _el = null, _base = '', _cap = null, _fsRuta = '', _fsPadre = null, _ocupado = false;
  const $ = (sel) => _el && _el.querySelector(sel);

  function _armar() {
    if (_el) return;
    _el = document.createElement('div');
    _el.className = 'pn-veil';
    _el.hidden = true;
    _el.innerHTML = `
      <div class="pn" role="dialog" aria-modal="true" aria-labelledby="pn-tit">
        <div class="pn-h">
          <div><h2 id="pn-tit">${t('Nuevo proyecto')}</h2><p>${t('Abrí una carpeta de tu PC o traé un repo de GitHub.')}</p></div>
          <button class="btn-icon btn-icon--sm pn-x" type="button" data-pn="cerrar" aria-label="${t('Cerrar')}" data-tip="${t('Cerrar')}" data-tip-kbd="Esc">${IC.x}</button>
        </div>
        <div class="pn-b" data-vista="inicio">
          <button class="pn-big" type="button" data-pn="carpeta">
            <span class="pn-ic">${IC.carpeta}</span>
            <span class="pn-bt"><b>${t('Buscar carpeta en tu PC')}</b><small>${t('El proyecto queda donde ya está; Jarvis no copia nada.')}</small></span>
            ${IC.flecha}
          </button>
          <div class="pn-o">${t('o')}</div>
          <label class="field" for="pn-link"><span class="field__label">${t('Link de GitHub')}</span>
            <span class="pn-field">
              <span class="input-wrap pn-in">${IC.link}<input id="pn-link" class="input input--mono" type="text" spellcheck="false" autocomplete="off" placeholder="https://github.com/usuario/repo"></span>
              <button class="btn btn--primary btn--lg" type="button" data-pn="clonar" disabled>${t('Clonar')}</button>
            </span>
          </label>
          <div class="pn-dest" hidden></div>
          <div class="pn-err" role="alert" hidden></div>
        </div>
        <div class="pn-b" data-vista="explorar" hidden>
          <div class="pn-fs-bar">
            <button class="btn-icon btn-icon--sm" type="button" data-pn="subir" aria-label="${t('Carpeta de arriba')}" data-tip="${t('Carpeta de arriba')}">${IC.arriba}</button>
            <span class="pn-fs-ruta" data-i18n-skip></span>
          </div>
          <div class="pn-fs-list" data-i18n-skip></div>
          <div class="pn-fs-pie">
            <button class="btn btn--lg" type="button" data-pn="volver">${t('Volver')}</button>
            <button class="btn btn--primary btn--lg" type="button" data-pn="elegir">${t('Abrir esta carpeta')}</button>
          </div>
        </div>
        <div class="pn-espera" hidden><span class="spinner spinner--md" aria-hidden="true"></span><b></b><small></small></div>
      </div>`;
    document.body.appendChild(_el);
    _el.addEventListener('click', (e) => {
      if (e.target === _el) { cerrar(); return; }
      const b = e.target.closest('[data-pn]');
      if (!b || b.disabled) return;
      const a = b.dataset.pn;
      if (a === 'cerrar') cerrar();
      else if (a === 'carpeta') _buscarCarpeta();
      else if (a === 'clonar') _clonar();
      else if (a === 'subir') { if (_fsPadre) _listar(_fsPadre); }
      else if (a === 'volver') _vista('inicio');
      else if (a === 'elegir') _abrirRuta(_fsRuta);
      else if (a === 'cambiar-base') _cambiarBase();
      else if (a === 'fs-dir') _listar(b.dataset.ruta, b.dataset.git === '1');
    });
    const inp = $('#pn-link');
    inp.addEventListener('input', () => { _error(''); _syncLink(); });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); _clonar(); } });
    document.addEventListener('keydown', (e) => {
      if (!_el || _el.hidden) return;
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        if (_ocupado) return;
        if (!$('[data-vista="explorar"]').hidden) _vista('inicio'); else cerrar();
      }
    }, true);
  }

  function _vista(v) {
    _el.querySelectorAll('.pn-b').forEach((b) => { b.hidden = b.dataset.vista !== v; });
    if (v === 'inicio') setTimeout(() => $('#pn-link')?.focus(), 0);
  }
  function _error(msg) { const e = $('.pn-err'); e.textContent = msg || ''; e.hidden = !msg; }
  function _espera(titulo, detalle) {
    const w = $('.pn-espera');
    _ocupado = !!titulo;
    w.hidden = !titulo;
    if (titulo) { w.querySelector('b').textContent = titulo; w.querySelector('small').textContent = detalle || ''; }
  }

  function _syncLink() {
    const v = $('#pn-link').value;
    const repo = repoDeLink(v);
    const local = repo ? null : rutaLocalDe(v, _hogar && _hogar.home);
    const btn = $('[data-pn="clonar"]');
    btn.disabled = !repo && !local;
    btn.textContent = local ? t('Abrir') : t('Clonar');
    const d = $('.pn-dest');
    d.hidden = !repo && !local;
    if (local) {
      d.textContent = t('Es una carpeta de esta PC: se abre donde está, sin copiar nada.');
    } else if (repo) {
      const destino = `${_base.replace(/\/+$/, '')}/${repo}`;
      d.innerHTML = `${esc(t('Se clona en'))} <code data-i18n-skip>${esc(_corta(destino))}</code> · <button class="link" type="button" data-pn="cambiar-base">${esc(t('cambiar'))}</button>`;
    }
  }
  function _corta(ruta) {
    const home = (_hogar && _hogar.home) || '';
    return home && ruta.startsWith(home + '/') ? '~' + ruta.slice(home.length) : ruta;
  }

  let _hogar = null;
  async function _cargarHogar() {
    if (_hogar) return _hogar;
    try { const r = await fetch('/api/fs/hogar'); if (r.ok) _hogar = await r.json(); } catch (_) {}
    _hogar = _hogar || { home: '', proyectos: '' };
    if (!_base) _base = _hogar.proyectos || '';
    return _hogar;
  }

  // ── Camino 1: carpeta de la PC ────────────────────────────────────
  async function _capacidad() {
    if (_cap) return _cap;
    try { const r = await fetch('/api/fs/nativo'); _cap = r.ok ? await r.json() : { disponible: false }; }
    catch (_) { _cap = { disponible: false }; }
    return _cap;
  }
  let _avisado = false;
  async function _elegirConSistema(titulo, inicio) {
    const cap = await _capacidad();
    const LS = global.JarvisLauncherState;
    const plan = LS ? LS.planSelector(cap, _avisado) : { usar: cap.disponible ? 'nativo' : 'web', avisar: false };
    if (plan.avisar && cap.ayuda) { _avisado = true; global.toast?.(cap.ayuda, 'info'); }
    if (plan.usar !== 'nativo') return { web: true };
    const pista = PISTAS[LS ? LS.pistaEspera(cap.entorno) : 'linux'];
    _espera(t('Elegí la carpeta en la ventana que se abrió'), t(pista));
    try {
      const r = await fetch('/api/fs/elegir', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inicio: inicio || '', titulo }) });
      if (r.status === 503) { _cap = { disponible: false }; return { web: true }; }
      if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.detail || `HTTP ${r.status}`); }
      const d = await r.json();
      if (d.aviso) global.toast?.(t(d.aviso), 'info');
      return { ruta: d.cancelado ? null : d.ruta };
    } finally { _espera(''); }
  }
  async function _buscarCarpeta() {
    _error('');
    const h = await _cargarHogar();
    let res;
    try { res = await _elegirConSistema(t('Elegí la carpeta del proyecto'), h.home); }
    catch (e) { _error(e.message); return; }
    if (res.web) { _vista('explorar'); _listar(h.home || ''); return; }
    if (res.ruta) _abrirRuta(res.ruta);
  }
  async function _cambiarBase() {
    let res;
    try { res = await _elegirConSistema(t('¿Dónde clono el repo?'), _base); }
    catch (e) { _error(e.message); return; }
    if (res.web) { global.toast?.(t('Escribí el link y Jarvis lo clona en ~/projects'), 'info'); return; }
    if (res.ruta) { _base = res.ruta; _syncLink(); }
  }

  // `esGit`: the folder we stepped into is a repo (its row had the git tag).
  // Inside a repo the browser lists no subfolders (they aren't projects): the
  // empty text says to open it instead of «no projects here».
  async function _listar(ruta, esGit = false) {
    const lista = $('.pn-fs-list');
    lista.innerHTML = `<div class="pn-fs-vacio">${esc(t('Cargando…'))}</div>`;
    try {
      const r = await fetch('/api/fs/list?path=' + encodeURIComponent(ruta || ''));
      if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.detail || `HTTP ${r.status}`); }
      const d = await r.json();
      _fsRuta = d.path; _fsPadre = d.parent;
      $('.pn-fs-ruta').textContent = _corta(d.path);
      $('[data-pn="subir"]').disabled = !d.parent;
      lista.innerHTML = d.dirs.length
        ? d.dirs.map((x) => `<button class="pn-fs-it" type="button" data-pn="fs-dir" data-ruta="${esc(x.path)}"${x.git ? ' data-git="1"' : ''}>${IC.dir}<span>${esc(x.name)}</span>${x.git ? '<em class="tag">git</em>' : ''}</button>`).join('')
        : `<div class="pn-fs-vacio">${esc(esGit
          ? t('Esta carpeta ya es un proyecto (git): tocá «Abrir esta carpeta».')
          : t('No hay proyectos acá. Abrí esta carpeta o subí un nivel.'))}</div>`;
    } catch (e) {
      lista.innerHTML = `<div class="pn-fs-vacio">${esc(e.message)}</div>`;
    }
  }

  async function _abrirRuta(ruta) {
    if (!ruta) return;
    _espera(t('Abriendo el proyecto…'));
    try {
      const lr = await fetch('/api/projects');
      const ya = proyectoConRuta(lr.ok ? await lr.json() : [], ruta);
      if (ya) { _listo(ya, false); return; }
      const r = await fetch('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nombre: nombreDeCarpeta(ruta), ruta }) });
      if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.detail || `HTTP ${r.status}`); }
      _listo(await r.json(), true);
    } catch (e) {
      _espera(''); _vista('inicio'); _error(t('No se pudo abrir la carpeta: {m}').replace('{m}', e.message));
    }
  }

  // ── Camino 2: link de GitHub ──────────────────────────────────────
  const MOTIVOS = {
    url_invalida: 'Ese link no parece un repo de git.',
    privado_o_no_existe: 'No se encontró el repo, o es privado y git no tiene acceso. Revisá el link o iniciá sesión con git en esta máquina.',
    red: 'No hay conexión con el servidor del repo. Probá de nuevo en un rato.',
    timeout: 'Clonar tardó demasiado y se canceló.',
    ya_existe: 'Ya hay otra carpeta con ese nombre en el destino. Elegí otro lugar con «cambiar».',
    git_no_instalado: 'git no está instalado en esta máquina.',
  };
  async function _clonar() {
    const url = $('#pn-link').value.trim();
    const repo = repoDeLink(url);
    const local = repo ? null : rutaLocalDe(url, _hogar && _hogar.home);
    if (local && !_ocupado) { _error(''); _abrirRuta(local); return; }
    if (!repo || _ocupado) return;
    _error('');
    _espera(t('Clonando {r}…').replace('{r}', repo), t('Puede tardar si el repo es grande.'));
    try {
      const r = await fetch('/api/projects/clonar', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, base: _base || null }) });
      if (!r.ok) {
        const motivo = r.headers.get('X-Jarvis-Motivo') || '';
        const e = await r.json().catch(() => ({}));
        throw new Error(MOTIVOS[motivo] ? t(MOTIVOS[motivo]) : (e.detail || `HTTP ${r.status}`));
      }
      _listo(await r.json(), r.status === 201);
    } catch (e) {
      _espera(''); _error(e.message);
    }
  }

  function _listo(proyecto, nuevo) {
    _espera('');
    cerrar();
    if (nuevo) global.toast?.(t('Proyecto «{n}» listo').replace('{n}', proyecto.nombre), 'success');
    if (global.JarvisIrAProyecto) global.JarvisIrAProyecto(proyecto.id, { nuevo: true });
    else location.href = `/workspace?id=${encodeURIComponent(proyecto.id)}`;
  }

  // ── API ───────────────────────────────────────────────────────────
  /** opts.modo === 'git' focuses the GitHub link field (the welcome's second button). */
  function abrir(opts) {
    _armar();
    _error(''); _espera('');
    $('#pn-link').value = '';
    _vista('inicio');
    _el.hidden = false;
    if (opts && opts.modo === 'git') setTimeout(() => $('#pn-link')?.focus(), 30);
    _cargarHogar().then(_syncLink);
    _capacidad();          // precarga: el click en «Buscar carpeta» responde al instante
  }
  function cerrar() { if (_el && !_ocupado) _el.hidden = true; }
  function estaAbierto() { return !!_el && !_el.hidden; }

  global.JarvisProyectoNuevo = Object.assign({ abrir, cerrar, estaAbierto }, pure);
})(typeof window !== 'undefined' ? window : globalThis);
