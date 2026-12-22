// JARVIS — Configuración (redesign 2026-12, shared/DESIGN.md §8.7).
// A full-screen PAGE (not a modal): a 232 px nav on the frame color (Volver,
// search, sections, version line) and the content on the surface color,
// centered at 680 px. Every section is built from the shared primitives
// (`.group` / `.group-row`, `.switch`, `.seg`, `.btn`, `.kbd`, `.row`):
// flat groups, sentence-case labels, status as dot + text, the accent only on
// controls that are on or focused. Memoria renders INSIDE this page (no more
// overlay hand-off) and Extensiones is a read-only list.
// Exposes window.JarvisSettings = { init, onProjectChanged, open, close, isOpen,
// refrescar, onCuentaAgregada }.
(() => {
  'use strict';

  let _projectId    = null;
  let _abierta      = false;
  let _seccion      = 'voz';
  let _prevFocus    = null;
  let _altaCerrar   = null;   // cierre del modal de alta de cuenta (si está abierto)
  let _altaResolver = null;   // handler de "cuenta detectada" para ese modal
  let _resSel       = -1;     // índice seleccionado en los resultados de búsqueda

  const SECCIONES = [
    { grupo: 'general', items: [
      { id: 'voz',        label: 'Voz',         icon: 'mic' },
      { id: 'atajos',     label: 'Teclado',     icon: 'keyboard' },
      { id: 'apariencia', label: 'Apariencia',  icon: 'sliders' },
      { id: 'cuentas',    label: 'Cuentas y uso', icon: 'key' },
      { id: 'modelos',    label: 'Modelos',     icon: 'cpu' },
      { id: 'computadora', label: 'Computadora', icon: 'monitor' },
    ]},
    { grupo: 'proyecto', items: [
      { id: 'skills',    label: 'Extensiones', icon: 'plug' },
      { id: 'memoria',   label: 'Memoria',     icon: 'brain' },
    ]},
  ];

  const SEC_META = {
    voz:        { t: 'Voz',         sub: 'La tecla para hablar, el dictado y los avisos.' },
    atajos:     { t: 'Teclado',     sub: 'Los atajos del workspace. Los configurables se cambian acá.' },
    apariencia: { t: 'Apariencia',  sub: 'Modo, color de acento, contraste, idioma y escala. Se aplica al instante.' },
    cuentas:    { t: 'Cuentas y uso', sub: 'Cuánto le queda a cada cuenta y cuál usa cada CLI. Cambiás sin re-loguearte.' },
    modelos:    { t: 'Modelos',     sub: 'Conectá las compañías de IA que usás: sus modelos aparecen al elegir el modelo de un agente.' },
    computadora: { t: 'Computadora', sub: 'Lo que pueden usar los agentes en esta máquina: su navegador, tu pantalla, un escritorio virtual y las terminales.' },
    skills:     { t: 'Extensiones', sub: 'Plugins de Claude Code y las skills y reglas que lee cada IA.' },
    memoria:    { t: 'Memoria',     sub: 'Lo que los agentes saben de este proyecto (.jarvis/memory/).' },
  };

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));   // incluye comillas: se usa en atributos;
  const _t = (s) => window.JarvisI18n?.t?.(s) ?? s;
  const _root = () => document.getElementById('jw-settings');
  const $ = (s) => _root()?.querySelector(s);
  const _itemDe = (id) => SECCIONES.flatMap(g => g.items).find(i => i.id === id);
  const _GRUPO = { general: 'General', proyecto: 'Proyecto' };
  const FLECHA = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6"/></svg>';

  /* ═══════════════════════════════════════════════════════════
     FRAME
     ═══════════════════════════════════════════════════════════ */
  function _render() {
    const root = _root();
    if (!root) return;
    root.innerHTML = `
      <div class="sx">
        <aside class="sx-side">
          <button class="row sx-back" id="sx-close" type="button" data-tip="${esc(_t('Volver al workspace'))}" data-tip-kbd="Esc">
            ${FLECHA}<span class="row__title">${esc(_t('Volver'))}</span>
          </button>
          <span class="input-wrap sx-find">
            ${icon('search', 14)}
            <input id="sx-q" class="input input--sm" type="text" placeholder="${esc(_t('Buscar ajuste'))}" autocomplete="off"
                   spellcheck="false" aria-label="${esc(_t('Buscar ajuste'))}">
            <span class="kbd">/</span>
          </span>
          <nav class="sx-nav" id="sx-nav" aria-label="${esc(_t('Secciones'))}">
            ${SECCIONES.map(g => `
              <h3 class="sx-nav-t">${esc(_t(_GRUPO[g.grupo] || g.grupo))}</h3>
              ${g.items.map(i => `
                <button class="row sx-item" type="button" data-sec="${i.id}"${i.id === _seccion ? ' aria-current="page"' : ''}>
                  ${icon(i.icon, 16)}<span class="row__title">${esc(_t(i.label))}</span>
                </button>`).join('')}`).join('')}
          </nav>
          <div class="sx-res" id="sx-res" role="listbox" aria-label="${esc(_t('Resultados'))}" hidden></div>
          <!-- Versión de Jarvis: la pinta y la mantiene al día updater.js
               («Jarvis vX.Y.Z · al día» o «· Actualizar»). -->
          <div class="sx-ver" id="sx-ver" hidden></div>
        </aside>
        <main class="sx-main" id="sx-scroll">
          <div class="sx-page" id="sx-page">
            <header class="sx-head">
              <h1 class="sx-title" id="sx-t"></h1>
              <p class="sx-sub" id="sx-sub"></p>
            </header>
            <div class="sx-sheet" id="sx-sheet"></div>
          </div>
        </main>
      </div>`;

    $('#sx-close').addEventListener('click', close);
    root.querySelectorAll('.sx-item').forEach(b =>
      b.addEventListener('click', () => setSeccion(b.dataset.sec)));
    // ↑ ↓ move between sections (roving over the nav rows).
    $('#sx-nav').addEventListener('keydown', (e) => {
      const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!d) return;
      const items = [...root.querySelectorAll('.sx-item')];
      const i = items.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault();
      const x = items[(i + d + items.length) % items.length];
      x.focus(); setSeccion(x.dataset.sec);
    });

    _wireBusqueda();
    const ver = $('#sx-ver');
    if (ver && window.JarvisUpdater?.mostrarVersion) window.JarvisUpdater.mostrarVersion(ver);
    _renderSeccion();
  }

  function setSeccion(sec) {
    if (!sec || sec === _seccion || !_itemDe(sec)) return;
    _seccion = sec;
    _root()?.querySelectorAll('.sx-item').forEach(b => {
      if (b.dataset.sec === sec) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    _renderSeccion();
  }

  function _desmontarModulos() {
    window.JarvisExtensiones?.desmontar?.();
    window.JarvisMemory?.desmontar?.();
  }

  function _renderSeccion() {
    const meta = SEC_META[_seccion] || {};
    const t = $('#sx-t'), sub = $('#sx-sub'), sheet = $('#sx-sheet');
    if (!sheet) return;
    t.textContent = _t(meta.t || '');
    sub.textContent = _t(meta.sub || '');
    _desmontarModulos();
    // Memoria is a two-pane browser: the page grows to the full width and
    // height of the content area (its list and reader scroll on their own).
    $('#sx-scroll')?.setAttribute('data-sec', _seccion);
    sheet.innerHTML = '';
    ({
      voz: _renderVoz, atajos: _renderAtajos, apariencia: _renderApariencia, memoria: _renderMemoria,
      cuentas: _renderCuentas, skills: _renderSkills,
      modelos: (sh) => window.JarvisModelos?.montar?.(sh, { proyecto: () => _projectId }),
      computadora: (sh) => window.JarvisComputadora?.montar?.(sh),
    }[_seccion] || (() => {}))(sheet);
    sheet.classList.remove('sx-in'); void sheet.offsetWidth; sheet.classList.add('sx-in');
    $('#sx-scroll').scrollTop = 0;
  }

  /* ── Deep search: every SETTING, not every section ── */
  function _indexAjustes() {
    const idx = [];
    const push = (sec, label, extra, key) => idx.push({ sec, label, extra: extra || '', key: key === undefined ? label : key });
    SECCIONES.forEach(g => g.items.forEach(it => push(it.id, it.label, g.grupo, null)));
    (window.JarvisControls?.list?.() || []).forEach(c =>
      push(c.mode === 'press' ? 'atajos' : 'voz', c.label, 'tecla atajo binding key shortcut'));
    _DICTADO_OPTS.forEach(o => push('voz', o.label, o.desc));
    push('voz', _SALUDO.label, 'bienvenida voz tts saludo welcome greeting spoken');
    push('voz', 'Tecla para hablar', 'push to talk ptt dictado voz alt groq key', 'Tecla para hablar');
    push('voz', 'Notificaciones del navegador', 'sistema permiso avisos push notifications alerts');
    push('voz', 'Sonido al terminar una tarea', 'acorde agente espera aviso sound chime');
    push('voz', 'Tono del aviso', 'acorde campana ding digital suave tone');
    push('voz', 'Volumen del aviso', 'volumen sonido fuerte bajo volume sound loud quiet');
    push('atajos', 'Atajos del workspace', 'teclado ctrl esc teclas keyboard shortcuts keys');
    push('apariencia', 'Modo', 'tema sistema claro oscuro theme system light dark mode');
    push('apariencia', 'Color de acento', 'acento color azul cielo turquesa verde naranja mono accent blue sky teal green orange');
    push('apariencia', 'Contraste', 'contraste alto estándar accesibilidad contrast high accessibility');
    push('apariencia', 'Escala de la app', 'zoom tamaño agrandar achicar interfaz letra grande size scale font');
    push('apariencia', 'Idioma de la interfaz', 'español english lang', 'Idioma');
    push('cuentas', 'Uso de la suscripción', 'cuota límite plan barras sesión semana mes usage quota limit bars week month');
    push('cuentas', 'Rotación automática', 'cuota límite cambiar sola siguiente cuenta auto rotate quota limit switch');
    push('cuentas', 'Seguir solo después de rotar', 'seguir continuar solo límite cuota cuenta continue keep going after rotation limit');
    push('cuentas', 'Conectar cuenta nueva', 'login oauth vincular cli account link');
    push('computadora', 'Esta computadora', 'agentes navegador pantalla escritorio virtual xvfb xdotool terminales diagnosticar computer browser screen desktop');
    push('modelos', 'Conectar una compañía', 'anthropic openai google gemini xai grok deepseek openrouter groq mistral ollama lm studio clave api key provider modelos gratis free');
    push('skills', 'Plugins instalados', 'marketplace extensiones claude', null);
    push('skills', 'Skills e instrucciones', 'skill regla agents.md gemini codex cursor copilot qwen opencode windsurf', null);
    push('memoria', 'Memorias del proyecto', 'wikilinks notas salud memory notes health lecciones', null);
    return idx;
  }

  function _wireBusqueda() {
    const input = $('#sx-q'), nav = $('#sx-nav'), res = $('#sx-res');
    const idx = _indexAjustes();
    const pintar = () => {
      const q = input.value.trim().toLowerCase();
      if (!q) { res.hidden = true; res.innerHTML = ''; nav.hidden = false; _resSel = -1; return; }
      // Also against the TRANSLATED label: with the UI in English you search in English.
      const hits = idx.filter(a =>
        a.label.toLowerCase().includes(q) || _t(a.label).toLowerCase().includes(q)
        || a.extra.toLowerCase().includes(q)).slice(0, 10);
      nav.hidden = true; res.hidden = false;
      _resSel = hits.length ? 0 : -1;
      res.innerHTML = hits.length ? hits.map((h, i) => {
        const it = _itemDe(h.sec);
        return `<button class="row row--2l sx-res-i" type="button" role="option" data-sec="${h.sec}"
                        ${h.key ? `data-key="${esc(h.key)}"` : ''} aria-selected="${i === 0}">
          ${icon(it ? it.icon : 'settings', 16)}
          <span class="row__text"><span class="row__title">${esc(_t(h.label))}</span><span class="row__meta">${esc(_t(it ? it.label : h.sec))}</span></span>
        </button>`;
      }).join('') : `<p class="sx-res-none">${esc(_t('Nada coincide con'))} «${esc(input.value.trim())}».</p>`;
      res.querySelectorAll('.sx-res-i').forEach(b => b.addEventListener('click', () => {
        _saltarA(b.dataset.sec, b.dataset.key || null);
        input.value = ''; pintar();
      }));
    };
    input.addEventListener('input', pintar);
    input.addEventListener('keydown', (e) => {
      const items = [...res.querySelectorAll('.sx-res-i')];
      if (e.key === 'Escape' && input.value) { e.preventDefault(); e.stopPropagation(); input.value = ''; pintar(); return; }
      if (!items.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        _resSel = (_resSel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items.forEach((el, i) => el.setAttribute('aria-selected', String(i === _resSel)));
        items[_resSel].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') { e.preventDefault(); items[Math.max(0, _resSel)].click(); }
    });
  }

  function _saltarA(sec, key) {
    setSeccion(sec);
    if (!key) return;
    requestAnimationFrame(() => {
      const el = _root()?.querySelector(`#sx-sheet [data-key="${CSS.escape(key)}"]`);
      if (!el) return;
      const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ block: 'center', behavior: quieto ? 'auto' : 'smooth' });
      el.classList.add('sx-hit');
      setTimeout(() => el.classList.remove('sx-hit'), 1400);
    });
  }

  /* ── Open / close ── */
  function open(seccion) {
    // An unknown id (stale link, renamed section) falls back to the first
    // section instead of a blank page with nothing selected.
    if (seccion) _seccion = _itemDe(seccion) ? seccion : SECCIONES[0].items[0].id;
    else if (!_itemDe(_seccion)) _seccion = SECCIONES[0].items[0].id;
    if (_abierta) { _render(); return; }
    _prevFocus = document.activeElement;
    _abierta = true;
    const root = _root();
    if (!root) return;
    root.hidden = false;
    _render();
    document.addEventListener('keydown', _onKey, true);
    requestAnimationFrame(() => _root()?.querySelector('.sx-item[aria-current="page"]')?.focus({ preventScroll: true }));
  }

  function close() {
    _abierta = false;
    _desmontarModulos();
    const root = _root();
    if (root) { root.hidden = true; root.innerHTML = ''; }
    // Voz/Teclado's DOM is detached: drop the callback so nothing paints on
    // removed nodes or keeps the detached subtree alive.
    if (window.JarvisControls) window.JarvisControls.onCambio = null;
    document.removeEventListener('keydown', _onKey, true);
    _prevFocus?.focus?.();
  }

  function _onKey(e) {
    if (!_abierta) return;
    // Memoria first: it owns Esc while editing and / for its own search.
    if (_seccion === 'memoria' && window.JarvisMemory?.tecla?.(e)) return;
    // Don't steal Esc from a sub-modal (account linking, confirm/prompt,
    // the voice setup) nor from a shortcut capture in progress. The search
    // box with text keeps its own Esc too.
    if (e.key === 'Escape'
        && !document.querySelector('.cta-alta-overlay')
        && !document.querySelector('.ob-confirm-overlay')
        && !document.querySelector('.gq-ov')
        && !document.querySelector('.menu, .popover')
        && !document.querySelector('.set-keybind.capturando')) {
      e.preventDefault(); e.stopPropagation(); close();
      return;
    }
    if (e.key === '/' && !/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '')) {
      e.preventDefault(); $('#sx-q')?.focus();
    }
  }

  /* ═══════════════════════════════════════════════════════════
     BUILDING BLOCKS — one level of grouping (DESIGN.md "Settings-style group")
     ═══════════════════════════════════════════════════════════ */
  // A titled group: `<h3 class="group-title">` + `.group` with the rows.
  const grupo = (titulo, filas, o = {}) => `
    <section class="sx-grp${o.cls ? ' ' + o.cls : ''}"${o.key ? ` data-key="${esc(o.key)}"` : ''}>
      ${titulo || o.aside ? `<div class="sx-grp-h">${titulo ? `<h3 class="group-title">${esc(_t(titulo))}</h3>` : ''}${o.aside || ''}</div>` : ''}
      <div class="group">${filas}</div>
      ${o.pie ? `<p class="sx-pie">${esc(_t(o.pie))}</p>` : ''}
    </section>`;

  // One row: label + description on the left, the control right-aligned.
  const fila = (label, desc, control, key, cls) => `
    <div class="group-row${cls ? ' ' + cls : ''}"${key ? ` data-key="${esc(key)}"` : ''}>
      <div class="group-row__text">
        <span class="group-row__label">${esc(_t(label))}</span>
        ${desc ? `<span class="group-row__desc">${esc(_t(desc))}</span>` : ''}
      </div>
      ${control ? `<div class="group-row__control">${control}</div>` : ''}
    </div>`;

  const sw = (id, on, label) =>
    `<input type="checkbox" class="switch" role="switch" id="${id}" ${on ? 'checked' : ''} aria-label="${esc(label || '')}">`;

  // Radio group (.seg) with roving arrows; `alElegir(valor)` on change.
  function _radios(cont, attr, alElegir) {
    if (!cont) return;
    const btns = Array.from(cont.querySelectorAll('[role="radio"]'));
    const marcar = (x) => btns.forEach((y) => {
      y.setAttribute('aria-checked', String(y === x));
      y.tabIndex = y === x ? 0 : -1;
    });
    marcar(btns.find((x) => x.getAttribute('aria-checked') === 'true') || btns[0]);
    cont.addEventListener('click', (e) => {
      const x = e.target.closest('[role="radio"]'); if (!x) return;
      marcar(x); alElegir(x.dataset[attr]);
    });
    cont.addEventListener('keydown', (e) => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const i = btns.findIndex((x) => x.getAttribute('aria-checked') === 'true');
      const x = btns[(i + d + btns.length) % btns.length];
      marcar(x); x.focus(); alElegir(x.dataset[attr]);
    });
  }

  /* ═══════════════════════════════════════════════════════════
     1 · VOZ
     ═══════════════════════════════════════════════════════════ */
  const _DICTADO_OPTS = [
    { ls: 'jarvis.voz.traducir',   on: '1',  off: '0',   def: false, label: 'Traducir a inglés',   desc: 'Lo que dictás se transcribe y se pasa a inglés.' },
    { ls: 'jarvis.voz.sonido',     on: 'on', off: 'off', def: true,  label: 'Bip al dictar',       desc: 'Un tono corto al empezar y al terminar de escuchar.' },
    { ls: 'jarvis.voz.autoenviar', on: '1',  off: '0',   def: false, label: 'Auto-enviar',         desc: 'Manda el mensaje al soltar la tecla, sin apretar ↵.' },
    { ls: 'jarvis.voz.pill',       on: 'on', off: 'off', def: true,  label: 'Píldora de voz',      desc: 'La barra compacta que aparece mientras hablás.' },
  ];
  // The spoken welcome is opt-in: off by default (it calls a speech service).
  const _SALUDO = { ls: 'jarvis.voz.saludo', on: '1', off: '0', def: false,
    label: 'Saludo hablado al abrir', desc: 'Jarvis te saluda en voz alta al abrir un proyecto.' };
  const _dictOn = (o) => { try { const raw = localStorage.getItem(o.ls); return raw === null ? o.def : raw === o.on; } catch { return o.def; } };

  function _renderVoz(b) {
    const ptt = (window.JarvisControls?.list?.() || []).find(c => c.mode !== 'press');
    const pttId = ptt?.id || 'mic-ptt';
    const lbl = () => window.JarvisControls?.label?.(pttId) || 'Alt';
    // Saved tone/volume of the «finished» chime (defaults when there is no module).
    const _sndPrefs = () => (window.JarvisSonido?.prefs?.() ?? { perfil: 'acorde', vol: 40 });
    const SF = window.JarvisSonidoFin;

    const pintar = () => {
      // The label goes through _t here: interpolated in a phrase the i18n
      // scanner can't reach it ("Mouse · adelante").
      const k = _t(lbl());
      const prefs = _sndPrefs();
      // The «Cambiar» button IS .set-keybind: workspace.js's capture engine
      // finds it by that class and rewrites its innerHTML while capturing.
      const tecla = `<span class="kbd sx-kbd">${esc(k)}</span>
        <button class="btn btn--sm set-keybind" data-id="${esc(pttId)}" type="button"
                aria-label="${esc(_t('Cambiar la tecla para hablar'))}">${esc(_t('Cambiar'))}</button>`;
      b.innerHTML =
        grupo('Dictado',
          fila('Tecla para hablar',
            'Mantenela apretada y hablá: el texto va a la terminal o al chat donde hiciste click por última vez. Doble toque fija el dictado; Esc lo cancela.',
            tecla, ptt?.label || 'Tecla para hablar') +
          _DICTADO_OPTS.map((o, i) => fila(o.label, o.desc, sw(`sx-dic-${i}`, _dictOn(o), _t(o.label)), o.label)).join(''),
          { key: 'Dictado' }) +
        grupo('Voz de Jarvis',
          fila(_SALUDO.label, _SALUDO.desc, sw('sx-saludo', _dictOn(_SALUDO), _t(_SALUDO.label)), _SALUDO.label),
          { key: 'Voz de Jarvis' }) +
        grupo('Avisos',
          fila('Notificaciones del navegador', 'Apagadas — al activarlas el navegador va a pedir permiso.',
            sw('sx-notif', false, _t('Notificaciones del navegador')), 'Notificaciones del navegador', 'sx-notif-row') +
          fila('Sonido al terminar una tarea', 'Un acorde corto cuando un agente termina o queda esperando respuesta.',
            sw('sx-snd', window.JarvisSonido ? window.JarvisSonido.get()
                        : localStorage.getItem('jarvis.sonidoTareas') !== 'off', _t('Sonido al terminar una tarea')),
            'Sonido al terminar una tarea') +
          fila('Tono del aviso', 'Elegí uno para oírlo.',
            `<div class="seg" id="sx-tonos" role="radiogroup" aria-label="${esc(_t('Tono del aviso'))}">${
              (SF?.ORDEN || []).map(id => `<button type="button" role="radio" data-tono="${id}"
                aria-checked="${id === prefs.perfil}">${esc(_t(SF.PERFILES[id].label))}</button>`).join('')
            }</div>`, 'Tono del aviso', 'sx-row-wrap') +
          fila('Volumen del aviso', '',
            `<span class="sx-slider">
               <input type="range" id="sx-snd-vol" min="${SF?.VOL_MIN ?? 5}" max="${SF?.VOL_MAX ?? 100}"
                      step="5" value="${prefs.vol}" aria-label="${esc(_t('Volumen del aviso'))}">
               <output id="sx-snd-vol-o">${prefs.vol}%</output>
             </span>`, 'Volumen del aviso'),
          { key: 'Avisos' });

      _DICTADO_OPTS.forEach((o, i) => {
        const el = b.querySelector(`#sx-dic-${i}`);
        el?.addEventListener('change', () => { try { localStorage.setItem(o.ls, el.checked ? o.on : o.off); } catch {} });
      });
      const sal = b.querySelector('#sx-saludo');
      sal?.addEventListener('change', () => { try { localStorage.setItem(_SALUDO.ls, sal.checked ? _SALUDO.on : _SALUDO.off); } catch {} });
      // OS notifications: the click IS the gesture the browser requires.
      const notif = b.querySelector('#sx-notif');
      const notifDesc = b.querySelector('.sx-notif-row .group-row__desc');
      const concedido = typeof Notification !== 'undefined' && Notification.permission === 'granted';
      const onNotif = localStorage.getItem('jarvis.notif.os') === '1' && concedido;
      if (notif) notif.checked = onNotif;
      if (notifDesc && onNotif) notifDesc.textContent = _t('Activadas');
      notif?.addEventListener('change', async () => {
        if (notif.checked) {
          const ok = await (window.JarvisNotify?.pedirPermiso?.() ?? Promise.resolve(false));
          if (ok) { localStorage.setItem('jarvis.notif.os', '1'); if (notifDesc) notifDesc.textContent = _t('Activadas'); }
          else {
            notif.checked = false;
            localStorage.removeItem('jarvis.notif.os');
            if (notifDesc) notifDesc.textContent = _t('El navegador no dio permiso');
            window.toast?.(_t('El navegador bloqueó las notificaciones'), 'error');
          }
        } else {
          localStorage.removeItem('jarvis.notif.os');
          if (notifDesc) notifDesc.textContent = _t('Apagadas — al activarlas el navegador va a pedir permiso.');
        }
      });
      // Tone + volume of the «finished» chime: picking a tone also plays it;
      // the slider plays on release (testing on every pixel would be noise).
      _radios(b.querySelector('#sx-tonos'), 'tono', (perfil) => {
        window.JarvisSonido?.setPrefs({ perfil });
        window.JarvisSonido?.probar('TASK_DONE');
      });
      const vol = b.querySelector('#sx-snd-vol');
      const volO = b.querySelector('#sx-snd-vol-o');
      vol?.addEventListener('input', () => {
        if (volO) volO.textContent = `${vol.value}%`;
        window.JarvisSonido?.setPrefs({ vol: vol.value });
      });
      vol?.addEventListener('change', () => window.JarvisSonido?.probar('TASK_DONE'));
      const snd = b.querySelector('#sx-snd');
      snd?.addEventListener('change', () => {
        if (window.JarvisSonido) window.JarvisSonido.set(snd.checked);
        else localStorage.setItem('jarvis.sonidoTareas', snd.checked ? 'on' : 'off');
      });
      // The voice key opens the voice setup dialog (Groq key + key): it's the
      // only place where it's edited. Without that module, capture inline.
      b.querySelector('.set-keybind')?.addEventListener('click', (e) => {
        if (e.currentTarget.dataset.id === 'mic-ptt' && window.JarvisGroqSetup?.abrir) {
          window.JarvisGroqSetup.abrir();
          return;
        }
        window.JarvisControls?.capturar?.(e.currentTarget.dataset.id);
      });
    };

    window.JarvisControls && (window.JarvisControls.onCambio = pintar);
    pintar();
  }

  /* ═══════════════════════════════════════════════════════════
     2 · TECLADO — a plain list of shortcuts (the configurable ones first)
     ═══════════════════════════════════════════════════════════ */
  // Fixed workspace shortcuts (handled in shell/workspace.js). In Spanish: the
  // labels are translated when painted, so they follow the language.
  const _ATAJOS_FIJOS = [
    { k: 'Ctrl B',         que: 'Mostrar u ocultar la barra lateral' },
    { k: 'Ctrl T',         que: 'Nuevo proyecto' },
    { k: 'Ctrl K',         que: 'Buscar proyectos, agentes y acciones' },
    { k: 'Ctrl .',         que: 'Alternar código ⇄ agentes' },
    { k: 'Ctrl ,',         que: 'Configuración' },
    { k: 'Ctrl 1–9',       que: 'Saltar al proyecto 1 a 9' },
    { k: 'Ctrl P',         que: 'Abrir o cerrar el panel' },
    { k: 'Ctrl J',         que: 'Chat de Jarvis' },
    { k: 'Ctrl E',         que: 'Archivos y editor' },
    { k: 'Ctrl Shift P',   que: 'Ir a un archivo' },
    { k: 'Ctrl Shift F',   que: 'Mosaico o Foco: todas las terminales o una en grande' },
    { k: 'Ctrl Shift ←',   que: 'Terminal anterior' },
    { k: 'Ctrl Shift →',   que: 'Terminal siguiente' },
    { k: 'Esc',            que: 'Cerrar' },
  ];
  const _MOUSE = [
    { k: 'Click derecho', que: 'Acciones del proyecto o de la terminal' },
    { k: 'Arrastrar',     que: 'Reordenar proyectos y terminales' },
  ];
  const _chord = (s) => String(s).split(' ').map(x => `<span class="kbd">${esc(_t(x))}</span>`).join('');

  function _renderAtajos(b) {
    const pintar = () => {
      const ctrls = window.JarvisControls?.list?.() || [];
      const cfg = ctrls.map(c => {
        const etiqueta = window.JarvisControls.label(c.id);
        const chord = (c.mode === 'press' ? '<span class="kbd">Ctrl</span>' : '') + `<span class="kbd">${esc(_t(etiqueta))}</span>`;
        return fila(c.label,
          c.mode === 'press' ? 'Abre el selector de terminales.' : 'Se mantiene apretada para dictar.',
          `<span class="sx-chord">${chord}</span>
           <button class="btn btn--sm set-keybind" data-id="${esc(c.id)}" type="button"
                   aria-label="${esc(_t('Cambiar') + ' · ' + _t(c.label))}">${esc(_t('Cambiar'))}</button>
           <button class="btn-icon btn-icon--sm set-keybind-reset" data-id="${esc(c.id)}" type="button"
                   data-tip="${esc(_t('Restaurar el predeterminado'))}" aria-label="${esc(_t('Restaurar el predeterminado'))}">${icon('undo', 14)}</button>`,
          c.label);
      }).join('');
      // Key chords get one .kbd per key; mouse gestures are ONE label («Click derecho»).
      const lista = (xs, gesto) => xs.map(a => fila(a.que, '',
        `<span class="sx-chord">${gesto ? `<span class="kbd">${esc(_t(a.k))}</span>` : _chord(a.k)}</span>`, null, 'sx-row-sm')).join('');
      b.innerHTML =
        (cfg ? grupo('Configurables', cfg, { key: 'Atajos configurables' }) : '') +
        grupo('Workspace', lista(_ATAJOS_FIJOS), { key: 'Atajos del workspace' }) +
        grupo('Mouse', lista(_MOUSE, true));
      b.querySelectorAll('.set-keybind').forEach(x =>
        x.addEventListener('click', () => window.JarvisControls?.capturar?.(x.dataset.id)));
      b.querySelectorAll('.set-keybind-reset').forEach(x =>
        x.addEventListener('click', () => { window.JarvisControls?.reset?.(x.dataset.id); pintar(); }));
    };
    // Flat assignment: every visit replaces the previous callback.
    window.JarvisControls && (window.JarvisControls.onCambio = pintar);
    pintar();
  }

  /* ═══════════════════════════════════════════════════════════
     3 · APARIENCIA — Mode × Accent × Contrast + language + app scale
     ═══════════════════════════════════════════════════════════ */
  const _TH = () => window.JarvisThemes || {};
  const _nombreAp = (tipo, v) => _TH().NOMBRES?.[tipo]?.[v] || v;

  // Mini window drawn with the colors of the mode it previews (System = half/half).
  const _previaModo = (modo) => `
    <span class="ap-prev ap-prev--${modo}" aria-hidden="true">
      <span class="ap-prev-win"><i class="ap-prev-side"></i><i class="ap-prev-main"><b></b><b class="w"></b><b></b></i></span>
      ${modo === 'system' ? '<span class="ap-prev-win ap-prev-alt"><i class="ap-prev-side"></i><i class="ap-prev-main"><b></b><b class="w"></b><b></b></i></span>' : ''}
    </span>`;

  function _renderApariencia(b) {
    const T = _TH();
    const ap = T.actual?.() || { modo: 'system', acento: 'blue', contraste: 'std' };
    const MODOS = T.MODOS || ['system', 'light', 'dark'];
    const ACENTOS = T.ACENTOS || ['blue'];
    const idioma = window.JarvisI18n?.lang?.() || 'es';

    // App scale: one % that grows or shrinks the WHOLE UI (shared/escala.js
    // puts `zoom` on <html>).
    const escAct = window.JarvisEscala?.actual?.() ?? 100;
    const escMin = window.JarvisEscala?.MIN ?? 70;
    const escMax = window.JarvisEscala?.MAX ?? 150;

    const seg = (id, aria, opciones, actual, nativo) => `
      <div class="seg" id="${id}" role="radiogroup" aria-label="${esc(_t(aria))}"${nativo ? ' data-i18n-skip' : ''}>
        ${opciones.map(([v, l]) => `<button type="button" role="radio" data-op="${esc(v)}" aria-checked="${v === actual}">${esc(nativo ? l : _t(l))}</button>`).join('')}
      </div>`;

    b.innerHTML = `
      <section class="sx-grp" data-key="Modo">
        <div class="sx-grp-h"><h3 class="group-title">${esc(_t('Modo'))}</h3></div>
        <div class="ap-modos" id="ap-modos" role="radiogroup" aria-label="${esc(_t('Modo'))}">
          ${MODOS.map((m) => `
            <button type="button" class="ap-modo" role="radio" data-modo="${m}" aria-checked="${m === ap.modo}">
              ${_previaModo(m)}
              <span class="ap-modo-n">${esc(_t(_nombreAp('modo', m)))}</span>
            </button>`).join('')}
        </div>
      </section>
      ${grupo('', `
        ${fila('Color de acento', 'Interruptores, foco, selección y links. Nada más.', `
          <div class="ap-acentos" id="ap-acentos" role="radiogroup" aria-label="${esc(_t('Color de acento'))}">
            ${ACENTOS.map((a) => `<button type="button" class="ap-sw" role="radio" data-acento="${a}"
                aria-checked="${a === ap.acento}" aria-label="${esc(_t(_nombreAp('acento', a)))}"
                data-tip="${esc(_t(_nombreAp('acento', a)))}" style="--sw: var(--swatch-${a})"></button>`).join('')}
          </div>`, 'Color de acento')}
        ${fila('Contraste', 'Más contraste en el texto secundario y los bordes.',
          seg('ap-contraste', 'Contraste', (T.CONTRASTES || ['std', 'high']).map((c) => [c, _nombreAp('contraste', c)]), ap.contraste), 'Contraste')}
        ${fila('Idioma', 'Toda la interfaz, al instante.',
          seg('ap-lang', 'Idioma', [['es', 'Español'], ['en', 'English']], idioma, true), 'Idioma')}
        ${fila('Escala de la app', 'Agranda o achica todo el workspace, también el texto de las terminales. Es aparte del zoom del navegador.', `
          <span class="sx-slider ap-esc">
            <input type="range" id="ap-esc" min="${escMin}" max="${escMax}"
                   step="${window.JarvisEscala?.PASO ?? 5}" value="${escAct}"
                   aria-label="${esc(_t('Escala de la app'))}">
            <output id="ap-esc-o"></output>
          </span>
          <button class="btn-icon btn-icon--sm" id="ap-esc-reset" type="button"
                  data-tip="${esc(_t('Volver a 100%'))}" aria-label="${esc(_t('Volver a 100%'))}">${icon('undo', 14)}</button>`,
          'Escala de la app')}
      `)}`;

    _radios(b.querySelector('#ap-modos'), 'modo', (modo) => T.aplicar?.({ modo }));
    _radios(b.querySelector('#ap-acentos'), 'acento', (acento) => T.aplicar?.({ acento }));
    _radios(b.querySelector('#ap-contraste'), 'op', (contraste) => T.aplicar?.({ contraste }));
    _radios(b.querySelector('#ap-lang'), 'op', (l) => window.JarvisI18n?.setLang?.(l));

    // App scale is applied on RELEASE (change), not on every input: the zoom
    // changes the slider's own physical size under the pointer. With the
    // arrow keys, change fires on each key, so it's still live there.
    const esl = b.querySelector('#ap-esc'), eslOut = b.querySelector('#ap-esc-o');
    const eslReset = b.querySelector('#ap-esc-reset');
    const pintarEsc = () => {
      eslOut.textContent = window.JarvisEscala?.etiqueta?.(esl.value) ?? `${esl.value}%`;
      eslReset.disabled = Number(esl.value) === (window.JarvisEscala?.DEF ?? 100);
    };
    esl.addEventListener('input', pintarEsc);
    esl.addEventListener('change', () => { pintarEsc(); window.JarvisEscala?.aplicar?.(esl.value); });
    eslReset.addEventListener('click', () => {
      esl.value = String(window.JarvisEscala?.DEF ?? 100);
      pintarEsc(); window.JarvisEscala?.aplicar?.(esl.value);
    });
    pintarEsc();
  }

  /* ═══════════════════════════════════════════════════════════
     4 · CUENTAS Y USO — one flat row per ACCOUNT (of any CLI): logo · name
     (CLI · plan) · a mini bar per usage window · «En uso» or «Usar». The row
     toggles its detail (every window with «% usado» and «se reinicia en…»,
     email, actions). The engine (fetch, the 4-flow OAuth linking, rename,
     remove, diagnose, the 4 s refresh loop) is unchanged.
     ═══════════════════════════════════════════════════════════ */
  async function _ctaFetch(url, method = 'GET', body) {
    const opts = { method, headers: {} };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    const res = await fetch(url, opts);
    let data = null;
    try { data = await res.json(); } catch {}
    if (!res.ok) throw new Error((data && data.detail) || _t('Error del servidor'));
    return data;
  }

  // Render generation: each visit bumps it and the previous visit's 4 s loop
  // stops by itself (before, revisiting or a WS `refrescar('cuentas')` left old
  // loops running in parallel).
  let _ctaGen = 0;

  function _renderCuentas(b) {
    const gen = ++_ctaGen;
    let _abiertaId = null;   // account whose detail is open (id)
    let _verMail = false;    // the email starts masked; the eye reveals it
    let _clis = [];
    let _uso = null;         // {account_id: uso} from /api/cuentas/uso; null = loading
    let _usoErr = false;     // the first request failed (no previous data)
    let _usoLlego = 0;       // when the last /uso response arrived (ms)
    let _usoCargando = false;
    let _usoFirma = '';
    let _rot = null;         // {activa, seguir} from /api/cuentas/rotacion; null = no endpoint → no switch
    const _diagTxt = {};     // key (tipo | '*') → diagnosis text (survives repaints)
    const U = window.JarvisUsoCuentas;

    b.innerHTML = `
      <div class="cu" id="cu">
        <div id="cu-rot-w"></div>
        <div id="cta-cuerpo">
          <p class="sx-loading"><span class="spinner"></span>${esc(_t('Cargando cuentas…'))}</p>
        </div>
      </div>`;
    const wrap = b.querySelector('#cu');
    const cuerpo = b.querySelector('#cta-cuerpo');

    const _mask = (e) => {
      if (!e) return '';
      const at = e.indexOf('@');
      return at > 0 ? `${e[0]}•••${e.slice(at)}` : '•••••••••';
    };
    const _rel = (iso) => {
      if (!iso) return '';
      const d = new Date(iso); if (isNaN(d.getTime())) return '';
      const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
      if (s < 60) return _t('recién');
      if (s < 3600) return _t('hace {n} min').replace('{n}', Math.floor(s / 60));
      if (s < 86400) return _t('hace {n} h').replace('{n}', Math.floor(s / 3600));
      const dd = Math.floor(s / 86400);
      return dd < 30 ? _t('hace {n} d').replace('{n}', dd) : d.toLocaleDateString();
    };
    const _buscar = (id) => {
      for (const cli of _clis) {
        const f = (cli.cuentas || []).find(x => String(x.id) === String(id));
        if (f) return f;
      }
      return null;
    };
    const _tipoLabel = (t) => (_clis.find(c => c.tipo === t)?.label) || t || _t('ese CLI');

    async function _conectarNueva(cli) {
      if (!cli) return;
      window.toast?.(_t('Abriendo el login de {cli}…').replace('{cli}', cli.label), 'info');
      let r;
      try { r = await _ctaFetch('/api/cuentas/login/iniciar', 'POST', { tipo: cli.tipo }); }
      catch (e) { window.toast?.(e?.message || _t('No se pudo abrir el login'), 'error'); return; }
      _altaModal(cli, r || {});
    }

    // Account-linking dialog: four modes (manual, device-code, paste code,
    // callback). Same flows and abort-on-close as always; drawn with the
    // shared dialog primitives (.dialog-scrim/.dialog). `.cta-alta-overlay`
    // stays on the scrim: Settings' Esc yields to it.
    function _altaModal(cli, r) {
      if (typeof _altaCerrar === 'function') _altaCerrar();
      const paste = !!r.paste;
      const manual = !!r.manual;
      const codigo = r.codigo || null;
      const ov = document.createElement('div');
      ov.className = 'cta-alta-overlay dialog-scrim';
      const desc = manual
        ? _t('El login de {cli} se elige en su propia pantalla (proveedor, región, plan…). Abrí una terminal con el login o corré el comando en cualquier otra: apenas termines, la cuenta se detecta y se guarda sola.').replace('{cli}', cli.label)
        : codigo
        ? _t('Iniciá sesión en la página de login con la cuenta que querés y confirmá que te muestre este código. La página se abre sola; si no, usá el botón.')
        : paste ? _t('Se abrió la página de login de {cli} en otra pestaña. Entrá con la cuenta nueva y pegá acá el código que te da.').replace('{cli}', cli.label)
        : _t('Se abrió la página de login de {cli} en otra pestaña. Entrá con la cuenta nueva.').replace('{cli}', cli.label);
      const espera = `<p class="cta-alta-wait"><span class="spinner"></span>${esc(_t('Esperando que completes el login…'))}</p>`;
      const cuerpoHTML = manual ? `
            <div class="field">
              <span class="field__label">${esc(_t('Comando'))}</span>
              <button type="button" class="cta-alta-val" data-copy-cmd data-tip="${esc(_t('Copiar comando'))}">
                <code data-i18n-skip>${esc(r.comando || '')}</code>${icon('copy', 14)}</button>
            </div>${espera}`
        : codigo ? `
            <div class="field">
              <span class="field__label">${esc(_t('Código de un solo uso'))}</span>
              <button type="button" class="cta-alta-val cta-alta-codigo" data-copy-codigo data-tip="${esc(_t('Copiar código'))}">
                <code data-i18n-skip>${esc(codigo)}</code>${icon('copy', 14)}</button>
            </div>${espera}`
        : paste ? `
            <label class="field">
              <span class="field__label">${esc(_t('Código de autorización'))}</span>
              <input type="text" class="input input--mono" id="cta-alta-codigo" spellcheck="false" autocomplete="off">
            </label>`
        : espera;
      const acciones = manual
        ? `<button type="button" class="btn btn--lg btn--primary" data-term>${icon('terminal', 16)}${esc(_t('Abrir una terminal con el login'))}</button>`
        : codigo
        ? (r.url ? `<a class="btn btn--lg btn--primary" href="${esc(r.url)}" target="_blank" rel="noopener">${icon('external-link', 16)}${esc(_t('Abrir la página de login'))}</a>` : '')
        : paste
        ? `<button class="btn btn--lg btn--primary" data-codigo type="button">${esc(_t('Conectar'))}</button>`
        : (r.url ? `<a class="btn btn--lg" href="${esc(r.url)}" target="_blank" rel="noopener">${icon('external-link', 16)}${esc(_t('Abrir de nuevo'))}</a>` : '');
      ov.innerHTML = `
        <div class="dialog dialog--sm cta-alta" role="dialog" aria-modal="true" aria-labelledby="cta-alta-t" tabindex="-1">
          <div class="dialog__header">
            <h2 class="dialog__title cta-alta-title" id="cta-alta-t"><span class="cta-alta-logo">${window.cliLogo ? window.cliLogo(cli.tipo, 18) : ''}</span>${esc(_t('Conectar {cli}').replace('{cli}', cli.label))}</h2>
            <p class="dialog__desc">${esc(desc)}</p>
          </div>
          <button class="btn-icon btn-icon--sm dialog__close" data-x type="button" aria-label="${esc(_t('Cerrar'))}" data-tip="${esc(_t('Cerrar'))}" data-tip-kbd="Esc">${icon('x', 14)}</button>
          <div class="dialog__body cta-alta-body">
            ${cuerpoHTML}
            <p class="cta-alta-estado" id="cta-alta-estado" role="status"></p>
          </div>
          ${acciones ? `<div class="dialog__footer">${acciones}</div>` : ''}
        </div>`;
      document.body.appendChild(ov);
      const _copiar = (txt, msg) => navigator.clipboard?.writeText(txt).then(() => window.toast?.(_t(msg), 'success')).catch(() => {});
      ov.querySelector('[data-copy-codigo]')?.addEventListener('click', () => _copiar(codigo, 'Código copiado'));
      ov.querySelector('[data-copy-cmd]')?.addEventListener('click', () => _copiar(r.comando || '', 'Comando copiado'));
      const estado = ov.querySelector('#cta-alta-estado');
      let exito = false;
      const cerrar = () => {
        ov.remove(); document.removeEventListener('keydown', onKey, true);
        _altaCerrar = null; _altaResolver = null;
        // Closing aborts the login in progress (stops the watcher + hidden PTY).
        // Manual mode does NOT cancel: the user may be halfway through the wizard.
        if (!manual && !exito) {
          fetch('/api/cuentas/login/cancelar', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tipo: cli.tipo }),
          }).catch(() => {});
        }
      };
      const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); } };
      document.addEventListener('keydown', onKey, true);
      ov.addEventListener('mousedown', (e) => { if (e.target === ov) cerrar(); });
      ov.querySelector('[data-x]')?.addEventListener('click', cerrar);

      ov.querySelector('[data-term]')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        if (!_projectId) { window.toast?.(_t('Abrí un proyecto para lanzar la terminal'), 'error'); return; }
        btn.disabled = true;
        try {
          const creadas = await _ctaFetch(`/api/projects/${_projectId}/terminals/batch`, 'POST', {
            terminales: [{ nombre: `Login ${cli.label}`, tipo_ia: 'manual' }],
            comando: r.comando || '',
          });
          (creadas || []).forEach(t => window.agregarTarjetaTerminal?.(t));
          window.actualizarVista?.();
          window.toast?.(_t('Completá el login en la terminal nueva — la cuenta se detecta y se guarda sola'), 'info', 7000);
          cerrar();
          window.JarvisSettings?.close?.();
        } catch (err) {
          btn.disabled = false;
          window.toast?.(err?.message || _t('No se pudo abrir la terminal'), 'error');
        }
      });

      const enviarCodigo = async () => {
        const inp = ov.querySelector('#cta-alta-codigo');
        const cod = (inp?.value || '').trim();
        if (!cod) { inp?.focus(); return; }
        estado.textContent = _t('Verificando el código…');
        try { await _ctaFetch('/api/cuentas/login/codigo', 'POST', { tipo: cli.tipo, codigo: cod }); }
        catch (e) { estado.textContent = e?.message || _t('No se pudo enviar el código'); return; }
        estado.innerHTML = `<span class="spinner"></span>${esc(_t('Conectando… la cuenta se detecta y se guarda sola.'))}`;
      };
      ov.querySelector('[data-codigo]')?.addEventListener('click', enviarCodigo);
      const inp = ov.querySelector('#cta-alta-codigo');
      inp?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); enviarCodigo(); } });
      (inp || ov.querySelector('.dialog'))?.focus();

      _altaCerrar = cerrar;
      _altaResolver = (data) => {
        if (data && data.tipo && data.tipo !== cli.tipo) return;
        exito = true;
        if (estado) estado.innerHTML = `<span class="dot dot--run"></span>${esc(_t('Cuenta agregada'))}`;
        setTimeout(cerrar, 1300);
      };
    }

    const _logo = (t) => (window.cliLogo ? window.cliLogo(t, 16) : '');

    // Usage of one account: what /uso sent; if the first request failed, the
    // CLIs that report their quota say «could not» (not «no data»).
    const _usoDe = (c, a) => {
      if (!U) return { estado: 'no_soportado', ventanas: [] };
      const u = U.usoDeCuenta(_uso, { id: a.id, tipo: c.tipo });
      if (_usoErr && u && !_uso?.[String(a.id)] && U.soportaUso(c.tipo)) return { estado: 'error', ventanas: [] };
      return u;
    };

    // One row per account. The row is a button (toggles the detail); «Usar»
    // stays OUTSIDE that button (no nested controls).
    function _fila(c, a) {
      const abierta = String(a.id) === String(_abiertaId);
      const uso = _usoDe(c, a);
      const plan = U ? U.nombrePlan(uso && uso.plan) : '';
      return `
      <div class="cu-row${abierta ? ' abierta' : ''}" data-tipo="${esc(c.tipo)}">
        <div class="cu-line">
          <button class="cu-main" type="button" data-act="detalle" data-id="${a.id}"
                  aria-expanded="${abierta}" aria-controls="cu-det-${a.id}">
            <span class="cu-logo">${_logo(c.tipo)}</span>
            <span class="cu-n">
              <span class="cu-n-t" data-i18n-skip>${esc(a.label || (a.email && (_verMail ? a.email : _mask(a.email))) || _t('Sin nombre'))}</span>
              <span class="cu-n-s"><span>${esc(c.label)}</span>${plan ? `<span class="cu-plan">${esc(plan)}</span>` : ''}</span>
            </span>
            ${U ? U.htmlVentanas(uso, { compacto: true }) : ''}
          </button>
          <span class="cu-acc">${a.activa
            ? `<span class="cu-on"><span class="dot dot--run"></span>${esc(_t('En uso'))}</span>`
            : `<button class="btn btn--sm cu-usar" type="button" data-act="usar" data-id="${a.id}"
                       data-tip="${esc(_t('Cambiar a esta cuenta'))}">${esc(_t('Usar'))}</button>`}</span>
        </div>
        ${abierta ? _detalle(c, a, uso) : ''}
      </div>`;
    }

    function _detalle(c, a, uso) {
      const diag = _diagTxt[c.tipo];
      return `
        <div class="cu-det" id="cu-det-${a.id}">
          ${U ? U.htmlVentanas(uso) : ''}
          <dl class="cu-meta">
            <dt>${esc(_t('Correo'))}</dt>
            <dd class="cu-mail">${a.email ? `
              <button class="cu-copy" data-act="copy" data-id="${a.id}" type="button" data-i18n-skip
                      data-tip="${esc(_t('Copiar correo'))}">${esc(_verMail ? a.email : _mask(a.email))}</button>
              <button class="btn-icon btn-icon--sm" data-act="vermail" type="button"
                      aria-pressed="${_verMail}"
                      aria-label="${esc(_verMail ? _t('Ocultar el correo') : _t('Mostrar el correo'))}"
                      data-tip="${esc(_verMail ? _t('Ocultar el correo') : _t('Mostrar el correo'))}">${icon(_verMail ? 'eye-off' : 'eye', 14)}</button>`
              : `<span class="cu-dim">${esc(_t('sin correo detectado'))}</span>`}</dd>
            <dt>${esc(_t('Vinculada'))}</dt><dd>${esc(_rel(a.created_at) || '—')}</dd>
            <dt>${esc(_t('Login'))}</dt><dd><code data-i18n-skip>${esc(c.como_loguear || '—')}</code></dd>
          </dl>
          <div class="cu-det-acc">
            <button class="btn btn--sm" data-act="renombrar" data-id="${a.id}" type="button">${esc(_t('Renombrar'))}</button>
            ${a.activa ? `<button class="btn btn--sm" data-act="recapturar" data-id="${a.id}" type="button"
                    data-tip="${esc(_t('Guardar la sesión actual del CLI en esta cuenta'))}">${esc(_t('Actualizar sesión'))}</button>` : ''}
            <button class="btn btn--sm btn--ghost" data-act="diag-cli" data-tipo="${esc(c.tipo)}" type="button">${esc(_t('Diagnosticar'))}</button>
            <span class="cu-sp"></span>
            <button class="btn btn--sm btn--danger" data-act="eliminar" data-id="${a.id}" type="button">${esc(_t('Quitar'))}</button>
          </div>
          <pre class="cu-diag" data-diag="${esc(c.tipo)}" data-i18n-skip${diag ? '' : ' hidden'}>${esc(diag || '')}</pre>
        </div>`;
    }

    function pintar() {
      const conCuentas = _clis.filter(c => (c.cuentas || []).length);
      const total = _clis.reduce((a, c) => a + (c.cuentas || []).length, 0);
      const avisos = _clis.filter(c => c.home_sin_guardar).map(c => `
        <div class="cu-aviso">
          <span class="cu-aviso-t"><span class="dot dot--work"></span>${esc(_t('Hay una sesión de {cli} sin guardar').replace('{cli}', c.label))}</span>
          <button class="btn btn--sm" type="button" data-act="vincular" data-tipo="${esc(c.tipo)}">${esc(_t('Guardar sesión'))}</button>
        </div>`).join('');
      const filas = conCuentas.flatMap(c => c.cuentas.map(a => _fila(c, a))).join('');
      const aside = `<span class="sx-grp-aside">
          <span class="cu-upd" id="cu-upd"></span>
          <button class="btn-icon btn-icon--sm" id="cu-ref" type="button" data-act="uso-refrescar"
                  data-tip="${esc(_t('Actualizar el uso'))}" aria-label="${esc(_t('Actualizar el uso'))}">${icon('refresh', 14)}</button>
        </span>`;
      const lista = (filas || avisos)
        ? grupo(`${_t('Cuentas')} · ${total}`, `${avisos}${filas}`,
            { key: 'Uso de la suscripción', aside, pie: 'Tocá una cuenta para ver todo su uso y sus acciones. «Usar» la activa al instante, sin volver a loguearte.' })
        : `<section class="sx-grp"><div class="sx-grp-h">${aside}</div><div class="empty-state sx-empty">
             <p class="empty-state__title">${esc(_t('Todavía no guardaste ninguna cuenta'))}</p>
             <p class="empty-state__desc">${esc(_t('Conectá una abajo: después cambiás entre cuentas sin volver a loguearte.'))}</p></div></section>`;
      const botones = _clis.map(c => `
        <button class="btn btn--sm cu-cli" type="button" data-act="conectar" data-tipo="${esc(c.tipo)}"
                data-tip="${esc(c.como_loguear || _t('Conectar una cuenta nueva'))}">${_logo(c.tipo)}<span>${esc(c.label)}</span></button>`).join('');
      const diagG = _diagTxt['*'];
      cuerpo.innerHTML = lista + `
        <section class="sx-grp" data-key="Conectar cuenta nueva">
          <div class="sx-grp-h"><h3 class="group-title">${esc(_t(total ? 'Conectar otra cuenta' : 'Conectar una cuenta'))}</h3></div>
          <div class="cu-clis">${botones}</div>
          <div class="cu-diag-w">
            <button class="btn btn--ghost btn--sm" type="button" data-act="diag">${icon('search', 14)}${esc(_t('¿No aparece tu cuenta? Diagnosticar'))}</button>
            <pre class="cu-diag" data-diag="*" data-i18n-skip${diagG ? '' : ' hidden'}>${esc(diagG || '')}</pre>
          </div>
        </section>`;
      _pintarActualizado();
      _girar(_usoCargando);
    }

    // «Actualizado hace N s»: when what is shown was MEASURED (the oldest
    // `visto` of the API data), not when the response arrived (5 min server cache).
    function _pintarActualizado() {
      const el = wrap.querySelector('#cu-upd');
      if (!el) return;
      el.textContent = (_uso && U) ? U.actualizadoHace(U.medidoEn(_uso, _usoLlego || null))
        : (_usoCargando ? _t('Consultando…') : '');
    }

    function _girar(on) {
      const btn = wrap.querySelector('#cu-ref');
      if (!btn) return;
      btn.setAttribute('aria-busy', on ? 'true' : 'false');
      btn.disabled = on;
    }

    async function _cargarUso(refrescar = false) {
      if (_usoCargando) return;
      _usoCargando = true; _girar(true); _pintarActualizado();
      try {
        const d = await _ctaFetch(`/api/cuentas/uso${refrescar ? '?refrescar=1' : ''}`);
        _uso = (d && d.cuentas) || {};
        _usoErr = false;
      } catch {
        if (!_uso) { _uso = {}; _usoErr = true; }
        if (refrescar) window.toast?.(_t('No se pudo consultar el uso'), 'error');
      }
      _usoLlego = Date.now();
      _usoCargando = false;
      if (!wrap.isConnected) return;
      _girar(false);
      const firma = JSON.stringify(_uso) + _usoErr;
      if (firma !== _usoFirma) { _usoFirma = firma; pintar(); }
      else _pintarActualizado();
    }

    // Auto-rotation (agent_watch switches accounts by itself on the limit).
    // Without the endpoint (old server) the switch doesn't show.
    function _pintarRot() {
      const el = wrap.querySelector('#cu-rot-w');
      if (!el) return;
      if (!_rot) { el.innerHTML = ''; return; }
      // «Seguir solo» only makes sense with rotation on: the row hides otherwise.
      el.innerHTML = grupo('', fila('Rotación automática', 'Si una cuenta se queda sin cuota, Jarvis pasa a la siguiente sola.',
        sw('cu-rot-sw', _rot.activa, _t('Rotación automática'))) +
        (_rot.activa ? fila('Seguir solo después de rotar',
          'El agente que se quedó sin cuota sigue con la cuenta nueva sin que le escribas. Gasta cuota de esa cuenta.',
          sw('cu-seguir-sw', _rot.seguir, _t('Seguir solo después de rotar')), 'Seguir solo después de rotar') : ''),
        { key: 'Rotación automática' });
      const guardar = async (e, cuerpo) => {
        e.target.disabled = true;
        try {
          const d = await _ctaFetch('/api/cuentas/rotacion', 'PUT', cuerpo);
          _rot = _rotDe(d) || Object.assign({}, _rot, cuerpo);
        } catch (err) {
          window.toast?.(err?.message || _t('No se pudo cambiar la rotación automática'), 'error');
        }
        if (wrap.isConnected) _pintarRot();
      };
      el.querySelector('#cu-rot-sw')?.addEventListener('change', (e) => guardar(e, { activa: e.target.checked }));
      el.querySelector('#cu-seguir-sw')?.addEventListener('change', (e) => guardar(e, { seguir: e.target.checked }));
    }
    // {activa, seguir} from the server, or null when the answer has no switch.
    const _rotDe = (d) => (d && typeof d.activa === 'boolean') ? { activa: d.activa, seguir: d.seguir === true } : null;
    async function _cargarRot() {
      try { _rot = _rotDe(await _ctaFetch('/api/cuentas/rotacion')); }
      catch { _rot = null; }
      if (wrap.isConnected) _pintarRot();
    }

    async function recargar() {
      try { const data = await _ctaFetch('/api/cuentas'); _clis = data.clis || []; _ultimo = JSON.stringify(_clis); }
      catch {
        cuerpo.innerHTML = `<p class="sx-error"><span class="dot dot--err"></span>${esc(_t('No se pudieron cargar las cuentas.'))}</p>`;
        return;
      }
      if (!wrap.isConnected) return;
      pintar();
      _cargarUso();
    }

    // Re-reads the accounts WITHOUT flicker: repaints only if something changed
    // (logging in from a terminal and coming back shows the account by itself).
    let _ultimo = '';
    const _visible = () => wrap.isConnected && gen === _ctaGen && _abierta && _seccion === 'cuentas' && !document.hidden;
    async function refrescarSilencioso() {
      if (!_visible()) return;
      let data; try { data = await _ctaFetch('/api/cuentas'); } catch { return; }
      if (!_visible()) return;
      const firma = JSON.stringify(data.clis || []);
      if (firma === _ultimo) return;
      _ultimo = firma;
      _clis = data.clis || [];
      pintar();
    }
    // THE section loop (one, every 4 s while open): re-reads accounts, advances
    // «Actualizado hace N s» and asks for usage again once what's shown is past
    // the server cache (5 min: usage scrapes vendor endpoints).
    const _tick = setInterval(() => {
      if (gen !== _ctaGen || !wrap.isConnected) {
        clearInterval(_tick); window.removeEventListener('focus', refrescarSilencioso); return;
      }
      if (!_visible()) return;
      refrescarSilencioso();
      _pintarActualizado();
      if (!_usoCargando && _usoLlego && Date.now() - _usoLlego > 300000) _cargarUso();
    }, 4000);
    window.addEventListener('focus', refrescarSilencioso);

    async function _diagnosticar(tipos, clave) {
      const mostrar = () => {
        const pre = cuerpo.querySelector(`pre[data-diag="${CSS.escape(clave)}"]`);
        if (pre) { pre.hidden = false; pre.textContent = _diagTxt[clave]; }
      };
      _diagTxt[clave] = _t('Revisando…'); mostrar();
      const partes = [];
      for (const t of tipos) {
        try {
          const d = await _ctaFetch(`/api/cuentas/diagnostico/${encodeURIComponent(t)}`);
          const l = [`${_tipoLabel(t)} — ${d.logueado ? _t('sesión encontrada') : _t('sin sesión')}${d.email ? ' · ' + d.email : ''}`];
          if (d.claude_config_dir) l.push(`  CLAUDE_CONFIG_DIR = ${d.claude_config_dir}`);
          (d.archivos || []).forEach(a => l.push(`  ${a.existe ? '✓' : '✗'} ${a.ruta}${a.claves ? '  [' + a.claves.slice(0, 6).join(', ') + ']' : ''}`));
          (d.pistas || []).forEach(x => l.push(`  → ${x}`));
          partes.push(l.join('\n'));
        } catch { /* one failing type doesn't hide the others */ }
      }
      _diagTxt[clave] = partes.join('\n\n') || _t('No hay nada para diagnosticar.');
      mostrar();
    }

    async function accion(ds) {
      const id = ds.id;
      if (ds.act === 'diag') { _diagnosticar(_clis.filter(c => !(c.cuentas || []).length).map(c => c.tipo), '*'); return; }
      if (ds.act === 'diag-cli') { _diagnosticar([ds.tipo], ds.tipo); return; }
      if (ds.act === 'detalle') {
        _abiertaId = String(_abiertaId) === String(id) ? null : id;
        _verMail = false;          // every detail opens with the email masked
        pintar();
        cuerpo.querySelector(`.cu-main[data-id="${CSS.escape(String(id))}"]`)?.focus();   // keyboard keeps its place
        return;
      }
      if (ds.act === 'vermail') { _verMail = !_verMail; pintar(); return; }
      if (ds.act === 'uso-refrescar') { await _cargarUso(true); return; }
      if (ds.act === 'copy') {
        try { await navigator.clipboard.writeText(_buscar(id)?.email || ''); window.toast?.(_t('Correo copiado'), 'success'); }
        catch { window.toast?.(_t('No se pudo copiar'), 'error'); }
        return;
      }
      if (ds.act === 'conectar') { await _conectarNueva(_clis.find(c => c.tipo === ds.tipo)); return; }
      try {
        if (ds.act === 'vincular') {
          const label = await window.pedirTexto?.(_t('Ponele un nombre para reconocerla (ej. «Personal», «Trabajo»).'),
            { titulo: _t('Vincular cuenta actual'), placeholder: 'Personal', confirmText: _t('Vincular') });
          if (!label) return;
          await _ctaFetch('/api/cuentas', 'POST', { tipo: ds.tipo, label });
          window.toast?.(_t('Cuenta vinculada'), 'success');
        } else if (ds.act === 'usar') {
          const r = await _ctaFetch(`/api/cuentas/${id}/usar`, 'POST');
          window.toast?.(_t('Activá: {label} — tus terminales de {cli} la usan en el próximo mensaje')
            .replace('{label}', r?.label || 'lista').replace('{cli}', _tipoLabel(r?.tipo)), 'success');
        } else if (ds.act === 'recapturar') {
          await _ctaFetch(`/api/cuentas/${id}/recapturar`, 'POST');
          window.toast?.(_t('Sesión actual guardada en esta cuenta'), 'success');
        } else if (ds.act === 'renombrar') {
          const label = await window.pedirTexto?.(_t('Nuevo nombre para la cuenta:'),
            { titulo: _t('Renombrar cuenta'), valor: _buscar(id)?.label || '', confirmText: _t('Guardar') });
          if (!label) return;
          await _ctaFetch(`/api/cuentas/${id}`, 'PUT', { label });
        } else if (ds.act === 'eliminar') {
          const ok = await window.confirmar?.(_t('Se borra el perfil y su snapshot guardado (no desloguea la cuenta del CLI). ¿Quitar?'),
            { titulo: _t('Quitar cuenta'), confirmText: _t('Quitar'), peligro: true });
          if (!ok) return;
          await _ctaFetch(`/api/cuentas/${id}`, 'DELETE');
          _abiertaId = null;
        }
      } catch (e) {
        window.toast?.(e?.message || _t('No se pudo completar la acción'), 'error');
      }
      recargar();
    }

    // One delegated listener per render (`wrap` is a new node on every visit).
    wrap.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (!el || !wrap.contains(el) || el.disabled) return;
      accion(el.dataset);
    });

    recargar();
    _cargarRot();
  }

  /* ═══════════════════════════════════════════════════════════
     5 · EXTENSIONES — read-only (extensions.js/.css): what each AI reads
     in this project + the installed Claude Code plugins.
     ═══════════════════════════════════════════════════════════ */
  function _renderSkills(b) {
    if (!window.JarvisExtensiones) {
      b.innerHTML = `<p class="sx-error"><span class="dot dot--err"></span>${esc(_t('No se pudo cargar'))}</p>`;
      return;
    }
    window.JarvisExtensiones.montar(b, { projectId: _projectId });
  }

  /* ═══════════════════════════════════════════════════════════
     6 · MEMORIA — the shared project memory (sections/memory/memory.js),
     rendered inside this page: list + reader/editor + health summary.
     ═══════════════════════════════════════════════════════════ */
  function _renderMemoria(b) {
    if (!window.JarvisMemory?.montar) {
      b.innerHTML = `<p class="sx-error"><span class="dot dot--err"></span>${esc(_t('No se pudo cargar'))}</p>`;
      return;
    }
    window.JarvisMemory.montar(b, { projectId: _projectId });
  }

  // Language switch: the page is painted with _t(), so English text is baked in
  // and the i18n engine can't turn it back to Spanish — English → Español left
  // the whole page in English. Repaint it, keeping the focus on the control.
  // Sections with server-born text (Computadora, Modelos) re-fetch: wait until
  // the shell told the server the new language (window._idiomaReportado).
  window.addEventListener('jarvis:lang', () => {
    if (!_abierta) return;
    const enIdioma = !!document.activeElement?.closest?.('#ap-lang');
    setTimeout(() => Promise.resolve(window._idiomaReportado).finally(() => {
      if (!_abierta) return;
      const scroll = $('#sx-scroll')?.scrollTop || 0;
      _render();
      const sc = $('#sx-scroll'); if (sc) sc.scrollTop = scroll;
      if (enIdioma) $('#ap-lang [aria-checked="true"]')?.focus({ preventScroll: true });
    }), 0);
  });

  /* ═══════════════════════════════════════════════════════════ */
  window.JarvisSettings = {
    init(projectId) { _projectId = projectId; },
    onProjectChanged(projectId) {
      _projectId = projectId;
      if (_abierta) _renderSeccion();
    },
    open, close,
    isOpen() { return _abierta; },
    // Re-renders the open section (used by the WS cuenta_agregada/cuentas_update).
    refrescar(seccion) { if (_abierta && (!seccion || seccion === _seccion)) _renderSeccion(); },
    // The watcher detected the new account: closes the linking dialog with success.
    onCuentaAgregada(data) { try { _altaResolver?.(data); } catch {} },
  };
})();
