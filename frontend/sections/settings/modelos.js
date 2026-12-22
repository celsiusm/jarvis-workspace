'use strict';
/* JARVIS — «Otros modelos» (Ajustes → Cuentas y modelos): what the Agents can use besides
   the accounts above: free models (OpenCode Zen), API keys, ChatGPT/Copilot sign-in, local
   servers (Ollama, LM Studio) and anything OpenAI compatible. The page lists what the
   person added; adding is a menu and one dialog. All of them run on OpenCode: without it
   the row says so and offers to install it.
   Backend: /api/bots/proveedores (plotspace/core/proveedores.py). A key leaves the browser
   once, when saved; the server only ever returns «…abcd».
   Pure logic exported for the Node tests; cuentas.js calls montar(el, ctx). */
(function (global) {
  const _t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const esc = (s) => global.JarvisMarkdown.escapar(s);
  const ident = (s) => s;

  // ── Pure ──────────────────────────────────────────────────────────────────
  const FUENTE = { sesion: 'Con tu sesión iniciada', opencode: 'Conectada en OpenCode', entorno: 'Con la clave de las variables de entorno' };

  /** The line under a company the person added. */
  function estadoTexto(p, t = ident) {
    if (p.falta === 'opencode') return t('Falta instalar OpenCode, el programa que los usa.');
    if (p.tipo === 'gratis' && p.fuente !== 'jarvis') return t('Modelos gratis, sin clave.');
    if (p.tipo === 'local' || p.tipo === 'compatible') {
      const n = (p.modelos || []).length;
      if (!n) return t('No elegiste ningún modelo.');
      return n === 1 ? t('1 modelo') : t('{n} modelos').replace('{n}', n);
    }
    if (p.fuente === 'jarvis') return t('Con tu clave {x}').replace('{x}', p.pista || '');
    return t(FUENTE[p.fuente] || 'Conectada');
  }

  /** What the page lists: what the person added, and a local server found running. The free
   *  one is always «added» for the server: it only counts once it can be used. */
  function visibles(lista, locales = {}) {
    return (lista || []).filter((p) => (p.agregada && !(p.tipo === 'gratis' && p.falta)) || (locales && locales[p.id] && !p.agregada));
  }

  /** Can it be removed from here? (Not a session of OpenCode or an environment variable.) */
  const quitable = (p) => !!p && p.fuente === 'jarvis';

  const api = { estadoTexto, visibles, quitable };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  // ── DOM ───────────────────────────────────────────────────────────────────
  async function _api(ruta = '', method = 'GET', body) {
    const r = await fetch(`/api/bots/proveedores${ruta}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error(d?.detail || `HTTP ${r.status}`);
    return d;
  }
  const _de = (id) => `/${encodeURIComponent(id)}`;
  const NUEVO = () => ({ id: 'nuevo', nombre: _t('Otro servicio'), tipo: 'compatible', formas: ['url'], base_url: '',
    nota: 'Cualquiera compatible con OpenAI: vLLM, LiteLLM, una API propia…' });

  function montar(h, ctx = {}) {
    const { grupo } = global.JarvisSettings.piezas;
    let d = null, locales = {};

    const instalar = () => { global.JarvisSettings?.close?.(); global.JarvisCliInstalar?.instalar?.('opencode'); };
    const cambio = () => { global.dispatchEvent(new CustomEvent('jw-modelos')); return cargar(); };   // the Agents' model picker listens
    const boton = (act, texto, id) => `<button class="btn" type="button" data-m="${act}" data-id="${esc(id)}">${esc(_t(texto))}</button>`;

    function pintar() {
      const filas = d ? visibles(d.proveedores, locales).map((p) => {
        const corre = !p.agregada;
        return `<div class="group-row"><div class="group-row__text"><span class="group-row__label" data-i18n-skip>${esc(p.nombre)}</span>
            <span class="group-row__desc">${esc(corre ? _t('Está corriendo en esta computadora.') : estadoTexto(p, _t))}</span></div>
          <div class="group-row__control">${corre ? boton('abrir', 'Usar sus modelos', p.id) : p.falta ? boton('instalar', 'Instalar', p.id) : ''}
            ${corre ? '' : `<button class="btn-icon" type="button" data-m="mas" data-id="${esc(p.id)}" aria-haspopup="menu" aria-label="${esc(_t('Más opciones'))}" data-tip="${esc(_t('Más opciones'))}">${global.icon('dots-h', 16)}</button>`}</div></div>`;
      }).join('') : '';
      h.innerHTML = grupo('Otros modelos', `${filas}<div class="group-row"><div class="group-row__text"><span class="group-row__desc">${
        esc(_t('Para tus Agentes: gratis, con una clave de API o los que corren en esta computadora.'))}</span></div>
        <div class="group-row__control"><button class="btn" type="button" data-m="elegir" aria-haspopup="menu"${d ? '' : ' disabled'}>${esc(_t('Agregar'))}</button></div></div>`, { key: 'Otros modelos' });
    }

    async function cargar(detectar) {
      try { d = await _api(detectar ? '?detectar=1' : ''); if (d.locales) locales = d.locales; }
      catch (e) { global.toast?.(e.message, 'error'); return; }
      if (h.isConnected) pintar();
    }

    const buscar = (id) => (id === 'nuevo' ? NUEVO() : d.proveedores.find((p) => p.id === id));
    async function conectar(p) {
      if (p.tipo === 'gratis' && p.falta) { instalar(); return; }
      if (p.formas.includes('url')) return porDireccion(p);
      if (!p.formas.includes('clave')) return porSesion(p);
      return porClave(p);
    }

    /* A key: checked with the company, then saved. */
    async function porClave(p) {
      const nodo = document.createElement('div');
      nodo.className = 'cta';
      nodo.innerHTML = `<label class="field"><span class="field__label">${esc(_t('Clave de API'))}</span>
          <input class="input input--mono" type="password" autocomplete="off" spellcheck="false" placeholder="${esc(p.pista || '')}"><span class="field__error" hidden></span></label>
        ${p.url_clave ? `<a class="link" href="${esc(p.url_clave)}" target="_blank" rel="noopener noreferrer">${esc(_t('Conseguir una clave'))}</a>` : ''}`;
      const inp = nodo.querySelector('input'), err = nodo.querySelector('.field__error');
      const mal = (m) => { err.hidden = false; err.textContent = _t(m); inp.focus(); };
      const v = await global.ui.dialogo({
        titulo: _t('Conectar {cli}').replace('{cli}', () => p.nombre), descripcion: _t(p.nota || ''), ancho: 'sm', cuerpo: nodo,
        acciones: [...(p.formas.includes('login') ? [{ texto: _t('Iniciar sesión'), valor: 'login' }] : []), { texto: _t('Conectar'), valor: true, primaria: true }],
        alAceptar: async () => {
          const clave = inp.value.trim();
          if (!clave) { mal('Pegá la clave primero.'); return undefined; }
          try {
            const r = await _api(`${_de(p.id)}/probar`, 'POST', { clave }).catch(() => ({}));
            if (r.estado === 'clave_invalida') { mal(_t('{x} rechazó esa clave.').replace('{x}', () => p.nombre)); return undefined; }
            await _api(_de(p.id), 'PUT', { clave });
            return r.estado === 'sin_respuesta' ? 'sin_comprobar' : true;
          } catch (e) { mal(e.message); return undefined; }
        },
      });
      if (v === 'login') { await porSesion(p); return; }
      if (!v) return;
      if (v === 'sin_comprobar') global.toast?.(_t('Clave guardada. No se pudo comprobar: {x} no respondió.').replace('{x}', () => p.nombre), 'warning');
      cambio();
    }

    /* Signing in happens in a terminal, with OpenCode's own questions. */
    async function porSesion(p) {
      if (d.opencode === false) { instalar(); return; }
      const pid = ctx.proyecto?.();
      if (!pid) { global.toast?.(_t('Abrí un proyecto primero: la terminal se abre ahí.'), 'info'); return; }
      try {
        const r = await fetch(`/api/projects/${pid}/terminals/batch`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ terminales: [{ nombre: _t('Conectar {cli}').replace('{cli}', () => p.nombre), tipo_ia: 'manual' }], comando: 'opencode auth login' }) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        global.JarvisSettings?.close?.();
        ((await r.json()) || []).forEach((x) => global.agregarTarjetaTerminal?.(x));
        global.actualizarVista?.();
        global.toast?.(_t('Elegí {x} en la terminal e iniciá sesión.').replace('{x}', () => p.nombre), 'info', 7000);
      } catch (e) { global.toast?.(e.message, 'error'); }
    }

    /* A server: its address, then which of its models to use. */
    async function porDireccion(p) {
      const propio = p.tipo === 'compatible', nodo = document.createElement('div');
      nodo.className = 'cta';
      const campo = (c, label, valor, extra = '') => `<label class="field"><span class="field__label">${esc(_t(label))}</span><input class="input" data-c="${c}" value="${esc(valor)}" spellcheck="false" autocomplete="off" ${extra}></label>`;
      nodo.innerHTML = `${propio ? campo('nombre', 'Nombre', p.id === 'nuevo' ? '' : p.nombre, `maxlength="40" placeholder="${esc(_t('Mi servidor'))}"`) : ''}
        ${campo('base_url', 'Dirección', p.base_url || '', 'placeholder="http://127.0.0.1:8000/v1"')}
        ${propio ? campo('clave', 'Clave (opcional)', '', `type="password" placeholder="${esc(p.pista || '')}"`) : ''}
        <div class="cta-modelos" role="group" aria-label="${esc(_t('Modelos'))}" hidden></div><span class="field__error" hidden></span>`;
      const $ = (c) => nodo.querySelector(`[data-c="${c}"]`)?.value.trim() || '';
      const cont = nodo.querySelector('.cta-modelos'), err = nodo.querySelector('.field__error');
      const mal = (m) => { err.hidden = false; err.textContent = _t(m); };
      let hay = false;
      const mostrar = (modelos) => {
        const elegidos = new Set(p.modelos?.length ? p.modelos : modelos);
        hay = modelos.length > 0; cont.hidden = !hay;
        cont.innerHTML = modelos.map((m) => `<label><input type="checkbox" class="check" value="${esc(m)}" ${elegidos.has(m) ? 'checked' : ''}><span data-i18n-skip>${esc(m)}</span></label>`).join('');
        const b = nodo.closest('.dialog')?.querySelector('.btn--primary');
        if (b) b.textContent = _t(hay ? 'Guardar' : 'Buscar modelos');
      };
      const conocidos = [...new Set([...(locales[p.id] || []), ...(p.modelos || [])])];
      const espera = global.ui.dialogo({
        titulo: _t('Conectar {cli}').replace('{cli}', () => p.nombre), descripcion: _t(p.nota || ''), ancho: 'sm', cuerpo: nodo,
        acciones: [{ texto: _t('Buscar modelos'), valor: true, primaria: true }],
        alAceptar: async () => {
          err.hidden = true;
          try {
            if (!hay) {
              const r = await _api(`${_de(p.id === 'nuevo' ? 'custom-x' : p.id)}/probar`, 'POST', { base_url: $('base_url'), clave: $('clave') || null });
              if (r.estado === 'ok' && r.modelos?.length) mostrar(r.modelos);
              else mal(r.estado === 'clave_invalida' ? 'Pide una clave válida.' : r.estado === 'ok' ? 'Respondió, pero no tiene modelos.' : 'No respondió en esa dirección.');
              return undefined;
            }
            const body = { base_url: $('base_url'), modelos: [...cont.querySelectorAll('input:checked')].map((x) => x.value) };
            if (propio) { body.nombre = $('nombre'); if ($('clave')) body.clave = $('clave'); }
            if (p.id === 'nuevo') await _api('', 'POST', body); else await _api(_de(p.id), 'PUT', body);
            return true;
          } catch (e) { mal(e.message); return undefined; }
        },
      });
      mostrar(conocidos);
      if (await espera) cambio();
    }

    const HACER = {
      elegir: (b, e) => global.ui.menu(b, [...d.proveedores.filter((p) => !p.agregada || (p.tipo === 'gratis' && p.falta)).map((p) => ({
        label: p.nombre, hint: p.tipo === 'gratis' ? _t('gratis') : p.tipo === 'local' ? _t('en esta computadora') : '', onSelect: () => conectar(p) })),
      '-', { label: _t('Otro servicio…'), onSelect: () => conectar(NUEVO()) }], { alinear: 'end', teclado: e.detail === 0 }),
      abrir: (b) => conectar(buscar(b.dataset.id)),
      instalar,
      mas: (b, e) => {
        const p = buscar(b.dataset.id), url = p.formas.includes('url');
        global.ui.menu(b, [
          { label: _t(url ? 'Elegir modelos' : p.fuente === 'jarvis' ? 'Cambiar la clave' : 'Usar una clave'), icon: url ? 'list-checks' : 'key', onSelect: () => conectar(p.tipo === 'gratis' ? { ...p, falta: '' } : p) },
          ...(quitable(p) ? [{ label: _t('Quitar'), icon: 'trash', danger: true, onSelect: async () => { try { await _api(_de(p.id), 'DELETE'); } catch (err) { global.toast?.(err.message, 'error'); } cambio(); } }] : []),
        ], { alinear: 'end', teclado: e.detail === 0 });
      },
    };
    h.addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (b) HACER[b.dataset.m]?.(b, e); });
    pintar();
    cargar(true);
  }

  global.JarvisModelos = { ...api, montar };
})(typeof window !== 'undefined' ? window : globalThis);
