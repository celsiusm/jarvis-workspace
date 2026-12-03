// JARVIS — Sección «Agentes» (window.JarvisAgentes), al estilo OpenBot / Grok Bot.
//
// Pantalla completa sobre el workspace (se abre desde «Agentes» de la barra):
//   · izquierda (280 px): «Te necesitan» · «Agentes» (persistentes, con su avatar
//     vivo) · «En terminales» (los CLIs abiertos en tus proyectos) · buscar · +
//   · centro: el chat — cabecera (avatar+nombre, dónde trabaja, modelo, ver su
//     navegador, panel), burbujas, pasos plegados «N pasos en X», fila en vivo
//     con brillo, tarjetas de permiso, cola de mensajes y el compositor
//   · derecha (340 px): el agente — ánimo, Actividad (su computadora: navegador,
//     tu pantalla, carpeta) y Memoria
//   · ajustes del agente (identidad, instrucciones, modelo, dónde trabaja,
//     permisos Preguntar/Permitir, computadora), «Nuevo agente» y la vista en
//     vivo de su navegador con «Tomar el control».
// Backend: /api/bots (routers/agentes.py); eventos por el WS del workspace
// (agente_turno · agente_mensaje · agente_estado · agente_aprobacion · agente_cola…).
(function (global) {
  'use strict';

  const P = global.JarvisAgentesPure;
  const AV = global.JarvisAgentesAvatar;
  const esc = P.esc;
  const t = (s) => (global.JarvisI18n && global.JarvisI18n.t ? global.JarvisI18n.t(s) : s);
  const $ = (sel, el) => (el || document).querySelector(sel);
  const ic = (n, s) => (global.icon ? global.icon(n, s || 16) : '');
  const LS_PANEL = 'jarvis.ag.panel';
  const LS_SEL = 'jarvis.ag.sel';

  const TIPOS_WS = new Set(['agente_turno', 'agente_mensaje', 'agente_estado', 'agente_aprobacion',
    'agente_aprobacion_fin', 'agente_cola', 'agente_memoria', 'agente_control', 'agentes_lista']);

  // Íconos propios (trazo 1.7, como la barra lateral).
  const SV = (d, s) => `<svg width="${s || 16}" height="${s || 16}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    paso: {
      comando: SV('<path d="m5 8 4 4-4 4M12 16h7"/>', 14), leer: SV('<path d="M6 3.5h8l4 4V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z"/><path d="M14 3.5V8h4"/>', 14),
      crear: SV('<path d="M6 3.5h8l4 4V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z"/><path d="M12 11v6M9 14h6"/>', 14),
      editar: SV('<path d="M4 20h4L19 9l-4-4L4 16z"/>', 14), buscar: SV('<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>', 14),
      web: SV('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/>', 14),
      navegador: SV('<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M3 9h18M6.5 6.8h.01M9 6.8h.01"/>', 14),
      pantalla: SV('<rect x="3" y="4" width="18" height="12" rx="2.5"/><path d="M9 20h6M12 16v4"/>', 14),
      agente: SV('<path d="M7 12a5 5 0 0 1 10 0v5H7z"/><path d="M10 12h.01M14 12h.01M12 7V4"/>', 14),
      memoria: SV('<path d="M12 5a3 3 0 0 0-5.8 1A3 3 0 0 0 4.5 11a3 3 0 0 0 2 5.5A3 3 0 0 0 12 19zM12 5a3 3 0 0 1 5.8 1 3 3 0 0 1 1.7 5 3 3 0 0 1-2 5.5A3 3 0 0 1 12 19"/>', 14),
      plan: SV('<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>', 14),
      otro: SV('<circle cx="12" cy="12" r="1.2"/><circle cx="6" cy="12" r="1.2"/><circle cx="18" cy="12" r="1.2"/>', 14),
    },
    chev: SV('<path d="m9 6 6 6-6 6"/>', 14),
    panel: SV('<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="M14.5 4.5v15"/>', 18),
    ojo: SV('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>', 15),
    mas: SV('<path d="M12 5v14M5 12h14"/>', 18),
    lupa: SV('<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>', 18),
    atras: SV('<path d="M15 6 9 12l6 6"/>', 18),
    x: SV('<path d="M6 6l12 12M18 6 6 18"/>', 18),
    engranaje: SV('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>', 18),
    enviar: SV('<path d="M12 19V5M6 11l6-6 6 6"/>', 18),
    parar: '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor"/></svg>',
    mic: SV('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>', 18),
    clip: SV('<path d="m20 11.5-8.2 8.2a5 5 0 0 1-7-7L13 4.5a3.3 3.3 0 0 1 4.7 4.7l-8.2 8.2a1.7 1.7 0 0 1-2.4-2.4l7.6-7.6"/>', 18),
    carpeta: SV('<path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>', 17),
    reloj: SV('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', 15),
  };

  // ── Estado ──────────────────────────────────────────────────────
  const S = {
    iniciado: false, abierto: false, agentes: [], sel: null, det: null, vista: 'chat',
    panel: true, tabPanel: 'actividad', filtro: '', buscando: false, opciones: null,
    pasosAbiertos: new Set(), vivoAbierto: true, tick: null, borradores: {},
    pc: null, compu: null, modelos: {},
  };
  let _root = null;

  function _leer(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } }
  function _guardar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} }

  async function _api(ruta, opts) {
    const o = opts || {};
    const r = await fetch(ruta, {
      method: o.method || 'GET',
      headers: o.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
    });
    let d = null;
    try { d = await r.json(); } catch (_) {}
    if (!r.ok) throw new Error((d && d.detail) || `HTTP ${r.status}`);
    return d;
  }

  function _ag(id) { return S.agentes.find((a) => a.id === id) || null; }
  const _quieto = () => !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  function _avatar(a, size, animo, quieto) { return AV.svg(a, { size, animo: animo || P.animo(a), quieto: quieto || _quieto() }); }

  // ── Marco ───────────────────────────────────────────────────────
  function _armar() {
    if (_root) return;
    _root = document.createElement('div');
    _root.id = 'ag';
    _root.className = 'ag';
    _root.hidden = true;
    _root.setAttribute('role', 'dialog');
    _root.setAttribute('aria-label', 'Agentes');
    _root.innerHTML = `
      <aside class="ag-side">
        <div class="ag-side-h">
          <button class="ag-ib" type="button" data-a="cerrar" title="Volver al workspace (Esc)" aria-label="Volver al workspace">${I.atras}</button>
          <b class="ag-side-t">Agentes</b>
          <button class="ag-ib" type="button" data-a="buscar" title="Buscar agentes" aria-label="Buscar agentes">${I.lupa}</button>
          <button class="ag-ib" type="button" data-a="nuevo" title="Crear un agente" aria-label="Crear un agente">${I.mas}</button>
        </div>
        <div class="ag-buscar" hidden><input type="search" id="ag-q" placeholder="Buscar agentes" autocomplete="off" spellcheck="false"></div>
        <div class="ag-lista" id="ag-lista"></div>
      </aside>
      <main class="ag-main" id="ag-main"></main>
      <aside class="ag-panel" id="ag-panel" hidden></aside>`;
    document.body.appendChild(_root);
    _root.addEventListener('click', _onClick);
    _root.addEventListener('input', _onInput);
    _root.addEventListener('keydown', _onKey);
    _root.addEventListener('change', _onChange);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && S.abierto && !document.querySelector('.ob-confirm-overlay, .ag-modal, .ag-live')) {
        if (S.vista === 'ajustes') { S.vista = 'chat'; _pintarMain(); } else cerrar();
      }
    });
  }

  // ── Abrir / cerrar ──────────────────────────────────────────────
  async function abrir(id) {
    init();
    _armar();
    S.abierto = true;
    _root.hidden = false;
    document.documentElement.classList.add('ag-abierto');
    document.querySelectorAll('#sb2-nav .sb2-it').forEach((b) => b.classList.toggle('on', b.dataset.nav === 'agentes'));
    if (!S.opciones) _api('/api/bots/opciones').then((o) => { S.opciones = o; }).catch(() => {});
    await refrescarLista();
    const elegir = id != null ? Number(id) : (S.sel || _leer(LS_SEL, null));
    const sec = P.secciones(S.agentes);
    const primero = sec.necesitan[0] || sec.agentes[0];
    await seleccionar(_ag(elegir) ? elegir : (primero ? primero.id : null));
    _tick(true);
  }

  function cerrar() {
    if (!_root) return;
    S.abierto = false;
    _root.hidden = true;
    document.documentElement.classList.remove('ag-abierto');
    document.querySelectorAll('#sb2-nav .sb2-it[data-nav="agentes"]').forEach((b) => b.classList.remove('on'));
    _tick(false);
  }

  function _tick(on) {
    clearInterval(S.tick);
    S.tick = on ? setInterval(() => { if (S.det && S.det.turno) _pintarVivo(); }, 1000) : null;
  }

  async function refrescarLista() {
    try {
      const d = await _api('/api/bots');
      S.agentes = d.agentes || [];
    } catch (_) { /* sin server: la lista queda como estaba */ }
    _pintarBadge();
    if (S.abierto) _pintarLista();
  }

  async function seleccionar(id) {
    S.sel = id;
    S.vista = 'chat';
    _guardar(LS_SEL, id);
    S.det = null;
    _pintarLista();
    if (id == null) { _pintarMain(); _pintarPanel(); return; }
    try {
      S.det = await _api(`/api/bots/${id}`);
    } catch (e) {
      S.det = null;
    }
    S.panel = _leer(LS_PANEL, true) && global.innerWidth > 1100;
    _pintarMain();
    _pintarPanel();
    _marcarLeido(id);
  }

  function _marcarLeido(id, forzar) {
    const a = _ag(id);
    if (!a || !S.abierto || (!forzar && !(a.no_leidos | 0))) return;
    a.no_leidos = 0;
    _pintarLista();
    _pintarBadge();
    _api(`/api/bots/${id}/leido`, { method: 'POST' }).catch(() => {});
  }

  // ── Barra de la izquierda ───────────────────────────────────────
  function _fila(a) {
    const chip = P.chipFila(a);
    let der = '';
    if (chip.tipo === 'aprobar') der = `<span class="ag-chip wait">${esc(t(chip.texto))}</span>`;
    else if (chip.tipo === 'puntos') der = '<span class="ag-puntos" aria-label="Trabajando"><i></i><i></i><i></i></span>';
    else if (chip.tipo === 'nuevo') der = `<span class="ag-nuevo">${esc(chip.texto)}</span>`;
    else if (chip.texto) der = `<span class="ag-hora">${esc(t(chip.texto))}</span>`;
    return `<button class="ag-fila${a.id === S.sel ? ' sel' : ''}" type="button" data-a="sel" data-id="${a.id}">
      <span class="ag-fila-av">${_avatar(a, 44)}</span>
      <span class="ag-fila-t"><span class="ag-fila-1"><b data-i18n-skip>${esc(a.nombre)}</b>${der}</span>
      <span class="ag-fila-2" data-i18n-skip>${esc(P.previa(a, t))}</span></span></button>`;
  }

  function _pintarLista() {
    const el = $('#ag-lista', _root);
    if (!el) return;
    const sec = P.secciones(S.agentes, S.filtro);
    let h = '';
    if (sec.necesitan.length) {
      h += `<div class="ag-sec"><span>${esc(t('Te necesitan'))}</span><span class="ag-cuenta">${sec.necesitan.length}</span></div>`;
      h += sec.necesitan.map(_fila).join('');
    }
    if (sec.agentes.length || !sec.necesitan.length) h += `<div class="ag-sec"><span>${esc(t('Agentes'))}</span></div>`;
    if (sec.agentes.length) h += sec.agentes.map(_fila).join('');
    else if (!sec.necesitan.length) {
      h += S.filtro ? `<p class="ag-vacio-l">${esc(t('Ningún agente con ese nombre.'))}</p>`
        : `<button class="ag-fila ag-fila-crear" type="button" data-a="nuevo"><span class="ag-fila-av">${AV.svg({ id: 0, color: 'violeta', forma: 'circulo' }, { size: 44, animo: 'idle' })}</span>
          <span class="ag-fila-t"><span class="ag-fila-1"><b>${esc(t('Creá tu primer agente'))}</b></span><span class="ag-fila-2">${esc(t('Decile qué hacer y miralo trabajar.'))}</span></span></button>`;
    }
    // Los CLIs que tenés abiertos en tus proyectos (lo que antes listaba el panel «Agentes»).
    const term = (global.JarvisSidebar && global.JarvisSidebar.agentes ? global.JarvisSidebar.agentes() : [])
      .filter((x) => x.tipo_ia && x.tipo_ia !== 'shell' && x.tipo_ia !== 'bash')
      .filter((x) => !S.filtro || String(x.nombre).toLowerCase().includes(S.filtro.toLowerCase()));
    if (term.length) {
      h += `<div class="ag-sec"><span>${esc(t('En terminales'))}</span><span class="ag-cuenta n">${term.length}</span></div>`;
      const SP = global.JarvisSidebarPure;
      h += term.map((x) => `<button class="ag-term" type="button" data-a="terminal" data-pid="${esc(x.project_id)}" data-tid="${esc(x.id)}">
          <span class="ag-term-ic">${global.cliLogo ? global.cliLogo(x.tipo_ia, 18) : ''}<span class="sb2-ring ${SP ? SP.anilloDe(x) : ''}"></span></span>
          <span class="ag-term-t"><b data-i18n-skip>${esc(x.nombre)}</b><i data-i18n-skip>${esc(x.proyecto || '')}${SP ? ' · ' + esc(SP.lineaAgente(x, t)) : ''}</i></span></button>`).join('');
    }
    el.innerHTML = h;
  }

  function _pintarBadge() {
    const el = document.getElementById('sb2-n-agentes');
    if (!el) return;
    const vivos = S.agentes.filter((a) => !a.archivado);
    const esperan = vivos.filter((a) => P.animo(a) === 'esperando').length;
    el.textContent = esperan ? String(esperan) : (vivos.length ? String(vivos.length) : '');
    el.classList.toggle('wait', !!esperan);
  }

  // ── Centro ──────────────────────────────────────────────────────
  function _pintarMain() {
    const el = $('#ag-main', _root);
    if (!el) return;
    if (!S.agentes.length && S.sel == null) { el.innerHTML = _htmlBienvenida(); return; }
    const a = S.det;
    if (!a) { el.innerHTML = `<div class="ag-cargando">${esc(t('Cargando…'))}</div>`; return; }
    if (S.vista === 'ajustes') { el.innerHTML = _htmlAjustes(a); return; }
    const tienta = P.tinta(AV.colorDe(a));
    el.innerHTML = `
      <header class="ag-head" style="--ag-c: var(--ag-${AV.colorDe(a)})">
        <button class="ag-nombre" type="button" data-a="panel" title="${esc(t('Ver detalles'))}">${_avatar(a, 26)}<b data-i18n-skip>${esc(a.nombre)}</b></button>
        <span class="ag-lugar" title="${esc(a.directorio || '')}"><i class="ag-dot ${P.animo(a) === 'trabajando' ? 'work' : 'ok'}"></i><span data-i18n-skip>${esc(P.lugar(a))}</span></span>
        <span class="ag-head-sp"></span>
        <button class="ag-pill" type="button" data-a="ver-nav" title="${esc(t('Ver su navegador en vivo'))}" ${a.navegador && a.navegador.abierto ? '' : 'hidden'}>${I.ojo}<span>${esc(t('Ver'))}</span></button>
        ${(a.equipo || []).length ? `<span class="ag-lugar ag-eq-chip" title="${esc(t('Reparte el trabajo entre su equipo'))}">${I.paso.agente}<span>${esc(t('Orquesta a {n}').replace('{n}', a.equipo.length))}</span></span>` : ''}
        <button class="ag-pill" type="button" data-a="modelo" aria-haspopup="menu" title="${esc(P.NOMBRE_MOTOR[a.cli] || '')}"><span data-i18n-skip>${esc(P.etiquetaModelo(a.cli, a.modelo, t))}</span>${P.esGratis(a.modelo) ? `<span class="ag-gratis">${esc(t('Gratis'))}</span>` : ''}${SV('<path d="m6 9 6 6 6-6"/>', 14)}</button>
        <button class="ag-ib${S.panel ? ' on' : ''}" type="button" data-a="panel" title="${esc(t('Detalles'))}" aria-label="${esc(t('Detalles'))}">${I.panel}</button>
      </header>
      <div class="ag-tr" id="ag-tr" style="--ag-c: var(--ag-${AV.colorDe(a)})" data-tinta="${tienta}">
        <div class="ag-tr-in" id="ag-tr-in"></div>
      </div>
      <div class="ag-pie" style="--ag-c: var(--ag-${AV.colorDe(a)})" data-tinta="${tienta}">
        <div class="ag-cola" id="ag-cola"></div>
        <div class="ag-comp" id="ag-comp">
          <button class="ag-cib" type="button" data-a="adjuntar" title="${esc(t('Adjuntar archivos'))}" aria-label="${esc(t('Adjuntar archivos'))}">${I.clip}</button>
          <textarea id="ag-ta" rows="1" placeholder="${esc(t('Escribile a {x}').replace('{x}', a.nombre))}" spellcheck="true"></textarea>
          <button class="ag-cib" type="button" data-a="mic" title="${esc(t('Dictar'))}" aria-label="${esc(t('Dictar'))}">${I.mic}</button>
          <button class="ag-send" type="button" data-a="enviar" aria-label="${esc(t('Enviar'))}">${I.enviar}</button>
        </div>
        <input type="file" id="ag-file" multiple hidden>
      </div>`;
    const ta = $('#ag-ta', el);
    ta.value = S.borradores[a.id] || '';
    _autoAlto(ta);
    _pintarTr(true);
    _pintarCola();
    _pintarBoton();
    if (global.innerWidth > 700) setTimeout(() => ta.focus(), 30);
  }

  // ── Motor y modelo (crear agente · ajustes · menú de la cabecera) ─
  function _motorInstalado(cli) {
    const m = ((S.opciones && S.opciones.motores) || []).find((x) => x.id === cli);
    return m ? m.instalado : true;
  }

  function _htmlMotor(cli, attr) {
    return `<div class="ag-seg chico ag-motor">${['claude', 'opencode'].map((c) => `<button type="button" ${attr} data-v="${c}" class="${c === (cli || 'claude') ? 'on' : ''}">${esc(P.NOMBRE_MOTOR[c])}${_motorInstalado(c) ? '' : `<i class="ag-noinst">${esc(t('no instalado'))}</i>`}</button>`).join('')}</div>
      <p class="ag-aj-nota2">${esc((cli || 'claude') === 'opencode'
        ? t('OpenCode mueve cualquier modelo: los gratis de OpenCode Zen (DeepSeek Flash y otros), Gemini, OpenRouter, modelos locales… los que tengas configurados.')
        : t('Claude Code con tu suscripción de Claude.'))}</p>`;
  }

  async function _cargarModelos(cli, refrescar) {
    if (cli !== 'opencode') return;
    const c = S.modelos[cli];
    if (c && (c.estado === 'cargando' || (c.estado === 'ok' && !refrescar))) return;
    S.modelos[cli] = { estado: 'cargando', lista: [], error: null };
    setTimeout(_repintarModelos, 0);
    try {
      const d = await _api(`/api/bots/modelos?cli=${cli}${refrescar ? '&refrescar=1' : ''}`);
      const lista = d.modelos || [];
      S.modelos[cli] = { estado: d.error && !lista.length ? 'error' : 'ok', lista, error: d.error };
    } catch (e) {
      S.modelos[cli] = { estado: 'error', lista: [], error: e.message };
    }
    _repintarModelos();
  }

  function _repintarModelos() {
    document.querySelectorAll('.ag-mod').forEach((box) => {
      const l = box.querySelector('.ag-mod-l');
      if (l) l.innerHTML = _htmlListaModelos(box.dataset.cli, box.dataset.sel, (box.querySelector('.ag-mod-q') || {}).value || '');
    });
  }

  function _htmlModelos(cli, modelo, ctx) {
    if ((cli || 'claude') !== 'opencode') {
      const ms = (S.opciones && S.opciones.modelos) || [{ id: 'opus', nombre: 'Opus' }, { id: 'sonnet', nombre: 'Sonnet' }, { id: 'haiku', nombre: 'Haiku' }];
      return `<div class="ag-segm" data-ctx="${ctx}">${ms.map((m) => `<button type="button" data-a="elegir-modelo" data-v="${esc(m.id)}" class="${modelo === m.id ? 'on' : ''}"><b>${esc(m.nombre)}</b>${m.nota ? `<i>${esc(t(m.nota))}</i>` : ''}</button>`).join('')}</div>`;
    }
    _cargarModelos('opencode');
    return `<div class="ag-mod" data-cli="opencode" data-sel="${esc(modelo || '')}" data-ctx="${ctx}">
      <input class="ag-mod-q" type="search" placeholder="${esc(t('Buscar modelo: deepseek, flash, gemini…'))}" autocomplete="off" spellcheck="false">
      <div class="ag-mod-l">${_htmlListaModelos('opencode', modelo || '', '')}</div>
      <div class="ag-mod-otro"><input class="ag-mod-in" placeholder="${esc(t('u otro: proveedor/modelo'))}" autocomplete="off" spellcheck="false"><button class="ag-btn sm" type="button" data-a="elegir-modelo-otro">${esc(t('Usar'))}</button></div>
    </div>`;
  }

  function _htmlListaModelos(cli, sel, q) {
    const c = S.modelos[cli] || { estado: 'cargando', lista: [] };
    let h = `<button type="button" data-a="elegir-modelo" data-v="" class="${!sel ? 'on' : ''}"><b>${esc(t('Predeterminado de OpenCode'))}</b><i>${esc(t('El que tengas configurado en OpenCode'))}</i></button>`;
    if (c.estado === 'cargando') return h + `<p class="ag-mod-msg">${esc(t('Buscando los modelos de OpenCode…'))}</p>`;
    if (c.estado === 'error') {
      if (c.error === 'no_instalado') {
        return h + `<p class="ag-mod-msg">${esc(t('OpenCode no está instalado en esta máquina.'))} <button class="ag-lnk" type="button" data-a="instalar-motor" data-v="opencode">${esc(t('Instalar OpenCode'))}</button></p>`;
      }
      return h + `<p class="ag-mod-msg">${esc(t('No pude leer los modelos de OpenCode.'))} <button class="ag-lnk" type="button" data-a="reintentar-modelos">${esc(t('Reintentar'))}</button></p>`;
    }
    let lista = P.filtrarModelos(c.lista, q);
    // El elegido va arriba (sin filtro): si no, uno de proveedor propio queda perdido al fondo.
    if (sel && !q) {
      const elegido = c.lista.find((m) => m.id === sel)
        || { id: sel, nombre: P.etiquetaModelo('opencode', sel), proveedor: sel.split('/')[0], gratis: P.esGratis(sel) };
      lista = [elegido, ...lista.filter((m) => m.id !== sel)];
    }
    h += lista.slice(0, 200).map((m) => `<button type="button" data-a="elegir-modelo" data-v="${esc(m.id)}" class="${m.id === sel ? 'on' : ''}"><b data-i18n-skip>${esc(m.nombre)}</b><i data-i18n-skip>${esc(m.proveedor)}</i>${m.gratis ? `<span class="ag-gratis">${esc(t('Gratis'))}</span>` : ''}</button>`).join('');
    if (!lista.length) h += `<p class="ag-mod-msg">${esc(t('Ningún modelo coincide.'))}</p>`;
    return h;
  }

  // El valor elegido, desde un clic adentro de un selector.
  function _modeloDe(b) {
    if (b.dataset.a === 'elegir-modelo-otro') {
      const v = ((b.closest('.ag-mod') || document).querySelector('.ag-mod-in') || {}).value || '';
      return v.trim();
    }
    return b.dataset.v || '';
  }

  function _htmlEquipo(a) {
    const otros = S.agentes.filter((o) => o.id !== a.id && !o.archivado);
    const eq = (a.equipo || []).map(Number);
    if (!otros.length) return `<p class="ag-ph-v">${esc(t('Creá otro agente para armarle un equipo.'))}</p>`;
    return otros.map((o) => `<label class="ag-eq"><input type="checkbox" data-a="equipo-tg" data-id="${o.id}" ${eq.includes(o.id) ? 'checked' : ''}>
      <span class="ag-eq-av">${_avatar(o, 30, null, true)}</span>
      <span class="ag-eq-t"><b data-i18n-skip>${esc(o.nombre)}</b><i data-i18n-skip>${esc(P.NOMBRE_MOTOR[o.cli] || o.cli)} · ${esc(P.etiquetaModelo(o.cli, o.modelo, t))}</i></span>
      ${P.esGratis(o.modelo) ? `<span class="ag-gratis">${esc(t('Gratis'))}</span>` : ''}</label>`).join('');
  }

  function _htmlBienvenida() {
    const ej = [{ id: 11, color: 'violeta', forma: 'nube' }, { id: 12, color: 'turquesa', forma: 'cuadro' }, { id: 13, color: 'naranja', forma: 'antena' }];
    return `<div class="ag-bienvenida">
      <div class="ag-bv-avs">${ej.map((x, i) => AV.svg(x, { size: 72, animo: ['idle', 'trabajando', 'listo'][i] })).join('')}</div>
      <h1>${esc(t('Poné a trabajar a un agente.'))}</h1>
      <p>${esc(t('Un agente es un compañero con nombre propio: le escribís qué hacer y trabaja en su carpeta, con su propio navegador, y te pide permiso antes de cambiar algo.'))}</p>
      <ol><li>${esc(t('Creá un agente y contale para qué está.'))}</li><li>${esc(t('Pedile algo y miralo trabajar: cada paso queda a la vista.'))}</li></ol>
      <button class="ag-btn pri" type="button" data-a="nuevo">${esc(t('Crear un agente'))}</button>
    </div>`;
  }

  function _htmlVacioChat(a) {
    const ej = { tipo: 'yo', texto: t('Compará precios de vuelos a Madrid en tres aerolíneas') };
    return `<div class="ag-vacio">
      <div class="ag-vacio-av">${_avatar(a, 80, 'idle')}</div>
      <h2 data-i18n-skip>${esc(t('{x} está listo.').replace('{x}', a.nombre))}</h2>
      <p class="ag-vacio-s">${esc(t('Pedile algo y miralo trabajar.'))}</p>
      <p class="ag-vacio-q">${esc(t('Puede usar la terminal, su propio navegador{pc} y pedirle cosas a otros agentes. Te pregunta antes de cambiar algo.').replace('{pc}', a.computadora ? t(', tu computadora') : ''))}</p>
      <div class="ag-vacio-ej" aria-hidden="true"><div class="ag-b yo">${esc(ej.texto)}</div>
        <div class="ag-vivo-fila"><span class="ag-vivo-av">${_avatar(a, 30, 'trabajando', true)}</span><span class="ag-brillo">${esc(t('Comparando precios en tres aerolíneas'))}</span><span class="ag-vivo-t">6 s</span></div></div>
    </div>`;
  }

  function _cercaDelFinal(el) { return el.scrollHeight - el.scrollTop - el.clientHeight < 120; }

  function _pintarTr(abajo) {
    const a = S.det;
    const tr = $('#ag-tr', _root), inn = $('#ag-tr-in', _root);
    if (!a || !inn) return;
    const pegado = abajo || _cercaDelFinal(tr);
    const its = P.items(a.mensajes || [], Date.now(), t);
    if (!its.length && !a.turno && !(a.aprobaciones || []).length) {
      inn.innerHTML = _htmlVacioChat(a);
      return;
    }
    inn.innerHTML = its.map(_htmlItem).join('') + '<div id="ag-vivo"></div>';
    _pintarVivo();
    if (pegado) tr.scrollTop = tr.scrollHeight;
  }

  function _htmlItem(it) {
    switch (it.tipo) {
      case 'hora': return `<div class="ag-sep">${esc(it.texto)}</div>`;
      case 'yo': return `<div class="ag-b yo${it.junta ? ' junta' : ''}" data-i18n-skip>${esc(it.texto)}${it.enCola ? `<span class="ag-b-nota">${esc(t('Enviado mientras trabajaba'))}</span>` : ''}</div>`;
      case 'agente': return `<div class="ag-b bot${it.junta ? ' junta' : ''}" data-i18n-skip>${P.md(it.texto)}</div>`;
      case 'pedido': return `<div class="ag-b bot pedido"><span class="ag-b-de">${esc(t('Pedido de {x}').replace('{x}', it.de))}</span><span data-i18n-skip>${esc(it.texto)}</span></div>`;
      case 'pedido-hecho': return `<div class="ag-linea">${I.paso.agente}<span>${esc(t('Le pidió a'))} <button class="ag-lnk" type="button" data-a="sel" data-id="${esc(it.a_id)}" data-i18n-skip>${esc(it.a)}</button></span><i data-i18n-skip>${esc(P.recorte(it.texto, 90))}</i></div>`;
      case 'aviso': return `<div class="ag-aviso${it.error ? ' err' : ''}"><span data-i18n-skip>${esc(it.texto)}</span>${_accionAviso(it.codigo)}</div>`;
      case 'pasos': return _htmlPasos(it.pasos, it.resumen, it.key);
      default: return '';
    }
  }

  function _accionAviso(codigo) {
    if (codigo === 'limite' || codigo === 'login') return `<button class="ag-lnk" type="button" data-a="cuentas">${esc(t('Abrir Cuentas y uso'))}</button>`;
    if (codigo === 'no_instalado') return `<button class="ag-lnk" type="button" data-a="instalar">${esc(t('Instalar Claude Code'))}</button>`;
    return '';
  }

  function _htmlPaso(p) {
    const ico = p.estado === 'corriendo' ? '<span class="ag-spin"></span>' : (I.paso[p.tipo] || I.paso.otro);
    const der = p.estado === 'error' ? `<span class="ag-paso-e">${esc(t('Falló'))}</span>` : '';
    const mono = p.tipo === 'comando';
    const detalle = p.detalle ? `<span class="ag-paso-d${mono ? ' mono' : ''}" data-i18n-skip>${esc(p.detalle)}</span>` : '';
    const res = p.resumen ? `<pre class="ag-paso-r" data-i18n-skip>${esc(p.resumen)}</pre>` : '';
    return `<details class="ag-paso${p.estado === 'error' ? ' err' : ''}"><summary><span class="ag-paso-i">${ico}</span>
      <span class="ag-paso-t">${mono ? '' : esc(t(p.titulo))}${detalle}</span>${der}</summary>${res}</details>`;
  }

  function _htmlPasos(pasos, r, key) {
    const abierto = S.pasosAbiertos.has(key);
    return `<details class="ag-pasos" data-key="${esc(key)}"${abierto ? ' open' : ''}><summary>${I.chev}<span>${esc(r.texto)}</span>${r.fallos ? `<span class="ag-paso-e">, ${esc(r.fallosTxt)}</span>` : ''}</summary>
      <div class="ag-pasos-l">${(pasos || []).filter((p) => p.tipo !== 'plan').map(_htmlPaso).join('')}</div></details>`;
  }

  // La fila en vivo + las tarjetas que esperan + el texto que va llegando.
  // Cuatro partes que se repintan por separado: el tic de cada segundo sólo
  // toca textos (etiqueta y tiempo), y una tarjeta de permiso no se vuelve a
  // dibujar mientras sigue pendiente (repintarla en medio de un clic lo perdía).
  function _pintarVivo() {
    const el = document.getElementById('ag-vivo');
    const a = S.det;
    if (!el || !a) return;
    const turno = a.turno;
    const aps = a.aprobaciones || [];
    if (!turno && !aps.length) { el.innerHTML = ''; el.dataset.forma = ''; return; }
    const tr = $('#ag-tr', _root);
    const pegado = tr && _cercaDelFinal(tr);
    const esperando = aps.length > 0;
    const pasos = (turno && turno.pasos || []).filter((p) => p.tipo !== 'plan');
    if (!el.querySelector('.ag-vivo-fila')) {
      el.innerHTML = '<div class="ag-vivo-fila"></div><div class="ag-vivo-pasos"></div><div class="ag-vivo-cards"></div><div class="ag-vivo-txt"></div>';
    }
    // 1) La fila: se arma de nuevo sólo si cambia su forma; si no, textos.
    const fila = el.querySelector('.ag-vivo-fila');
    const forma = `${esperando ? 'e' : 't'}|${pasos.length ? 1 : 0}|${S.vivoAbierto ? 1 : 0}`;
    const etiqueta = P.etiquetaVivo(turno, Date.now(), esperando, t);
    const transc = P.transcurrido(turno, Date.now());
    if (el.dataset.forma !== forma) {
      el.dataset.forma = forma;
      fila.classList.toggle('espera', esperando);
      fila.innerHTML = `<span class="ag-vivo-av">${_avatar(a, 34, esperando ? 'esperando' : 'trabajando')}</span>
        <span class="${esperando ? 'ag-vivo-l' : 'ag-brillo'}" data-i18n-skip></span><span class="ag-vivo-t"></span>
        ${pasos.length ? `<button class="ag-vivo-tg${S.vivoAbierto ? ' on' : ''}" type="button" data-a="vivo-tg" aria-label="${esc(t('Ver los pasos'))}">${I.chev}</button>` : ''}`;
    }
    const lab = fila.querySelector('.ag-vivo-l, .ag-brillo');
    if (lab && lab.textContent !== etiqueta) lab.textContent = etiqueta;
    const tt = fila.querySelector('.ag-vivo-t');
    if (tt && tt.textContent !== transc) tt.textContent = transc;
    // 2) Los pasos en vivo (cambian con cada evento del turno, no con el tic).
    const hp = pasos.length && S.vivoAbierto ? `<div class="ag-pasos-l vivo">${pasos.map(_htmlPaso).join('')}</div>` : '';
    const cp = el.querySelector('.ag-vivo-pasos');
    if (cp.dataset.h !== hp) { cp.dataset.h = hp; cp.innerHTML = hp; }
    // 3) Las tarjetas: por id — una tarjeta pendiente nunca se repinta.
    const cc = el.querySelector('.ag-vivo-cards');
    const ids = aps.map((x) => x.id);
    cc.querySelectorAll('.ag-card').forEach((c) => { if (!ids.includes(c.dataset.ap)) c.remove(); });
    for (const ap of aps) {
      if (!cc.querySelector(`.ag-card[data-ap="${CSS.escape(ap.id)}"]`)) cc.insertAdjacentHTML('beforeend', _htmlTarjeta(ap));
    }
    // 4) El texto que va llegando, con el cursor dentro del último párrafo.
    let ht = '';
    if (turno && (turno.texto || turno.vivo)) {
      let html = P.md([turno.texto, turno.vivo].filter(Boolean).join('\n\n'));
      const k = html.lastIndexOf('</p>');
      html = k >= 0 ? html.slice(0, k) + '<span class="ag-cursor"></span>' + html.slice(k) : html + '<span class="ag-cursor"></span>';
      ht = `<div class="ag-b bot stream" data-i18n-skip>${html}</div>`;
    }
    const ct = el.querySelector('.ag-vivo-txt');
    if (ct.dataset.h !== ht) { ct.dataset.h = ht; ct.innerHTML = ht; }
    if (pegado) tr.scrollTop = tr.scrollHeight;
  }

  function _htmlTarjeta(ap) {
    const c = P.tarjeta(ap, t);
    const diff = c.diff ? `<div class="ag-diff" data-i18n-skip>${c.diff.antes ? `<pre class="menos">${esc(P.recorte(c.diff.antes, 1200))}</pre>` : ''}<pre class="mas">${esc(c.diff.despues.slice(0, 1600))}</pre></div>` : '';
    const prin = c.soloTarea ? 'tarea' : 'una';
    return `<div class="ag-card" data-ap="${esc(ap.id)}">
      <div class="ag-card-h"><div><b>${esc(c.titulo)}</b>${c.motivo ? `<p data-i18n-skip>${esc(c.motivo)}</p>` : ''}</div><span class="ag-chip wait">${esc(t('Te espera'))}</span></div>
      <div class="ag-code" data-i18n-skip>${c.lugar ? `<span class="ag-code-l">${esc(P.lugar({ directorio: c.lugar }))}</span>` : ''}<code>${esc(c.codigo)}</code></div>${diff}
      <div class="ag-card-a">
        <button class="ag-btn ghost" type="button" data-a="aprobar" data-d="denegar">${esc(t('Denegar'))}</button>
        <button class="ag-btn sec" type="button" data-a="aprobar" data-d="siempre">${esc(t('Permitir siempre'))}</button>
        <span class="ag-split"><button class="ag-btn pri" type="button" data-a="aprobar" data-d="${prin}">${esc(c.soloTarea ? t('Permitir en esta tarea') : t('Permitir'))}</button><button class="ag-btn pri ag-split-m" type="button" data-a="aprobar-menu" aria-haspopup="menu" aria-label="${esc(t('Más opciones'))}">${SV('<path d="m6 9 6 6 6-6"/>', 14)}</button></span>
      </div>
      <div class="ag-menu" hidden>
        ${c.soloTarea ? `<button type="button" data-a="aprobar" data-d="una">${esc(t('Permitir una vez'))}</button>` : `<button type="button" data-a="aprobar" data-d="tarea">${esc(t('Permitir en esta tarea'))}</button>`}
        ${c.sitio ? `<button type="button" data-a="aprobar" data-d="sitio" data-i18n-skip>${esc(t('Siempre en {x}').replace('{x}', c.sitio))}</button>` : ''}
      </div>
    </div>`;
  }

  function _pintarCola() {
    const el = $('#ag-cola', _root);
    if (!el || !S.det) return;
    const cola = S.det.cola || [];
    el.innerHTML = cola.length ? `<div class="ag-cola-h">${esc(t('Esperando para enviar'))}</div>` + cola.map((m) => `
      <div class="ag-cola-it"><span data-i18n-skip>${esc(P.recorte(m.texto, 120))}</span>
        <button class="ag-lnk" type="button" data-a="cola-ya" data-mid="${m.id}">${esc(t('Enviar ahora'))}</button>
        <button class="ag-ib chico" type="button" data-a="cola-x" data-mid="${m.id}" title="${esc(t('Quitar'))}" aria-label="${esc(t('Quitar'))}">${I.x}</button></div>`).join('') : '';
  }

  function _trabajando() { return !!(S.det && (S.det.turno || (S.det.aprobaciones || []).length || S.det.estado_vivo === 'trabajando')); }

  function _pintarBoton() {
    const b = $('.ag-send', _root), ta = $('#ag-ta', _root);
    if (!b || !ta) return;
    const parar = _trabajando() && !ta.value.trim();
    b.classList.toggle('parar', parar);
    b.innerHTML = parar ? I.parar : I.enviar;
    b.dataset.a = parar ? 'parar' : 'enviar';
    b.setAttribute('aria-label', parar ? t('Parar') : t('Enviar'));
    b.title = parar ? t('Parar') : t('Enviar (Enter)');
  }

  function _autoAlto(ta) {
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 220) + 'px';
    const comp = ta.closest('.ag-comp');
    if (comp) comp.classList.toggle('alto', ta.scrollHeight > 44);
  }

  async function _enviar() {
    const ta = $('#ag-ta', _root);
    const a = S.det;
    if (!ta || !a) return;
    const texto = ta.value.trim();
    if (!texto) return;
    ta.value = '';
    delete S.borradores[a.id];
    _autoAlto(ta);
    _pintarBoton();
    try {
      await _api(`/api/bots/${a.id}/mensajes`, { method: 'POST', body: { texto } });
    } catch (e) {
      ta.value = texto;
      _autoAlto(ta);
      global.toast && global.toast(t('No se pudo enviar: {x}').replace('{x}', e.message), 'error');
    }
  }

  // ── Panel derecho ───────────────────────────────────────────────
  function _pintarPanel() {
    const el = $('#ag-panel', _root);
    if (!el) return;
    const a = S.det;
    el.hidden = !(a && S.panel && S.vista === 'chat');
    if (el.hidden) return;
    const st = P.estadoPanel(a, t);
    const pc = S.pc || {};
    const nav = pc.navegador || a.navegador || {};
    const pant = pc.pantalla || {};
    const mem = a.memoria || [];
    el.innerHTML = `
      <div class="ag-panel-h"><button class="ag-ib" type="button" data-a="ajustes" title="${esc(t('Ajustes del agente'))}" aria-label="${esc(t('Ajustes del agente'))}">${I.engranaje}</button>
        <span></span><button class="ag-ib" type="button" data-a="panel" title="${esc(t('Cerrar'))}" aria-label="${esc(t('Cerrar'))}">${I.x}</button></div>
      <div class="ag-hero">${_avatar(a, 84)}<b data-i18n-skip>${esc(a.nombre)}</b><span class="ag-est ${st.clase}"><i></i><span data-i18n-skip>${esc(st.texto)}</span></span></div>
      <div class="ag-seg" role="tablist">
        <button type="button" role="tab" data-a="tab" data-tab="actividad" class="${S.tabPanel === 'actividad' ? 'on' : ''}">${esc(t('Actividad'))}</button>
        <button type="button" role="tab" data-a="tab" data-tab="memoria" class="${S.tabPanel === 'memoria' ? 'on' : ''}">${esc(t('Memoria'))}</button>
      </div>
      ${S.tabPanel === 'actividad' ? `${_htmlPanelEquipo(a)}
        <div class="ag-ph">${esc(t('Computadora'))}</div>
        <div class="ag-tarj">
          <div class="ag-tr-row">${I.paso.navegador}<span class="ag-tr-t"><b>${esc(t('Navegador'))}</b><i data-i18n-skip>${esc(nav.abierto ? (nav.titulo || nav.url || t('Abierto')) : t('Cerrado · se abre cuando lo usa'))}</i></span>
            <button class="ag-btn sm" type="button" data-a="ver-nav">${esc(nav.control === 'persona' ? t('Lo tenés vos') : t('Ver'))}</button></div>
          <div class="ag-tr-row">${I.paso.pantalla}<span class="ag-tr-t"><b>${esc(t('Tu pantalla'))}</b><i>${esc(!pant.backend ? t('No disponible en esta máquina') : (a.computadora ? t('Puede usarla (te pregunta)') : t('Apagada')))}</i></span>
            ${pant.backend ? `<label class="ag-sw" title="${esc(t('Dejar que use tu computadora'))}"><input type="checkbox" data-a="sw-pc" ${a.computadora ? 'checked' : ''}><span></span></label>` : ''}</div>
          <div class="ag-tr-row">${I.carpeta}<span class="ag-tr-t"><b>${esc(t('Carpeta'))}</b><i class="mono" data-i18n-skip title="${esc(a.directorio || '')}">${esc(P.lugar({ directorio: a.directorio }))}</i></span></div>
        </div>
        <div class="ag-ph">${esc(t('Permisos'))}</div>
        <div class="ag-tarj ag-perm-res">${['comandos', 'archivos', 'navegador', 'escritorio'].map((k) => `<span class="${a.permisos[k] === 'permitir' ? 'si' : ''}">${esc(t(_NOMBRE_PERM[k]))}: <b>${esc(t(a.permisos[k] === 'permitir' ? 'Permitir' : 'Preguntar'))}</b></span>`).join('')}
          <button class="ag-lnk" type="button" data-a="ajustes">${esc(t('Cambiar'))}</button></div>`
      : `
        <div class="ag-ph">${esc(t('Lo que recuerda'))}</div>
        ${mem.length ? `<div class="ag-tarj">${mem.map((m) => `<div class="ag-mem"><span data-i18n-skip>${esc(m.texto)}</span><button class="ag-ib chico" type="button" data-a="mem-x" data-mid="${esc(m.id)}" title="${esc(t('Olvidar'))}" aria-label="${esc(t('Olvidar'))}">${I.x}</button></div>`).join('')}</div>`
          : `<p class="ag-ph-v">${esc(t('Nada todavía. El agente guarda datos acá cuando le pedís que se acuerde de algo.'))}</p>`}
        <div class="ag-mem-n"><input id="ag-mem-in" type="text" maxlength="500" placeholder="${esc(t('Agregá un dato que deba saber'))}"><button class="ag-btn sm" type="button" data-a="mem-add">${esc(t('Agregar'))}</button></div>`}`;
    if (!S.pc || S.pc._id !== a.id) _cargarPc(a.id);
  }

  function _htmlPanelEquipo(a) {
    const eq = P.equipoDe(S.agentes, a.equipo || []);
    const jefes = P.jefesDe(S.agentes, a.id);
    const fila = (o) => `<button class="ag-tr-row ag-eq-row" type="button" data-a="sel" data-id="${o.id}">${_avatar(o, 30)}
      <span class="ag-tr-t"><b data-i18n-skip>${esc(o.nombre)}</b><i data-i18n-skip>${esc(P.NOMBRE_MOTOR[o.cli] || o.cli)} · ${esc(P.etiquetaModelo(o.cli, o.modelo, t))}</i></span>${I.chev}</button>`;
    let h = '';
    if (eq.length) h += `<div class="ag-ph">${esc(t('Su equipo'))}</div><div class="ag-tarj">${eq.map(fila).join('')}</div>`;
    if (jefes.length) h += `<div class="ag-ph">${esc(t('Trabaja para'))}</div><div class="ag-tarj">${jefes.map(fila).join('')}</div>`;
    return h;
  }

  const _NOMBRE_PERM = { comandos: 'Comandos', archivos: 'Archivos', navegador: 'Navegador', escritorio: 'Tu computadora' };

  async function _cargarPc(id) {
    S.pcTs = Date.now();
    try {
      const d = await _api(`/api/bots/${id}/computadora`);
      d._id = id;
      S.pc = d;
      if (S.det && S.det.id === id) _pintarPanel();
    } catch (_) {}
  }

  // ── Ajustes del agente ──────────────────────────────────────────
  const PERMISOS = [
    ['comandos', 'Ejecutar comandos', 'Comandos en la terminal de su carpeta.'],
    ['archivos', 'Cambiar archivos', 'Crear y editar archivos.'],
    ['navegador', 'Hacer clic y escribir en el navegador', 'Mirar y navegar nunca pregunta.'],
    ['escritorio', 'Controlar tu computadora (mouse y teclado)', 'Sólo si la encendés abajo.'],
  ];

  function _htmlAjustes(a) {
    const proys = (global.JarvisProyectos ? global.JarvisProyectos() : []) || [];
    const pant = S.opciones && S.opciones.pantalla;
    const sitios = (a.permisos && a.permisos.sitios) || [];
    return `<div class="ag-aj">
      <div class="ag-aj-top"><button class="ag-pill" type="button" data-a="volver">${I.atras}<span>${esc(t('Volver al chat'))}</span></button></div>
      <div class="ag-aj-hero">${_avatar(a, 88)}<div><input class="ag-aj-nombre" id="ag-aj-nombre" value="${esc(a.nombre)}" maxlength="40" aria-label="${esc(t('Nombre'))}" data-i18n-skip>
        <p data-i18n-skip>${esc(P.NOMBRE_MOTOR[a.cli] || a.cli)} · ${esc(P.etiquetaModelo(a.cli, a.modelo, t))} · ${esc(t('trabaja en {x}').replace('{x}', P.lugar(a)))}</p></div></div>
      <section class="ag-aj-c"><h3>${esc(t('Imagen'))}</h3>${_htmlPicker(a.color, a.forma, 'aj')}</section>
      <section class="ag-aj-c"><h3>${esc(t('Rol e instrucciones'))}</h3>
        <textarea id="ag-aj-inst" rows="6" placeholder="${esc(t('Qué hace este agente, cómo trabaja, qué tiene que evitar…'))}">${esc(a.instrucciones || '')}</textarea>
        <div class="ag-aj-acc" id="ag-aj-acc" hidden><button class="ag-btn ghost" type="button" data-a="inst-cancelar">${esc(t('Cancelar'))}</button><button class="ag-btn pri" type="button" data-a="inst-guardar">${esc(t('Guardar'))}</button></div></section>
      <section class="ag-aj-c"><h3>${esc(t('Motor y modelo'))}</h3>
        ${_htmlMotor(a.cli, 'data-a="set-cli"')}
        ${_htmlModelos(a.cli, a.modelo, 'aj')}</section>
      <section class="ag-aj-c"><h3>${esc(t('Dónde trabaja'))}</h3>
        <label class="ag-campo"><span>${esc(t('Proyecto'))}</span><select id="ag-aj-proy"><option value="">${esc(t('Su carpeta propia'))}</option>
          ${proys.map((p) => `<option value="${esc(p.id)}"${String(p.id) === String(a.project_id || '') ? ' selected' : ''} data-i18n-skip>${esc(p.name || p.nombre)}</option>`).join('')}</select></label>
        <p class="ag-aj-nota mono" data-i18n-skip>${esc(a.directorio || '')}</p></section>
      <section class="ag-aj-c"><h3>${esc(t('Equipo'))}</h3>
        <p class="ag-aj-nota2">${esc(t('Con un equipo, este agente se vuelve orquestador: planifica y le reparte el trabajo a los que marques, que pueden ser más fuertes que él (por ejemplo, un modelo gratis dirigiendo a Claude Opus).'))}</p>
        ${_htmlEquipo(a)}</section>
      <section class="ag-aj-c"><h3>${esc(t('Permisos'))}</h3>
        ${PERMISOS.map(([k, tit, sub]) => `<div class="ag-perm"><div><b>${esc(t(tit))}</b><i>${esc(t(sub))}</i></div>
          <div class="ag-seg chico"><button type="button" data-a="set-perm" data-k="${k}" data-v="preguntar" class="${a.permisos[k] !== 'permitir' ? 'on' : ''}">${esc(t('Preguntar'))}</button><button type="button" data-a="set-perm" data-k="${k}" data-v="permitir" class="${a.permisos[k] === 'permitir' ? 'on' : ''}">${esc(t('Permitir'))}</button></div></div>`).join('')}
        ${sitios.map((s) => `<div class="ag-perm"><div><b data-i18n-skip>${esc(s)}</b><i>${esc(t('El navegador actúa sin preguntar en este sitio.'))}</i></div><button class="ag-lnk" type="button" data-a="quitar-sitio" data-v="${esc(s)}">${esc(t('Dejar de permitir'))}</button></div>`).join('')}
      </section>
      <section class="ag-aj-c"><h3>${esc(t('Tu computadora'))}</h3>
        <div class="ag-perm"><div><b>${esc(t('Puede usar tu computadora'))}</b><i>${esc(pant ? t('Mira tu pantalla y usa el mouse y el teclado. Siempre te pregunta antes, salvo que lo permitas arriba.') : t('No hay cómo manejar la pantalla en esta máquina (hace falta WSL o X11 con xdotool).'))}</i></div>
          <label class="ag-sw"><input type="checkbox" data-a="sw-pc" ${a.computadora ? 'checked' : ''} ${pant ? '' : 'disabled'}><span></span></label></div></section>
      <section class="ag-aj-c"><h3>${esc(t('Más'))}</h3>
        <div class="ag-aj-mas"><button class="ag-btn sec" type="button" data-a="borrar-chat">${esc(t('Borrar el chat'))}</button>
          <button class="ag-btn peligro" type="button" data-a="eliminar">${esc(t('Eliminar agente'))}</button></div></section>
    </div>`;
  }

  function _htmlPicker(color, forma, pre) {
    return `<div class="ag-pick" data-pre="${pre}">
      <div class="ag-pick-f">${AV.FORMAS.map((f) => `<button type="button" class="${f === forma ? 'on' : ''}" data-a="pick-forma" data-v="${f}" title="${esc(f)}">${AV.svg({ id: 1, color, forma: f }, { size: 40, quieto: true })}</button>`).join('')}</div>
      <div class="ag-pick-c">${AV.COLORES.map((c) => `<button type="button" class="${c === color ? 'on' : ''}" data-a="pick-color" data-v="${c}" style="--ag-c: var(--ag-${c})" title="${esc(c)}" aria-label="${esc(c)}"></button>`).join('')}</div>
    </div>`;
  }

  async function _patch(cambios) {
    const a = S.det;
    if (!a) return;
    try {
      const nuevo = await _api(`/api/bots/${a.id}`, { method: 'PATCH', body: cambios });
      Object.assign(S.det, nuevo);
      const i = S.agentes.findIndex((x) => x.id === a.id);
      if (i >= 0) Object.assign(S.agentes[i], nuevo);
      _pintarLista();
      return nuevo;
    } catch (e) {
      global.toast && global.toast(e.message, 'error');
      return null;
    }
  }

  // ── Nuevo agente ────────────────────────────────────────────────
  function _nuevo() {
    const n = S.agentes.length;
    const st = { color: AV.COLORES[(n * 5) % 12], forma: AV.FORMAS[(n * 7) % 12], mas: false, cli: 'claude', modelo: 'sonnet', equipo: [] };
    const proys = (global.JarvisProyectos ? global.JarvisProyectos() : []) || [];
    const m = document.createElement('div');
    m.className = 'ag-modal';
    const pintar = () => {
      const nombre = ($('#ag-n-nombre', m) || {}).value || '';
      m.innerHTML = `<div class="ag-modal-c" role="dialog" aria-modal="true" aria-label="${esc(t('Nuevo agente'))}">
        <button class="ag-ib ag-modal-x" type="button" data-n="x" aria-label="${esc(t('Cerrar'))}">${I.x}</button>
        <div class="ag-n-prev">${AV.svg({ id: 99, color: st.color, forma: st.forma }, { size: 112, animo: nombre.trim() ? 'listo' : 'idle' })}</div>
        ${_htmlPicker(st.color, st.forma, 'n')}
        <input class="ag-n-nombre" id="ag-n-nombre" maxlength="40" placeholder="${esc(t('Poné un nombre'))}" autocomplete="off" value="${esc(nombre)}">
        <button class="ag-lnk ag-n-mas" type="button" data-n="mas">${esc(st.mas ? t('Menos opciones') : t('Más opciones'))}</button>
        <div class="ag-n-ops" ${st.mas ? '' : 'hidden'}>
          <label class="ag-campo"><span>${esc(t('Para qué está'))}</span><textarea id="ag-n-inst" rows="3" placeholder="${esc(t('Ej.: revisá el deploy cada mañana y avisame si algo falla'))}">${esc(st.inst || '')}</textarea></label>
          <div class="ag-campo"><span>${esc(t('Motor y modelo'))}</span>${_htmlMotor(st.cli, 'data-n="cli"')}${_htmlModelos(st.cli, st.modelo, 'n')}</div>
          <label class="ag-campo"><span>${esc(t('Dónde trabaja'))}</span><select id="ag-n-proy"><option value="">${esc(t('Su carpeta propia'))}</option>${proys.map((p) => `<option value="${esc(p.id)}"${String(st.proy || '') === String(p.id) ? ' selected' : ''}>${esc(p.name || p.nombre)}</option>`).join('')}</select></label>
          ${S.agentes.length ? `<div class="ag-campo"><span>${esc(t('Orquesta a (opcional)'))}</span><div class="ag-n-eq">${S.agentes.filter((o) => !o.archivado).map((o) => `<button type="button" data-n="equipo" data-id="${o.id}" class="${st.equipo.includes(o.id) ? 'on' : ''}">${_avatar(o, 22, null, true)}<span data-i18n-skip>${esc(o.nombre)}</span></button>`).join('')}</div></div>` : ''}
        </div>
        <button class="ag-btn pri grande" type="button" data-n="crear" ${nombre.trim() ? '' : 'disabled'}>${esc(t('Crear agente'))}</button>
      </div>`;
      const inp = $('#ag-n-nombre', m);
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    };
    const guardarOps = () => {
      if ($('#ag-n-inst', m)) { st.inst = $('#ag-n-inst', m).value; st.proy = $('#ag-n-proy', m).value; }
    };
    const cerrarM = () => { m.remove(); };
    m.addEventListener('click', async (e) => {
      if (e.target === m) { cerrarM(); return; }
      const b = e.target.closest('[data-n], [data-a^="pick-"], [data-a^="elegir-modelo"], [data-a="reintentar-modelos"], [data-a="instalar-motor"]');
      if (!b) return;
      guardarOps();
      if (b.dataset.a === 'elegir-modelo' || b.dataset.a === 'elegir-modelo-otro') {
        st.modelo = _modeloDe(b);
        const box = b.closest('.ag-mod, .ag-segm');
        if (box) {
          if (box.dataset) box.dataset.sel = st.modelo;
          box.querySelectorAll('[data-a="elegir-modelo"]').forEach((x) => x.classList.toggle('on', (x.dataset.v || '') === st.modelo));
        }
        return;
      }
      if (b.dataset.a === 'reintentar-modelos') { _cargarModelos('opencode', true); return; }
      if (b.dataset.a === 'instalar-motor') { cerrarM(); cerrar(); global.JarvisCliInstalar?.instalar?.(b.dataset.v); return; }
      if (b.dataset.n === 'cli') { st.cli = b.dataset.v; st.modelo = st.cli === 'claude' ? 'sonnet' : ''; pintar(); return; }
      if (b.dataset.n === 'equipo') {
        const id = Number(b.dataset.id);
        st.equipo = st.equipo.includes(id) ? st.equipo.filter((x) => x !== id) : st.equipo.concat([id]);
        b.classList.toggle('on', st.equipo.includes(id));
        return;
      }
      if (b.dataset.a === 'pick-forma') { st.forma = b.dataset.v; pintar(); return; }
      if (b.dataset.a === 'pick-color') { st.color = b.dataset.v; pintar(); return; }
      if (b.dataset.n === 'x') { cerrarM(); return; }
      if (b.dataset.n === 'mas') { st.mas = !st.mas; pintar(); return; }
      if (b.dataset.n === 'crear') {
        const nombre = $('#ag-n-nombre', m).value.trim();
        if (!nombre) return;
        b.disabled = true;
        try {
          const nuevo = await _api('/api/bots', { method: 'POST', body: {
            nombre, color: st.color, forma: st.forma, instrucciones: st.inst || '',
            cli: st.cli, modelo: st.modelo, equipo: st.equipo, project_id: st.proy || null } });
          cerrarM();
          await refrescarLista();
          await seleccionar(nuevo.id);
        } catch (err) {
          b.disabled = false;
          global.toast && global.toast(err.message, 'error');
        }
      }
    });
    m.addEventListener('input', (e) => {
      if (e.target.classList.contains('ag-mod-q')) { _repintarModelos(); return; }
      if (e.target.id === 'ag-n-nombre') {
        const ok = !!e.target.value.trim();
        const cb = $('[data-n="crear"]', m);
        if (cb) cb.disabled = !ok;
        const prev = $('.ag-n-prev', m);
        if (prev) prev.innerHTML = AV.svg({ id: 99, color: st.color, forma: st.forma }, { size: 112, animo: ok ? 'listo' : 'idle' });
      }
    });
    m.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); cerrarM(); }
      if (e.key === 'Enter' && e.target.id === 'ag-n-nombre') { e.preventDefault(); $('[data-n="crear"]', m).click(); }
    });
    document.body.appendChild(m);
    pintar();
  }

  // ── Vista en vivo del navegador del agente ──────────────────────
  function _verNavegador() {
    const a = S.det;
    if (!a) return;
    const v = document.createElement('div');
    v.className = 'ag-live';
    v.innerHTML = `<div class="ag-live-h">
        <span class="ag-live-who">${_avatar(a, 26, 'trabajando', true)}<b data-i18n-skip>${esc(t('Navegador de {x}').replace('{x}', a.nombre))}</b></span>
        <span class="ag-live-url" data-i18n-skip></span>
        <span class="ag-live-ctl"></span>
        ${a.computadora && S.pc && S.pc.pantalla && S.pc.pantalla.backend ? `<button class="ag-pill oscuro" type="button" data-l="pantalla">${esc(t('Tu pantalla'))}</button>` : ''}
        <button class="ag-ib claro" type="button" data-l="x" aria-label="${esc(t('Cerrar'))}" title="${esc(t('Cerrar (Esc)'))}">${I.x}</button></div>
      <div class="ag-live-b"><img class="ag-live-img" alt="" draggable="false"><div class="ag-live-msg">${esc(t('Conectando con su navegador…'))}</div></div>`;
    document.body.appendChild(v);
    const img = $('.ag-live-img', v), msg = $('.ag-live-msg', v), url = $('.ag-live-url', v), ctl = $('.ag-live-ctl', v);
    let quien = 'agente', modo = 'navegador', timerPant = null;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws/bots/${a.id}/pantalla`);
    const pintarCtl = () => {
      v.classList.toggle('persona', quien === 'persona');
      ctl.innerHTML = modo !== 'navegador' ? '' : quien === 'persona'
        ? `<span class="ag-ctl-t vos">${esc(t('Tenés el control'))}</span><button class="ag-btn sm pri" type="button" data-l="devolver">${esc(t('Devolver a {x}').replace('{x}', a.nombre))}</button>`
        : `<span class="ag-ctl-t">${esc(t('{x} tiene el control').replace('{x}', a.nombre))}</span><button class="ag-btn sm" type="button" data-l="tomar">${esc(t('Tomar el control'))}</button>`;
    };
    pintarCtl();
    ws.onmessage = (e) => {
      let d; try { d = JSON.parse(e.data); } catch (_) { return; }
      if (d.t === 'frame' && modo === 'navegador') { img.src = 'data:image/jpeg;base64,' + d.data; msg.hidden = true; }
      else if (d.t === 'nav') url.textContent = d.url || '';
      else if (d.t === 'control') { quien = d.quien; pintarCtl(); }
      else if (d.t === 'err') { msg.hidden = false; msg.textContent = d.msg; }
    };
    ws.onclose = () => { if (v.isConnected && modo === 'navegador') { msg.hidden = false; msg.textContent = t('Se cerró la conexión.'); } };
    const enviarWs = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
    const xy = (e) => {
      const r = img.getBoundingClientRect();
      return { x: Math.round((e.clientX - r.left) * (img.naturalWidth || 1280) / r.width), y: Math.round((e.clientY - r.top) * (img.naturalHeight || 800) / r.height) };
    };
    const cerrarV = () => { clearInterval(timerPant); try { ws.close(); } catch (_) {} v.remove(); document.removeEventListener('keydown', onKey, true); };
    const onKey = (e) => {
      if (e.key === 'Escape' && quien !== 'persona') { e.preventDefault(); e.stopPropagation(); cerrarV(); return; }
      if (quien === 'persona' && modo === 'navegador' && !e.target.closest('input, textarea')) {
        e.preventDefault(); e.stopPropagation();
        const mods = (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
        enviarWs({ t: 'key', a: 'down', key: e.key, code: e.code, mods });
        enviarWs({ t: 'key', a: 'up', key: e.key, code: e.code, mods });
      }
    };
    document.addEventListener('keydown', onKey, true);
    img.addEventListener('mousedown', (e) => { if (quien === 'persona') { e.preventDefault(); enviarWs({ t: 'mouse', a: 'down', ...xy(e), b: e.button === 2 ? 'right' : 'left' }); } else if (modo === 'navegador') _sugerirTomar(); });
    img.addEventListener('mouseup', (e) => { if (quien === 'persona') enviarWs({ t: 'mouse', a: 'up', ...xy(e), b: e.button === 2 ? 'right' : 'left' }); });
    img.addEventListener('wheel', (e) => { if (quien === 'persona') { e.preventDefault(); enviarWs({ t: 'wheel', ...xy(e), dx: e.deltaX, dy: e.deltaY }); } }, { passive: false });
    let ultMov = 0;
    img.addEventListener('mousemove', (e) => { if (quien === 'persona' && performance.now() - ultMov > 40) { ultMov = performance.now(); enviarWs({ t: 'mouse', a: 'move', ...xy(e) }); } });
    const _sugerirTomar = () => { const b = $('[data-l="tomar"]', v); if (b) { b.classList.add('pulso'); setTimeout(() => b.classList.remove('pulso'), 900); } };
    v.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-l]');
      if (!b) return;
      const l = b.dataset.l;
      if (l === 'x') cerrarV();
      else if (l === 'tomar') enviarWs({ t: 'tomar' });
      else if (l === 'devolver') enviarWs({ t: 'devolver' });
      else if (l === 'pantalla') {
        modo = modo === 'navegador' ? 'pantalla' : 'navegador';
        b.textContent = modo === 'navegador' ? t('Tu pantalla') : t('Su navegador');
        pintarCtl();
        clearInterval(timerPant);
        if (modo === 'pantalla') {
          const cargar = async () => { try { const d = await _api(`/api/bots/${a.id}/escritorio`); img.src = 'data:image/jpeg;base64,' + d.img; msg.hidden = true; } catch (err) { msg.hidden = false; msg.textContent = err.message; } };
          cargar();
          timerPant = setInterval(cargar, 1500);
          url.textContent = t('Tu pantalla, como la ve el agente');
        }
      }
    });
  }

  // ── Dictado (mic del compositor) ────────────────────────────────
  let _rec = null;
  async function _dictar(btn) {
    if (_rec) { _rec.stop(); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (_) {
      global.toast && global.toast(t('No hay acceso al micrófono.'), 'error'); return;
    }
    const chunks = [];
    _rec = new MediaRecorder(stream);
    btn.classList.add('grabando');
    _rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    _rec.onstop = async () => {
      stream.getTracks().forEach((x) => x.stop());
      btn.classList.remove('grabando');
      _rec = null;
      const fd = new FormData();
      fd.append('audio', new Blob(chunks, { type: 'audio/webm' }), 'dictado.webm');
      try {
        const r = await fetch('/api/voice/transcribe', { method: 'POST', body: fd });
        const d = await r.json();
        const ta = $('#ag-ta', _root);
        const txt = (d && (d.text || d.texto) || '').trim();
        if (ta && txt) { ta.value = (ta.value ? ta.value.replace(/\s*$/, ' ') : '') + txt; _autoAlto(ta); _pintarBoton(); ta.focus(); }
      } catch (_) { global.toast && global.toast(t('No se pudo transcribir.'), 'error'); }
    };
    _rec.start();
  }

  // Adjuntos: archivos de texto chicos van adentro del mensaje como bloque de código.
  async function _adjuntar(files) {
    const ta = $('#ag-ta', _root);
    if (!ta) return;
    for (const f of files) {
      if (f.size > 200 * 1024) { global.toast && global.toast(t('{x} es muy grande (máx. 200 KB).').replace('{x}', f.name), 'warning'); continue; }
      try {
        const txt = await f.text();
        ta.value += `${ta.value ? '\n\n' : ''}${f.name}:\n\`\`\`\n${txt.replace(/```/g, "'''")}\n\`\`\``;
      } catch (_) {}
    }
    _autoAlto(ta);
    _pintarBoton();
  }

  // ── Eventos del DOM ─────────────────────────────────────────────
  async function _onClick(e) {
    const b = e.target.closest('[data-a]');
    // Un clic fuera de un menú abierto lo cierra.
    _root.querySelectorAll('.ag-menu:not([hidden]), .ag-pop').forEach((m) => {
      if (m.contains(e.target)) return;                        // clic adentro (p. ej. el buscador del menú)
      if (m.classList.contains('ag-pop')) { if (!b || b.dataset.a !== 'modelo') m.remove(); }
      else if (!b || b.dataset.a !== 'aprobar-menu') m.hidden = true;
    });
    if (!b) return;
    const a = b.dataset.a;
    const det = S.det;
    switch (a) {
      case 'cerrar': cerrar(); break;
      case 'buscar': {
        S.buscando = !S.buscando;
        const box = $('.ag-buscar', _root);
        box.hidden = !S.buscando;
        if (S.buscando) $('#ag-q', _root).focus(); else { S.filtro = ''; $('#ag-q', _root).value = ''; _pintarLista(); }
        break;
      }
      case 'nuevo': _nuevo(); break;
      case 'sel': seleccionar(Number(b.dataset.id)); break;
      case 'terminal': cerrar(); global.JarvisIrATerminal && global.JarvisIrATerminal(b.dataset.pid, b.dataset.tid); break;
      case 'panel':
        S.panel = !S.panel;
        _guardar(LS_PANEL, S.panel);
        $('.ag-head .ag-ib[data-a="panel"]', _root)?.classList.toggle('on', S.panel);
        _pintarPanel();
        break;
      case 'tab': S.tabPanel = b.dataset.tab; _pintarPanel(); break;
      case 'ajustes': S.vista = 'ajustes'; _pintarMain(); _pintarPanel(); break;
      case 'volver': S.vista = 'chat'; _pintarMain(); _pintarPanel(); break;
      case 'enviar': _enviar(); break;
      case 'parar': if (det) _api(`/api/bots/${det.id}/parar`, { method: 'POST' }).catch(() => {}); break;
      case 'mic': _dictar(b); break;
      case 'adjuntar': $('#ag-file', _root)?.click(); break;
      case 'vivo-tg': S.vivoAbierto = !S.vivoAbierto; _pintarVivo(); break;
      case 'ver-nav': _verNavegador(); break;
      case 'cuentas': cerrar(); global.JarvisSettings?.open?.('cuentas'); break;   // Ajustes vive debajo de esta vista
      case 'instalar': cerrar(); global.JarvisNuevoAgente?.(); break;
      case 'modelo': _menuModelo(b); break;
      case 'elegir-modelo':
      case 'elegir-modelo-otro': {
        const ctx = (b.closest('[data-ctx]') || {}).dataset ? b.closest('[data-ctx]').dataset.ctx : '';
        const v = _modeloDe(b);
        if (b.dataset.a === 'elegir-modelo-otro' && !v) break;
        _root.querySelectorAll('.ag-pop').forEach((x) => x.remove());
        await _patch({ modelo: v });
        if (ctx === 'menu' || ctx === 'aj') _pintarMain();
        break;
      }
      case 'set-cli': if (det && det.cli !== b.dataset.v) { await _patch({ cli: b.dataset.v }); _pintarMain(); } break;
      case 'reintentar-modelos': _cargarModelos('opencode', true); break;
      case 'instalar-motor': cerrar(); global.JarvisCliInstalar?.instalar?.(b.dataset.v); break;
      case 'aprobar-menu': { const m = b.closest('.ag-card').querySelector('.ag-menu'); m.hidden = !m.hidden; break; }
      case 'aprobar': {
        const card = b.closest('.ag-card');
        if (!card || !det) break;
        card.classList.add('enviando');
        try {
          await _api(`/api/bots/${det.id}/aprobaciones/${card.dataset.ap}`, { method: 'POST', body: { decision: b.dataset.d } });
        } catch (err) { card.classList.remove('enviando'); global.toast && global.toast(err.message, 'error'); }
        break;
      }
      case 'cola-x': if (det) _api(`/api/bots/${det.id}/cola/${b.dataset.mid}`, { method: 'DELETE' }).catch(() => {}); break;
      case 'cola-ya': if (det) _api(`/api/bots/${det.id}/cola/${b.dataset.mid}/ya`, { method: 'POST' }).catch(() => {}); break;
      case 'mem-x':
        if (det) { const d = await _api(`/api/bots/${det.id}/memoria/${encodeURIComponent(b.dataset.mid)}`, { method: 'DELETE' }); det.memoria = d.memoria; _pintarPanel(); }
        break;
      case 'mem-add': _agregarMemoria(); break;
      case 'pick-forma': await _patch({ forma: b.dataset.v }); _pintarMain(); break;
      case 'pick-color': await _patch({ color: b.dataset.v }); _pintarMain(); break;
      case 'set-perm': {
        const p = Object.assign({}, det.permisos, { [b.dataset.k]: b.dataset.v });
        await _patch({ permisos: p }); _pintarMain(); break;
      }
      case 'quitar-sitio': {
        const p = Object.assign({}, det.permisos, { sitios: (det.permisos.sitios || []).filter((s) => s !== b.dataset.v) });
        await _patch({ permisos: p }); _pintarMain(); break;
      }
      case 'inst-guardar': await _patch({ instrucciones: $('#ag-aj-inst', _root).value }); $('#ag-aj-acc', _root).hidden = true; global.toast && global.toast(t('Instrucciones guardadas.'), 'success'); break;
      case 'inst-cancelar': $('#ag-aj-inst', _root).value = det.instrucciones || ''; $('#ag-aj-acc', _root).hidden = true; break;
      case 'borrar-chat':
        if (await global.confirmar(t('Se borra la conversación y el agente empieza una sesión nueva. Su memoria queda.'), { titulo: t('¿Borrar el chat?'), confirmText: t('Borrar'), peligro: true })) {
          await _api(`/api/bots/${det.id}/chat`, { method: 'DELETE' });
          await seleccionar(det.id);
        }
        break;
      case 'eliminar':
        if (await global.confirmar(t('Se borran el agente, su chat, su memoria y su navegador. Su carpeta de trabajo queda.'), { titulo: t('¿Eliminar a {x}?').replace('{x}', det.nombre), confirmText: t('Eliminar'), peligro: true })) {
          await _api(`/api/bots/${det.id}`, { method: 'DELETE' });
          S.sel = null;
          await refrescarLista();
          const sec = P.secciones(S.agentes);
          const sig = sec.necesitan[0] || sec.agentes[0];
          await seleccionar(sig ? sig.id : null);
        }
        break;
      default: break;
    }
  }

  function _menuModelo(btn) {
    const a = S.det;
    const abierto = _root.querySelector('.ag-pop');
    _root.querySelectorAll('.ag-pop').forEach((m) => m.remove());
    if (abierto) return;                                       // segundo clic: cierra
    const m = document.createElement('div');
    m.className = 'ag-pop' + (a.cli === 'opencode' ? ' ancho' : '');
    m.setAttribute('role', 'menu');
    m.innerHTML = `<div class="ag-pop-h">${esc(P.NOMBRE_MOTOR[a.cli] || a.cli)}</div>${_htmlModelos(a.cli, a.modelo, 'menu')}`;
    const r = btn.getBoundingClientRect(), z = (global.JarvisEscala && global.JarvisEscala.zoom && global.JarvisEscala.zoom()) || 1;
    m.style.top = `${r.bottom / z + 6}px`;
    m.style.right = `${Math.max(8, (global.innerWidth - r.right) / z)}px`;
    _root.appendChild(m);
    const q = m.querySelector('.ag-mod-q');
    if (q) q.focus();
  }

  async function _agregarMemoria() {
    const inp = $('#ag-mem-in', _root);
    const det = S.det;
    if (!inp || !det || !inp.value.trim()) return;
    try {
      const d = await _api(`/api/bots/${det.id}/memoria`, { method: 'POST', body: { texto: inp.value.trim() } });
      det.memoria = d.memoria;
      _pintarPanel();
    } catch (e) { global.toast && global.toast(e.message, 'error'); }
  }

  function _onInput(e) {
    const el = e.target;
    if (el.id === 'ag-q') { S.filtro = el.value; _pintarLista(); }
    else if (el.classList.contains('ag-mod-q')) _repintarModelos();
    else if (el.id === 'ag-ta') { if (S.det) S.borradores[S.det.id] = el.value; _autoAlto(el); _pintarBoton(); }
    else if (el.id === 'ag-aj-inst') { const acc = $('#ag-aj-acc', _root); if (acc) acc.hidden = el.value === (S.det.instrucciones || ''); }
  }

  async function _onChange(e) {
    const el = e.target;
    if (el.id === 'ag-file') { await _adjuntar([...el.files]); el.value = ''; }
    else if (el.dataset.a === 'equipo-tg') {
      const id = Number(el.dataset.id);
      const eq = (S.det.equipo || []).map(Number).filter((x) => x !== id).concat(el.checked ? [id] : []);
      await _patch({ equipo: eq });
    } else if (el.dataset.a === 'sw-pc') { await _patch({ computadora: el.checked }); S.pc = null; _pintarPanel(); if (S.vista === 'ajustes') _pintarMain(); }
    else if (el.id === 'ag-aj-proy') { await _patch({ project_id: el.value || null }); _pintarMain(); }
    else if (el.id === 'ag-aj-nombre') { const v = el.value.trim(); if (v && v !== S.det.nombre) { await _patch({ nombre: v }); } else el.value = S.det.nombre; }
  }

  function _onKey(e) {
    if (e.target.id === 'ag-ta' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); _enviar(); }
    else if (e.target.id === 'ag-mem-in' && e.key === 'Enter') { e.preventDefault(); _agregarMemoria(); }
    else if (e.target.classList.contains('ag-mod-in') && e.key === 'Enter') { e.preventDefault(); e.target.parentElement.querySelector('[data-a="elegir-modelo-otro"]').click(); }
    else if (e.target.id === 'ag-aj-nombre' && e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
    else if (e.target.id === 'ag-q' && e.key === 'Escape') { e.stopPropagation(); S.buscando = false; S.filtro = ''; e.target.value = ''; $('.ag-buscar', _root).hidden = true; _pintarLista(); }
  }

  // ── Eventos del server (WS del workspace) ───────────────────────
  let _debLista = null;
  function _listaPronto() { clearTimeout(_debLista); _debLista = setTimeout(refrescarLista, 250); }

  function evento(d) {
    if (!d || !TIPOS_WS.has(d.type)) return false;
    const id = d.agente_id;
    const det = S.det && S.det.id === id ? S.det : null;
    switch (d.type) {
      case 'agente_turno':
        if (det) {
          det.turno = d.turno;
          if (S.abierto && S.vista === 'chat') _pintarVivo();
          _pintarBoton();
          // Usó su navegador y el panel lo creía cerrado → refrescar «Computadora» y el botón «Ver».
          const usa = d.turno && (d.turno.pasos || []).some((p) => p.tipo === 'navegador');
          if (usa) {
            if (!(det.navegador && det.navegador.abierto)) {
              det.navegador = Object.assign({}, det.navegador, { abierto: true });
              const pill = $('.ag-head [data-a="ver-nav"]', _root);
              if (pill) pill.hidden = false;
            }
            if (Date.now() - (S.pcTs || 0) > 3000) _cargarPc(id);
          }
        }
        break;
      case 'agente_mensaje':
        if (det) {
          det.mensajes = (det.mensajes || []).filter((m) => m.id !== d.mensaje.id).concat([d.mensaje]);
          if (S.abierto && S.vista === 'chat') { _pintarTr(d.mensaje.rol === 'yo'); if (d.mensaje.rol !== 'yo') _marcarLeido(id, true); }
        }
        if (det && d.mensaje.rol === 'agente') _cargarPc(id);
        if (d.mensaje.rol === 'agente' && (!S.abierto || S.sel !== id)) _avisar(id, d.mensaje);
        _listaPronto();
        break;
      case 'agente_estado':
        if (det) { det.estado_vivo = d.estado; det.en_cola = d.cola; _pintarBoton(); }
        _listaPronto();
        break;
      case 'agente_aprobacion':
        if (det) { det.aprobaciones = (det.aprobaciones || []).filter((x) => x.id !== d.aprobacion.id).concat([d.aprobacion]); if (S.abierto && S.vista === 'chat') _pintarVivo(); }
        if (!S.abierto || S.sel !== id) _avisarAprobacion(id, d.aprobacion);
        _listaPronto();
        break;
      case 'agente_aprobacion_fin':
        if (det) { det.aprobaciones = (det.aprobaciones || []).filter((x) => x.id !== d.id); if (S.abierto) _pintarVivo(); }
        _listaPronto();
        break;
      case 'agente_cola':
        if (det) { det.cola = d.cola || []; if (d.quitado) det.mensajes = (det.mensajes || []).filter((m) => m.id !== d.quitado); if (S.abierto && S.vista === 'chat') { _pintarCola(); if (d.quitado) _pintarTr(); } }
        break;
      case 'agente_memoria':
        if (det) _api(`/api/bots/${id}`).then((x) => { det.memoria = x.memoria; if (S.abierto) _pintarPanel(); }).catch(() => {});
        break;
      case 'agente_control':
        if (det && S.pc) { S.pc.navegador = Object.assign({}, S.pc.navegador, { control: d.quien }); _pintarPanel(); }
        break;
      case 'agentes_lista':
        _listaPronto();
        break;
      default: break;
    }
    return true;
  }

  function _avisar(id, m) {
    const a = _ag(id);
    if (!a || !global.toast) return;
    global.toast(`${a.nombre}: ${P.recorte(m.texto || t('terminó'), 90)}`, m.estado === 'error' ? 'warning' : 'info', 6000,
      { accion: { texto: t('Ver'), alHacer: () => abrir(id) } });
  }
  function _avisarAprobacion(id, ap) {
    const a = _ag(id);
    if (!a || !global.toast) return;
    global.toast(`${a.nombre}: ${P.quiere(ap, t)}`, 'warning', 10000, { accion: { texto: t('Ver'), alHacer: () => abrir(id) } });
  }

  function init() {
    if (S.iniciado) return;
    S.iniciado = true;
    refrescarLista();
  }

  global.JarvisAgentes = {
    init, abrir, cerrar, evento, refrescarLista, seleccionar,
    estaAbierto: () => S.abierto,
    agentes: () => S.agentes.slice(),
    TIPOS_WS,
  };
})(typeof window !== 'undefined' ? window : globalThis);
