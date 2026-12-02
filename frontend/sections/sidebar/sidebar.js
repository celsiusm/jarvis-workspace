// JARVIS — window.JarvisSidebar: la franja izquierda (rediseño 2026-12).
// La lista de PROYECTOS la sigue pintando workspace.js (renderSidebar); acá
// vive todo lo demás:
//   · navegación: Nuevo agente · Agentes · Jarvis · Bandeja · Revisar cambios ·
//     Actividad (las tres de lista abren un panel flotante al costado);
//   · Recientes: los agentes de IA de TODOS los proyectos, con su estado;
//   · el pie: la cuenta activa + anillo de la ventana de 5 h, y un popover con
//     el uso de las IAs que usa este workspace.
// Datos: GET /api/agentes (4 s), /api/projects/{id}/review/conteo (10 s),
// /api/cuentas + /api/cuentas/uso (60 s), /api/actividad (8 s, solo abierta).
// La lógica pura está en sidebar-pure.js (tests en Node).
(function (global) {
  'use strict';
  if (typeof document === 'undefined') return;
  const P = global.JarvisSidebarPure;
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (id) => document.getElementById(id);
  const ahora = () => Date.now() / 1000;
  const LS_VISTOS = 'jarvis.bandeja.vistos';
  const LS_FILTRO = 'jarvis.actividad.filtro';

  const IC = {
    ir: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    check: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    x: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    enviar: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h13M13 6l6 6-6 6"/></svg>',
    monitor: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
    cuentas: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5M21 3l-7 7M8 21H3v-5M3 21l7-7"/></svg>',
    uso: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    descargar: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5M5 20h14"/></svg>',
  };

  // ── Estado ───────────────────────────────────────────────────────
  let _agentes = [];            // GET /api/agentes
  let _estadoCuentas = null;    // GET /api/cuentas
  let _usos = {};               // GET /api/cuentas/uso → {id: resultado}
  let _actividad = [];          // GET /api/actividad
  let _atencionRaw = {};        // {pid: [avisos]} (lo pasa workspace.js)
  let _review = { git: false, n: 0 };
  let _fly = null;              // 'bandeja' | 'agentes' | 'actividad' | null
  let _flyEl = null, _popEl = null;
  let _filtro = _leer(LS_FILTRO, 'todo');
  let _vistos = _leer(LS_VISTOS, {});
  let _iniciado = false;

  function _leer(k, def) { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? def : v; } catch { return def; } }
  function _guardar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin storage */ } }
  const _pid = () => new URLSearchParams(location.search).get('id');
  const _plan = (p) => global.JarvisUsoCuentas?.nombrePlan?.(p) || p || '';

  // ── Fetch ────────────────────────────────────────────────────────
  async function _json(url, opts) {
    const r = await fetch(url, opts);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  let _agP = null;
  function refrescar() {
    if (_agP) return _agP;
    _agP = _json('/api/agentes')
      .then((d) => { _agentes = Array.isArray(d) ? d : (d && Array.isArray(d.agentes) ? d.agentes : []); _pintarTodo(); })
      .catch(() => {})
      .finally(() => { _agP = null; });
    return _agP;
  }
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
      if (_popEl && !_popEl.hidden) _pintarPop();
    });
  }
  function _cargarActividad(forzar) {
    return _json('/api/actividad?n=150' + (forzar ? '&refrescar=1' : ''))
      .then((d) => { _actividad = (d && d.items) || []; if (_fly === 'actividad') _pintarFly(); })
      .catch(() => {});
  }

  // ── Badges de la navegación ──────────────────────────────────────
  function _badge(el, n) {
    if (!el) return;
    el.hidden = !n;
    el.textContent = n > 99 ? '99+' : String(n || '');
  }
  function _pintarBadges() {
    const nAg = _agentes.filter((a) => !P.esShell(a.tipo_ia)).length;
    const elAg = $('sb2-n-agentes');
    if (elAg) elAg.textContent = nAg ? String(nAg) : '';
    _badge($('sb2-n-bandeja'), P.contarAtencion(_agentes, _vistos));
    _badge($('sb2-n-review'), _review && _review.git ? (_review.n | 0) : 0);
  }

  // ── Recientes ────────────────────────────────────────────────────
  function _pintarRecientes() {
    const box = $('sb2-rec'), sh = $('sb2-sh-rec');
    if (!box) return;
    const lista = P.recientes(_agentes, 5, ahora());
    if (sh) sh.hidden = !lista.length;
    box.innerHTML = lista.map((a) => {
      const anillo = P.anilloDe(a);
      return `<button class="sb2-re" type="button" data-pid="${esc(a.project_id)}" data-tid="${esc(a.id)}"
        title="${esc(`${a.proyecto || ''} · ${a.nombre}\n${P.lineaAgente(a, t)}`)}">
        <span class="sb2-ring ${anillo}" aria-hidden="true"></span>
        <span class="sb2-re-t"><b>${esc(a.nombre)}</b><i> · ${esc(P.lineaAgente(a, t))}</i></span>
      </button>`;
    }).join('');
  }

  // ── Pie: cuenta + uso ────────────────────────────────────────────
  function _cuentas() { return P.cuentasPlanas(_estadoCuentas); }
  function _tiposEnUso() {
    const pid = String(_pid());
    const tipos = new Set(_agentes.filter((a) => String(a.project_id) === pid).map((a) => a.tipo_ia));
    tipos.delete('manual');
    return [...tipos];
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
      <span class="sb2-fn"><span class="sb2-fn-n" data-i18n-skip>${esc(r.nombre)}</span>${r.plan ? `<span class="sb2-plan" data-i18n-skip> · ${esc(_plan(r.plan))}</span>` : ''}</span>
      ${pct != null ? `<span class="sb2-ring5${pct >= 90 ? ' alto' : ''}" style="--p:${pct}" aria-hidden="true"></span>` : ''}`;
    b.title = pct != null ? `${P.etiquetaVentana(v, t)}: ${pct}% ${t('usado')}` : r.nombre;
  }
  function _barra(v) {
    const pct = Math.max(0, Math.min(100, Math.round(v.usado)));
    return `<div class="sbp-w"><span class="sbp-wl">${esc(P.etiquetaVentana(v, t))}</span>
      <span class="sbp-bar${pct >= 90 ? ' alto' : ''}"><i style="width:${pct}%"></i></span>
      <span class="sbp-wp">${pct}%</span></div>`;
  }
  function _pintarPop() {
    if (!_popEl) return;
    const filas = P.usoWorkspace(_cuentas(), _usos, _tiposEnUso());
    const cuerpo = filas.length ? filas.map(({ cuenta, uso }) => {
      const vs = (uso && Array.isArray(uso.ventanas)) ? uso.ventanas.filter((v) => v.usado != null) : [];
      const estado = uso ? uso.estado : 'sin_datos';
      const nota = !vs.length ? `<p class="sbp-nota">${esc(t(estado === 'no_soportado' ? 'Este CLI no informa su uso'
        : estado === 'token_vencido' ? 'Sesión vencida — volvé a iniciar sesión' : 'Sin datos de uso'))}</p>` : '';
      return `<div class="sbp-c">
        <div class="sbp-ch">${global.cliLogo ? global.cliLogo(cuenta.tipo, 14) : ''}<b data-i18n-skip>${esc(cuenta.label || cuenta.email || cuenta.tipo)}</b>${uso && uso.plan ? `<small data-i18n-skip>${esc(_plan(uso.plan))}</small>` : ''}</div>
        ${vs.map(_barra).join('')}${nota}</div>`;
    }).join('') : `<p class="sbp-nota">${esc(t('Este proyecto todavía no usa ninguna IA con cuenta.'))}</p>`;
    _popEl.innerHTML = `<div class="sbp-h">${esc(t('Uso en este proyecto'))}</div>${cuerpo}
      <div class="sbp-acts">
        <button type="button" data-pop="cambiar">${IC.cuentas}<span>${esc(t('Cambiar de cuenta'))}</span></button>
        <button type="button" data-pop="todas">${IC.uso}<span>${esc(t('Uso de todas las cuentas'))}</span></button>
      </div>`;
  }
  function _abrirPop() {
    if (!_popEl) {
      _popEl = document.createElement('div');
      _popEl.className = 'sb2-pop';
      _popEl.setAttribute('role', 'dialog');
      _popEl.hidden = true;
      document.body.appendChild(_popEl);
      _popEl.addEventListener('click', (e) => {
        const b = e.target.closest('[data-pop]');
        if (!b) return;
        _cerrarPop();
        global.JarvisSettings?.open?.('cuentas');
      });
    }
    if (!_popEl.hidden) { _cerrarPop(); return; }
    cerrar();
    _pintarPop();
    _popEl.hidden = false;
    const r = $('sb2-cuenta').getBoundingClientRect();
    const z = global.JarvisEscala?.zoom?.() || 1;
    _popEl.style.left = `${r.left / z}px`;
    _popEl.style.bottom = `${(global.innerHeight - r.top) / z + 8}px`;
    refrescarCuentas(false);
  }
  function _cerrarPop() { if (_popEl) _popEl.hidden = true; }

  // ── Paneles flotantes (Bandeja · Agentes · Actividad) ────────────
  function _armarFly() {
    if (_flyEl) return;
    _flyEl = document.createElement('div');
    _flyEl.className = 'sb2-fly';
    _flyEl.setAttribute('role', 'dialog');
    _flyEl.hidden = true;
    document.body.appendChild(_flyEl);
    _flyEl.addEventListener('click', _onFlyClick);
    _flyEl.addEventListener('keydown', (e) => {
      const inp = e.target.closest('.sbf-resp-in');
      if (inp && e.key === 'Enter' && inp.value.trim()) {
        e.preventDefault();
        _responder(inp.dataset.tid, { texto: inp.value.trim() }, inp.closest('.sbf-it'));
      }
    });
  }
  function abrir(cual) {
    _cerrarPop();
    if (_fly === cual && _flyEl && !_flyEl.hidden) { cerrar(); return; }
    _armarFly();
    _fly = cual;
    document.querySelectorAll('#sb2-nav .sb2-it').forEach((b) => b.classList.toggle('on', b.dataset.nav === cual));
    _flyEl.dataset.cual = cual;
    _flyEl.hidden = false;
    _posicionar();
    _pintarFly();
    if (cual === 'actividad') _cargarActividad(true);
    else refrescar();
  }
  function cerrar() {
    if (_flyEl) _flyEl.hidden = true;
    _fly = null;
    document.querySelectorAll('#sb2-nav .sb2-it.on').forEach((b) => b.classList.remove('on'));
  }
  function _posicionar() {
    const strip = $('jw-strip');
    if (!strip || !_flyEl) return;
    const z = global.JarvisEscala?.zoom?.() || 1;
    _flyEl.style.left = `${strip.getBoundingClientRect().right / z + 8}px`;
  }

  function _cabecera(titulo, extra) {
    return `<div class="sbf-h"><b>${esc(t(titulo))}</b><span class="sbf-hx">${extra || ''}</span>
      <button class="sbf-x" type="button" data-sbf="cerrar" title="${esc(t('Cerrar (Esc)'))}" aria-label="${esc(t('Cerrar'))}">${IC.x}</button></div>`;
  }
  function _vacio(txt) { return `<div class="sbf-vacio">${esc(t(txt))}</div>`; }
  function _quien(a) {
    return `<span class="sbf-quien">${global.cliLogo ? global.cliLogo(a.tipo_ia, 14) : ''}<b data-i18n-skip>${esc(a.nombre)}</b><span class="sbf-proy" data-i18n-skip>${esc(a.proyecto || '')}</span></span>`;
  }

  function _pintarFly() {
    if (!_flyEl || _flyEl.hidden) return;
    const foco = document.activeElement && _flyEl.contains(document.activeElement) && document.activeElement.classList.contains('sbf-resp-in')
      ? { tid: document.activeElement.dataset.tid, val: document.activeElement.value } : null;
    if (_fly === 'bandeja') _flyEl.innerHTML = _htmlBandeja();
    else if (_fly === 'agentes') _flyEl.innerHTML = _htmlAgentes();
    else if (_fly === 'actividad') _flyEl.innerHTML = _htmlActividad();
    if (foco) {   // el poll no se come lo que estabas escribiendo
      const inp = _flyEl.querySelector(`.sbf-resp-in[data-tid="${CSS.escape(foco.tid)}"]`);
      if (inp) { inp.value = foco.val; inp.focus(); }
    }
  }

  function _htmlBandeja() {
    const items = P.bandeja(_agentes, _vistos, ahora());
    const extra = items.length ? `<button class="sbf-lnk" type="button" data-sbf="visto-todo">${esc(t('Marcar todo como visto'))}</button>` : '';
    const cuerpo = items.length ? items.map((a) => {
      const m = P.motivoDe(a);
      const preg = m === 'espera' ? a.pregunta : null;
      const rapidas = P.respuestasRapidas(preg);
      const texto = preg && preg.pregunta ? preg.pregunta : P.textoProblema(a, t);
      const acciones = m === 'espera'
        ? `${rapidas.map((r) => `<button class="sbf-op" type="button" data-sbf="tecla" data-tid="${esc(a.id)}" data-tecla="${esc(r.tecla)}" data-i18n-skip>${esc(r.texto)}</button>`).join('')}
           <span class="sbf-resp"><input class="sbf-resp-in" data-tid="${esc(a.id)}" type="text" placeholder="${esc(t('Responder…'))}" autocomplete="off" spellcheck="false"></span>`
        : (m === 'limite' ? `<button class="sbf-op" type="button" data-sbf="cuentas">${esc(t('Ver cuentas'))}</button>` : '');
      return `<div class="sbf-it ${m}" data-tid="${esc(a.id)}">
        <div class="sbf-it-h">${_quien(a)}<span class="sbf-t">${esc(P.hace(P.finTs(a, ahora()), ahora(), t))}</span></div>
        <p class="sbf-txt" data-i18n-skip>${esc(texto)}</p>
        ${preg && preg.contexto ? `<pre class="sbf-ctx" data-i18n-skip>${esc(String(preg.contexto).split('\n').slice(0, 3).join('\n'))}</pre>` : ''}
        <div class="sbf-acts">${acciones}<span class="sbf-sp"></span>
          <button class="sbf-ic" type="button" data-sbf="ir" data-pid="${esc(a.project_id)}" data-tid="${esc(a.id)}" title="${esc(t('Ir a la terminal'))}" aria-label="${esc(t('Ir a la terminal'))}">${IC.ir}</button>
          <button class="sbf-ic" type="button" data-sbf="visto" data-tid="${esc(a.id)}" title="${esc(t('Marcar como visto'))}" aria-label="${esc(t('Marcar como visto'))}">${IC.check}</button>
        </div>
      </div>`;
    }).join('') : _vacio('Nada pendiente — tus agentes no te necesitan ahora.');
    return _cabecera('Bandeja', extra) + `<div class="sbf-body">${cuerpo}</div>`;
  }

  function _htmlAgentes() {
    const ia = _agentes.filter((a) => !P.esShell(a.tipo_ia));
    const r = P.resumenEstados(ia);
    const partes = [];
    if (r.trabajando) partes.push(t('{n} trabajando').replace('{n}', r.trabajando));
    if (r.esperando) partes.push(t('{n} esperan').replace('{n}', r.esperando));
    if (r.problemas) partes.push(t('{n} con problemas').replace('{n}', r.problemas));
    const extra = `<button class="sbf-lnk" type="button" data-sbf="monitor">${IC.monitor}<span>${esc(t('Monitor'))}</span></button>`;
    const grupos = P.porProyecto(ia, global.JarvisProyectos?.() || []);
    const cuerpo = grupos.length ? grupos.map((g) => `
      <div class="sbf-g">
        <button class="sbf-gh" type="button" data-sbf="proyecto" data-pid="${esc(g.project_id)}"><b data-i18n-skip>${esc(g.proyecto)}</b><span>${g.agentes.length}</span></button>
        ${g.agentes.map((a) => `
          <button class="sbf-ag" type="button" data-sbf="ir" data-pid="${esc(a.project_id)}" data-tid="${esc(a.id)}">
            <span class="sb2-ring ${P.anilloDe(a)}" aria-hidden="true"></span>
            ${global.cliLogo ? global.cliLogo(a.tipo_ia, 14) : ''}
            <span class="sbf-ag-t"><b data-i18n-skip>${esc(a.nombre)}</b><i data-i18n-skip>${esc(P.lineaAgente(a, t))}</i></span>
          </button>`).join('')}
      </div>`).join('') : _vacio('No hay agentes abiertos. Creá uno con «Nuevo agente».');
    return _cabecera('Agentes', extra)
      + (partes.length ? `<div class="sbf-res">${esc(partes.join(' · '))}</div>` : '')
      + `<div class="sbf-body">${cuerpo}</div>`;
  }

  const _NOMBRES_FILTRO = { todo: 'Todo', agentes: 'Agentes', commits: 'Commits', cuentas: 'Cuentas' };
  function _htmlActividad() {
    const chips = Object.keys(P.FILTROS).map((k) =>
      `<button class="sbf-chip${k === _filtro ? ' on' : ''}" type="button" data-sbf="filtro" data-filtro="${k}" aria-pressed="${k === _filtro}">${esc(t(_NOMBRES_FILTRO[k]))}</button>`).join('');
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
    return _cabecera('Actividad') + `<div class="sbf-chips">${chips}</div><div class="sbf-body">${cuerpo}</div>`;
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

  function _onFlyClick(e) {
    const b = e.target.closest('[data-sbf]');
    if (!b) return;
    const a = b.dataset.sbf;
    if (a === 'cerrar') cerrar();
    else if (a === 'tecla') _responder(b.dataset.tid, { tecla: b.dataset.tecla }, b.closest('.sbf-it'));
    else if (a === 'ir') { cerrar(); global.JarvisIrATerminal?.(b.dataset.pid, b.dataset.tid); }
    else if (a === 'proyecto') { cerrar(); global.JarvisIrAProyecto?.(b.dataset.pid); }
    else if (a === 'visto') {
      const ag = _agentes.find((x) => String(x.id) === String(b.dataset.tid));
      if (ag) { _vistos[String(ag.id)] = P.marcaVisto(ag); _guardar(LS_VISTOS, _vistos); }
      _pintarBadges(); _pintarFly();
    } else if (a === 'visto-todo') {
      for (const ag of P.bandeja(_agentes, _vistos, ahora())) _vistos[String(ag.id)] = P.marcaVisto(ag);
      _guardar(LS_VISTOS, _vistos);
      _pintarBadges(); _pintarFly();
    } else if (a === 'cuentas') { cerrar(); global.JarvisSettings?.open?.('cuentas'); }
    else if (a === 'monitor') { cerrar(); global.JarvisDock?.open?.('tasks'); }
    else if (a === 'filtro') { _filtro = b.dataset.filtro; _guardar(LS_FILTRO, _filtro); _pintarFly(); }
    else if (a === 'evento') {
      const tid = b.dataset.tid, pid = b.dataset.pid;
      const viva = tid && _agentes.some((x) => String(x.id) === String(tid));
      cerrar();
      if (viva) global.JarvisIrATerminal?.(pid, tid);
      else if (pid) global.JarvisIrAProyecto?.(pid);
    }
  }

  function _pintarTodo() {
    _pintarBadges();
    _pintarRecientes();
    if (_fly && _fly !== 'actividad') _pintarFly();
  }

  // ── Navegación ───────────────────────────────────────────────────
  function _onNav(cual) {
    if (cual === 'nuevo') { cerrar(); global.JarvisNuevoAgente?.(); return; }
    if (cual === 'jarvis' || cual === 'review') {
      cerrar();
      const tab = cual;
      const D = global.JarvisDock;
      if (D?.isOpen?.() && D.activeTab?.() === tab) D.close(); else D?.open?.(tab);
      return;
    }
    abrir(cual);
  }

  function init() {
    if (_iniciado) return;
    _iniciado = true;
    $('sb2-nav')?.addEventListener('click', (e) => {
      const b = e.target.closest('.sb2-it');
      if (b) _onNav(b.dataset.nav);
    });
    $('sb2-rec')?.addEventListener('click', (e) => {
      const b = e.target.closest('.sb2-re');
      if (b) global.JarvisIrATerminal?.(b.dataset.pid, b.dataset.tid);
    });
    $('sb2-cuenta')?.addEventListener('click', _abrirPop);
    document.addEventListener('pointerdown', (e) => {
      if (_flyEl && !_flyEl.hidden && !_flyEl.contains(e.target) && !e.target.closest('#sb2-nav')) cerrar();
      if (_popEl && !_popEl.hidden && !_popEl.contains(e.target) && !e.target.closest('#sb2-cuenta')) _cerrarPop();
    }, true);
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (_flyEl && !_flyEl.hidden) { e.preventDefault(); cerrar(); }
      else if (_popEl && !_popEl.hidden) { e.preventDefault(); _cerrarPop(); }
    });
    global.addEventListener('resize', _posicionar);
    global.addEventListener('jarvis:lang', () => { _pintarTodo(); _pintarPie(); if (_fly) _pintarFly(); });

    refrescar(); refrescarReview(); refrescarCuentas(false);
    setInterval(() => { if (!document.hidden) refrescar(); }, 4000);
    setInterval(() => { if (!document.hidden) refrescarReview(); }, 10000);
    setInterval(() => { if (!document.hidden) refrescarCuentas(false); }, 60000);
    setInterval(() => { if (!document.hidden && _fly === 'actividad') _cargarActividad(false); }, 8000);
  }

  global.JarvisSidebar = {
    init, abrir, cerrar, refrescar, refrescarReview, refrescarCuentas,
    cuentas: _cuentas,
    agentes: () => _agentes.slice(),
    setAtencion(raw) { _atencionRaw = raw || {}; },
    atencion: () => _atencionRaw,
    onProjectChanged() { _review = { git: false, n: 0 }; _pintarBadges(); refrescarReview(); _pintarPie(); },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
