'use strict';
/* JARVIS — «Otras compañías» (Settings → Cuentas y modelos): the AI companies whose
   models the agents can use besides your subscriptions — free (OpenCode Zen), API keys,
   ChatGPT/Copilot sign-in, local servers (Ollama, LM Studio) and anything OpenAI
   compatible. The page shows what you added; «Conectar una compañía» is a menu.
   They all run on OpenCode: without it a company is not «conectada» — it says what is
   missing, with the button that installs it.
   Backend: /api/bots/proveedores (plotspace/core/proveedores.py). A key leaves the
   browser once, when saved, and never comes back: the server only returns «…abcd».
   Pure logic exported for the Node tests; cuentas.js calls montar(el, ctx). */
(function (global) {
  const _t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ident = (s) => s;

  // ── PURO ──────────────────────────────────────────────────────────────────
  const FUENTE = { jarvis: 'Conectada', sesion: 'Sesión iniciada', opencode: 'Conectada en OpenCode', entorno: 'Por variable de entorno' };

  /** La línea de estado de una compañía conectada. */
  function estadoTexto(p, t = ident) {
    if (!p || !p.agregada) return '';
    if (p.falta === 'opencode') return t('Falta instalar OpenCode');
    if (p.tipo === 'gratis' && p.fuente !== 'jarvis') return t('Lista para usar');
    if (p.tipo === 'local' || p.tipo === 'compatible') {
      const n = (p.modelos || []).length;
      if (!n) return t('Sin modelos elegidos');
      return n === 1 ? t('1 modelo') : t('{n} modelos').replace('{n}', n);
    }
    if (p.fuente === 'jarvis' && p.pista) return t('Clave {x}').replace('{x}', p.pista);
    return t(FUENTE[p.fuente] || 'Conectada');
  }

  /** What the page lists: what was added, plus a local server found running, plus
   *  the one being connected right now. The rest waits in the «Conectar» menu. */
  function visibles(lista, o = {}) {
    return (lista || []).filter((p) => p.agregada || p.id === o.abierto || (o.locales && o.locales[p.id]));
  }

  /** Las formas de conectar que ofrece el panel, en orden (la primera abre por defecto). */
  function formasDe(p) {
    const f = (p && p.formas) || [];
    const out = [];
    if (f.includes('login')) out.push('login');
    if (f.includes('url')) out.push('url');
    if (f.includes('clave')) out.push('clave');
    return out.length ? out : ['clave'];
  }

  const ETIQUETA_FORMA = { login: 'Iniciar sesión', url: 'Dirección', clave: 'Clave de API' };

  /** ¿Se puede quitar desde Jarvis? (lo de una sesión de OpenCode o del entorno, no). */
  function quitable(p) { return !!p && p.fuente === 'jarvis'; }

  /** Monograma de la compañía (dos letras). */
  function monograma(nombre) {
    const ps = String(nombre || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/);
    return ((ps[0] || '?')[0] + (ps[1] ? ps[1][0] : (ps[0] || '')[1] || '')).toUpperCase();
  }

  // ── DOM ───────────────────────────────────────────────────────────────────
  let _sheet = null, _ctx = {}, _datos = null, _abierto = null, _forma = {}, _locales = {}, _modelosProbados = {};

  const _api = async (url, o = {}) => {
    const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...o });
    let d = null; try { d = await r.json(); } catch (_) {}
    if (!r.ok) throw new Error((d && d.detail) || `HTTP ${r.status}`);
    return d;
  };
  const _aviso = (m, tipo) => { try { global.toast?.(m, tipo || 'info'); } catch (_) {} };
  const _ic = (n, s = 14) => (typeof global.icon === 'function' ? global.icon(n, s) : '');
  const CHEV = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';

  function _fila(p) {
    const est = estadoTexto(p, _t);
    const abierto = _abierto === p.id;
    return `<div class="mdl-fila${abierto ? ' abierta' : ''}${p.conectado ? ' on' : ''}" data-id="${esc(p.id)}">
      <div class="mdl-line"><button class="mdl-cab" type="button" data-m="abrir" aria-expanded="${abierto}">
        <span class="mdl-mono" aria-hidden="true">${esc(monograma(p.nombre))}</span>
        <span class="mdl-tx"><span class="mdl-n" data-i18n-skip>${esc(p.nombre)}</span><span class="mdl-d">${esc(_t(!p.agregada && _locales[p.id] ? 'Está corriendo en esta computadora.' : (p.nota || '')))}</span></span>
        ${est ? `<span class="mdl-est"><span class="dot ${p.falta ? 'dot--work' : 'dot--run'}"></span>${esc(est)}</span>` : ''}
        ${p.falta ? '' : `<span class="mdl-chev">${CHEV}</span>`}
      </button>${p.falta ? `<button class="btn btn--sm" type="button" data-m="instalar-oc">${esc(_t('Instalar'))}</button>` : ''}</div>
      ${abierto ? `<div class="mdl-panel">${_panel(p)}</div>` : ''}
    </div>`;
  }

  function _panel(p) {
    const formas = formasDe(p);
    const f = _forma[p.id] && formas.includes(_forma[p.id]) ? _forma[p.id] : formas[0];
    const tabs = formas.length > 1 ? `<div class="seg mdl-tabs" role="tablist">${formas.map((x) => `<button type="button" role="tab" data-m="forma" data-v="${x}" aria-selected="${x === f}">${esc(_t(ETIQUETA_FORMA[x]))}</button>`).join('')}</div>` : '';
    let cuerpo = '';
    if (f === 'login') {
      const hay = !!_ctx.proyecto?.();
      cuerpo = _datos.opencode === false
        ? `<div class="mdl-acc"><span class="mdl-nota">${esc(_t('Se inicia sesión con OpenCode, que todavía no está instalado.'))}</span><button class="btn btn--sm" type="button" data-m="instalar-oc">${esc(_t('Instalar'))}</button></div>`
        : `<p class="mdl-nota">${esc(p.sesion ? _t('Ya iniciaste sesión.') : _t('Se abre una terminal: elegí {x} en la lista, iniciá sesión y volvé acá.').replace('{x}', p.nombre))}</p>
        <div class="mdl-acc">${hay ? `<button class="btn btn--sm" type="button" data-m="login">${esc(_t('Abrir la terminal'))}</button>` : `<code class="mdl-cmd">opencode auth login</code>`}
          <button class="btn btn--sm btn--ghost" type="button" data-m="recargar">${esc(_t('Ya inicié sesión'))}</button></div>`;
    } else if (f === 'url') {
      const mods = _modelosProbados[p.id] || _locales[p.id] || p.modelos || [];
      const elegidos = new Set(p.modelos && p.modelos.length ? p.modelos : mods);
      cuerpo = `${p.tipo === 'compatible' ? `<label class="field"><span class="field__label">${esc(_t('Nombre'))}</span><input class="input input--sm mdl-in" data-c="nombre" value="${esc(p.id === 'nuevo' ? '' : p.nombre)}" maxlength="40" placeholder="${esc(_t('Mi servidor'))}"></label>` : ''}
        <label class="field"><span class="field__label">${esc(_t('Dirección'))}</span><input class="input input--sm input--mono mdl-in" data-c="base_url" value="${esc(p.base_url || '')}" spellcheck="false" placeholder="http://127.0.0.1:8000/v1"></label>
        ${p.tipo === 'compatible' ? `<label class="field"><span class="field__label">${esc(_t('Clave (opcional)'))}</span><input class="input input--sm input--mono mdl-in" data-c="clave" type="password" autocomplete="off" spellcheck="false" placeholder="${esc(p.pista || '')}"></label>` : ''}
        ${mods.length ? `<div class="mdl-mods">${mods.map((m) => `<label><input type="checkbox" class="check" data-mod="${esc(m)}" ${elegidos.has(m) ? 'checked' : ''}><span data-i18n-skip>${esc(m)}</span></label>`).join('')}</div>` : `<p class="mdl-nota">${esc(_t('Buscá los modelos que tiene y elegí cuáles usar.'))}</p>`}
        <div class="mdl-acc"><button class="btn btn--sm" type="button" data-m="buscar">${esc(_t('Buscar modelos'))}</button>
          <button class="btn btn--sm" type="button" data-m="guardar-url" ${mods.length ? '' : 'disabled'}>${esc(_t('Guardar'))}</button>
          ${quitable(p) ? `<button class="btn btn--sm btn--ghost" type="button" data-m="quitar">${esc(_t('Quitar'))}</button>` : ''}</div>`;
    } else {
      cuerpo = `<div class="mdl-clave"><input class="input input--mono mdl-in" data-c="clave" type="password" autocomplete="off" spellcheck="false" aria-label="${esc(_t('Clave de API'))}" placeholder="${esc(p.pista ? _t('Reemplazar la clave {x}').replace('{x}', p.pista) : _t('Pegá tu clave'))}">
          <button class="btn" type="button" data-m="guardar-clave">${esc(_t('Guardar'))}</button></div>
        <div class="mdl-acc">${p.url_clave ? `<a class="link mdl-lnk" href="${esc(p.url_clave)}" target="_blank" rel="noopener noreferrer">${esc(_t('Conseguir una clave'))} ${_ic('external-link', 12)}</a>` : ''}
          ${p.conectado && p.probable ? `<button class="btn btn--sm" type="button" data-m="probar">${esc(_t('Probar'))}</button>` : ''}
          ${quitable(p) ? `<button class="btn btn--sm btn--ghost" type="button" data-m="quitar">${esc(_t('Quitar'))}</button>` : ''}</div>
        <p class="mdl-nota">${esc(p.fuente === 'entorno' ? _t('Ya hay una en las variables de entorno; si guardás otra, Jarvis usa la tuya.') : _t('Se guarda solo en esta computadora.'))}</p>`;
    }
    return tabs + `<div class="mdl-cuerpo">${cuerpo}<p class="mdl-res" role="status"></p></div>`;
  }

  // «Otro servicio»: not in the catalog until it is saved with its name and address.
  const _nuevo = () => ({ id: 'nuevo', nombre: _t('Otro servicio'), tipo: 'compatible', formas: ['url'], nota: _t('Compatible con OpenAI: vLLM, LiteLLM, una API propia…'), base_url: '' });

  function _pintar() {
    if (!_sheet) return;
    const filas = _datos ? visibles(_datos.proveedores, { abierto: _abierto, locales: _locales }).concat(_abierto === 'nuevo' ? [_nuevo()] : []) : [];
    _sheet.innerHTML = `<section class="sx-grp" data-key="${esc('Otras compañías')}">
      <div class="sx-grp-h"><h3 class="group-title">${esc(_t('Otras compañías'))}</h3></div>
      <div class="group">${_datos ? filas.map(_fila).join('') : `<p class="mdl-cargando"><span class="spinner"></span>${esc(_t('Cargando…'))}</p>`}
        <div class="cu-pie"><button class="btn btn--ghost" type="button" data-m="elegir" aria-haspopup="menu"${_datos ? '' : ' disabled'}>${_ic('plus', 16)}${esc(_t('Conectar una compañía'))}</button></div></div>
    </section>`;
  }

  // The catalog is a menu: the page only shows what you have.
  function _elegir(anchor, teclado) {
    const abrir = (id) => () => { _abierto = id; _pintar(); _sheet.querySelector(`.mdl-fila[data-id="${CSS.escape(id)}"] .mdl-in`)?.focus(); };
    const xs = (_datos.proveedores || []).filter((p) => !p.agregada);
    global.ui?.menu?.(anchor, [...xs.map((p) => ({ label: p.nombre, hint: p.tipo === 'local' ? _t('en esta computadora') : '', onSelect: abrir(p.id) })),
      '-', { label: _t('Otro servicio…'), onSelect: abrir('nuevo') }], { lado: 'top', alinear: 'start', teclado });
  }

  // Avisa a quien muestra los modelos (el selector de los agentes) que la lista cambió.
  function _cambio() { try { global.dispatchEvent(new CustomEvent('jw-modelos')); } catch (_) {} }

  async function cargar(detectar) {
    try {
      _datos = await _api(`/api/bots/proveedores${detectar ? '?detectar=1' : ''}`);
      if (_datos.locales) _locales = _datos.locales;
    } catch (e) {
      if (_sheet) _sheet.innerHTML = `<p class="mdl-cargando"><span class="dot dot--err"></span>${esc(_t('No se pudieron cargar las compañías.'))} ${esc(e.message)}</p>`;
      return;
    }
    _pintar();
  }

  function _res(fila, texto, tipo) {
    const r = fila && fila.querySelector('.mdl-res');
    if (r) { r.textContent = texto; r.dataset.tipo = tipo || ''; }
  }

  const _TEXTO_PRUEBA = {
    ok: 'Funciona.', clave_invalida: 'La compañía rechazó esa clave.',
    sin_respuesta: 'Guardada, pero no se pudo comprobar (¿sin conexión?).', sin_prueba: 'Guardada.',
  };

  async function _accion(b, teclado) {
    const fila = b.closest('.mdl-fila');
    const id = fila && fila.dataset.id;
    const p = (_datos.proveedores || []).find((x) => x.id === id) || (id === 'nuevo' ? _nuevo() : null);
    const campo = (c) => ((fila && fila.querySelector(`[data-c="${c}"]`)) || {}).value || '';
    switch (b.dataset.m) {
      case 'abrir': _abierto = _abierto === id ? null : id; _pintar(); break;
      case 'forma': _forma[id] = b.dataset.v; _pintar(); break;
      case 'elegir': _elegir(b, teclado); break;
      case 'instalar-oc': global.JarvisSettings?.close?.(); global.JarvisCliInstalar?.instalar?.('opencode'); break;
      case 'recargar': _cambio(); await cargar(); break;
      case 'login': {
        const pid = _ctx.proyecto?.();
        if (!pid) break;
        try {
          const r = await _api(`/api/projects/${pid}/terminals/batch`, { method: 'POST',
            body: JSON.stringify({ terminales: [{ nombre: _t('Conectar {x}').replace('{x}', p.nombre), tipo_ia: 'manual' }], comando: 'opencode auth login' }) });
          (r || []).forEach((tm) => { try { global.agregarTarjetaTerminal?.(tm); } catch (_) {} });
          try { global.actualizarVista?.(); } catch (_) {}
          global.JarvisSettings?.close?.();
          _aviso(_t('Elegí {x} en la terminal e iniciá sesión.').replace('{x}', p.nombre), 'info');
        } catch (e) { _res(fila, e.message, 'err'); }
        break;
      }
      case 'guardar-clave': {
        const clave = campo('clave').trim();
        if (!clave) { _res(fila, _t('Pegá la clave primero.'), 'err'); break; }
        b.disabled = true; _res(fila, _t('Comprobando…'));
        let prueba = { estado: 'sin_prueba' };
        try { prueba = await _api(`/api/bots/proveedores/${encodeURIComponent(id)}/probar`, { method: 'POST', body: JSON.stringify({ clave }) }); } catch (_) {}
        if (prueba.estado === 'clave_invalida') { b.disabled = false; _res(fila, _t(_TEXTO_PRUEBA.clave_invalida), 'err'); break; }
        try {
          await _api(`/api/bots/proveedores/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ clave }) });
          const lista = prueba.estado === 'ok' && _datos.opencode !== false;
          _aviso(`${p.nombre}: ${_t(lista ? 'conectada, ya podés elegir sus modelos.' : _datos.opencode === false ? 'clave guardada. Falta instalar OpenCode para usarla.' : _TEXTO_PRUEBA[prueba.estado] || 'Guardada.')}`, lista ? 'success' : 'info');
          _abierto = null;
          _cambio();
          await cargar();
        } catch (e) { b.disabled = false; _res(fila, e.message, 'err'); }
        break;
      }
      case 'probar': {
        _res(fila, _t('Comprobando…'));
        try {
          const r = await _api(`/api/bots/proveedores/${encodeURIComponent(id)}/probar`, { method: 'POST', body: '{}' });
          _res(fila, _t(_TEXTO_PRUEBA[r.estado] || r.estado), r.estado === 'ok' ? 'ok' : 'err');
        } catch (e) { _res(fila, e.message, 'err'); }
        break;
      }
      case 'buscar': {
        _res(fila, _t('Buscando…'));
        try {
          const r = await _api(`/api/bots/proveedores/${encodeURIComponent(id === 'nuevo' ? 'custom-x' : id)}/probar`, { method: 'POST',
            body: JSON.stringify({ base_url: campo('base_url'), clave: campo('clave') || null }) });
          if (r.estado !== 'ok') { _res(fila, r.estado === 'clave_invalida' ? _t('Pide una clave válida.') : _t('No respondió en esa dirección.'), 'err'); break; }
          _modelosProbados[id] = r.modelos || [];
          const keep = { base_url: campo('base_url'), nombre: campo('nombre'), clave: campo('clave') };
          _pintar();
          const f2 = _sheet.querySelector(`.mdl-fila[data-id="${CSS.escape(id)}"]`);
          Object.entries(keep).forEach(([k, v]) => { const i = f2 && f2.querySelector(`[data-c="${k}"]`); if (i && v) i.value = v; });
          const n = (r.modelos || []).length;
          _res(f2, n === 1 ? _t('1 modelo encontrado.') : _t('{n} modelos encontrados.').replace('{n}', n), 'ok');
        } catch (e) { _res(fila, e.message, 'err'); }
        break;
      }
      case 'guardar-url': {
        const modelos = [...fila.querySelectorAll('[data-mod]')].filter((x) => x.checked).map((x) => x.dataset.mod);
        const cuerpo = { base_url: campo('base_url'), modelos };
        if (p.tipo === 'compatible') { cuerpo.nombre = campo('nombre'); if (campo('clave')) cuerpo.clave = campo('clave'); }
        try {
          if (id === 'nuevo') await _api('/api/bots/proveedores', { method: 'POST', body: JSON.stringify(cuerpo) });
          else await _api(`/api/bots/proveedores/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(cuerpo) });
          _abierto = null;
          _aviso(_t(_datos.opencode === false ? 'Guardado. Falta instalar OpenCode para usarlo.' : 'Listo: ya podés elegir esos modelos.'), _datos.opencode === false ? 'info' : 'success');
          _cambio();
          await cargar();
        } catch (e) { _res(fila, e.message, 'err'); }
        break;
      }
      case 'quitar': {
        try { await _api(`/api/bots/proveedores/${encodeURIComponent(id)}`, { method: 'DELETE' }); _abierto = null; _cambio(); await cargar(); }
        catch (e) { _res(fila, e.message, 'err'); }
        break;
      }
      default: break;
    }
  }

  function _onClick(e) {
    const b = e.target.closest('[data-m]');
    if (b && _sheet && _sheet.contains(b)) { e.preventDefault(); _accion(b, e.detail === 0); }
  }
  function _onKey(e) {
    if (e.key !== 'Enter' || !e.target.classList.contains('mdl-in')) return;
    const fila = e.target.closest('.mdl-fila');
    const b = fila && fila.querySelector('[data-m="guardar-clave"], [data-m="buscar"]');
    if (b) { e.preventDefault(); b.click(); }
  }

  /** cuentas.js: mount below the subscriptions. ctx.proyecto() = id of the open project. */
  function montar(sheet, ctx) {
    if (_sheet) { _sheet.removeEventListener('click', _onClick); _sheet.removeEventListener('keydown', _onKey); }
    _sheet = sheet; _ctx = ctx || {}; _abierto = null; _modelosProbados = {};
    sheet.addEventListener('click', _onClick);
    sheet.addEventListener('keydown', _onKey);
    _pintar();
    cargar(true);
  }

  const api = { estadoTexto, visibles, formasDe, quitable, monograma, montar, cargar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.JarvisModelos = api;
})(typeof window !== 'undefined' ? window : globalThis);
