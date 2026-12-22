// JARVIS — «Nuevo proyecto» (window.JarvisProyectoNuevo). Three ways, one screen each:
//   · Abrir una carpeta: the system's folder dialog (GET /api/fs/nativo + POST
//     /api/fs/elegir) or, without one, the browser here (/api/fs/list).
//   · Traer de GitHub: paste the link (any git host): POST /api/projects/clonar
//     downloads it into ~/projects/<repo> and registers it.
//   · Empezar de cero: a name → POST /api/projects creates the empty folder.
// Then it enters the project and opens «Nueva terminal» (JarvisIrAProyecto).
// The pure part (repo of a link, folder of a name, duplicates) is tested in Node.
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

  /** Folder name for a project name typed by a person: «Mi café online» → «mi-cafe-online». */
  function carpetaDe(nombre) {
    return String(nombre == null ? '' : nombre).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60);
  }

  const pure = { repoDeLink, nombreDeCarpeta, proyectoConRuta, rutaLocalDe, carpetaDe };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  // ── DOM ───────────────────────────────────────────────────────────
  const t = (s) => (global.JarvisI18n && global.JarvisI18n.t ? global.JarvisI18n.t(s) : s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (n, px = 16) => (global.icon ? global.icon(n, px) : '');
  const ATRAS = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>';
  const ARRIBA = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
  const PISTAS = {
    linux: 'Si no lo ves, puede haber quedado detrás del navegador.',
    wsl: 'Se abre en Windows: si no lo ves, buscalo en la barra de tareas.',
    macos: 'Si no lo ves, puede haber quedado detrás del navegador.',
  };
  const TITULOS = { inicio: 'Nuevo proyecto', github: 'Traer de GitHub', cero: 'Empezar de cero', explorar: 'Elegí la carpeta' };

  let _el = null, _base = '', _cap = null, _fsRuta = '', _fsPadre = null, _ocupado = false;
  let _vista = 'inicio', _alElegir = null, _foco = null;
  const $ = (sel) => _el && _el.querySelector(sel);

  const opcion = (accion, icono, titulo, detalle) => `
    <button class="pn-op" type="button" data-pn="${accion}">${ic(icono, 18)}
      <span class="pn-op-t"><b>${titulo}</b><small>${detalle}</small></span></button>`;

  function _armar() {
    if (_el) return;
    _el = document.createElement('div');
    _el.className = 'dialog-scrim pn-veil';
    _el.hidden = true;
    _el.innerHTML = `
      <div class="dialog pn" role="dialog" aria-modal="true" aria-labelledby="pn-tit" tabindex="-1">
        <div class="dialog__header pn-h">
          <button class="btn-icon btn-icon--sm pn-atras" type="button" data-pn="volver" aria-label="Volver" data-tip="Volver" hidden>${ATRAS}</button>
          <h2 class="dialog__title" id="pn-tit"></h2>
        </div>
        <button class="btn-icon btn-icon--sm dialog__close" type="button" data-pn="cerrar" aria-label="Cerrar" data-tip="Cerrar" data-tip-kbd="Esc">${ic('x', 14)}</button>

        <div class="dialog__body pn-ops" data-vista="inicio">
          ${opcion('carpeta', 'folder', 'Abrir una carpeta', 'La que ya tenés en esta computadora. Queda donde está.')}
          ${opcion('ir-github', 'download', 'Traer de GitHub', 'Pegás el link y se descarga.')}
          ${opcion('ir-cero', 'plus', 'Empezar de cero', 'Una carpeta nueva y vacía.')}
        </div>

        <div data-vista="github" hidden>
          <div class="dialog__body">
            <label class="field" for="pn-link"><span class="field__label">Link del proyecto</span>
              <input id="pn-link" class="input input--mono" type="text" spellcheck="false" autocomplete="off" placeholder="https://github.com/usuario/proyecto"></label>
            <p class="pn-dest" id="pn-dest-link" hidden></p>
          </div>
          <div class="dialog__footer"><button class="btn btn--primary btn--lg" type="button" data-pn="clonar" disabled>Descargar</button></div>
        </div>

        <div data-vista="cero" hidden>
          <div class="dialog__body">
            <label class="field" for="pn-nombre"><span class="field__label">Nombre</span>
              <input id="pn-nombre" class="input" type="text" spellcheck="false" autocomplete="off" maxlength="80" placeholder="Mi proyecto"></label>
            <p class="pn-dest" id="pn-dest-cero" hidden></p>
          </div>
          <div class="dialog__footer"><button class="btn btn--primary btn--lg" type="button" data-pn="crear" disabled>Crear</button></div>
        </div>

        <div data-vista="explorar" hidden>
          <div class="dialog__body pn-fs">
            <div class="pn-fs-bar">
              <button class="btn-icon btn-icon--sm" type="button" data-pn="subir" aria-label="Carpeta de arriba" data-tip="Carpeta de arriba">${ARRIBA}</button>
              <span class="pn-fs-ruta" data-i18n-skip></span>
            </div>
            <div class="pn-fs-list" data-i18n-skip></div>
          </div>
          <div class="dialog__footer"><button class="btn btn--primary btn--lg" type="button" data-pn="elegir">Usar esta carpeta</button></div>
        </div>

        <p class="pn-err" role="alert" hidden></p>
        <div class="pn-espera" role="status" hidden><span class="spinner spinner--md" aria-hidden="true"></span><b></b><small></small></div>
      </div>`;
    document.body.appendChild(_el);
    _el.addEventListener('mousedown', (e) => { if (e.target === _el) cerrar(); });
    _el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pn]');
      if (!b || b.disabled) return;
      const a = b.dataset.pn;
      if (a === 'cerrar') cerrar();
      else if (a === 'volver') _volver();
      else if (a === 'carpeta') _buscarCarpeta();
      else if (a === 'ir-github') _ir('github');
      else if (a === 'ir-cero') _ir('cero');
      else if (a === 'clonar') _clonar();
      else if (a === 'crear') _crear();
      else if (a === 'subir') { if (_fsPadre) _listar(_fsPadre); }
      else if (a === 'elegir') _alElegir?.(_fsRuta);
      else if (a === 'cambiar-base') _cambiarBase();
      else if (a === 'fs-dir') _listar(b.dataset.ruta, b.dataset.git === '1');
    });
    const alEscribir = (id, hacer) => {
      $(id).addEventListener('input', () => { _error(''); _sincronizar(); });
      $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); hacer(); } });
    };
    alEscribir('#pn-link', _clonar);
    alEscribir('#pn-nombre', _crear);
    // A link pasted on the first screen is already the answer.
    document.addEventListener('paste', (e) => {
      if (!estaAbierto() || _vista !== 'inicio' || _ocupado) return;
      const txt = e.clipboardData?.getData('text') || '';
      if (!repoDeLink(txt) && !rutaLocalDe(txt, _hogar && _hogar.home)) return;
      e.preventDefault();
      _ir('github');
      $('#pn-link').value = txt.trim();
      _sincronizar();
    });
    document.addEventListener('keydown', (e) => {
      if (!estaAbierto()) return;
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        if (!_ocupado) { if (_vista === 'inicio') cerrar(); else _volver(); }
      } else if (e.key === 'Tab') {      // the focus stays in the dialog
        const f = [..._el.querySelectorAll('button, input')].filter((x) => !x.disabled && x.offsetParent);
        const i = f.indexOf(document.activeElement);
        const sale = e.shiftKey ? i <= 0 : i === f.length - 1 || i < 0;
        if (sale && f.length) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
      }
    }, true);
  }

  function _ir(v) {
    _vista = v;
    _error('');
    _el.querySelectorAll('[data-vista]').forEach((b) => { b.hidden = b.dataset.vista !== v; });
    $('.pn-atras').hidden = v === 'inicio';
    $('#pn-tit').textContent = TITULOS[v];
    _sincronizar();
    ({ inicio: $('.pn-op'), github: $('#pn-link'), cero: $('#pn-nombre') }[v] || $('.pn')).focus();
  }
  let _antes = 'inicio';     // where the folder browser was opened from
  function _volver() { _ir(_vista === 'explorar' ? _antes : 'inicio'); }
  function _error(msg) {
    const e = $('.pn-err');
    const v = $(`[data-vista="${_vista}"]`);
    (v.querySelector('.dialog__body') || v).appendChild(e);
    e.textContent = msg || ''; e.hidden = !msg;
  }
  function _espera(titulo, detalle) {
    const w = $('.pn-espera');
    _ocupado = !!titulo;
    w.hidden = !titulo;
    if (titulo) { w.querySelector('b').textContent = titulo; w.querySelector('small').textContent = detalle || ''; }
  }

  /** The line under the field: where it will be saved, and the button's state. */
  function _sincronizar() {
    const destino = (id, carpeta) => {
      const d = $(id);
      d.hidden = !carpeta;
      if (carpeta) {
        d.innerHTML = `<span>Se guarda en</span> <code data-i18n-skip>${esc(_corta(`${_base.replace(/\/+$/, '')}/${carpeta}`))}</code>
          <button class="btn btn--ghost btn--sm" type="button" data-pn="cambiar-base">Cambiar</button>`;
      }
    };
    const link = $('#pn-link').value;
    const repo = repoDeLink(link);
    const local = repo ? null : rutaLocalDe(link, _hogar && _hogar.home);
    const btn = $('[data-pn="clonar"]');
    btn.disabled = !repo && !local;
    btn.textContent = local ? 'Abrir' : 'Descargar';
    destino('#pn-dest-link', repo);
    if (local) { const d = $('#pn-dest-link'); d.hidden = false; d.textContent = 'Es una carpeta de esta computadora: se abre donde está.'; }
    const carpeta = carpetaDe($('#pn-nombre').value);
    $('[data-pn="crear"]').disabled = !carpeta;
    destino('#pn-dest-cero', carpeta);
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

  async function _json(url, body) {
    const r = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
    if (r.ok) return { d: await r.json(), status: r.status };
    const e = await r.json().catch(() => ({}));
    throw Object.assign(new Error((typeof e.detail === 'string' && e.detail) || `HTTP ${r.status}`),
      { status: r.status, motivo: r.headers.get('X-Jarvis-Motivo') || '' });
  }

  // ── Choosing a folder: the system's dialog, or the browser here ────
  async function _capacidad() {
    if (_cap) return _cap;
    try { _cap = (await _json('/api/fs/nativo')).d; } catch (_) { _cap = { disponible: false }; }
    return _cap;
  }
  let _avisado = false;
  /** Asks for a folder and calls `usar(ruta)`; nothing happens if the person cancels. */
  async function _elegirCarpeta(titulo, inicio, usar) {
    _error('');
    const cap = await _capacidad();
    const LS = global.JarvisLauncherState;
    const plan = LS ? LS.planSelector(cap, _avisado) : { usar: cap.disponible ? 'nativo' : 'web', avisar: false };
    if (plan.avisar && cap.ayuda) { _avisado = true; global.toast?.(cap.ayuda, 'info'); }
    if (plan.usar === 'nativo') {
      _espera('Elegí la carpeta en la ventana que se abrió', PISTAS[LS ? LS.pistaEspera(cap.entorno) : 'linux']);
      try {
        const { d } = await _json('/api/fs/elegir', { inicio: inicio || '', titulo: t(titulo) });
        _espera('');
        if (d.aviso) global.toast?.(t(d.aviso), 'info');
        if (!d.cancelado && d.ruta) usar(d.ruta);
        return;
      } catch (e) {
        _espera('');
        if (e.status !== 503) { _error(e.message); return; }
        _cap = { disponible: false };
      }
    }
    _antes = _vista;
    _alElegir = usar;
    _ir('explorar');
    _listar(inicio || '');
  }
  async function _buscarCarpeta() {
    const h = await _cargarHogar();
    _elegirCarpeta('Elegí la carpeta del proyecto', h.home, _abrirRuta);
  }
  function _cambiarBase() {
    _elegirCarpeta('¿Dónde lo guardo?', _base, (ruta) => { _base = ruta; if (_vista === 'explorar') _volver(); else _sincronizar(); });
  }

  // `esGit`: the folder we stepped into is a project (its row had the git tag).
  // Inside one the browser lists no subfolders (they aren't projects).
  async function _listar(ruta, esGit = false) {
    const lista = $('.pn-fs-list');
    const vacio = (msg) => { lista.innerHTML = `<p class="pn-fs-vacio">${esc(msg)}</p>`; };
    vacio(t('Cargando…'));
    const usar = $('[data-pn="elegir"]');
    usar.disabled = true;
    try {
      const { d } = await _json('/api/fs/list?path=' + encodeURIComponent(ruta || ''));
      _fsRuta = d.path; _fsPadre = d.parent;
      $('.pn-fs-ruta').innerHTML = `<bdi>${esc(_corta(d.path))}</bdi>`;
      $('[data-pn="subir"]').disabled = !d.parent;
      usar.disabled = false;
      if (!d.dirs.length) {
        vacio(t(esGit ? 'Esta carpeta ya es un proyecto: tocá «Usar esta carpeta».' : 'No hay proyectos adentro. Podés usar esta carpeta o subir un nivel.'));
        return;
      }
      lista.innerHTML = d.dirs.map((x) => `<button class="row" type="button" data-pn="fs-dir" data-ruta="${esc(x.path)}"${x.git ? ' data-git="1"' : ''}>${ic('folder')}<span class="row__title">${esc(x.name)}</span></button>`).join('');
    } catch (e) { vacio(t(e.message)); }
  }

  async function _abrirRuta(ruta) {
    if (!ruta) return;
    _espera('Abriendo el proyecto…');
    try {
      const { d } = await _json('/api/projects').catch(() => ({ d: [] }));
      const ya = proyectoConRuta(d, ruta);
      if (ya) { _listo(ya, false); return; }
      _listo((await _json('/api/projects', { nombre: nombreDeCarpeta(ruta), ruta })).d, true);
    } catch (e) {
      _espera(''); _error(t('No se pudo abrir la carpeta: {m}').replace('{m}', e.message));
    }
  }

  // ── Traer de GitHub ───────────────────────────────────────────────
  const MOTIVOS = {
    url_invalida: 'Ese link no es de un proyecto.',
    privado_o_no_existe: 'No se encontró el proyecto, o es privado y esta computadora no tiene permiso. Revisá el link o conectá tu cuenta de GitHub.',
    red: 'No hay conexión con el servidor del proyecto. Probá de nuevo en un rato.',
    timeout: 'Tardó demasiado y se canceló. Probá de nuevo.',
    ya_existe: 'Ya hay una carpeta con ese nombre ahí. Elegí otro lugar con «Cambiar».',
    git_no_instalado: 'Falta instalar git en esta computadora.',
  };
  async function _clonar() {
    if (_ocupado) return;
    const url = $('#pn-link').value.trim();
    if (!url) return;
    const repo = repoDeLink(url);
    const local = repo ? null : rutaLocalDe(url, _hogar && _hogar.home);
    if (local) { _error(''); _abrirRuta(local); return; }
    if (!repo) { _error('Ese link no es de un proyecto. Se ve así: https://github.com/usuario/proyecto'); return; }
    _error('');
    _espera(t('Descargando {r}…').replace('{r}', repo), 'Puede tardar si es grande.');
    try {
      const { d, status } = await _json('/api/projects/clonar', { url, base: _base || null });
      _listo(d, status === 201);
    } catch (e) {
      _espera(''); _error(MOTIVOS[e.motivo] || t(e.message));
    }
  }

  // ── Empezar de cero ───────────────────────────────────────────────
  async function _crear() {
    const nombre = $('#pn-nombre').value.trim(), carpeta = carpetaDe(nombre);
    if (!carpeta || _ocupado) return;
    const ruta = `${_base.replace(/\/+$/, '')}/${carpeta}`;
    _espera('Creando el proyecto…');
    try {
      // an existing folder is somebody's work: never adopt it by accident
      const existe = await _json('/api/fs/list?path=' + encodeURIComponent(ruta)).then(() => true, (e) => { if (e.status === 404) return false; throw e; });
      if (existe) { _espera(''); _error('Ya hay una carpeta con ese nombre ahí. Probá con otro nombre.'); return; }
      _listo((await _json('/api/projects', { nombre, ruta })).d, true);
    } catch (e) { _espera(''); _error(t(e.message)); }
  }

  function _listo(proyecto, nuevo) {
    _espera('');
    cerrar();
    if (nuevo) global.toast?.(t('Proyecto «{n}» listo').replace('{n}', proyecto.nombre), 'success');
    if (global.JarvisIrAProyecto) global.JarvisIrAProyecto(proyecto.id, { nuevo: true });
    else location.href = `/workspace?id=${encodeURIComponent(proyecto.id)}`;
  }

  // ── API ───────────────────────────────────────────────────────────
  function abrir() {
    _armar();
    if (!estaAbierto()) _foco = document.activeElement;
    _espera('');
    $('#pn-link').value = ''; $('#pn-nombre').value = '';
    _el.hidden = false;
    _ir('inicio');
    _cargarHogar().then(_sincronizar);
    _capacidad();          // so «Abrir una carpeta» answers at once
  }
  function cerrar() {
    if (!estaAbierto() || _ocupado) return;
    _el.hidden = true;
    if (_foco && _foco.isConnected) _foco.focus();
    _foco = null;
  }
  function estaAbierto() { return !!_el && !_el.hidden; }

  global.JarvisProyectoNuevo = Object.assign({ abrir, cerrar, estaAbierto }, pure);
})(typeof window !== 'undefined' ? window : globalThis);
