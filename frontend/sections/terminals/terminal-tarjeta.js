'use strict';
// JARVIS — window.JarvisTarjetas: the tile of a terminal. Its header (logo · name · what it is
// doing · its state · «Terminal | Chat» · menu and close), which one is the current one, its
// menu, and coming and going: open, close with «Deshacer», hide, show.
//
// How a terminal is comes from JarvisEstados (shell/estados.js) and nowhere else.
// One session, two views: `card.dataset.vista` is 'terminal' or 'chat'. The Chat is mounted by
// JarvisConversacion in `.terminal-chat`, a SIBLING of the terminal over the same box (inside it,
// the terminal's paste and wheel listeners would take its events); the terminal stays connected
// underneath (`visibility: hidden`) and keeps following its size.
(function (root) {
  /** The detail next to the name, or nothing when it only says the name again (a terminal is
   *  born named after the first words of its task). */
  function detalleUtil(nombre, detalle) {
    const n = String(nombre || '').trim().toLowerCase(), d = String(detalle || '').trim();
    return n && d.toLowerCase().startsWith(n) ? '' : d;
  }
  /** Which view a tile opens in: what was saved for it, else the default for new ones; the
   *  terminal when its CLI has no Chat. */
  const vistaInicial = (guardada, deNuevas, soporte) => (soporte && (guardada || deNuevas) === 'chat' ? 'chat' : 'terminal');
  /** The one that takes over when `id` goes away: the next one, or the one before the last. */
  function heredera(ids, id) {
    const i = ids.indexOf(String(id));
    return i < 0 ? null : ids[i + 1] || ids[i - 1] || null;
  }
  const _pure = { detalleUtil, vistaInicial, heredera };
  root.JarvisTarjetas = { _pure };
  if (typeof module !== 'undefined' && module.exports) module.exports = _pure;
  if (typeof document === 'undefined') return;

  const JT = root.JarvisTarjetas;
  const t = (s) => (root.JarvisI18n?.t ? root.JarvisI18n.t(s) : s);
  const con = (s, x) => Object.entries(x).reduce((a, [k, v]) => a.replace(`{${k}}`, () => v), t(s));
  const esc = (s) => root.ui.esc(s);
  const E = () => root.JarvisEstados, V = () => root.JarvisVista, TL = () => root.TerminalLayout;
  const CLI = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', qwen: 'Qwen Code', antigravity: 'Antigravity',
    grok: 'Grok Build', cursor: 'Cursor', pi: 'Pi' };
  const cardDe = (id) => document.getElementById(`terminal-card-${id}`);
  const lee = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const anota = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* no storage */ } };
  const post = async (url, cuerpo, method = 'POST') => {
    const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(typeof d?.detail === 'string' ? d.detail : `HTTP ${r.status}`), { status: r.status });
    return d;
  };
  let _pid = null, _activa = null;

  // ── What the header says ─────────────────────────────────────────
  /** {nombre, detalle, estado, texto, tipo, cerrada} of any terminal, with or without a tile. */
  function vista(id) {
    const card = cardDe(id), fila = E()?.fila(id), e = E()?.de(id) || { marca: '', porque: '', texto: '', cerrada: false };
    if (!card && !fila) return null;
    const p = root.JarvisNombreTerminal.partes({ nombre: card?.dataset.nombre || fila?.nombre, titulo: fila?.titulo, tarea: fila?.tarea?.texto || card?._tarea });
    const tipo = card?.dataset.tipo || fila?.tipo_ia;
    return { nombre: p.principal, estado: e.marca, texto: e.texto, tipo, cerrada: e.cerrada,
      detalle: e.porque || (e.cerrada ? con('{x} se cerró', { x: CLI[tipo] || t('El programa') }) : detalleUtil(p.principal, p.detalle)) };
  }
  /** Its state as people see it: a spinner, a dot, or words when it is their turn. */
  const marca = (v) => (v.texto ? `<span class="t-aviso">${esc(v.texto)}</span>`
    : v.estado === 'trabajando' ? `<span class="spinner" role="img" aria-label="${esc(t('Trabajando'))}"></span>`
      : v.estado === 'fin' ? `<span class="dot dot--accent" role="img" aria-label="${esc(t('Terminó'))}" data-tip="${esc(t('Terminó'))}"></span>` : '');

  function pintar(id) {
    const card = cardDe(id);
    if (!card) return;
    const fila = E()?.fila(id);
    if (fila?.nombre && !card.querySelector('.t-name-input')) card.dataset.nombre = fila.nombre;
    const v = vista(id);
    if (card.dataset.estado !== v.estado) card.dataset.estado = v.estado;
    const pon = (sel, prop, x) => { const el = card.querySelector(sel); if (el[prop] !== x) el[prop] = x; return el; };
    if (!card.querySelector('.t-name-input')) pon('.t-name', 'textContent', v.nombre).dataset.nombre = card.dataset.nombre;
    pon('.t-detalle', 'textContent', v.detalle).dataset.tip = v.detalle;
    const est = card.querySelector('.t-estado'), html = marca(v);
    if (est._html !== html) { est._html = html; est.innerHTML = html; }
    pon('.t-reabrir', 'hidden', !v.cerrada);
    const sw = card.querySelector('.t-vista');
    if (sw) sw.hidden = v.cerrada && card.dataset.vista !== 'chat';
  }

  /** «Terminal | Chat»: words when there is room, icons when there isn't. */
  const interruptor = (id) => (soporte(id) ? `<span class="seg t-vista" role="radiogroup" aria-label="Ver como" data-id="${id}">${
    [['terminal', 'Terminal', 'terminal'], ['chat', 'Chat', 'message']].map(([v, n, i]) =>
      `<button type="button" role="radio" data-v="${v}" aria-checked="${vistaDe(id) === v}" aria-label="${n}" data-tip="${v === 'chat' ? 'Ver la conversación' : 'Ver la terminal'}">${root.icon(i, 14)}<span>${n}</span></button>`).join('')}</span>` : '');
  const _alternarVista = (e) => {
    const b = e.target.closest('.t-vista [data-v]');
    if (b) cambiarVista(b.parentElement.dataset.id, b.dataset.v);
    return !!b;
  };

  // ── The current one ──────────────────────────────────────────────
  /** Marks it as the current one: its frame, dictation, the list. The keyboard doesn't move. */
  function seleccionar(id) {
    const k = String(id), card = cardDe(k);
    if (!card) return;
    root.FocoHover?.fijar?.({ type: 'terminal', id: Number(k) });
    if (_activa !== k || !card.classList.contains('activa')) {
      document.querySelectorAll('.terminal-card.activa').forEach((c) => { if (c !== card) c.classList.remove('activa'); });
      card.classList.add('activa');
      _activa = k;
      anota(`jarvis.terminales.activa.${_pid}`, k);
      root.dispatchEvent(new CustomEvent('jw-terminal-activa', { detail: { id: Number(k) } }));
      V()?.pintar?.();
      // With the browser open, the page of THIS terminal's server comes forward.
      if (root.JarvisDock?.isOpen?.() && root.JarvisDock.activeTab?.() === 'preview') {
        const s = (root.JarvisServicios?.lista?.() || []).find((x) => String(x.terminal_id) === k && x.url);
        if (s) root.WebPreview?.activarSiExiste?.(s.url);
      }
    }
    mirar();
  }
  /** «Finished» is news until the person looks: the current terminal, on screen, in this window. */
  function mirar() {
    const card = _activa && cardDe(_activa);
    if (card?.offsetParent && document.hasFocus() && document.visibilityState === 'visible' && !ES_OBSERVADOR) E()?.visto(_activa);
  }
  let _apuntando = false;       // the focus is on its way because the mouse rests there: not a choice
  /** The keyboard to the view a tile shows. `hover`: without making it the current one (and with
   *  a box under the terminal, to the terminal: the mouse rests on that). */
  function enfocarVista(id, { hover = false } = {}) {
    const card = cardDe(id);
    if (hover) { _apuntando = true; setTimeout(() => { _apuntando = false; }, 0); }
    if (card?.dataset.vista === 'chat' && card._chat && !(hover && card._chat.pie)) card._chat.api?.foco?.();
    else terminales.get(Number(id))?.term?.focus();
  }
  /** The terminal you go to: the current one, with the keyboard in the view it shows. */
  function activar(id) { seleccionar(id); enfocarVista(id); }

  const _tecladoOcupado = () => {
    if (root.JarvisShell?.modo?.() === 'agente' || root.ui.hayDialogo() || root.JarvisPagina?.abierta?.() || root.JarvisPaleta?.abierta?.()
      || document.querySelector('.menu, .popover')) return true;
    const a = document.activeElement;
    return !!a && a !== document.body && !a.closest('.terminal-card, .t-tabs')
      && (a.tagName === 'IFRAME' || !!root.FocoHover?.esEditable?.(a));
  };
  /** The keyboard to the current terminal (the last one you were in), unless something of
   *  yours has it. After loading, closing, hiding, reconnecting, coming back from an agent. */
  function enfocar() {
    if (_tecladoOcupado()) return;
    const ids = TL()?.orden?.() || [];
    if (!ids.length) return;
    const id = ids.includes(_activa) ? _activa : ids[0];
    if (V()?.enFoco?.() && !cardDe(id)?.offsetParent) V().ver(id); else activar(id);
  }
  // The net under all that: if the keyboard was on nothing, what you type goes to the current
  // terminal, that first key included (the browser hands it to whatever has the focus now).
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.key.length !== 1 && e.key !== 'Enter')) return;
    const a = document.activeElement;
    if ((!a || a === document.body) && terminales.size) enfocar();
  }, true);

  // ── Terminal | Chat ──────────────────────────────────────────────
  const soporte = (id) => root.JarvisConversacion?.soporte?.(cardDe(id)?.dataset.tipo) || null;
  const vistaDe = (id) => cardDe(id)?.dataset.vista || 'terminal';

  function cambiarVista(id, cual) {
    const card = cardDe(id);
    if (!card || (cual === 'chat' && !soporte(id))) return;
    if (vistaDe(id) !== cual) { anota(`jarvis.terminal.vista.${id}`, cual); _mostrarVista(card, id, cual); }
    seleccionar(id);
    enfocarVista(id);
  }
  /** In the light mode, the lines between dark tiles are dark too. */
  function _tono() {
    const g = document.getElementById('terminals-grid');
    g?.classList.toggle('tone-dark', !g.querySelector('.terminal-card:not(.tone-dark)'));
  }
  function _mostrarVista(card, id, cual) {
    const chat = cual === 'chat', pie = soporte(id) === 'pie';
    card.dataset.vista = cual;
    // A dark terminal keeps its dark header in the light mode; a chat follows the app.
    card.classList.toggle('tone-dark', !chat || pie);
    _tono();
    card.querySelectorAll('.t-vista [data-v]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === cual)));
    if (chat && !card._chat) _montarChat(card, id, pie);
    if (card._chat) card._chat.host.hidden = !chat;
    root.refitTerminal?.(Number(id), true);           // under a chat it may be bigger than its tile
    V()?.pintar?.(true);
    root.dispatchEvent(new CustomEvent('jw-vista-terminal', { detail: { id: Number(id), vista: cual, host: card._chat?.host || null } }));
  }
  function _montarChat(card, id, pie) {
    const host = document.createElement('div');
    host.className = `terminal-chat${pie ? ' es-pie' : ''}`;
    host.id = `term-chat-${id}`;
    card.appendChild(host);
    const chat = card._chat = { host, pie, api: null, ojo: null };
    // Writing here makes it the current one, without moving the keyboard.
    host.addEventListener('pointerdown', () => seleccionar(id), true);
    host.addEventListener('focusin', () => { if (!_apuntando) seleccionar(id); });
    // `nombre`: you write to the AI, not to the task the terminal is called after.
    Promise.resolve().then(() => root.JarvisConversacion.montar(host, { id: Number(id), tipo: card.dataset.tipo, nombre: CLI[card.dataset.tipo],
      projectId: _pid, modo: pie ? 'pie' : 'completo', tarea: card._tarea, creada: card._creada })).then((api) => {
      if (card._chat !== chat) { api?.destruir?.(); return; }      // it closed meanwhile
      chat.api = api;
      // Seen or not, whatever the reason: the other view, «Una», an agent on top.
      chat.ojo = new IntersectionObserver((es) => api.mostrar?.(es[es.length - 1].isIntersecting));
      chat.ojo.observe(host);
      if (_activa === String(id) && !_tecladoOcupado()) enfocarVista(id);
    }).catch((err) => {
      console.error('Chat:', err);
      _quitarChat(card);
      if (card.isConnected) { _mostrarVista(card, id, 'terminal'); root.toast?.(t('No se pudo abrir el chat de esta terminal'), 'error'); }
    });
  }
  function _quitarChat(card) {
    const c = card._chat;
    card._chat = null;
    c?.ojo?.disconnect();
    try { c?.api?.destruir?.(); } catch (e) { console.error(e); }
    c?.host.remove();
  }

  // ── Renaming (double click on the name · menu) ───────────────────
  function renombrar(id) {
    const card = cardDe(id);
    if (!card?.offsetParent || V()?.enFoco?.()) { _renombrarEnDialogo(id); return; }
    const el = card.querySelector('.t-name');
    if (el.querySelector('input')) return;
    const antes = card.dataset.nombre, inp = document.createElement('input');
    Object.assign(inp, { className: 't-name-input', value: antes, maxLength: 48, spellcheck: false });
    inp.setAttribute('aria-label', t('Nombre de la terminal'));
    el.replaceChildren(inp);
    inp.focus(); inp.select();
    let listo = false;
    const cerrar = (volver) => { if (listo) return; listo = true; inp.remove(); pintar(id); if (volver) enfocarVista(id); };
    const guardar = async (volver) => {
      const v = inp.value.trim();
      if (!listo && v && v !== antes && !(await _guardarNombre(id, v))) { inp.select(); return; }
      cerrar(volver);
    };
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); guardar(true); }
      else if (e.key === 'Escape') { e.preventDefault(); cerrar(true); }
    });
    inp.addEventListener('blur', () => guardar(false));
  }
  async function _renombrarEnDialogo(id) {
    const v = await root.pedirTexto('', { titulo: t('Renombrar terminal'), valor: nombre(id), confirmText: t('Guardar') });
    if (v) await _guardarNombre(id, v);
  }
  async function _guardarNombre(id, nuevo) {
    try { renombrada(id, (await post(`/api/terminals/${id}`, { nombre: nuevo }, 'PATCH')).nombre); return true; }
    catch (e) { root.toast?.(e.message, 'error'); return false; }
  }
  /** The new name, wherever it came from (this window or another). */
  function renombrada(id, nuevo) {
    const card = cardDe(id);
    if (card) card.dataset.nombre = nuevo;
    E()?.edge?.(id, { nombre: nuevo });
    pintar(id);
    V()?.pintar?.();
  }
  const nombre = (id) => cardDe(id)?.dataset.nombre || E()?.fila(id)?.nombre || `Terminal ${id}`;

  // ── Menu ─────────────────────────────────────────────────────────
  /** What can be done with a terminal, tile or not (the list opens it for hidden ones too). */
  function acciones(id) {
    const card = cardDe(id), fila = E()?.fila(id), v = vista(id), ids = TL()?.orden?.() || [], aqui = !!card;
    const una = V()?.enFoco?.(), acomodos = aqui && !una ? TL().acomodos() : [], sop = aqui && soporte(id);
    return [
      aqui && ids.length > 1 && { label: t(una ? 'Ver todas' : 'Ver solo esta'), icon: una ? 'minimize' : 'maximize', kbd: 'Ctrl Shift F',
        onSelect: () => (una ? V().todas() : V().ver(id)) },
      !aqui && fila?.segundo_plano && { label: t('Mostrar'), icon: 'eye', onSelect: () => mostrar(id) },
      sop && { label: t(vistaDe(id) === 'chat' ? 'Ver la terminal' : 'Ver la conversación'), icon: vistaDe(id) === 'chat' ? 'terminal' : 'message',
        onSelect: () => cambiarVista(id, vistaDe(id) === 'chat' ? 'terminal' : 'chat') },
      { label: t('Renombrar'), icon: 'edit', onSelect: () => setTimeout(() => renombrar(id), 0) },
      aqui && v.cerrada && { label: con('Volver a abrir {x}', { x: CLI[v.tipo] || '' }).trim(), icon: 'refresh', onSelect: () => reabrir(id) },
      ...(aqui ? root.JarvisTerminalMenu?.pantalla?.(id) || [] : []),
      acomodos.length > 1 && { label: t('Acomodar'), icon: 'sliders', items: acomodos.map((a) => ({ label: t(a.label), checked: a.actual, onSelect: () => { a.aplicar(); enfocar(); } })) },
      !fila?.segundo_plano && { label: t('Ocultar'), icon: 'eye-off', tip: t('Sigue corriendo. Queda en la lista, atenuada.'), onSelect: () => ocultar(id) },
      '-',
      aqui && ids.length > 1 && { label: t('Cerrar las demás'), icon: 'x', onSelect: () => cerrar(...ids.filter((k) => k !== String(id))) },
      { label: t('Cerrar'), icon: 'x', onSelect: () => cerrar(id) },
    ].filter(Boolean);
  }
  /** `ancla`: a button, or {x, y}. */
  function menu(ancla, id, teclado) {
    root.ui.menu(ancla, [{ group: nombre(id) }, ...acciones(id)], { lado: 'bottom', alinear: ancla.getBoundingClientRect ? 'end' : 'start', teclado,
      // A menu opened with the mouse gives the keyboard to the terminal it was for: not to its
      // button, nor to the one that had it before.
      onClose: () => { if (!teclado) setTimeout(() => {
        const a = document.activeElement, otra = a?.closest?.('.terminal-card');
        if (a === ancla) a.blur(); else if (!otra || otra.id === `terminal-card-${_activa}`) return;
        enfocar();
      }, 0); } });
  }

  // ── Coming and going ─────────────────────────────────────────────
  /** Takes a tile off the screen WITHOUT touching its session. */
  function soltar(id) {
    const card = cardDe(id);
    if (!card) return;
    const sigue = heredera(TL()?.orden?.() || [], id), era = _activa === String(id);
    _quitarChat(card);
    root.JarvisTerminalAvisos?.quitar(id);
    root.desconectarTerminal(Number(id));
    card.remove();
    TL()?.remove(id);
    if (era) _activa = sigue;
    actualizarVista();
    if (era) enfocar();
  }

  let _cierre = null;      // {ids, aviso}: closings one after another are one «Deshacer»
  /** Closes them now. For ~10 s «Deshacer» brings them back as they were: the server keeps
   *  their sessions alive, so nothing is asked first. */
  async function cerrar(...ids) {
    const nombres = ids.map(nombre);
    ids.forEach((id) => { soltar(id); E()?.edge?.(id, { cerrandose: true }); });
    const previos = _cierre?.aviso.isConnected && !_cierre.aviso.classList.contains('saliendo') ? _cierre.ids : [];
    const lote = _cierre = { ids: [...previos, ...ids.map(String)] };
    lote.aviso = root.toast?.(lote.ids.length > 1 ? con('Cerraste {n} terminales', { n: lote.ids.length }) : con('Cerraste {n}', { n: nombres[0] }), 'info', 10000,
      { asunto: 'terminal-cerrada', accion: { texto: t('Deshacer'), alHacer: () => _deshacer(lote.ids) } });
    const mal = (await Promise.allSettled(ids.map((id) => post(`/api/terminals/${id}`, null, 'DELETE')))).filter((r) => r.status === 'rejected');
    if (mal.length) root.toast?.(con('No se pudo cerrar: {m}', { m: mal[0].reason.message }), 'error');
    E()?.pedir?.();
  }
  async function _deshacer(ids) {
    // Last closed, first back: each one finds the place it left.
    for (const id of ids.slice().reverse()) {
      try {
        const fila = await post(`/api/terminals/${id}/restaurar`);
        if (String(fila.project_id) !== String(_pid)) continue;
        agregar(fila); actualizarVista();
        if (V()?.enFoco?.()) V().ver(id); else activar(id);
      } catch (e) { root.toast?.(con('No se pudo traer de vuelta: {m}', { m: e.message }), 'error'); }
    }
    E()?.pedir?.();
  }

  const _recien = new Map();        // shown or hidden just now: the list may still say otherwise
  async function _segundoPlano(id, activo) {
    const fila = await post(`/api/terminals/${id}/segundo-plano`, { activo });
    _recien.set(String(id), Date.now());
    E()?.edge?.(id, { segundo_plano: activo });
    return fila;
  }
  /** Off the screen, still working; it stays in the list. */
  async function ocultar(id) {
    const n = nombre(id);
    try { await _segundoPlano(id, true); } catch (e) { root.toast?.(e.message, 'error'); return; }
    soltar(id);
    root.toast?.(con('{n} sigue corriendo. Está en la lista, atenuada.', { n }), 'info', 8000,
      { asunto: `oculta-${id}`, accion: { texto: t('Deshacer'), alHacer: () => mostrar(id) } });
  }
  /** Back on the screen, and you in it. */
  async function mostrar(id) {
    document.querySelector(`.ob-toast[data-asunto="oculta-${id}"]`)?.remove();
    try {
      const fila = await _segundoPlano(id, false);
      if (String(fila.project_id) !== String(_pid)) return;
      agregar(fila); actualizarVista();
      if (V()?.enFoco?.()) V().ver(id); else activar(id);
    } catch (e) { root.toast?.(e.message, 'error'); }
  }
  /** The CLI ended and left a shell: opens it there again, with its conversation. */
  async function reabrir(id) {
    try { await post(`/api/terminals/${id}/reabrir`); E()?.edge?.(id, { cerrada: false, marca: '', porque: '' }); activar(id); }
    catch (e) { root.toast?.(e.message, 'error'); }
  }

  function agregar(x) {
    const grid = document.getElementById('terminals-grid'), id = x.id;
    // (the answer may arrive when the person is already in another project)
    if (!grid || x.segundo_plano || cardDe(id) || (_pid != null && x.project_id != null && String(x.project_id) !== String(_pid))) return;
    const card = document.createElement('div');
    card.className = 'terminal-card tone-dark';
    card.id = `terminal-card-${id}`;
    Object.assign(card.dataset, { nombre: x.nombre, tipo: x.tipo_ia, estado: '', vista: 'terminal' });
    card._tarea = x.tarea;
    card._creada = x.fecha_creacion;
    grid.appendChild(card);
    card.innerHTML = `
      <div class="terminal-chrome">
        <span class="t-logo" id="ia-logo-${id}" data-tipo="${esc(x.tipo_ia)}" data-tip="${esc(CLI[x.tipo_ia] || t('Terminal sola'))}">${root.cliLogo ? root.cliLogo(x.tipo_ia, 15) : ''}</span>
        <span class="t-name" data-i18n-skip></span>
        <span class="t-detalle" data-i18n-skip></span>
        <span class="t-estado" role="status" data-i18n-skip></span>
        <span class="t-hueco"></span>
        <button class="btn btn--sm t-reabrir" type="button" data-act="reabrir" hidden>Volver a abrir</button>
        <span class="t-mandos">
          ${interruptor(id)}
          <button class="btn-icon btn-icon--sm" type="button" data-act="menu" aria-label="Más acciones" data-tip="Más acciones">${root.icon('dots-h', 14)}</button>
          <button class="btn-icon btn-icon--sm t-btn-close" type="button" data-act="cerrar" aria-label="Cerrar" data-tip="Cerrar">${root.icon('x', 14)}</button>
        </span>
      </div>
      <div class="terminal-body" id="term-body-${id}"></div>`;
    pintar(id);
    root.crearTerminal(`term-body-${id}`, id, x.tipo_ia);
    TL()?.add(id);
    const v = vistaInicial(x.vista || lee(`jarvis.terminal.vista.${id}`), lee('jarvis.vista.nueva'), soporte(id));
    if (v === 'chat') _mostrarVista(card, id, 'chat');

    const chrome = card.querySelector('.terminal-chrome');
    // Pressing a button of the header doesn't take the keyboard out of the terminal.
    chrome.addEventListener('mousedown', (e) => { if (!e.target.closest('input')) e.preventDefault(); });
    chrome.addEventListener('click', (e) => {
      if (_alternarVista(e)) return;
      const b = e.target.closest('[data-act]'), act = b?.dataset.act;
      if (act === 'menu') { seleccionar(id); menu(b, id, e.detail === 0); }
      else if (act === 'cerrar') cerrar(id);
      else if (act === 'reabrir') reabrir(id);
      else if (!e.target.closest('input')) activar(id);
    });
    // The drag captures the pointer on the card, so the double click is told by position: on the
    // name = rename; on the rest = just this one, like a window's title bar.
    card.addEventListener('dblclick', (e) => {
      const bajo = document.elementFromPoint(e.clientX, e.clientY);
      if (!chrome.contains(bajo) || bajo.closest('button, input')) return;
      if (bajo.closest('.t-name')) renombrar(id); else V()?.ver?.(id);
    });
    chrome.addEventListener('contextmenu', (e) => {
      if (e.ctrlKey || e.target.closest('input')) return;
      e.preventDefault();
      seleccionar(id);
      menu({ x: e.clientX, y: e.clientY }, id);
    });
    card.querySelector('.terminal-body').addEventListener('pointerdown', () => seleccionar(id), true);
  }

  function actualizarVista() {
    const n = terminales.size;
    _tono();
    document.getElementById('terminals-empty')?.classList.toggle('oculto', n > 0);
    document.getElementById('terminals-grid')?.classList.toggle('oculto', n === 0);
    if (!n) root.JarvisArranque?.pintar?.();
    V()?.aplicar?.();
    TL()?.relayoutAll();
    root.JarvisSidebar?.pintarTerminales?.();
  }

  /** Every view disconnected, no session touched: another project comes. */
  function desconectarTodasLasTerminales() {
    root.JarvisTerminalAvisos?.olvidar();
    for (const id of [...terminales.keys()]) {
      const card = cardDe(id);
      if (card) _quitarChat(card);
      root.desconectarTerminal(id);
      card?.remove();
    }
    document.getElementById('terminals-grid')?.classList.add('oculto');   // no «empty project» on the way
    V()?.aplicar?.();
  }

  function onProjectChanged(pid) {
    _pid = pid;
    _activa = lee(`jarvis.terminales.activa.${pid}`);
  }

  // ── What arrives from outside ────────────────────────────────────
  root.addEventListener('jw-estados', () => {
    for (const id of [...terminales.keys()]) {
      // Hidden from another window (what this one just did is newer than the list).
      if (E().fila(id)?.segundo_plano && Date.now() - (_recien.get(String(id)) || 0) > 6000) soltar(id); else pintar(id);
    }
    V()?.pintar?.();
    mirar();
  });
  root.addEventListener('focus', mirar);
  root.addEventListener('jarvis:lang', () => { for (const id of terminales.keys()) pintar(id); });

  Object.assign(JT, { activar, seleccionar, enfocar, enfocarVista, activa: () => _activa, vistaDe, cambiarVista, interruptor, alternarVista: _alternarVista,
    renombrar, renombrada, nombre, vista, marca, menu, acciones, cerrar, soltar, ocultar, mostrar, reabrir, onProjectChanged,
    libre: (id) => root.JarvisTerminalAvisos?.libre(id) });
  // The shell calls these by name.
  Object.assign(root, { agregarTarjetaTerminal: agregar, actualizarVista, desconectarTodasLasTerminales,
    cerrarTodasLasTerminales: () => [...terminales.keys()].forEach(soltar) });
})(typeof window !== 'undefined' ? window : globalThis);
