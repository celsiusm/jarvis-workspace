'use strict';
// JARVIS — The card of a terminal: its header (your name for it · what it is doing
// · whether it needs you), its menu, renaming, creating and closing.
//
// The pure part (`JarvisTarjetas._pure`) decides what the header says from ONE
// source: the row of GET /api/agentes that the sidebar already polls (event
// `jw-agentes-vivos` → `niveles()`), plus the WS edges that arrive before it.
// Like terminal.js, the functions the shell calls are plain globals:
// agregarTarjetaTerminal, actualizarVista, eliminarTerminal, …

(function (root) {
  const _id = (s) => s;

  /** What a card says. `a` = its row of /api/agentes (or null), `extra` =
   *  {trabajando, aviso: 'fin'|'mensaje'|'espera'|'error'|''} (WS edges, not seen yet).
   *  → {estado: trabajando|espera|error|fin|'', texto: words in the header,
   *     porque: the question or the reason ('' when there is none)}. */
  function estadoTarjeta(a, extra, t) {
    const tr = t || _id, x = extra || {}, at = (a && a.atencion) || {};
    const motivo = at.motivo || (a && a.estado === 'esperando' ? 'espera' : '');
    if (motivo === 'espera' || (x.aviso === 'espera' && !x.trabajando && !motivo)) {
      return { estado: 'espera', texto: tr('Te necesita'), porque: (a && a.pregunta && a.pregunta.pregunta) || '' };
    }
    if (motivo === 'limite') return { estado: 'error', texto: tr('Sin cuota'), porque: at.detalle || '' };
    if (motivo) return { estado: 'error', texto: motivo === 'bloqueado' ? tr('Se trabó') : tr('Con error'), porque: at.detalle || '' };
    if (a && a.estado === 'caido') return { estado: 'error', texto: tr('Se cerró'), porque: tr('El programa del agente se cerró') };
    if (x.trabajando || (a && a.estado === 'arrancando' && a.tipo_ia !== 'manual')) return { estado: 'trabajando', texto: '', porque: '' };
    if (x.aviso === 'error') return { estado: 'error', texto: tr('Con error'), porque: '' };
    if (x.aviso === 'fin') return { estado: 'fin', texto: tr('Terminó'), porque: '' };
    if (x.aviso === 'mensaje') return { estado: 'fin', texto: tr('Tiene un mensaje'), porque: '' };
    return { estado: '', texto: '', porque: '' };
  }

  /** The tooltip of the logo: which CLI it is and how it is, in words. */
  function tipLogo(cli, e, t) {
    const tr = t || _id;
    const como = e.estado === 'trabajando' ? tr('trabajando') : e.texto ? e.texto.toLowerCase() : tr('en reposo');
    return `${cli} · ${como}${e.porque ? `: ${e.porque}` : ''}`;
  }

  /** The detail next to the name — nothing when it only says the name again (a
   *  terminal is born named after the first words of its task). */
  function detalleUtil(nombre, detalle) {
    const n = String(nombre || '').trim().toLowerCase(), d = String(detalle || '').trim();
    return n && d.toLowerCase().startsWith(n) ? '' : d;
  }

  const _pure = { estadoTarjeta, tipLogo, detalleUtil };
  root.JarvisTarjetas = { _pure };
  if (typeof module !== 'undefined' && module.exports) module.exports = _pure;
})(typeof window !== 'undefined' ? window : globalThis);

