// JARVIS — Ajustes → «Cuentas y modelos» (window.JarvisCuentas): the accounts the person
// already pays, one row each: whose it is, how much is used (in words) and, with several
// of the same AI, which one is in use. Below: what to do when one runs out, and the other
// models (modelos.js). Connecting is one dialog (page to sign in, code to paste or to
// check, or a terminal); the server notices the login and saves the account by itself
// (live event cuenta_agregada → onCuentaAgregada).
// Data: GET /api/cuentas (every 4 s while the page is open: a login in a terminal shows up
// alone) · /api/cuentas/uso (5 min) · /api/cuentas/rotacion.
(() => {
  'use strict';
  const esc = window.JarvisMarkdown.escapar;
  const _t = (s) => window.JarvisI18n?.t?.(s) ?? s;
  const _con = (s, cli) => _t(s).replace('{cli}', () => cli.label);
  const U = window.JarvisUsoCuentas;
  const _logo = (t) => (window.cliLogo ? window.cliLogo(t, 16) : '');
  // What the person pays, in their words (the program that uses it is the row's name).
  const PLANES = { claude: 'Con tu plan de Claude', codex: 'Con tu plan de ChatGPT', antigravity: 'Con tu cuenta de Google',
    grok: 'Con tu plan de Grok', cursor: 'Con tu plan de Cursor', qwen: 'Con tu cuenta de Qwen' };

  let _alta = null;           // the connection dialog on screen: { tipo, listo() }
  let _gen = 0;               // each mount stops the loop of the previous one

  async function _api(url, method = 'GET', body) {
    const res = await fetch(url, body === undefined ? { method } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.detail || _t('Error del servidor'));
    return data;
  }

  /* ── Connecting an account ──────────────────────────────────── */
  async function conectar(cli, ctx) {
    const CI = window.JarvisCliInstalar;
    if (CI?.cliPorId?.(cli.tipo)?.instalado === false) {
      if (!(await window.confirmar(_t('Se abre una terminal que lo instala. Después volvé acá para conectar tu cuenta.'),
        { titulo: _con('Falta instalar {cli}', cli), confirmText: _t('Instalar') }))) return;
      window.JarvisSettings?.close?.();
      CI.instalar(cli.tipo);
      return;
    }
    let r;
    try { r = await _api('/api/cuentas/login/iniciar', 'POST', { tipo: cli.tipo }); }
    catch (e) { window.toast?.(_t(e.message), 'error'); return; }
    await (r.manual ? _enTerminal(cli, r, ctx) : _enPagina(cli, r));
  }

  // Closes from the outside the dialog that holds `nodo`.
  const _cerrar = (nodo) => nodo.closest('.dialog-scrim')?.querySelector('.dialog__close')?.click();
  const _esperando = (cli) => `<p class="cta-espera" role="status"><span class="spinner"></span>${esc(_con('Esperando que inicies sesión…', cli))}</p>`;

  async function _enPagina(cli, r) {
    const nodo = document.createElement('div');
    nodo.className = 'cta';
    nodo.innerHTML = (r.codigo ? `<div class="field"><span class="field__label">${esc(_t('Comprobá que la página muestre este código'))}</span><code class="cta-codigo" data-i18n-skip>${esc(r.codigo)}</code></div>` : '')
      + (r.paste ? `<label class="field"><span class="field__label">${esc(_t('Pegá acá el código que te da la página'))}</span>
          <input class="input input--mono" type="text" autocomplete="off" spellcheck="false"><span class="field__error" hidden></span></label>` : _esperando(cli));
    const inp = nodo.querySelector('input'), err = nodo.querySelector('.field__error');
    let listo = null, seguro = 0;
    _alta = { tipo: cli.tipo, listo: () => { if (listo) listo(true); else _cerrar(nodo); } };
    const abrir = () => window.open(r.url, '_blank', 'noopener');
    const codigo = async () => {
      const x = inp.value.trim();
      if (!x) { inp.focus(); return undefined; }
      const fin = new Promise((ok) => { listo = ok; });
      try { await _api('/api/cuentas/login/codigo', 'POST', { tipo: cli.tipo, codigo: x }); }
      catch (e) { listo = null; err.hidden = false; err.textContent = _t(e.message); return undefined; }
      // A wrong code has no answer of its own: after a while, it can be tried again.
      seguro = setTimeout(() => { listo?.(undefined); listo = null; err.hidden = false; err.textContent = _t('No se pudo conectar con ese código. Pedí uno nuevo en la página.'); }, 25000);
      return fin;
    };
    const p = window.ui.dialogo({
      titulo: _con('Conectar {cli}', cli), ancho: 'sm', cuerpo: nodo,
      descripcion: _con(r.paste ? 'Abrí la página, iniciá sesión y copiá el código.' : 'Abrí la página e iniciá sesión. La cuenta aparece sola acá.', cli),
      acciones: r.paste ? [{ texto: _t('Abrir la página'), valor: 'abrir', act: 'abrir' }, { texto: _t('Conectar'), valor: true, primaria: true }]
        : [{ texto: _t('Abrir la página'), valor: true, primaria: true }],
      alAceptar: r.paste ? codigo : () => { abrir(); return undefined; },
    });
    // «Abrir la página» is not an answer: it must not close the dialog.
    const bAbrir = nodo.closest('.dialog').querySelector('[data-act="abrir"]');
    bAbrir?.addEventListener('click', (e) => { e.stopImmediatePropagation(); abrir(); inp.focus(); }, true);
    // The filled button is the next step: the page first, «Conectar» once there is a code.
    if (bAbrir) {
      const bConectar = bAbrir.parentElement.querySelector('.btn--primary');
      const paso = () => { const hay = !!inp.value.trim(); bAbrir.classList.toggle('btn--primary', !hay); bConectar.classList.toggle('btn--primary', hay); };
      inp.addEventListener('input', paso);
      paso();
    }
    const hecho = await p;
    clearTimeout(seguro);
    const vino = _alta?.hecho || hecho;
    _alta = null;
    // Closing halfway stops the login in progress.
    if (!vino) _api('/api/cuentas/login/cancelar', 'POST', { tipo: cli.tipo }).catch(() => {});
  }

  // The ones that ask their own questions sign in inside a terminal.
  async function _enTerminal(cli, r, ctx) {
    const pid = ctx.proyecto?.();
    const v = await window.ui.dialogo({
      titulo: _con('Conectar {cli}', cli), ancho: 'sm',
      descripcion: _con(pid ? '{cli} se conecta en una terminal: te hace unas preguntas y la cuenta se guarda sola.' : '{cli} se conecta en una terminal. Abrí un proyecto primero.', cli),
      acciones: [{ texto: _t('Cancelar'), valor: null }, ...(pid ? [{ texto: _t('Abrir la terminal'), valor: true, primaria: true }] : [])],
    });
    if (!v) return;
    try {
      const creadas = await _api(`/api/projects/${pid}/terminals/batch`, 'POST', {
        terminales: [{ nombre: _con('Conectar {cli}', cli), tipo_ia: 'manual' }], comando: r.comando || '' });
      window.JarvisSettings?.close?.();
      (creadas || []).forEach((t) => window.agregarTarjetaTerminal?.(t));
      window.actualizarVista?.();
    } catch (e) { window.toast?.(_t(e.message), 'error'); }
  }

  /* ── The page ───────────────────────────────────────────────── */
  function montar(hoja, ctx = {}) {
    const gen = ++_gen;
    const { grupo, fila, seg, radios } = window.JarvisSettings.piezas;
    let clis = null, firma = '';          // null = loading
    let uso = null, usoLlego = 0;         // {account_id: usage}; null = loading
    let rot = null;                       // {activa, seguir}
    const vivo = () => gen === _gen && hoja.isConnected && ctx.visible?.() !== false && !document.hidden;

    hoja.innerHTML = '<div class="sx-partes"></div><div class="sx-partes"></div>';
    const [arriba, abajo] = hoja.children;
    window.JarvisModelos?.montar?.(abajo, { proyecto: ctx.proyecto });

    const buscar = (id) => clis.flatMap((c) => c.cuentas || []).find((a) => String(a.id) === String(id));
    const cliDe = (tipo) => clis.find((c) => c.tipo === tipo);
    const cruda = (tipo, titulo, extra, desc, control, cls = '') => `<div class="group-row cu-fila">${_logo(tipo)}<div class="group-row__text">
        <span class="group-row__label">${esc(titulo)}${extra ? ` <span class="cu-quien" data-i18n-skip>${esc(extra)}</span>` : ''}</span>
        ${desc ? `<span class="group-row__desc${cls}">${esc(desc)}</span>` : ''}</div><div class="group-row__control">${control}</div></div>`;
    const boton = (act, texto, datos, primaria) => `<button class="btn${primaria ? ' btn--primary' : ''}" type="button" data-act="${act}" ${datos}>${esc(_t(texto))}</button>`;

    function cuenta(c, a) {
      const u = U.usoDeCuenta(uso, { id: a.id, tipo: c.tipo });
      const varias = c.cuentas.length > 1, cerrada = u?.estado === 'sin_credencial';
      const quien = [a.label || a.email, U.nombrePlan(u?.plan)].filter(Boolean).join(' · ');
      return cruda(c.tipo, c.label, quien, U.enPalabras(u),
        (cerrada ? boton('conectar', 'Iniciar sesión', `data-tipo="${esc(c.tipo)}"`)
          : varias ? (a.activa ? `<span class="cu-uso">${esc(_t('En uso'))}</span>` : boton('usar', 'Usar esta', `data-id="${a.id}"`)) : '')
        + `<button class="btn-icon" type="button" data-act="mas" data-id="${a.id}" aria-haspopup="menu" aria-label="${esc(_t('Más opciones'))}" data-tip="${esc(_t('Más opciones'))}">${icon('dots-h', 16)}</button>`,
        U.casiSinCuota(u) || cerrada ? ' cu-ojo' : '');
    }

    function pintar() {
      if (clis === null) { arriba.innerHTML = '<p class="sx-espera"><span class="spinner"></span></p>'; return; }
      const cuentas = clis.flatMap((c) => (c.cuentas || []).map((a) => cuenta(c, a)));
      // Signed in on this computer from a terminal: one click away.
      const sueltas = clis.filter((c) => c.home_sin_guardar).map((c) =>
        cruda(c.tipo, c.label, c.email_actual, _t('Ya iniciaste sesión en esta computadora.'), boton('vincular', 'Usar esta cuenta', `data-tipo="${esc(c.tipo)}"`, !cuentas.length)));
      // Nothing yet: the AIs that are installed, with their button at hand.
      const CI = window.JarvisCliInstalar;
      const nada = !cuentas.length && !sueltas.length;
      const listos = nada ? clis.filter((c) => CI?.cliPorId?.(c.tipo)?.instalado !== false).slice(0, 3) : [];
      const primeras = (listos.length ? listos : nada ? clis.slice(0, 1) : [])
        .map((c, i) => cruda(c.tipo, c.label, '', _t(PLANES[c.tipo] || ''), boton('conectar', 'Conectar', `data-tipo="${esc(c.tipo)}"`, i === 0)));
      arriba.innerHTML = grupo('Tus cuentas', cuentas.concat(sueltas, primeras).join('')
        + `<div class="cu-pie"><button class="btn btn--ghost" type="button" data-act="elegir" aria-haspopup="menu">${icon('plus', 16)}${esc(_t(nada ? 'Conectar otra' : 'Conectar otra cuenta'))}</button></div>`, { key: 'Tus cuentas' })
        + '<div id="cu-rot"></div>';
      pintarRot();
    }

    // Only means something with two accounts of the same AI.
    function pintarRot() {
      const el = arriba.querySelector('#cu-rot');
      if (!el) return;
      if (!rot || !clis.some((c) => (c.cuentas || []).length > 1)) { el.innerHTML = ''; return; }
      const actual = !rot.activa ? 'avisar' : rot.seguir ? 'seguir' : 'pasar';
      el.innerHTML = grupo('', fila('Cuando una cuenta llega al límite',
        { avisar: 'La terminal queda esperando y te avisa.', pasar: 'La terminal pasa a tu otra cuenta y espera que le digas que siga.',
          seguir: 'La terminal pasa a tu otra cuenta y sigue sola con lo que estaba haciendo.' }[actual],
        seg('cu-limite', 'Cuando una cuenta llega al límite', [['avisar', 'Avisarme'], ['pasar', 'Cambiar de cuenta'], ['seguir', 'Cambiar y seguir']], actual)));
      radios(el.querySelector('#cu-limite'), async (v) => {
        try { rot = await _api('/api/cuentas/rotacion', 'PUT', { activa: v !== 'avisar', seguir: v === 'seguir' }); }
        catch (e) { window.toast?.(_t(e.message), 'error'); }
        if (!hoja.isConnected) return;
        pintarRot();
        el.querySelector('[aria-checked="true"]')?.focus();
      });
    }

    async function cargarUso() {
      usoLlego = Date.now();
      try { uso = (await _api('/api/cuentas/uso')).cuentas || {}; }
      catch { uso = uso || Object.fromEntries(clis.flatMap((c) => (c.cuentas || []).map((a) => [a.id, { estado: 'error' }]))); }
      if (hoja.isConnected && clis) pintar();
    }
    async function recargar() {
      let d;
      try { d = await _api('/api/cuentas'); }
      catch { if (clis === null && hoja.isConnected) arriba.innerHTML = `<p class="sx-espera">${esc(_t('No se pudieron cargar las cuentas.'))}</p>`; return; }
      if (gen !== _gen || !hoja.isConnected) return;
      const nueva = JSON.stringify(d.clis || []);
      if (nueva === firma) return;             // nothing changed: no flicker, no lost focus
      firma = nueva; clis = d.clis || [];
      pintar();
    }

    const alVolver = () => { if (vivo()) recargar(); };
    const tick = setInterval(() => {
      if (gen !== _gen || !hoja.isConnected) { clearInterval(tick); window.removeEventListener('focus', alVolver); return; }
      if (!vivo()) return;
      recargar();
      if (Date.now() - usoLlego > 300000) cargarUso();
    }, 4000);
    window.addEventListener('focus', alVolver);

    // «Mi cuenta no aparece»: where Jarvis looked, for whoever has to find out why.
    async function diagnosticar() {
      const pre = document.createElement('pre');
      pre.className = 'cu-diag';
      pre.setAttribute('data-i18n-skip', '');
      pre.textContent = _t('Revisando…');
      window.ui.dialogo({ titulo: _t('Mi cuenta no aparece'), cuerpo: pre, ancho: 'lg',
        descripcion: _t('Dónde buscó Jarvis la sesión de cada programa. No muestra claves.'), acciones: [{ texto: _t('Cerrar'), valor: null }] });
      const partes = [];
      for (const c of clis.filter((k) => !(k.cuentas || []).length)) {
        try {
          const d = await _api(`/api/cuentas/diagnostico/${encodeURIComponent(c.tipo)}`);
          partes.push([`${c.label}: ${d.logueado ? _t('sesión encontrada') : _t('sin sesión')}${d.email ? ` (${d.email})` : ''}`,
            ...(d.archivos || []).map((a) => `  ${a.existe ? '✓' : '✗'} ${a.ruta}`), ...(d.pistas || []).map((p) => `  ${p}`)].join('\n'));
        } catch { /* one that fails doesn't hide the others */ }
        pre.textContent = partes.join('\n\n') || _t('No hay nada para revisar.');
      }
    }

    const HACER = {
      elegir: (b, e) => window.ui.menu(b, [...clis.map((c) => ({ label: c.label, icon: _logo(c.tipo), onSelect: () => ocupar(b, () => conectar(c, ctx)) })),
        '-', { label: _t('Mi cuenta no aparece…'), icon: 'info', onSelect: diagnosticar }], { teclado: e.detail === 0 }),
      conectar: (b) => ocupar(b, () => conectar(cliDe(b.dataset.tipo), ctx)),
      vincular: (b) => ocupar(b, async () => {
        const c = cliDe(b.dataset.tipo);
        await _api('/api/cuentas', 'POST', { tipo: c.tipo, label: c.email_actual || c.label });
        await recargar(); cargarUso();
      }),
      usar: (b) => ocupar(b, async () => {
        const r = await _api(`/api/cuentas/${b.dataset.id}/usar`, 'POST');
        await recargar();
        window.toast?.(_t('Listo: {cli} usa «{x}» desde el próximo mensaje.').replace('{cli}', () => cliDe(r.tipo)?.label || '').replace('{x}', () => r.label || r.email || ''), 'success');
      }),
      mas: (b, e) => window.ui.menu(b, [
        { label: _t('Cambiar el nombre'), icon: 'edit', onSelect: () => renombrar(b.dataset.id) },
        { label: _t('Quitar de Jarvis'), icon: 'trash', danger: true, onSelect: () => quitar(b.dataset.id) }], { alinear: 'end', teclado: e.detail === 0 }),
    };
    async function ocupar(b, fn) {
      b.setAttribute('aria-busy', 'true');
      try { await fn(); } catch (err) { window.toast?.(_t(err.message), 'error'); }
      b.removeAttribute('aria-busy');
    }
    async function renombrar(id) {
      const label = await window.pedirTexto('', { titulo: _t('Nombre de la cuenta'), valor: buscar(id)?.label || '', confirmText: _t('Guardar'), cancelText: _t('Cancelar') });
      if (!label) return;
      try { await _api(`/api/cuentas/${id}`, 'PUT', { label }); } catch (e) { window.toast?.(_t(e.message), 'error'); }
      recargar();
    }
    async function quitar(id) {
      const a = buscar(id);
      if (!(await window.confirmar(_t('Jarvis deja de usarla. No cierra tu sesión en el programa.'),
        { titulo: _t('¿Quitar «{x}»?').replace('{x}', () => a?.label || a?.email || ''), confirmText: _t('Quitar'), cancelText: _t('Cancelar'), peligro: true }))) return;
      try { await _api(`/api/cuentas/${id}`, 'DELETE'); } catch (e) { window.toast?.(_t(e.message), 'error'); }
      recargar();
    }
    arriba.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (b && b.getAttribute('aria-busy') !== 'true') HACER[b.dataset.act]?.(b, e);
    });

    pintar();
    recargar().then(cargarUso);
    _api('/api/cuentas/rotacion').then((d) => { rot = d; if (clis && hoja.isConnected) pintarRot(); }).catch(() => {});
  }

  window.JarvisCuentas = {
    montar,
    desmontar() { _gen++; },
    onCuentaAgregada(data) { if (_alta && (!data?.tipo || data.tipo === _alta.tipo)) { _alta.hecho = true; _alta.listo(); } },
  };
})();
