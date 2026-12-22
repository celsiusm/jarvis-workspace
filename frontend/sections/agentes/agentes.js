// JARVIS — Sección «Agentes» (window.JarvisAgentes).
//
// No tiene marco propio: el shell (shell/workspace.js, `window.JarvisShell`) le da
// dos anfitriones y la sección pinta SÓLO adentro de ellos (más menús, popovers y
// diálogos flotantes):
//   · principal (#jw-agente-main): el agente. Arriba su nombre, «Chat | Computadora» y el
//     modelo. En «Chat», la conversación; en «Computadora», su pantalla en vivo
//     (agentes-compu.js) — con el chat al lado cuando entran los dos (≥ 1100 px) y el
//     compositor siempre a mano. También la página de ajustes del agente.
//   · dock (#jw-agente-dock): quién es y cómo está, Automatizaciones
//     (agentes-rutinas.js), Computadora, su equipo y lo que recuerda.
// La lista de agentes la pinta el shell en la barra lateral (GET /api/bots).
// Backend: /api/bots (routers/agentes.py), /api/rutinas (routers/rutinas.py),
// /api/computadora (routers/agentes_computadora.py); eventos por el WS del workspace.
(function (global) {
  'use strict';

  const P = global.JarvisAgentesPure;
  const AV = global.JarvisAgentesAvatar;
  const esc = P.esc;
  const fill = P.fill;
  const t = (s) => (global.JarvisI18n && global.JarvisI18n.t ? global.JarvisI18n.t(s) : s);
  const $ = (sel, el) => (el || document).querySelector(sel);
  const ic = (n, s) => (global.icon ? global.icon(n, s || 16) : '');
  const UI = () => global.ui || {};
  const RUT = () => global.JarvisAgentesRutinas;
  const PC = () => global.JarvisAgentesCompu;
  const PL = global.JarvisAgentesPlantillas;
  const SHELL = () => global.JarvisShell;
  const LS_SEL = 'jarvis.ag.sel';
  const LS_VISTA = 'jarvis.ag.vista';       // 'chat' | 'pc': lo último que miraste

  const TIPOS_WS = new Set(['agente_turno', 'agente_mensaje', 'agente_estado', 'agente_aprobacion',
    'agente_aprobacion_fin', 'agente_cola', 'agente_memoria', 'agente_control', 'agentes_lista',
    // Automatizaciones
    'rutinas_cambio', 'rutina_ejecucion', 'agente_vigilancia', 'conexion_estado',
    // Su computadora
    'agente_mensaje_actualizado', 'agente_accion_necesaria', 'agente_accion_resuelta', 'agente_delegacion',
    'agente_recibo', 'computadora_partes']);

  // Íconos propios (trazo 1.6, como shared/ui.js) para lo que el set compartido no tiene.
  const SV = (d, s) => `<svg width="${s || 16}" height="${s || 16}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    chev: SV('<path d="m9 6 6 6-6 6"/>', 14),
    abajo: SV('<path d="m6 9 6 6 6-6"/>', 14),
    arriba: SV('<path d="M12 19V5M6 11l6-6 6 6"/>', 18),
    parar: '<svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="3" fill="currentColor"/></svg>',
    sobre: SV('<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7 8 6 8-6"/>'),
    enlace: SV('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
    reloj: SV('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
    globo: SV('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/>'),
    pedido: SV('<path d="M7 17 17 7M9 7h8v8"/>', 15),
    volver: SV('<path d="M15 6 9 12l6 6"/>', 14),
  };
  const PASO = {
    comando: SV('<path d="m5 8 4 4-4 4M12 16h7"/>', 14), leer: SV('<path d="M6 3.5h8l4 4V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z"/><path d="M14 3.5V8h4"/>', 14),
    crear: SV('<path d="M6 3.5h8l4 4V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z"/><path d="M12 11v6M9 14h6"/>', 14),
    editar: SV('<path d="M4 20h4L19 9l-4-4L4 16z"/>', 14), buscar: SV('<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>', 14),
    web: SV('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/>', 14),
    navegador: SV('<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M3 9h18M6.5 6.8h.01M9 6.8h.01"/>', 14),
    escritorio: SV('<rect x="3" y="4" width="18" height="12" rx="2.5"/><path d="M9 20h6M12 16v4M7 8h4"/>', 14),
    terminal: SV('<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="m7 10 3 2.5L7 15M12.5 15H17"/>', 14),
    agente: SV('<path d="M7 12a5 5 0 0 1 10 0v5H7z"/><path d="M10 12h.01M14 12h.01M12 7V4"/>', 14),
    memoria: SV('<path d="M12 5a3 3 0 0 0-5.8 1A3 3 0 0 0 4.5 11a3 3 0 0 0 2 5.5A3 3 0 0 0 12 19zM12 5a3 3 0 0 1 5.8 1 3 3 0 0 1 1.7 5 3 3 0 0 1-2 5.5A3 3 0 0 1 12 19"/>', 14),
    rutina: SV('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', 14),
    correo: SV('<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7 8 6 8-6"/>', 14),
    plan: SV('<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>', 14),
    pr: SV('<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5v7M18 15.5V10a4 4 0 0 0-4-4h-3m2.5-2.5L11 6l2.500 2.500"/>', 14),
    otro: SV('<circle cx="12" cy="12" r="1.2"/><circle cx="6" cy="12" r="1.2"/><circle cx="18" cy="12" r="1.2"/>', 14),
  };
  const ICONO = { reloj: I.reloj, sobre: I.sobre, globo: I.globo, enlace: I.enlace };

  // ── Estado ──────────────────────────────────────────────────────
  const S = {
    iniciado: false, abierto: false, main: null, dock: null,
    agentes: [], sel: null, det: null, vista: 'chat',
    pasosAbiertos: new Set(), vivoAbierto: false, tick: null, borradores: {},
    modelos: null, opciones: null,
    necesita: {},            // aid → Set(mensaje_id): «Acción necesaria» sin resolver
    aviso: new Set(),        // agentes con un aviso de vigilancia que no viste
    proximas: [],            // GET /api/rutinas/proximas
    zonaEnviada: false,
  };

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
    if (!r.ok) {
      const err = new Error((d && typeof d.detail === 'string' && d.detail) || `HTTP ${r.status}`);
      err.status = r.status; err.datos = d;
      throw err;
    }
    return d;
  }
  const _toast = (m, tipo, dur, opts) => { if (global.toast) global.toast(m, tipo, dur, opts); };

  function _ag(id) { return S.agentes.find((a) => a.id === Number(id)) || null; }
  const _quieto = () => !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  function _avatar(a, size, animo, quieto) { return AV.svg(a, { size, animo: animo || P.animo(a), quieto: quieto || _quieto() }); }
  const _color = (a) => AV.colorDe(a);

  // Lo que la lista no trae del server y la sección sí sabe: «Acción necesaria»,
  // avisos de vigilancias y la próxima rutina (para el ánimo y la fila del shell).
  function _decorar(a) {
    if (!a) return a;
    a.necesita = (S.necesita[a.id] && S.necesita[a.id].size) || 0;
    a.aviso = S.aviso.has(a.id);
    a.proxima_rutina = P.proximaDe(S.proximas, a.id);
    return a;
  }
  function _avisarShell(tipo, aid) {
    try { global.dispatchEvent(new CustomEvent('jw-agentes', { detail: { tipo, agente_id: aid == null ? null : aid } })); } catch (_) {}
  }

  // ── Shell ───────────────────────────────────────────────────────
  // Abrir otro agente pasa por el shell (URL, migas, barra lateral); sin shell, directo.
  function _irA(id) {
    const sh = SHELL();
    if (sh && sh.abrirAgente) sh.abrirAgente(Number(id)); else abrir(Number(id));
  }
  function _crumb() {
    const sh = SHELL();
    if (!sh || !sh.breadcrumb || !S.det) return;
    sh.breadcrumb(`${t('Agentes')} / ${S.det.nombre}${S.vista === 'ajustes' ? ' / ' + t('Ajustes') : ''}`);
  }

  // ── Montar / abrir / cerrar ─────────────────────────────────────
  function montar(hostMain, hostDock) {
    init();
    if (hostMain && hostMain !== S.main) {
      S.main = hostMain;
      S.main.classList.add('agv-host');
      S.main.addEventListener('click', _onClick);
      S.main.addEventListener('input', _onInput);
      S.main.addEventListener('keydown', _onKey);
      S.main.addEventListener('change', _onChange);
      S.main.addEventListener('toggle', _onToggle, true);
      S.main.addEventListener('scroll', _onScroll, true);       // el scroll no burbujea
    }
    if (hostDock && hostDock !== S.dock) {
      S.dock = hostDock;
      S.dock.classList.add('agd-host');
      S.dock.addEventListener('click', _onClick);
      S.dock.addEventListener('input', _onInput);
      S.dock.addEventListener('keydown', _onKey);
      S.dock.addEventListener('change', _onChange);
    }
  }

  function _hostsPorDefecto() {
    if (S.main) return true;
    const m = document.getElementById('jw-agente-main');
    const d = document.getElementById('jw-agente-dock');
    if (!m) return false;
    montar(m, d);
    return true;
  }

  async function abrir(id) {
    init();
    if (!_hostsPorDefecto()) {
      console.warn('[agentes] Sin #jw-agente-main: el shell todavía no montó la vista de agentes.');
      return;
    }
    // Sin shell (todavía), la sección muestra sus anfitriones; con shell lo hace él.
    if (!SHELL()) { S.main.hidden = false; if (S.dock) S.dock.hidden = false; }
    S.abierto = true;
    if (!S.opciones) _api('/api/bots/opciones').then((o) => { S.opciones = o; }).catch(() => {});
    _zona();
    const elegir = id != null && id !== '' ? Number(id) : (S.sel || _leer(LS_SEL, null));
    if (!S.agentes.length || (elegir != null && !_ag(elegir))) await refrescarLista();   // uno recién creado en otra pestaña
    const sec = P.secciones(S.agentes);
    const primero = sec.necesitan[0] || sec.agentes[0];
    await seleccionar(_ag(elegir) ? Number(elegir) : (primero ? primero.id : null));
    _tick(true);
  }

  function cerrar() {
    S.abierto = false;
    _tick(false);
    if (PC()) PC().desmontar();
    if (!SHELL() && S.main) { S.main.hidden = true; if (S.dock) S.dock.hidden = true; }
  }

  function _tick(on) {
    clearInterval(S.tick);
    S.tick = on ? setInterval(() => {
      if (!S.det || S.vista === 'ajustes') return;
      if (S.det.turno || S.det.estado_vivo === 'trabajando') _pintarVivo();
      _pintarVence();
    }, 1000) : null;
  }

  // La zona horaria de la persona es la de las rutinas nuevas (las que crean los agentes también).
  function _zona() {
    if (S.zonaEnviada) return;
    S.zonaEnviada = true;
    let zona = '';
    try { zona = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (_) {}
    if (zona) _api('/api/rutinas/zona', { method: 'PUT', body: { zona } }).catch(() => {});
  }

  async function refrescarLista() {
    try {
      const d = await _api('/api/bots');
      S.agentes = (d.agentes || []).map(_decorar);
    } catch (_) { /* sin server: la lista queda como estaba */ }
    _avisarShell('lista');
    return S.agentes;
  }

  let _debProx = null;
  function _proximasPronto() {
    clearTimeout(_debProx);
    _debProx = setTimeout(async () => {
      try { S.proximas = (await _api('/api/rutinas/proximas?n=50')).proximas || []; } catch (_) { return; }
      S.agentes.forEach(_decorar);
      if (S.det) _decorar(S.det);
      _avisarShell('lista');
    }, 300);
  }

  async function seleccionar(id) {
    S.sel = id;
    S.vista = _leer(LS_VISTA, 'chat') === 'pc' ? 'pc' : 'chat';
    _guardar(LS_SEL, id);
    S.det = null;
    S.pasosAbiertos.clear();
    if (id == null) { _pintarMain(); _pintarDock(); return; }
    if (S.main && !S.main.querySelector('.agv, .agaj')) _pintarMain();   // vacío: el spinner; si no, queda lo anterior hasta que llegue
    try {
      S.det = _decorar(await _api(`/api/bots/${id}`));
    } catch (e) {
      S.det = null;
      _toast(e.message, 'error');
    }
    if (S.det) {
      _sincronizarNecesita(S.det);
      S.det._sinMas = (S.det.mensajes || []).length < PAGINA_CHAT;
      S.aviso.delete(S.det.id);
      _decorar(S.det);
    }
    _pintarMain();
    _pintarDock();
    _crumb();
    _marcarLeido(id);
    if (S.det && RUT()) RUT().cargar(S.det.id).then(() => { if (S.det && S.det.id === id) { _pintarDock(); _pintarTr(); } });
    if (S.det && PC()) PC().cargar(S.det.id).then(() => { if (S.det && S.det.id === id) _pintarDock(); });
  }

  // Las «Acción necesaria» que siguen abiertas en el chat cargado.
  function _sincronizarNecesita(det) {
    const set = new Set();
    for (const m of det.mensajes || []) {
      const me = m.meta || {};
      if (m.rol === 'aviso' && me.tipo === 'accion_necesaria' && !me.resuelta) set.add(m.id);
    }
    S.necesita[det.id] = set;
    const a = _ag(det.id);
    if (a) _decorar(a);
  }

  function _marcarLeido(id, forzar) {
    const a = _ag(id);
    if (!a || !S.abierto) return;
    const habia = S.aviso.has(a.id);
    S.aviso.delete(a.id);
    if (!forzar && !(a.no_leidos | 0) && !habia) return;
    a.no_leidos = 0;
    _decorar(a);
    _avisarShell('leido', a.id);
    _api(`/api/bots/${id}/leido`, { method: 'POST' }).catch(() => {});
  }

  // ── Columna principal ───────────────────────────────────────────
  function _estiloAgente(a) { return `--ag-c: var(--ag-${_color(a)})`; }
  const _enChat = () => S.vista !== 'ajustes';

  function _pintarMain() {
    const el = S.main;
    if (!el) return;
    if (PC() && (S.vista !== 'pc' || !S.det || PC().abierta() !== S.det.id)) PC().desmontar();
    if (S.sel == null) { el.innerHTML = S.agentes.length ? '' : _htmlBienvenida(); return; }
    const a = S.det;
    if (!a) { el.innerHTML = `<div class="agv-cargando"><span class="spinner"></span></div>`; return; }
    if (S.vista === 'ajustes') {
      const previo = el.querySelector('.agaj');
      const scroll = previo ? previo.scrollTop : 0;              // repintar (un permiso, un color) no salta arriba
      el.innerHTML = _htmlAjustes(a);
      if (scroll) el.querySelector('.agaj').scrollTop = scroll;
      _crumb();
      return;
    }
    el.innerHTML = `
      <div class="agv" data-vista="${S.vista}" style="${_estiloAgente(a)}">
        <div class="agv-tope">
          <button class="agv-nombre" type="button" data-a="ajustes" data-tip="${esc(t('Ajustes del agente'))}">${_avatar(a, 24)}<b data-i18n-skip>${esc(a.nombre)}</b></button>
          <div class="seg agv-vistas" role="tablist" aria-label="${esc(t('Qué mirar'))}">
            <button type="button" role="tab" data-a="vista" data-v="chat">${esc(t('Chat'))}</button>
            <button type="button" role="tab" data-a="vista" data-v="pc">${esc(t('Computadora'))}<span class="agv-viva"></span></button></div>
          <div class="agv-esq" id="agv-esq"></div>
        </div>
        <div class="agv-cuerpo">
          <div class="agv-tr" id="agv-tr"><div class="agv-tr-in" id="agv-tr-in"></div></div>
          <div class="agv-pc" id="agv-pc"></div>
          <div class="agv-pie">
            <button class="agv-llama" id="agv-llama" type="button" data-a="vista" data-v="chat" hidden></button>
            <div class="agv-cola" id="agv-cola"></div>
            <div class="agv-comp" id="agv-comp">
              <button class="agv-cib" type="button" data-a="adjuntar" data-tip="${esc(t('Adjuntar archivos'))}" aria-label="${esc(t('Adjuntar archivos'))}">${ic('plus', 18)}</button>
              <textarea id="agv-ta" rows="1" placeholder="${esc(fill(t('Escribile a {x}'), { x: a.nombre }))}" spellcheck="true" data-i18n-skip></textarea>
              <button class="agv-cib" type="button" data-a="mic" data-tip="${esc(t('Dictar'))}" aria-label="${esc(t('Dictar'))}">${ic('mic', 18)}</button>
              <button class="agv-send" type="button" data-a="enviar" aria-label="${esc(t('Enviar'))}">${I.arriba}</button>
            </div>
            <input type="file" id="agv-file" multiple hidden>
          </div>
        </div>
      </div>`;
    // Al lado de la computadora el chat aparece y desaparece con el ancho: vuelve por el final.
    const tr = $('#agv-tr', el);
    let habia = false;
    new ResizeObserver(() => { const hay = tr.clientHeight > 0; if (hay && !habia) tr.scrollTop = tr.scrollHeight; habia = hay; }).observe(tr);
    const ta = $('#agv-ta', el);
    ta.value = S.borradores[a.id] || '';
    _autoAlto(ta);
    _pintarVista();
    _pintarEsquina();
    _pintarTr(true);
    _pintarCola();
    _pintarBoton();
    if (global.innerWidth > 700 && S.vista === 'chat') setTimeout(() => { if (document.activeElement === document.body || !document.activeElement) ta.focus(); }, 30);
  }

  // «Chat | Computadora»: el mismo marco, sin perder el scroll ni lo que estabas escribiendo.
  function _pintarVista() {
    const v = S.main && $('.agv', S.main);
    if (!v || !S.det) return;
    v.dataset.vista = S.vista;
    v.querySelectorAll('.agv-vistas button').forEach((b) => b.setAttribute('aria-selected', b.dataset.v === S.vista ? 'true' : 'false'));
    if (S.vista === 'pc') { if (PC()) PC().montar($('#agv-pc', v), S.det); } else if (PC()) PC().desmontar();
    _pintarLlama();
    const tr = $('#agv-tr', v);
    if (S.vista === 'chat' && tr) tr.scrollTop = tr.scrollHeight;
  }
  function _verVista(x) {
    S.vista = x === 'pc' ? 'pc' : 'chat';
    _guardar(LS_VISTA, S.vista);
    if (S.main && $('.agv', S.main)) _pintarVista(); else _pintarMain();
  }

  // Mirando la pantalla sin el chat al lado: si te pide permiso, se dice ahí.
  function _pintarLlama() {
    const el = S.main && $('#agv-llama', S.main);
    if (!el || !S.det) return;
    const ap = (S.det.aprobaciones || [])[0];
    const h = ap ? `<span class="dot dot--work"></span><span data-i18n-skip>${esc(P.quiere(ap, t))}</span><b>${esc(t('Ver'))}</b>` : '';
    if (el.dataset.h !== h) { el.dataset.h = h; el.innerHTML = h; }
    el.hidden = !h;
  }

  // El avatar del tope (su ánimo: el «!» cuando te espera) sin repintar el chat.
  function _pintarAvatarTope() {
    const b = S.main && S.det && _enChat() ? $('.agv-nombre', S.main) : null;
    if (b) b.innerHTML = `${_avatar(S.det, 24)}<b data-i18n-skip>${esc(S.det.nombre)}</b>`;
    _pintarLlama();
    if (PC()) PC().pintar(S.det);
  }

  // Arriba a la derecha: el modelo; y el punto de «Computadora» si está prendida.
  function _pintarEsquina() {
    const el = S.main && $('#agv-esq', S.main);
    const a = S.det;
    if (!el || !a) return;
    const viva = S.main.querySelector('.agv-viva');
    if (viva) viva.innerHTML = a.computadora && a.computadora.prendida ? '<span class="dot dot--run"></span>' : '';
    el.innerHTML = `
      <button class="btn btn--ghost btn--sm agv-pill" type="button" data-a="modelo" aria-haspopup="dialog" data-tip="${esc(fill(t('Modelo · {x}'), { x: P.NOMBRE_MOTOR[a.cli] || a.cli || '' }))}">
        <span data-i18n-skip>${esc(P.etiquetaModelo(a.cli, a.modelo, t))}</span>${P.esGratis(a.modelo) ? `<span class="agv-gratis">${esc(t('Gratis'))}</span>` : ''}${I.abajo}</button>`;
  }

  function _htmlBienvenida() {
    const ej = [{ id: 11, color: 'azul', forma: 'nube' }, { id: 12, color: 'verde', forma: 'cuadro' }, { id: 13, color: 'naranja', forma: 'antena' }];
    return `<div class="agv-bienv">
      <div class="agv-bienv-avs">${ej.map((x, i) => AV.svg(x, { size: 64, animo: ['idle', 'trabajando', 'listo'][i], quieto: _quieto() })).join('')}</div>
      <h1>${esc(t('Poné a trabajar a un agente.'))}</h1>
      <p>${esc(t('Le decís de qué se ocupa y trabaja en su propia computadora, aparte de la tuya. Lo mirás en vivo y tomás el control cuando quieras.'))}</p>
      <button class="btn btn--primary btn--lg" type="button" data-a="nuevo">${ic('plus')}${esc(t('Crear un agente'))}</button>
    </div>`;
  }

  function _htmlVacioChat(a) {
    return `<div class="agv-vacio">
      <div class="agv-vacio-av">${_avatar(a, 64, 'idle')}</div>
      <h2 data-i18n-skip>${esc(fill(t('{x} está listo.'), { x: a.nombre }))}</h2>
      <p>${esc(t('Pedile algo y miralo trabajar en «Computadora».'))}</p>
    </div>`;
  }

  function _cercaDelFinal(el) { return el.scrollHeight - el.scrollTop - el.clientHeight < 120; }

  // Chats largos: el server manda los últimos PAGINA_CHAT; al llegar arriba se piden
  // los anteriores (?antes=) y la vista queda donde estaba.
  const PAGINA_CHAT = 80;
  let _cargandoViejos = false;
  function _onScroll(e) {
    const el = e.target;
    if (el && el.id === 'agv-tr' && el.scrollTop < 150 && S.det && !S.det._sinMas) _masViejos();
  }
  async function _masViejos() {
    const a = S.det;
    if (!a || _cargandoViejos || a._sinMas) return;
    const ms = a.mensajes || [];
    const primero = ms.reduce((m, x) => (x.id > 0 && x.id < m ? x.id : m), Infinity);
    if (!Number.isFinite(primero)) { a._sinMas = true; return; }
    _cargandoViejos = true;
    try {
      const d = await _api(`/api/bots/${a.id}/mensajes?antes=${primero}&n=${PAGINA_CHAT}`);
      if (S.det !== a) return;
      const viejos = d.mensajes || [];
      if (viejos.length < PAGINA_CHAT) a._sinMas = true;
      if (!viejos.length) return;
      const ids = new Set(ms.map((m) => m.id));
      const tr = S.main && $('#agv-tr', S.main);
      const desdeAbajo = tr ? tr.scrollHeight - tr.scrollTop : 0;
      a.mensajes = viejos.filter((m) => !ids.has(m.id)).concat(a.mensajes || []);
      _pintarTr();
      const tr2 = S.main && $('#agv-tr', S.main);
      if (tr2) tr2.scrollTop = tr2.scrollHeight - desdeAbajo;
    } catch (_) { /* sin server: se reintenta al volver a subir */ } finally { _cargandoViejos = false; }
  }

  function _pintarTr(abajo) {
    const a = S.det;
    const tr = S.main && $('#agv-tr', S.main), inn = S.main && $('#agv-tr-in', S.main);
    if (!a || !inn) return;
    const pegado = abajo || _cercaDelFinal(tr);
    // Lo que espera en la cola se ve en «Esperando para enviar», no en el chat.
    const its = P.items(a.mensajes || [], Date.now(), t, { ocultar: (a.cola || []).map((c) => c.id) });
    if (!its.length && !a.turno && !(a.aprobaciones || []).length) {
      inn.innerHTML = _htmlVacioChat(a);
      return;
    }
    inn.innerHTML = its.map(_htmlItem).join('') + '<div id="agv-vivo"></div>';
    _pintarVivo();
    if (pegado) tr.scrollTop = tr.scrollHeight;
  }

  function _htmlItem(it) {
    switch (it.tipo) {
      case 'hora': return `<div class="agv-sep">${esc(it.texto)}</div>`;
      case 'yo': return `<div class="agv-b yo${it.junta ? ' junta' : ''}" data-mid="${it.id}" data-i18n-skip>${esc(it.texto)}${it.enCola ? `<span class="agv-b-nota">${esc(t('Enviado mientras trabajaba'))}</span>` : ''}</div>`;
      case 'agente': return `<div class="agv-b bot${it.junta ? ' junta' : ''}" data-mid="${it.id}" data-i18n-skip>${P.md(it.texto)}</div>`
        + (it.recibo && it.recibo.acciones ? `<button class="agv-recibo" type="button" data-a="recibo" data-turno="${esc(it.recibo.turno)}">${ic('history', 14)}${esc(t('Ver qué hizo'))}</button>` : '');
      case 'pedido': return `<div class="agv-b pedido" data-mid="${it.id}"><span class="agv-b-de" data-i18n-skip>${esc(fill(t('Pedido de {x}'), { x: it.de }))}</span><span data-i18n-skip>${esc(it.texto)}</span></div>`;
      case 'pedido-hecho': return `<div class="agv-marca">${I.pedido}<span>${esc(t('Le pidió a'))} <button class="link" type="button" data-a="sel" data-id="${esc(it.a_id)}" data-i18n-skip>${esc(it.a)}</button></span><i data-i18n-skip>${esc(P.recorte(it.texto, 90))}</i></div>`;
      case 'aviso': return `<div class="agv-aviso${it.error ? ' err' : ''}"><span data-i18n-skip>${esc(it.texto)}</span>${_accionAviso(it.codigo)}</div>`;
      case 'pasos': return _htmlPasos(it.pasos, it.resumen, it.key);
      case 'rutina': return _htmlRutinaItem(it);
      case 'tarjeta': return _htmlTarjetaAviso(it);
      default: return '';
    }
  }

  function _accionAviso(codigo) {
    if (codigo === 'limite' || codigo === 'login') return `<button class="link" type="button" data-a="cuentas">${esc(t('Abrir Cuentas y uso'))}</button>`;
    if (codigo === 'no_instalado') return `<button class="link" type="button" data-a="instalar">${esc(t('Instalar Claude Code'))}</button>`;
    return '';
  }

  // Marcas de rutina: centradas y quietas; la que creó una rutina es una tarjeta.
  function _htmlRutinaItem(it) {
    if (it.sub === 'rutina_creada') return RUT() ? RUT().htmlTarjetaCreada(it, S.det) : '';
    const m = P.marcaRutina(it, t);
    const prompt = it.sub === 'corrida' && it.texto ? it.texto.replace(/^\[Rutina «[^»]*»[^\]]*\]\s*/, '') : '';
    const accion = m.accion === 'ejecutar' && it.meta && it.meta.rutina_id
      ? ` · <button class="link" type="button" data-a="rut-ejecutar" data-rid="${esc(it.meta.rutina_id)}">${esc(t('Ejecutar ahora'))}</button>` : '';
    if (prompt) {
      return `<details class="agv-marca-d"><summary class="agv-marca">${ICONO[m.icono] || I.reloj}<span data-i18n-skip>${esc(m.texto)}</span></summary>
        <pre class="agv-marca-p" data-i18n-skip>${esc(P.recorte(prompt, 2000))}</pre></details>`;
    }
    return `<div class="agv-marca">${ICONO[m.icono] || I.reloj}<span data-i18n-skip>${esc(m.texto)}</span>${accion}</div>`;
  }

  // Tarjetas que escribe el server (correos, páginas, «Acción necesaria», delegaciones…).
  function _htmlTarjetaAviso(it) {
    const me = it.meta || {};
    switch (it.sub) {
      case 'correo': {
        const c = P.tarjetaCorreo(me, t);
        return `<div class="agv-card" data-mid="${it.id}">
          <div class="agv-card-h"><span class="agv-tile">${I.sobre}</span><span class="agv-card-t"><b>${esc(c.titulo)}</b><i data-i18n-skip>${esc(me.direccion || me.rutina || '')}${c.prueba ? ' · ' + esc(t('prueba')) : ''}</i></span></div>
          <ul class="agv-correos" data-i18n-skip>${c.items.map((x) => `<li><b>${esc(x.de)}</b> — ${esc(x.asunto)}${x.hora ? ` <i>· ${esc(x.hora)}</i>` : ''}</li>`).join('')}</ul>
          ${c.mas ? `<p class="agv-card-mas">${esc(fill(t('y {n} más'), { n: c.mas }))}</p>` : ''}
          <div class="agv-card-a">
            <button class="btn btn--sm" type="button" data-a="resumir" data-rutina="${esc(me.rutina || '')}">${esc(t('Resumir'))}</button>
            ${me.rutina_id ? `<button class="btn btn--ghost btn--sm" type="button" data-a="silenciar" data-rid="${esc(me.rutina_id)}">${esc(t('Silenciar 1 h'))}</button>` : ''}
          </div></div>`;
      }
      case 'pagina': {
        const c = P.tarjetaPagina(me, t);
        const lin = c.lineas.map((l) => l.tipo === 'numero'
          ? `<li class="num"><s>${esc(l.antes)}</s> → <b>${esc(l.ahora)}</b></li>`
          : `<li class="${l.tipo}">${l.tipo === 'mas' ? '+ ' : l.tipo === 'menos' ? '− ' : ''}${esc(P.recorte(l.texto, 160))}</li>`).join('');
        return `<div class="agv-card" data-mid="${it.id}">
          <div class="agv-card-h"><span class="agv-tile">${I.globo}</span><span class="agv-card-t"><b data-i18n-skip>${esc(c.titulo)}</b><i data-i18n-skip>${esc(me.rutina || '')}${c.prueba ? ' · ' + esc(t('prueba')) : ''}</i></span></div>
          <ul class="agv-cambios" data-i18n-skip>${lin}</ul>
          <div class="agv-card-a">${c.url ? `<button class="btn btn--sm" type="button" data-a="abrir-url" data-url="${esc(c.url)}">${ic('external-link', 14)}${esc(t('Abrir'))}</button>` : ''}
            ${me.rutina_id ? `<button class="btn btn--ghost btn--sm" type="button" data-a="silenciar" data-rid="${esc(me.rutina_id)}">${esc(t('Silenciar 1 h'))}</button>` : ''}</div></div>`;
      }
      case 'accion_necesaria': return _htmlAccionNecesaria(it);
      case 'aprobacion_expirada':
        return `<div class="agv-marca">${ic('clock', 14)}<span data-i18n-skip>${esc(fill(t('Expiró: {x}'), { x: t(me.titulo || '') || it.texto }))}</span></div>`;
      case 'delegacion': return _htmlDelegacion(it);
      default: return '';
    }
  }

  function _htmlAccionNecesaria(it) {
    const me = it.meta || {};
    const c = P.tarjetaAccion(me, it.texto, t);
    const b = [];
    for (const x of c.acciones) {
      if (x === 'tomar') b.push(`<button class="btn btn--primary btn--sm" type="button" data-a="acc-tomar">${esc(t('Tomar el control'))}</button>`);
      else if (x === 'aceptar') b.push(`<button class="btn btn--sm" type="button" data-a="acc-dialogo" data-v="aceptar">${esc(t('Aceptar'))}</button>`);
      else if (x === 'cancelar') b.push(`<button class="btn btn--ghost btn--sm" type="button" data-a="acc-dialogo" data-v="cancelar">${esc(t('Cancelar'))}</button>`);
      else if (x === 'arreglar') b.push(`<button class="btn btn--primary btn--sm" type="button" data-a="correo-editar" data-cid="${esc(me.conexion_id || '')}">${esc(t('Arreglar'))}</button>`);
      else if (x === 'reanudar') b.push(`<button class="btn btn--primary btn--sm" type="button" data-a="rut-activa" data-rid="${esc(me.rutina_id || '')}" data-v="1">${esc(t('Reanudar'))}</button>`);
      else if (x === 'proveedores') {
        for (const [id, n] of [['gmail', 'Gmail'], ['icloud', 'iCloud'], ['yahoo', 'Yahoo'], ['imap', t('Otro IMAP')], ['outlook', 'Outlook']]) {
          b.push(`<button class="btn btn--sm" type="button" data-a="correo-conectar" data-prov="${id}">${esc(n)}</button>`);
        }
      }
    }
    const dlg = c.dialogo && c.dialogo.mensaje ? `<p class="agv-card-q" data-i18n-skip>«${esc(c.dialogo.mensaje)}»</p>` : '';
    return `<div class="agv-card accion${c.resuelta ? ' resuelta' : ''}" data-mid="${it.id}">
      <div class="agv-card-h"><span class="agv-tile">${c.resuelta ? ic('check') : ic('alert')}</span>
        <span class="agv-card-t"><span class="agv-card-k">${esc(c.resuelta ? t('Resuelta') : t('Acción necesaria'))}</span><b data-i18n-skip>${esc(c.titulo)}</b></span></div>
      ${c.detalle && !c.resuelta ? `<p class="agv-card-d" data-i18n-skip>${esc(c.detalle)}</p>` : ''}${c.resuelta ? '' : dlg}
      ${b.length ? `<div class="agv-card-a">${b.join('')}</div>` : ''}</div>`;
  }

  function _htmlDelegacion(it) {
    const me = it.meta || {};
    const st = P.estadoDelegacion(me, t);
    const punto = st.punto === 'spin' ? '<span class="spinner"></span>' : `<span class="dot dot--${st.punto}"></span>`;
    const commits = (me.commits || []).slice(0, 5);
    return `<div class="agv-deleg" data-mid="${it.id}">
      <button class="agv-deleg-h" type="button" data-a="deleg-ir" data-pid="${esc(me.project_id)}" data-tid="${esc(me.terminal_id)}" data-tip="${esc(t('Ir a la terminal'))}">
        <span class="agv-deleg-logo">${global.cliLogo ? global.cliLogo(me.cli || 'claude', 16) : PASO.terminal}</span>
        <span class="agv-deleg-t" data-i18n-skip>${esc(fill(t('Le pasó la tarea a {x}'), { x: me.terminal || '' }))}<i>${esc(me.proyecto || '')}${me.cli_nombre ? ' · ' + esc(me.cli_nombre) : ''}</i></span>
        <span class="agv-deleg-e">${punto}${esc(st.texto)}</span>${I.chev}</button>
      ${me.motivo ? `<p class="agv-deleg-m" data-i18n-skip>${esc(me.motivo)}</p>` : ''}
      ${commits.length ? `<ul class="agv-deleg-c" data-i18n-skip>${commits.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}</div>`;
  }

  // ── Pasos (filas al estilo Grok) ────────────────────────────────
  function _htmlPaso(p) {
    const corre = p.estado === 'corriendo';
    const ico = PASO[p.tipo] || PASO.otro;
    const est = corre ? '<span class="spinner"></span>' : p.estado === 'error' ? `<span class="agv-paso-e err">${esc(t('Falló'))}</span>`
      : p.estado === 'denegado' ? `<span class="agv-paso-e">${esc(t('Denegado'))}</span>` : '';
    const mono = p.tipo === 'comando';
    const det = /^\[\d+\]$/.test(p.detalle || '') ? '' : p.detalle;      // el número de un elemento no le dice nada a nadie
    const cuerpo = mono ? `<code data-i18n-skip>$ ${esc(p.detalle || '')}</code>`
      : `<span>${esc(t(p.titulo))}</span>${det ? `<span class="agv-paso-d" data-i18n-skip>${esc(det)}</span>` : ''}`;
    const res = p.resumen ? `<pre class="agv-paso-r" data-i18n-skip>${esc(p.resumen)}</pre>` : '';
    return `<details class="agv-paso${p.estado === 'error' ? ' err' : ''}"${res ? '' : ' data-vacio'}><summary><span class="agv-paso-i">${ico}</span>
      <span class="agv-paso-t">${cuerpo}</span>${est}</summary>${res}</details>`;
  }

  function _htmlPasos(pasos, r, key) {
    const abierto = S.pasosAbiertos.has(key);
    return `<details class="agv-pasos" data-key="${esc(key)}"${abierto ? ' open' : ''}><summary>${I.chev}<span class="agv-pasos-t" data-i18n-skip>${esc(r.texto)}</span>${r.fallos ? `<span class="agv-paso-e err">${esc(r.fallosTxt)}</span>` : ''}<span class="agv-paso-e">${esc(r.dura)}</span></summary>
      <div class="agv-pasos-l">${(pasos || []).filter((p) => p.tipo !== 'plan').map(_htmlPaso).join('')}</div></details>`;
  }

  // ── En vivo: fila, pasos, tarjetas de permiso y el texto que llega ─
  // Cuatro partes que se repintan por separado: el tic de cada segundo sólo toca
  // textos, y una tarjeta de permiso pendiente nunca se vuelve a dibujar (repintarla
  // en medio de un clic lo perdía).
  function _pintarVivo() {
    const el = S.main && $('#agv-vivo', S.main);
    const a = S.det;
    if (!el || !a) return;
    // Trabaja y el CLI todavía no mandó nada: la fila igual aparece (Grok muestra el estado al toque).
    const turno = a.turno || (a.estado_vivo === 'trabajando' ? { inicio: a._desde || Date.now() / 1000, pasos: [] } : null);
    const aps = a.aprobaciones || [];
    if (!turno && !aps.length) { el.innerHTML = ''; el.dataset.forma = ''; return; }
    const tr = $('#agv-tr', S.main);
    const pegado = tr && _cercaDelFinal(tr);
    // Tomaste su navegador (o su escritorio) y una acción suya espera que se lo devuelvas.
    const control = turno && a.espera_control ? a.espera_control : '';
    const esperando = aps.length > 0 || !!control;
    const pasos = (turno && turno.pasos || []).filter((p) => p.tipo !== 'plan');
    if (!el.querySelector('.agv-vivo-fila')) {
      el.innerHTML = '<div class="agv-vivo-antes"></div><div class="agv-vivo-pasos"></div><div class="agv-vivo-cards"></div><div class="agv-vivo-txt"></div><div class="agv-vivo-fila"></div>';
    }
    // 0) Lo que ya escribió antes de usar herramientas va arriba de los pasos (como en Grok).
    const ha = turno && turno.texto && (pasos.length || esperando) ? `<div class="agv-b bot" data-i18n-skip>${P.md(turno.texto)}</div>` : '';
    const ca = el.querySelector('.agv-vivo-antes');
    if (ca.dataset.h !== ha) { ca.dataset.h = ha; ca.innerHTML = ha; }
    // 1) Los pasos en vivo (cambian con cada evento del turno, no con el tic). El que
    // espera tu permiso no se repite: ya lo muestra su tarjeta.
    const visibles = esperando ? pasos.filter((p) => p.estado !== 'corriendo') : pasos;
    const hp = visibles.length && S.vivoAbierto ? `<div class="agv-pasos-l vivo">${visibles.map(_htmlPaso).join('')}</div>` : '';
    const cp = el.querySelector('.agv-vivo-pasos');
    if (cp.dataset.h !== hp) { cp.dataset.h = hp; cp.innerHTML = hp; }
    // 2) Las tarjetas: por id — una tarjeta pendiente nunca se repinta.
    const cc = el.querySelector('.agv-vivo-cards');
    const ids = aps.map((x) => String(x.id));
    cc.querySelectorAll('.agv-ap').forEach((c) => { if (!ids.includes(c.dataset.ap)) c.remove(); });
    for (const ap of aps) {
      if (!cc.querySelector(`.agv-ap[data-ap="${CSS.escape(String(ap.id))}"]`)) cc.insertAdjacentHTML('beforeend', _htmlAprobacion(ap));
    }
    // 3) El texto que va llegando, con el cursor dentro del último párrafo.
    let ht = '';
    const resto = [ha ? '' : turno && turno.texto, turno && turno.vivo].filter(Boolean);
    if (resto.length) {
      let html = P.md(resto.join('\n\n'));
      const k = html.lastIndexOf('</p>');
      html = k >= 0 ? html.slice(0, k) + '<span class="agv-cursor"></span>' + html.slice(k) : html + '<span class="agv-cursor"></span>';
      ht = `<div class="agv-b bot stream" data-i18n-skip>${html}</div>`;
    }
    const ct = el.querySelector('.agv-vivo-txt');
    if (ct.dataset.h !== ht) { ct.dataset.h = ht; ct.innerHTML = ht; }
    // 4) La fila de estado (avatar + texto con brillo): se rearma sólo si cambia su forma.
    const fila = el.querySelector('.agv-vivo-fila');
    const forma = `${esperando ? 'e' : 't'}|${pasos.length ? 1 : 0}|${S.vivoAbierto ? 1 : 0}|${control}`;
    const etiqueta = control && !aps.length ? P.esperaControl(control, t) : P.etiquetaVivo(turno, Date.now(), esperando, t);
    const transc = P.transcurrido(turno, Date.now());
    if (el.dataset.forma !== forma) {
      el.dataset.forma = forma;
      fila.classList.toggle('espera', esperando);
      fila.innerHTML = `<span class="agv-vivo-av">${_avatar(a, 22, esperando ? 'esperando' : 'trabajando')}</span>
        <span class="${esperando ? 'agv-vivo-l' : 'agv-brillo'}" data-i18n-skip></span><span class="agv-vivo-t"></span>
        ${control ? `<button class="btn btn--sm" type="button" data-a="devolver-control">${esc(t('Devolver el control'))}</button>` : ''}
        ${pasos.length ? `<button class="btn-icon btn-icon--sm agv-vivo-tg" type="button" data-a="vivo-tg" aria-expanded="${S.vivoAbierto ? 'true' : 'false'}" aria-label="${esc(t('Ver los pasos'))}" data-tip="${esc(S.vivoAbierto ? t('Ocultar los pasos') : t('Ver los pasos'))}">${I.abajo}</button>` : ''}`;
    }
    const lab = fila.querySelector('.agv-vivo-l, .agv-brillo');
    if (lab && lab.textContent !== etiqueta) lab.textContent = etiqueta;
    const tt = fila.querySelector('.agv-vivo-t');
    if (tt && tt.textContent !== transc) tt.textContent = transc;
    if (pegado) tr.scrollTop = tr.scrollHeight;
  }

  // «Vence en 29 min» en las tarjetas de corridas sin la persona.
  function _pintarVence() {
    if (!S.main) return;
    S.main.querySelectorAll('.agv-ap[data-expira]').forEach((c) => {
      const v = c.querySelector('.agv-ap-vence');
      const txt = P.vence(c.dataset.expira, Date.now(), t);
      if (v && v.textContent !== txt) v.textContent = txt;
    });
  }

  // Tarjeta de permiso: qué va a hacer, en una frase, y un botón para que siga.
  function _htmlAprobacion(ap) {
    const c = P.tarjeta(ap, t);
    const diff = c.diff ? `<div class="agv-diff" data-i18n-skip>${c.diff.antes ? `<pre class="menos">${esc(P.recorte(c.diff.antes, 1200))}</pre>` : ''}<pre class="mas">${esc(c.diff.despues.slice(0, 1600))}</pre></div>` : '';
    const btn = (d, txt, clase, extra) => `<button class="btn btn--sm${clase || ''}" type="button" data-a="aprobar" data-d="${d}"${extra || ''}>${esc(txt)}</button>`;
    const btns = [btn('una', t('Permitir'), ' btn--primary', ' data-tip-kbd="Ctrl Enter" data-tip="' + esc(t('Permitir una vez')) + '"')];
    if (c.tarea) btns.push(btn('tarea', t('En toda esta tarea')));
    if (c.siempre) btns.push(c.sitio ? btn('sitio', fill(t('Siempre en {x}'), { x: c.sitio }), '', ' data-i18n-skip') : btn('siempre', t('Siempre')));
    btns.push(btn('denegar', t('No'), ' btn--ghost'));
    return `<div class="agv-ap" data-ap="${esc(ap.id)}"${c.expira ? ` data-expira="${esc(c.expira)}"` : ''}>
      <p class="agv-ap-t"><span class="agv-ap-i">${PASO[ap.tipo] || PASO.otro}</span><b data-i18n-skip>${esc(c.titulo)}</b></p>
      ${c.codigo ? `<code class="agv-ap-c" data-i18n-skip>${c.terminal ? '$ ' : ''}${esc(c.codigo)}</code>` : ''}${diff}
      ${c.motivo ? `<p class="agv-ap-m" data-i18n-skip>${esc(c.motivo)}</p>` : ''}
      ${c.nota ? `<p class="agv-ap-n">${esc(c.nota)}</p>` : ''}
      <div class="agv-ap-barra">${btns.join('')}${c.expira ? `<span class="agv-ap-vence">${esc(P.vence(c.expira, Date.now(), t))}</span>` : ''}</div>
    </div>`;
  }

  function _pintarCola() {
    const el = S.main && $('#agv-cola', S.main);
    if (!el || !S.det) return;
    const cola = S.det.cola || [];
    el.innerHTML = cola.length ? `<div class="agv-cola-h">${esc(t('Esperando para enviar'))}</div>` + cola.map((m) => `
      <div class="agv-cola-it">${m.rol === 'rutina' ? I.reloj : ''}<span data-i18n-skip>${esc(P.textoCola(m, t))}</span>
        <button class="link" type="button" data-a="cola-ya" data-mid="${m.id}">${esc(t('Enviar ahora'))}</button>
        <button class="btn-icon btn-icon--sm" type="button" data-a="cola-x" data-mid="${m.id}" data-tip="${esc(t('Quitar'))}" aria-label="${esc(t('Quitar'))}">${ic('x', 14)}</button></div>`).join('') : '';
  }

  function _trabajando() { return !!(S.det && (S.det.turno || (S.det.aprobaciones || []).length || S.det.estado_vivo === 'trabajando')); }

  function _pintarBoton() {
    const b = S.main && $('.agv-send', S.main), ta = S.main && $('#agv-ta', S.main);
    if (!b || !ta) return;
    const parar = _trabajando() && !ta.value.trim();
    b.classList.toggle('parar', parar);
    b.classList.toggle('vacio', !parar && !ta.value.trim());
    b.innerHTML = parar ? I.parar : I.arriba;
    b.dataset.a = parar ? 'parar' : 'enviar';
    b.setAttribute('aria-label', parar ? t('Parar') : t('Enviar'));
    b.setAttribute('data-tip', parar ? t('Parar') : t('Enviar'));
    b.setAttribute('data-tip-kbd', parar ? '' : 'Enter');
  }

  function _autoAlto(ta) {
    ta.style.height = 'auto';
    const max = Math.round((global.innerHeight || 800) * 0.4);
    ta.style.height = Math.min(ta.scrollHeight, max) + 'px';
  }

  async function _enviar(texto) {
    const ta = S.main && $('#agv-ta', S.main);
    const a = S.det;
    if (!a) return;
    const directo = texto != null;
    const txt = directo ? String(texto) : (ta ? ta.value.trim() : '');
    if (!txt) return;
    if (!directo && ta) { ta.value = ''; delete S.borradores[a.id]; _autoAlto(ta); _pintarBoton(); }
    try {
      await _api(`/api/bots/${a.id}/mensajes`, { method: 'POST', body: { texto: txt } });
    } catch (e) {
      if (!directo && ta) { ta.value = txt; _autoAlto(ta); _pintarBoton(); }
      _toast(fill(t('No se pudo enviar: {x}'), { x: e.message }), 'error');
    }
  }

  // Lo que se descartó de la cola al parar vuelve al compositor (o al borrador del
  // agente si no está a la vista), sin pisar lo que ya estaba escrito.
  function _devolverAlCompositor(a, texto) {
    if (!a || !texto) return;
    const ta = S.main && S.det && S.det.id === a.id ? $('#agv-ta', S.main) : null;
    const previo = ta ? ta.value : (S.borradores[a.id] || '');
    const nuevo = previo.trim() ? `${previo.replace(/\s*$/, '')}\n\n${texto}` : texto;
    S.borradores[a.id] = nuevo;
    if (ta) { ta.value = nuevo; _autoAlto(ta); _pintarBoton(); }
  }

  // ── Dock: el agente de un vistazo ───────────────────────────────
  function _pintarDock() {
    const el = S.dock;
    if (!el) return;
    const a = S.det;
    if (!a) {
      el.innerHTML = S.sel == null && !S.agentes.length ? `<div class="agd agd-vacio"><div class="empty-state">${ic('sparkle', 20)}
        <p class="empty-state__title">${esc(t('Todavía no hay agentes'))}</p><p class="empty-state__desc">${esc(t('Creá uno y sus detalles aparecen acá.'))}</p></div></div>` : '';
      return;
    }
    const foco = document.activeElement && el.contains(document.activeElement) && document.activeElement.id === 'agd-mem-in' ? document.activeElement.value : null;
    const st = P.estadoPanel(a, t);
    const scroll = el.querySelector('.agd') ? el.querySelector('.agd').scrollTop : 0;
    el.innerHTML = `<div class="agd" style="${_estiloAgente(a)}">
      <div class="agd-id"><span class="agd-av">${_avatar(a, 40)}</span>
        <span class="agd-quien"><b data-i18n-skip>${esc(a.nombre)}</b>
          <span class="agd-est ${st.clase}">${st.clase === 'work' ? '<span class="spinner"></span>' : `<span class="dot dot--${{ wait: 'work', err: 'err', ok: 'run' }[st.clase] || 'run'}"></span>`}<span>${esc(st.texto)}</span></span></span>
        <button class="btn-icon" type="button" data-a="ajustes" aria-label="${esc(t('Ajustes del agente'))}" data-tip="${esc(t('Ajustes del agente'))}">${ic('settings')}</button>
      </div>
      ${RUT() ? RUT().htmlSeccion(a) : ''}
      ${_htmlCompu(a)}
      ${_htmlPanelEquipo(a)}
      ${_htmlMemoria(a)}
    </div>`;
    const nuevo = el.querySelector('.agd');
    if (nuevo && scroll) nuevo.scrollTop = scroll;
    if (foco != null) { const inp = $('#agd-mem-in', el); inp.value = foco; inp.focus(); }
  }

  const _titulo = (txt, extra) => `<div class="agd-t"><h3>${esc(txt)}</h3>${extra || ''}</div>`;

  function _htmlCompu(a) {
    const pc = (PC() && PC().datos(a.id)) || {};
    const c = a.computadora || {};
    const sitio = pc.navegador && pc.navegador.abierto && !/\.jarvis\//.test(pc.navegador.url || '') ? P.host(pc.navegador.url) : '';
    const que = pc.partes && pc.partes.computadora === false ? t('Apagada para todos los agentes en ⚙ → Agentes')
      : c.control === 'persona' ? t('La tenés vos') : c.prendida ? (sitio ? fill(t('Prendida · {x}'), { x: sitio }) : t('Prendida')) : t('Se prende cuando la necesita');
    return `${_titulo(t('Computadora'))}
      <button class="agd-fila" type="button" data-a="vista" data-v="pc"><span class="agd-ic">${ic('monitor')}</span>
        <span class="agd-ft"><b data-i18n-skip>${esc(que)}</b></span><span class="agd-ver">${esc(t('Ver'))}</span></button>
      <button class="agd-fila" type="button" data-a="ajustes"><span class="agd-ic">${ic('folder')}</span>
        <span class="agd-ft"><b>${esc(P.queToca(a, t))}</b><i data-i18n-skip>${esc(P.lugar(a))}</i></span></button>`;
  }

  function _htmlPanelEquipo(a) {
    const eq = P.equipoDe(S.agentes, a.equipo || []);
    const jefes = P.jefesDe(S.agentes, a.id);
    const fila = (o) => `<button class="agd-fila" type="button" data-a="sel" data-id="${o.id}"><span class="agd-ic">${_avatar(o, 20, null, true)}</span>
      <span class="agd-ft"><b data-i18n-skip>${esc(o.nombre)}</b></span></button>`;
    return (eq.length ? _titulo(t('Su equipo')) + eq.map(fila).join('') : '') + (jefes.length ? _titulo(t('Trabaja para')) + jefes.map(fila).join('') : '');
  }

  function _htmlMemoria(a) {
    const mem = a.memoria || [];
    return `${_titulo(t('Lo que recuerda'))}
      ${mem.map((m) => `<div class="agd-mem"><span data-i18n-skip>${esc(m.texto)}</span><button class="btn-icon btn-icon--sm" type="button" data-a="mem-x" data-mid="${esc(m.id)}" aria-label="${esc(t('Olvidar'))}" data-tip="${esc(t('Olvidar'))}">${ic('x', 14)}</button></div>`).join('')}
      <div class="agd-mem-n"><input class="input input--sm" id="agd-mem-in" type="text" maxlength="500" placeholder="${esc(t('Agregá un dato que deba saber'))}"><button class="btn" type="button" data-a="mem-add">${esc(t('Agregar'))}</button></div>`;
  }

  // ── Modelo: un solo selector (crear · ajustes · píldora) ─────────
  // Los modelos que la persona PUEDE usar, por compañía: su suscripción de Claude
  // (motor Claude Code) y lo que OpenCode ve con lo conectado en ⚙ → Modelos.
  // Elegir un modelo elige también el motor (data-cli).
  // La lista vale 10 min (como el caché del server) o hasta que la persona conecta o
  // quita una compañía en ⚙ → Modelos (evento `jw-modelos`): mientras se renueva se
  // sigue viendo la anterior.
  const MODELOS_VALEN_MS = 10 * 60 * 1000;
  async function _cargarModelos(refrescar) {
    const c = S.modelos;
    if (c && (c.estado === 'cargando' || (c.estado === 'ok' && !refrescar && !c.viejo && Date.now() - (c.ts || 0) < MODELOS_VALEN_MS))) return;
    S.modelos = { estado: 'cargando', grupos: (c && c.grupos) || [], error: null, opencode: c ? c.opencode : true };
    setTimeout(_repintarModelos, 0);
    try {
      const d = await _api(`/api/bots/modelos/todos${refrescar ? '?refrescar=1' : ''}`);
      S.modelos = { estado: 'ok', grupos: d.grupos || [], error: d.error, opencode: d.opencode !== false, ts: Date.now() };
      // OpenCode todavía está listando (la primera vez tarda): Claude ya se ve; se vuelve a pedir solo.
      if (d.error === 'cargando') { S.modelos.viejo = true; setTimeout(() => { if (document.querySelector('.ag-mod')) _cargarModelos(); }, 4000); }
    } catch (e) {
      S.modelos = { estado: 'error', grupos: [], error: e.message };
    }
    _repintarModelos();
  }

  function _repintarModelos() {
    document.querySelectorAll('.ag-mod').forEach((box) => {
      const l = box.querySelector('.ag-mod-l');
      if (l) l.innerHTML = _htmlListaModelos(box.dataset.cli, box.dataset.sel, (box.querySelector('.ag-mod-q') || {}).value || '');
      _verElegido(box);
    });
  }

  function _verElegido(box) {
    const l = box && box.querySelector('.ag-mod-l');
    const on = l && l.querySelector('[aria-selected="true"]');
    if (on && !(box.querySelector('.ag-mod-q') || {}).value) l.scrollTop = Math.max(0, on.offsetTop - l.clientHeight / 2 + on.offsetHeight / 2);
  }

  function _htmlModelos(cli, modelo, ctx) {
    _cargarModelos();
    return `<div class="ag-mod" data-cli="${esc(cli || 'claude')}" data-sel="${esc(modelo || '')}" data-ctx="${ctx}">
      <span class="input-wrap">${ic('search', 14)}<input class="input input--sm ag-mod-q" type="search" placeholder="${esc(t('Buscar un modelo o una compañía'))}" autocomplete="off" spellcheck="false"></span>
      <div class="ag-mod-l" role="listbox">${_htmlListaModelos(cli, modelo || '', '')}</div>
      <div class="ag-mod-pie"><button class="link" type="button" data-a="conectar-modelos">${esc(t('Conectar compañías'))}</button>
        <span class="ag-mod-otro"><input class="input input--sm input--mono ag-mod-in" placeholder="${esc(t('u otro: proveedor/modelo'))}" autocomplete="off" spellcheck="false"><button class="btn" type="button" data-a="elegir-modelo-otro">${esc(t('Usar'))}</button></span></div>
    </div>`;
  }

  const VIA = { suscripcion: 'Tu suscripción', gratis: 'Gratis', clave: 'Tu clave', local: 'En esta máquina', compatible: 'Tu servicio', opencode: 'Desde OpenCode' };

  function _htmlListaModelos(cli, sel, q) {
    const c = S.modelos || { estado: 'cargando', grupos: [] };
    cli = cli || 'claude';
    if (c.estado === 'cargando' && !c.grupos.length) return `<p class="ag-mod-msg"><span class="spinner"></span>${esc(t('Buscando tus modelos…'))}</p>`;
    if (c.estado === 'error') return `<p class="ag-mod-msg">${esc(t('No pude leer tus modelos.'))} <button class="link" type="button" data-a="reintentar-modelos">${esc(t('Reintentar'))}</button></p>`;
    const grupos = P.filtrarGrupos(c.grupos, q);
    let h = '';
    const fila = (gcli, id, nombre, nota, gratis, on) => `<button class="row ag-mod-it" type="button" role="option" data-a="elegir-modelo" data-cli="${esc(gcli)}" data-v="${esc(id)}" aria-selected="${on ? 'true' : 'false'}">
      <span class="row__title" data-i18n-skip>${esc(nombre)}</span>${nota ? `<span class="row__meta">${esc(t(nota))}</span>` : ''}${gratis ? `<span class="agv-gratis">${esc(t('Gratis'))}</span>` : ''}${on ? ic('check', 14) : ''}</button>`;
    if (sel && !q && !P.grupoDe(c.grupos, cli, sel)) h += fila(cli, sel, P.etiquetaModelo(cli, sel, t), '', P.esGratis(sel), true);
    h += grupos.map((g) => `<div class="ag-mod-g"><span data-i18n-skip>${esc(g.nombre)}</span><i>${esc(t(VIA[g.via] || ''))}</i></div>`
      + g.modelos.slice(0, 120).map((m) => fila(g.cli, m.id, m.nombre, m.nota, m.gratis, g.cli === cli && m.id === sel)).join('')).join('');
    if (!grupos.length) h += `<p class="ag-mod-msg">${esc(q ? t('Ningún modelo coincide.') : t('Todavía no hay modelos: conectá una compañía.'))}</p>`;
    // OpenCode no contestó (la primera vez puede tardar): decirlo, no esconder sus modelos en silencio.
    const ocBuscando = c.error === 'cargando' || (c.estado === 'cargando' && c.grupos.length);
    if (!q && ocBuscando && c.opencode !== false && !c.grupos.some((g) => g.cli === 'opencode')) {
      h += `<p class="ag-mod-msg"><span class="spinner"></span>${esc(t('Buscando los modelos de OpenCode…'))}</p>`;
    } else if (!q && c.estado === 'ok' && c.error && c.opencode !== false && !c.grupos.some((g) => g.cli === 'opencode')) {
      h += `<p class="ag-mod-msg">${esc(c.error === 'timeout' ? t('OpenCode tardó demasiado en listar sus modelos.') : t('No pude leer los modelos de OpenCode.'))} <button class="link" type="button" data-a="reintentar-modelos">${esc(t('Reintentar'))}</button></p>`;
    }
    if (c.opencode === false && !q) {
      h += `<p class="ag-mod-msg">${esc(t('Los modelos gratis y los de otras compañías corren con OpenCode, que no está instalado.'))} <button class="link" type="button" data-a="instalar-motor" data-v="opencode">${esc(t('Instalar OpenCode'))}</button></p>`;
    }
    return h;
  }

  function _modeloDe(b) {
    if (b.dataset.a === 'elegir-modelo-otro') {
      const v = (((b.closest('.ag-mod') || document).querySelector('.ag-mod-in') || {}).value || '').trim();
      return { cli: P.motorDeModelo(v), modelo: v };
    }
    return { cli: b.dataset.cli || 'claude', modelo: b.dataset.v || '' };
  }

  function _marcarModelo(box, cli, modelo) {
    if (!box) return;
    box.dataset.sel = modelo; box.dataset.cli = cli;
    box.querySelectorAll('[data-a="elegir-modelo"]').forEach((x) => {
      const on = x.dataset.cli === cli && (x.dataset.v || '') === modelo;
      x.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    _repintarModelos();
  }

  let _popModelo = null;
  function _menuModelo(btn) {
    const a = S.det;
    if (!a || !UI().popover) return;
    const nodo = document.createElement('div');
    nodo.className = 'ag-pop-modelo';
    nodo.innerHTML = `<div class="ag-pop-h">${esc(t('Modelo'))}</div>${_htmlModelos(a.cli, a.modelo, 'menu')}`;
    nodo.addEventListener('click', _onClick);
    nodo.addEventListener('input', _onInput);
    nodo.addEventListener('keydown', _onKey);
    _popModelo = UI().popover(btn, nodo, { lado: 'bottom', alinear: 'end', clase: 'ag-pop', onClose: () => { _popModelo = null; } });
    _verElegido(nodo.querySelector('.ag-mod'));
    const q = nodo.querySelector('.ag-mod-q');
    if (q) q.focus();
  }

  // ── Imagen: una fila de colores y formas (nace elegida) ──────────
  function _htmlPicker(color, forma) {
    return `<div class="ag-pick">
      <div class="ag-pick-c" role="radiogroup" aria-label="${esc(t('Color'))}">${AV.COLORES.map((c) => `<button type="button" role="radio" aria-checked="${c === color}" data-a="pick-color" data-v="${c}" style="--ag-c: var(--ag-${c})" aria-label="${esc(c)}" data-tip-skip></button>`).join('')}</div>
      <div class="ag-pick-f" role="radiogroup" aria-label="${esc(t('Forma'))}">${AV.FORMAS.map((f) => `<button type="button" role="radio" aria-checked="${f === forma}" data-a="pick-forma" data-v="${f}" aria-label="${esc(f)}" data-tip-skip>${AV.svg({ id: 1, color: f === forma ? color : 'gris', forma: f }, { size: 26, quieto: true })}</button>`).join('')}</div>
    </div>`;
  }

  // ── «Qué puede tocar» ───────────────────────────────────────────
  const TOCA = [
    ['computadora', 'Solo su computadora', 'Su carpeta y su navegador. Tus archivos no existen para él.'],
    ['proyectos', 'Su computadora y estos proyectos', 'Además lee y cambia los proyectos que marques.'],
    ['maquina', 'Toda mi máquina', 'Todo lo que podés tocar vos. Mejor que pregunte antes de actuar.'],
  ];
  const _proyectos = () => (global.JarvisProyectos ? global.JarvisProyectos() : []) || [];

  // Si esta máquina no puede encerrarlo de verdad, se dice (y va a preguntar cada comando).
  function _notaAislamiento(a) {
    const ais = (S.opciones && S.opciones.aislamiento) || { ok: true };
    if (!a || a.toca === 'maquina') return '';
    const partes = [];
    if (!ais.ok) {
      partes.push(`<p class="agaj-nota avisa">${ic('alert', 14)}<span>${esc((ais.faltan || []).length
        ? fill(t('A esta máquina le falta {x} para aislar sus comandos: hasta que esté, pregunta antes de cada uno.'), { x: ais.faltan.join(' y ') })
        : t('Este sistema no deja aislar sus comandos: pregunta antes de cada uno.'))}${ais.motivo ? ` <span class="mono" data-i18n-skip>${esc(ais.motivo)}</span>` : ''}</span></p>`);
      if (ais.instalar) partes.push(`<p class="agaj-cmd"><code data-i18n-skip>${esc(ais.instalar)}</code><button class="btn btn--ghost btn--sm" type="button" data-a="copiar" data-v="${esc(ais.instalar)}">${ic('copy', 14)}${esc(t('Copiar'))}</button></p>`);
    } else if (a.cli === 'opencode') {
      partes.push(`<p class="agaj-nota">${esc(t('Con OpenCode el límite es más débil: revisa las rutas que nombra y pregunta antes de ejecutar comandos. Con un modelo de Claude, el sistema lo encierra de verdad.'))}</p>`);
    }
    return partes.join('');
  }

  // ── Ajustes del agente (página en la columna principal) ─────────
  function _htmlAjustes(a) {
    const proys = _proyectos();
    const perm = a.permisos || {};
    const sitios = perm.sitios || [];
    const otros = S.agentes.filter((o) => o.id !== a.id && !o.archivado);
    const eq = (a.equipo || []).map(Number);
    const dados = (a.proyectos || []).map(Number);
    const permiso = (k, tit, sub) => {
      const v = perm[k] === 'permitir' ? 'permitir' : 'preguntar';
      return `<div class="group-row"><div class="group-row__text"><span class="group-row__label">${esc(t(tit))}</span>${sub ? `<span class="group-row__desc">${esc(t(sub))}</span>` : ''}</div>
        <div class="group-row__control"><div class="seg" role="radiogroup"><button type="button" role="radio" data-a="set-perm" data-k="${k}" data-v="preguntar" aria-checked="${v === 'preguntar'}">${esc(t('Pregunta'))}</button><button type="button" role="radio" data-a="set-perm" data-k="${k}" data-v="permitir" aria-checked="${v === 'permitir'}">${esc(t('No pregunta'))}</button></div></div></div>`;
    };
    return `<div class="agaj" style="${_estiloAgente(a)}"><div class="agaj-cuerpo">
        <button class="btn btn--ghost btn--sm agaj-volver" type="button" data-a="volver" data-tip="${esc(t('Volver al chat'))}" data-tip-kbd="Esc">${I.volver}${esc(t('Volver'))}</button>
        <div class="agaj-hero"><span class="agaj-av">${_avatar(a, 56, 'idle', true)}</span>
          <input class="agaj-nombre" id="agaj-nombre" value="${esc(a.nombre)}" maxlength="40" aria-label="${esc(t('Nombre'))}" data-i18n-skip></div>
        ${_htmlPicker(_color(a), AV.formaDe(a))}

        <h3 class="group-title">${esc(t('De qué se ocupa'))}</h3>
        <textarea class="textarea" id="agaj-inst" rows="6" placeholder="${esc(t('Qué hace, cómo trabaja, qué tiene que evitar…'))}" data-i18n-skip>${esc(a.instrucciones || '')}</textarea>
        <div class="agaj-acc" id="agaj-acc" hidden><button class="btn" type="button" data-a="inst-cancelar">${esc(t('Cancelar'))}</button><button class="btn btn--primary" type="button" data-a="inst-guardar">${esc(t('Guardar'))}</button></div>

        <h3 class="group-title">${esc(t('Qué puede tocar'))}</h3>
        <div class="group" role="radiogroup" aria-label="${esc(t('Qué puede tocar'))}">${TOCA.map(([k, tit, sub]) => `<label class="group-row"><input type="radio" class="radio" name="agaj-toca" data-a="toca" value="${k}" ${a.toca === k ? 'checked' : ''}>
            <div class="group-row__text"><span class="group-row__label">${esc(t(tit))}</span><span class="group-row__desc">${esc(t(sub))}</span></div></label>`).join('')}</div>
        ${a.toca === 'proyectos' ? `<div class="agaj-proys">${proys.length ? proys.map((p) => `<label class="agr-check"><input type="checkbox" class="check" data-a="toca-proy" data-id="${esc(p.id)}" ${dados.includes(Number(p.id)) ? 'checked' : ''}><span data-i18n-skip>${esc(p.name || p.nombre)}</span></label>`).join('')
          : `<p class="agaj-nota">${esc(t('Todavía no hay proyectos.'))}</p>`}</div>` : ''}
        ${a.toca === 'maquina' ? `<label class="field agaj-donde"><span class="field__label">${esc(t('Dónde trabaja'))}</span><select class="input" id="agaj-proy"><option value="">${esc(t('Su carpeta propia'))}</option>
          ${proys.map((p) => `<option value="${esc(p.id)}"${String(p.id) === String(a.project_id || '') ? ' selected' : ''} data-i18n-skip>${esc(p.name || p.nombre)}</option>`).join('')}</select></label>` : ''}
        ${_notaAislamiento(a)}
        <p class="agaj-nota">${esc(t('Su carpeta:'))} <span class="mono" data-i18n-skip>${esc(P.rutaCorta(a.carpeta_propia))}</span></p>

        <h3 class="group-title">${esc(t('Antes de actuar'))}</h3>
        <div class="group">${permiso('comandos', 'Ejecutar comandos')}${permiso('archivos', 'Cambiar archivos')}${permiso('navegador', 'Tocar y escribir en páginas web', 'Abrir y leer páginas nunca pregunta.')}
        ${sitios.map((s) => `<div class="group-row"><div class="group-row__text"><span class="group-row__label" data-i18n-skip>${esc(s)}</span><span class="group-row__desc">${esc(t('En este sitio no pregunta.'))}</span></div>
          <div class="group-row__control"><button class="btn btn--sm" type="button" data-a="quitar-sitio" data-v="${esc(s)}">${esc(t('Volver a preguntar'))}</button></div></div>`).join('')}</div>

        <h3 class="group-title">${esc(t('Modelo'))}</h3>
        ${_htmlModelos(a.cli, a.modelo, 'aj')}

        ${otros.length ? `<h3 class="group-title">${esc(t('Equipo'))}</h3>
        <p class="agaj-nota">${esc(t('Marcá a quiénes les puede repartir trabajo.'))}</p>
        <div class="group">${otros.map((o) => `<label class="group-row"><span class="agaj-eq-av">${_avatar(o, 22, null, true)}</span>
            <div class="group-row__text"><span class="group-row__label" data-i18n-skip>${esc(o.nombre)}</span></div>
            <div class="group-row__control"><input type="checkbox" class="check" data-a="equipo-tg" data-id="${o.id}" ${eq.includes(o.id) ? 'checked' : ''}></div></label>`).join('')}</div>` : ''}

        <h3 class="group-title">${esc(t('Más'))}</h3>
        <div class="group"><div class="group-row"><div class="group-row__text"><span class="group-row__label">${esc(t('Borrar el chat'))}</span><span class="group-row__desc">${esc(t('Empieza una conversación nueva. Lo que recuerda queda.'))}</span></div>
            <div class="group-row__control"><button class="btn btn--sm" type="button" data-a="borrar-chat">${esc(t('Borrar'))}</button></div></div>
          <div class="group-row"><div class="group-row__text"><span class="group-row__label">${esc(t('Eliminar agente'))}</span><span class="group-row__desc">${esc(t('Se borran el agente, su chat, lo que recuerda y su computadora. Su carpeta queda en tu disco.'))}</span></div>
            <div class="group-row__control"><button class="btn btn--danger btn--sm" type="button" data-a="eliminar">${esc(t('Eliminar'))}</button></div></div></div>
    </div></div>`;
  }

  async function _patch(cambios) {
    const a = S.det;
    if (!a) return null;
    try {
      const nuevo = await _api(`/api/bots/${a.id}`, { method: 'PATCH', body: cambios });
      Object.assign(S.det, nuevo);
      const i = S.agentes.findIndex((x) => x.id === a.id);
      if (i >= 0) Object.assign(S.agentes[i], nuevo);
      _avisarShell('agente', a.id);
      _pintarDock();              // los detalles (avatar, nombre, modelo) no quedan viejos al lado de los ajustes
      return nuevo;
    } catch (e) {
      _toast(e.message, 'error');
      return null;
    }
  }

  // ── Nuevo agente: empieza por para qué está ─────────────────────
  // Un nombre y de qué se ocupa. Una plantilla completa el resto (instrucciones, cuándo
  // corre solo, qué puede tocar); el modelo y el aspecto ya vienen elegidos.
  function nuevo() {
    init();
    if (!UI().dialogo) return;
    _cargarModelos();
    const listo = _api('/api/bots/opciones').then((o) => { S.opciones = o; }).catch(() => {});
    const n = S.agentes.length;
    const proys = _proyectos();
    const st = { color: AV.COLORES[(n * 3) % AV.COLORES.length], forma: AV.FORMAS[n % AV.FORMAS.length], cli: 'claude', modelo: 'sonnet',
      plantilla: null, toca: 'computadora', proy: proys.length === 1 ? String(proys[0].id) : '', auto: true, sucio: false, nombreSucio: false };
    const nodo = document.createElement('div');
    nodo.className = 'agn';
    nodo.innerHTML = `
      <div class="agn-quien"><button class="agn-av" type="button" data-n="look" aria-label="${esc(t('Cambiar su aspecto'))}" data-tip="${esc(t('Cambiar su aspecto'))}"></button>
        <input class="input agn-nombre" id="agn-nombre" maxlength="40" placeholder="${esc(t('Nombre'))}" aria-label="${esc(t('Nombre'))}" autocomplete="off" spellcheck="false" autofocus></div>
      <div class="agn-look" hidden></div>
      <div class="field"><span class="field__label">${esc(t('¿De qué se ocupa?'))}</span>
        <div class="agn-pls" role="group">${PL.LISTA.map((p) => `<button type="button" class="btn btn--sm" data-n="pl" data-v="${p.id}" aria-pressed="false">${ic(p.icono, 14)}${esc(t(p.titulo))}</button>`).join('')}</div>
        <textarea class="textarea" id="agn-inst" rows="5" placeholder="${esc(t('Contale con tus palabras, o elegí un ejemplo de arriba.'))}" aria-label="${esc(t('¿De qué se ocupa?'))}" data-i18n-skip></textarea></div>
      <div class="agn-extra"></div>
      <div class="agn-fila"><label class="field"><span class="field__label">${esc(t('Qué puede tocar'))}</span><select class="input" id="agn-toca">${TOCA.map(([k, tit]) => `<option value="${k}">${esc(t(tit))}</option>`).join('')}</select></label>
        <div class="field"><span class="field__label">${esc(t('Modelo'))}</span><button class="btn agn-modelo" type="button" data-n="modelo" aria-haspopup="dialog"></button></div></div>
      <div class="agn-nota"></div>`;
    const $n = (s) => nodo.querySelector(s);
    const inst = $n('#agn-inst'), nombre = $n('#agn-nombre');
    const pintarLook = () => {
      $n('.agn-av').innerHTML = AV.svg({ id: 99, color: st.color, forma: st.forma }, { size: 36, quieto: true });
      if (!$n('.agn-look').hidden) $n('.agn-look').innerHTML = _htmlPicker(st.color, st.forma);
    };
    const pintar = () => {
      const p = PL.de(st.plantilla);
      nodo.querySelectorAll('[data-n="pl"]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === st.plantilla ? 'true' : 'false'));
      $n('#agn-toca').value = st.toca;
      $n('.agn-modelo').innerHTML = `<span data-i18n-skip>${esc(P.etiquetaModelo(st.cli, st.modelo, t))}</span>${I.abajo}`;
      let h = '';
      if (st.toca === 'proyectos') {
        h += `<label class="field"><span class="field__label">${esc(t('Proyecto'))}</span><select class="input" id="agn-proy"><option value="">${esc(proys.length ? t('Elegí uno') : t('Todavía no hay proyectos'))}</option>${proys.map((x) => `<option value="${esc(x.id)}"${String(x.id) === st.proy ? ' selected' : ''} data-i18n-skip>${esc(x.name || x.nombre)}</option>`).join('')}</select></label>`;
      }
      if (p && p.auto) h += `<label class="agr-check"><input type="checkbox" class="check" data-n="auto" ${st.auto ? 'checked' : ''}><span>${esc(t(p.auto.texto))}</span></label>`;
      else if (p && p.despues) h += `<p class="agr-nota">${esc(t(p.despues.texto))}</p>`;
      $n('.agn-extra').innerHTML = h;
      $n('.agn-nota').innerHTML = _notaAislamiento({ toca: st.toca, cli: st.cli });
    };
    const elegir = (id) => {
      const p = PL.de(id);
      st.plantilla = st.plantilla === id ? null : id;
      if (!st.plantilla) { if (!st.sucio) inst.value = ''; st.toca = 'computadora'; pintar(); return; }
      if (!st.nombreSucio || !nombre.value.trim()) nombre.value = t(p.nombre);
      if (!st.sucio || !inst.value.trim()) inst.value = t(p.instrucciones);
      st.toca = p.toca || 'computadora';
      st.auto = true;
      pintar();
      const hueco = /\[[^\]]+\]/.exec(inst.value);              // lo que falta completar queda marcado
      inst.focus();
      if (hueco) inst.setSelectionRange(hueco.index, hueco.index + hueco[0].length); else inst.setSelectionRange(0, 0);
    };
    let pop = null;
    const menuModelo = (b) => {
      const x = document.createElement('div');
      x.className = 'ag-pop-modelo';
      x.innerHTML = _htmlModelos(st.cli, st.modelo, 'n');
      x.addEventListener('input', (e) => { if (e.target.classList.contains('ag-mod-q')) _repintarModelos(); });
      x.addEventListener('click', (e) => {
        const c = e.target.closest('[data-a]');
        if (!c) return;
        const a = c.dataset.a;
        if (a === 'elegir-modelo' || a === 'elegir-modelo-otro') {
          const v = _modeloDe(c);
          if (!v.modelo && a === 'elegir-modelo-otro') return;
          st.cli = v.cli; st.modelo = v.modelo; st.modeloElegido = true;
          pop.close(); pintar();
        } else if (a === 'reintentar-modelos') _cargarModelos(true);
        else if (a === 'conectar-modelos') { pop.close(); _cerrarDialogo(nodo); global.JarvisSettings?.open?.('modelos'); }
        else if (a === 'instalar-motor') { pop.close(); _cerrarDialogo(nodo); global.JarvisCliInstalar?.instalar?.(c.dataset.v); }
      });
      pop = UI().popover(b, x, { lado: 'top', alinear: 'end', clase: 'ag-pop' });
      _verElegido(x.querySelector('.ag-mod'));
    };
    nodo.addEventListener('click', (e) => {
      const b = e.target.closest('[data-n], [data-a]');
      if (!b || b.tagName === 'INPUT') return;
      if (b.dataset.a === 'pick-forma' || b.dataset.a === 'pick-color') { st[b.dataset.a.slice(5)] = b.dataset.v; pintarLook(); }
      else if (b.dataset.a === 'copiar') _copiar(b.dataset.v);
      else if (b.dataset.n === 'look') { $n('.agn-look').hidden = !$n('.agn-look').hidden; pintarLook(); }
      else if (b.dataset.n === 'pl') elegir(b.dataset.v);
      else if (b.dataset.n === 'modelo') menuModelo(b);
    });
    nodo.addEventListener('input', (e) => {
      if (e.target === inst) st.sucio = !!inst.value.trim();
      else if (e.target === nombre) { st.nombreSucio = !!nombre.value.trim(); nombre.removeAttribute('aria-invalid'); }
    });
    nodo.addEventListener('change', (e) => {
      if (e.target.id === 'agn-toca') { st.toca = e.target.value; pintar(); }
      else if (e.target.id === 'agn-proy') { st.proy = e.target.value; e.target.removeAttribute('aria-invalid'); }
      else if (e.target.dataset.n === 'auto') st.auto = e.target.checked;
    });
    pintarLook();
    pintar();
    listo.then(pintar);
    // Sin Claude en esta máquina: el primer modelo gratis que haya.
    _modelosListos().then((gs) => {
      if (st.modeloElegido || !gs.length || gs.some((g) => g.cli === 'claude')) return;
      const m = gs[0].modelos[0];
      if (m) { st.cli = gs[0].cli; st.modelo = m.id; pintar(); }
    });
    UI().dialogo({
      titulo: t('Nuevo agente'), ancho: 'md', clase: 'agn-dlg', cuerpo: nodo,
      acciones: [{ texto: t('Cancelar'), valor: null }, { texto: t('Crear agente'), valor: 'ok', primaria: true }],
      alAceptar: () => {
        if (!nombre.value.trim()) { nombre.setAttribute('aria-invalid', 'true'); nombre.focus(); return undefined; }
        const proy = $n('#agn-proy');
        if (st.toca === 'proyectos' && !st.proy) { if (proy) { proy.setAttribute('aria-invalid', 'true'); proy.focus(); } return undefined; }
        const p = PL.de(st.plantilla) || {};
        return {
          plantilla: p, auto: st.auto,
          agente: { nombre: nombre.value.trim(), color: st.color, forma: st.forma, instrucciones: inst.value.trim(), cli: st.cli, modelo: st.modelo,
            toca: st.toca, ...(st.toca === 'proyectos' ? { proyectos: [Number(st.proy)] } : {}), ...PL.permisos(p, st.toca) },
        };
      },
    }).then(async (d) => {
      if (!d) return;
      try {
        const a = await _api('/api/bots', { method: 'POST', body: d.agente });
        if (d.plantilla.auto && d.auto) {
          await _api(`/api/bots/${a.id}/rutinas`, { method: 'POST', body: { disparador: 'horario', nombre: t(d.plantilla.auto.nombre), prompt: t(d.plantilla.auto.prompt), cron: d.plantilla.auto.cron } })
            .catch((e) => _toast(e.message, 'warning'));
        }
        S.vista = 'chat';
        _guardar(LS_VISTA, 'chat');
        await refrescarLista();
        _irA(a.id);
        if (d.plantilla.despues && RUT()) RUT().hoja(a, null, { disparador: d.plantilla.despues.disparador });
      } catch (err) { _toast(err.message, 'error'); }
    });
  }

  // Los grupos de modelos cuando terminan de llegar (sin apuro: hasta 10 s).
  async function _modelosListos() {
    for (let i = 0; i < 40; i++) {
      if (S.modelos && S.modelos.estado !== 'cargando') return S.modelos.grupos || [];
      await new Promise((r) => setTimeout(r, 250));
    }
    return (S.modelos && S.modelos.grupos) || [];
  }
  async function _copiar(x) { try { await navigator.clipboard.writeText(x); _toast(t('Copiado.'), 'success', 2000); } catch (_) {} }

  // Cierra el diálogo de ui.dialogo que contiene `nodo` (su ✕).
  function _cerrarDialogo(nodo) {
    const x = nodo && nodo.closest('.dialog') && nodo.closest('.dialog').querySelector('.dialog__close');
    if (x) x.click();
  }

  // ── Dictado (mic del compositor) ────────────────────────────────
  let _rec = null;
  async function _dictar(btn) {
    if (_rec) { _rec.stop(); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (_) {
      _toast(t('No hay acceso al micrófono.'), 'error'); return;
    }
    const chunks = [];
    _rec = new MediaRecorder(stream);
    btn.setAttribute('aria-pressed', 'true');
    _rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    _rec.onstop = async () => {
      stream.getTracks().forEach((x) => x.stop());
      btn.setAttribute('aria-pressed', 'false');
      _rec = null;
      const fd = new FormData();
      fd.append('audio', new Blob(chunks, { type: 'audio/webm' }), 'dictado.webm');
      try {
        const r = await fetch('/api/voice/transcribe', { method: 'POST', body: fd });
        const d = await r.json();
        const ta = S.main && $('#agv-ta', S.main);
        const txt = (d && (d.text || d.texto) || '').trim();
        if (ta && txt) { ta.value = (ta.value ? ta.value.replace(/\s*$/, ' ') : '') + txt; _autoAlto(ta); _pintarBoton(); ta.focus(); }
      } catch (_) { _toast(t('No se pudo transcribir.'), 'error'); }
    };
    _rec.start();
  }

  // Adjuntos: archivos de texto chicos van adentro del mensaje como bloque de código.
  async function _adjuntar(files) {
    const ta = S.main && $('#agv-ta', S.main);
    if (!ta) return;
    for (const f of files) {
      if (f.size > 200 * 1024) { _toast(fill(t('{x} es muy grande (máx. 200 KB).'), { x: f.name }), 'warning'); continue; }
      try {
        const txt = await f.text();
        ta.value += `${ta.value ? '\n\n' : ''}${f.name}:\n\`\`\`\n${txt.replace(/```/g, "'''")}\n\`\`\``;
      } catch (_) {}
    }
    _autoAlto(ta);
    _pintarBoton();
  }

  // Ir a la terminal a la que el agente le pasó la tarea.
  async function _irATerminal(pid, tid) {
    const sh = SHELL();
    if (sh && sh.abrirProyecto) {
      await sh.abrirProyecto(Number(pid));
      if (global.JarvisIrATerminal) global.JarvisIrATerminal(pid, tid);
    } else if (global.JarvisIrATerminal) {
      cerrar();
      global.JarvisIrATerminal(pid, tid);
    } else location.href = `/workspace?id=${encodeURIComponent(pid)}`;
  }

  function _verChatMensaje(mid) {
    if (S.vista !== 'chat') _verVista('chat');
    const el = S.main && S.main.querySelector(`[data-mid="${CSS.escape(String(mid))}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    el.classList.remove('agv-destello'); void el.offsetWidth; el.classList.add('agv-destello');
  }

  function _salirDeAjustes() {
    S.vista = _leer(LS_VISTA, 'chat') === 'pc' ? 'pc' : 'chat';
    _pintarMain();
    _crumb();
  }

  // ── Eventos del DOM ─────────────────────────────────────────────
  async function _onClick(e) {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    if (b.tagName === 'INPUT' && (b.type === 'checkbox' || b.type === 'radio')) return;   // los maneja «change»
    const a = b.dataset.a;
    const det = S.det;
    if (a.startsWith('rut-') || a.startsWith('vig-') || a.startsWith('correo-') || a === 'silenciar' || a === 'proximas') {
      if (RUT()) RUT().accion(b, det);
      return;
    }
    switch (a) {
      case 'vista': _verVista(b.dataset.v); break;
      case 'nuevo': nuevo(); break;
      case 'sel': _irA(Number(b.dataset.id)); break;
      case 'ajustes': S.vista = 'ajustes'; _pintarMain(); break;
      case 'volver': _salirDeAjustes(); break;
      case 'enviar': _enviar(); break;
      case 'parar': if (det) _api(`/api/bots/${det.id}/parar`, { method: 'POST' }).catch(() => {}); break;
      case 'mic': _dictar(b); break;
      case 'adjuntar': S.main && $('#agv-file', S.main)?.click(); break;
      case 'vivo-tg': S.vivoAbierto = !S.vivoAbierto; _pintarVivo(); break;
      case 'devolver-control':
        if (det) _api(`/api/bots/${det.id}/control`, { method: 'POST', body: { accion: 'devolver' } }).catch((err) => _toast(err.message, 'error'));
        break;
      case 'copiar': _copiar(b.dataset.v); break;
      case 'recibo': if (det && PC()) PC().recibo(det.id, b.dataset.turno); break;
      case 'cuentas': global.JarvisSettings?.open?.('cuentas'); break;
      case 'instalar': global.JarvisCliInstalar?.instalar?.('claude'); break;
      case 'modelo': _menuModelo(b); break;
      case 'elegir-modelo':
      case 'elegir-modelo-otro': {
        const ctx = (b.closest('[data-ctx]') || { dataset: {} }).dataset.ctx;
        const v = _modeloDe(b);
        if (b.dataset.a === 'elegir-modelo-otro' && !v.modelo) break;
        if (_popModelo) { _popModelo.close(); _popModelo = null; }
        const r = await _patch(v.cli !== (det && det.cli) ? { cli: v.cli, modelo: v.modelo } : { modelo: v.modelo });
        if (r && ctx === 'aj') _pintarMain(); else if (r) { _pintarEsquina(); _pintarDock(); }
        break;
      }
      case 'conectar-modelos': if (_popModelo) _popModelo.close(); global.JarvisSettings?.open?.('modelos'); break;
      case 'reintentar-modelos': _cargarModelos(true); break;
      case 'instalar-motor': if (_popModelo) _popModelo.close(); global.JarvisCliInstalar?.instalar?.(b.dataset.v); break;
      case 'aprobar': _aprobar(b.closest('.agv-ap'), b.dataset.d); break;
      case 'cola-x': if (det) _api(`/api/bots/${det.id}/cola/${b.dataset.mid}`, { method: 'DELETE' }).catch(() => {}); break;
      case 'cola-ya': if (det) _api(`/api/bots/${det.id}/cola/${b.dataset.mid}/ya`, { method: 'POST' }).catch(() => {}); break;
      case 'mem-x':
        if (det) { try { const d = await _api(`/api/bots/${det.id}/memoria/${encodeURIComponent(b.dataset.mid)}`, { method: 'DELETE' }); det.memoria = d.memoria; _pintarDock(); } catch (err) { _toast(err.message, 'error'); } }
        break;
      case 'mem-add': _agregarMemoria(); break;
      case 'pick-forma': if (await _patch({ forma: b.dataset.v })) _pintarMain(); break;
      case 'pick-color': if (await _patch({ color: b.dataset.v })) _pintarMain(); break;
      case 'set-perm': {
        const p = Object.assign({}, det.permisos, { [b.dataset.k]: b.dataset.v });
        if (await _patch({ permisos: p })) _pintarMain();
        break;
      }
      case 'quitar-sitio': {
        const p = Object.assign({}, det.permisos, { sitios: (det.permisos.sitios || []).filter((s) => s !== b.dataset.v) });
        if (await _patch({ permisos: p })) _pintarMain();
        break;
      }
      case 'inst-guardar':
        if (await _patch({ instrucciones: $('#agaj-inst', S.main).value })) { $('#agaj-acc', S.main).hidden = true; _toast(t('Instrucciones guardadas.'), 'success'); }
        break;
      case 'inst-cancelar': $('#agaj-inst', S.main).value = det.instrucciones || ''; $('#agaj-acc', S.main).hidden = true; break;
      case 'borrar-chat':
        if (await global.confirmar(t('Se borra la conversación y el agente empieza una sesión nueva. Su memoria queda.'), { titulo: t('¿Borrar el chat?'), confirmText: t('Borrar'), peligro: true })) {
          try { await _api(`/api/bots/${det.id}/chat`, { method: 'DELETE' }); } catch (err) { _toast(err.message, 'error'); }
          await seleccionar(det.id);
        }
        break;
      case 'eliminar':
        if (await global.confirmar(t('Se borran el agente, su chat, lo que recuerda y su computadora. Su carpeta queda en tu disco.'), { titulo: fill(t('¿Eliminar a {x}?'), { x: det.nombre }), confirmText: t('Eliminar'), peligro: true })) {
          try { await _api(`/api/bots/${det.id}`, { method: 'DELETE' }); } catch (err) { _toast(err.message, 'error'); break; }
          S.sel = null;
          await refrescarLista();
          const sec = P.secciones(S.agentes);
          const sig = sec.necesitan[0] || sec.agentes[0];
          if (sig) _irA(sig.id); else await seleccionar(null);
        }
        break;
      // Tarjetas del chat
      case 'resumir': _enviar(b.dataset.rutina ? fill(t('Resumime los correos nuevos de «{x}».'), { x: b.dataset.rutina }) : t('Resumime los correos nuevos.')); break;
      case 'abrir-url': { const u = b.dataset.url || ''; if (/^https?:\/\//i.test(u)) global.open(u, '_blank', 'noopener,noreferrer'); break; }
      case 'acc-tomar':
        if (!det) break;
        try { await _api(`/api/bots/${det.id}/control`, { method: 'POST', body: { accion: 'tomar' } }); } catch (err) { _toast(err.message, 'error'); }
        _verVista('pc');
        break;
      case 'acc-dialogo': if (det && PC()) PC().dialogoPagina(det.id, b.dataset.v); break;
      case 'deleg-ir': _irATerminal(b.dataset.pid, b.dataset.tid); break;
      default: break;
    }
  }

  async function _aprobar(card, decision) {
    const det = S.det;
    if (!card || !det || card.classList.contains('enviando')) return;
    card.classList.add('enviando');
    try {
      await _api(`/api/bots/${det.id}/aprobaciones/${card.dataset.ap}`, { method: 'POST', body: { decision } });
    } catch (err) { card.classList.remove('enviando'); _toast(err.message, 'error'); }
  }

  async function _agregarMemoria() {
    const inp = S.dock && $('#agd-mem-in', S.dock);
    const det = S.det;
    if (!inp || !det || !inp.value.trim()) return;
    try {
      const d = await _api(`/api/bots/${det.id}/memoria`, { method: 'POST', body: { texto: inp.value.trim() } });
      det.memoria = d.memoria;
      _pintarDock();
      const n = S.dock && $('#agd-mem-in', S.dock);
      if (n) n.focus();
    } catch (e) { _toast(e.message, 'error'); }
  }

  function _onInput(e) {
    const el = e.target;
    if (el.classList.contains('ag-mod-q')) _repintarModelos();
    else if (el.id === 'agv-ta') { if (S.det) S.borradores[S.det.id] = el.value; _autoAlto(el); _pintarBoton(); }
    else if (el.id === 'agaj-inst') { const acc = $('#agaj-acc', S.main); if (acc) acc.hidden = el.value === (S.det.instrucciones || ''); }
  }

  async function _onChange(e) {
    const el = e.target;
    if (el.id === 'agv-file') { await _adjuntar([...el.files]); el.value = ''; }
    else if (el.dataset.a === 'equipo-tg') {
      const id = Number(el.dataset.id);
      const eq = (S.det.equipo || []).map(Number).filter((x) => x !== id).concat(el.checked ? [id] : []);
      await _patch({ equipo: eq });
    } else if (el.dataset.a === 'toca') { if (await _patch({ toca: el.value })) _pintarMain(); }
    else if (el.dataset.a === 'toca-proy') {
      const id = Number(el.dataset.id);
      if (await _patch({ proyectos: (S.det.proyectos || []).map(Number).filter((x) => x !== id).concat(el.checked ? [id] : []) })) _pintarMain();
    }
    else if (el.dataset.a && el.dataset.a.startsWith('rut-') && RUT()) RUT().accion(el, S.det);
    else if (el.id === 'agaj-proy') { if (await _patch({ project_id: el.value || null })) _pintarMain(); }
    else if (el.id === 'agaj-nombre') {
      const v = el.value.trim();
      if (v && v !== S.det.nombre) { if (await _patch({ nombre: v })) _crumb(); } else el.value = S.det.nombre;
    }
  }

  function _onToggle(e) {
    const d = e.target;
    if (d && d.classList && d.classList.contains('agv-pasos')) {
      if (d.open) S.pasosAbiertos.add(d.dataset.key); else S.pasosAbiertos.delete(d.dataset.key);
    }
  }

  function _onKey(e) {
    const el = e.target;
    if (el.id === 'agv-ta' && e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.isComposing) { e.preventDefault(); _enviar(); }
    else if (el.id === 'agd-mem-in' && e.key === 'Enter') { e.preventDefault(); _agregarMemoria(); }
    else if (el.classList && el.classList.contains('ag-mod-in') && e.key === 'Enter') { e.preventDefault(); el.parentElement.querySelector('[data-a="elegir-modelo-otro"]').click(); }
    else if (el.id === 'agaj-nombre' && e.key === 'Enter') { e.preventDefault(); el.blur(); }
  }

  // Atajos de la vista: Ctrl+Enter = permitir una vez · «/» = escribir · Esc en ajustes = volver.
  function _hayFlotante() { return !!document.querySelector('.dialog-scrim, .menu, .popover'); }
  function _onKeyDoc(e) {
    if (!S.abierto || !S.det || !S.main || S.main.hidden) return;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !_hayFlotante() && _enChat()) {
      const card = S.main.querySelector('.agv-ap:not(.enviando)');
      if (card) {
        e.preventDefault();
        const b = card.querySelector('[data-a="aprobar"]');
        _aprobar(card, b ? b.dataset.d : 'una');
      }
      return;
    }
    if (e.key === 'Escape' && S.vista === 'ajustes' && !_hayFlotante()) { e.preventDefault(); _salirDeAjustes(); return; }
    if (e.key === '/' && _enChat() && !e.ctrlKey && !e.metaKey && !e.altKey && !_hayFlotante()) {
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      if (/INPUT|TEXTAREA|SELECT/.test(tag) || (document.activeElement && document.activeElement.isContentEditable)) return;
      if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.xterm')) return;
      const ta = $('#agv-ta', S.main);
      if (ta) { e.preventDefault(); ta.focus(); }
    }
  }

  // ── Eventos del server (WS del workspace) ───────────────────────
  let _debLista = null;
  function _listaPronto() { clearTimeout(_debLista); _debLista = setTimeout(refrescarLista, 250); }
  const _viendo = (id) => S.abierto && S.sel === Number(id) && _enChat() && document.visibilityState !== 'hidden';

  function _reemplazarMensaje(det, m) {
    if (!det || !m) return;
    const ms = det.mensajes || [];
    const i = ms.findIndex((x) => x.id === m.id);
    if (i >= 0) ms[i] = m; else ms.push(m);
    det.mensajes = ms;
  }

  function _necesita(aid, mid, abierta) {
    const set = S.necesita[aid] || (S.necesita[aid] = new Set());
    if (abierta) set.add(mid); else set.delete(mid);
    const a = _ag(aid);
    if (a) _decorar(a);
    if (S.det && S.det.id === aid) _decorar(S.det);
    _avisarShell('necesita', aid);
  }

  function evento(d) {
    if (!d || !TIPOS_WS.has(d.type)) return false;
    const id = d.agente_id;
    const det = S.det && S.det.id === id ? S.det : null;
    const chat = det && S.abierto && _enChat();
    switch (d.type) {
      case 'agente_turno':
        if (det) {
          det.turno = d.turno;
          if (chat) { _pintarVivo(); if (PC()) PC().pintar(det); }
          _pintarBoton();
          const usa = d.turno && (d.turno.pasos || []).some((p) => p.tipo === 'navegador' || p.tipo === 'escritorio');
          if (usa && PC()) PC().cargarPronto(id).then(() => { if (S.det && S.det.id === id) { S.det.computadora = Object.assign({}, S.det.computadora, { prendida: true }); _pintarEsquina(); _pintarDockPronto(); } });
        }
        break;
      case 'agente_mensaje': {
        const m = d.mensaje || {};
        const me = m.meta || {};
        if (m.rol === 'aviso' && me.tipo === 'accion_necesaria' && !me.resuelta) _necesita(id, m.id, true);
        if (det) {
          _reemplazarMensaje(det, m);
          // Encolado mientras trabaja: va directo a «Esperando para enviar» (el
          // `agente_cola` que sigue trae la cola real).
          if (me.en_cola && !(det.cola || []).some((c) => c.id === m.id)) {
            det.cola = (det.cola || []).concat([{ id: m.id, texto: String(m.texto || '').slice(0, 300), rol: m.rol, rutina: me.rutina }]);
            if (chat) _pintarCola();
          }
          if (chat) { _pintarTr(m.rol === 'yo'); if (m.rol !== 'yo' && m.rol !== 'rutina') _marcarLeido(id, true); }
        }
        if ((m.rol === 'agente' || (m.rol === 'aviso' && me.tipo === 'delegacion')) && !_viendo(id)) _avisar(id, m);
        _listaPronto();
        break;
      }
      case 'agente_mensaje_actualizado': {
        const m = d.mensaje || {};
        const me = m.meta || {};
        if (m.rol === 'aviso' && me.tipo === 'accion_necesaria') _necesita(id, m.id, !me.resuelta);
        if (det) { _reemplazarMensaje(det, m); if (chat) _pintarTr(); }
        break;
      }
      case 'agente_accion_necesaria':
        _necesita(id, d.mensaje_id, true);
        if (!_viendo(id)) {
          const a = _ag(id);
          if (a) _toast(`${a.nombre}: ${d.texto || t('Acción necesaria')}`, 'warning', 10000, { accion: { texto: t('Ver'), alHacer: () => _irA(id) } });
        }
        if (det && chat) _pintarDock();
        break;
      case 'agente_accion_resuelta':
        _necesita(id, d.mensaje_id, false);
        break;
      case 'agente_delegacion':
        if (det && chat) _pintarDockPronto();
        break;
      case 'agente_recibo':
        if (det) {
          const m = (det.mensajes || []).find((x) => x.id === d.mensaje_id);
          if (m) { m.meta = Object.assign({}, m.meta, { recibo: d.turno, recibo_acciones: d.acciones }); if (chat) _pintarTr(); }
        }
        break;
      case 'agente_estado': {
        const ag = _ag(id);
        const antes = ag ? ag.espera_control : null;
        if (ag) { ag.estado_vivo = d.estado; ag.espera_control = d.control || null; }
        if (det) {
          if (d.estado === 'trabajando' && det.estado_vivo !== 'trabajando') det._desde = Date.now() / 1000;
          det.estado_vivo = d.estado; det.en_cola = d.cola; det.espera_control = d.control || null;
          if (chat) _pintarVivo();
          _pintarBoton(); _pintarAvatarTope(); _pintarDockPronto();
        }
        if (d.control && d.control !== antes && !_viendo(id) && ag) {
          _toast(`${ag.nombre}: ${P.esperaControl(d.control, t)}`, 'warning', 10000, { accion: { texto: t('Ver'), alHacer: () => _irA(id) } });
        }
        _listaPronto();
        break;
      }
      case 'agente_aprobacion':
        if (det) { P.nuevaAprobacion(det, d.aprobacion); if (chat) _pintarVivo(); _pintarBoton(); _pintarAvatarTope(); _pintarDockPronto(); }
        if (_ag(id)) P.nuevaAprobacion(_ag(id), d.aprobacion);
        if (!_viendo(id)) _avisarAprobacion(id, d.aprobacion);
        _listaPronto();
        break;
      case 'agente_aprobacion_fin':
        // B2: sin esto, «Te está esperando» y el «!» del avatar quedaban hasta recargar.
        if (det) { P.finAprobacion(det, d.id); if (S.abierto) _pintarVivo(); _pintarBoton(); _pintarAvatarTope(); _pintarDockPronto(); }
        if (_ag(id)) P.finAprobacion(_ag(id), d.id);
        _avisarShell('necesita', id);
        _listaPronto();
        break;
      case 'agente_cola':
        if (det) {
          const antes = (det.cola || []).map((c) => c.id).join(',');
          det.cola = d.cola || [];
          const quitados = new Set([].concat(d.quitado != null ? [d.quitado] : [], d.quitados || []));
          if (quitados.size) {
            // Parar devuelve al compositor lo que la persona escribió y nunca se envió.
            const propios = (det.mensajes || []).filter((m) => quitados.has(m.id) && m.rol === 'yo' && !(m.meta || {}).de);
            det.mensajes = (det.mensajes || []).filter((m) => !quitados.has(m.id));
            if (d.devolver && propios.length) _devolverAlCompositor(det, propios.map((m) => m.texto).join('\n\n'));
          }
          // Algo entró o salió de la cola: el chat lo muestra (o deja de) en su lugar.
          if (chat) { _pintarCola(); if (quitados.size || antes !== det.cola.map((c) => c.id).join(',')) _pintarTr(); }
        }
        break;
      case 'agente_memoria':
        if (det) _api(`/api/bots/${id}`).then((x) => { det.memoria = x.memoria; if (S.abierto) _pintarDock(); }).catch(() => {});
        break;
      case 'agente_control':
      case 'computadora_partes':
        if (det && d.type === 'agente_control') det.computadora = Object.assign({}, det.computadora, { control: d.quien });
        if (PC()) PC().evento(d);
        if (S.det && PC()) PC().cargarPronto(S.det.id).then(() => { _pintarEsquina(); _pintarDock(); });
        break;
      case 'rutinas_cambio':
      case 'rutina_ejecucion':
      case 'conexion_estado':
        if (RUT()) RUT().evento(d).then((cambio) => { if (cambio && S.det) { _pintarDock(); if (_enChat()) _pintarTr(); } });
        if (d.type !== 'conexion_estado') _proximasPronto();
        break;
      case 'agente_vigilancia':
        if (d.accion === 'avisar') {
          if (!_viendo(id)) {
            S.aviso.add(id);
            const a = _ag(id);
            if (a) {
              _decorar(a);
              const n = d.n | 0;
              const que = d.tipo === 'pagina' ? fill(t('Cambió la página de «{x}»'), { x: d.rutina || '' })
                : n === 1 ? t('1 correo nuevo') : fill(t('{n} correos nuevos'), { n });
              _toast(`${a.nombre}: ${que}`, 'info', 8000, { accion: { texto: t('Ver'), alHacer: () => _irA(id) } });
            }
            _avisarShell('aviso', id);
          }
          _sonarVigilancia();
        }
        break;
      case 'agentes_lista':
        _listaPronto();
        break;
      default: break;
    }
    return true;
  }

  let _debDock = null;
  function _pintarDockPronto() { clearTimeout(_debDock); _debDock = setTimeout(_pintarDock, 200); }

  // Tono propio de las vigilancias, con el motor de audio del workspace
  // (JarvisSonido + shared/sonido-fin.js, evento 'VIGILANCIA'); respeta el interruptor de sonido.
  function _sonarVigilancia() {
    const S2 = global.JarvisSonido;
    if (!S2 || !S2.probar || (S2.get && !S2.get())) return;
    if (global.JarvisSonidoFin && global.JarvisSonidoFin.plan && !global.JarvisSonidoFin.plan('VIGILANCIA', {})) return;
    try { S2.probar('VIGILANCIA'); } catch (_) {}
  }

  function _avisar(id, m) {
    const a = _ag(id);
    if (!a) return;
    const txt = m.rol === 'aviso' ? (m.texto || '') : (m.texto || t('terminó'));
    _toast(`${a.nombre}: ${P.recorte(txt, 90)}`, m.estado === 'error' ? 'warning' : 'info', 6000,
      { accion: { texto: t('Ver'), alHacer: () => _irA(id) } });
  }
  function _avisarAprobacion(id, ap) {
    const a = _ag(id);
    if (!a) return;
    _toast(`${a.nombre}: ${P.quiere(ap, t)}`, 'warning', 10000, { accion: { texto: t('Ver'), alHacer: () => _irA(id) } });
  }

  function init() {
    if (S.iniciado) return;
    S.iniciado = true;
    document.addEventListener('keydown', _onKeyDoc);
    // ⚙ → Modelos conectó o quitó una compañía: la próxima vez se vuelve a pedir la lista.
    global.addEventListener('jw-modelos', () => { if (S.modelos && S.modelos.estado !== 'cargando') S.modelos.viejo = true; });
    // Contexto para los módulos de rutinas y computadora.
    const ctx = {
      api: _api, t, avatar: _avatar, irA: _irA, agente: _ag, det: () => S.det, toast: _toast,
      repintar: () => { _pintarDock(); if (_enChat()) _pintarTr(); },
      // Mirarla la prende (y se apaga sola): el punto de «Computadora» y el panel lo cuentan.
      computadora: (id, prendida) => {
        if (!S.det || S.det.id !== id) return;
        S.det.computadora = Object.assign({}, S.det.computadora, { prendida });
        _pintarEsquina();
        PC().cargar(id).then(_pintarDockPronto);
      },
      enviar: (txt) => _enviar(txt), verMensaje: _verChatMensaje, irTerminal: _irATerminal,
      agentes: () => S.agentes,
    };
    if (RUT()) RUT().init(ctx);
    if (PC()) PC().init(ctx);
    refrescarLista();
    _proximasPronto();
  }

  global.JarvisAgentes = {
    init, montar, abrir, cerrar, nuevo, evento, refrescarLista, seleccionar,
    estaAbierto: () => S.abierto,
    actual: () => S.sel,
    agentes: () => S.agentes.slice(),
    TIPOS_WS,
  };
})(typeof window !== 'undefined' ? window : globalThis);
