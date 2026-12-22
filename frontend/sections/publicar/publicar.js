// JARVIS — «Guardar» / «Publicar»: from the changed files to GitHub.
//
// This file owns the state of the project towards GitHub (the ONE poll the title bar
// and the «Cambios» tab share: GET /publicar/estado, 10 s while visible, local and
// cheap), paints #jw-publicar and runs the actions that need no dialog. The bar has one
// button to go on, and only when there is something to save or push. The dialogs live in
// publicar-dialogo.js, the pull request panel in publicar-pr.js.
//
// GitHub itself is asked only when a project opens, every 10 min while visible,
// every 20 s while the checks of a visible PR are running, and on demand.
//
//   window.JarvisPublicar = { estado(), rama() (for the title bar), refrescar({github}), abrir(opts), traer(btn),
//     opciones() (menu items about GitHub), conectar(), alCambiar(cb) }.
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
  const _sinLeer = new Map();          // PR number → why GitHub didn't answer about it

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
      p._visto = _visto.get(p.numero); p._ahora = ahora; p._falla = _sinLeer.get(p.numero);
    }
    _pintar();
    _programarChecks();
    for (const cb of _oyentes) { try { cb(e); } catch (err) { console.error(err); } }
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
    let d;
    try { d = await api(`/pr/${numero}`, undefined, pid); } catch (e) { d = { ok: false, error: { texto: String(e.message || e) } }; }
    if (d.ok) _sinLeer.delete(numero); else _sinLeer.set(numero, d.error?.codigo === 'otro' ? T('GitHub no contestó.') : d.error?.texto || '');
    _poner(d.estado || _estado, pid);
    return d;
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
    _btn.traer = mk('pb-traer', 'btn btn--sm', `${ico('download', 14)}<span class="pb-lbl"></span>`, () => traer(_btn.traer));
    _btn.pr = mk('pb-pr', 'btn btn--sm btn--ghost', '<span class="pb-luz"></span><span></span>', () => { global.JarvisPublicarPr?.popover?.(_btn.pr); });
    _btn.ir = mk('pb-ir', 'btn btn--sm', '', () => abrir());
  }
  // Only when it changes: tip.js re-shows a tooltip whose text is written again.
  const _tip = (b, tip) => { if (b.dataset.tip !== tip && b.getAttribute('aria-expanded') !== 'true') { b.setAttribute('data-tip', tip); b.setAttribute('aria-label', tip); } };
  const IR = {
    guardar: ['Guardar', 'Guardar los cambios como una versión'],
    publicar: ['Publicar', 'Guardar los cambios y llevarlos a GitHub'],
    subir: ['Subir', 'Subir a GitHub lo que ya guardaste'],
  };

  function _pintar() {
    const host = $('jw-publicar');
    if (!host) return;
    _crear();
    const b = P.barra(_estado), hijos = [];
    if ((global.JarvisShell?.modo?.() ?? 'proyecto') === 'proyecto') {
      if (b.traer) {
        const n = b.traer;
        _btn.traer.lastElementChild.textContent = T('Traer');
        _tip(_btn.traer, b.mezclado ? T('Actualizar tus archivos con lo que se mezcló')
          : n === 1 ? T('Hay 1 cambio en GitHub que no tenés') : T('Hay {n} cambios en GitHub que no tenés', { n }));
        hijos.push(_btn.traer);
      }
      if (b.prs.length) {
        const uno = b.prs.length === 1;
        _btn.pr.firstElementChild.innerHTML = luz(b.resumen);
        _btn.pr.lastElementChild.textContent = uno ? `PR ${b.prs[0].numero}` : `${b.prs.length} PR`;
        _tip(_btn.pr, uno ? `${b.prs[0].titulo || `PR ${b.prs[0].numero}`} · ${textoResumen(b.resumen)}` : textoResumen(b.resumen));
        hijos.push(_btn.pr);
      }
      if (b.ir) {
        const [texto, tip] = IR[b.ir];
        if (_btn.ir.textContent !== T(texto)) _btn.ir.textContent = T(texto);
        _tip(_btn.ir, T(tip));
        if (b.ocupado) _btn.ir.setAttribute('aria-busy', 'true'); else _btn.ir.removeAttribute('aria-busy');
        hijos.push(_btn.ir);
      }
    }
    const ya = [...host.children];
    if (ya.length !== hijos.length || ya.some((x, i) => x !== hijos[i])) host.replaceChildren(...hijos);
  }

  function luz(resumen) {
    if (resumen === 'corriendo') return '<span class="spinner"></span>';
    return `<span class="dot${resumen === 'ok' ? ' dot--run' : resumen === 'fallo' ? ' dot--err' : ''}"></span>`;
  }
  function textoResumen(r) {
    return r === 'corriendo' ? T('Los checks están corriendo') : r === 'fallo' ? T('Hay un check que falla')
      : r === 'ok' ? T('Los checks están bien') : T('Sin checks');
  }

  /** What can be done with GitHub besides saving, as `ui.menu` items: the project's menu,
   *  the search and the dialog show them. Empty while nothing applies. */
  function opciones() {
    const e = _estado || {}, web = e.remoto?.web;
    if (!e.git || e.nuevo) return [];
    if (!e.remoto) return [{ label: T('Subir a GitHub…'), icon: 'upload', onSelect: () => abrir({ destino: 'subir' }) }];
    return [
      { label: T('Nueva versión…'), icon: 'sparkles', onSelect: () => global.JarvisPublicarDialogo?.version?.() },
      { label: T('Buscar novedades en GitHub'), icon: 'refresh', onSelect: async () => {
        const antes = _estado?.traer || 0;
        const r = await refrescar({ github: true, forzar: true });
        if (r?.error_red) global.toast(r.error_red, 'warning');
        else if (r && (r.traer || 0) <= antes) global.toast(r.traer ? T('Hay {n} cambios para traer', { n: r.traer }) : T('Ya tenés lo último'), 'info');
      } },
      ...(web ? [{ label: T('Abrir en GitHub'), icon: 'external-link', onSelect: () => global.open(web, '_blank', 'noopener') }] : []),
    ];
  }

  // ── Actions ─────────────────────────────────────────────────────────
  function abrir(o) { return global.JarvisPublicarDialogo?.abrir?.(o || {}); }

  /** «Traer»: never overwrites unsaved work; when it would, says which files. */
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
        // Its terminal did its job; the last command it runs (`gh auth setup-git`) takes a moment.
        setTimeout(() => fetch(`/api/terminals/${d.terminal.id}`, { method: 'DELETE' }).catch(() => {}), 2500);
        global.toast(T('GitHub quedó conectado'), 'success', 60000, { accion: { texto: T('Seguir'), alHacer: () => abrir({ destino: _estado?.remoto ? undefined : 'subir' }) } });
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
    if (_pid != null) global.JarvisPublicarDialogo?.cerrar?.();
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
  }

  global.JarvisPublicar = {
    init, estado: () => _estado, pid: () => _pid, refrescar, abrir, traer, conectar, verPr, opciones,
    onProjectChanged: _proyecto,
    rama: () => P.ramaQueDice(_estado),
    alCambiar(cb) { _oyentes.add(cb); return () => _oyentes.delete(cb); },
    poner: (e, pid = _pid) => _poner(e, pid), pintar: () => _pintar(),
    _u: { api, esc, T, Th, ico, luz, textoResumen, decir, esQa },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
