'use strict';
/* JARVIS — ⚙ → Modelos: las COMPAÑÍAS de IA que la persona conecta para sus agentes.
   No es una lista de modelos: «conectá tu cuenta de X y sus modelos aparecen» al elegir
   el modelo de un agente. Gratis (OpenCode Zen), suscripciones (Claude, ChatGPT,
   Copilot), claves (Anthropic, OpenAI, Google, xAI, DeepSeek…), locales (Ollama,
   LM Studio) y cualquier servicio compatible con OpenAI.
   Backend: /api/bots/proveedores (plotspace/core/proveedores.py). La clave sale del
   navegador una sola vez (al guardarla) y nunca vuelve: el server sólo devuelve «…abcd».
   Lógica pura exportada para los tests de Node; settings.js llama a montar(sheet, ctx). */
(function (global) {
  const _t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ident = (s) => s;

  // ── PURO ──────────────────────────────────────────────────────────────────
  const FUENTE = { jarvis: 'Conectada', sesion: 'Sesión iniciada', opencode: 'Conectada en OpenCode', entorno: 'Por variable de entorno' };

  /** La línea de estado de una compañía conectada. */
  function estadoTexto(p, t = ident) {
    if (!p) return '';
    if (p.tipo === 'gratis' && p.fuente !== 'jarvis') return t('Gratis, sin clave');
    if (!p.conectado) return '';
    if (p.tipo === 'local' || p.tipo === 'compatible') {
      const n = (p.modelos || []).length;
      if (!n) return t('Sin modelos elegidos');
      return n === 1 ? t('1 modelo') : t('{n} modelos').replace('{n}', n);
    }
    if (p.fuente === 'jarvis' && p.pista) return t('Clave {x}').replace('{x}', p.pista);
    return t(FUENTE[p.fuente] || 'Conectada');
  }

  /** Conectadas arriba (en el orden del catálogo), el resto abajo. */
  function separar(lista) {
    const xs = lista || [];
    return { conectadas: xs.filter((p) => p.conectado), disponibles: xs.filter((p) => !p.conectado) };
  }

  /** Las formas de conectar que ofrece el panel, en orden (la primera abre por defecto). */
  function formasDe(p) {
    const f = (p && p.formas) || [];
    const out = [];
    if (f.includes('suscripcion')) out.push('suscripcion');
    if (f.includes('login')) out.push('login');
    if (f.includes('url')) out.push('url');
    if (f.includes('clave')) out.push('clave');
    return out.length ? out : ['clave'];
  }

  const ETIQUETA_FORMA = { suscripcion: 'Tu suscripción', login: 'Iniciar sesión', url: 'Dirección', clave: 'Clave de API' };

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
    const local = _locales[p.id];
    const abierto = _abierto === p.id;
    return `<div class="mdl-fila${abierto ? ' abierta' : ''}${p.conectado ? ' on' : ''}" data-id="${esc(p.id)}">
      <button class="mdl-cab" type="button" data-m="abrir" aria-expanded="${abierto}">
        <span class="mdl-mono" aria-hidden="true">${esc(monograma(p.nombre))}</span>
        <span class="mdl-tx"><span class="mdl-n" data-i18n-skip>${esc(p.nombre)}</span><span class="mdl-d">${esc(_t(p.nota || ''))}</span></span>
        ${local && !p.conectado ? `<span class="tag">${esc(_t('Detectado'))}</span>` : ''}
        ${est ? `<span class="mdl-est"><span class="dot dot--run"></span>${esc(est)}</span>` : `<span class="mdl-con">${esc(_t('Conectar'))}</span>`}
        <span class="mdl-chev">${CHEV}</span>
      </button>
      ${abierto ? `<div class="mdl-panel">${_panel(p)}</div>` : ''}
    </div>`;
  }

  function _panel(p) {
    const formas = formasDe(p);
    const f = _forma[p.id] && formas.includes(_forma[p.id]) ? _forma[p.id] : formas[0];
    const tabs = formas.length > 1 ? `<div class="seg mdl-tabs" role="tablist">${formas.map((x) => `<button type="button" role="tab" data-m="forma" data-v="${x}" aria-selected="${x === f}">${esc(_t(ETIQUETA_FORMA[x]))}</button>`).join('')}</div>` : '';
    let cuerpo = '';
    if (f === 'suscripcion') {
      cuerpo = `<p class="mdl-nota">${esc(_t('Tus agentes usan Claude Opus, Sonnet y Haiku con la cuenta activa de Claude Code, sin costo de API. Las cuentas se conectan en «Cuentas y uso».'))}</p>
        <div class="mdl-acc"><button class="btn btn--sm" type="button" data-m="ir-cuentas">${esc(_t('Abrir Cuentas y uso'))}</button></div>`;
    } else if (f === 'login') {
      const hay = !!_ctx.proyecto?.();
      cuerpo = `<p class="mdl-nota">${esc(p.sesion ? _t('Ya iniciaste sesión: sus modelos están disponibles.') : _t('Se abre una terminal con «opencode auth login». Elegí la compañía, iniciá sesión en el navegador y volvé acá.'))}</p>
        <div class="mdl-acc">${hay ? `<button class="btn btn--sm btn--primary" type="button" data-m="login">${esc(_t('Iniciar sesión'))}</button>` : `<code class="mdl-cmd">opencode auth login</code>`}
          <button class="btn btn--sm" type="button" data-m="recargar">${esc(_t('Ya inicié sesión'))}</button></div>`;
    } else if (f === 'url') {
      const mods = _modelosProbados[p.id] || _locales[p.id] || p.modelos || [];
      const elegidos = new Set(p.modelos && p.modelos.length ? p.modelos : mods);
      cuerpo = `${p.tipo === 'compatible' || p.id === 'nuevo' ? `<label class="field"><span class="field__label">${esc(_t('Nombre'))}</span><input class="input input--sm mdl-in" data-c="nombre" value="${esc(p.id === 'nuevo' ? '' : p.nombre)}" maxlength="40" placeholder="${esc(_t('Mi servidor'))}"></label>` : ''}
        <label class="field"><span class="field__label">${esc(_t('Dirección'))}</span><input class="input input--sm input--mono mdl-in" data-c="base_url" value="${esc(p.base_url || '')}" spellcheck="false" placeholder="http://127.0.0.1:8000/v1"></label>
        ${p.tipo === 'compatible' || p.id === 'nuevo' ? `<label class="field"><span class="field__label">${esc(_t('Clave (opcional)'))}</span><input class="input input--sm input--mono mdl-in" data-c="clave" type="password" autocomplete="off" spellcheck="false" placeholder="${esc(p.pista || '')}"></label>` : ''}
        ${mods.length ? `<div class="mdl-mods">${mods.map((m) => `<label><input type="checkbox" class="check" data-mod="${esc(m)}" ${elegidos.has(m) ? 'checked' : ''}><span data-i18n-skip>${esc(m)}</span></label>`).join('')}</div>` : `<p class="mdl-nota">${esc(_t('Buscá los modelos que tiene y elegí cuáles usar.'))}</p>`}
        <div class="mdl-acc"><button class="btn btn--sm" type="button" data-m="buscar">${esc(_t('Buscar modelos'))}</button>
          <button class="btn btn--sm btn--primary" type="button" data-m="guardar-url" ${mods.length ? '' : 'disabled'}>${esc(_t('Guardar'))}</button>
          ${quitable(p) ? `<button class="btn btn--sm btn--ghost" type="button" data-m="quitar">${esc(_t('Quitar'))}</button>` : ''}</div>`;
    } else {
      cuerpo = `<div class="mdl-clave"><input class="input input--sm input--mono mdl-in" data-c="clave" type="password" autocomplete="off" spellcheck="false" aria-label="${esc(_t('Clave de API'))}" placeholder="${esc(p.pista ? _t('Reemplazar la clave {x}').replace('{x}', p.pista) : _t('Pegá tu clave'))}">
          <button class="btn btn--sm btn--primary" type="button" data-m="guardar-clave">${esc(_t('Guardar'))}</button></div>
        <div class="mdl-acc">${p.url_clave ? `<a class="link mdl-lnk" href="${esc(p.url_clave)}" target="_blank" rel="noopener noreferrer">${esc(_t('Conseguir una clave'))} ${_ic('external-link', 12)}</a>` : ''}
          ${p.conectado && p.probable ? `<button class="btn btn--sm" type="button" data-m="probar">${esc(_t('Probar'))}</button>` : ''}
          ${quitable(p) ? `<button class="btn btn--sm btn--ghost" type="button" data-m="quitar">${esc(_t('Quitar'))}</button>` : ''}</div>
        <p class="mdl-nota">${esc(p.fuente === 'entorno' ? _t('Ya llega por una variable de entorno; si guardás una acá, Jarvis usa la tuya.') : _t('Se guarda sólo en esta máquina y nunca vuelve al navegador.'))}</p>`;
    }
    return tabs + `<div class="mdl-cuerpo">${cuerpo}<p class="mdl-res" role="status"></p></div>`;
  }

  function _pintar() {
    if (!_sheet) return;
    if (!_datos) { _sheet.innerHTML = `<p class="mdl-cargando"><span class="spinner"></span>${esc(_t('Cargando…'))}</p>`; return; }
    const { conectadas, disponibles } = separar(_datos.proveedores);
    const sinOc = _datos.opencode === false;
    const nuevo = { id: 'nuevo', nombre: _t('Otro servicio compatible con OpenAI'), tipo: 'compatible', formas: ['url'],
                    nota: _t('vLLM, LiteLLM, una API propia…'), base_url: '' };
    _sheet.innerHTML = `<div class="mdl">
      ${sinOc ? `<div class="mdl-aviso"><span class="dot dot--work"></span><span class="mdl-aviso-t">${esc(_t('Los modelos gratis y los de otras compañías corren con OpenCode, que no está instalado.'))}</span><button class="btn btn--sm btn--primary" type="button" data-m="instalar-oc">${esc(_t('Instalar OpenCode'))}</button></div>` : ''}
      ${conectadas.length ? `<section class="mdl-sec"><h3 class="group-title">${esc(_t('Conectadas'))}</h3>
      <div class="group mdl-lista">${conectadas.map(_fila).join('')}</div></section>` : ''}
      <section class="mdl-sec"><h3 class="group-title">${esc(_t('Conectar otra'))}</h3>
      <div class="group mdl-lista">${disponibles.map(_fila).join('')}${_fila(nuevo)}</div></section>
    </div>`;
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
    sin_respuesta: 'No pude comprobarla ahora (¿sin conexión?). Quedó guardada igual.', sin_prueba: 'Guardada.',
  };

  async function _accion(b) {
    const fila = b.closest('.mdl-fila');
    const id = fila && fila.dataset.id;
    const p = (_datos.proveedores || []).find((x) => x.id === id) || (id === 'nuevo' ? { id: 'nuevo', tipo: 'compatible' } : null);
    const campo = (c) => ((fila && fila.querySelector(`[data-c="${c}"]`)) || {}).value || '';
    switch (b.dataset.m) {
      case 'abrir': _abierto = _abierto === id ? null : id; _pintar(); break;
      case 'forma': _forma[id] = b.dataset.v; _pintar(); break;
      case 'ir-cuentas': global.JarvisSettings?.open?.('cuentas'); break;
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
          _aviso(`${p.nombre}: ${_t(prueba.estado === 'ok' ? 'conectada. Sus modelos ya aparecen en tus agentes.' : _TEXTO_PRUEBA[prueba.estado] || 'Guardada.')}`, prueba.estado === 'ok' ? 'success' : 'info');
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
          _aviso(_t('Listo: esos modelos ya aparecen en tus agentes.'), 'success');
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
    if (b && _sheet && _sheet.contains(b)) { e.preventDefault(); _accion(b); }
  }
  function _onKey(e) {
    if (e.key !== 'Enter' || !e.target.classList.contains('mdl-in')) return;
    const fila = e.target.closest('.mdl-fila');
    const b = fila && fila.querySelector('[data-m="guardar-clave"], [data-m="buscar"]');
    if (b) { e.preventDefault(); b.click(); }
  }

  /** settings.js: montar en la hoja de la sección. ctx.proyecto() = id del proyecto abierto. */
  function montar(sheet, ctx) {
    if (_sheet) { _sheet.removeEventListener('click', _onClick); _sheet.removeEventListener('keydown', _onKey); }
    _sheet = sheet; _ctx = ctx || {}; _abierto = null; _modelosProbados = {};
    sheet.addEventListener('click', _onClick);
    sheet.addEventListener('keydown', _onKey);
    _pintar();
    cargar(true);
  }

  const api = { estadoTexto, separar, formasDe, quitable, monograma, montar, cargar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.JarvisModelos = api;
})(typeof window !== 'undefined' ? window : globalThis);
