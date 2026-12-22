// JARVIS — window.JarvisSidebar: the list on the left. Projects (under the open one, its
// terminals), agents, and at the foot the update row (updater.js), the account (cuenta.js)
// and Ajustes. A row says ONE thing on its right: «Te espera», «Error», a spinner, or the dot
// of «finished, not seen». It reads the projects from JarvisLista, the terminals from
// JarvisEstados and the agents from their module, and repaints on their events.
(function (global) {
  'use strict';
  const P = global.JarvisSidebarPure;
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const esc = global.ui.esc;
  const $ = (id) => document.getElementById(id);
  const LS_ARCHIVADOS = 'jarvis.sb.archivados';
  const LS_PLEGADAS = 'jarvis.sb.plegadas';

  function _leer(k, def) { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; } }
  function _guardar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* no storage */ } }

  let _bots = [], _botActivo = null, _verArchivados = !!_leer(LS_ARCHIVADOS, 0), _plegadas = _leer(LS_PLEGADAS, {}) || {};
  const _shell = () => global.JarvisShell;
  const _error = (e) => global.toast?.(t('No se pudo: {m}').replace('{m}', () => t(e.message)), 'error');

  // ── A row ──────────────────────────────────────────────────────────
  function _marca(marca) {
    const palabra = global.JarvisEstados.palabra(marca);
    if (palabra) return `<span class="sb-marca">${esc(palabra)}</span>`;
    if (marca === 'trabajando') return `<span class="spinner sb-marca" role="img" aria-label="${esc(t('Trabajando'))}"></span>`;
    if (marca === 'fin') return `<span class="dot dot--accent sb-marca" role="img" aria-label="${esc(t('Terminó'))}"></span>`;
    return '';
  }
  /** `cara` = what stands for it when folded: the project's letter, the CLI's logo, a face. */
  function _fila({ clase, datos, cara, nombre, marca, tip, kbd, actual, menu, extra = '' }) {
    return `<div class="sb-fila ${clase}" ${datos} data-estado="${marca || ''}"${actual ? ' data-actual' : ''}>
      <button class="sb-ir" type="button"${actual ? ' aria-current="true"' : ''} data-tip="${esc(tip)}" data-tip-side="right"${kbd ? ` data-tip-kbd="${kbd}"` : ''}>
        <span class="sb-cara" aria-hidden="true">${cara}</span><span class="sb-n">${esc(nombre)}</span>${extra}${_marca(marca)}</button>
      ${menu ? `<button class="btn-icon btn-icon--sm sb-mas" type="button" tabindex="-1" aria-label="${esc(t('Más acciones'))}" data-tip="${esc(t('Más acciones'))}">${global.icon('dots-h', 14)}</button>` : ''}
    </div>`;
  }

  /** Paints `items` ({clave, html}) touching only what changed: a spinner keeps turning, the
   *  keyboard stays where it was. With `deslizar`, a row that changed place slides to it. */
  function _pintar(caja, items, deslizar) {
    const viejas = new Map([...caja.children].map((n) => [n.dataset.clave, n]));
    const antes = deslizar ? new Map([...viejas].map(([k, n]) => [k, n.getBoundingClientRect().top])) : null;
    let sig = caja.firstElementChild;
    for (const { clave, html } of items) {
      let n = viejas.get(clave);
      viejas.delete(clave);
      if (!n || n._html !== html) {
        const nueva = document.createRange().createContextualFragment(html).firstElementChild;
        nueva._html = html;
        nueva.dataset.clave = clave;
        if (n) {
          const foco = n.contains(document.activeElement);
          if (n === sig) sig = nueva;
          n.replaceWith(nueva);
          if (foco) nueva.querySelector('button')?.focus({ preventScroll: true });
        }
        n = nueva;
      }
      if (n === sig) sig = n.nextElementSibling; else caja.insertBefore(n, sig);
    }
    viejas.forEach((n) => n.remove());
    if (!antes || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const n of caja.children) {
      const d = (antes.get(n.dataset.clave) ?? NaN) - n.getBoundingClientRect().top;
      if (Math.abs(d) > 2) n.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: 160, easing: 'ease-out' });
    }
  }

  // ── Projects and terminals ─────────────────────────────────────────
  const _terminalActiva = () => document.querySelector('.terminal-card.activa')?.id.replace('terminal-card-', '');
  const _esMac = /Mac|iPhone|iPad/.test(navigator.platform || '');
  const _CHEV = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

  function pintarProyectos(deslizar) {
    const caja = $('sidebar-nav');
    if (!caja) return;
    const proyectos = global.JarvisLista.todos();
    if (!proyectos.length) {
      _pintar(caja, [{ clave: 'nada', html: `<p class="sb-nada">${esc(t('Todavía no hay proyectos.'))} <button class="link" type="button" data-sb="abrir">${esc(t('Abrir proyecto'))}</button></p>` }]);
      return;
    }
    const enAgente = _shell()?.modo?.() === 'agente', activa = _terminalActiva();
    const filas = P.filas({ proyectos, abierto: _shell()?.proyecto?.(), terminales: global.JarvisEstados.filas(), t, verArchivados: _verArchivados,
      orden: global.TerminalLayout?.orden?.(), marcaDe: global.JarvisEstados.deProyecto,
      ruta: (p) => global.JarvisRuta?.rutaCorta?.(p.ruta) || p.ruta });
    _pintar(caja, filas.map((f) => ({ clave: f.clave, html: _html(f, enAgente, activa) })), deslizar);
  }

  function _html(f, enAgente, activa) {
    if (f.tipo === 'archivados') {
      return `<button class="sb-archivados" type="button" data-sb="archivados" aria-expanded="${f.abiertos}">${esc(t('Archivados'))}${_CHEV}</button>`;
    }
    if (f.tipo === 'proyecto') {
      return _fila({ clase: `sb-proy${f.abierto ? ' abierto' : ''}${f.archivado ? ' sb-apagada' : ''}`, cara: `<span class="sb-letra">${esc(P.inicial(f.nombre))}</span>`,
        datos: `data-id="${esc(f.id)}" data-seccion="${esc(f.seccion)}" data-tid="${f.tid ?? ''}" draggable="true"`,
        nombre: f.nombre, marca: f.marca, tip: f.tip, menu: true, actual: f.abierto && !enAgente && activa == null,
        kbd: f.numero ? (_esMac ? `⌘${f.numero}` : `Ctrl ${f.numero}`) : '' });
    }
    return _fila({ clase: `sb-term${f.oculta ? ' sb-apagada' : ''}`, cara: global.cliLogo(f.cli, 14), datos: `data-tid="${esc(f.id)}" data-pid="${esc(f.pid)}"`,
      nombre: f.nombre, marca: f.marca, tip: f.tip, menu: true, actual: !enAgente && String(f.id) === activa,
      extra: f.oculta && !global.JarvisEstados.palabra(f.marca) ? `<span class="sb-mostrar">${esc(t('Mostrar'))}</span>` : '' });
  }

  // ── Agents ─────────────────────────────────────────────────────────
  // Their module owns the list and fires `jw-agentes`; until it loads, /api/bots.
  const _modulo = () => (global.JarvisAgentes && !global.JarvisAgentes.__puente ? global.JarvisAgentes : null);
  function bots() {
    const m = global.JarvisAgentes?.agentes?.();
    return (Array.isArray(m) && m.length ? m : _bots).filter((b) => b && !b.archivado).sort((a, b) => Number(a.id) - Number(b.id));
  }
  async function _leerBots() {
    if (_modulo()) return;
    try {
      const r = await fetch('/api/bots');
      if (r.ok) { _bots = (await r.json()).agentes || []; pintarAgentes(); global.JarvisBarra?.pintar?.(); }
    } catch { /* next time */ }
  }
  function pintarAgentes() {
    const caja = $('sb-agentes');
    if (!caja) return;
    const AP = global.JarvisAgentesPure, AV = global.JarvisAgentesAvatar;
    const lista = bots();
    if (!lista.length) {
      _pintar(caja, [{ clave: 'nada', html: `<p class="sb-nada">${esc(t('Trabajan por vos, con su propia memoria.'))} <button class="link" type="button" data-sb="crear-agente">${esc(t('Crear uno'))}</button></p>` }]);
      return;
    }
    _pintar(caja, lista.map((b) => {
      const marca = AP?.estado?.(b) || '';
      const que = marca === 'espera' || marca === 'error' ? AP?.previa?.(b, t) : '';
      return { clave: `a${b.id}`, html: _fila({ clase: 'sb-ag', datos: `data-bot="${esc(b.id)}"`, cara: AV?.svg ? AV.svg(b, { size: 18, quieto: true }) : esc(P.inicial(b.nombre)),
        nombre: b.nombre, marca, tip: [b.nombre, que].filter(Boolean).join('\n'), actual: String(b.id) === _botActivo }) };
    }));
  }
  function marcarAgente(id) { _botActivo = id == null ? null : String(id); pintarAgentes(); pintarProyectos(); }

  // ── Sections ───────────────────────────────────────────────────────
  function _aplicarPlegado() {
    document.querySelectorAll('.sb-titulo[data-plegar]').forEach((b) => {
      const p = !!_plegadas[b.dataset.plegar];
      b.setAttribute('aria-expanded', String(!p));
      b.closest('.sb-sec').toggleAttribute('data-plegada', p);
    });
  }

  // ── Mouse and keyboard ─────────────────────────────────────────────
  function _alHacerClic(e) {
    const accion = e.target.closest('[data-sb]')?.dataset.sb;
    if (accion === 'abrir') { global.JarvisProyectoNuevo.abrir(); return; }
    if (accion === 'crear-agente') { global.JarvisAgentes?.nuevo?.(); return; }
    if (accion === 'archivados') { _verArchivados = !_verArchivados; _guardar(LS_ARCHIVADOS, _verArchivados ? 1 : 0); pintarProyectos(); return; }
    const fila = e.target.closest('.sb-fila');
    if (!fila) return;
    const mas = e.target.closest('.sb-mas');
    if (mas) { _menu(fila, mas, e.detail === 0); return; }
    if (!e.target.closest('.sb-ir')) return;
    const { bot, tid, pid, id } = fila.dataset;
    if (bot) _shell()?.abrirAgente?.(bot);
    else if (pid) _irATerminal(fila, pid, tid);
    else if (tid) global.JarvisIrATerminal(id, tid);             // straight to the one that needs you
    else _shell()?.abrirProyecto?.(id);
  }
  async function _irATerminal(fila, pid, tid) {
    if (fila.classList.contains('sb-apagada')) await global.JarvisTarjetas?.mostrar?.(tid);
    global.JarvisIrATerminal(pid, tid);
  }
  function _menu(fila, ancla, teclado) {
    const { tid, pid, id } = fila.dataset;
    if (pid) global.JarvisTarjetas?.menu?.(ancla, tid, teclado);
    else if (id) global.ui.menu(ancla, global.JarvisLista.opciones(id), { teclado });
  }
  function _alMoverTeclas(e) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const filas = [...$('sb-scroll').querySelectorAll('.sb-ir')].filter((b) => b.offsetParent);
    const i = filas.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    filas[i + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  }

  // Dragging a project puts it in another place, or in another section (pinned, archived).
  function _cablearArrastre(caja) {
    let fila = null;
    const limpiar = () => caja.querySelectorAll('.drop-above, .drop-below').forEach((n) => n.classList.remove('drop-above', 'drop-below'));
    const sobre = (e) => { const f = fila && e.target.closest?.('.sb-proy'); return f && f !== fila ? f : null; };
    const arriba = (f, e) => { const r = f.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; };
    caja.addEventListener('dragstart', (e) => {
      fila = e.target.closest?.('.sb-proy');
      if (!fila) return;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', fila.dataset.id);
      fila.classList.add('dragging');
    });
    caja.addEventListener('dragover', (e) => {
      const f = sobre(e);
      if (!f) return;
      e.preventDefault();
      limpiar();
      f.classList.add(arriba(f, e) ? 'drop-above' : 'drop-below');
    });
    caja.addEventListener('dragend', () => { fila?.classList.remove('dragging'); limpiar(); fila = null; });
    caja.addEventListener('drop', (e) => {
      const f = sobre(e);
      if (!f) return;
      e.preventDefault();
      const seccion = f.dataset.seccion, id = fila.dataset.id;
      const ids = [...caja.querySelectorAll(`.sb-proy[data-seccion="${seccion}"]`)].map((n) => n.dataset.id).filter((x) => x !== id);
      ids.splice(ids.indexOf(f.dataset.id) + (arriba(f, e) ? 0 : 1), 0, id);
      global.JarvisLista.ordenar(seccion, ids).catch(_error);
    });
  }

  function init() {
    $('sb-nuevo')?.addEventListener('click', () => global.JarvisNuevoAgente());
    $('sb-abrir')?.addEventListener('click', () => global.JarvisProyectoNuevo.abrir());
    $('sb-crear-agente')?.addEventListener('click', () => global.JarvisAgentes?.nuevo?.());
    $('sb-ajustes')?.addEventListener('click', () => global.JarvisSettings?.open?.());
    const lista = $('sb-scroll');
    lista?.addEventListener('click', _alHacerClic);
    lista?.addEventListener('keydown', _alMoverTeclas);
    lista?.addEventListener('contextmenu', (e) => {
      const fila = e.target.closest('.sb-proy, .sb-term');
      if (!fila) return;
      e.preventDefault();
      _menu(fila, { x: e.clientX, y: e.clientY });
    });
    document.querySelectorAll('.sb-titulo[data-plegar]').forEach((b) => b.addEventListener('click', () => {
      _plegadas[b.dataset.plegar] = !_plegadas[b.dataset.plegar];
      _guardar(LS_PLEGADAS, _plegadas);
      _aplicarPlegado();
    }));
    _aplicarPlegado();
    _cablearArrastre($('sidebar-nav'));

    global.addEventListener('jw-proyectos', () => pintarProyectos(true));
    for (const ev of ['jw-estados', 'jw-mosaico', 'jw-terminal-activa']) global.addEventListener(ev, () => pintarProyectos());
    let deb = 0;
    global.addEventListener('jw-agentes', () => { clearTimeout(deb); deb = setTimeout(() => { pintarAgentes(); global.JarvisBarra?.pintar?.(); }, 60); });
    global.addEventListener('jw-modo', (e) => marcarAgente(e.detail?.modo === 'agente' ? e.detail.id : null));
    global.addEventListener('jarvis:lang', () => { pintarProyectos(); pintarAgentes(); });

    pintarProyectos(); pintarAgentes(); _leerBots();
    setInterval(() => { if (!document.hidden) _leerBots(); }, 30000);
  }

  global.JarvisSidebar = {
    pintarTerminales: () => pintarProyectos(), marcarAgente, bots,
    onProjectChanged: () => pintarProyectos(),
    refrescar: () => global.JarvisEstados.refrescar(),
    agentes: () => global.JarvisEstados.filas(),
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(window);
