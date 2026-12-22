// JARVIS — the Agents section (window.JarvisAgentes): what an agent's screen is made of.
//
// It has no frame of its own: the shell (window.JarvisShell) gives it two hosts and it paints
// ONLY inside them, plus floats.
//   · main (#jw-agente-main): a header strip, the conversation or its computer, the entry box.
//   · panel (#jw-agente-dock): what the agent has — automations, computer, memory.
// The other files of the section: agentes-chat.js (the conversation), agentes-compu.js (its screen),
// agentes-rutinas.js (automations), agentes-ajustes.js (settings, new agent), agentes-modelos.js.
// Backend: /api/bots, /api/rutinas, /api/computadora; events through the workspace's WebSocket.
(function (global) {
  'use strict';

  const P = global.JarvisAgentesPure;
  const AV = global.JarvisAgentesAvatar;
  const { esc, fill } = P;
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const $ = (sel, el) => (el || document).querySelector(sel);
  const ic = (n, px) => (global.icon ? global.icon(n, px || 16) : '');
  const UI = () => global.ui || {};
  const RUT = () => global.JarvisAgentesRutinas;
  const PC = () => global.JarvisAgentesCompu;
  const CH = () => global.JarvisAgentesChat;
  const AJ = () => global.JarvisAgentesAjustes;
  const MOD = () => global.JarvisAgentesModelos;
  const SHELL = () => global.JarvisShell;
  const LS_SEL = 'jarvis.ag.sel';
  const PAGINA_CHAT = 80;                    // messages that come with the agent; older ones on scroll

  const TIPOS_WS = new Set(['agente_turno', 'agente_mensaje', 'agente_mensaje_actualizado', 'agente_estado', 'agente_aprobacion',
    'agente_aprobacion_fin', 'agente_cola', 'agente_memoria', 'agente_control', 'agentes_lista', 'agente_accion_necesaria',
    'agente_accion_resuelta', 'agente_delegacion', 'agente_recibo', 'agente_vigilancia', 'rutinas_cambio', 'rutina_ejecucion',
    'conexion_estado', 'computadora_partes']);

  const S = {
    iniciado: false, abierto: false, main: null, dock: null,
    agentes: [], sel: null, det: null, vista: 'chat',       // 'chat' | 'pc' | 'ajustes'
    caja: null,              // the entry box (JarvisComposer) of the open agent
    pregunta: null,          // id of the approval that takes its place
    opciones: null, tick: null, zonaEnviada: false,
  };

  function _leer(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (_) { return null; } }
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
      const err = new Error((d && typeof d.detail === 'string' && d.detail) || t('Jarvis no pudo hacerlo. Probá de nuevo.'));
      err.status = r.status; err.datos = d;
      throw err;
    }
    return d;
  }
  const _toast = (m, tipo, dur, opts) => { if (global.toast) global.toast(m, tipo, dur, opts); };
  const _falla = (e) => _toast(e.message, 'error');

  const _ag = (id) => S.agentes.find((a) => a.id === Number(id)) || null;
  const _enAgente = () => S.vista !== 'ajustes';

  // ── Shell ───────────────────────────────────────────────────────
  function _avisarShell(tipo, aid) {
    try { global.dispatchEvent(new CustomEvent('jw-agentes', { detail: { tipo, agente_id: aid == null ? null : aid } })); } catch (_) {}
  }
  // Opening another agent goes through the shell (URL, title bar, sidebar).
  function _irA(id) {
    const sh = SHELL();
    if (sh?.abrirAgente) sh.abrirAgente(Number(id)); else abrir(Number(id));
  }
  function _titulo() {
    if (S.det) SHELL()?.breadcrumb?.(`${t('Agentes')} / ${S.det.nombre}${S.vista === 'ajustes' ? ` / ${t('Ajustes')}` : ''}`);
  }

  function montar(hostMain, hostDock) {
    init();
    if (hostMain && hostMain !== S.main) {
      S.main = hostMain;
      S.main.classList.add('agv-host');
      S.main.addEventListener('click', _onClick);
    }
    if (hostDock && hostDock !== S.dock) {
      S.dock = hostDock;
      S.dock.classList.add('agd-host');
      S.dock.addEventListener('click', _onClick);
      S.dock.addEventListener('change', (e) => { if (e.target.dataset.a?.startsWith('rut-')) RUT().accion(e.target, S.det); });
      S.dock.addEventListener('keydown', (e) => { if (e.target.id === 'agd-mem-in' && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); _agregarMemoria(); } });
    }
  }

  async function abrir(id) {
    init();
    if (!S.main) {
      const m = document.getElementById('jw-agente-main');
      if (!m) return;
      montar(m, document.getElementById('jw-agente-dock'));
    }
    S.abierto = true;
    if (!S.opciones) _api('/api/bots/opciones').then((o) => { S.opciones = o; }).catch(() => {});
    _zona();
    const elegido = id != null && id !== '' ? Number(id) : (S.sel || _leer(LS_SEL));
    if (!S.agentes.length || (elegido != null && !_ag(elegido))) await refrescarLista();
    const primero = P.enOrden(S.agentes)[0];
    await seleccionar(_ag(elegido) ? Number(elegido) : (primero ? primero.id : null));
    _tick(true);
  }

  function cerrar() {
    S.abierto = false;
    _dejarAjustes();
    _tick(false);
    PC()?.desmontar();
    if (S.vista === 'pc') { S.vista = 'chat'; _pintarVista(); }      // its screen isn't left on behind the project
  }

  // The seconds of the turn. Everything else is painted by events.
  function _tick(on) {
    clearInterval(S.tick);
    S.tick = on ? setInterval(() => { if (S.det?.turno && _enAgente() && !document.hidden) CH().vivo(); }, 1000) : null;
  }

  // New automations use the person's time zone (also the ones an agent creates).
  function _zona() {
    if (S.zonaEnviada) return;
    S.zonaEnviada = true;
    let zona = '';
    try { zona = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (_) {}
    if (zona) _api('/api/rutinas/zona', { method: 'PUT', body: { zona } }).catch(() => {});
  }

  async function refrescarLista() {
    try { S.agentes = (await _api('/api/bots')).agentes || []; } catch (_) { /* no server: the list stays */ }
    const a = S.det && _ag(S.det.id);
    if (a) { S.det.necesita = a.necesita; _pintarEstado(); }
    _avisarShell('lista');
    return S.agentes;
  }

  async function seleccionar(id) {
    _dejarAjustes();
    S.sel = id;
    S.vista = 'chat';
    _guardar(LS_SEL, id);
    S.det = null;
    if (id == null) { _pintarMain(); _pintarPanel(); return; }
    if (S.main && !S.main.firstElementChild) _pintarMain();        // empty: the spinner; if not, the previous one stays until it arrives
    let det = null;
    try { det = await _api(`/api/bots/${id}`); } catch (e) { _falla(e); }
    if (S.sel !== id) return;                                      // another one was opened meanwhile
    S.det = det;
    if (det) {
      det.necesita = (_ag(id) || {}).necesita || 0;
      det._sinMas = (det.mensajes || []).length < PAGINA_CHAT;
    }
    _pintarMain();
    _pintarPanel();
    _titulo();
    _marcarLeido(id);
    if (!det) return;
    const sigue = () => S.det === det;
    RUT()?.cargar(id).then(() => { if (sigue()) { _pintarPanel(); CH().pintar(); } });
    PC()?.cargar(id).then(() => { if (sigue()) _pintarPanel(); });
  }

  function _marcarLeido(id) {
    const a = _ag(id);
    if (!a || !S.abierto || !(a.no_leidos | 0)) return;
    a.no_leidos = 0;
    _avisarShell('leido', a.id);
    _api(`/api/bots/${id}/leido`, { method: 'POST' }).catch(() => {});
  }

  // ── Main column ─────────────────────────────────────────────────
  function _pintarMain() {
    const el = S.main;
    if (!el) return;
    if (S.caja) { S.caja.destruir(); S.caja = null; }
    S.pregunta = null;
    PC()?.desmontar();
    if (S.sel == null) { el.innerHTML = S.agentes.length ? '' : _htmlBienvenida(); return; }
    const a = S.det;
    if (!a) { el.innerHTML = '<div class="agv-cargando"><span class="spinner"></span></div>'; return; }
    if (S.vista === 'ajustes') { AJ().pintar(el, a); _titulo(); return; }
    el.innerHTML = `
      <div class="agv">
        <header class="head agv-head">
          ${AV.svg(a, { size: 18 })}<h2 class="head__title" data-i18n-skip>${esc(a.nombre)}</h2><span class="agv-est" role="status"></span>
          <span class="head__actions">
            <span class="seg agv-vistas" role="tablist" aria-label="${esc(t('Qué mirar'))}">
              <button type="button" role="tab" data-a="vista" data-v="chat">${esc(t('Chat'))}</button>
              <button type="button" role="tab" data-a="vista" data-v="pc">${esc(t('Computadora'))}</button></span>
            <button class="btn-icon btn-icon--sm" type="button" data-a="menu" aria-haspopup="menu" aria-label="${esc(t('Más opciones'))}" data-tip="${esc(t('Más opciones'))}">${ic('dots-h')}</button>
          </span>
        </header>
        <div class="agv-cuerpo">
          <div class="agv-pc"></div>
          <div class="agv-tr"></div>
          <div class="agv-pie"><div class="agv-cola"></div></div>
        </div>
      </div>`;
    CH().montar($('.agv-tr', el));
    _montarCaja(a);
    _pintarVista();
    _pintarEstado();
    CH().pintar(true);
    _pintarCola();
    if (global.innerWidth > 700) setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) S.caja?.foco(); }, 30);
  }

  function _pintarVista() {
    const v = S.main && $('.agv', S.main);
    if (!v || !S.det) return;
    v.dataset.vista = S.vista;
    v.querySelectorAll('.agv-vistas button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.v === S.vista)));
    if (S.vista === 'pc') PC()?.montar($('.agv-pc', v), S.det); else PC()?.desmontar();
    CH().alFinal();
  }
  function _verVista(x) {
    if (S.vista === x) return;
    const venia = S.vista;
    S.vista = x === 'pc' ? 'pc' : 'chat';
    if (venia === 'ajustes') { _dejarAjustes(); _pintarMain(); _titulo(); } else _pintarVista();
  }

  // The state, once: the header's mark and its tint.
  function _pintarEstado() {
    const v = S.main && $('.agv', S.main);
    if (!v || !S.det) return;
    const e = P.estado(S.det);
    v.dataset.estado = e;
    const h = e === 'espera' ? esc(t('Te espera')) : e === 'trabajando' ? `<span class="spinner" aria-label="${esc(t('Trabajando'))}"></span>` : '';
    const el = $('.agv-est', v);
    if (el.dataset.h !== h) { el.dataset.h = h; el.innerHTML = h; }
    S.caja?.estado({ trabajando: _trabajando() });
    _pintarPregunta();
    PC()?.pintar(S.det);
  }
  const _trabajando = () => !!(S.det && (S.det.turno || S.det.estado_vivo === 'trabajando' || S.det.estado_vivo === 'esperando'));

  // ── The entry box ───────────────────────────────────────────────
  const MAX_ADJUNTO = 200 * 1024;
  function _montarCaja(a) {
    S.caja = global.JarvisComposer.crear($('.agv-pie', S.main), {
      lugar: `agente.${a.id}`,
      placeholder: fill(t('Escribile a {x}'), { x: a.nombre }),
      etiqueta: fill(t('Escribile a {x}'), { x: a.nombre }),
      controles: [{ id: 'modelo', etiqueta: t('Modelo'), valor: MOD().etiqueta(a), abrir: (b) => MOD().menu(b, a, async (m) => {
        const r = await _patch(m.cli !== a.cli ? { cli: m.cli, modelo: m.modelo } : { modelo: m.modelo });
        if (r) S.caja?.control('modelo', { valor: MOD().etiqueta(r) });
      }) }],
      enviar: ({ texto, adjuntos }) => _enviar(texto, adjuntos),
      frenar: _parar,
      adjuntar: async (file) => {
        if (file.size > MAX_ADJUNTO) throw new Error(t('Es muy grande: entran archivos de texto de hasta 200 KB'));
        const s = await file.text();
        if (s.includes('\u0000')) throw new Error(t('Sólo se pueden adjuntar archivos de texto'));
        return { contenido: s };
      },
      historial: () => (a.mensajes || []).filter((m) => m.rol === 'yo' && !(m.meta || {}).de).map((m) => m.texto),
      mic: true,
    });
  }

  async function _enviar(texto, adjuntos) {
    const a = S.det;
    if (!a) return false;
    const partes = [texto].concat((adjuntos || []).map((x) => `${x.nombre}:\n\`\`\`\n${x.contenido.replace(/```/g, "'''")}\n\`\`\``));
    await _api(`/api/bots/${a.id}/mensajes`, { method: 'POST', body: { texto: partes.filter(Boolean).join('\n\n') } });
    return true;
  }
  function _parar() { if (S.det) _api(`/api/bots/${S.det.id}/parar`, { method: 'POST' }).catch(_falla); }

  // An approval takes the place of the text, in the chat and in front of its screen alike.
  function _pintarPregunta() {
    const a = S.det, ap = a && (a.aprobaciones || [])[0];
    if (!S.caja || (ap ? ap.id : null) === S.pregunta) return;
    S.pregunta = ap ? ap.id : null;
    if (!ap) { S.caja.preguntar(null); return; }
    S.caja.preguntar({ ...P.pregunta(ap, Date.now(), t), enlace: { texto: t('Parar'), alHacer: _parar },
      responder: (valor, texto) => _api(`/api/bots/${a.id}/aprobaciones/${ap.id}`, { method: 'POST',
        body: valor === 'decir' ? { decision: 'denegar', motivo: texto } : { decision: valor } }).catch(_falla) });
  }

  // What waits for its turn.
  function _pintarCola() {
    const el = S.main && $('.agv-cola', S.main);
    if (!el || !S.det) return;
    el.innerHTML = (S.det.cola || []).map((m) => `<div class="row agv-cola-it"><span class="row__meta">${esc(t('Después'))}</span><span class="row__title" data-i18n-skip>${esc(P.textoCola(m, t))}</span>
      <button class="btn btn--ghost btn--sm" type="button" data-a="cola-ya" data-mid="${m.id}" data-tip="${esc(t('Corta lo que está haciendo'))}">${esc(t('Enviar ahora'))}</button>
      <button class="btn-icon btn-icon--sm" type="button" data-a="cola-x" data-mid="${m.id}" data-tip="${esc(t('Quitar'))}" aria-label="${esc(t('Quitar'))}">${ic('x', 14)}</button></div>`).join('');
  }

  function _htmlBienvenida() {
    return `<div class="empty-state"><p class="empty-state__title">${esc(t('Todavía no hay agentes'))}</p>
      <p class="empty-state__desc">${esc(t('Un agente se ocupa de una cosa por vos: revisa, avisa, investiga. Trabaja en su propia computadora, aparte de la tuya, y la podés mirar en vivo.'))}</p>
      <div class="empty-state__actions"><button class="btn btn--primary" type="button" data-a="nuevo">${esc(t('Crear un agente'))}</button></div></div>`;
  }

  // ── Panel: what the agent has ───────────────────────────────────
  const _seccion = (titulo, accion, cuerpo) => `<section class="agd-sec"><header class="head"><h3 class="head__title">${esc(titulo)}</h3><span class="head__actions">${accion || ''}</span></header>${cuerpo}</section>`;

  function _pintarPanel() {
    const el = S.dock;
    if (!el) return;
    const a = S.det;
    if (!a) { el.innerHTML = ''; return; }
    const caja = $('#agd-mem-in', el);
    const escrito = caja ? { v: caja.value, foco: document.activeElement === caja } : null;
    const scroll = el.scrollTop;
    el.innerHTML = _seccion(t('Automatizaciones'),
      `<button class="btn-icon btn-icon--sm" type="button" data-a="rut-nueva" aria-label="${esc(t('Nueva automatización'))}" data-tip="${esc(t('Nueva automatización'))}">${ic('plus')}</button>`, RUT()?.htmlFilas(a) || '')
      + _seccion(t('Computadora'), '', _htmlCompu(a)) + _seccion(t('Lo que recuerda'), '', _htmlMemoria(a));
    el.scrollTop = scroll;
    if (escrito) { const n = $('#agd-mem-in', el); n.value = escrito.v; if (escrito.foco) n.focus(); }
  }
  let _debPanel = null;
  function _panelPronto() { clearTimeout(_debPanel); _debPanel = setTimeout(_pintarPanel, 200); }

  function _htmlCompu(a) {
    const pc = PC()?.datos(a.id) || {}, c = a.computadora || {};
    const sitio = pc.navegador?.abierto && !/\.jarvis\//.test(pc.navegador.url || '') ? P.host(pc.navegador.url) : '';
    const que = pc.partes?.computadora === false ? t('Desactivada en Ajustes → Agentes')
      : c.control === 'persona' ? t('La manejás vos') : c.prendida ? (sitio || t('Prendida')) : t('Se prende sola cuando la necesita');
    return `<button class="row agd-fila" type="button" data-a="vista" data-v="pc">${ic('monitor')}<span class="row__title" data-i18n-skip>${esc(que)}</span><span class="link">${esc(t('Ver'))}</span></button>
      <div class="agd-dato"><span>${esc(t('Puede tocar'))}</span><span>${esc(P.queToca(a, t))}</span></div>
      <div class="agd-dato"><span>${esc(t('Trabaja en'))}</span><span class="mono" data-i18n-skip>${esc(a.proyecto || P.rutaCorta(a.directorio))}</span></div>`;
  }

  function _htmlMemoria(a) {
    return (a.memoria || []).map((m) => `<div class="agd-mem"><span data-i18n-skip>${esc(m.texto)}</span>
        <button class="btn-icon btn-icon--sm" type="button" data-a="mem-x" data-mid="${esc(m.id)}" aria-label="${esc(t('Olvidar'))}" data-tip="${esc(t('Olvidar'))}">${ic('x', 14)}</button></div>`).join('')
      + `<div class="agd-mem-n"><span class="input-wrap"><input class="input input--sm" id="agd-mem-in" maxlength="500" placeholder="${esc(t('Agregá un dato que deba saber'))}" aria-label="${esc(t('Agregá un dato que deba saber'))}"><span class="kbd">Enter</span></span></div>`;
  }

  async function _agregarMemoria() {
    const inp = $('#agd-mem-in', S.dock), det = S.det;
    const texto = inp?.value.trim();
    if (!texto || !det) return;
    inp.value = '';
    try { det.memoria = (await _api(`/api/bots/${det.id}/memoria`, { method: 'POST', body: { texto } })).memoria; _pintarPanel(); }
    catch (e) { inp.value = texto; _falla(e); }
  }

  // ── Changing the agent ──────────────────────────────────────────
  async function _patch(cambios) {
    const a = S.det;
    if (!a) return null;
    try {
      const nuevo = await _api(`/api/bots/${a.id}`, { method: 'PATCH', body: cambios });
      Object.assign(a, nuevo);
      Object.assign(_ag(a.id) || {}, nuevo);
      _avisarShell('agente', a.id);
      _pintarPanel();
      return nuevo;
    } catch (e) { _falla(e); return null; }
  }
  function _verAjustes() { S.vista = 'ajustes'; _pintarMain(); }
  /** Leaving a field saves it: whoever takes the settings away leaves it first. */
  function _dejarAjustes() {
    if (S.vista === 'ajustes' && S.main?.contains(document.activeElement)) document.activeElement.blur();
  }

  function _menu(btn) {
    const a = S.det;
    const on = !!(a.computadora || {}).prendida;
    UI().menu(btn, [
      { label: t('Ajustes'), icon: 'settings', onSelect: _verAjustes },
      { label: t('Qué hizo en su computadora'), icon: 'history', onSelect: () => PC().recibos(a) },
      { label: t('Tareas que les pasó a terminales'), icon: 'terminal', onSelect: () => PC().delegaciones(a) },
      ...(on ? [{ label: t('Apagar la computadora'), icon: 'plug', onSelect: () => _api(`/api/bots/${a.id}/computadora`, { method: 'POST', body: { accion: 'apagar' } }).then(() => _compuPrendida(a.id, false), _falla) }] : []),
      '-',
      { label: t('Borrar la conversación'), icon: 'trash', onSelect: _borrarChat },
      { label: t('Eliminar agente'), icon: 'trash', danger: true, onSelect: _eliminar },
    ], { lado: 'bottom', alinear: 'end' });
  }
  async function _borrarChat() {
    const a = S.det;
    if (!(await global.confirmar(t('El agente empieza una conversación nueva. Lo que recuerda queda.'), { titulo: t('¿Borrar la conversación?'), confirmText: t('Borrar'), peligro: true }))) return;
    try { await _api(`/api/bots/${a.id}/chat`, { method: 'DELETE' }); } catch (e) { _falla(e); return; }
    await seleccionar(a.id);
  }
  async function _eliminar() {
    const a = S.det;
    if (!(await global.confirmar(t('Se borran el agente, su conversación, lo que recuerda y su computadora. Su carpeta queda en tu disco.'), { titulo: fill(t('¿Eliminar a {x}?'), { x: a.nombre }), confirmText: t('Eliminar'), peligro: true }))) return;
    try { await _api(`/api/bots/${a.id}`, { method: 'DELETE' }); } catch (e) { _falla(e); return; }
    S.sel = null;
    await refrescarLista();
    const sig = P.enOrden(S.agentes)[0];
    if (sig) _irA(sig.id); else await seleccionar(null);
  }

  // The terminal it handed a task to.
  async function _irATerminal(pid, tid) {
    await SHELL()?.abrirProyecto?.(Number(pid));
    global.JarvisIrATerminal?.(pid, tid);
  }

  // ── Clicks ──────────────────────────────────────────────────────
  async function _onClick(e) {
    const b = e.target.closest('[data-a]');
    if (!b || b.type === 'checkbox') return;
    const a = b.dataset.a, det = S.det;
    if (/^(rut-|correo-|silenciar$)/.test(a)) { RUT()?.accion(b, det); return; }
    const cola = (metodo, resto) => _api(`/api/bots/${det.id}/cola/${b.dataset.mid}${resto || ''}`, { method: metodo }).catch(() => {});
    switch (a) {
      case 'vista': _verVista(b.dataset.v); break;
      case 'menu': _menu(b); break;
      case 'nuevo': AJ().nuevo(); break;
      case 'volver': _verVista('chat'); break;
      case 'sel': _irA(Number(b.dataset.id)); break;
      case 'devolver-control': _api(`/api/bots/${det.id}/control`, { method: 'POST', body: { accion: 'devolver' } }).catch(_falla); break;
      case 'copiar': try { await navigator.clipboard.writeText(b.dataset.v); _toast(t('Copiado.'), 'success', 2000); } catch (_) {} break;
      case 'recibo': PC()?.recibo(det.id, b.dataset.turno); break;
      case 'cuentas': global.JarvisSettings?.open?.('cuentas'); break;
      case 'instalar': global.JarvisCliInstalar?.instalar?.(b.dataset.v || 'claude'); break;
      case 'cola-x': cola('DELETE'); break;
      case 'cola-ya': cola('POST', '/ya'); break;
      case 'mem-x':
        try { det.memoria = (await _api(`/api/bots/${det.id}/memoria/${encodeURIComponent(b.dataset.mid)}`, { method: 'DELETE' })).memoria; _pintarPanel(); } catch (err) { _falla(err); }
        break;
      // What the server's notices offer in the chat
      case 'resumir': _enviar(fill(t('Resumime los correos nuevos de «{x}».'), { x: b.dataset.rutina || '' })).catch(_falla); break;
      case 'abrir-url': if (/^https?:\/\//i.test(b.dataset.url || '')) global.open(b.dataset.url, '_blank', 'noopener,noreferrer'); break;
      case 'acc-tomar':
        try { await _api(`/api/bots/${det.id}/control`, { method: 'POST', body: { accion: 'tomar' } }); } catch (err) { _falla(err); }
        _verVista('pc');
        break;
      case 'acc-dialogo': PC()?.dialogoPagina(det.id, b.dataset.v); break;
      case 'deleg-ir': _irATerminal(b.dataset.pid, b.dataset.tid); break;
      default: break;
    }
  }

  // «/» writes to the agent; Esc leaves its settings.
  function _onKeyDoc(e) {
    if (!S.abierto || !S.det || !S.main || S.main.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('.dialog-scrim:not([hidden]), .menu, .popover')) return;
    const f = document.activeElement;
    if (e.key === 'Escape' && S.vista === 'ajustes') { e.preventDefault(); _verVista('chat'); return; }
    if (e.key === '/' && _enAgente() && !(f && (/INPUT|TEXTAREA|SELECT/.test(f.tagName) || f.isContentEditable))) { e.preventDefault(); S.caja?.foco(); }
  }

  // ── Server events ───────────────────────────────────────────────
  let _debLista = null;
  function _listaPronto() { clearTimeout(_debLista); _debLista = setTimeout(refrescarLista, 250); }
  const _viendo = (id) => S.abierto && S.sel === Number(id) && _enAgente() && document.visibilityState !== 'hidden';
  function _avisar(id, texto, tipo, dur) {
    const a = _ag(id);
    if (a && !_viendo(id)) _toast(`${a.nombre}: ${texto}`, tipo || 'info', dur || 6000, { accion: { texto: t('Ver'), alHacer: () => _irA(id) } });
  }
  function _reemplazar(det, m) {
    const ms = det.mensajes || (det.mensajes = []);
    const i = ms.findIndex((x) => x.id === m.id);
    if (i >= 0) ms[i] = m; else ms.push(m);
  }
  function _compuPrendida(id, prendida) {
    if (!S.det || S.det.id !== id) return;
    S.det.computadora = { ...S.det.computadora, prendida };
    PC().cargar(id).then(_panelPronto);
  }

  function evento(d) {
    if (!d || !TIPOS_WS.has(d.type)) return false;
    const id = d.agente_id, fila = _ag(id);
    const det = S.det && S.det.id === id ? S.det : null;
    const chat = det && S.abierto && _enAgente();
    switch (d.type) {
      case 'agente_turno':
        if (!det) break;
        det.turno = d.turno;
        if (chat) { CH().vivo(); PC()?.pintar(det); }
        if (!det.computadora?.prendida && (d.turno?.pasos || []).some((p) => p.tipo === 'navegador' || p.tipo === 'escritorio')) _compuPrendida(id, true);
        break;
      case 'agente_mensaje': {
        const m = d.mensaje || {}, me = m.meta || {};
        if (det) {
          _reemplazar(det, m);
          if (chat) { CH().pintar(m.rol === 'yo'); if (m.rol !== 'yo' && m.rol !== 'rutina') { if (fila) fila.no_leidos = 1; _marcarLeido(id); } }
        }
        if (m.rol === 'agente' || (m.rol === 'aviso' && me.tipo === 'delegacion')) {
          _avisar(id, me.error || P.plano(m.texto) || t('terminó'), m.estado === 'error' ? 'warning' : 'info');
        }
        _listaPronto();
        break;
      }
      case 'agente_mensaje_actualizado':
        if (det) { _reemplazar(det, d.mensaje || {}); if (chat) CH().pintar(); }
        break;
      case 'agente_accion_necesaria':
        for (const a of [fila, det]) if (a) a.necesita = (a.necesita | 0) + 1;
        if (det) _pintarEstado();
        _avisarShell('necesita', id);
        _avisar(id, d.texto || t('Acción necesaria'), 'warning', 10000);
        break;
      case 'agente_accion_resuelta':
        for (const a of [fila, det]) if (a) a.necesita = Math.max(0, (a.necesita | 0) - 1);
        if (det) _pintarEstado();
        _avisarShell('necesita', id);
        break;
      case 'agente_recibo': {
        const m = det && (det.mensajes || []).find((x) => x.id === d.mensaje_id);
        if (m) { m.meta = { ...m.meta, recibo: d.turno, recibo_acciones: d.acciones }; if (chat) CH().pintar(); }
        break;
      }
      case 'agente_estado': {
        const antes = fila && fila.espera_control;
        if (det && d.estado === 'trabajando' && det.estado_vivo !== 'trabajando') det._desde = Date.now() / 1000;
        for (const a of [fila, det]) if (a) { a.estado_vivo = d.estado; a.espera_control = d.control || null; }
        if (det) { if (chat) CH().vivo(); _pintarEstado(); }
        if (d.control && d.control !== antes) _avisar(id, P.esperaControl(d.control, t), 'warning', 10000);
        _listaPronto();
        break;
      }
      case 'agente_aprobacion':
        for (const a of [fila, det]) if (a) P.nuevaAprobacion(a, d.aprobacion);
        if (det) { if (chat) CH().vivo(); _pintarEstado(); }
        _avisarShell('necesita', id);
        _avisar(id, P.quiere(d.aprobacion, t), 'warning', 10000);
        _listaPronto();
        break;
      case 'agente_aprobacion_fin':
        for (const a of [fila, det]) if (a) P.finAprobacion(a, d.id);
        if (det) { if (chat) CH().vivo(); _pintarEstado(); }
        _avisarShell('necesita', id);
        _listaPronto();
        break;
      case 'agente_cola':
        if (!det) break;
        det.cola = d.cola || [];
        {
          const quitados = new Set([].concat(d.quitado != null ? [d.quitado] : [], d.quitados || []));
          if (quitados.size) {
            // Stop hands back what the person wrote and never ran.
            const propios = (det.mensajes || []).filter((m) => quitados.has(m.id) && m.rol === 'yo' && !(m.meta || {}).de);
            det.mensajes = (det.mensajes || []).filter((m) => !quitados.has(m.id));
            if (d.devolver && propios.length && S.caja) S.caja.poner([S.caja.texto().trim(), ...propios.map((m) => m.texto)].filter(Boolean).join('\n\n'));
          }
        }
        if (chat) { _pintarCola(); CH().pintar(); }
        break;
      case 'agente_memoria':
        if (det) _api(`/api/bots/${id}`).then((x) => { det.memoria = x.memoria; _pintarPanel(); }).catch(() => {});
        break;
      case 'agente_control':
        if (det) { det.computadora = { ...det.computadora, control: d.quien }; _panelPronto(); }
        break;
      case 'computadora_partes':
        PC()?.olvidar();
        if (S.det) PC()?.cargar(S.det.id).then(_panelPronto);
        break;
      case 'rutinas_cambio':
      case 'rutina_ejecucion':
      case 'conexion_estado':
        RUT()?.evento(d).then((cambio) => { if (cambio && S.det) { _pintarPanel(); if (_enAgente()) CH().pintar(); } });
        break;
      case 'agente_vigilancia':
        if (d.accion !== 'avisar') break;
        _avisar(id, d.tipo === 'pagina' ? fill(t('Cambió la página de «{x}»'), { x: d.rutina || '' })
          : (d.n | 0) === 1 ? t('1 correo nuevo') : fill(t('{n} correos nuevos'), { n: d.n | 0 }), 'info', 8000);
        _sonar();
        break;
      case 'agentes_lista': _listaPronto(); break;
      default: break;
    }
    return true;
  }

  // The sound of a watch that found something (Settings → Avisos decides if it plays).
  function _sonar() {
    const so = global.JarvisSonido;
    if (!so?.probar || (so.get && !so.get())) return;
    if (global.JarvisSonidoFin?.plan && !global.JarvisSonidoFin.plan('VIGILANCIA', {})) return;
    try { so.probar('VIGILANCIA'); } catch (_) {}
  }

  function init() {
    if (S.iniciado) return;
    S.iniciado = true;
    document.addEventListener('keydown', _onKeyDoc);
    const ctx = {
      api: _api, t, toast: _toast, falla: _falla, det: () => S.det, agentes: () => S.agentes, irA: _irA, patch: _patch,
      opciones: async () => { if (!S.opciones) { try { S.opciones = await _api('/api/bots/opciones'); } catch (_) {} } return S.opciones || {}; },
      refrescarLista, repintar: () => { _pintarPanel(); if (_enAgente()) CH().pintar(); },
      computadora: _compuPrendida, irTerminal: _irATerminal, PAGINA_CHAT,
      verMensaje: (mid) => { _verVista('chat'); CH().irAMensaje(mid); },
    };
    for (const m of [CH(), RUT(), PC(), AJ(), MOD()]) m?.init(ctx);
    refrescarLista();
  }

  global.JarvisAgentes = {
    init, montar, abrir, cerrar, nuevo: () => { init(); AJ().nuevo(); }, evento, refrescarLista,
    estaAbierto: () => S.abierto,
    actual: () => S.sel,
    agentes: () => S.agentes.slice(),
    /** Its text field, for dictation (null in the settings). */
    caja: () => (S.caja && S.main && !S.main.hidden ? S.caja.el.querySelector('textarea') : null),
    TIPOS_WS,
  };
})(typeof window !== 'undefined' ? window : globalThis);
