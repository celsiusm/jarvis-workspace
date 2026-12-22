// JARVIS — window.JarvisBarra: the left end of the title bar, where you are. One button with
// the open project (or the open agent) whose menu switches to another one and has what can
// be done with it; next to it, the branch when it says something.
(function (global) {
  'use strict';
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const $ = (id) => document.getElementById(id);
  const MAX_EN_MENU = 8;
  let _detalle = '';        // agent view: the page of the agent that is open («Ajustes»)

  const _agente = () => {
    const id = global.JarvisShell?.agente?.();
    return id == null ? null : { id, nombre: (global.JarvisSidebar?.bots?.() || []).find((b) => String(b.id) === String(id))?.nombre || '' };
  };

  function pintar() {
    const b = $('jw-donde');
    if (!b) return;
    const ag = _agente(), p = global.JarvisLista?.actual?.();
    const nombre = ag ? ag.nombre : p?.nombre || '';
    b.hidden = !nombre;
    $('jw-donde-n').textContent = nombre;
    b.dataset.tip = ag ? '' : p?.ruta || '';
    const sub = $('jw-rama');
    const G = global.JarvisPublicar;
    sub.textContent = ag ? _detalle : p && String(G?.pid?.()) === String(p.id) ? G.rama() : '';
    sub.classList.toggle('jw-rama--texto', !!ag);
    if (nombre) document.title = `${nombre} — Jarvis`;
  }

  function _menuProyecto() {
    const L = global.JarvisLista, p = L.actual();
    if (!p) return [];
    const otros = L.todos().filter((x) => x.seccion !== 'archived');
    const cambiar = otros.slice(0, MAX_EN_MENU).map((x, i) => ({ label: x.nombre, checked: x.id === p.id, kbd: `Ctrl ${i + 1}`,
      onSelect: () => global.JarvisShell.abrirProyecto(x.id) }));
    if (otros.length > MAX_EN_MENU) cambiar.push({ label: t('Buscar otro…'), icon: 'search', kbd: 'Ctrl K', onSelect: () => global.JarvisPaleta?.abrir?.() });
    return [{ group: t('Proyectos') }, ...cambiar,
      { label: t('Abrir proyecto…'), icon: 'plus', kbd: 'Ctrl Shift O', onSelect: () => global.JarvisProyectoNuevo.abrir() },
      '-', { group: p.nombre }, ...L.opciones(p.id)];
  }
  function _menuAgente(ag) {
    return [{ group: t('Agentes') },
      ...(global.JarvisSidebar?.bots?.() || []).map((b) => ({ label: b.nombre, checked: String(b.id) === String(ag.id), onSelect: () => global.JarvisShell.abrirAgente(b.id) })),
      { label: t('Crear agente'), icon: 'plus', onSelect: () => global.JarvisAgentes?.nuevo?.() },
      '-', { label: t('Volver al proyecto'), icon: 'folder', kbd: 'Ctrl .', onSelect: () => global.JarvisShell.abrirProyecto() }];
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('jw-donde')?.addEventListener('click', (e) => {
      const ag = _agente();
      global.ui.menu($('jw-donde'), ag ? _menuAgente(ag) : _menuProyecto(), { teclado: e.detail === 0, clase: 'jw-donde-menu' });
    });
    $('jw-buscar')?.addEventListener('click', () => global.JarvisPaleta?.abrir?.());
    for (const k of document.querySelectorAll('.jw-bar .kbd, .jw-strip .kbd')) k.textContent = global.ui.kbd(k.textContent);      // ⌘ on a Mac
    global.JarvisPublicar?.alCambiar?.(pintar);
    pintar();
  });
  for (const ev of ['jw-proyectos', 'jw-modo', 'jarvis:lang']) global.addEventListener(ev, pintar);

  global.JarvisBarra = { pintar, detalle(texto) { _detalle = texto || ''; pintar(); } };
})(window);