(function () {
  if (typeof document === 'undefined') return;      // Node: only the pure part
  const JT = window.JarvisTarjetas;
  const _tt = (s) => (window.JarvisI18n?.t ? window.JarvisI18n.t(s) : s);
  const _escT = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const _CLI = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', qwen: 'Qwen Code', antigravity: 'Antigravity',
    grok: 'Grok Build', cursor: 'Cursor', pi: 'Pi' };
  const _cardDe = (id) => document.getElementById(`terminal-card-${id}`);
  const _filaDe = new Map();          // id(String) → last row of /api/agentes
  let _trabajando = new Set();        // ids(String) working right now
  const MAX_EN_MOSAICO = () => window.JarvisLauncherState?.MAX_TERMINALES ?? 12;

  // ── Header ───────────────────────────────────────────────────────────
  function _pintar(id) {
    const card = _cardDe(id);
    if (!card) return;
    const a = _filaDe.get(String(id)) || null;
    const nameEl = card.querySelector('.t-name');
    if (a && a.nombre && a.nombre !== card.dataset.nombre) { card.dataset.nombre = a.nombre; nameEl.dataset.nombre = a.nombre; }
    const e = JT._pure.estadoTarjeta(a, { trabajando: _trabajando.has(String(id)),
      aviso: card.classList.contains('con-aura') ? card.dataset.aviso : '' }, _tt);
    const p = window.JarvisNombreTerminal.partes({ nombre: card.dataset.nombre, titulo: a?.titulo, tarea: a?.tarea?.texto });
    const detalle = e.porque || JT._pure.detalleUtil(p.principal, p.detalle);
    if (card.dataset.estado !== e.estado) card.dataset.estado = e.estado;
    if (!nameEl.querySelector('input') && nameEl.textContent !== p.principal) nameEl.textContent = p.principal;
    nameEl.dataset.tip = a?.tarea?.texto || p.principal;
    const det = card.querySelector('.t-detalle');
    if (det.textContent !== detalle) { det.textContent = detalle; det.dataset.tip = detalle; }
    const av = card.querySelector('.t-aviso');
    if (av.textContent !== e.texto) av.textContent = e.texto;
    const logo = card.querySelector('.t-logo');
    logo.dataset.tip = JT._pure.tipLogo(_CLI[logo.dataset.tipo] || 'Shell', e, _tt);
    card._vista = { nombre: p.principal, detalle, estado: e.estado, texto: e.texto, tipo: logo.dataset.tipo };
  }

  /** The level: every row of the open project + who is working (Set of ids). */
  function niveles(agentes, pid, trabajando) {
    _filaDe.clear();
    for (const a of agentes || []) if (String(a.project_id) === String(pid)) _filaDe.set(String(a.id), a);
    _trabajando = trabajando || new Set();
    for (const id of terminales.keys()) _pintar(id);
    window.JarvisVista?.pintar?.();
  }

  /** A WS edge, painted without waiting for the next level. aviso: fin | mensaje |
   *  espera | error | '' (it started working again). */
  function evento(id, aviso) {
    const card = _cardDe(id);
    if (!card) return;
    if (aviso) card.dataset.aviso = aviso;
    if (!aviso) _trabajando.add(String(id)); else if (aviso !== 'mensaje') _trabajando.delete(String(id));   // a message doesn't stop it
    const a = _filaDe.get(String(id));
    if (a && !aviso) { a.atencion = null; if (a.estado !== 'caido') a.estado = 'trabajando'; }
    _pintar(id);
    window.JarvisVista?.pintar?.();
  }

  // ── Rename (double click on the name · «Renombrar») ──────────────────
  function renombrar(id) {
    const card = _cardDe(id);
    if (!card) return;
    if (window.JarvisVista?.enFoco?.()) return _renombrarEnDialogo(id);      // its header is the tab strip
    const el = card.querySelector('.t-name');
    if (el.querySelector('input')) return;
    const antes = card.dataset.nombre;
    const inp = document.createElement('input');
    inp.className = 't-name-input';
    inp.value = antes;
    inp.maxLength = 48;
    inp.spellcheck = false;
    inp.setAttribute('aria-label', _tt('Nombre de la terminal'));
    el.textContent = '';
    el.appendChild(inp);
    inp.focus(); inp.select();
    let listo = false;
    const cerrar = () => { listo = true; el.textContent = card.dataset.nombre; _pintar(id); };
    const guardar = async () => {
      if (listo) return;
      const v = inp.value.trim();
      if (!v || v === antes) { cerrar(); return; }
      listo = true;
      if (await _guardarNombre(id, v)) cerrar();
      else { listo = false; if (inp.isConnected) inp.select(); }
    };
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); guardar().then(() => { if (!inp.isConnected) activar(id); }); }
      else if (e.key === 'Escape') { e.preventDefault(); cerrar(); }
    });
    inp.addEventListener('blur', () => { if (!listo && inp.isConnected) guardar().then(() => { if (inp.isConnected) cerrar(); }); });
  }
  async function _renombrarEnDialogo(id) {
    const v = await window.pedirTexto('', { titulo: _tt('Renombrar terminal'), valor: _cardDe(id)?.dataset.nombre || '', confirmText: _tt('Guardar') });
    if (v) await _guardarNombre(id, v);
  }
  async function _guardarNombre(id, nombre) {
    try {
      const r = await fetch(`/api/terminals/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nombre }) });
      const d = await r.json();
      if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : `HTTP ${r.status}`);
      renombrada(id, d.nombre);
      return true;
    } catch (e) { window.toast?.(e.message, 'error'); return false; }
  }
  /** The new name, wherever it came from (this tab or another: WS). */
  function renombrada(id, nombre) {
    const card = _cardDe(id);
    const a = _filaDe.get(String(id));
    if (a) a.nombre = nombre;
    if (card) { card.dataset.nombre = nombre; card.querySelector('.t-name').dataset.nombre = nombre; _pintar(id); }
    window.JarvisVista?.pintar?.();
    window.JarvisSidebar?.refrescar?.();
  }

  // ── Menu (⋯ and right click on the header) ───────────────────────────
  function menu(ancla, id, teclado) {
    const V = window.JarvisVista;
    const otras = [...terminales.keys()].filter((k) => String(k) !== String(id));
    window.ui.menu(ancla, [
      { group: nombre(id) },
      V?.enFoco?.() ? { label: _tt('Volver al mosaico'), icon: 'minimize', kbd: 'Ctrl Shift F', onSelect: () => V.mosaico() }
        : otras.length ? { label: _tt('Ver en foco'), icon: 'maximize', kbd: 'Ctrl Shift F', onSelect: () => V?.ver?.(id) } : null,
      { label: _tt('Renombrar'), icon: 'edit', onSelect: () => setTimeout(() => renombrar(id), 0) },
      { label: _tt('Pasar a segundo plano'), icon: 'archive', tip: _tt('Sigue corriendo, fuera del mosaico. La encontrás arriba, en Servicios.'), onSelect: () => aSegundoPlano(id) },
      { label: _tt('Reconectar'), icon: 'refresh', tip: _tt('Vuelve a dibujar la pantalla si quedó mal.'), onSelect: () => window.sanearTerminales?.(id) },
      '-',
      otras.length ? { label: _tt('Cerrar las demás'), icon: 'x', onSelect: async () => {
        if (!(await confirmar(_tt('Se cierran {n} terminales y lo que esté corriendo adentro.').replace('{n}', otras.length),
          { titulo: _tt('¿Cerrar las demás terminales?'), confirmText: _tt('Cerrar'), peligro: true }))) return;
        otras.forEach((k) => eliminarTerminal(k));
      } } : null,
      { label: _tt('Cerrar terminal'), icon: 'x', danger: true, onSelect: () => cerrar(id) },
    ].filter(Boolean), { lado: 'bottom', alinear: ancla.getBoundingClientRect ? 'end' : 'start', teclado });
  }

  /** ✕: closes the terminal and what runs in it. Asks only if it is working. */
  async function cerrar(id) {
    if (_trabajando.has(String(id))) {
      const ok = await confirmar(
        _tt('{nombre} está trabajando ahora mismo. Si la cerrás, corta lo que está haciendo.').replace('{nombre}', () => nombre(id)),
        { titulo: _tt('¿Cerrar la terminal?'), confirmText: _tt('Cerrar'), peligro: true });
      if (!ok) return;
    }
    eliminarTerminal(id);
  }

  async function aSegundoPlano(id) {
    try {
      const r = await fetch(`/api/terminals/${id}/segundo-plano`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ activo: true }) });
      if (!r.ok) throw new Error((await r.json()).detail || `HTTP ${r.status}`);
      const n = nombre(id);
      soltar(id);
      window.JarvisServicios?.refrescar?.();
      window.toast?.(_tt('{n} sigue corriendo en segundo plano').replace('{n}', () => n), 'info', 6000,
        { accion: { texto: _tt('Deshacer'), alHacer: () => window.JarvisServicios?.mostrarEnMosaico?.(id) } });
    } catch (e) { window.toast?.(e.message, 'error'); }
  }

  /** Takes a card out of the grid WITHOUT touching its session. */
  function soltar(id) {
    window.TerminalAura?.apagar?.(id);
    desconectarTerminal(Number(id));
    _cardDe(id)?.remove();
    window.TerminalLayout?.remove(id);
    actualizarVista();
  }

  /** The terminal you are in: accent frame, dictation target, keyboard. */
  function activar(id) {
    const card = _cardDe(id);
    if (!card) return;
    document.querySelectorAll('.terminal-card.activa').forEach((c) => { if (c !== card) c.classList.remove('activa'); });
    card.classList.add('activa');
    window.TerminalAura?.apagar?.(Number(id));
    _pintar(id);
    window.JarvisVista?.pintar?.();
    window.FocoHover?.fijar?.({ type: 'terminal', id: Number(id) });
    (terminales.get(Number(id)) || terminales.get(String(id)))?.term?.focus();
  }

  const nombre = (id) => _cardDe(id)?.dataset.nombre || `Terminal ${id}`;

  Object.assign(JT, { niveles, evento, renombrar, renombrada, menu, cerrar, aSegundoPlano, soltar, activar, nombre,
    /** {nombre, detalle, estado, texto, tipo} as painted (the tabs of Foco). */
    vista: (id) => _cardDe(id)?._vista || null,
    lleno: () => terminales.size >= MAX_EN_MOSAICO() });

  // The seen/unseen mark changes with a click on the card (workspace.js turns the aura
  // off): repaint so «Terminó» goes away at once. With the browser open, its tab of
  // THIS terminal's server comes forward (never opens or navigates anything).
  document.addEventListener('click', (e) => {
    const card = e.target.closest?.('.terminal-card');
    if (!card || e.target.closest('button, a, input')) return;
    const id = card.id.replace('terminal-card-', '');
    _pintar(id);
    if (window.JarvisDock?.isOpen?.() && window.JarvisDock.activeTab?.() === 'preview') {
      const s = (window.JarvisServicios?.lista?.() || []).find((x) => String(x.terminal_id) === id && x.url);
      if (s) window.WebPreview?.activarSiExiste?.(s.url);
    }
  });

  // ── Create / close / disconnect ──────────────────────────────────────
  function agregarTarjetaTerminal(terminal) {
    const { id, nombre, tipo_ia } = terminal;
    const grid = document.getElementById('terminals-grid');
    if (!grid || terminal.segundo_plano || document.getElementById(`terminal-card-${id}`)) return;
    const n = _escT(nombre);
    const card = document.createElement('div');
    card.className = 'terminal-card tone-dark';
    card.id = `terminal-card-${id}`;
    card.dataset.nombre = nombre;
    card.dataset.estado = '';
    card.innerHTML = `
      <div class="terminal-chrome" data-i18n-skip>
        <span class="t-logo" id="ia-logo-${id}" data-tipo="${_escT(tipo_ia)}">${window.cliLogo ? cliLogo(tipo_ia, 16) : ''}<span class="t-estado" aria-hidden="true"></span></span>
        <span class="t-name" id="name-${id}" data-nombre="${n}">${n}</span>
        <span class="t-detalle">${_escT(JT._pure.detalleUtil(nombre, terminal.tarea))}</span>
        <span class="t-drag" aria-hidden="true"></span>
        <span class="t-aviso" role="status"></span>
        <span class="t-acciones">
          <button class="btn-icon btn-icon--sm" type="button" data-act="menu" aria-label="${_escT(_tt('Más acciones'))}" data-tip="${_escT(_tt('Más acciones'))}">${icon('dots-h', 14)}</button>
          <button class="btn-icon btn-icon--sm t-btn-max" type="button" data-act="foco" aria-label="${_escT(_tt('Ver en foco'))}" data-tip="${_escT(_tt('Ver en foco'))}" data-tip-kbd="Ctrl Shift F">${icon('maximize', 14)}</button>
          <button class="btn-icon btn-icon--sm t-btn-close" type="button" data-act="cerrar" aria-label="${_escT(_tt('Cerrar terminal'))}" data-tip="${_escT(_tt('Cerrar terminal'))}">${icon('x', 14)}</button>
        </span>
      </div>
      <div class="terminal-body" id="term-body-${id}"></div>`;
    grid.appendChild(card);
    crearTerminal(`term-body-${id}`, id, tipo_ia);
    window.TerminalLayout?.add(id);

    const chrome = card.querySelector('.terminal-chrome');
    chrome.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'menu') JT.menu(e.target.closest('[data-act]'), id, e.detail === 0);
      else if (act === 'foco') window.JarvisVista?.ver?.(id);
      else if (act === 'cerrar') JT.cerrar(id);
      else if (!e.target.closest('input')) JT.activar(id);
    });
    // The drag captures the pointer on the card, so the double click is told by position:
    // on the name = rename; on the rest of the header = Foco, like a window's title bar.
    card.addEventListener('dblclick', (e) => {
      const bajo = document.elementFromPoint(e.clientX, e.clientY);
      if (!chrome.contains(bajo) || bajo.closest('button, input')) return;
      if (bajo.closest('.t-name')) JT.renombrar(id);
      else window.JarvisVista?.ver?.(id);
    });
    chrome.addEventListener('contextmenu', (e) => {
      if (e.ctrlKey || e.target.closest('input')) return;
      e.preventDefault();
      JT.menu({ x: e.clientX, y: e.clientY }, id);
    });
  }

  function actualizarVista() {
    const n = terminales.size;
    document.getElementById('terminals-empty')?.classList.toggle('oculto', n > 0);
    document.getElementById('terminals-grid')?.classList.toggle('oculto', n === 0);
    if (!n) window.JarvisArranque?.pintar?.();
    window.JarvisVista?.aplicar?.();
    window.TerminalLayout?.relayoutAll();
    actualizarSidebarBadge(n);
    window.JarvisSidebar?.pintarTerminales?.();
  }

  /** Closes a terminal for good (kills its session and frees its slot). */
  async function eliminarTerminal(id) {
    window.JarvisTarjetas.soltar(id);
    try { await fetch(`/api/terminals/${id}`, { method: 'DELETE' }); }
    catch (err) { console.error('Error closing the terminal:', err); }
    window.JarvisSidebar?.refrescar?.();
    window.JarvisServicios?.refrescar?.();
  }

  /** Every view disconnected, no session killed: for changing project. */
  function desconectarTodasLasTerminales() {
    for (const id of [...terminales.keys()]) {
      desconectarTerminal(id);
      document.getElementById(`terminal-card-${id}`)?.remove();
    }
    document.getElementById('terminals-grid')?.classList.add('oculto');   // (no «empty project» flash on the way)
    window.JarvisVista?.aplicar?.();
  }

  function cerrarTodasLasTerminales() {
    [...terminales.keys()].forEach((id) => eliminarTerminal(id));
  }

  // Same contract as terminal.js: the shell calls these by name.
  Object.assign(window, { agregarTarjetaTerminal, actualizarVista, eliminarTerminal, desconectarTodasLasTerminales, cerrarTodasLasTerminales });
})();
