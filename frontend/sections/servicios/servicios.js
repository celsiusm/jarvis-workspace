// JARVIS — «Ejecutar» (#jw-servicios, title bar): runs the project and says what is running.
//
// One click runs the project's command in the background and opens its page when it is up.
// If there are several and none was chosen before, the click opens the list to choose. While
// something runs the button says «Ejecutando» and the same list has open, log and stop.
// Servers that agents start inside terminals are in it too.
//
// Data: GET /api/projects/{id}/servicios, read again on the WS events `servicios_cambio` and
// `dev_server_detectado|caido` (shell/eventos.js). There is no poll: only an OPEN log reads
// its screen, once a second. Window event `jw-servicios` for the browser tab.
(function (global) {
  'use strict';
  const P = global.JarvisServiciosPure;
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const esc = global.ui.esc;
  const ic = (n, s = 14) => global.icon(n, s);

  let _host = null, _pid = null, _serv = null, _cmds = [], _pop = null, _raiz = null;
  let _reg = null;                        // the open log: {tid, timer, texto}
  let _deb = 0, _pedido = 0;
  const _ocupados = new Set();            // rows and commands with a request on its way
  const _abrirAlSubir = new Set();        // terminal ids started from here: their page opens by itself

  async function _api(ruta, metodo, body) {
    const r = await fetch(ruta, metodo && { method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    if (r.status === 204) return null;
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error(typeof d?.detail === 'string' ? d.detail : `HTTP ${r.status}`);
    return d;
  }
  const _error = (e) => { global.toast?.(e.message, 'error', null, { asunto: 'ejecutar' }); return false; };

  // ── Data ───────────────────────────────────────────────────────────
  function init(host) {
    _host = host || document.getElementById('jw-servicios');
    if (!_host) return;
    _host.addEventListener('click', (e) => {
      if (e.target.closest('.sv-mas')) alternar();
      else if (e.target.closest('.sv-chip')) _alHacerClic();
    });
    global.addEventListener('jarvis:lang', () => { _pintarBoton(); _leer(); });
  }
  function cargar(pid) {
    if (String(pid) !== String(_pid)) { cerrar(); _serv = null; _cmds = []; }
    _pid = pid;
    _pintarBoton();
    return _leer();
  }
  /** Something changed on the server: one reading for a burst of events. */
  function refrescar() { clearTimeout(_deb); _deb = setTimeout(_leer, 150); }

  async function _leer() {
    if (!_host || _pid == null) return;
    const pid = _pid, n = ++_pedido;
    try {
      const d = await _api(`/api/projects/${pid}/servicios`);
      if (n !== _pedido || String(pid) !== String(_pid)) return;      // the project changed on the way
      const antes = _serv;
      _serv = d.servicios || [];
      _cmds = d.comandos || [];
      _pintarBoton();
      _pintarLista();
      global.dispatchEvent(new CustomEvent('jw-servicios', { detail: { servicios: _serv, comandos: _cmds } }));
      for (const s of P.abribles(_serv)) if (_abrirAlSubir.delete(s.terminal_id)) abrirEnNavegador(s.url);
      P.novedades(antes, _serv).forEach(_contar);
    } catch { /* the server is restarting: the next event brings it */ }
  }

  function _contar({ tipo, s }) {
    if (tipo === 'caido') {
      _abrirAlSubir.delete(s.terminal_id);
      if (_pop) return;                                    // its row is on screen
      global.toast?.(`${t('{n} se cayó').replace('{n}', () => s.nombre)}${s.error ? `: ${s.error}` : ''}`, 'error', 10000,
        { asunto: 'ejecutar', accion: { texto: t('Ver registro'), alHacer: () => abrir({ registro: s.terminal_id }) } });
    }
  }

  // ── Button ─────────────────────────────────────────────────────────
  const _CHEV = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  const principal = () => _cmds.find((c) => c.principal) || null;

  function _pintarBoton() {
    if (!_host) return;
    if (_serv == null) { _host.replaceChildren(); return; }
    if (!_host.firstElementChild) {
      _host.innerHTML = `<button class="btn btn--sm btn--ghost sv-chip" type="button" data-i18n-skip></button>
        <button class="btn-icon btn-icon--sm sv-mas" type="button" aria-haspopup="dialog" data-i18n-skip>${_CHEV}</button>`;
    }
    const [chip, mas] = _host.children;
    const b = P.boton(_serv, t), listo = principal(), arranca = b.estado === 'arrancando' || _ocupados.size > 0;
    const html = `${arranca ? '<span class="spinner"></span>' : b.estado === 'corriendo' ? '<span class="dot dot--run"></span>' : b.estado === 'caido' ? '<span class="dot dot--err"></span>' : ic('play')}<span class="sv-chip-t">${esc(b.texto)}</span>`;
    if (chip._html !== html) { chip._html = html; chip.innerHTML = html; }     // untouched = its tooltip doesn't blink
    chip.classList.toggle('sv-chip--err', b.estado === 'caido');
    chip.dataset.tip = b.tip || (listo ? listo.etiqueta : t('Ejecutar el proyecto'));
    chip.setAttribute('aria-label', [b.texto, b.tip].filter(Boolean).join(': '));
    if (b.estado || !listo) chip.setAttribute('aria-haspopup', 'dialog'); else chip.removeAttribute('aria-haspopup');
    mas.hidden = !!b.estado || !listo;                    // then the button itself opens the list
    mas.dataset.tip = t('Otras formas de ejecutarlo');
    mas.setAttribute('aria-label', mas.dataset.tip);
  }
  async function _alHacerClic() {
    // An AI may have written the project a moment ago: look again before asking for a command.
    if (!_pop && !P.boton(_serv).estado && !principal()) await _leer();
    if (!_pop && !P.boton(_serv).estado && principal()) ejecutarPrincipal(); else alternar();
  }

  // ── The list ───────────────────────────────────────────────────────
  function abrir(opts = {}) {
    if (!_host || _pid == null || global.JarvisShell?.modo?.() === 'agente') return;
    if (!_pop) {
      _raiz = document.createElement('div');
      _raiz.className = 'sv';
      _raiz.dataset.i18nSkip = '';
      _raiz.innerHTML = `<div class="sv-lista"></div>
        <form class="sv-otro"><input class="input input--sm" type="text" spellcheck="false" autocomplete="off" maxlength="1000" aria-label="${esc(t('Otro comando…'))}">
          <button class="btn btn--sm" type="submit">${esc(t('Ejecutar'))}</button></form>`;
      _raiz.addEventListener('click', _onClick);
      _raiz.querySelector('.sv-otro').addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = e.target.querySelector('input'), comando = inp.value.trim();
        if (comando) ejecutar({ comando }).then((ok) => { if (ok) inp.value = ''; }); else inp.focus();
      });
      const p = global.ui.popover(_host.querySelector('.sv-mas:not([hidden])') || _host.querySelector('.sv-chip') || _host, _raiz,
        { lado: 'bottom', alinear: 'end', clase: 'sv-pop', foco: false, onClose: () => { _pop = _raiz = null; _cerrarRegistro(); } });
      if (!p.el) { _raiz = null; return; }
      _pop = p;
      _pintarLista();
      _leer();
    }
    if (opts.registro != null) _abrirRegistro(opts.registro);
    if (_serv && !_serv.length && !_cmds.length) _raiz.querySelector('.sv-otro input').focus();
  }
  function cerrar() { _pop?.close(false); }
  function alternar() { if (_pop) cerrar(); else abrir(); }

  const _accion = (act, texto, extra = '') => `<button class="btn btn--sm btn--ghost" type="button" data-act="${act}"${extra}>${esc(t(texto))}</button>`;

  function _filaServicio(s) {
    const espera = _ocupados.has(s.id), off = espera ? ' disabled' : '';
    const vivo = s.estado === 'corriendo' || s.estado === 'arrancando', nuestro = s.clase === 'servicio';
    const marca = espera || s.estado === 'arrancando' ? '<span class="spinner"></span>'
      : `<span class="dot${s.estado === 'corriendo' ? ' dot--run' : s.estado === 'caido' ? ' dot--err' : ''}"></span>`;
    const abierto = nuestro && _reg && String(_reg.tid) === String(s.terminal_id);
    return `<div class="sv-item" data-id="${esc(s.id)}">
        <div class="sv-fila"><span class="sv-marca">${marca}</span>
          <span class="sv-tx"><b>${esc(s.nombre)}</b><small${s.estado === 'caido' ? ' class="sv-porque"' : ''}>${esc(s.estado === 'caido' ? s.error || P.textoEstado(s, t) : P.textoEstado(s, t))}</small></span>
          <span class="sv-acts">
            ${s.url && s.estado === 'corriendo' ? `<button class="btn btn--sm" type="button" data-act="abrir">${esc(t('Abrir'))}</button>` : ''}
            ${nuestro && !vivo ? `<button class="btn btn--sm" type="button" data-act="reiniciar"${off}>${esc(t('Reintentar'))}</button>` : ''}
            ${nuestro ? _accion('registro', 'Registro', ` aria-pressed="${!!abierto}"`) : s.terminal_id ? _accion('ir', 'Ver terminal') : ''}
            ${_accion('detener', vivo ? 'Detener' : 'Quitar', off)}
            <button class="btn-icon btn-icon--sm" type="button" data-act="mas" aria-label="${esc(t('Más acciones'))}" data-tip="${esc(t('Más acciones'))}">${ic('dots-h')}</button>
          </span></div>
        ${abierto ? '<pre class="sv-log" tabindex="0"></pre>' : ''}
      </div>`;
  }
  function _filaComando(c, i) {
    const espera = _ocupados.has(_clave(c));
    return `<div class="sv-cmd" data-i="${i}">
        <button class="sv-cmd-b" type="button" data-act="ejecutar"${espera ? ' disabled' : ''}>${espera ? '<span class="spinner"></span>' : ic('play')}
          <span class="sv-cmd-t">${esc(c.etiqueta)}</span>${c.etiqueta === c.comando ? '' : `<code>${esc(c.comando)}</code>`}</button>
        ${c.propio ? `<button class="btn-icon btn-icon--sm" type="button" data-act="olvidar" aria-label="${esc(t('Olvidar este comando'))}" data-tip="${esc(t('Olvidar este comando'))}">${ic('x')}</button>` : ''}
      </div>`;
  }

  function _pintarLista() {
    if (!_raiz) return;
    const caja = _raiz.querySelector('.sv-lista');
    if (_serv == null) { caja.innerHTML = '<div class="sv-nada"><span class="spinner"></span></div>'; return; }
    const filas = P.ordenar(_serv), previo = caja.querySelector('.sv-log');      // keeps its scroll and selection
    caja.innerHTML = filas.map(_filaServicio).join('')
      + (_cmds.length ? `${filas.length ? `<h3 class="sv-h">${esc(t('También podés ejecutar'))}</h3>` : ''}${_cmds.map(_filaComando).join('')}`
        : filas.length ? '' : `<p class="sv-nada">${esc(t('No encontré cómo se ejecuta este proyecto. Escribí el comando y, si anda, queda guardado.'))}</p>`);
    _raiz.querySelector('.sv-otro input').placeholder = _cmds.length || filas.length ? t('Otro comando…') : t('Por ejemplo: npm run dev');
    const log = caja.querySelector('.sv-log');
    if (log && previo) log.replaceWith(previo); else if (log) _pintarRegistro();
    if (_reg && !log) _cerrarRegistro();
    _pop?.reubicar?.();
  }

  // ── Actions ────────────────────────────────────────────────────────
  function _onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act, fc = b.closest('.sv-cmd');
    if (fc) {
      const c = _cmds[+fc.dataset.i];
      if (act === 'ejecutar') ejecutar(c).then((ok) => { if (ok) cerrar(); });
      else _api(`/api/projects/${_pid}/servicios/comandos`, 'DELETE', { comando: c.comando, carpeta: c.carpeta }).then(_leer, _error);
      return;
    }
    const s = _serv.find((x) => x.id === b.closest('.sv-item')?.dataset.id);
    if (!s) return;
    if (act === 'abrir') { cerrar(); abrirEnNavegador(s.url); }
    else if (act === 'registro') { if (b.getAttribute('aria-pressed') === 'true') { _cerrarRegistro(); _pintarLista(); } else _abrirRegistro(s.terminal_id); }
    else if (act === 'reiniciar') _reiniciar(s);
    else if (act === 'detener') _detener(s);
    else if (act === 'ir') { cerrar(); global.JarvisIrATerminal?.(_pid, s.terminal_id); }
    else if (act === 'mas') _menu(b, s, e.detail === 0);
  }
  function _menu(ancla, s, teclado) {
    global.ui.menu(ancla, [
      s.clase === 'servicio' && s.estado === 'corriendo' ? { label: t('Reiniciar'), icon: 'refresh', onSelect: () => _reiniciar(s) } : null,
      s.url ? { label: t('Abrir en tu navegador'), icon: 'external-link', onSelect: () => global.open(s.url, '_blank', 'noopener') } : null,
      s.url ? { label: t('Copiar dirección'), icon: 'copy', onSelect: () => _copiar(s.url) } : null,
      s.comando ? { label: t('Copiar comando'), icon: 'copy', onSelect: () => _copiar(s.comando) } : null,
    ].filter(Boolean), { alinear: 'end', teclado });
  }
  async function _copiar(texto) {
    try { await navigator.clipboard.writeText(texto); global.toast?.(t('Copiado'), 'success', 1400); }
    catch { global.toast?.(texto, 'info'); }
  }

  /** One request at a time per row; the list says it is busy. Resolves to false if it failed. */
  async function _con(clave, pedir) {
    if (_ocupados.has(clave)) return false;
    _ocupados.add(clave);
    _pintarBoton(); _pintarLista();
    try { return (await pedir()) || true; } catch (e) { return _error(e); } finally { _ocupados.delete(clave); await _leer(); _pintarBoton(); _pintarLista(); }
  }
  async function _reiniciar(s) {
    if (s.estado !== 'corriendo') _abrirAlSubir.add(s.terminal_id);
    await _con(s.id, () => _api(`/api/servicios/${s.terminal_id}/reiniciar`, 'POST'));
  }
  async function _detener(s) {
    if (s.clase === 'puerto') {            // not started by «Ejecutar»: say what stops, and only that port's process
      const ok = await global.confirmar(t('Se termina el proceso que atiende en localhost:{p} ({n}).').replace('{p}', s.puerto).replace('{n}', () => s.nombre),
        { titulo: t('¿Detener este servidor?'), confirmText: t('Detener'), peligro: true });
      if (ok) await _con(s.id, () => _api(`/api/projects/${_pid}/servicios/cerrar-puerto`, 'POST', { puerto: s.puerto }));
      return;
    }
    if (_reg && String(_reg.tid) === String(s.terminal_id)) _cerrarRegistro();
    _abrirAlSubir.delete(s.terminal_id);
    await _con(s.id, () => _api(`/api/servicios/${s.terminal_id}/detener`, 'POST'));
  }

  const _clave = (c) => `c${c.carpeta || ''}|${c.comando}`;
  /** Runs one of the project's commands (or a typed one) and opens its page when it is up.
   *  Resolves to true if it was started. */
  async function ejecutar(c) {
    if (_pid == null) return false;
    return !!(await _con(_clave(c), async () => {
      const d = await _api(`/api/projects/${_pid}/servicios`, 'POST', { comando: c.comando, carpeta: c.carpeta || '', nombre: c.etiqueta || '' });
      _abrirAlSubir.add(d.terminal_id);
    }));
  }
  /** What a click on «Ejecutar» does when there is no doubt about the command. */
  async function ejecutarPrincipal() {
    const url = P.abribles(_serv)[0]?.url, c = principal();
    if (url) { abrirEnNavegador(url); return true; }
    if (c) return ejecutar(c);
    abrir();
    return false;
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
    // follows the end, unless the person scrolled up to read or is selecting
    const abajo = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    const sel = global.getSelection?.();
    if (sel && !sel.isCollapsed && el.contains(sel.anchorNode)) return;
    el.innerHTML = _reg.texto == null ? '<span class="spinner"></span>' : (P.ansiAHtml(_reg.texto) || esc(t('Todavía no escribió nada.')));
    if (abajo) el.scrollTop = el.scrollHeight;
    _pop?.reubicar?.();
  }

  global.JarvisServicios = {
    _pure: P, init, cargar, refrescar, abrir, cerrar, ejecutar, principal, ejecutarPrincipal, abrirEnNavegador,
    lista: () => _serv || [], comandos: () => _cmds, listo: () => _serv != null,
  };
})(typeof window !== 'undefined' ? window : globalThis);
