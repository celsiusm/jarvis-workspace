/* ═══════════════════════════════════════════════════════════════
   JARVIS — Shared UI helpers (styles: shared/controls.css · guide: DESIGN.md)
   icon()        → 1.5px stroke SVG (never emojis as icons)
   toast()       → a notice over the middle region (replaces alert())
   confirmar()   → Promise<bool> dialog (replaces confirm())
   pedirTexto()  → Promise<string|null> dialog (replaces prompt())
   dialogo()     → generic dialog: title, description, body, actions
   menu()        → dropdown / context menu (keyboard navigable)
   popover()     → floating panel anchored to an element
   All exposed as globals and under window.ui. Loaded by workspace.html
   BEFORE the section scripts (after shared/tip.js).
═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  /* ── Icons (24x24, stroke 1.5, round). Some paths come from Lucide (ISC): vendor/lucide/LICENSE ── */
  const ICONS = {
    'x':             '<path d="M6 6l12 12M18 6L6 18"/>',
    'check':         '<path d="M4 12.5l5 5L20 6.5"/>',
    'plus':          '<path d="M12 5v14M5 12h14"/>',
    'trash':         '<path d="M3.5 6.5h17M9.5 6V4.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V6M6 6.5l1 13a1 1 0 0 0 1 .9h8a1 1 0 0 0 1-.9l1-13M10 10.5v6M14 10.5v6"/>',
    'terminal':      '<path d="M4 17l6-5-6-5M12 19h8"/>',
    'alert':         '<path d="M12 3.5L2.5 20h19L12 3.5zM12 10v4.5M12 17.5v.01"/>',
    'bell':          '<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9M10 20a2.2 2.2 0 0 0 4 0"/>',
    'info':          '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/>',
    'refresh':       '<path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6"/>',
    'image':         '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
    'upload':        '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
    'external-link': '<path d="M14 4.5h5.5V10M19.5 4.5l-9 9M19.5 13.5v6h-15v-15h6"/>',
    'camera':        '<path d="M3 8a1.5 1.5 0 0 1 1.5-1.5H8l1.5-2h5L16 6.5h3.5A1.5 1.5 0 0 1 21 8v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18V8z"/><circle cx="12" cy="13" r="3.5"/>',
    'zap':           '<path d="M13 2.5L4.5 14H11l-1 7.5L18.5 10H12l1-7.5z"/>',
    'plug':          '<path d="M9 2.5V8M15 2.5V8M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0V8zM12 17v4.5"/>',
    'clock':         '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    'settings':      '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    'chart':         '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
    'play':          '<path d="M7 4.5l12 7.5-12 7.5v-15z"/>',
    'square':        '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
    'edit':          '<path d="M16.5 3.5l4 4L8 20l-5 1 1-5L16.5 3.5z"/>',
    'undo':          '<path d="M3.5 7.5v6h6M3.5 13.5a9 9 0 1 1 2.6 5"/>',
    'redo':          '<path d="M20.5 7.5v6h-6M20.5 13.5a9 9 0 1 0-2.6 5"/>',
    'download':      '<path d="M12 3.5V15M6.5 9.5l5.5 5.5 5.5-5.5M4.5 20.5h15"/>',
    'sparkle':       '<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6z"/>',
    'qr':            '<rect x="3.5" y="3.5" width="7" height="7" rx="1"/><rect x="13.5" y="3.5" width="7" height="7" rx="1"/><rect x="3.5" y="13.5" width="7" height="7" rx="1"/><path d="M13.5 13.5h3v3h-3zM17.5 17.5h3v3h-3z"/>',
    'phone':         '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/>',
    'folder':        '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>',
    'archive':       '<path d="M3.5 4.5h17v3.5h-17v-3.5zM5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/>',
    'pin':           '<path d="M9 4.5h6l-1 6 3 2.5v2H7v-2l3-2.5-1-6zM12 15v6"/>',
    'search':        '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.5-4.5"/>',
    'mic':           '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5v3.5"/>',
    'file':          '<path d="M6 2.5h8l4 4V21a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 21V2.5zM14 2.5v4h4"/>',
    'git-branch':    '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="9" r="2.5"/><path d="M6 8.5v7M18 11.5a7 7 0 0 1-7 6.5h-2.5"/>',
    'send':          '<path d="M21 3L10.5 13.5M21 3l-7 18-3.5-7.5L3 10l18-7z"/>',
    'maximize':      '<path d="M8 3.5H3.5V8M16 3.5h4.5V8M8 20.5H3.5V16M16 20.5h4.5V16"/>',
    'minimize':      '<path d="M3.5 8H8V3.5M20.5 8H16V3.5M3.5 16H8v4.5M20.5 16H16v4.5"/>',
    'history':       '<path d="M3.5 7.5v5h5"/><path d="M3.8 12.5a9 9 0 1 0 2-6.5"/><path d="M12 8v4.5l3 2"/>',
    'cpu':           '<rect x="6" y="6" width="12" height="12" rx="1.5"/><rect x="10" y="10" width="4" height="4"/><path d="M9 2.5v3M15 2.5v3M9 18.5v3M15 18.5v3M2.5 9h3M2.5 15h3M18.5 9h3M18.5 15h3"/>',
    'eye':           '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    'eye-off':       '<path d="M9.9 5.8A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3.2 4M6.3 7.8A17 17 0 0 0 2.5 12S6 18.5 12 18.5c1.5 0 2.8-.4 4-1M10 10a2.8 2.8 0 0 0 4 4M3 3l18 18"/>',
    'loader':        '<path d="M12 3v4M12 17v4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M3 12h4M17 12h4M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/>',
    'keyboard':  '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
    'sliders':   '<path d="M4 8h9M17 8h3M4 16h3M11 16h9"/><circle cx="15" cy="8" r="2"/><circle cx="9" cy="16" r="2"/>',
    'brain':     '<circle cx="6" cy="7" r="2.6"/><circle cx="17" cy="5.5" r="2.2"/><circle cx="14" cy="17" r="2.8"/><path d="M8.2 8.5l4.3 6M15.9 7.5l-1.3 6.7M8.6 6.6l6.2-.8"/>',
    'workflow':  '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="17" cy="12" r="2.5"/><path d="M6 8.5v7M8.5 6h4a3 3 0 0 1 3 3v.5"/>',
    'dot':       '<circle cx="12" cy="12" r="4" fill="currentColor" stroke="none"/>',
    'panel-right':   '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18"/>',
    'dots-h':        '<circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
    'copy':          '<rect x="8" y="8" width="14" height="14" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    'mail':          '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M4 7l8 6 8-6"/>',
    'link':          '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    'globe':         '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20"/>',
    'monitor':       '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
    'sparkles':      '<path d="M12 3l1.9 5.7a2 2 0 0 0 1.4 1.4L21 12l-5.7 1.9a2 2 0 0 0-1.4 1.4L12 21l-1.9-5.7a2 2 0 0 0-1.4-1.4L3 12l5.7-1.9a2 2 0 0 0 1.4-1.4Z"/>',
    'list-checks':   '<path d="M3 6h.01M8 6h13M3 12h.01M8 12h13M3 18h.01M8 18h13"/>',
    'unplug':        '<path d="m19 5 3-3M2 22l3-3M6.3 20.3a2.4 2.4 0 0 0 3.4 0L12 18l-6-6-2.3 2.3a2.4 2.4 0 0 0 0 3.4ZM7.5 13.5l-2 2M10.5 16.5l-2 2M12 6l6 6 2.3-2.3a2.4 2.4 0 0 0 0-3.4l-2.6-2.6a2.4 2.4 0 0 0-3.4 0Z"/>',
    'message':       '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22z"/>',
    'clipboard':     '<rect x="8" y="3" width="8" height="4" rx="1"/><path d="M16 5h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2"/>',
    'eraser':        '<path d="m7 20-4-4a2 2 0 0 1 0-2.8L13.2 3a2 2 0 0 1 2.8 0l5 5a2 2 0 0 1 0 2.8L12 20M21 20H7M8 8.2l7.8 7.8"/>',
    'arrow-up':      '<path d="M12 19V5M6 11l6-6 6 6"/>',
    'arrow-down':    '<path d="M12 5v14M18 13l-6 6-6-6"/>',
    'key':           '<circle cx="8" cy="16" r="4"/><path d="M10.85 13.15 21 3M17 5l2 2M14.5 7.5l2 2"/>',
  };

  /**
   * icon('trash')          → string SVG 16px
   * icon('trash', 20)      → string SVG 20px
   * Takes the color of the text around it (stroke: currentColor).
   */
  function icon(nombre, size = 16) {
    const paths = ICONS[nombre];
    if (!paths) { console.warn(`[ui] icono desconocido: ${nombre}`); return ''; }
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" ` +
           `stroke="currentColor" stroke-width="1.5" stroke-linecap="round" ` +
           `stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  }

  /* ── Keyboard-driven focus (html[data-kbd]) ─────────────────────
     The focus ring (tokens.css) only shows while the keyboard is driving:
     set on Tab, cleared on any pointer press. Mouse users never see it. */
  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') document.documentElement.setAttribute('data-kbd', '');
    }, true);
    document.addEventListener('pointerdown', () => {
      document.documentElement.removeAttribute('data-kbd');
    }, true);
  }

  const _zoom = () => (window.JarvisEscala && window.JarvisEscala.zoom ? window.JarvisEscala.zoom() : 1);
  const _FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  // Place a fixed element next to an anchor (Element, DOMRect or {x, y}).
  // Uses the pure placement of shared/tip.js (same flip/clamp rules).
  function _colocar(el, ancla, { lado = 'bottom', alinear = 'start', offset = 4 } = {}) {
    const z = _zoom();
    let r;
    if (ancla && typeof ancla.getBoundingClientRect === 'function') r = ancla.getBoundingClientRect();
    else if (ancla && 'x' in ancla && !('width' in ancla)) r = { left: ancla.x, top: ancla.y, right: ancla.x, bottom: ancla.y, width: 0, height: 0 };
    else r = ancla || { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    el.style.left = '0px'; el.style.top = '0px';
    const caja = el.getBoundingClientRect();
    const colocar = window.JarvisTip && window.JarvisTip._pure && window.JarvisTip._pure.colocar;
    const vista = { width: window.innerWidth, height: window.innerHeight };
    const pos = colocar
      ? colocar({ ancla: r, caja: { width: caja.width, height: caja.height }, vista, lado, alinear, offset: offset * z, margen: 8 * z })
      : { x: Math.min(r.left, vista.width - caja.width - 8), y: r.bottom + offset * z, lado: 'bottom' };
    el.style.left = `${pos.x / z}px`;
    el.style.top = `${pos.y / z}px`;
    el.style.setProperty('--float-dy', pos.lado === 'top' ? '2px' : '-2px');
    return pos;
  }

  /* ── Toasts ──────────────────────────────────────────────────── */
  const TOAST_ICONS = { success: 'check', error: 'alert', warning: 'alert', info: 'info' };
  const TOAST_MAX = 3;

  function _contenedorToasts() {
    let cont = document.getElementById('ob-toasts');
    if (!cont) {
      cont = document.createElement('div');
      cont.id = 'ob-toasts';
      cont.setAttribute('aria-live', 'polite');
      document.body.appendChild(cont);
    }
    return cont;
  }

  // At the top of the middle region (the terminals, an agent's chat, Ajustes): away from the
  // panel's buttons, and from the bottom of a terminal, where its prompt and its questions are.
  function _ubicarToasts(cont) {
    const m = ['.pag-hoja', '#jw-agente-main', '.panel-terminales'].map((q) => document.querySelector(q)).find((n) => n && n.offsetWidth);
    const r = m && m.getBoundingClientRect(), z = _zoom();
    cont.style.left = r ? `${(r.left + r.width / 2) / z}px` : '50%';
    cont.style.maxWidth = r ? `${r.width / z - 24}px` : '';
  }

  /**
   * toast('Proyecto creado', 'success')
   * tipos: 'info' (default) | 'success' | 'error' | 'warning' (alias 'ok' / 'warn')
   * opts.accion = { texto, alHacer } → a button in it (e.g. «Deshacer»).
   * opts.asunto = what it is about: only the last one of each subject is on screen
   *   (without it, the same text twice is the same subject).
   * Auto-dismiss 4 s (8 s with an action), paused while the mouse is on it; 3 at most.
   */
  function toast(mensaje, tipo = 'info', duracion, opts = {}) {
    tipo = ({ ok: 'success', warn: 'warning' })[tipo] || tipo;
    const conAccion = !!(opts && opts.accion && typeof opts.accion.alHacer === 'function');
    if (duracion == null) duracion = conAccion ? 8000 : 4000;
    const cont = _contenedorToasts();
    _ubicarToasts(cont);
    const el = document.createElement('div');
    el.className = `ob-toast ${tipo}`;
    el.setAttribute('role', tipo === 'error' ? 'alert' : 'status');
    el.innerHTML = `${icon(TOAST_ICONS[tipo] || 'info')}<span class="ob-toast-txt"></span>`;
    el.querySelector('.ob-toast-txt').textContent = mensaje;

    let restante = duracion, desde = Date.now(), timer = 0, cerrado = false;
    const cerrar = () => {
      if (cerrado) return;
      cerrado = true;
      clearTimeout(timer);
      el.classList.add('saliendo');
      setTimeout(() => el.remove(), 120);
    };
    if (conAccion) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn--ghost btn--sm ob-toast-accion';
      b.textContent = opts.accion.texto || 'OK';
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        b.disabled = true;
        cerrar();
        try { opts.accion.alHacer(); } catch (_) {}
      });
      el.appendChild(b);
    }
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'btn-icon btn-icon--sm ob-toast-x';
    x.setAttribute('aria-label', 'Cerrar');
    x.setAttribute('data-tip', 'Cerrar');
    x.innerHTML = icon('x', 14);
    x.addEventListener('click', (e) => { e.stopPropagation(); cerrar(); });
    el.appendChild(x);

    const programar = () => { desde = Date.now(); timer = setTimeout(cerrar, restante); };
    el.addEventListener('pointerenter', () => { clearTimeout(timer); restante -= Date.now() - desde; });
    el.addEventListener('pointerleave', () => { if (!cerrado) { restante = Math.max(restante, 1500); programar(); } });
    el.addEventListener('click', cerrar);

    // (compared as passed: the translator may change the text on screen)
    el.dataset.asunto = (opts && opts.asunto) || `${tipo} ${mensaje}`;
    for (const viejo of Array.from(cont.children)) if (viejo.dataset.asunto === el.dataset.asunto) viejo.remove();
    cont.appendChild(el);
    // Max 3: the oldest goes.
    const vivos = Array.from(cont.children).filter((n) => !n.classList.contains('saliendo'));
    for (const viejo of vivos.slice(0, Math.max(0, vivos.length - TOAST_MAX))) {
      viejo.classList.add('saliendo');
      setTimeout(() => viejo.remove(), 120);
    }
    programar();
    return el;
  }

  /** Text → HTML, safe inside attributes too (quotes escaped). */
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /** «Ctrl Shift F» as this computer's keyboard says it (⌘⇧F on a Mac; Ctrl works there too). */
  const _MAC = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || '');
  const kbd = (s) => (_MAC ? String(s).replace(/Ctrl /g, '⌘').replace(/Shift /g, '⇧').replace(/Alt /g, '⌥') : String(s));

  /** A modal dialog is on screen and owns the keyboard: global shortcuts stand down.
   *  A dialog that stays in the page while closed (`hidden`) doesn't count. */
  function hayDialogo() { return !!document.querySelector('.dialog-scrim:not([hidden])'); }

  /* ── Dialog (Promise) ─────────────────────────────────────────── */
  /** Enter = the main action, except where Enter already means something: another button (on
   *  «Cancelar» it cancels), a link, a text of several lines. PURE. */
  function enterAcepta(donde, principal) {
    if (!donde || !donde.closest) return true;
    const b = donde.closest('button, a[href], summary, select');
    return donde.tagName !== 'TEXTAREA' && (!b || b === principal);
  }
  /**
   * const v = await dialogo({
   *   titulo: 'Renombrar', descripcion: 'Opcional', cuerpo: Node|null,
   *   acciones: [{ texto: 'Cancelar', valor: null }, { texto: 'Guardar', valor: 'ok', primaria: true }],
   *   ancho: 'sm' | 'md' | 'lg', peligro: false,
   *   alAceptar(valor) → value to resolve with (lets a form read its inputs); undefined
   *     keeps it open; a Promise shows the primary button busy until it settles,
   *   alMontar(terminar) → once it is on screen; terminar(valor) closes it from its body,
   * });
   * Resolves with the clicked action's `valor` (Enter = the primary one),
   * or null on Esc / scrim click / close. Focus is trapped inside.
   */
  function dialogo(opts = {}) {
    const {
      titulo = '', descripcion = '', cuerpo = null, acciones = [], ancho = 'md',
      peligro = false, cerrable = true, alAceptar = null, clase = '',
    } = opts;
    return new Promise((resolve) => {
      const prevFoco = document.activeElement;
      const scrim = document.createElement('div');
      scrim.className = 'ob-confirm-overlay dialog-scrim';
      const caja = document.createElement('div');
      caja.className = `ob-confirm dialog${ancho === 'sm' ? ' dialog--sm' : ancho === 'lg' ? ' dialog--lg' : ''}${clase ? ' ' + clase : ''}`;
      caja.setAttribute('role', peligro ? 'alertdialog' : 'dialog');
      caja.setAttribute('aria-modal', 'true');
      caja.tabIndex = -1;
      const uid = 'dlg-' + Math.random().toString(36).slice(2, 8);
      const head = document.createElement('div');
      head.className = 'dialog__header';
      const h = document.createElement('h2');
      h.className = 'ob-confirm-title dialog__title';
      h.id = uid + '-t';
      h.textContent = titulo;
      head.appendChild(h);
      caja.setAttribute('aria-labelledby', h.id);
      if (descripcion) {
        const d = document.createElement('p');
        d.className = 'ob-confirm-msg dialog__desc';
        d.id = uid + '-d';
        d.textContent = descripcion;
        head.appendChild(d);
        caja.setAttribute('aria-describedby', d.id);
      }
      caja.appendChild(head);
      if (cerrable) {
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'btn-icon btn-icon--sm dialog__close';
        x.setAttribute('aria-label', 'Cerrar');
        x.setAttribute('data-tip', 'Cerrar');
        x.setAttribute('data-tip-kbd', 'Esc');
        x.innerHTML = icon('x', 14);
        x.addEventListener('click', () => terminar(null));
        caja.appendChild(x);
      }
      if (cuerpo) {
        const b = document.createElement('div');
        b.className = 'dialog__body';
        b.appendChild(cuerpo);
        caja.appendChild(b);
      }
      let primaria = null;
      if (acciones.length) {
        const pie = document.createElement('div');
        pie.className = 'ob-confirm-actions dialog__footer';
        for (const a of acciones) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn btn--lg'
            + (a.primaria ? ' btn--primary' : '')
            + ((a.peligro || (a.primaria && peligro)) ? ' btn--danger' : '');
          btn.textContent = a.texto;
          if (a.act) btn.dataset.act = a.act;
          btn.addEventListener('click', () => aceptar(a));
          if (a.primaria) primaria = { a, btn };
          pie.appendChild(btn);
        }
        caja.appendChild(pie);
      }
      scrim.appendChild(caja);

      function aceptar(a) {
        let v = a.valor;
        if (a.primaria && typeof alAceptar === 'function') {
          try { v = alAceptar(v); } catch (_) {}
          if (v && typeof v.then === 'function') {
            const btn = primaria.btn;
            if (btn.getAttribute('aria-busy') === 'true') return;
            btn.setAttribute('aria-busy', 'true');
            v.catch(() => undefined).then((r) => {
              btn.removeAttribute('aria-busy');
              if (r !== undefined && scrim.isConnected) terminar(r);
            });
            return;
          }
          if (v === undefined) return;   // validation failed: stay open
        }
        terminar(v);
      }
      function terminar(v) {
        document.removeEventListener('keydown', onKey, true);
        scrim.remove();
        try { if (prevFoco && prevFoco.isConnected) prevFoco.focus({ preventScroll: true }); } catch (_) {}
        resolve(v === undefined ? null : v);
      }
      function onKey(e) {
        if (!scrim.isConnected) return;
        // Stacked dialogs: only the topmost one handles keys (Esc closes just that one).
        const scrims = document.querySelectorAll('.dialog-scrim:not([hidden])');
        if (scrims[scrims.length - 1] !== scrim) return;
        if (document.querySelector('.menu, .popover')) return;   // what it opened has the keys
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (cerrable) terminar(null); return; }
        if (e.key === 'Enter' && primaria && !e.shiftKey && !e.isComposing && enterAcepta(e.target, primaria.btn)) {
          e.preventDefault(); e.stopPropagation(); aceptar(primaria.a); return;
        }
        if (e.key === 'Tab') {   // focus trap
          const fs = Array.from(caja.querySelectorAll(_FOCUSABLE)).filter((n) => n.offsetParent !== null);
          if (!fs.length) { e.preventDefault(); caja.focus(); return; }
          const i = fs.indexOf(document.activeElement);
          if (e.shiftKey && (i <= 0)) { e.preventDefault(); fs[fs.length - 1].focus(); }
          else if (!e.shiftKey && (i === fs.length - 1 || i === -1)) { e.preventDefault(); fs[0].focus(); }
        }
      }
      scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim && cerrable) scrim._fuera = true; });
      scrim.addEventListener('click', (e) => { if (e.target === scrim && scrim._fuera) terminar(null); scrim._fuera = false; });
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(scrim);
      opts.alMontar?.(terminar);   // a body that closes its own dialog: terminar(value)
      const foco = caja.querySelector('[autofocus]') || caja.querySelector('.dialog__body input, .dialog__body textarea') || (primaria && primaria.btn) || caja;
      foco.focus();
      if (foco.select && foco.tagName === 'INPUT') foco.select();
    });
  }

  /* ── Confirm (Promise<bool>) ─────────────────────────────────── */
  /**
   * const ok = await confirmar('¿Eliminar la terminal?', { peligro: true });
   * opts: { titulo = '¿Confirmás?', confirmText = 'Confirmar',
   *         cancelText = 'Cancelar', peligro = false }
   */
  function confirmar(mensaje, opts = {}) {
    const {
      titulo      = '¿Confirmás?',
      confirmText = 'Confirmar',
      cancelText  = 'Cancelar',
      peligro     = false,
    } = opts;
    return dialogo({
      titulo, descripcion: mensaje, ancho: 'sm', peligro,
      acciones: [
        { texto: cancelText, valor: false, act: 'cancel' },
        { texto: confirmText, valor: true, primaria: true, act: 'ok' },
      ],
    }).then((v) => v === true);
  }

  /* ── Text prompt (Promise<string|null>) ──────────────────────── */
  /**
   * const nombre = await pedirTexto('Nombre nuevo:', { valor: 'actual' });
   * opts: { titulo = 'Ingresá un valor', valor = '', placeholder = '',
   *         confirmText = 'Aceptar', cancelText = 'Cancelar' }
   */
  function pedirTexto(mensaje, opts = {}) {
    const {
      titulo      = 'Ingresá un valor',
      valor       = '',
      placeholder = '',
      confirmText = 'Aceptar',
      cancelText  = 'Cancelar',
    } = opts;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'input ob-confirm-input';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.value = valor;
    input.placeholder = placeholder;
    if (mensaje) input.setAttribute('aria-label', mensaje);
    return dialogo({
      titulo, descripcion: mensaje, cuerpo: input, ancho: 'sm',
      acciones: [
        { texto: cancelText, valor: null, act: 'cancel' },
        { texto: confirmText, valor: 'ok', primaria: true, act: 'ok' },
      ],
      alAceptar: () => input.value.trim() || null,
    });
  }

  /* ── Menu ────────────────────────────────────────────────────── */
  /**
   * const m = menu(anchor, [
   *   { group: 'Proyecto' },
   *   { label: 'Renombrar', icon: 'edit', kbd: 'F2', onSelect: () => … },
   *   { label: 'Fijar', checked: true, onSelect: … },
   *   '-',                                     // separator
   *   { label: 'Más', items: [ … ] },          // submenu (hover 120 ms / →)
   *   { label: 'Eliminar', icon: 'trash', danger: true, onSelect: … },
   * ], { lado: 'bottom', alinear: 'start', onClose });
   * anchor: Element | DOMRect | { x, y } (context menu at the pointer).
   * Opaque, hairline, one shadow. Keyboard: ↑ ↓ Home End, type-ahead,
   * Enter/Space select, → opens a submenu, ← / Esc close (focus returns).
   * Click outside closes. Returns { el, close }.
   */
  let _menuAbierto = null;

  function _iconoHtml(ic) {
    if (!ic) return '';
    if (typeof ic === 'string' && ic.trim().startsWith('<')) return ic;   // trusted markup from the caller
    return icon(ic, 16);
  }

  function _armarMenu(items, nivel, cerrarTodo) {
    const el = document.createElement('div');
    el.className = 'menu';
    el.setAttribute('role', 'menu');
    el.tabIndex = -1;
    const filas = [];
    for (const it of items || []) {
      if (it === '-' || (it && it.separator)) {
        const s = document.createElement('div');
        s.className = 'menu__sep';
        s.setAttribute('role', 'separator');
        el.appendChild(s);
        continue;
      }
      if (it && it.group) {
        const g = document.createElement('div');
        g.className = 'menu__group';
        g.textContent = it.group;
        el.appendChild(g);
        continue;
      }
      if (!it) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'menu__item' + (it.danger ? ' menu__item--danger' : '');
      b.tabIndex = -1;
      const tieneCheck = it.checked !== undefined;
      b.setAttribute('role', tieneCheck ? 'menuitemcheckbox' : 'menuitem');
      if (tieneCheck) b.setAttribute('aria-checked', it.checked ? 'true' : 'false');
      if (it.disabled) b.setAttribute('aria-disabled', 'true');
      let html = '';
      if (tieneCheck) html += `<span class="menu__check">${it.checked ? icon('check', 16) : ''}</span>`;
      if (it.icon) html += `<span class="menu__icon">${_iconoHtml(it.icon)}</span>`;
      html += '<span class="menu__label"></span>';
      if (it.hint) html += '<span class="menu__hint"></span>';
      if (it.kbd) html += '<span class="menu__kbd"></span>';
      if (it.items) html += '<svg class="menu__chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
      b.innerHTML = html;
      b.querySelector('.menu__label').textContent = it.label || '';
      if (it.hint) b.querySelector('.menu__hint').textContent = it.hint;
      if (it.kbd) b.querySelector('.menu__kbd').textContent = kbd(it.kbd);
      if (it.tip) b.setAttribute('data-tip', it.tip);
      if (it.items) { b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false'); }
      filas.push({ it, b });
      el.appendChild(b);
    }
    return { el, filas, nivel };
  }

  // A press on the anchor of an open menu/popover closes it on pointerdown;
  // the click that follows must not re-open it (toggle).
  const _recienCerrado = (anchor) => !!(anchor && anchor.__jwCerradoT && performance.now() - anchor.__jwCerradoT < 400);

  function menu(anchor, items, opts = {}) {
    if (_recienCerrado(anchor)) { anchor.__jwCerradoT = 0; return { el: null, close() {} }; }
    if (_menuAbierto) _menuAbierto.close(false);
    const { lado = 'bottom', alinear = 'start', onClose = null, clase = '' } = opts;
    const prevFoco = document.activeElement;
    const pila = [];   // open levels: [{ el, filas, activo, sub, padreFila }]
    let cerrado = false;

    function close(devolverFoco = true) {
      if (cerrado) return;
      cerrado = true;
      for (const n of pila) n.el.remove();
      pila.length = 0;
      document.removeEventListener('pointerdown', onFuera, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onResize);
      if (anchor && anchor.setAttribute) anchor.setAttribute('aria-expanded', 'false');
      if (_menuAbierto === ctl) _menuAbierto = null;
      if (devolverFoco) {
        const dest = (anchor && anchor.focus) ? anchor : prevFoco;
        try { if (dest && dest.isConnected) dest.focus({ preventScroll: true }); } catch (_) {}
      }
      if (typeof onClose === 'function') { try { onClose(); } catch (_) {} }
    }

    function resaltar(nivel, i) {
      const n = pila[nivel];
      if (!n) return;
      n.filas.forEach((f, k) => f.b.classList.toggle('is-active', k === i));
      n.activo = i;
      const f = n.filas[i];
      if (f) { f.b.focus({ preventScroll: true }); f.b.scrollIntoView({ block: 'nearest' }); }
    }
    function mover(nivel, delta) {
      const n = pila[nivel];
      if (!n || !n.filas.length) return;
      let i = n.activo == null ? (delta > 0 ? -1 : n.filas.length) : n.activo;
      for (let k = 0; k < n.filas.length; k++) {
        i = (i + delta + n.filas.length) % n.filas.length;
        if (!n.filas[i].it.disabled) break;
      }
      resaltar(nivel, i);
    }
    function cerrarDesde(nivel) {
      while (pila.length > nivel) {
        const n = pila.pop();
        n.el.remove();
        if (n.padreFila) n.padreFila.b.setAttribute('aria-expanded', 'false');
      }
    }
    function abrirSub(nivel, i, enfocar) {
      const padre = pila[nivel];
      const f = padre && padre.filas[i];
      if (!f || !f.it.items || f.it.disabled) return;
      if (pila[nivel + 1] && pila[nivel + 1].padreFila === f) { if (enfocar) mover(nivel + 1, 1); return; }
      cerrarDesde(nivel + 1);
      const sub = _armarMenu(f.it.items, nivel + 1);
      sub.padreFila = f;
      sub.activo = null;
      montar(sub, f.b, 'right', 'start', 2);
      f.b.setAttribute('aria-expanded', 'true');
      if (enfocar) mover(nivel + 1, 1);
    }
    function elegir(nivel, i) {
      const f = pila[nivel] && pila[nivel].filas[i];
      if (!f || f.it.disabled) return;
      if (f.it.items) { abrirSub(nivel, i, true); return; }
      close();
      if (typeof f.it.onSelect === 'function') { try { f.it.onSelect(f.it); } catch (e) { console.error(e); } }
    }
    function montar(n, ancla, l, a, off) {
      if (clase) n.el.classList.add(...clase.split(/\s+/).filter(Boolean));
      document.body.appendChild(n.el);
      _colocar(n.el, ancla, { lado: l, alinear: a, offset: off });
      pila.push(n);
      const nivel = pila.length - 1;
      let tSub = 0;
      n.filas.forEach((f, i) => {
        f.b.addEventListener('pointerenter', () => {
          clearTimeout(tSub);
          resaltar(nivel, i);
          if (f.it.items) tSub = setTimeout(() => abrirSub(nivel, i, false), 120);
          else tSub = setTimeout(() => cerrarDesde(nivel + 1), 120);
        });
        f.b.addEventListener('click', (e) => { e.preventDefault(); elegir(nivel, i); });
      });
    }

    let _busca = '', _tBusca = 0;
    function onKey(e) {
      const nivel = pila.length - 1;
      const n = pila[nivel];
      if (!n) return;
      const k = e.key;
      if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); if (nivel > 0) { cerrarDesde(nivel); resaltar(nivel - 1, pila[nivel - 1].activo); } else close(); return; }
      if (k === 'ArrowDown') { e.preventDefault(); mover(nivel, 1); return; }
      if (k === 'ArrowUp') { e.preventDefault(); mover(nivel, -1); return; }
      if (k === 'Home') { e.preventDefault(); n.activo = null; mover(nivel, 1); return; }
      if (k === 'End') { e.preventDefault(); n.activo = null; mover(nivel, -1); return; }
      if (k === 'ArrowRight') { e.preventDefault(); if (n.activo != null) abrirSub(nivel, n.activo, true); return; }
      if (k === 'ArrowLeft') { e.preventDefault(); if (nivel > 0) { cerrarDesde(nivel); resaltar(nivel - 1, pila[nivel - 1].activo); } return; }
      if (k === 'Enter' || k === ' ') { e.preventDefault(); if (n.activo != null) elegir(nivel, n.activo); return; }
      if (k === 'Tab') { e.preventDefault(); close(); return; }
      if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {   // type-ahead
        clearTimeout(_tBusca);
        _busca += k.toLowerCase();
        _tBusca = setTimeout(() => { _busca = ''; }, 600);
        const i = n.filas.findIndex((f) => !f.it.disabled && String(f.it.label || '').toLowerCase().startsWith(_busca));
        if (i >= 0) resaltar(nivel, i);
        e.preventDefault();
      }
    }
    function onFuera(e) {
      if (pila.some((n) => n.el.contains(e.target))) return;
      if (anchor && anchor.contains && anchor.contains(e.target)) { anchor.__jwCerradoT = performance.now(); close(); return; }
      close(false);
    }
    function onResize() { close(false); }

    const raiz = _armarMenu(items, 0);
    raiz.activo = null;
    montar(raiz, anchor, lado, alinear, 4);
    raiz.el.focus({ preventScroll: true });
    if (anchor && anchor.setAttribute) { anchor.setAttribute('aria-expanded', 'true'); anchor.setAttribute('aria-haspopup', 'menu'); }
    if (opts.teclado) mover(0, 1);   // opened from the keyboard: highlight the first item
    setTimeout(() => {
      if (cerrado) return;
      document.addEventListener('pointerdown', onFuera, true);
      window.addEventListener('resize', onResize);
      window.addEventListener('blur', onResize);
    }, 0);
    document.addEventListener('keydown', onKey, true);
    const ctl = { get el() { return raiz.el; }, close };
    _menuAbierto = ctl;
    return ctl;
  }

  /* ── Popover ─────────────────────────────────────────────────── */
  /**
   * const p = popover(anchor, contentNode, { lado: 'bottom', alinear: 'start',
   *                                          pad: true, clase: '', onClose, foco: true });
   * A floating panel next to anchor: opaque bg-2, hairline + one shadow,
   * no blur. Esc / click outside close it and focus returns to the anchor.
   * Opening a popover from the same anchor again closes it (toggle).
   * Returns { el, close, reubicar }.
   */
  const _popoversVivos = new Map();   // anchor → controller
  function popover(anchor, contenido, opts = {}) {
    const previo = anchor && _popoversVivos.get(anchor);
    if (previo) { previo.close(); return previo; }
    if (_recienCerrado(anchor)) { anchor.__jwCerradoT = 0; return { el: null, close() {}, reubicar() {} }; }
    if (_menuAbierto) _menuAbierto.close(false);
    const { lado = 'bottom', alinear = 'start', pad = false, clase = '', onClose = null, foco = true, offset = 4 } = opts;
    const prevFoco = document.activeElement;
    const el = document.createElement('div');
    el.className = 'popover' + (pad ? ' popover--pad' : '') + (clase ? ' ' + clase : '');
    el.setAttribute('role', opts.role || 'dialog');
    el.tabIndex = -1;
    if (contenido) el.appendChild(contenido);
    document.body.appendChild(el);
    const reubicar = () => {
      if (el.style.top && anchor instanceof Element && !anchor.getClientRects().length) return;   // its button was hidden meanwhile: stay
      _colocar(el, anchor, { lado, alinear, offset });
    };
    reubicar();
    let cerrado = false;
    function close(devolverFoco = true) {
      if (cerrado) return;
      cerrado = true;
      el.remove();
      document.removeEventListener('pointerdown', onFuera, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', reubicar);
      if (anchor && anchor.setAttribute) anchor.setAttribute('aria-expanded', 'false');
      if (anchor) _popoversVivos.delete(anchor);
      if (devolverFoco) {
        const dest = (anchor && anchor.focus) ? anchor : prevFoco;
        try { if (dest && dest.isConnected && el.contains(document.activeElement) === false) dest.focus({ preventScroll: true }); } catch (_) {}
      }
      if (typeof onClose === 'function') { try { onClose(); } catch (_) {} }
    }
    function onKey(e) {
      if (e.key === 'Escape' && !document.querySelector('.menu')) { e.preventDefault(); e.stopPropagation(); close(); }
    }
    function onFuera(e) {
      if (el.contains(e.target)) return;
      if (e.target && e.target.closest && e.target.closest('.menu, .dialog-scrim')) return;   // a menu/dialog it opened
      if (anchor && anchor.contains && anchor.contains(e.target)) { anchor.__jwCerradoT = performance.now(); close(); return; }
      close(false);
    }
    setTimeout(() => {
      if (cerrado) return;
      document.addEventListener('pointerdown', onFuera, true);
      window.addEventListener('resize', reubicar);
    }, 0);
    document.addEventListener('keydown', onKey, true);
    if (anchor && anchor.setAttribute) anchor.setAttribute('aria-expanded', 'true');
    if (foco) {
      const f = el.querySelector('[autofocus]') || el.querySelector(_FOCUSABLE) || el;
      try { f.focus({ preventScroll: true }); } catch (_) {}
    }
    const ctl = { el, close, reubicar };
    if (anchor) _popoversVivos.set(anchor, ctl);
    return ctl;
  }

  function apiFetch(url, opts) {
    return fetch(url, opts);
  }

  /* ── Logos de CLIs (SVGs vendoreados de @lobehub/icons-static-svg@1.91.0) ── */
  // A plain shell ('manual') has no logo: a «$».
  const CLI_LOGOS = { claude: 'claude-color', codex: 'codex-color', opencode: 'opencode', qwen: 'qwen-color', antigravity: 'antigravity', grok: 'grok', cursor: 'cursor', pi: 'pi' };
  function cliLogo(tipo, size = 16) {
    const f = CLI_LOGOS[tipo];
    if (!f) return `<span class="cli-logo cli-logo-shell" style="width:${size}px;height:${size}px" aria-hidden="true">$</span>`;
    const inv = ['opencode', 'antigravity', 'grok', 'cursor', 'pi'].includes(tipo) ? ' cli-logo-inv' : '';
    return `<img class="cli-logo${inv}" src="/static/shared/icons/${f}.svg?v=1" width="${size}" height="${size}" alt="" aria-hidden="true">`;
  }

  /* ── Export global ───────────────────────────────────────────── */
  window.icon = icon;
  window.toast = toast;
  window.confirmar = confirmar;
  window.pedirTexto = pedirTexto;
  window.apiFetch = apiFetch;
  window.cliLogo = cliLogo;
  // The primitives namespace (shared/DESIGN.md): ui.menu / ui.popover / ui.dialogo…
  window.ui = Object.assign(window.ui || {}, { esc, kbd, icon, toast, confirmar, pedirTexto, dialogo, hayDialogo, menu, popover, cliLogo, _pure: { enterAcepta } });
})();
