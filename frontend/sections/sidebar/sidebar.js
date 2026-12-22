// JARVIS — window.JarvisSidebar: the permanent left sidebar. The PROJECT rows are
// painted by workspace.js (renderSidebar); everything else lives here:
//   · «Nueva terminal» (the picker, in the current project), Buscar (the palette)
//     and Bandeja (a popover next to its row): first «Para vos» — questions,
//     approvals, errors and limits of terminals AND agents, answered in place —
//     then what finished, by day;
//   · the live terminals nested under each expanded project (.sb-terms): name
//     first, what it is doing as the muted detail (shared/nombre-terminal.js);
//   · «Agentes»: the persistent agents; a row opens it (JarvisShell.abrirAgente);
//   · the footer: active account + 5 h usage (popover) and settings.
// Data: GET /api/agentes (4 s + debounced on WS agent events) — the ONE level
// poll of the workspace: it also feeds the shell's card titles, working state,
// project rings and counts (event `jw-agentes-vivos`) · /api/bots (only while
// sections/agentes, which owns that list, is not loaded) ·
// /api/cuentas(+/uso) (5 min, on WS account events and when the account popover
// opens) · /api/actividad (when the Bandeja opens, then 10 s while it is open).
// Pure logic: sidebar-pure.js (Node tests).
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
  let _actividad = null;        // GET /api/actividad (null until the Bandeja opens)
  let _atencionRaw = {};
  let _fly = null;              // the open Bandeja: { pop, nodo }
  let _cuentaPop = null;
  let _vistos = _leer(LS_VISTOS, {});
  let _plegadas = _leer(LS_PLEGADAS, {});
  let _expandidos = _leer(LS_EXPANDIDOS, {});
  let _iniciado = false;

  function _leer(k, def) { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? def : v; } catch { return def; } }
  function _guardar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin storage */ } }
  const _pid = () => global.JarvisShell?.proyecto?.() ?? new URLSearchParams(location.search).get('id');
  const _plan = (p) => global.JarvisSidebarPure.nombrePlan(p);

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
  // change; the sidebar only asks /api/bots itself while that module isn't here.
  const _modulo = () => (global.JarvisAgentes && !global.JarvisAgentes.__puente ? global.JarvisAgentes : null);
  function _listaBots() {
    const m = global.JarvisAgentes?.agentes?.();
    return (Array.isArray(m) && m.length) ? m : _bots;
  }
  function _repintarBots() {
    _pintarBots(); _pintarBadges();
    if (_fly) _pintarFly();
    global.JarvisShell?.refrescarCrumb?.();
  }
  let _botP = null;
  function refrescarBots() {
    if (_modulo()) return _modulo().refrescarLista();   // its event repaints
    if (_botP) return _botP;
    _botP = _json('/api/bots')
      .then((d) => { _bots = (d && Array.isArray(d.agentes)) ? d.agentes : []; _repintarBots(); })
      .catch(() => {})
      .finally(() => { _botP = null; });
    return _botP;
  }
  let _botDeb = 0;
  function _alCambiarBots() { clearTimeout(_botDeb); _botDeb = setTimeout(_repintarBots, 60); }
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
  function _cargarHistoria() {
    return _json('/api/actividad?n=200')
      .then((d) => { _actividad = (d && d.items) || []; })
      .catch(() => { _actividad = _actividad || []; })
      .then(() => { if (_fly) _pintarFly(); });
  }

  // ── Nav badges ────────────────────────────────────────────────────
  function _badge(el, n) {
    if (!el) return;
    el.hidden = !n;
    el.textContent = n > 99 ? '99+' : String(n || '');
  }
  function _pintarBadges() {
    const n = P.contarAtencion(_agentes, _vistos) + P.bandejaBots(_listaBots()).length;
    const fila = document.querySelector('#sb2-nav [data-nav="bandeja"]');
    fila?.setAttribute('data-tip', n ? t(n === 1 ? 'Bandeja: 1 cosa te espera' : 'Bandeja: {n} cosas te esperan').replace('{n}', n) : t('Bandeja'));
    _badge($('sb2-n-bandeja'), n);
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
      const html = lista.map((x) => `<button class="sb-term${pid === actual && String(x.id) === activa ? ' activa' : ''}" type="button" data-pid="${esc(pid)}" data-tid="${esc(x.id)}"
          data-tip="${esc(x.tip)}" data-tip-side="right">
          <span class="sb-term-logo" aria-hidden="true">${_logo(x.tipo)}</span>
          <span class="sb-term-t">${esc(x.nombre)}</span><span class="sb-term-d">${esc(x.detalle)}</span>
          ${x.punto ? `<span class="sb-dot ${x.punto}" aria-hidden="true"></span>` : ''}</button>`).join('');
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
        : lado.tipo === 'hora' ? `<span class="sb-ag-h">${esc(t(lado.texto))}</span>` : '';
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
      ${pct != null ? `<span class="sb2-uso">${pct}%</span>${_anillo(pct)}` : ''}`;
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
        : estado === 'token_vencido' ? 'Se actualiza la próxima vez que la uses' : 'Sin datos de uso'))}</p>` : '';
      return `<div class="sbp-c">
        <div class="sbp-ch">${_logo(cuenta.tipo)}<b data-i18n-skip>${esc(cuenta.label || cuenta.email || cuenta.tipo)}</b>${uso && uso.plan ? `<small data-i18n-skip>${esc(_plan(uso.plan))}</small>` : ''}</div>
        ${vs.map(_barra).join('')}${nota}</div>`;
    }).join('') : `<p class="sbp-nota">${esc(t('Este proyecto todavía no usa ninguna IA con cuenta.'))}</p>`;
    nodo.innerHTML = `<div class="sbp-h">${esc(t('Uso en este proyecto'))}</div>${cuerpo}
      <div class="sbp-acts">
        <button class="row" type="button" data-pop="cuentas">${ico('key')}<span class="row__title">${esc(t('Cambiar o conectar cuentas'))}</span></button>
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

  // ── Bandeja (popover beside its nav row) ─────────────────────────
  function abrir() {
    if (_fly) { cerrar(); return; }
    const anchor = document.querySelector('#sb2-nav [data-nav="bandeja"]');
    if (!anchor || !global.ui?.popover) return;
    const nodo = document.createElement('div');
    nodo.className = 'sbf';
    nodo.setAttribute('aria-label', t('Bandeja'));
    nodo.addEventListener('click', _onFlyClick);
    nodo.addEventListener('keydown', (e) => {
      const inp = e.target.closest('.sbf-resp-in');
      if (inp && e.key === 'Enter' && inp.value.trim()) {
        e.preventDefault();
        _responder(inp.dataset.tid, { texto: inp.value.trim() }, inp.closest('.sbf-it'));
      }
    });
    _fly = { nodo, pop: null, html: '' };
    _pintarFly();
    const pop = global.ui.popover(anchor, nodo, { lado: 'right', alinear: 'start', offset: 8, foco: false,
      onClose: () => { if (_fly && _fly.nodo === nodo) _fly = null; anchor.classList.remove('on'); } });
    if (!pop.el) { _fly = null; return; }
    _fly.pop = pop;
    anchor.classList.add('on');
    refrescar(); refrescarBots(); _cargarHistoria();
  }
  function cerrar() {
    if (_fly?.pop) _fly.pop.close(false);
    _fly = null;
  }

  function _pintarFly() {
    if (!_fly) return;
    const n = _fly.nodo;
    const html = _htmlBandeja();
    if (html === _fly.html) return;      // the poll never moves what you are reading
    const act = document.activeElement;
    const foco = act && n.contains(act) && act.classList.contains('sbf-resp-in') ? { tid: act.dataset.tid, val: act.value } : null;
    const y = n.querySelector('.sbf-body')?.scrollTop || 0;
    n.innerHTML = _fly.html = html;
    const cuerpo = n.querySelector('.sbf-body');
    if (cuerpo) cuerpo.scrollTop = y;
    if (foco) {                           // …nor eats what you were typing
      const inp = n.querySelector(`.sbf-resp-in[data-tid="${CSS.escape(foco.tid)}"]`);
      if (inp) { inp.value = foco.val; inp.focus(); }
    }
    _fly.pop?.reubicar?.();
  }

  // «Para vos», one item: who · where · since when, what it needs, and the answer in place.
  function _htmlAgente(b) {
    return `<div class="sbf-it">
        <div class="sbf-it-h"><span class="sbf-quien"><span class="sb-ag-av" aria-hidden="true">${_avatar(b, 18)}</span><b data-i18n-skip>${esc(b.nombre)}</b></span></div>
        <p class="sbf-txt" data-i18n-skip>${esc(_previa(b))}</p>
        <div class="sbf-acts"><button class="btn btn--sm" type="button" data-sbf="bot" data-bot="${esc(b.id)}">${esc(t('Ver y responder'))}</button></div>
      </div>`;
  }
  function _htmlTerminal(a) {
    const m = P.motivoDe(a);
    const preg = m === 'espera' ? a.pregunta : null;
    const texto = preg && preg.pregunta ? preg.pregunta : P.textoProblema(a, t);
    const libre = m === 'espera' && P.aceptaTextoLibre(preg);
    const acciones = m === 'espera'
      ? P.respuestasRapidas(preg).map((r) => `<button class="btn btn--sm" type="button" data-sbf="tecla" data-tid="${esc(a.id)}" data-tecla="${esc(r.tecla)}" data-i18n-skip>${esc(r.texto)}</button>`).join('')
      : (m === 'limite' ? `<button class="btn btn--sm" type="button" data-sbf="cuentas">${esc(t('Ver cuentas'))}</button>` : '');
    return `<div class="sbf-it ${m}" data-tid="${esc(a.id)}">
        <div class="sbf-it-h">
          <button class="sbf-quien" type="button" data-sbf="ir" data-pid="${esc(a.project_id)}" data-tid="${esc(a.id)}" data-tip="${esc(t('Ir a la terminal'))}">
            ${_logo(a.tipo_ia)}<b data-i18n-skip>${esc(a.nombre)}</b><span class="sbf-proy" data-i18n-skip>${esc(a.proyecto || '')}</span></button>
          <span class="sbf-t">${esc(P.finTs(a, ahora()) ? P.hace(P.finTs(a, ahora()), ahora(), t) : '')}</span>
          <button class="btn-icon btn-icon--sm" type="button" data-sbf="visto" data-tid="${esc(a.id)}" aria-label="${esc(t('Descartar'))}" data-tip="${esc(t('Descartar'))}">${ico('x', 14)}</button>
        </div>
        <p class="sbf-txt" data-i18n-skip>${esc(texto)}</p>
        ${preg && preg.contexto ? `<pre class="sbf-ctx" data-i18n-skip>${esc(String(preg.contexto).split('\n').slice(0, 3).join('\n'))}</pre>` : ''}
        ${acciones ? `<div class="sbf-acts">${acciones}</div>` : ''}
        <div class="sbf-acts">
          ${libre ? `<input class="input input--sm sbf-resp-in" data-tid="${esc(a.id)}" type="text" placeholder="${esc(t('Escribí tu respuesta…'))}" aria-label="${esc(t('Tu respuesta'))}" autocomplete="off" spellcheck="false">` : ''}
          <button class="btn btn--sm" type="button" data-sbf="ir" data-pid="${esc(a.project_id)}" data-tid="${esc(a.id)}">${esc(t('Ir a la terminal'))}</button>
        </div>
      </div>`;
  }

  // What finished, one line each: «Tests terminó · Escribir tests del carrito … hace 5 min».
  const _HISTORIA_ICO = { termino: 'check', error: 'alert', bloqueado: 'alert', limite: 'alert', cuenta: 'refresh', rutina: 'clock', correo: 'message', pagina: 'globe' };
  function _htmlHistoria(d) {
    const fecha = (ts) => new Date(ts * 1000);
    const nombreDia = d.dia === 'hoy' ? t('Hoy') : d.dia === 'ayer' ? t('Ayer')
      : new Date(d.dia + 'T12:00:00').toLocaleDateString(global.JarvisI18n?.lang?.() || [], { weekday: 'long', day: 'numeric', month: 'long' });
    return `<h3 class="sbf-dia">${esc(nombreDia)}</h3>` + d.items.map((it) => {
      const f = P.fraseHistoria(it, t);
      const cuando = d.dia === 'hoy' ? P.hace(it.ts, ahora(), t) : fecha(it.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      const otro = it.project_id != null && String(it.project_id) !== String(_pid()) ? it.proyecto : '';
      const frase = [`<b>${esc(f.quien)}</b>${f.accion ? ' ' + esc(f.accion) : ''}`, f.detalle && esc(f.detalle), otro && esc(otro)].filter(Boolean).join(' · ');
      return `<button class="sbf-ev${f.mal ? ' mal' : ''}" type="button" data-sbf="evento" data-pid="${esc(it.project_id ?? '')}" data-tid="${esc(it.terminal_id ?? '')}" data-bot="${esc(it.agente_id ?? '')}"
          ${f.detalle ? `data-tip="${esc(f.detalle)}"` : ''}>
          ${ico(_HISTORIA_ICO[it.tipo] || 'check', 14)}
          <span class="sbf-evt" data-i18n-skip>${frase}</span>
          <span class="sbf-t" data-i18n-skip>${it.veces > 1 ? esc(t('{n} veces').replace('{n}', it.veces)) + ' · ' : ''}${esc(cuando)}</span>
        </button>`;
    }).join('');
  }

  function _htmlBandeja() {
    const items = P.bandeja(_agentes, _vistos, ahora());
    const bots = P.bandejaBots(_listaBots());
    const dias = P.historia(_actividad || [], ahora(), new Date().getTimezoneOffset());
    const paraVos = (items.length || bots.length) ? `<div class="sbf-sec"><h3 class="sbf-dia">${esc(t('Para vos'))}</h3>${items.length > 1
      ? `<button class="btn btn--ghost btn--sm" type="button" data-sbf="visto-todo">${esc(t('Descartar todo'))}</button>` : ''}</div>`
      + bots.map(_htmlAgente).join('') + items.map(_htmlTerminal).join('') : '';
    const historia = dias.map(_htmlHistoria).join('');
    const cuerpo = paraVos + historia || (_actividad === null
      ? `<div class="sbf-vacio"><span class="spinner"></span></div>`
      : `<div class="sbf-vacio">${esc(t('Nada por ahora: acá te preguntan tus agentes y queda lo que van terminando.'))}</div>`);
    return `<div class="sbf-h"><b>${esc(t('Bandeja'))}</b>
      <button class="btn-icon btn-icon--sm" type="button" data-sbf="cerrar" aria-label="${esc(t('Cerrar'))}" data-tip="${esc(t('Cerrar'))}" data-tip-kbd="Esc">${ico('x', 14)}</button></div>
      <div class="sbf-body">${cuerpo}</div>`;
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
    else if (a === 'evento') {
      const { tid, pid, bot } = b.dataset;
      const viva = tid && _agentes.some((x) => String(x.id) === String(tid));
      cerrar();
      if (bot) global.JarvisShell?.abrirAgente?.(bot);
      else if (viva) _irATerminal(pid, tid);
      else if (pid) (global.JarvisShell ? global.JarvisShell.abrirProyecto(pid) : global.JarvisIrAProyecto?.(pid));
    }
  }

  function _pintarTodo() {
    _pintarBadges();
    pintarTerminales();
    if (_fly) _pintarFly();
  }

  function init() {
    if (_iniciado) return;
    _iniciado = true;
    $('sb2-nav')?.addEventListener('click', (e) => {
      const b = e.target.closest('.sb-it');
      if (b?.dataset.nav === 'bandeja') abrir();
      else if (b?.dataset.nav === 'buscar') { cerrar(); global.JarvisPaleta?.abrir?.(); }
    });
    if (isMac) document.querySelectorAll('.jw-strip .kbd').forEach((k) => { k.textContent = kb(k.textContent); });
    $('sb-nuevo')?.addEventListener('click', async () => {
      // from an agent's chat: back to the project first, that is where it opens
      if (global.JarvisShell?.modo?.() === 'agente') await global.JarvisShell.abrirProyecto();
      global.JarvisNuevoAgente?.();
    });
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

    refrescar(); refrescarCuentas(false);
    if (!_modulo()) refrescarBots();      // (it asks when it mounts)
    setInterval(() => { if (!document.hidden) refrescar(); }, 4000);
    setInterval(() => { if (!document.hidden && !_modulo()) refrescarBots(); }, 30000);
    // Subscription usage scrapes vendor endpoints: every 5 min (the server
    // caches 5 min too), plus WS account events and opening the popover.
    setInterval(() => { if (!document.hidden) refrescarCuentas(false); }, 300000);
    setInterval(() => { if (!document.hidden && _fly) _cargarHistoria(); }, 10000);
  }

  global.JarvisSidebar = {
    init, abrir, cerrar, refrescar, refrescarCuentas,
    vivos: () => _agentes.slice(),
    pintarTerminales, alternarExpandido, expandido, marcarAgente, enfocarAgentes,
    cuentas: _cuentas,
    agentes: () => _agentes.slice(),
    bots: () => _listaBots().slice(),
    setAtencion(raw) { _atencionRaw = raw || {}; },
    atencion: () => _atencionRaw,
    onProjectChanged() { _pintarPie(); pintarTerminales(); },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
