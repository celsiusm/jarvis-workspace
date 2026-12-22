// JARVIS — «Publicar»: from the changed files to GitHub.
//
// This file owns the state of the project towards GitHub (the ONE poll the top
// bar and the «Cambios» tab share: GET /publicar/estado, 10 s while visible, local
// and cheap), paints #jw-publicar and runs the actions that need no dialog. The
// dialogs live in publicar-dialogo.js, the pull request panel in publicar-pr.js.
//
// GitHub itself is asked only when a project opens, every 10 min while visible,
// every 20 s while the checks of a visible PR are running, and on demand.
//
//   window.JarvisPublicar = { estado(), refrescar({github}), abrir(opts), traer(btn),
//     version(), conectar(), alCambiar(cb) } · window event `jw-cambios` {pid, estado}.
(function (global) {
  'use strict';
  const P = global.JarvisPublicarPure;
  const CADA_MS = 10000, GITHUB_MS = 10 * 60 * 1000;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  /** Translate a template, then fill its {markers}. */
  const T = (tpl, v) => {
    const s = global.JarvisI18n?.t ? global.JarvisI18n.t(tpl) : tpl;
    return v ? s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : s;
  };
  /** The same as HTML, with every value marked up (branch, repo, numbers of versions). */
  const Th = (tpl, v, cods = ['rama', 'base', 'repo']) => esc(T(tpl)).replace(/\{(\w+)\}/g, (m, k) => (!v || !(k in v) ? m
    : cods.includes(k) ? `<code class="pb-cod">${esc(v[k])}</code>` : esc(v[k])));
  const ico = (n, s) => (global.icon ? global.icon(n, s) : '');
  const $ = (id) => document.getElementById(id);
  const esQa = () => new URLSearchParams(location.search).has('qa');

  let _pid = null, _estado = null, _timer = 0, _tChecks = 0, _tGithub = 0;
  const _oyentes = new Set();
  const _visto = new Map();            // PR number → when this page first saw it

  // ── API ─────────────────────────────────────────────────────────────
  async function api(ruta, cuerpo, pid) {
    const r = await fetch(`/api/projects/${encodeURIComponent(pid ?? _pid)}/publicar${ruta}`, cuerpo === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d) throw new Error((d && typeof d.detail === 'string' && d.detail) || `HTTP ${r.status}`);
    return d;
  }
  /** A refusal of the server as one sentence (toast). */
  const decir = (e) => (e ? [e.texto, e.hacer].filter(Boolean).join(' ') : T('No se pudo completar.'));

  // ── State ───────────────────────────────────────────────────────────
  function _poner(e, pid) {
    if (!e || String(pid) !== String(_pid)) return;
    _estado = e;
    const ahora = Date.now();
    for (const p of e.prs || []) {
      if (!_visto.has(p.numero)) _visto.set(p.numero, ahora);
      p._visto = _visto.get(p.numero); p._ahora = ahora;
    }
    _pintar();
    _programarChecks();
    for (const cb of _oyentes) { try { cb(e); } catch (err) { console.error(err); } }
    global.dispatchEvent(new CustomEvent('jw-cambios', { detail: { pid: _pid, estado: e } }));
  }
  let _enVuelo = null;
  function refrescar(o = {}) {
    const pid = _pid;
    if (pid == null) return Promise.resolve(null);
    if (o.github) {
      _tGithubProximo();
      return api('/refrescar', { forzar: o.forzar === true }, pid).then((e) => { _poner(e, pid); return e; }).catch(() => null);
    }
    if (_enVuelo && _enVuelo.pid === pid) return _enVuelo.p;
    const p = api('/estado', undefined, pid).then((e) => { _poner(e, pid); return e; }).catch(() => null)
      .finally(() => { _enVuelo = null; });
    _enVuelo = { pid, p };
    return p;
  }
  const _seVe = () => !document.hidden && (global.JarvisShell?.modo?.() ?? 'proyecto') === 'proyecto';
  function _tGithubProximo() {
    clearTimeout(_tGithub);
    _tGithub = setTimeout(() => { if (_seVe()) refrescar({ github: true }); else _tGithubProximo(); }, GITHUB_MS);
  }
  function _programarChecks() {
    const espera = P.esperaChecks(_estado?.prs);
    if (!espera) { clearTimeout(_tChecks); _tChecks = 0; return; }
    if (_tChecks) return;
    _tChecks = setTimeout(async () => {
      _tChecks = 0;
      if (!_seVe()) { _programarChecks(); return; }
      const pr = (_estado?.prs || []).find((p) => P.esperaChecks([p]));
      if (pr) await verPr(pr.numero);
      _programarChecks();
    }, espera);
  }
  async function verPr(numero) {
    const pid = _pid;
    try {
      const d = await api(`/pr/${numero}`, undefined, pid);
      if (d.estado) _poner(d.estado, pid);
      return d;
    } catch (e) { return { ok: false, error: { texto: String(e.message || e) } }; }
  }

  // ── The bar ─────────────────────────────────────────────────────────
  const _btn = {};
  function _crear() {
    if (_btn.ir) return;
    const mk = (id, clase, html, click) => {
      const b = document.createElement('button');
      b.type = 'button'; b.id = id; b.className = clase; b.innerHTML = html;
      b.addEventListener('click', click);
      return b;
    };
    _btn.traer = mk('pb-traer', 'btn btn--sm btn--ghost pb-b', `${ico('download', 14)}<span class="pb-lbl"></span>`, () => traer(_btn.traer));
    _btn.pr = mk('pb-pr', 'btn btn--sm btn--ghost pb-b', '<span class="pb-luz"></span><span class="pb-lbl pb-lbl--fijo"></span>', () => {
      global.JarvisPublicarPr?.popover?.(_btn.pr);
    });
    _btn.cambios = mk('pb-cambios', 'btn btn--sm btn--ghost pb-b', `${ico('list-checks', 14)}<span class="pb-lbl">${esc(T('Cambios'))}</span><span class="badge pb-n"></span>`, () => {
      const D = global.JarvisDock;
      if (D?.isOpen?.() && D.activeTab?.() === 'review') D.close(); else D?.setTab?.('review');
    });
    _btn.ir = mk('pb-ir', 'btn btn--sm btn--primary pb-b', `${ico('upload', 14)}<span class="pb-lbl"></span>`, () => abrir());
    _btn.mas = mk('pb-mas', 'btn-icon btn-icon--sm', ico('dots-h', 16), (ev) => menuMas(_btn.mas, ev.detail === 0));
  }
  // Only when it changes: tip.js re-shows a tooltip whose text is written again.
  const _tip = (b, tip) => { if (b.dataset.tip !== tip && b.getAttribute('aria-expanded') !== 'true') { b.setAttribute('data-tip', tip); b.setAttribute('aria-label', tip); } };

  function _pintar() {
    const host = $('jw-publicar');
    if (!host) return;
    _crear();
    const b = P.barra(_estado);
    const enProyecto = (global.JarvisShell?.modo?.() ?? 'proyecto') === 'proyecto';
    const hijos = [];
    if (b.visible && enProyecto) {
      if (b.traer) {
        const n = b.traer;
        _btn.traer.querySelector('.pb-lbl').textContent = b.mezclado ? T('Traer lo mezclado') : T('Traer {n}', { n });
        _tip(_btn.traer, b.mezclado ? T('Actualizar tus archivos con lo que se mezcló')
          : n === 1 ? T('Hay 1 cambio en GitHub que no tenés') : T('Hay {n} cambios en GitHub que no tenés', { n }));
        hijos.push(_btn.traer);
      }
      if (b.prs.length) {
        const uno = b.prs.length === 1;
        _btn.pr.querySelector('.pb-luz').innerHTML = luz(b.resumen);
        _btn.pr.querySelector('.pb-lbl').textContent = uno ? `PR ${b.prs[0].numero}` : `${b.prs.length} PR`;
        _tip(_btn.pr, uno ? `${b.prs[0].titulo || `PR ${b.prs[0].numero}`} · ${textoResumen(b.resumen)}` : textoResumen(b.resumen));
        hijos.push(_btn.pr);
      }
      if (b.cambios) {
        const n = b.cambios;
        _btn.cambios.querySelector('.pb-lbl').textContent = T('Cambios');
        _btn.cambios.querySelector('.pb-n').textContent = n > 99 ? '99+' : String(n);
        _tip(_btn.cambios, n === 1 ? T('Ver 1 archivo cambiado') : T('Ver {n} archivos cambiados', { n }));
        _btn.cambios.setAttribute('aria-pressed', String(_revisando()));
        hijos.push(_btn.cambios);
      }
      if (b.publicar) {
        _btn.ir.querySelector('.pb-lbl').textContent = b.empezar ? T('Guardar versiones') : T('Publicar');
        _tip(_btn.ir, b.empezar ? T('Empezar a guardar versiones de este proyecto') : T('Guardar los cambios y llevarlos a GitHub'));
        // One blue button at a time: with «Cambios» open, its own Publicar is the one.
        _btn.ir.classList.toggle('btn--primary', !_revisando());
        if (_estado.trabajo) _btn.ir.setAttribute('aria-busy', 'true'); else _btn.ir.removeAttribute('aria-busy');
        hijos.push(_btn.ir);
      }
      if (b.mas) { _tip(_btn.mas, T('Más de GitHub')); hijos.push(_btn.mas); }
    }
    const ya = [...host.children];
    if (ya.length !== hijos.length || ya.some((x, i) => x !== hijos[i])) host.replaceChildren(...hijos);
  }
  const _revisando = () => !!(global.JarvisDock?.isOpen?.() && global.JarvisDock.activeTab?.() === 'review');

  function luz(resumen) {
    if (resumen === 'corriendo') return '<span class="spinner"></span>';
    return `<span class="dot${resumen === 'ok' ? ' dot--run' : resumen === 'fallo' ? ' dot--err' : ''}"></span>`;
  }
  function textoResumen(r) {
    return r === 'corriendo' ? T('Los checks están corriendo') : r === 'fallo' ? T('Hay un check que falla')
      : r === 'ok' ? T('Los checks están bien') : T('Sin checks');
  }

  function menuMas(ancla, teclado) {
    const e = _estado || {}, web = e.remoto?.web;
    if (!e.remoto) {
      global.ui.menu(ancla, [{ label: T('Crear repositorio en GitHub…'), icon: 'upload', onSelect: () => abrir({ destino: 'subir' }) }], { alinear: 'end', teclado });
      return;
    }
    global.ui.menu(ancla, [
      { label: T('Nueva versión…'), icon: 'sparkles', onSelect: () => global.JarvisPublicarDialogo?.version?.() },
      { label: T('Buscar novedades en GitHub'), icon: 'refresh', onSelect: async () => {
        const antes = _estado?.traer || 0;
        const r = await refrescar({ github: true, forzar: true });
        if (r?.error_red) global.toast(r.error_red, 'warning');
        else if (r && (r.traer || 0) <= antes) global.toast(r.traer ? T('Hay {n} cambios para traer', { n: r.traer }) : T('Ya tenés lo último'), 'info');
      } },
      ...(web ? ['-', { label: T('Abrir en GitHub'), icon: 'external-link', onSelect: () => global.open(web, '_blank', 'noopener') }] : []),
    ], { alinear: 'end', teclado });
  }

  // ── Actions ─────────────────────────────────────────────────────────
  function abrir(o) { return global.JarvisPublicarDialogo?.abrir?.(o || {}); }

  /** «Traer N»: never overwrites unsaved work; when it would, says which files. */
  async function traer(boton) {
    const pid = _pid;
    boton?.setAttribute('aria-busy', 'true');
    try {
      const d = await api('/traer', {}, pid);
      if (d.ok) {
        _poner(d.estado, pid);
        global.toast(d.traidos === 1 ? T('Se actualizó 1 archivo') : d.traidos ? T('Se actualizaron {n} archivos', { n: d.traidos }) : T('Ya tenés lo último'), 'success');
        return true;
      }
      if ((d.error.archivos || []).length) global.JarvisPublicarDialogo?.trabaTraer?.(d.error);
      else global.toast(decir(d.error), 'error', 9000);
    } catch (e) { global.toast(String(e.message || e), 'error'); }
    finally { boton?.removeAttribute('aria-busy'); }
    return false;
  }

  /** Sign in to GitHub in a terminal of this project; tells when it worked. */
  let _espera = 0;
  async function conectar() {
    let d;
    try { d = await api('/conectar', {}); } catch (e) { global.toast(String(e.message || e), 'error'); return false; }
    if (!d.ok) {
      if (d.url) global.open(d.url, '_blank', 'noopener');
      global.toast(decir(d.error), 'error', 9000);
      return false;
    }
    try { global.agregarTarjetaTerminal?.(d.terminal); global.actualizarVista?.(); } catch (_) {}
    global.toast(T('Seguí los pasos en la terminal «{n}»', { n: d.terminal.nombre }), 'info', 8000);
    const hasta = Date.now() + 8 * 60 * 1000;
    clearTimeout(_espera);
    const mirar = async () => {
      let g = null;
      try { g = await api('/gh?fresco=true'); } catch (_) {}
      if (g?.conectado) {
        refrescar({ github: true, forzar: true });
        global.toast(T('GitHub quedó conectado'), 'success', 10000, { accion: { texto: T('Publicar'), alHacer: () => abrir() } });
        return;
      }
      if (Date.now() < hasta) _espera = setTimeout(mirar, 4000);
    };
    _espera = setTimeout(mirar, 6000);
    return true;
  }

  // ── Lifecycle ───────────────────────────────────────────────────────
  function _proyecto(pid) {
    if (pid == null || String(pid) === String(_pid)) return;
    _pid = String(pid);
    _estado = null;
    clearTimeout(_tChecks); _tChecks = 0;
    _pintar();
    refrescar().then(() => refrescar({ github: true }));
  }
  function _tick() {
    clearTimeout(_timer);
    _timer = setTimeout(async () => { if (_seVe()) await refrescar(); _tick(); }, CADA_MS);
  }
  function init() {
    const q = new URLSearchParams(location.search).get('id');
    _proyecto(q);
    _tick();
    document.addEventListener('visibilitychange', () => { if (_seVe()) refrescar(); });
    global.addEventListener('jw-modo', () => { _pintar(); if (_seVe()) refrescar(); });
    global.addEventListener('jarvis:lang', _pintar);
    // The dock opening/closing «Cambios» moves the blue button.
    const dock = $('jw-dock'), pane = $('jw-pane-review');
    const obs = new MutationObserver(_pintar);
    if (dock) obs.observe(dock, { attributes: true, attributeFilter: ['hidden'] });
    if (pane) obs.observe(pane, { attributes: true, attributeFilter: ['hidden'] });
  }

  global.JarvisPublicar = {
    init, estado: () => _estado, pid: () => _pid, refrescar, abrir, traer, conectar, verPr, menuMas,
    version: () => global.JarvisPublicarDialogo?.version?.(),
    onProjectChanged: _proyecto,
    alCambiar(cb) { _oyentes.add(cb); return () => _oyentes.delete(cb); },
    poner: (e) => _poner(e, _pid), pintar: () => _pintar(),
    _u: { api, esc, T, Th, ico, luz, textoResumen, decir, esQa },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
