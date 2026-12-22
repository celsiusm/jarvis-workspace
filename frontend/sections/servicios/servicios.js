// JARVIS — «Servicios» (#jw-servicios, top bar): run the project and see what is
// running, without giving it a terminal of the grid.
//
// Nothing running → «Ejecutar»: its popover lists the project's own commands
// (one click starts one in the background). Something running → a chip with the
// port; the same popover becomes the control panel: open, log, restart, stop.
// Servers agents start inside visible terminals show up in the same list.
//
// Data: GET /api/projects/{id}/servicios, refetched on the WS events
// `servicios_cambio`, `dev_server_detectado|caido` (workspace.js calls
// `refrescar`). There is no poll: only an OPEN log reads its pane once a second.
// Publishes the window event `jw-servicios` (the browser's start page lists it).
(function (global) {
  'use strict';
  const P = global.JarvisServiciosPure;
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);
  const ic = (n, s = 14) => (global.icon ? global.icon(n, s) : '');

  let _host = null, _pid = null, _serv = null, _cmds = [], _pop = null, _raiz = null;
  let _reg = null;                  // {tid, timer, texto} of the open log
  let _deb = 0, _pedido = 0;
  const _ocupados = new Set();      // row ids / commands with a request on its way

  async function _api(ruta, opts) {
    const r = await fetch(ruta, opts && Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts));
    if (!r.ok) {
      let m = `HTTP ${r.status}`;
      try { const d = (await r.json()).detail; if (typeof d === 'string') m = d; } catch { /* no body */ }
      throw new Error(m);
    }
    return r.status === 204 ? null : r.json();
  }
  const _post = (ruta, body) => _api(ruta, { method: 'POST', body: JSON.stringify(body || {}) });
  const _error = (e) => global.toast?.(e.message, 'error');

  // ── Data ───────────────────────────────────────────────────────────
  function init(host) {
    _host = host || document.getElementById('jw-servicios');
    if (!_host) return;
    _host.addEventListener('click', (e) => { if (e.target.closest('.sv-chip')) alternar(); });
    global.addEventListener('jarvis:lang', () => { _pintarChip(); _leer(); });
  }

  function cargar(pid) {
    if (String(pid) !== String(_pid)) { cerrar(); _serv = null; _cmds = []; }
    _pid = pid;
    _pintarChip();
    return _leer();
  }

  /** Something changed on the server (WS): one read for a burst of events. */
  function refrescar() {
    clearTimeout(_deb);
    _deb = setTimeout(_leer, 150);
  }

  async function _leer() {
    if (!_host || _pid == null) return;
    const pid = _pid, n = ++_pedido;
    try {
      const d = await _api(`/api/projects/${pid}/servicios`);
      if (n !== _pedido || String(pid) !== String(_pid)) return;      // the project changed on the way
      const antes = _serv;
      _serv = d.servicios || [];
      _cmds = d.comandos || [];
      // sent to the background from another tab or by the server: its card goes
      _serv.forEach((x) => { if (x.segundo_plano && document.getElementById(`terminal-card-${x.terminal_id}`)) global.JarvisTarjetas?.soltar?.(x.terminal_id); });
      _pintarChip();
      _pintarLista();
      global.dispatchEvent(new CustomEvent('jw-servicios', { detail: { servicios: _serv, comandos: _cmds } }));
      if (!_pop) P.novedades(antes, _serv).forEach(_contar);
    } catch { /* server restarting: the next event brings it */ }
  }

  function _contar({ tipo, s }) {
    if (tipo === 'listo') {
      const W = global.WebPreview;
      if (global.JarvisDock?.isOpen?.() && global.JarvisDock.activeTab?.() === 'preview' && W?._pure.mismoSitio(W.getUrl?.(), s.url)) return;   // it is on screen
      global.toast?.(t('{n} corriendo en :{p}').replace('{n}', () => s.nombre).replace('{p}', s.puerto), 'success', 8000,
        { accion: { texto: t('Abrir'), alHacer: () => abrirEnNavegador(s.url) } });
    } else {
      global.toast?.(t('{n} se cayó').replace('{n}', () => s.nombre) + (s.error ? `: ${s.error}` : ''), 'error', 10000,
        { accion: { texto: t('Ver registro'), alHacer: () => abrir({ registro: s.terminal_id }) } });
    }
  }

  // ── Chip ───────────────────────────────────────────────────────────
  function _pintarChip() {
    if (!_host) return;
    if (_serv == null) { _host.innerHTML = ''; return; }
    const c = P.resumenChip(_serv, t);
    let b = _host.querySelector('.sv-chip');
    if (!b) {
      _host.innerHTML = '<button class="btn btn--sm btn--ghost sv-chip" type="button" aria-haspopup="dialog" data-i18n-skip></button>';
      b = _host.firstElementChild;
    }
    const html = c
      ? `${c.girando ? '<span class="spinner"></span>' : `<span class="dot${c.tono ? ` dot--${c.tono}` : ''}"></span>`}<span class="sv-chip__t">${esc(c.texto)}</span>`
      : `${ic('play')}<span class="sv-chip__t">${esc(t('Ejecutar'))}</span>`;
    if (b._html !== html) { b._html = html; b.innerHTML = html; }     // untouched = no tooltip flicker
    b.classList.toggle('sv-chip--err', !!c && c.tono === 'err');
    b.dataset.tip = !c ? t('Ejecutar el proyecto') : c.tono === 'err' ? (_serv.find((s) => s.estado === 'caido')?.error || c.texto) : t('Lo que está corriendo en este proyecto');
    b.setAttribute('aria-label', c ? `${t('Servicios')}: ${c.texto}` : t('Ejecutar el proyecto'));
  }

  // ── Popover ────────────────────────────────────────────────────────
  function abrir(opts = {}) {
    if (!_host || _pid == null) return;
    if (global.JarvisShell?.modo?.() === 'agente') return;
    if (!_pop) {
      _raiz = document.createElement('div');
      _raiz.className = 'sv';
      _raiz.dataset.i18nSkip = '';
      _raiz.innerHTML = `
        <div class="sv-lista"></div>
        <form class="sv-otro">
          <input class="input input--sm" type="text" spellcheck="false" autocomplete="off" maxlength="1000"
                 placeholder="${esc(t('Otro comando…'))}" aria-label="${esc(t('Otro comando…'))}">
          <button class="btn" type="submit">${esc(t('Ejecutar'))}</button>
        </form>`;
      _raiz.addEventListener('click', _onClick);
      _raiz.querySelector('.sv-otro').addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = e.target.querySelector('input');
        const cmd = inp.value.trim();
        if (!cmd) { inp.focus(); return; }
        ejecutar({ comando: cmd, etiqueta: cmd }).then((ok) => { if (ok) inp.value = ''; });
      });
      const chip = _host.querySelector('.sv-chip') || _host;
      _pop = global.ui.popover(chip, _raiz, { lado: 'bottom', alinear: 'end', clase: 'sv-pop', foco: false,
        onClose: () => { _pop = null; _raiz = null; _cerrarRegistro(); } });
      _pintarLista();
      _leer();
    }
    if (opts.registro != null) _abrirRegistro(opts.registro);
    if (opts.escribir || (_serv && !_serv.length && !_cmds.length)) _raiz?.querySelector('.sv-otro input')?.focus();
  }
  function cerrar() { _pop?.close(false); }
  function alternar() { if (_pop) cerrar(); else abrir(); }

  const _btn = (act, icono, tip, extra = '') =>
    `<button class="btn-icon btn-icon--sm" type="button" data-act="${act}" data-tip="${esc(t(tip))}" aria-label="${esc(t(tip))}"${extra}>${ic(icono)}</button>`;

  function _filaServicio(s) {
    const ocupado = _ocupados.has(s.id);
    const nuestro = s.clase !== 'puerto';
    const punto = ocupado || s.estado === 'arrancando' ? '<span class="spinner"></span>'
      : `<span class="dot${s.estado === 'corriendo' ? ' dot--run' : s.estado === 'caido' ? ' dot--err' : ''}"></span>`;
    const det = [P.textoEstado(s, t), s.comando && !s.comando.startsWith(s.nombre.replace(/…$/, '')) ? s.comando : '', s.carpeta].filter(Boolean);
    const abierto = _reg && String(_reg.tid) === String(s.terminal_id) && nuestro;
    const principal = s.url && s.estado === 'corriendo'
      ? `<button class="btn btn--sm" type="button" data-act="abrir">${esc(t('Abrir'))}</button>`
      : s.clase === 'terminal' ? `<button class="btn btn--sm" type="button" data-act="mostrar">${esc(t('Mostrar'))}</button>`
        : s.estado === 'caido' || s.estado === 'terminado' ? `<button class="btn btn--sm" type="button" data-act="reiniciar"${ocupado ? ' disabled' : ''}>${esc(t('Reintentar'))}</button>` : '';
    return `<div class="sv-item" data-id="${esc(s.id)}">
        <div class="sv-fila">
          ${s.clase === 'terminal' && global.cliLogo ? `<span class="sv-logo">${global.cliLogo(s.tipo_ia, 16)}</span>` : `<span class="sv-punto">${punto}</span>`}
          <span class="sv-tx"><b>${esc(s.nombre)}</b><small>${esc(det[0])}${det.slice(1).map((d) => ` · <code>${esc(d)}</code>`).join('')}</small></span>
          <span class="sv-acts">
            ${principal}
            ${nuestro ? _btn('registro', 'list-checks', 'Registro', ` aria-pressed="${!!abierto}"`) : (s.terminal_id ? _btn('ir', 'terminal', 'Ir a su terminal') : '')}
            ${s.clase === 'servicio' && s.estado !== 'caido' && s.estado !== 'terminado' ? _btn('reiniciar', 'refresh', 'Reiniciar', ocupado ? ' disabled' : '') : ''}
            ${s.clase === 'terminal' ? '' : _btn('detener', s.estado === 'caido' || s.estado === 'terminado' ? 'x' : 'square', s.estado === 'caido' || s.estado === 'terminado' ? 'Quitar de la lista' : 'Detener', ocupado ? ' disabled' : '')}
            ${_btn('mas', 'dots-h', 'Más acciones')}
          </span>
        </div>
        ${s.estado === 'caido' && s.error ? `<p class="sv-error">${esc(s.error)}</p>` : ''}
        ${abierto ? '<pre class="sv-log" tabindex="0"></pre>' : ''}
      </div>`;
  }

  function _filaComando(c, i) {
    const ocupado = _ocupados.has(`c${c.carpeta}|${c.comando}`);
    return `<div class="sv-cmd" data-i="${i}">
        <button class="sv-cmd__b" type="button" data-act="ejecutar"${ocupado ? ' disabled' : ''}>
          ${ocupado ? '<span class="spinner"></span>' : ic('play')}
          <span class="sv-tx"><b>${esc(c.etiqueta)}</b>${c.etiqueta === c.comando ? '' : `<small><code>${esc(c.comando)}</code></small>`}</span>
        </button>
        ${c.propio ? _btn('olvidar', 'x', 'Olvidar este comando') : ''}
      </div>`;
  }

  function _pintarLista() {
    if (!_raiz) return;
    const lista = _raiz.querySelector('.sv-lista');
    if (_serv == null) { lista.innerHTML = '<div class="sv-cargando"><span class="spinner"></span></div>'; return; }
    const filas = P.ordenar(_serv);
    const logPrevio = lista.querySelector('.sv-log');      // keep its scroll and selection across repaints
    lista.innerHTML =
      (filas.length ? `<h3 class="sv-h">${esc(t('Servicios'))}</h3>${filas.map(_filaServicio).join('')}` : '')
      + (_cmds.length ? `<h3 class="sv-h">${esc(filas.length ? t('También podés ejecutar') : t('Ejecutar el proyecto'))}</h3>${_cmds.map(_filaComando).join('')}`
        : (filas.length ? '' : `<p class="sv-nada">${esc(t('No encontré cómo se ejecuta este proyecto. Escribí el comando y queda guardado.'))}</p>`));
    const inp = _raiz.querySelector('.sv-otro input');
    inp.placeholder = _cmds.length || filas.length ? t('Otro comando…') : t('Comando, por ejemplo: npm run dev');
    const log = lista.querySelector('.sv-log');
    if (log && logPrevio) log.replaceWith(logPrevio);
    else if (log) _pintarRegistro();
    if (_reg && !log) _cerrarRegistro();
    _pop?.reubicar?.();
  }

  // ── Actions ────────────────────────────────────────────────────────
  function _onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    const fc = b.closest('.sv-cmd');
    if (fc) {
      const c = _cmds[+fc.dataset.i];
      if (!c) return;
      if (act === 'ejecutar') ejecutar(c);
      else _api(`/api/projects/${_pid}/servicios/comandos`, { method: 'DELETE', body: JSON.stringify({ comando: c.comando, carpeta: c.carpeta }) }).then(_leer, _error);
      return;
    }
    const s = (_serv || []).find((x) => x.id === b.closest('.sv-item')?.dataset.id);
    if (!s) return;
    if (act === 'abrir') { cerrar(); abrirEnNavegador(s.url); }
    else if (act === 'registro') { if (_reg && String(_reg.tid) === String(s.terminal_id)) { _cerrarRegistro(); _pintarLista(); } else _abrirRegistro(s.terminal_id); }
    else if (act === 'reiniciar') _sobre(s, `/api/servicios/${s.terminal_id}/reiniciar`);
    else if (act === 'detener') _detener(s);
    else if (act === 'mostrar') mostrarEnMosaico(s.terminal_id);
    else if (act === 'ir') { cerrar(); global.JarvisIrATerminal?.(_pid, s.terminal_id); }
    else if (act === 'mas') _menu(b, s, e.detail === 0);
  }

  function _menu(anchor, s, teclado) {
    global.ui.menu(anchor, [
      s.url ? { label: t('Abrir en tu navegador'), icon: 'external-link', onSelect: () => global.open(s.url, '_blank', 'noopener') } : null,
      s.url ? { label: t('Copiar dirección'), icon: 'copy', onSelect: () => _copiar(s.url) } : null,
      s.comando ? { label: t('Copiar comando'), icon: 'copy', onSelect: () => _copiar(s.comando) } : null,
      s.segundo_plano ? { label: t('Mostrar en el mosaico'), icon: 'terminal', onSelect: () => mostrarEnMosaico(s.terminal_id) } : null,
      s.clase === 'terminal' ? '-' : null,
      s.clase === 'terminal' ? { label: t('Cerrar terminal'), icon: 'x', danger: true, onSelect: () => _cerrarTerminal(s) } : null,
    ].filter(Boolean), { lado: 'bottom', alinear: 'end', teclado });
  }
  async function _copiar(texto) {
    try { await navigator.clipboard.writeText(texto); global.toast?.(t('Copiado'), 'success', 1400); }
    catch { global.toast?.(texto, 'info'); }
  }

  async function _sobre(s, ruta, body) {
    if (_ocupados.has(s.id)) return false;
    _ocupados.add(s.id);
    _pintarLista();
    try { await _post(ruta, body); return true; }
    catch (e) { _error(e); return false; }
    finally { _ocupados.delete(s.id); await _leer(); _pintarLista(); }
  }

  async function _detener(s) {
    if (s.clase === 'puerto') {        // Jarvis didn't start it: say what dies, then only that port's process
      const ok = await global.confirmar(
        t('Se termina el proceso que atiende en :{p} ({n}).').replace('{p}', s.puerto).replace('{n}', () => s.nombre),
        { titulo: t('¿Detener este servidor?'), confirmText: t('Detener'), peligro: true });
      if (!ok) return;
      await _sobre(s, `/api/projects/${_pid}/servicios/cerrar-puerto`, { puerto: s.puerto });
      return;
    }
    if (_reg && String(_reg.tid) === String(s.terminal_id)) _cerrarRegistro();
    await _sobre(s, `/api/servicios/${s.terminal_id}/detener`);
  }

  async function _cerrarTerminal(s) {
    const ok = await global.confirmar(t('Se cierra {n} y lo que esté corriendo adentro.').replace('{n}', () => s.nombre),
      { titulo: t('¿Cerrar esta terminal?'), confirmText: t('Cerrar'), peligro: true });
    if (!ok) return;
    try { await _api(`/api/terminals/${s.terminal_id}`, { method: 'DELETE' }); } catch (e) { _error(e); }
    _leer();
  }

  /** Starts one of the project's commands. Resolves true if it was started. */
  async function ejecutar(c) {
    const clave = `c${c.carpeta || ''}|${c.comando}`;
    if (_pid == null || _ocupados.has(clave)) return false;
    _ocupados.add(clave);
    _pintarLista();
    try {
      await _post(`/api/projects/${_pid}/servicios`, { comando: c.comando, carpeta: c.carpeta || '', nombre: c.etiqueta || '' });
      return true;
    } catch (e) { _error(e); return false; }
    finally { _ocupados.delete(clave); await _leer(); _pintarLista(); }
  }

  /** «Mostrar en el mosaico»: the terminal comes back to the grid (its card
   *  arrives with the WS event `terminal_creada`). */
  async function mostrarEnMosaico(tid) {
    try {
      const fila = await _post(`/api/terminals/${tid}/segundo-plano`, { activo: false });
      cerrar();
      global.agregarTarjetaTerminal?.(fila);
      global.actualizarVista?.();
      global.JarvisIrATerminal?.(_pid, tid);
    } catch (e) { _error(e); }
  }

  function abrirEnNavegador(url) {
    global.JarvisDock?.open?.('preview');
    global.WebPreview?.init?.(document.getElementById('jw-pane-preview'));
    global.WebPreview?.abrirLink?.(url);
  }

  // ── Log ────────────────────────────────────────────────────────────
  function _abrirRegistro(tid) {
    _cerrarRegistro();
    _reg = { tid, timer: 0, texto: null };
    _pintarLista();
    _leerRegistro();
  }
  function _cerrarRegistro() { if (_reg) { clearTimeout(_reg.timer); _reg = null; } }

  async function _leerRegistro() {
    const reg = _reg;
    if (!reg) return;
    if (!document.hidden) {
      try {
        const { texto } = await _api(`/api/servicios/${reg.tid}/registro`);
        if (_reg !== reg) return;
        if (texto !== reg.texto) { reg.texto = texto; _pintarRegistro(); }
      } catch { if (_reg === reg) { _cerrarRegistro(); _leer(); } return; }
    }
    if (_reg === reg) reg.timer = setTimeout(_leerRegistro, 1000);
  }

  function _pintarRegistro() {
    const el = _raiz?.querySelector('.sv-log');
    if (!el || !_reg) return;
    // follows the end, unless you scrolled up to read or are selecting text
    const abajo = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    const sel = global.getSelection?.();
    if (sel && !sel.isCollapsed && el.contains(sel.anchorNode)) return;
    el.innerHTML = _reg.texto == null ? '<span class="spinner"></span>' : (P.ansiAHtml(_reg.texto) || esc(t('Todavía no escribió nada.')));
    if (abajo) el.scrollTop = el.scrollHeight;
    _pop?.reubicar?.();
  }

  global.JarvisServicios = {
    _pure: P, init, cargar, refrescar, abrir, cerrar, alternar, ejecutar, mostrarEnMosaico, abrirEnNavegador,
    lista: () => _serv || [], comandos: () => _cmds, listo: () => _serv != null,
  };
})(typeof window !== 'undefined' ? window : globalThis);
