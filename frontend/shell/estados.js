// JARVIS — window.JarvisEstados: how every terminal of every project is, from ONE source.
// The list on the left, the terminals' headers and the search read it and nothing else.
//
// Level: GET /api/agentes every 4 s (and right after an event that changes it). Edge: the WS
// event `terminal_estado`, which arrives before the next level. Each row carries `marca`:
//   espera (needs you) · error · trabajando · fin (finished, nobody looked yet) · ''
// and `porque` (its question, or the reason). Window event `jw-estados` when anything changes.
(function (global) {
  'use strict';

  // ── Pure ───────────────────────────────────────────────────────────
  const URGENCIA = { espera: 4, error: 3, trabajando: 2, fin: 1 };
  const PALABRA = { espera: 'Te espera', error: 'Error' };

  /** A level just read: an edge that arrived after the request left is newer than it. */
  function aplicarNivel(filas, edges, pedido) {
    return (Array.isArray(filas) ? filas : []).filter((f) => f && f.id != null).map((f) => {
      const e = edges.get(String(f.id));
      return e && e.ts > pedido ? Object.assign({}, f, e.datos) : f;
    });
  }

  /** What a project's row says when its terminals aren't listed under it: the most urgent
   *  mark of them, and which terminal it is. */
  function deProyecto(filas, pid) {
    let mejor = null;
    for (const f of filas || []) {
      if (String(f.project_id) !== String(pid) || f.servicio || !f.marca) continue;
      if (!mejor || URGENCIA[f.marca] > URGENCIA[mejor.marca]) mejor = f;
    }
    return mejor ? { marca: mejor.marca, tid: mejor.id, porque: mejor.porque || '' } : { marca: '', tid: null, porque: '' };
  }

  /** What makes the screen change (not the seconds that go by). */
  const firma = (filas) => JSON.stringify((filas || []).map((f) => [f.id, f.project_id, f.nombre, f.titulo, f.marca, f.porque,
    f.cerrada, f.segundo_plano, f.tipo_ia, f.tarea && f.tarea.texto]));

  const pure = { URGENCIA, PALABRA, aplicarNivel, deProyecto, firma };
  global.JarvisEstadosPure = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  // ── Live ───────────────────────────────────────────────────────────
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  let _filas = [], _firma = '', _cargado = false, _pedido = null, _deb = 0;
  const _edges = new Map();        // tid → {ts, datos}

  function _avisar() {
    const f = firma(_filas);
    if (f === _firma && _cargado) return;
    _firma = f; _cargado = true;
    global.dispatchEvent(new CustomEvent('jw-estados'));
  }

  function refrescar() {
    if (_pedido) return _pedido;
    const inicio = performance.now();
    _pedido = fetch('/api/agentes').then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => {
        _filas = aplicarNivel(d.agentes, _edges, inicio);
        for (const [k, e] of _edges) if (e.ts <= inicio) _edges.delete(k);
        _avisar();
        global.dispatchEvent(new CustomEvent('jw-agentes-vivos', { detail: { agentes: _filas } }));
      })
      .catch(() => { /* the server is restarting: the next one brings it */ })
      .finally(() => { _pedido = null; });
    return _pedido;
  }
  /** After something changed: one reading for a burst of events. */
  function pedir() { clearTimeout(_deb); _deb = setTimeout(refrescar, 300); }

  function edge(tid, datos) {
    const k = String(tid);
    _edges.set(k, { ts: performance.now(), datos });
    if (!_filas.some((f) => String(f.id) === k)) { pedir(); return; }      // one we hadn't heard of
    _filas = _filas.map((f) => (String(f.id) === k ? Object.assign({}, f, datos) : f));
    _avisar();
  }

  const palabra = (marca) => (PALABRA[marca] ? t(PALABRA[marca]) : '');
  const fila = (tid) => _filas.find((f) => String(f.id) === String(tid)) || null;
  function de(tid) {
    const f = fila(tid), marca = f?.marca || '';
    return { marca, porque: f?.porque || '', cerrada: !!f?.cerrada, texto: palabra(marca) };
  }

  /** The person is looking at it: «finished» stops being news, here and in other windows. */
  function visto(tid) {
    if (fila(tid)?.marca !== 'fin') return;
    edge(tid, { marca: '', porque: '' });
    fetch(`/api/agentes/${encodeURIComponent(tid)}/visto`, { method: 'POST' }).catch(() => { /* the next look says it again */ });
  }

  global.JarvisEventos?.on('terminal_estado', (d) => edge(d.terminal_id, { marca: d.marca || '', porque: d.porque || '', cerrada: !!d.cerrada }));

  function iniciar() {
    refrescar();
    setInterval(() => { if (!document.hidden) refrescar(); }, 4000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) pedir(); });
  }

  global.JarvisEstados = { _pure: pure, iniciar, refrescar, pedir, edge, visto, de, fila, palabra,
    filas: () => _filas.slice(), deProyecto: (pid) => deProyecto(_filas, pid) };
})(typeof window !== 'undefined' ? window : globalThis);
