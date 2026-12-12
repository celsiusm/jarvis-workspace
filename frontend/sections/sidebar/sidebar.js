// JARVIS — window.JarvisSidebar: the permanent left sidebar (redesign 2026-12,
// spec §8.1 + §9). The PROJECT rows are painted by workspace.js (renderSidebar);
// everything else lives here:
//   · header: the brand menu (settings, shortcuts, updates), search (palette),
//     compose («Nueva terminal»: the terminal picker);
//   · nav: Bandeja (terminals AND persistent agents that need you) · Revisar
//     cambios · Actividad — Bandeja/Actividad open a popover next to the row;
//   · the live terminals nested under each expanded project (.sb-terms);
//   · the «Agentes» section: persistent agents from GET /api/bots (avatar,
//     name, one-line preview, needs-you dot / spinner / unread count); a row
//     opens the agent in the main column (JarvisShell.abrirAgente);
//   · the footer: active account + 5 h ring (usage popover) and settings.
// Data: GET /api/agentes (4 s + debounced on WS agent events) — the ONE level
// poll of the workspace: it also feeds the shell's card titles, working state,
// project rings and counts (event `jw-agentes-vivos`) · /api/bots (WS + 30 s) ·
// /api/projects/{id}/review/conteo (10 s) · /api/cuentas(+/uso) (5 min, on WS
// account events and when the account popover opens) · /api/actividad (8 s,
// only while open). Pure logic: sidebar-pure.js (Node tests).
(function (global) {
  'use strict';
  if (typeof document === 'undefined') return;
  const P = global.JarvisSidebarPure;
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (id) => document.getElementById(id);
  const ico = (n, s = 16) => (global.icon ? global.icon(n, s) : '');
  const ahora = () => Date.now() / 1000;
  const LS_VISTOS = 'jarvis.bandeja.vistos';
  const LS_FILTRO = 'jarvis.actividad.filtro';
  const LS_PLEGADAS = 'jarvis.sb.plegadas';
  const LS_EXPANDIDOS = 'jarvis.sb.expandidos';
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || '');
  const kb = (s) => (isMac ? s.replace(/Ctrl /g, '⌘') : s);


  // ── State ─────────────────────────────────────────────────────────
  let _agentes = [];            // GET /api/agentes (live terminals of every project)
  let _bots = [];               // GET /api/bots (fallback until the agents module has its list)
  let _botActivo = null;        // agent open in the main column
  let _estadoCuentas = null;
  let _usos = {};
  let _actividad = [];
  let _atencionRaw = {};
  let _review = { git: false, n: 0 };
  let _fly = null;              // { cual, pop, nodo }
  let _cuentaPop = null;
  let _filtro = _leer(LS_FILTRO, 'todo');
  let _vistos = _leer(LS_VISTOS, {});
  let _plegadas = _leer(LS_PLEGADAS, {});
  let _expandidos = _leer(LS_EXPANDIDOS, {});
  let _iniciado = false;

  function _leer(k, def) { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? def : v; } catch { return def; } }
  function _guardar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin storage */ } }
  const _pid = () => global.JarvisShell?.proyecto?.() ?? new URLSearchParams(location.search).get('id');
  const _plan = (p) => global.JarvisUsoCuentas?.nombrePlan?.(p) || p || '';

  // ── Fetch ─────────────────────────────────────────────────────────
  async function _json(url, opts) {
    const r = await fetch(url, opts);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  let _agP = null;
  function refrescar() {
    if (_agP) return _agP;
    _agP = _json('/api/agentes')
      .then((d) => {
        _agentes = Array.isArray(d) ? d : (d && Array.isArray(d.agentes) ? d.agentes : []);
        _pintarTodo();
        // The shell paints card titles, working state, rings and counts from
        // this same answer (no polls of its own any more).
        global.dispatchEvent(new CustomEvent('jw-agentes-vivos', { detail: { agentes: _agentes } }));
      })
      .catch(() => {})
      .finally(() => { _agP = null; });
    return _agP;
  }
  // Persistent agents: the agents module owns the list (decorated with
  // `necesita`, `aviso`, `proxima_rutina`) and fires `jw-agentes` on every
  // change; /api/bots is only the fallback before it has loaded.
  function _listaBots() {
    const m = global.JarvisAgentes?.agentes?.();
    return (Array.isArray(m) && m.length) ? m : _bots;
  }
  function _repintarBots() {
    _pintarBots(); _pintarBadges();
    if (_fly?.cual === 'bandeja') _pintarFly();
    global.JarvisShell?.refrescarCrumb?.();
  }
  let _botP = null;
  function refrescarBots() {
    if (_botP) return _botP;
    _botP = _json('/api/bots')
      .then((d) => { _bots = (d && Array.isArray(d.agentes)) ? d.agentes : []; _repintarBots(); })
      .catch(() => {})
      .finally(() => { _botP = null; });
    return _botP;
  }
  let _botDeb = 0;
  function _alCambiarBots() { clearTimeout(_botDeb); _botDeb = setTimeout(_repintarBots, 60); }
  function refrescarReview() {
    const pid = _pid();
    if (!pid) return;
    _json(`/api/projects/${encodeURIComponent(pid)}/review/conteo`)
      .then((d) => { _review = d || { git: false, n: 0 }; _pintarBadges(); })
      .catch(() => {});
  }
  function refrescarCuentas(forzar) {
    return Promise.all([
      _json('/api/cuentas').catch(() => null),
      _json('/api/cuentas/uso' + (forzar ? '?refrescar=1' : '')).catch(() => null),
    ]).then(([e, u]) => {
      if (e) _estadoCuentas = e;
      if (u && u.cuentas) _usos = u.cuentas;
      _pintarPie();
      if (_cuentaPop) _pintarPop(_cuentaPop.nodo);
    });
  }
  function _cargarActividad(forzar) {
    return _json('/api/actividad?n=150' + (forzar ? '&refrescar=1' : ''))
      .then((d) => { _actividad = (d && d.items) || []; if (_fly?.cual === 'actividad') _pintarFly(); })
      .catch(() => {});
  }

  // ── Nav badges ────────────────────────────────────────────────────
  function _badge(el, n) {
    if (!el) return;
    el.hidden = !n;
    el.textContent = n > 99 ? '99+' : String(n || '');
  }
  function _pintarBadges() {
    _badge($('sb2-n-bandeja'), P.contarAtencion(_agentes, _vistos) + P.bandejaBots(_listaBots()).length);
    _badge($('sb2-n-review'), _review && _review.git ? (_review.n | 0) : 0);
  }

  // ── Nested terminals under the expanded projects ─────────────────
  function expandido(pid) {
    const k = String(pid);
    if (k in _expandidos) return !!_expandidos[k];
    return k === String(_pid());
  }
  function alternarExpandido(pid) {
    _expandidos[String(pid)] = !expandido(pid);
    _guardar(LS_EXPANDIDOS, _expandidos);
    pintarTerminales();
  }
  function _logo(tipo) { return global.cliLogo ? global.cliLogo(tipo, 14) : ''; }
  function pintarTerminales() {
    const activa = document.querySelector('.terminal-card.activa')?.id?.replace('terminal-card-', '');
    const actual = String(_pid());
    document.querySelectorAll('#sidebar-nav .sb-row').forEach((row) => {
      const pid = row.dataset.id;
      const lista = P.terminalesDe(_agentes, pid, t);
      const abierto = expandido(pid) && lista.length > 0;
      row.classList.toggle('tiene-terms', lista.length > 0);
      row.setAttribute('aria-expanded', String(abierto));
      const cont = row.nextElementSibling && row.nextElementSibling.classList.contains('sb-terms') ? row.nextElementSibling : null;
      if (!cont) return;
      cont.hidden = !abierto;
      if (!abierto) { if (cont.innerHTML) cont.innerHTML = ''; return; }
      const html = lista.map((x) => {
        // the open project: the card's live title wins (it updates faster than the poll)
        const vivo = pid === actual ? document.getElementById(`name-${x.id}`)?.textContent?.trim() : '';
        const linea = vivo && vivo !== x.nombre ? vivo : (x.titulo || x.nombre);
        return `<button class="sb-term${pid === actual && String(x.id) === activa ? ' activa' : ''}" type="button" data-pid="${esc(pid)}" data-tid="${esc(x.id)}"
          data-tip="${esc(x.nombre + (x.linea && x.linea !== x.nombre ? ' — ' + x.linea : ''))}" data-tip-side="right">
          <span class="sb-term-logo" aria-hidden="true">${_logo(x.tipo)}</span>
          <span class="sb-term-t">${esc(linea)}</span>
          <span class="sb-dot${x.punto ? ' ' + x.punto : ''}" aria-hidden="true"></span></button>`;
      }).join('');
      if (cont.dataset.html !== html) { cont.innerHTML = html; cont.dataset.html = html; }
    });
  }

  // ── «Agentes» section ─────────────────────────────────────────────
  function _avatar(b, size) {
    const AV = global.JarvisAgentesAvatar;
    if (AV && typeof AV.svg === 'function') {
      try {
        const animo = global.JarvisAgentesPure?.animo?.(b) || 'idle';
        return AV.svg(b, { size, animo, quieto: true });
      } catch (_) { /* avatar roto: inicial */ }
    }
    return `<span class="sb-ag-ini">${esc(P.inicial(b.nombre))}</span>`;
  }
  function _previa(b) {
    const AP = global.JarvisAgentesPure;
    if (AP?.previa) { try { return AP.previa(b, t); } catch (_) { /* sin previa */ } }
    return (b.ultimo && b.ultimo.texto) || '';
  }
  function _hora(b) {
    const AP = global.JarvisAgentesPure;
    try { return AP?.hora ? AP.hora((b.ultimo && b.ultimo.ts) || '') : ''; } catch (_) { return ''; }
  }
  // Right side of the row, from the agents module's own chipFila (no duplicate
  // logic): aprobar → needs-you dot · puntos → spinner · nuevo → count · hora.
  const _CHIP = { aprobar: 'espera', puntos: 'trabajando', nuevo: 'nuevo', hora: 'hora' };
  function _lado(b) {
    const AP = global.JarvisAgentesPure;
    if (AP?.chipFila) {
      try {
        const c = AP.chipFila(b);
        const tipo = _CHIP[c.tipo] || '';
        if (tipo === 'hora' && AP.animo?.(b) === 'aviso') return { tipo: 'aviso', texto: '' };
        return { tipo: tipo === 'hora' && !c.texto ? '' : tipo, texto: c.texto || '' };
      } catch (_) { /* fall through */ }
    }
    return P.ladoBot(b, _hora(b));
  }
  function _pintarBots() {
    const box = $('sb-agentes');
    if (!box) return;
    const lista = P.ordenarBots(_listaBots());
    if (!lista.length) {
      box.innerHTML = `<div class="sb-vacio">${esc(t('Agentes que trabajan por vos, con su propia memoria.'))} <a class="link" data-sb="nuevo-bot">${esc(t('Crear uno'))}</a></div>`;
      return;
    }
    const html = lista.map((b) => {
      const lado = _lado(b);
      const der = lado.tipo === 'espera' ? `<span class="dot dot--work" aria-label="${esc(t('Te espera'))}"></span>`
        : lado.tipo === 'aviso' ? `<span class="dot dot--accent" aria-label="${esc(t('Aviso nuevo'))}"></span>`
        : lado.tipo === 'trabajando' ? '<span class="spinner" aria-hidden="true"></span>'
        : lado.tipo === 'nuevo' ? `<span class="badge">${esc(lado.texto)}</span>`
        : lado.tipo === 'hora' ? `<span class="sb-ag-h">${esc(lado.texto)}</span>` : '';
      const clases = ['sb-ag', String(b.id) === String(_botActivo) ? 'activo' : '', lado.tipo === 'espera' ? 'espera' : '', lado.tipo === 'nuevo' ? 'nuevo' : ''].filter(Boolean).join(' ');
      return `<button class="${clases}" type="button" data-bot="${esc(b.id)}" data-tip="${esc(b.nombre)}" data-tip-side="right">
        <span class="sb-ag-av" aria-hidden="true">${_avatar(b, 22)}</span>
        <span class="sb-ag-tx"><span class="sb-ag-n">${esc(b.nombre)}</span><span class="sb-ag-p">${esc(_previa(b))}</span></span>
        <span class="sb-ag-der">${der}</span></button>`;
    }).join('');
    if (box.dataset.html !== html) { box.innerHTML = html; box.dataset.html = html; }
  }
  function marcarAgente(id) {
    _botActivo = id == null ? null : String(id);
    document.querySelectorAll('#sb-agentes .sb-ag').forEach((r) => r.classList.toggle('activo', r.dataset.bot === _botActivo));
  }
  function enfocarAgentes() {
    const sec = $('sb-sec-agentes');
    if (!sec) return;
    if (_plegadas.agentes) _plegar('agentes', false);
    sec.scrollIntoView({ block: 'nearest' });
    (sec.querySelector('.sb-ag') || sec.querySelector('.sb-sh-t'))?.focus?.();
  }

  // ── Section folding ──────────────────────────────────────────────
  function _plegar(cual, plegada) {
    _plegadas[cual] = !!plegada;
    _guardar(LS_PLEGADAS, _plegadas);
    _aplicarPlegado();
  }
  function _aplicarPlegado() {
    document.querySelectorAll('.sb-sh-t[data-plegar]').forEach((b) => {
      const p = !!_plegadas[b.dataset.plegar];
      b.setAttribute('aria-expanded', String(!p));
      const sec = b.closest('.sb-sec');
      if (sec) sec.toggleAttribute('data-plegada', p);
    });
  }

  // ── Footer: account + 5 h ring ───────────────────────────────────
  function _cuentas() { return P.cuentasPlanas(_estadoCuentas); }
  function _tiposEnUso() {
    const pid = String(_pid());
    const tipos = new Set(_agentes.filter((a) => String(a.project_id) === pid).map((a) => a.tipo_ia));
    tipos.delete('manual');
    return [...tipos];
  }
  function _anillo(pct) {
    const c = 2 * Math.PI * 5.5;
    const v = Math.max(0, Math.min(100, pct)) / 100 * c;
    return `<svg class="sb2-ring5 ${P.claseAnillo(pct)}" viewBox="0 0 14 14" aria-hidden="true"><circle class="trk" cx="7" cy="7" r="5.5"/>` +
      `<circle class="val" cx="7" cy="7" r="5.5" stroke-dasharray="${v.toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 7 7)"/></svg>`;
  }
  function _pintarPie() {
    const b = $('sb2-cuenta');
    if (!b) return;
    const r = P.resumenPie(_cuentas(), _usos);
    b.hidden = !r;
    if (!r) return;
    const v = P.ventanaPrincipal(r.uso);
    const pct = v ? Math.round(v.usado) : null;
    b.innerHTML = `<span class="sb2-av" aria-hidden="true">${esc(P.inicial(r.nombre))}</span>
      <span class="sb2-fn"><span data-i18n-skip>${esc(r.nombre)}</span>${r.plan ? `<span class="sb2-plan" data-i18n-skip> · ${esc(_plan(r.plan))}</span>` : ''}</span>
      ${pct != null ? _anillo(pct) : ''}`;
    const tip = pct != null ? `${P.etiquetaVentana(v, t)}: ${pct}% ${t('usado')}` : r.nombre;
    b.setAttribute('data-tip', tip);
    b.setAttribute('aria-label', tip);
  }
  function _barra(v) {
    const pct = Math.max(0, Math.min(100, Math.round(v.usado)));
    return `<div class="sbp-w"><span class="sbp-wl">${esc(P.etiquetaVentana(v, t))}</span>
      <span class="sbp-bar ${P.claseAnillo(pct)}"><i style="width:${pct}%"></i></span>
      <span class="sbp-wp">${pct}%</span></div>`;
  }
  function _pintarPop(nodo) {
    if (!nodo) return;
    const filas = P.usoWorkspace(_cuentas(), _usos, _tiposEnUso());
    const cuerpo = filas.length ? filas.map(({ cuenta, uso }) => {
      const vs = (uso && Array.isArray(uso.ventanas)) ? uso.ventanas.filter((v) => v.usado != null) : [];
      const estado = uso ? uso.estado : 'sin_datos';
      const nota = !vs.length ? `<p class="sbp-nota">${esc(t(estado === 'no_soportado' ? 'Este CLI no informa su uso'
        : estado === 'token_vencido' ? 'Sesión vencida — volvé a iniciar sesión' : 'Sin datos de uso'))}</p>` : '';
      return `<div class="sbp-c">
        <div class="sbp-ch">${_logo(cuenta.tipo)}<b data-i18n-skip>${esc(cuenta.label || cuenta.email || cuenta.tipo)}</b>${uso && uso.plan ? `<small data-i18n-skip>${esc(_plan(uso.plan))}</small>` : ''}</div>
        ${vs.map(_barra).join('')}${nota}</div>`;
    }).join('') : `<p class="sbp-nota">${esc(t('Este proyecto todavía no usa ninguna IA con cuenta.'))}</p>`;
    nodo.innerHTML = `<div class="sbp-h">${esc(t('Uso en este proyecto'))}</div>${cuerpo}
      <div class="sbp-acts">
        <button class="row" type="button" data-pop="cuentas">${ico('key')}<span class="row__title">${esc(t('Cambiar de cuenta'))}</span></button>
        <button class="row" type="button" data-pop="cuentas">${ico('chart')}<span class="row__title">${esc(t('Uso de todas las cuentas'))}</span></button>
      </div>`;
  }
  function _abrirCuenta() {
    const anchor = $('sb2-cuenta');
    if (!anchor || !global.ui?.popover) return;
    cerrar();
    const nodo = document.createElement('div');
    nodo.className = 'sbp';
    _pintarPop(nodo);
    nodo.addEventListener('click', (e) => {
      if (!e.target.closest('[data-pop]')) return;
      _cuentaPop?.pop.close();
      global.JarvisSettings?.open?.('cuentas');
    });
    const pop = global.ui.popover(anchor, nodo, { lado: 'top', alinear: 'start', pad: true,
      onClose: () => { _cuentaPop = null; } });
    if (!pop.el) return;
    _cuentaPop = { pop, nodo };
    refrescarCuentas(false);
  }

  // ── Bandeja / Actividad (popover beside the nav row) ─────────────
  function abrir(cual) {
    if (_fly && _fly.cual === cual) { cerrar(); return; }
    cerrar();
    const anchor = document.querySelector(`#sb2-nav [data-nav="${cual}"]`);
    if (!anchor || !global.ui?.popover) return;
    const nodo = document.createElement('div');
    nodo.className = 'sbf';
    nodo.setAttribute('aria-label', t(cual === 'bandeja' ? 'Bandeja' : 'Actividad'));
    nodo.addEventListener('click', _onFlyClick);
    nodo.addEventListener('keydown', (e) => {
      const inp = e.target.closest('.sbf-resp-in');
      if (inp && e.key === 'Enter' && inp.value.trim()) {
        e.preventDefault();
        _responder(inp.dataset.tid, { texto: inp.value.trim() }, inp.closest('.sbf-it'));
      }
    });
    _fly = { cual, nodo, pop: null };
    _pintarFly();
    const pop = global.ui.popover(anchor, nodo, { lado: 'right', alinear: 'start', offset: 8, foco: false,
      onClose: () => { if (_fly && _fly.nodo === nodo) _fly = null; anchor.classList.remove('on'); } });
    if (!pop.el) { _fly = null; return; }
    _fly.pop = pop;
    anchor.classList.add('on');
    if (cual === 'actividad') _cargarActividad(true);
    else { refrescar(); refrescarBots(); }
  }
  function cerrar() {
    if (_fly?.pop) _fly.pop.close(false);
    _fly = null;
  }

  function _cabecera(titulo, extra) {
    return `<div class="sbf-h"><b>${esc(t(titulo))}</b><span class="sbf-hx">${extra || ''}
      <button class="btn-icon btn-icon--sm" type="button" data-sbf="cerrar" aria-label="${esc(t('Cerrar'))}" data-tip="${esc(t('Cerrar'))}" data-tip-kbd="Esc">${ico('x', 14)}</button></span></div>`;
  }
  function _vacio(txt) { return `<div class="sbf-vacio">${esc(t(txt))}</div>`; }
  function _quien(a) {
    return `<span class="sbf-quien">${_logo(a.tipo_ia)}<b data-i18n-skip>${esc(a.nombre)}</b><span class="sbf-proy" data-i18n-skip>${esc(a.proyecto || '')}</span></span>`;
  }

  function _pintarFly() {
    if (!_fly) return;
    const n = _fly.nodo;
    const foco = document.activeElement && n.contains(document.activeElement) && document.activeElement.classList.contains('sbf-resp-in')
      ? { tid: document.activeElement.dataset.tid, val: document.activeElement.value } : null;
    n.innerHTML = _fly.cual === 'bandeja' ? _htmlBandeja() : _htmlActividad();
    if (foco) {   // the poll never eats what you were typing
      const inp = n.querySelector(`.sbf-resp-in[data-tid="${CSS.escape(foco.tid)}"]`);
      if (inp) { inp.value = foco.val; inp.focus(); }
    }
    _fly.pop?.reubicar?.();
  }

  function _htmlBandeja() {
    const items = P.bandeja(_agentes, _vistos, ahora());
    const bots = P.bandejaBots(_listaBots());
    const extra = items.length ? `<button class="btn btn--ghost btn--sm" type="button" data-sbf="visto-todo">${esc(t('Marcar todo como visto'))}</button>` : '';
    const htmlBots = bots.map((b) => `<div class="sbf-it espera">
        <div class="sbf-it-h"><span class="sbf-quien"><span class="sb-ag-av" aria-hidden="true">${_avatar(b, 16)}</span><b data-i18n-skip>${esc(b.nombre)}</b><span class="sbf-proy">${esc(t('Agente'))}</span></span></div>
        <p class="sbf-txt" data-i18n-skip>${esc(_previa(b))}</p>
        <div class="sbf-acts"><span class="sbf-sp"></span><button class="btn btn--sm" type="button" data-sbf="bot" data-bot="${esc(b.id)}">${esc(t('Abrir'))}</button></div>
      </div>`).join('');
    const htmlTerms = items.map((a) => {
      const m = P.motivoDe(a);
      const preg = m === 'espera' ? a.pregunta : null;
      const rapidas = P.respuestasRapidas(preg);
      const texto = preg && preg.pregunta ? preg.pregunta : P.textoProblema(a, t);
      const acciones = m === 'espera'
        ? `${rapidas.map((r) => `<button class="btn btn--sm" type="button" data-sbf="tecla" data-tid="${esc(a.id)}" data-tecla="${esc(r.tecla)}" data-i18n-skip>${esc(r.texto)}</button>`).join('')}
           ${P.aceptaTextoLibre(preg) ? `<span class="sbf-resp"><input class="input input--sm sbf-resp-in" data-tid="${esc(a.id)}" type="text" placeholder="${esc(t('Responder…'))}" autocomplete="off" spellcheck="false"></span>` : ''}`
        : (m === 'limite' ? `<button class="btn btn--sm" type="button" data-sbf="cuentas">${esc(t('Ver cuentas'))}</button>` : '');
      return `<div class="sbf-it ${m}" data-tid="${esc(a.id)}">
        <div class="sbf-it-h">${_quien(a)}<span class="sbf-t">${esc(P.hace(P.finTs(a, ahora()), ahora(), t))}</span></div>
        <p class="sbf-txt" data-i18n-skip>${esc(texto)}</p>
        ${preg && preg.contexto ? `<pre class="sbf-ctx" data-i18n-skip>${esc(String(preg.contexto).split('\n').slice(0, 3).join('\n'))}</pre>` : ''}
        <div class="sbf-acts">${acciones}<span class="sbf-sp"></span>
          <button class="btn-icon btn-icon--sm" type="button" data-sbf="ir" data-pid="${esc(a.project_id)}" data-tid="${esc(a.id)}" aria-label="${esc(t('Ir a la terminal'))}" data-tip="${esc(t('Ir a la terminal'))}">${ico('external-link', 14)}</button>
          <button class="btn-icon btn-icon--sm" type="button" data-sbf="visto" data-tid="${esc(a.id)}" aria-label="${esc(t('Marcar como visto'))}" data-tip="${esc(t('Marcar como visto'))}">${ico('check', 14)}</button>
        </div>
      </div>`;
    }).join('');
    const cuerpo = (htmlBots || htmlTerms) ? htmlBots + htmlTerms : _vacio('Nada pendiente — tus agentes no te necesitan ahora.');
    return _cabecera('Bandeja', extra) + `<div class="sbf-body">${cuerpo}</div>`;
  }

  const _NOMBRES_FILTRO = { todo: 'Todo', agentes: 'Agentes', commits: 'Commits', cuentas: 'Cuentas' };
  function _htmlActividad() {
    const chips = Object.keys(P.FILTROS).map((k) =>
      `<button type="button" role="radio" data-sbf="filtro" data-filtro="${k}" aria-checked="${k === _filtro}">${esc(t(_NOMBRES_FILTRO[k]))}</button>`).join('');
    const dias = P.porDia(P.filtrarActividad(_actividad, _filtro), ahora(), new Date().getTimezoneOffset());
    const hora = (ts) => new Date(ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const etiquetaDia = (d) => d === 'hoy' ? t('Hoy') : d === 'ayer' ? t('Ayer')
      : new Date(d + 'T12:00:00').toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' });
    const cuerpo = dias.length ? dias.map((d) => `
      <div class="sbf-dia">${esc(etiquetaDia(d.dia))}</div>
      ${d.items.map((it) => `
        <button class="sbf-ev ${esc(it.tipo)}" type="button" data-sbf="evento" data-pid="${esc(it.project_id ?? '')}" data-tid="${esc(it.terminal_id ?? '')}">
          <span class="sbf-evh">${esc(hora(it.ts))}</span>
          <span class="sbf-evt"><span data-i18n-skip><b>${esc(it.nombre || it.autor || '')}</b> ${esc(P.fraseActividad(it, t))}</span>
            <small data-i18n-skip>${esc(it.proyecto || '')}</small></span>
        </button>`).join('')}`).join('') : _vacio('Sin actividad todavía.');
    return _cabecera('Actividad') + `<div class="sbf-chips"><div class="seg seg--block" role="radiogroup" aria-label="${esc(t('Filtrar'))}">${chips}</div></div><div class="sbf-body">${cuerpo}</div>`;
  }

  async function _responder(tid, cuerpo, fila) {
    fila?.classList.add('enviando');
    try {
      const r = await fetch(`/api/agentes/${encodeURIComponent(tid)}/responder`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      global.toast?.(t('Respuesta enviada'), 'success');
      setTimeout(refrescar, 600);
    } catch (e) {
      fila?.classList.remove('enviando');
      global.toast?.(t('No se pudo responder: {m}').replace('{m}', e.message), 'error');
    }
  }

  async function _irATerminal(pid, tid) {
    if (global.JarvisShell?.modo?.() === 'agente') await global.JarvisShell.abrirProyecto(pid);
    global.JarvisIrATerminal?.(pid, tid);
  }

  function _onFlyClick(e) {
    const b = e.target.closest('[data-sbf]');
    if (!b) return;
    const a = b.dataset.sbf;
    if (a === 'cerrar') cerrar();
    else if (a === 'tecla') _responder(b.dataset.tid, { tecla: b.dataset.tecla }, b.closest('.sbf-it'));
    else if (a === 'ir') { cerrar(); _irATerminal(b.dataset.pid, b.dataset.tid); }
    else if (a === 'bot') { cerrar(); global.JarvisShell?.abrirAgente?.(b.dataset.bot); }
    else if (a === 'visto') {
      const ag = _agentes.find((x) => String(x.id) === String(b.dataset.tid));
      if (ag) { _vistos[String(ag.id)] = P.marcaVisto(ag); _guardar(LS_VISTOS, _vistos); }
      _pintarBadges(); _pintarFly();
    } else if (a === 'visto-todo') {
      for (const ag of P.bandeja(_agentes, _vistos, ahora())) _vistos[String(ag.id)] = P.marcaVisto(ag);
      _guardar(LS_VISTOS, _vistos);
      _pintarBadges(); _pintarFly();
    } else if (a === 'cuentas') { cerrar(); global.JarvisSettings?.open?.('cuentas'); }
    else if (a === 'filtro') { _filtro = b.dataset.filtro; _guardar(LS_FILTRO, _filtro); _pintarFly(); }
    else if (a === 'evento') {
      const tid = b.dataset.tid, pid = b.dataset.pid;
      const viva = tid && _agentes.some((x) => String(x.id) === String(tid));
      cerrar();
      if (viva) _irATerminal(pid, tid);
      else if (pid) (global.JarvisShell ? global.JarvisShell.abrirProyecto(pid) : global.JarvisIrAProyecto?.(pid));
    }
  }

  function _pintarTodo() {
    _pintarBadges();
    pintarTerminales();
    if (_fly && _fly.cual !== 'actividad') _pintarFly();
  }

  // ── Brand menu ────────────────────────────────────────────────────
  function _menuMarca(anchor, teclado) {
    if (!global.ui?.menu) return;
    const S = global.JarvisSettings;
    global.ui.menu(anchor, [
      { label: t('Configuración'), icon: 'settings', kbd: kb('Ctrl ,'), onSelect: () => S?.open?.() },
      { label: t('Apariencia'), icon: 'sparkles', onSelect: () => S?.open?.('apariencia') },
      { label: t('Atajos de teclado'), icon: 'keyboard', onSelect: () => S?.open?.('atajos') },
      { label: t('Cuentas y uso'), icon: 'key', onSelect: () => S?.open?.('cuentas') },
      '-',
      { label: t('Buscar…'), icon: 'search', kbd: kb('Ctrl K'), onSelect: () => global.JarvisPaleta?.abrir?.() },
      { label: t('Buscar actualizaciones'), icon: 'refresh', onSelect: () => _buscarActualizacion() },
    ], { lado: 'bottom', alinear: 'start', teclado });
  }
  // On demand: the server fetches the upstream now (public installs), then the
  // usual check. Something new → the news dialog opens right away.
  async function _buscarActualizacion() {
    const U = global.JarvisUpdater;
    if (!U?.buscar) return;
    let r = { hay: false, error: null };
    try { r = await U.buscar(); } catch (_) { /* informativo */ }
    if (r.hay) { U.abrir?.(); return; }
    if (r.error === 'sin_red') global.toast?.(t('No se pudo buscar actualizaciones (¿sin conexión?)'), 'warning');
    else global.toast?.(t('Jarvis está al día'), 'success');
  }

  // ── Nav ──────────────────────────────────────────────────────────
  function _onNav(cual, el) {
    if (cual === 'review') {
      cerrar();
      const D = global.JarvisDock;
      if (D?.isOpen?.() && D.activeTab?.() === 'review') D.close(); else D?.setTab?.('review');
      return;
    }
    abrir(cual, el);
  }

  function init() {
    if (_iniciado) return;
    _iniciado = true;
    $('sb2-nav')?.addEventListener('click', (e) => {
      const b = e.target.closest('.sb-it');
      if (b) _onNav(b.dataset.nav, b);
    });
    $('sb-brand')?.addEventListener('click', (e) => _menuMarca(e.currentTarget, e.detail === 0));
    $('sb-buscar')?.addEventListener('click', () => global.JarvisPaleta?.abrir?.());
    $('sb-nuevo')?.addEventListener('click', () => global.JarvisNuevoAgente?.());
    $('sb-config')?.addEventListener('click', () => global.JarvisSettings?.open?.());
    $('sb-nuevo-bot')?.addEventListener('click', () => global.JarvisAgentes?.nuevo?.());
    $('sb2-cuenta')?.addEventListener('click', _abrirCuenta);
    document.querySelectorAll('.sb-sh-t[data-plegar]').forEach((b) => b.addEventListener('click', () => {
      _plegar(b.dataset.plegar, !_plegadas[b.dataset.plegar]);
    }));
    _aplicarPlegado();
    $('sb-agentes')?.addEventListener('click', (e) => {
      if (e.target.closest('[data-sb="nuevo-bot"]')) { global.JarvisAgentes?.nuevo?.(); return; }
      const r = e.target.closest('.sb-ag');
      if (r) global.JarvisShell?.abrirAgente?.(r.dataset.bot);
    });
    $('sidebar-nav')?.addEventListener('click', (e) => {
      const tr = e.target.closest('.sb-term');
      if (tr) { _irATerminal(tr.dataset.pid, tr.dataset.tid); return; }
      const ch = e.target.closest('.sb-chev');
      if (ch) { e.stopPropagation(); alternarExpandido(ch.closest('.sb-row')?.dataset.id); }
    }, true);
    global.addEventListener('jarvis:lang', () => { _pintarTodo(); _pintarPie(); _pintarBots(); if (_fly) _pintarFly(); });
    global.addEventListener('jw-modo', (e) => { marcarAgente(e.detail?.modo === 'agente' ? e.detail.id : null); });
    global.addEventListener('jw-agentes', _alCambiarBots);   // the agents module changed its list

    refrescar(); refrescarBots(); refrescarReview(); refrescarCuentas(false);
    setInterval(() => { if (!document.hidden) refrescar(); }, 4000);
    setInterval(() => { if (!document.hidden && !global.JarvisAgentes?.agentes?.()?.length) refrescarBots(); }, 30000);
    setInterval(() => { if (!document.hidden) refrescarReview(); }, 10000);
    // Subscription usage scrapes vendor endpoints: every 5 min (the server
    // caches 5 min too), plus WS account events and opening the popover.
    setInterval(() => { if (!document.hidden) refrescarCuentas(false); }, 300000);
    setInterval(() => { if (!document.hidden && _fly?.cual === 'actividad') _cargarActividad(false); }, 8000);
  }

  global.JarvisSidebar = {
    init, abrir, cerrar, refrescar, refrescarBots, refrescarReview, refrescarCuentas,
    vivos: () => _agentes.slice(),
    pintarTerminales, alternarExpandido, expandido, marcarAgente, enfocarAgentes,
    cuentas: _cuentas,
    agentes: () => _agentes.slice(),
    bots: () => _listaBots().slice(),
    setAtencion(raw) { _atencionRaw = raw || {}; },
    atencion: () => _atencionRaw,
    onProjectChanged() { _review = { git: false, n: 0 }; _pintarBadges(); refrescarReview(); _pintarPie(); pintarTerminales(); },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
