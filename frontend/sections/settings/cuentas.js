// JARVIS — Settings → «Cuentas y modelos» (window.JarvisCuentas).
// One page, top to bottom: «Tus suscripciones» — one row per saved account of any
// CLI, with its usage and «Usar»; the row opens every usage window, the email and
// the actions —, what to do when an account hits its limit (rotation), and «Otras
// compañías» (modelos.js: API keys, local servers, OpenCode).
// Linking an account is a dialog with four flows (manual, device code, paste code,
// browser callback); the server detects the login and saves the account by itself
// (WS cuenta_agregada → onCuentaAgregada).
// Data: GET /api/cuentas (4 s while the page is open: a login in a terminal shows
// up by itself) · /api/cuentas/uso (5 min server cache) · /api/cuentas/rotacion.
(() => {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const _t = (s) => window.JarvisI18n?.t?.(s) ?? s;
  const U = window.JarvisUsoCuentas;
  const _logo = (t) => (window.cliLogo ? window.cliLogo(t, 16) : '');

  let _altaCerrar = null;     // closes the linking dialog, if open
  let _altaResolver = null;   // «the account was detected» for that dialog
  let _gen = 0;               // each mount stops the previous one's loop

  async function _api(url, method = 'GET', body) {
    const opts = { method, headers: {} };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    const res = await fetch(url, opts);
    let data = null;
    try { data = await res.json(); } catch { /* no body */ }
    if (!res.ok) throw new Error((data && data.detail) || _t('Error del servidor'));
    return data;
  }

  /* ── Linking an account ─────────────────────────────────────── */
  async function conectar(cli, ctx) {
    const CI = window.JarvisCliInstalar;
    if (CI?.cliPorId?.(cli.tipo)?.instalado === false) {
      if (!(await window.confirmar?.(_t('Se abre una terminal que lo instala. Después volvé acá para conectar tu cuenta.'),
        { titulo: _t('Falta instalar {cli}').replace('{cli}', cli.label), confirmText: _t('Instalar') }))) return;
      window.JarvisSettings?.close?.();
      CI.instalar(cli.tipo);
      return;
    }
    window.toast?.(_t('Abriendo el inicio de sesión de {cli}…').replace('{cli}', cli.label), 'info');
    let r;
    try { r = await _api('/api/cuentas/login/iniciar', 'POST', { tipo: cli.tipo }); }
    catch (e) { window.toast?.(_t(e?.message) || _t('No se pudo abrir el inicio de sesión'), 'error'); return; }
    _alta(cli, r || {}, ctx);
  }

  // Drawn with the shared dialog primitives; `.cta-alta-overlay` stays on the scrim
  // (Settings' Esc yields to it).
  function _alta(cli, r, ctx) {
    _altaCerrar?.();
    const { paste, manual, codigo = null } = r;
    const x = (s) => esc(_t(s).replace('{cli}', cli.label));
    const desc = manual ? x('{cli} se conecta desde una terminal. Terminá ahí y la cuenta aparece sola acá.')
      : codigo ? x('Iniciá sesión en la página que se abrió y comprobá que muestre este código.')
      : paste ? x('Iniciá sesión en la página que se abrió y pegá acá el código que te da.')
      : x('Iniciá sesión en la página que se abrió. La cuenta aparece sola acá.');
    const valor = (attr, label, txt, cls = '') => `
      <div class="field"><span class="field__label">${x(label)}</span>
        <button type="button" class="cta-alta-val${cls}" ${attr} data-tip="${x('Copiar')}"><code data-i18n-skip>${esc(txt)}</code>${icon('copy', 14)}</button></div>`;
    const espera = `<p class="cta-alta-wait"><span class="spinner"></span>${x('Esperando que inicies sesión…')}</p>`;
    const cuerpo = manual ? valor('data-copiar', 'Comando', r.comando || '') + espera
      : codigo ? valor('data-copiar', 'Código', codigo, ' cta-alta-codigo') + espera
      : paste ? `<label class="field"><span class="field__label">${x('Código')}</span>
          <input type="text" class="input input--mono" id="cta-alta-codigo" spellcheck="false" autocomplete="off"></label>`
      : espera;
    const link = (primario) => r.url
      ? `<a class="btn btn--lg${primario ? ' btn--primary' : ''}" href="${esc(r.url)}" target="_blank" rel="noopener">${icon('external-link', 16)}${x('Abrir la página')}</a>` : '';
    const acciones = manual ? `<button type="button" class="btn btn--lg btn--primary" data-term>${icon('terminal', 16)}${x('Abrir una terminal')}</button>`
      : paste ? link(false) + `<button class="btn btn--lg btn--primary" data-codigo type="button">${x('Conectar')}</button>`
      : link(true);

    const ov = document.createElement('div');
    ov.className = 'cta-alta-overlay dialog-scrim';
    ov.innerHTML = `
      <div class="dialog dialog--sm cta-alta" role="dialog" aria-modal="true" aria-labelledby="cta-alta-t" tabindex="-1">
        <div class="dialog__header">
          <h2 class="dialog__title cta-alta-title" id="cta-alta-t"><span class="cta-alta-logo">${window.cliLogo ? window.cliLogo(cli.tipo, 18) : ''}</span>${x('Conectar {cli}')}</h2>
          <p class="dialog__desc">${desc}</p>
        </div>
        <button class="btn-icon btn-icon--sm dialog__close" data-x type="button" aria-label="${x('Cerrar')}" data-tip="${x('Cerrar')}" data-tip-kbd="Esc">${icon('x', 14)}</button>
        <div class="dialog__body cta-alta-body">${cuerpo}<p class="cta-alta-estado" id="cta-alta-estado" role="status"></p></div>
        ${acciones ? `<div class="dialog__footer">${acciones}</div>` : ''}
      </div>`;
    document.body.appendChild(ov);
    const $ = (s) => ov.querySelector(s);
    const estado = $('#cta-alta-estado');
    let exito = false;
    const cerrar = () => {
      ov.remove(); document.removeEventListener('keydown', onKey, true);
      _altaCerrar = _altaResolver = null;
      // Closing aborts the login in progress (its watcher and hidden PTY). Not the
      // manual one: the person may be halfway through it in the terminal.
      if (!manual && !exito) _api('/api/cuentas/login/cancelar', 'POST', { tipo: cli.tipo }).catch(() => {});
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); } };
    document.addEventListener('keydown', onKey, true);
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) cerrar(); });
    $('[data-x]').addEventListener('click', cerrar);
    $('[data-copiar]')?.addEventListener('click', () =>
      navigator.clipboard?.writeText(codigo || r.comando || '').then(() => window.toast?.(_t('Copiado'), 'success')).catch(() => {}));

    $('[data-term]')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget, pid = ctx.proyecto?.();
      if (!pid) { estado.textContent = _t('Abrí un proyecto primero: la terminal se abre ahí.'); return; }
      btn.setAttribute('aria-busy', 'true');
      try {
        const creadas = await _api(`/api/projects/${pid}/terminals/batch`, 'POST', {
          terminales: [{ nombre: _t('Conectar {cli}').replace('{cli}', cli.label), tipo_ia: 'manual' }], comando: r.comando || '' });
        (creadas || []).forEach((t) => window.agregarTarjetaTerminal?.(t));
        window.actualizarVista?.();
        cerrar();
        window.JarvisSettings?.close?.();
        window.toast?.(_t('Iniciá sesión en la terminal nueva: la cuenta se guarda sola.'), 'info', 7000);
      } catch (err) { btn.removeAttribute('aria-busy'); estado.textContent = _t(err?.message || 'No se pudo abrir la terminal'); }
    });

    const inp = $('#cta-alta-codigo');
    const enviar = async () => {
      const cod = (inp?.value || '').trim();
      if (!cod) { inp?.focus(); return; }
      estado.textContent = _t('Comprobando…');
      try { await _api('/api/cuentas/login/codigo', 'POST', { tipo: cli.tipo, codigo: cod }); }
      catch (e) { estado.textContent = _t(e?.message || 'No se pudo enviar el código'); return; }
      estado.innerHTML = `<span class="spinner"></span>${x('Conectando…')}`;
    };
    $('[data-codigo]')?.addEventListener('click', enviar);
    inp?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); enviar(); } });
    (inp || ov.querySelector('.dialog'))?.focus();

    _altaCerrar = cerrar;
    _altaResolver = (data) => {
      if (data && data.tipo && data.tipo !== cli.tipo) return;
      exito = true;
      estado.innerHTML = `<span class="dot dot--run"></span>${x('Cuenta conectada')}`;
      setTimeout(cerrar, 1300);
    };
  }

  /* ── The page ───────────────────────────────────────────────── */
  function montar(hoja, ctx = {}) {
    const gen = ++_gen;
    let abierta = null;      // account whose detail is open (id)
    let clis = null;         // null = loading
    let firma = '';
    let uso = null;          // {account_id: usage}; null = loading
    let usoErr = false, usoLlego = 0, usoCargando = false;
    let rot = null;          // {activa, seguir}
    const vivo = () => gen === _gen && hoja.isConnected && ctx.visible?.() !== false && !document.hidden;

    const wrap = document.createElement('div');
    wrap.className = 'cu';
    const otras = document.createElement('div');
    otras.className = 'cu';
    hoja.append(wrap, otras);
    window.JarvisModelos?.montar?.(otras, { proyecto: ctx.proyecto });

    const buscar = (id) => (clis || []).flatMap((c) => c.cuentas || []).find((a) => String(a.id) === String(id));
    const cliDe = (tipo) => (clis || []).find((c) => c.tipo === tipo);

    const usoDe = (c, a) => {
      if (!U) return { estado: 'no_soportado', ventanas: [] };
      const u = U.usoDeCuenta(uso, { id: a.id, tipo: c.tipo });
      return (usoErr && u && !uso?.[String(a.id)] && U.soportaUso(c.tipo)) ? { estado: 'error', ventanas: [] } : u;
    };

    // One row per account; the row opens its detail, «Usar» stays outside that
    // button (no nested controls).
    function fila(c, a) {
      const on = String(a.id) === String(abierta);
      const u = usoDe(c, a);
      const plan = window.JarvisSidebarPure.nombrePlan(u && u.plan);
      return `
      <div class="cu-row${on ? ' abierta' : ''}" data-tipo="${esc(c.tipo)}">
        <div class="cu-line">
          <button class="cu-main" type="button" data-act="detalle" data-id="${a.id}" aria-expanded="${on}" aria-controls="cu-det-${a.id}">
            <span class="cu-logo">${_logo(c.tipo)}</span>
            <span class="cu-n"><span class="cu-n-t" data-i18n-skip>${esc(a.label || a.email || _t('Sin nombre'))}</span>
              <span class="cu-n-s"><span>${esc(c.label)}</span>${plan ? `<span class="cu-plan">${esc(plan)}</span>` : ''}</span></span>
            ${U ? U.htmlVentanas(u, { compacto: true }) : ''}
          </button>
          <span class="cu-acc">${a.activa
            ? `<span class="cu-on"><span class="dot dot--run"></span>${esc(_t('En uso'))}</span>`
            : `<button class="btn btn--sm" type="button" data-act="usar" data-id="${a.id}">${esc(_t('Usar'))}</button>`}</span>
        </div>
        ${on ? detalle(c, a, u) : ''}
      </div>`;
    }

    function detalle(c, a, u) {
      const vencida = ['token_vencido', 'sin_credencial'].includes(u && u.estado);
      return `
        <div class="cu-det" id="cu-det-${a.id}">
          ${U ? U.htmlVentanas(u) : ''}
          ${a.email && a.email !== a.label ? `<p class="cu-mail" data-i18n-skip>${esc(a.email)}</p>` : ''}
          <div class="cu-det-acc">
            <button class="btn btn--sm" data-act="renombrar" data-id="${a.id}" type="button">${esc(_t('Cambiar el nombre'))}</button>
            ${vencida ? `<button class="btn btn--sm" data-act="conectar" data-tipo="${esc(c.tipo)}" type="button">${esc(_t('Volver a iniciar sesión'))}</button>` : ''}
            <button class="btn btn--sm btn--danger" data-act="eliminar" data-id="${a.id}" type="button">${esc(_t('Quitar'))}</button>
          </div>
        </div>`;
    }

    function pintar() {
      if (clis === null) { wrap.innerHTML = `<p class="sx-loading"><span class="spinner"></span>${esc(_t('Cargando cuentas…'))}</p>`; return; }
      const filas = clis.flatMap((c) => (c.cuentas || []).map((a) => fila(c, a))).join('');
      const avisos = clis.filter((c) => c.home_sin_guardar).map((c) => `
        <div class="cu-aviso"><span class="cu-aviso-t">${_logo(c.tipo)}${esc(_t('Ya iniciaste sesión en {cli} en esta computadora').replace('{cli}', c.label))}</span>
          <button class="btn btn--sm" type="button" data-act="vincular" data-tipo="${esc(c.tipo)}">${esc(_t('Usar esa cuenta'))}</button></div>`).join('');
      const hay = !!(filas || avisos);
      wrap.innerHTML = `
        <section class="sx-grp" data-key="${esc('Tus suscripciones')}">
          <div class="sx-grp-h"><h3 class="group-title">${esc(_t('Tus suscripciones'))}</h3>
            ${filas ? `<span class="sx-grp-aside"><span class="cu-upd" id="cu-upd"></span>
              <button class="btn-icon btn-icon--sm" id="cu-ref" type="button" data-act="uso-refrescar" data-tip="${esc(_t('Actualizar el uso'))}" aria-label="${esc(_t('Actualizar el uso'))}">${icon('refresh', 14)}</button></span>` : ''}</div>
          <div class="group">${hay ? avisos + filas : `<div class="cu-vacio"><p>${esc(_t('Conectá la cuenta que ya pagás (Claude, ChatGPT, Gemini, Grok, Cursor…) y tus terminales y agentes la usan.'))}</p></div>`}
            <div class="cu-pie"><button class="btn${filas ? ' btn--ghost' : ' btn--primary'}" type="button" data-act="elegir" aria-haspopup="menu">${icon('plus', 16)}${esc(_t(filas ? 'Conectar otra cuenta' : 'Conectar una cuenta'))}</button></div></div>
        </section>
        <div id="cu-rot"></div>`;
      pintarRot(); pintarActualizado(); girar(usoCargando);
    }

    // When what is shown was MEASURED (the oldest `visto`), not when it arrived.
    function pintarActualizado() {
      const el = wrap.querySelector('#cu-upd');
      if (el) el.textContent = (uso && U) ? U.actualizadoHace(U.medidoEn(uso, usoLlego || null)) : '';
    }
    function girar(on) {
      const b = wrap.querySelector('#cu-ref');
      if (b) { b.setAttribute('aria-busy', String(!!on)); b.disabled = !!on; }
    }

    function pintarRot() {
      const el = wrap.querySelector('#cu-rot');
      if (!el) return;
      const hay = (clis || []).some((c) => (c.cuentas || []).length);
      if (!rot || !hay) { el.innerHTML = ''; return; }
      const { grupo, fila: f, sw } = window.JarvisSettings.piezas;
      el.innerHTML = grupo('Al llegar al límite',
        f('Pasar a tu otra cuenta', 'Si una cuenta se queda sin cuota, sigue con la siguiente de la misma IA.', sw('cu-rot-sw', rot.activa, _t('Pasar a tu otra cuenta')))
        + (rot.activa ? f('Seguir el trabajo sin preguntarte', 'El agente continúa solo donde quedó: gasta cuota de la cuenta nueva.', sw('cu-seguir-sw', rot.seguir, _t('Seguir el trabajo sin preguntarte'))) : ''),
        { key: 'Al llegar al límite' });
      const guardar = async (e, cuerpo) => {
        e.target.disabled = true;
        try { rot = rotDe(await _api('/api/cuentas/rotacion', 'PUT', cuerpo)) || { ...rot, ...cuerpo }; }
        catch (err) { window.toast?.(_t(err?.message || 'No se pudo guardar'), 'error'); }
        if (wrap.isConnected) pintarRot();
      };
      el.querySelector('#cu-rot-sw')?.addEventListener('change', (e) => guardar(e, { activa: e.target.checked }));
      el.querySelector('#cu-seguir-sw')?.addEventListener('change', (e) => guardar(e, { seguir: e.target.checked }));
    }
    const rotDe = (d) => (d && typeof d.activa === 'boolean') ? { activa: d.activa, seguir: d.seguir === true } : null;

    async function cargarUso(forzar) {
      if (usoCargando) return;
      usoCargando = true; girar(true);
      const antes = JSON.stringify(uso) + usoErr;
      try { uso = (await _api(`/api/cuentas/uso${forzar ? '?refrescar=1' : ''}`))?.cuentas || {}; usoErr = false; }
      catch { if (!uso) { uso = {}; usoErr = true; } if (forzar) window.toast?.(_t('No se pudo consultar el uso'), 'error'); }
      usoLlego = Date.now(); usoCargando = false;
      if (!wrap.isConnected) return;
      if (JSON.stringify(uso) + usoErr !== antes) pintar();
      else { girar(false); pintarActualizado(); }
    }

    async function recargar() {
      let d;
      try { d = await _api('/api/cuentas'); }
      catch {
        if (clis === null) wrap.innerHTML = `<p class="sx-error"><span class="dot dot--err"></span>${esc(_t('No se pudieron cargar las cuentas.'))}</p>`;
        return;
      }
      if (gen !== _gen || !wrap.isConnected) return;
      const nueva = JSON.stringify(d.clis || []);
      if (nueva === firma) return;       // nothing changed: no flicker
      firma = nueva; clis = d.clis || [];
      pintar();
    }

    // The page's one loop, every 4 s: accounts, «hace N min», and the usage again
    // once what is shown is older than the server's cache.
    const alVolver = () => { if (vivo()) recargar(); };
    const tick = setInterval(() => {
      if (gen !== _gen || !wrap.isConnected) { clearInterval(tick); window.removeEventListener('focus', alVolver); return; }
      if (!vivo()) return;
      recargar(); pintarActualizado();
      if (!usoCargando && usoLlego && Date.now() - usoLlego > 300000) cargarUso();
    }, 4000);
    window.addEventListener('focus', alVolver);

    async function diagnosticar() {
      const pre = document.createElement('pre');
      pre.className = 'cu-diag';
      pre.setAttribute('data-i18n-skip', '');
      pre.textContent = _t('Revisando…');
      window.ui?.dialogo?.({ titulo: _t('Mi cuenta no aparece'), cuerpo: pre, ancho: 'lg',
        descripcion: _t('Dónde buscó Jarvis la sesión de cada programa. No muestra claves.'),
        acciones: [{ texto: _t('Cerrar'), valor: null }] });
      const partes = [];
      for (const c of clis.filter((k) => !(k.cuentas || []).length)) {
        try {
          const d = await _api(`/api/cuentas/diagnostico/${encodeURIComponent(c.tipo)}`);
          partes.push([`${c.label} — ${d.logueado ? _t('sesión encontrada') : _t('sin sesión')}${d.email ? ' · ' + d.email : ''}`,
            ...(d.archivos || []).map((a) => `  ${a.existe ? '✓' : '✗'} ${a.ruta}`), ...(d.pistas || []).map((p) => `  → ${p}`)].join('\n'));
        } catch { /* one that fails doesn't hide the others */ }
        pre.textContent = partes.join('\n\n') || _t('No hay nada para revisar.');
      }
    }

    function elegir(anchor, teclado) {
      window.ui?.menu?.(anchor, [
        ...clis.map((c) => ({ label: c.label, icon: _logo(c.tipo), onSelect: () => conectar(c, ctx) })),
        '-', { label: _t('Mi cuenta no aparece…'), icon: 'info', onSelect: diagnosticar },
      ], { lado: 'bottom', alinear: 'start', teclado });
    }

    async function accion(b, e) {
      const { act, id, tipo } = b.dataset;
      if (act === 'detalle') {
        abierta = String(abierta) === String(id) ? null : id;
        pintar();
        wrap.querySelector(`.cu-main[data-id="${CSS.escape(String(id))}"]`)?.focus();
        return;
      }
      if (act === 'uso-refrescar') return cargarUso(true);
      if (act === 'elegir') return elegir(b, e.detail === 0);
      if (act === 'conectar') return conectar(cliDe(tipo), ctx);
      try {
        if (act === 'vincular') {
          const c = cliDe(tipo);
          await _api('/api/cuentas', 'POST', { tipo, label: c?.email_actual || c?.label || tipo });
          window.toast?.(_t('Cuenta conectada'), 'success');
        } else if (act === 'usar') {
          const r = await _api(`/api/cuentas/${id}/usar`, 'POST');
          window.toast?.(_t('Ahora {cli} usa «{label}», desde el próximo mensaje').replace('{label}', r?.label || '').replace('{cli}', cliDe(r?.tipo)?.label || ''), 'success');
        } else if (act === 'renombrar') {
          const label = await window.pedirTexto?.('', { titulo: _t('Nombre de la cuenta'), valor: buscar(id)?.label || '', confirmText: _t('Guardar') });
          if (!label) return;
          await _api(`/api/cuentas/${id}`, 'PUT', { label });
        } else if (act === 'eliminar') {
          const a = buscar(id);
          if (!(await window.confirmar?.(_t('Jarvis deja de usarla. No cierra tu sesión en el programa.'),
            { titulo: _t('¿Quitar «{x}»?').replace('{x}', a?.label || a?.email || ''), confirmText: _t('Quitar'), peligro: true }))) return;
          await _api(`/api/cuentas/${id}`, 'DELETE');
          abierta = null;
        }
      } catch (err) { window.toast?.(_t(err?.message || 'No se pudo completar la acción'), 'error'); }
      await recargar();
    }
    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (b && wrap.contains(b) && !b.disabled) accion(b, e);
    });

    pintar();
    recargar().then(() => cargarUso());
    _api('/api/cuentas/rotacion').then((d) => { rot = rotDe(d); if (wrap.isConnected) pintarRot(); }).catch(() => {});
  }

  window.JarvisCuentas = {
    montar,
    desmontar() { _gen++; },
    onCuentaAgregada(data) { try { _altaResolver?.(data); } catch { /* the dialog is gone */ } },
  };
})();
