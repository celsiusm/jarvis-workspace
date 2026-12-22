// JARVIS — window.JarvisLista: the projects (GET /api/projects), their order and what can
// be done with each. It paints nothing: sidebar.js draws the rows and shell/barra.js the
// title bar, on the window event `jw-proyectos`.
(function (global) {
  'use strict';
  const P = global.JarvisSidebarPure;
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const LS_RECLAMOS = 'jarvis.reclamos';

  let _proyectos = [], _firma = '';
  const _esActual = (id) => String(id) === String(global.JarvisShell?.proyecto?.());
  const por = (id) => _proyectos.find((p) => String(p.id) === String(id)) || null;
  const actual = () => por(global.JarvisShell?.proyecto?.());

  async function _api(ruta, metodo, body) {
    const r = await fetch(ruta, metodo && { method: metodo, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error(typeof d?.detail === 'string' ? d.detail : `HTTP ${r.status}`);
    return d;
  }

  async function cargar() {
    try {
      const nuevos = await _api('/api/projects');
      const firma = JSON.stringify(nuevos);
      if (firma === _firma) return;
      _firma = firma;
      _proyectos = nuevos;
      global.dispatchEvent(new CustomEvent('jw-proyectos'));
    } catch { /* the server is restarting: `projects_update` brings it */ }
  }

  // ── Order ──────────────────────────────────────────────────────────
  async function ordenar(seccion, ids) {
    await _api('/api/projects/reorder', 'POST', { seccion, ids: ids.map(Number) });
    await cargar();
  }

  // One that starts working climbs over the quiet ones above it. Pinned projects stay where
  // the person put them.
  let _trabajan = new Set(), _cola = Promise.resolve();
  function _alCambiarEstados() {
    const ahora = new Set(_proyectos.filter((p) => global.JarvisEstados.deProyecto(p.id).marca === 'trabajando').map((p) => String(p.id)));
    const nuevos = [...ahora].filter((id) => !_trabajan.has(id));
    _trabajan = ahora;
    for (const id of nuevos) _cola = _cola.then(() => _subir(id)).catch(() => {});
  }
  async function _subir(id) {
    if (por(id)?.seccion !== 'active') return;
    let reclamos = {};
    try { reclamos = JSON.parse(localStorage.getItem(LS_RECLAMOS) || '{}') || {}; } catch { /* none */ }
    const r = P.subir(_proyectos.filter((p) => p.seccion === 'active').map((p) => p.id), id, (x) => _trabajan.has(String(x)), reclamos);
    if (!r) return;
    try { localStorage.setItem(LS_RECLAMOS, JSON.stringify(r.reclamos)); } catch { /* no storage */ }
    await ordenar('active', r.ids);
  }

  // ── What can be done with a project ────────────────────────────────
  const _intentar = (hacer) => async () => {
    try { await hacer(); } catch (e) { global.toast?.(t('No se pudo: {m}').replace('{m}', () => t(e.message)), 'error'); }
  };
  const _seccion = (id, seccion) => _api(`/api/projects/${id}/section`, 'PATCH', { seccion }).then(cargar);

  async function _renombrar(p) {
    const nombre = await global.pedirTexto('', { titulo: t('Renombrar proyecto'), valor: p.nombre, confirmText: t('Guardar') });
    if (!nombre || nombre === p.nombre) return;
    await _api(`/api/projects/${p.id}/rename`, 'PATCH', { nombre });
    await cargar();
  }
  async function _copiarRuta(p) {
    try { await navigator.clipboard.writeText(p.ruta); global.toast?.(t('Ruta copiada'), 'success'); }
    catch { global.toast?.(p.ruta, 'info'); }
  }
  /** The one to show when the open project leaves the list. */
  const _otro = (id) => _proyectos.find((p) => p.seccion !== 'archived' && String(p.id) !== String(id)) || null;

  async function _archivar(p) {
    const eraActual = _esActual(p.id), antes = p.seccion;
    await _seccion(p.id, 'archived');
    const otro = eraActual && _otro(p.id);
    if (otro) await global.JarvisIrAProyecto(otro.id);
    global.toast?.(t('«{n}» archivado').replace('{n}', () => p.nombre), 'info', null, { asunto: 'proyecto', accion: { texto: t('Deshacer'),
      alHacer: _intentar(async () => { await _seccion(p.id, antes); if (otro) await global.JarvisIrAProyecto(p.id); }) } });
  }
  async function _quitar(p) {
    if (!(await global.confirmar(t('Se cierran sus terminales. La carpeta no se toca: podés volver a abrirla cuando quieras.'),
      { titulo: t('¿Quitar «{n}» de la lista?').replace('{n}', () => p.nombre), confirmText: t('Quitar') }))) return;
    await _api(`/api/projects/${p.id}?keep_folder=true`, 'DELETE');
    if (_esActual(p.id)) {
      const otro = _otro(p.id);
      if (!otro) { location.href = '/'; return; }
      await global.JarvisIrAProyecto(otro.id);
    }
    await cargar();
  }

  /** Menu items of a project. For the open one, also what only makes sense inside it. */
  function opciones(id) {
    const p = por(id);
    if (!p) return [];
    const esActual = _esActual(id), archivado = p.seccion === 'archived';
    const github = esActual ? global.JarvisPublicar?.opciones?.() || [] : [];
    return [
      esActual ? null : { label: t('Abrir'), icon: 'folder', onSelect: () => global.JarvisIrAProyecto(id) },
      esActual ? null : { label: t('Nueva terminal acá'), icon: 'terminal', onSelect: async () => { await global.JarvisIrAProyecto(id); global.JarvisNuevoAgente(); } },
      esActual && global.JarvisMemory?.abrir ? { label: t('Memoria del proyecto'), icon: 'file', onSelect: () => global.JarvisMemory.abrir() } : null,
      { label: t('Renombrar'), icon: 'edit', onSelect: _intentar(() => _renombrar(p)) },
      { label: t('Copiar ruta'), icon: 'copy', onSelect: () => _copiarRuta(p) },
      archivado ? null : p.seccion === 'pinned'
        ? { label: t('Desfijar'), icon: 'pin', onSelect: _intentar(() => _seccion(id, 'active')) }
        : { label: t('Fijar arriba'), icon: 'pin', onSelect: _intentar(() => _seccion(id, 'pinned')) },
      ...(github.length > 1 ? [{ group: 'GitHub' }] : []), ...github,
      '-',
      archivado ? { label: t('Desarchivar'), icon: 'archive', onSelect: _intentar(() => _seccion(id, 'active')) }
        : { label: t('Archivar'), icon: 'archive', onSelect: _intentar(() => _archivar(p)) },
      archivado && { label: t('Quitar de la lista'), icon: 'x', danger: true, onSelect: _intentar(() => _quitar(p)) },
    ].filter(Boolean);
  }

  global.addEventListener('jw-estados', _alCambiarEstados);
  global.JarvisEventos?.on('projects_update', cargar);

  global.JarvisLista = { cargar, todos: () => _proyectos.slice(), por, actual, ordenar, opciones };
  global.JarvisProyectos = () => _proyectos.slice();
  global.JarvisProyecto = actual;      // the open one: {id, nombre, ruta, branch, …} | null
})(window);
