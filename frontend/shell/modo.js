// JARVIS — window.JarvisShell: one permanent sidebar, two kinds of rows
// (contract shell ⇄ agentes, spec ade-diseno §9 option A).
//
//   · Selecting a PROJECT row shows the terminal workspace (main column) and the
//     project dock tabs (Navegador · Jarvis · Revisión · Archivos).
//   · Selecting an AGENT row shows that agent's chat in the main column
//     (#jw-agente-main) and its context in the dock (#jw-agente-dock). No
//     full-screen takeover, no «Volver».
//   · Ctrl+. toggles last project ⇄ last agent. URLs: ?id=<project> /
//     ?agente=<id>, pushState on every switch so browser Back works.
//
// The project side keeps living underneath (terminals stay attached; the
// mosaic is display:none and refits on return). workspace.js plugs its own
// navigation in with JarvisShell.conectar({...}). Pure decisions (URL ⇄ state,
// the toggle) are in `_pure`, tested in shell/__tests__/modo.test.js.
(function (global) {
  'use strict';

  // ── Pure ───────────────────────────────────────────────────────────
  const K_PROYECTO = 'jarvis.shell.ultimoProyecto';
  const K_AGENTE = 'jarvis.shell.ultimoAgente';

  /** URL query → {modo, proyecto, agente}. ?agente wins (it is the newer view). */
  function leerUrl(search) {
    const q = new URLSearchParams(search || '');
    const ag = q.get('agente');
    const id = q.get('id');
    if (ag !== null && ag !== '') return { modo: 'agente', proyecto: id || null, agente: ag };
    return { modo: 'proyecto', proyecto: id || null, agente: null };
  }

  /** Workspace URL for a view, keeping the QA observer flag (?qa=1). */
  function urlDe(modo, id, qa) {
    const base = modo === 'agente'
      ? `/workspace?agente=${encodeURIComponent(id)}`
      : `/workspace?id=${encodeURIComponent(id)}`;
    return qa ? `${base}&qa=1` : base;
  }

  /** Ctrl+. : where to go from the current view. Returns {modo, id} or
   *  {modo:'agente', id:null} when there is no agent to go to (caller offers
   *  to create one). `agentes` = ids that still exist (most recent first). */
  function alternar(estado) {
    const e = estado || {};
    const existe = (id) => id != null && (e.agentes || []).map(String).includes(String(id));
    if (e.modo === 'agente') return { modo: 'proyecto', id: e.ultimoProyecto != null ? String(e.ultimoProyecto) : null };
    if (existe(e.ultimoAgente)) return { modo: 'agente', id: String(e.ultimoAgente) };
    const primero = (e.agentes || [])[0];
    return { modo: 'agente', id: primero != null ? String(primero) : null };
  }

  /** The project to load underneath an agent URL with no ?id: the remembered
   *  one if it still exists and is not archived, else the most recently opened. */
  function proyectoInicial(proyectos, recordado) {
    const vivos = (Array.isArray(proyectos) ? proyectos : []).filter((p) => p && (p.seccion || 'active') !== 'archived');
    if (recordado != null && vivos.some((p) => String(p.id) === String(recordado))) return String(recordado);
    if (!vivos.length) return null;
    const orden = vivos.slice().sort((a, b) => String(b.ultimo_acceso || '').localeCompare(String(a.ultimo_acceso || ''))
      || (Number(b.id) - Number(a.id)));
    return String(orden[0].id);
  }

  const pure = { leerUrl, urlDe, alternar, proyectoInicial, K_PROYECTO, K_AGENTE };
  global.JarvisShellPure = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  // ── DOM ────────────────────────────────────────────────────────────
  const $ = (id) => document.getElementById(id);
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const leer = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const guardar = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, String(v)); } catch { /* sin storage */ } };
  const esQa = () => new URLSearchParams(location.search).has('qa');

  let _modo = 'proyecto';
  let _agente = null;
  let _host = {};          // { proyecto(), irAProyecto(id), refit() } — workspace.js
  let _montado = false;
  let _crumbAg = null;     // override from the agents view (breadcrumb())

  function _A() { return global.JarvisAgentes; }

  function _emitir() {
    global.dispatchEvent(new CustomEvent('jw-modo', { detail: { modo: _modo, id: _modo === 'agente' ? _agente : (_host.proyecto?.() ?? null) } }));
  }

  function _nombreAgente(id) {
    const lista = global.JarvisSidebar?.bots?.() || _A()?.agentes?.() || [];
    const a = lista.find((x) => String(x.id) === String(id));
    return a ? a.nombre : '';
  }

  function _pintarCrumb() {
    const proy = $('jw-crumb-proy'), ag = $('jw-crumb-ag'), tit = $('jw-crumb-ag-t');
    if (proy) proy.hidden = _modo === 'agente';
    if (ag) ag.hidden = _modo !== 'agente';
    if (tit && _modo === 'agente') tit.textContent = _crumbAg || _nombreAgente(_agente) || '';
    const lay = $('jw-layout-btn');
    if (lay) lay.hidden = _modo === 'agente';
  }

  /** Mount the two hosts in the agents module, once (contract shell ⇄ agentes). */
  function montar() {
    if (_montado) return;
    const A = _A();
    if (!A || typeof A.montar !== 'function') return;
    A.init?.();
    A.montar($('jw-agente-main'), $('jw-agente-dock'));
    _montado = true;
  }

  function abrirAgente(id, opts = {}) {
    if (id == null || id === '') return;
    id = String(id);
    const A = _A();
    montar();
    const eraProyecto = _modo !== 'agente';
    _modo = 'agente';
    _agente = id;
    _crumbAg = null;
    guardar(K_AGENTE, id);
    document.body.classList.add('jw-modo-agente');
    const cont = $('jw-content');
    if (cont) cont.dataset.modo = 'agente';
    const main = $('jw-agente-main'), dock = $('jw-agente-dock');
    if (main) main.hidden = false;
    if (dock) dock.hidden = false;
    global.JarvisDock?.setModo?.('agente');
    _pintarCrumb();
    if (opts.push !== false) {
      const url = urlDe('agente', id, esQa());
      if (location.pathname + location.search !== url) history.pushState({ agente: id }, '', url);
    }
    A?.abrir?.(id);
    global.JarvisSidebar?.marcarAgente?.(id);
    if (eraProyecto) global.TerminalLayout?.setInteracting?.(false);
    _emitir();
  }

  async function abrirProyecto(id, opts = {}) {
    const actual = _host.proyecto?.();
    const destino = id != null ? String(id) : (actual != null ? String(actual) : leer(K_PROYECTO));
    const eraAgente = _modo === 'agente';
    if (eraAgente) {
      _modo = 'proyecto';
      _crumbAg = null;
      _A()?.cerrar?.();
      document.body.classList.remove('jw-modo-agente');
      const cont = $('jw-content');
      if (cont) cont.dataset.modo = 'proyecto';
      const main = $('jw-agente-main'), dock = $('jw-agente-dock');
      if (main) main.hidden = true;
      if (dock) dock.hidden = true;
      global.JarvisDock?.setModo?.('proyecto');
      global.JarvisSidebar?.marcarAgente?.(null);
      _pintarCrumb();
    }
    if (destino != null && String(destino) !== String(actual)) {
      await _host.irAProyecto?.(destino, { push: opts.push });
    } else if (eraAgente && opts.push !== false && actual != null) {
      history.pushState({ projectId: String(actual) }, '', urlDe('proyecto', actual, esQa()));
    }
    // The mosaic was display:none: lay it out and refit once it is visible.
    if (eraAgente) requestAnimationFrame(() => _host.refit?.());
    _emitir();
  }

  function alternarVista() {
    const lista = (global.JarvisSidebar?.bots?.() || _A()?.agentes?.() || []).filter((a) => !a.archivado);
    const d = alternar({
      modo: _modo,
      ultimoProyecto: _host.proyecto?.() ?? leer(K_PROYECTO),
      ultimoAgente: _agente || leer(K_AGENTE),
      agentes: lista.map((a) => a.id),
    });
    if (d.modo === 'proyecto') return abrirProyecto(d.id);
    if (d.id == null) { _A()?.nuevo?.(); return; }
    return abrirAgente(d.id);
  }

  /** Open / close / query the right dock (in agent mode: the agent context). */
  function dock(abierto) {
    const D = global.JarvisDock;
    if (!D) return false;
    if (abierto === undefined) return !!D.isOpen?.();
    if (abierto) D.open?.(); else D.close?.();
    return !!D.isOpen?.();
  }

  /** The agents view names where it is: «Agentes / Ana / Ajustes». The
   *  «Agentes» segment is already the crumb's link, so it is not repeated. */
  function breadcrumb(texto) {
    if (texto == null) { _crumbAg = null; _pintarCrumb(); return; }
    const partes = String(texto).split(' / ').map((x) => x.trim()).filter(Boolean);
    if (partes.length > 1 && (partes[0] === t('Agentes') || partes[0] === 'Agentes')) partes.shift();
    _crumbAg = partes.join(' / ');
    _pintarCrumb();
  }

  global.JarvisShell = {
    _pure: pure,
    modo: () => _modo,
    agente: () => (_modo === 'agente' ? _agente : null),
    proyecto: () => (_host.proyecto?.() ?? null),
    abrirAgente, abrirProyecto, alternar: alternarVista, dock, breadcrumb, montar,
    /** workspace.js: { proyecto: () => id, irAProyecto: async (id, {push}) => …, refit: () => … } */
    conectar(host) { _host = Object.assign({}, _host, host || {}); },
    recordarProyecto(id) { if (id != null) guardar(K_PROYECTO, id); },
    url: (modo, id) => urlDe(modo, id, esQa()),
    refrescarCrumb: () => _pintarCrumb(),   // the agent list changed: its name may have too
  };

  // The crumb's «Agentes» goes back to the agents list (the agents module may
  // own a list view; otherwise it just focuses the sidebar section).
  document.addEventListener('click', (e) => {
    if (!e.target.closest?.('#jw-crumb-agentes')) return;
    const A = _A();
    if (typeof A?.inicio === 'function') A.inicio();
    else global.JarvisSidebar?.enfocarAgentes?.();
  });
  global.addEventListener('jarvis:lang', () => { if (_modo === 'agente') _pintarCrumb(); });
})(typeof window !== 'undefined' ? window : globalThis);
