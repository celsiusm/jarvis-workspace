// JARVIS — window.JarvisUpdater: a new version, from the row at the foot of the list to the
// page back on its feet.
//   chequear()            asks the server what is new (every 2 min, and when a commit arrives)
//   buscarYAvisar()       «Buscar actualizaciones»: looks on the network now, and says so if there is nothing
//   mostrarVersion(el)    «Jarvis v1.7 · Buscar actualizaciones» in `el`, kept up to date
//   recargarCuandoListo() reloads once the server is back with its terminals; `recargando` meanwhile
//   avisarPosibleCaida()  the events' socket closed: is the server down?
// Two sources: a commit since the server started (`hay_update`: a restart applies it) and, in
// a copy that follows a repository, commits still to be downloaded (`upstream.detras`).
(function (global) {
  'use strict';

  // ── Pure ───────────────────────────────────────────────────────────
  /** A round minor is said short (1.7.00 → 1.7). */
  function mostrarVersion(v) {
    if (!v || typeof v !== 'string') return v || '';
    const s = v.split('.');
    return s.length >= 3 && Number(s[2]) === 0 && Number(s[3] || 0) === 0 ? `${s[0]}.${s[1]}` : v;
  }
  const _detras = (info) => info?.upstream?.detras | 0;
  /** What applying it takes. A local commit wins: it doesn't need the network. */
  function planAplicar(info) {
    const server = !!info?.hay_update;
    return { server, upstream: !server && _detras(info) > 0 };
  }
  const hayNueva = (info) => { const p = planAplicar(info); return p.server || p.upstream; };
  /** [{area, items}] of what will be applied. */
  const novedadesDe = (info) => (info?.hay_update ? info.novedades : _detras(info) > 0 ? info.upstream.novedades : null) || [];
  /** Its version, if it has a number of its own. */
  function versionNueva(info) {
    const v = planAplicar(info).upstream ? info.upstream.disponible : info?.proxima;
    return v && v !== info?.corriendo ? mostrarVersion(v) : '';
  }
  /** The row of the list: 'nueva' · 'reiniciar' (the server runs on an event loop that makes
   *  typing hiccup, and an update would fix it too) · ''. */
  const fila = (info) => (hayNueva(info) ? 'nueva' : info?.loop_degradado ? 'reiniciar' : '');
  const estadoVersion = (info) => (info?.corriendo ? { version: `v${mostrarVersion(info.corriendo)}`, update: hayNueva(info) } : null);

  /** The page isn't reloaded when the server answers but when it has its tmux sessions back
   *  (/api/system/ready): before that the terminals come back black. `saludOk` = answers in a
   *  row: a `ready` that never comes must not keep a server that works behind a notice. */
  const SALUD_PARA_RECARGAR = 30;
  function decidirRecargaReady(resp, intento, cap, saludOk) {
    if (resp?.ready === true || (saludOk != null && saludOk >= SALUD_PARA_RECARGAR)) return 'recargar';
    return intento > cap ? 'rendirse' : 'esperar';
  }

  /** After that reload the notice stays until the page answers: the terminals re-attached
   *  (`estado` = TerminalAttach.estado()), that lasted (`drenadaMs`), and the server answers
   *  quickly three times in a row (`pings`; null = not measured). Never more than 12 s. */
  function decidirOverlayPostReload(estado, vidaMs, drenadaMs, pings) {
    if (vidaMs >= 12000) return 'ocultar';
    if (!estado?.usada) return vidaMs >= 2500 ? 'ocultar' : 'mantener';
    if (estado.pendientes || estado.activos) return 'mantener';
    if (drenadaMs >= 5000) return 'ocultar';
    return drenadaMs >= 1200 && vidaMs >= 800 && (pings == null || pings >= 3) ? 'ocultar' : 'mantener';
  }

  const pure = { mostrarVersion, planAplicar, novedadesDe, versionNueva, fila, estadoVersion, decidirRecargaReady, decidirOverlayPostReload };
  const API = global.JarvisUpdater = { _pure: pure };
  if (typeof document === 'undefined') return;

  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const esc = (s) => global.ui.esc(s);
  let _info = null;

  // ── The row, and the version line ──────────────────────────────────
  let _fila = null;
  function _pintarFila() {
    const host = document.getElementById('jw-strip-bottom'), que = fila(_info);
    if (!host) return;
    if (!_fila) {
      _fila = document.createElement('button');
      Object.assign(_fila, { id: 'jw-up-fila', type: 'button', className: 'sb-ir' });
      _fila.dataset.tipSide = 'right';
      _fila.addEventListener('click', () => (_fila.dataset.que === 'nueva' ? abrir() : _abrirReinicio()));
      host.append(_fila);
    }
    _fila.hidden = !que;
    if (!que || _fila.dataset.que === que) return;       // the same: what the translator wrote stays
    _fila.dataset.que = que;
    const texto = que === 'nueva' ? 'Actualizar Jarvis' : 'Reiniciar Jarvis';
    _fila.setAttribute('aria-label', texto);          // folded, the row is only its icon
    _fila.dataset.tip = que === 'nueva' ? 'Hay una versión nueva' : 'Escribir en las terminales se corta cada tanto: se arregla reiniciando';
    _fila.innerHTML = `<span class="sb-cara">${global.icon(que === 'nueva' ? 'download' : 'refresh', 16)}</span><span class="sb-n">${texto}</span>${que === 'nueva' ? '<span class="dot dot--accent sb-marca"></span>' : ''}`;
  }

  const _versiones = new Set();
  function _pintarVersion(el) {
    const v = estadoVersion(_info);
    el.hidden = !v;
    if (!v) return;
    el.innerHTML = `<span data-i18n-skip>Jarvis ${esc(v.version)}</span> · <button type="button" class="link">${v.update ? 'Actualizar' : 'Buscar actualizaciones'}</button>`;
    const b = el.querySelector('button');
    b.addEventListener('click', () => {
      if (v.update) { abrir(); return; }
      b.disabled = true;
      buscarYAvisar().finally(() => { b.disabled = false; });
    });
  }
  function mostrarVersionEn(el) {
    if (!el) return;
    _versiones.add(el);
    _pintarVersion(el);
    if (!_info) chequear();
  }

  // ── What is new ────────────────────────────────────────────────────
  async function chequear() {
    try {
      const r = await fetch('/api/system/version');
      if (!r.ok) return;
      _info = await r.json();
    } catch { return; }             // the next one brings it
    _pintarFila();
    for (const el of _versiones) if (el.isConnected) _pintarVersion(el); else _versiones.delete(el);
  }
  async function buscarYAvisar() {
    let error = null;
    try {
      const r = await fetch('/api/system/upstream/revisar', { method: 'POST' });
      if (r.ok) error = (await r.json())?.error || null;
    } catch { error = 'sin_red'; }
    await chequear();
    if (hayNueva(_info)) { abrir(); return; }
    const sinRed = error === 'sin_red';
    global.toast?.(t(sinRed ? 'No se pudo buscar actualizaciones (¿sin conexión?)' : 'Jarvis está al día'), sinRed ? 'warning' : 'success');
  }

  const SIGUE = 'Jarvis se reinicia unos segundos y esta página se recarga sola. Las terminales siguen trabajando.';
  const A_LA_VISTA = 6;
  /** The news as they were written (the commits' subjects), the first ones of each kind in sight. */
  function _novedades() {
    const el = document.createElement('div');
    const grupos = novedadesDe(_info);
    el.innerHTML = grupos.length ? grupos.map((g) => `<h3 class="jw-up-que">${esc(g.area)}</h3>
      <ul class="jw-up-lista" data-i18n-skip>${g.items.map((x, i) => `<li${i >= A_LA_VISTA ? ' hidden' : ''}>${esc(x)}</li>`).join('')}</ul>
      ${g.items.length > A_LA_VISTA ? `<button type="button" class="link jw-up-mas" data-i18n-skip>${esc(t('Ver {n} más').replace('{n}', g.items.length - A_LA_VISTA))}</button>` : ''}`).join('')
      : '<p class="jw-up-nada">Mejoras y arreglos varios.</p>';
    el.addEventListener('click', (e) => {
      const b = e.target.closest('.jw-up-mas');
      if (!b) return;
      for (const li of b.previousElementSibling.children) li.hidden = false;
      b.remove();
    });
    return el;
  }
  let _abierto = false;
  async function _preguntar(que) {
    if (_abierto || _aviso) return false;
    _abierto = true;
    try { return (await global.ui.dialogo(que)) === 'ok'; } finally { _abierto = false; }
  }
  const _acciones = (si) => [{ texto: 'Ahora no', valor: null }, { texto: si, valor: 'ok', primaria: true }];
  async function abrir() {
    if (!hayNueva(_info)) return;
    const v = versionNueva(_info);
    if (await _preguntar({ titulo: v ? t('Novedades de Jarvis {v}').replace('{v}', v) : 'Novedades', descripcion: SIGUE,
      cuerpo: _novedades(), acciones: _acciones('Actualizar') })) _reiniciar(planAplicar(_info).upstream);
  }
  async function _abrirReinicio() {
    if (await _preguntar({ titulo: 'Reiniciar Jarvis', ancho: 'sm', acciones: _acciones('Reiniciar'),
      descripcion: `${t('Escribir en las terminales se corta cada tanto: se arregla reiniciando')}. ${t(SIGUE)}` })) _reiniciar(false);
  }

  // ── Applying it ────────────────────────────────────────────────────
  let _aviso = null;                 // what is on screen while the server isn't there
  function _quitarAviso() {
    if (!_aviso) return;
    _aviso.remove(); _aviso = null;
    global.JarvisTarjetas?.enfocar?.();       // it had the keyboard
  }
  function _tapar(que) {
    _quitarAviso();
    _aviso = document.createElement('div');
    _aviso.className = 'dialog-scrim';
    _aviso.innerHTML = `<div class="dialog jw-up-espera" role="alertdialog" aria-modal="true" aria-labelledby="jw-up-t" tabindex="-1">
      <span class="spinner spinner--md" aria-hidden="true"></span><h2 class="dialog__title" id="jw-up-t">Actualizando…</h2><p class="dialog__desc" id="jw-up-status">${esc(que)}</p></div>`;
    document.body.append(_aviso);
    _aviso.firstElementChild.focus();
  }

  /** The server tries the new code before restarting (and, with `bajar`, downloads it
   *  first). If it doesn't start, or can't be brought, it answers 409 and nothing changed. */
  async function _reiniciar(bajar) {
    _tapar(bajar ? 'Descargando la versión nueva y comprobando que arranque…' : 'Comprobando que la versión nueva arranque…');
    let mal = null;
    try {
      const r = await fetch(bajar ? '/api/system/upstream/aplicar' : '/api/system/restart', { method: 'POST' });
      if (!r.ok) mal = await r.json().catch(() => ({}));
    } catch { /* the restart cut the answer: that is how it goes well */ }
    if (!mal) { recargarCuandoListo(); return; }
    _quitarAviso();
    let cuerpo = null;
    if (mal.detalle) {
      const pre = document.createElement('pre'), titulo = document.createElement('summary');
      pre.className = 'jw-up-err';
      pre.setAttribute('data-i18n-skip', '');
      pre.textContent = mal.detalle;
      titulo.textContent = t('Detalle técnico');
      cuerpo = document.createElement('details');
      cuerpo.append(titulo, pre);
    }
    const noArranca = !!mal.detalle && (!mal.codigo || mal.codigo === 'canary');       // the title already says it
    global.ui.dialogo({
      titulo: noArranca ? 'La versión nueva no arranca' : 'No se pudo actualizar',
      descripcion: [noArranca ? '' : mal.error, 'Jarvis sigue andando con la versión de siempre.'].filter(Boolean).map(t).join(' '),
      cuerpo, acciones: [{ texto: 'Entendido', valor: null, primaria: true }],
    });
  }

  const REANUDAR = 'jw_up_reanudar';
  let _esperando = false;
  /** One waiter however many ask: the button, the socket that closed, the server that says hello again. */
  function recargarCuandoListo() {
    if (_esperando) return;
    _esperando = API.recargando = true;          // the terminals don't retry on their own meanwhile
    let intentos = 0, saludOk = 0;
    const tick = async () => {
      intentos++;
      let resp = null;
      try {
        const r = await fetch('/api/system/ready', { cache: 'no-store' });
        if (r.ok) resp = await r.json();
      } catch { /* still down */ }
      saludOk = resp ? saludOk + 1 : 0;
      const que = decidirRecargaReady(resp, intentos, 120, saludOk);
      if (que === 'recargar') {
        try { sessionStorage.setItem(REANUDAR, '1'); } catch { /* no storage */ }
        location.reload();
        return;
      }
      if (que === 'rendirse') {
        _esperando = API.recargando = false;
        _quitarAviso();
        global.toast?.(t('Jarvis tardó en volver. Si algo quedó raro, recargá la página.'), 'warning', 7000);
        return;
      }
      const s = document.getElementById('jw-up-status');       // a text that never changes looks hung
      if (s && intentos >= 5) s.textContent = t(saludOk ? 'Ya volvió. Acomodando las terminales… ({n} s)' : 'Esperando que vuelva… ({n} s)').replace('{n}', intentos + 2);
      setTimeout(tick, 1000);
    };
    setTimeout(tick, 2000);          // time to go down first
  }

  // ── It went down on its own ────────────────────────────────────────
  let _mirando = false, _saliendo = false;
  global.addEventListener('pagehide', () => { _saliendo = true; });
  /** Tells a socket that blinked from a server that isn't there. Nobody asked for this
   *  notice, so it covers nothing: the workspace stays usable under it. */
  async function avisarPosibleCaida() {
    if (_aviso || _mirando || _saliendo) return;
    _mirando = true;
    const vive = await fetch('/api/health', { cache: 'no-store' }).then((r) => r.ok, () => false);
    _mirando = false;
    if (vive || _aviso || _saliendo) return;
    _aviso = document.createElement('div');
    _aviso.className = 'jw-up-caida';
    _aviso.innerHTML = `<div role="alert"><span class="spinner" aria-hidden="true"></span><div><b>Jarvis se está reiniciando</b><p id="jw-up-status">Esta página se recarga sola cuando vuelva.</p></div></div>`;
    document.body.append(_aviso);
    recargarCuandoListo();
  }

  // ── Back from the reload ───────────────────────────────────────────
  function _alVolver() {
    let venia = null;
    try { venia = sessionStorage.getItem(REANUDAR); sessionStorage.removeItem(REANUDAR); } catch { /* no storage */ }
    if (!venia) return;
    _tapar('Reconectando las terminales…');
    const yo = _aviso, t0 = performance.now();
    let drenada = 0, pings = 0;
    // The wheel and the keys go through the same queue as this answer: quick = it is usable.
    const ping = async () => {
      if (_aviso !== yo) return;
      const ini = performance.now();
      const ok = await fetch('/api/health', { cache: 'no-store' }).then((r) => r.ok, () => false);
      pings = ok && performance.now() - ini < 250 ? pings + 1 : 0;
      setTimeout(ping, 300);
    };
    ping();
    const tick = () => {
      if (_aviso !== yo) return;
      const st = global.TerminalAttach?.estado?.() || null, ahora = performance.now();
      if (st?.usada && !st.pendientes && !st.activos) drenada = drenada || ahora; else drenada = 0;
      if (decidirOverlayPostReload(st, ahora - t0, drenada ? ahora - drenada : 0, pings) === 'mantener') setTimeout(tick, 250);
      else _quitarAviso();
    };
    setTimeout(tick, 250);
  }

  Object.assign(API, { chequear, buscarYAvisar, mostrarVersion: mostrarVersionEn, recargarCuandoListo, avisarPosibleCaida, recargando: false });
  _alVolver();
  chequear();
  setInterval(() => { if (!document.hidden) chequear(); }, 120000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) chequear(); });
})(typeof window !== 'undefined' ? window : globalThis);
