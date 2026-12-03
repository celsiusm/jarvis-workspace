// JARVIS — Configuración · rediseño "Liquid Glass · Datasheet" (2026-07-19).
// Reemplaza al rediseño "Observatorio", que había cambiado el TEMA sobre la
// misma estructura genérica (nav lateral + filas idénticas con toggle). Acá
// cambia la ESTRUCTURA: el layout lateral se queda (pedido del usuario) y todo
// lo demás es nuevo — una sola losa de vidrio, cuerpo de ficha técnica (canaleta
// de etiqueta mono + contenido, líneas de pelo, cero tarjetas anidadas), valores
// vivos en el rail y CADA DOMINIO CON LA FORMA DE SU DATO: la tecla de voz como
// objeto físico, un mapa de teclado real, los 24 temas como espectro con vista
// previa, un conmutador de cuentas, un rack de extensiones y una consola de
// memoria.
// El prototipo aprobado y las decisiones (qué NO reintroducir) viven en
// frontend/preview-settings/AGENTS.md.
// Expone window.JarvisSettings = { init, onProjectChanged, open, close, isOpen,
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

  // Resumen para los valores vivos del rail (se refresca al abrir).
  const _res = { cuentas: null, activos: null, memorias: null };

  const SECCIONES = [
    { grupo: 'general', items: [
      { id: 'voz',        label: 'Voz',         icon: 'mic' },
      { id: 'atajos',     label: 'Teclado',     icon: 'keyboard' },
      { id: 'apariencia', label: 'Apariencia',  icon: 'sparkles' },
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
    voz:        { t: 'Voz',         sub: 'Tu tecla para hablar, el dictado y los avisos.' },
    atajos:     { t: 'Teclado',     sub: 'Todo el workspace en un teclado. Tocá una tecla para reasignarla.' },
    apariencia: { t: 'Apariencia',  sub: 'Modo, color de acento, contraste, idioma y escala. Se aplica al instante.' },
    cuentas:    { t: 'Cuentas y uso', sub: 'Cuánto le queda a cada cuenta y cuál usa cada CLI. Cambiás sin re-loguearte.' },
    modelos:    { t: 'Modelos',     sub: 'Conectá las compañías de IA que usás: sus modelos aparecen al elegir el modelo de un agente.' },
    computadora: { t: 'Computadora', sub: 'Lo que pueden usar los agentes en esta máquina: su navegador, tu pantalla, un escritorio virtual y las terminales.' },
    skills:     { t: 'Extensiones', sub: 'Plugins de Claude Code y las skills y reglas que lee cada IA.' },
    memoria:    { t: 'Memoria',     sub: 'El conocimiento que comparten los agentes: estado y salud.' },
  };

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));   // incluye comillas: se usa en atributos;
  const _t = (s) => window.JarvisI18n?.t?.(s) ?? s;
  const num = (n) => Number(n || 0).toLocaleString('es-AR');
  const _root = () => document.getElementById('jw-settings');
  const $ = (s) => _root()?.querySelector(s);
  const _itemDe = (id) => SECCIONES.flatMap(g => g.items).find(i => i.id === id);

  /* ═══════════════════════════════════════════════════════════
     ARMAZÓN
     ═══════════════════════════════════════════════════════════ */
  function _render() {
    const root = _root();
    if (!root) return;
    root.innerHTML = `
      <section class="sx-slab" id="sx-slab">
        <aside class="sx-rail">
          <div class="sx-brand"><span class="sx-brand-t">${esc(_t('Configuración'))}</span></div>
          <label class="sx-find">
            ${icon('search', 13)}
            <input id="sx-q" type="text" placeholder="${esc(_t('Buscar ajuste'))}" autocomplete="off"
                   spellcheck="false" aria-label="${esc(_t('Buscar ajuste'))}">
            <kbd>/</kbd>
          </label>
          <nav class="sx-nav" id="sx-nav" aria-label="${esc(_t('Secciones'))}">
            <span class="sx-thumb" id="sx-thumb" aria-hidden="true"></span>
            ${SECCIONES.map(g => `
              <span class="sx-nav-lbl">${esc(_t(g.grupo))}</span>
              ${g.items.map(i => `
                <button class="sx-item${i.id === _seccion ? ' on' : ''}" type="button"
                        data-sec="${i.id}" aria-current="${i.id === _seccion}">
                  ${icon(i.icon, 15)}
                  <span class="sx-item-t">${esc(_t(i.label))}</span>
                  <span class="sx-item-v" data-v="${i.id}"></span>
                </button>`).join('')}`).join('')}
          </nav>
          <div class="sx-res" id="sx-res" hidden></div>
          <!-- Versión de Jarvis (salió de la barra superior): la pinta y la mantiene
               al día updater.js — «Jarvis vX.Y.Z · al día» o «· Actualizar». -->
          <div class="sx-ver" id="sx-ver" hidden></div>
        </aside>

        <main class="sx-body">
          <header class="sx-sill">
            <h1 id="sx-t"></h1>
            <p class="sx-sill-sub" id="sx-sub"></p>
            <button class="sx-x" id="sx-close" type="button" aria-label="${esc(_t('Cerrar'))}">${icon('x', 15)}</button>
          </header>
          <div class="sx-scroll" id="sx-scroll">
            <div class="sx-sheet sx-in" id="sx-sheet"></div>
          </div>
        </main>
      </section>`;

    $('#sx-close').addEventListener('click', close);
    root.addEventListener('mousedown', (e) => { if (e.target === root) close(); });
    root.querySelectorAll('.sx-item').forEach(b =>
      b.addEventListener('click', () => setSeccion(b.dataset.sec)));

    _especular();
    _wireBusqueda();
    const ver = $('#sx-ver');
    if (ver && window.JarvisUpdater?.mostrarVersion) window.JarvisUpdater.mostrarVersion(ver);
    _pintarValores();
    _renderSeccion();
    requestAnimationFrame(() => _moverThumb(true));
    window.addEventListener('resize', _resizeThumb);
  }

  const _resizeThumb = () => _moverThumb(true);

  // Especular del vidrio: sigue al puntero (una sola custom property por frame).
  function _especular() {
    const slab = $('#sx-slab');
    if (!slab || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    slab.addEventListener('pointermove', (e) => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const r = slab.getBoundingClientRect();
        slab.style.setProperty('--sx-mx', `${((e.clientX - r.left) / r.width) * 100}%`);
        slab.style.setProperty('--sx-my', `${((e.clientY - r.top) / r.height) * 100}%`);
      });
    });
    slab.addEventListener('pointerenter', () => slab.classList.add('sx-lit'));
    slab.addEventListener('pointerleave', () => slab.classList.remove('sx-lit'));
  }

  // Indicador líquido: viaja estirándose y se asienta al llegar.
  function _moverThumb(instant) {
    const thumb = $('#sx-thumb');
    const activo = _root()?.querySelector('.sx-item.on');
    if (!thumb) return;
    if (!activo) { thumb.style.opacity = '0'; return; }
    const nav = $('#sx-nav');
    const top = activo.offsetTop - (nav?.scrollTop || 0);
    const prev = parseFloat(thumb.dataset.top || top);
    const sy = instant ? 1 : 1 + Math.min(0.3, Math.abs(top - prev) / 780);
    thumb.style.opacity = '1';
    thumb.style.height = `${activo.offsetHeight}px`;
    thumb.dataset.top = top;
    if (instant || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      thumb.style.transform = `translateY(${top}px)`;
      return;
    }
    thumb.style.transform = `translateY(${top}px) scaleY(${sy})`;
    clearTimeout(thumb._t);
    thumb._t = setTimeout(() => { thumb.style.transform = `translateY(${top}px) scaleY(1)`; }, 190);
  }

  // Valores vivos del rail: la config se ve sin entrar a cada sección.
  function _pintarValores() {
    const modo = window.JarvisThemes?.actual?.()?.modo || 'system';
    const v = {
      voz: '',
      atajos: String(Object.keys(_atajosVivos()).length),
      apariencia: _t(_nombreAp('modo', modo)),
      cuentas: _res.cuentas == null ? '' : String(_res.cuentas),
      skills: _res.activos == null ? '' : String(_res.activos),
      memoria: _res.memorias == null ? '' : String(_res.memorias),
    };
    _root()?.querySelectorAll('[data-v]').forEach(el => { el.textContent = v[el.dataset.v] ?? ''; });
  }

  // Los números del rail que dependen del server. Livianos y en paralelo.
  async function _cargarResumen() {
    const j = async (url) => { const r = await fetch(url); if (!r.ok) throw 0; return r.json(); };
    const pid = _projectId;
    const tareas = [
      j('/api/cuentas').then(d => { _res.cuentas = (d.clis || []).reduce((a, c) => a + (c.cuentas || []).length, 0); }),
    ];
    if (pid) {
      tareas.push(
        j(`/api/projects/${pid}/plugins/activos`).then(d => { _res.activos = (d.activos || []).length; }),
        j(`/api/projects/${pid}/memory/salud`).then(d => { _res.memorias = d.total || 0; }),
      );
    }
    await Promise.allSettled(tareas);
    if (_abierta) _pintarValores();
  }

  // "Memoria" no es una página de Configuración: abre el panel de Memoria
  // directo (antes había una página intermedia con un botón "Abrir"). Lo que
  // mostraba esa página — pulso, tableros por categoría, recientes, lecciones —
  // vive ahora en la pestaña Resumen del panel.
  // Memoria no es una página de ⚙: abre el panel de Memoria y, al cerrarlo,
  // se vuelve a Configuración en la sección donde estaba el usuario.
  function _irAMemoria() {
    const volverA = _seccion && _seccion !== 'memoria' ? _seccion : null;
    close();
    // instantaneo: Configuración cierra y Memoria abre en el mismo frame; si Memoria
    // entrara con fade desde 0 se vería un parpadeo (se va el velo y vuelve).
    window.JarvisMemory?.abrir?.({ alCerrar: () => open(volverA), instantaneo: true });
  }

  function setSeccion(sec) {
    if (sec === 'memoria') { _irAMemoria(); return; }
    if (!sec || sec === _seccion) return;
    _seccion = sec;
    _root()?.querySelectorAll('.sx-item').forEach(b => {
      const on = b.dataset.sec === sec;
      b.classList.toggle('on', on);
      b.setAttribute('aria-current', on);
    });
    _moverThumb(false);
    _renderSeccion();
  }

  function _renderSeccion() {
    const meta = SEC_META[_seccion] || {};
    const t = $('#sx-t'), sub = $('#sx-sub'), sheet = $('#sx-sheet');
    if (!sheet) return;
    t.textContent = _t(meta.t || '');
    sub.textContent = _t(meta.sub || '');
    window.JarvisExtensiones?.desmontar?.();
    sheet.innerHTML = '';
    ({
      voz: _renderVoz, atajos: _renderAtajos, apariencia: _renderApariencia,
      cuentas: _renderCuentas, skills: _renderSkills,
      modelos: (sh) => window.JarvisModelos?.montar?.(sh, { proyecto: () => _projectId }),
      computadora: (sh) => window.JarvisComputadora?.montar?.(sh),
    }[_seccion] || (() => {}))(sheet);
    sheet.classList.remove('sx-in'); void sheet.offsetWidth; sheet.classList.add('sx-in');
    $('#sx-scroll').scrollTop = 0;
    _vigilarBandas(sheet);
  }

  /* ── Bandas de bloque: marcar la que quedó pegada arriba ──
     La banda pegada es el "estás acá" de la sección, así que tiene que
     acertar SIEMPRE. Se mide contra el techo del scrollport en un rAF por
     frame de scroll (son ≤7 bandas: el costo es ruido).
     Con IntersectionObserver no alcanzaba: un salto de scroll (el de la
     búsqueda, una rueda rápida) puede llevar la banda de "asomando abajo" a
     "pegada arriba" sin cruzar ningún umbral, y el estado se perdía.
     El MutationObserver re-marca lo que llega tarde: cuentas, memoria y
     extensiones pintan su cuerpo async. */
  let _obsSheet = null, _obsSheetNodo = null, _bandaRaf = 0;

  function _marcarBandas() {
    _bandaRaf = 0;
    const scroll = $('#sx-scroll');
    if (!scroll) return;
    const techo = scroll.getBoundingClientRect().top;
    scroll.querySelectorAll('.sx-blk-l').forEach(b => {
      const r = b.getBoundingClientRect();
      b.classList.toggle('fija', r.top <= techo + 1 && r.bottom > techo);
    });
  }
  const _pedirMarca = () => { if (!_bandaRaf) _bandaRaf = requestAnimationFrame(_marcarBandas); };

  function _vigilarBandas(sheet) {
    const scroll = $('#sx-scroll');
    if (!scroll) return;
    if (!scroll.dataset.bandas) {              // _render() rehace el DOM: nodo nuevo, cable nuevo
      scroll.dataset.bandas = '1';
      scroll.addEventListener('scroll', _pedirMarca, { passive: true });
    }
    if (_obsSheetNodo !== sheet && typeof MutationObserver === 'function') {
      _obsSheet?.disconnect();
      _obsSheetNodo = sheet;
      _obsSheet = new MutationObserver(_pedirMarca);
      _obsSheet.observe(sheet, { childList: true, subtree: true });
    }
    _pedirMarca();
  }

  /* ── Búsqueda profunda: cada AJUSTE, no cada sección ── */
  function _indexAjustes() {
    const idx = [];
    const push = (sec, label, extra, key) => idx.push({ sec, label, extra: extra || '', key: key === undefined ? label : key });
    SECCIONES.forEach(g => g.items.forEach(it => push(it.id, it.label, g.grupo, null)));
    (window.JarvisControls?.list?.() || []).forEach(c =>
      push(c.mode === 'press' ? 'atajos' : 'voz', c.label, 'tecla atajo binding key shortcut'));
    _DICTADO_OPTS.forEach(o => push('voz', o.label, o.desc));
    push('voz', 'Notificaciones del navegador', 'sistema permiso avisos push notifications alerts');
    push('voz', 'Sonido al terminar tareas', 'acorde agente espera aviso sound chime');
    push('atajos', 'Atajos del workspace', 'teclado ctrl esc mapa teclas keyboard shortcuts keys');
    push('apariencia', 'Modo', 'tema sistema claro oscuro theme system light dark mode');
    push('apariencia', 'Color de acento', 'acento color azul cielo turquesa verde naranja mono accent blue sky teal green orange');
    push('apariencia', 'Contraste', 'contraste alto estándar accesibilidad contrast high accessibility');
    push('apariencia', 'Escala de la app', 'zoom tamaño agrandar achicar interfaz letra grande size scale font');
    push('apariencia', 'Idioma de la interfaz', 'español english lang');
    push('cuentas', 'Uso de la suscripción', 'cuota límite plan barras sesión semana mes usage quota limit bars week month');
    push('cuentas', 'Rotación automática', 'cuota límite cambiar sola siguiente cuenta auto rotate quota limit switch');
    push('cuentas', 'Conectar cuenta nueva', 'login oauth vincular cli account link');
    push('computadora', 'Esta computadora', 'agentes navegador pantalla escritorio virtual xvfb xdotool terminales diagnosticar computer browser screen desktop');
    push('modelos', 'Conectar una compañía', 'anthropic openai google gemini xai grok deepseek openrouter groq mistral ollama lm studio clave api key provider modelos gratis free');
    push('skills', 'Plugins instalados', 'marketplace extensiones claude', null);
    push('skills', 'Skills e instrucciones', 'skill regla agents.md gemini codex cursor copilot qwen opencode windsurf', null);
    push('memoria', 'Explorar memoria', 'wikilinks grafo notas salud memory graph notes health');
    return idx;
  }

  function _wireBusqueda() {
    const input = $('#sx-q'), nav = $('#sx-nav'), res = $('#sx-res');
    const idx = _indexAjustes();
    const pintar = () => {
      const q = input.value.trim().toLowerCase();
      if (!q) { res.hidden = true; res.innerHTML = ''; nav.hidden = false; _resSel = -1; _moverThumb(true); return; }
      // También contra el label TRADUCIDO: con la interfaz en inglés se busca en inglés.
      const hits = idx.filter(a =>
        a.label.toLowerCase().includes(q) || _t(a.label).toLowerCase().includes(q)
        || a.extra.toLowerCase().includes(q)).slice(0, 10);
      nav.hidden = true; res.hidden = false;
      _resSel = hits.length ? 0 : -1;
      res.innerHTML = hits.length ? hits.map((h, i) => {
        const it = _itemDe(h.sec);
        return `<button class="sx-res-i${i === 0 ? ' sel' : ''}" type="button" data-sec="${h.sec}" ${h.key ? `data-key="${esc(h.key)}"` : ''}>
          ${icon(it ? it.icon : 'settings', 13)}
          <span class="sx-res-tx"><span class="sx-res-a">${esc(h.label)}</span><span class="sx-res-b">${esc(it ? it.label : h.sec)}</span></span>
        </button>`;
      }).join('') : `<div class="sx-res-none">${esc(_t('Nada coincide con'))} «${esc(input.value.trim())}».</div>`;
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
        items.forEach((el, i) => el.classList.toggle('sel', i === _resSel));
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
      setTimeout(() => el.classList.remove('sx-hit'), 1500);
    });
  }

  /* ── Abrir / cerrar ── */
  function open(seccion) {
    if (seccion === 'memoria') { _irAMemoria(); return; }
    if (seccion) _seccion = seccion;
    _prevFocus = document.activeElement;
    _abierta = true;
    const root = _root();
    if (!root) return;
    root.hidden = false;
    _render();
    _cargarResumen();
    document.addEventListener('keydown', _onKey, true);
  }

  function close() {
    _abierta = false;
    window.JarvisExtensiones?.desmontar?.();
    const root = _root();
    if (root) { root.hidden = true; root.innerHTML = ''; }
    // El DOM de Voz/Atajos se detacha: soltar el callback para no pintar sobre
    // nodos removidos ni mantener vivo el subtree detached.
    if (window.JarvisControls) window.JarvisControls.onCambio = null;
    document.removeEventListener('keydown', _onKey, true);
    window.removeEventListener('resize', _resizeThumb);
    _prevFocus?.focus?.();
  }

  function _onKey(e) {
    if (!_abierta) return;
    // No robar Esc si hay un sub-modal encima (editor de skill, alta de cuenta,
    // confirm/prompt). El buscador con texto también se queda su Esc.
    if (e.key === 'Escape'
        && !document.querySelector('#jw-settings .ex-drawer.open')
        && !document.querySelector('.cta-alta-overlay')
        && !document.querySelector('.ob-confirm-overlay')) {
      e.preventDefault(); e.stopPropagation(); close();
      return;
    }
    if (e.key === '/' && !/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '')) {
      e.preventDefault(); $('#sx-q')?.focus();
    }
  }

  /* ═══════════════════════════════════════════════════════════
     PRIMITIVAS DE FICHA TÉCNICA (reemplazan a la tarjeta)
     Un bloque = banda (rótulo + pista, pegajosa) + contenido a TODO el ancho.
     `o.wide` ya no cambia nada: quedó de cuando el rótulo vivía en una
     canaleta lateral y un bloque podía romperla. Se deja porque lo pasan
     una docena de llamadas; en las nuevas, no hace falta.
     ═══════════════════════════════════════════════════════════ */
  const blk = (label, hint, inner, o = {}) => `
    <section class="sx-blk${o.wide ? ' wide' : ''}"${o.key ? ` data-key="${esc(o.key)}"` : ''}>
      <div class="sx-blk-l"><b>${esc(_t(label))}</b>${hint ? `<span>${esc(_t(hint))}</span>` : ''}</div>
      <div class="sx-blk-c">${inner}</div>
    </section>`;

  const sw = (id, on, label) => `
    <label class="sx-sw" title="${esc(label || '')}">
      <input type="checkbox" id="${id}" ${on ? 'checked' : ''} aria-label="${esc(label || '')}">
      <i></i>
    </label>`;

  const setRow = (label, desc, control, key) => `
    <div class="sx-set"${key ? ` data-key="${esc(key)}"` : ''}>
      <div class="sx-set-t"><b>${esc(_t(label))}</b>${desc ? `<span>${esc(_t(desc))}</span>` : ''}</div>
      ${control}
    </div>`;

  /* ═══════════════════════════════════════════════════════════
     1 · VOZ — la tecla como objeto físico + la ruta de la señal
     ═══════════════════════════════════════════════════════════ */
  const _DICTADO_OPTS = [
    { ls: 'jarvis.voz.traducir',   on: '1',  off: '0',   def: false, label: 'Traducir a inglés',   desc: 'Lo que dictás se transcribe y se pasa a inglés.' },
    { ls: 'jarvis.voz.sonido',     on: 'on', off: 'off', def: true,  label: 'Bip al dictar',       desc: 'Un tono corto al empezar y al terminar de escuchar.' },
    { ls: 'jarvis.voz.autoenviar', on: '1',  off: '0',   def: false, label: 'Auto-enviar',         desc: 'Manda el mensaje al soltar la tecla, sin apretar ↵.' },
    { ls: 'jarvis.voz.pill',       on: 'on', off: 'off', def: true,  label: 'Píldora de voz',      desc: 'La barra compacta que aparece mientras hablás.' },
  ];
  const _dictOn = (o) => { const raw = localStorage.getItem(o.ls); return raw === null ? o.def : raw === o.on; };

  function _renderVoz(b) {
    const ptt = (window.JarvisControls?.list?.() || []).find(c => c.mode !== 'press');
    const lbl = () => window.JarvisControls?.label?.(ptt?.id || 'mic-ptt') || 'Alt';

    const pintarTecla = () => {
      // El label pasa por _t acá: interpolado dentro de una frase ("Mantené X
      // para hablar") el scanner del i18n ya no lo alcanza y quedaba mezclado
      // ("Hold Mouse · adelante to talk").
      const k = _t(lbl());
      // El botón ES .set-keybind: el motor de captura de workspace.js lo busca por
      // esa clase y le reescribe el innerHTML mientras captura. No renombrar.
      return `
        <div class="vz">
          <div class="vz-col">
            <button class="vz-key settings-keybind set-keybind${k.length > 4 ? ' largo' : ''}"
                    data-id="${esc(ptt?.id || 'mic-ptt')}" type="button"
                    aria-label="${esc(_t('Reasignar la tecla de voz'))}">
              <span class="settings-kbd">${esc(k)}</span>
            </button>
            <span class="vz-key-h">${esc(_t('tocá para reasignar'))}</span>
          </div>
          <div class="vz-txt">
            <p><b>${esc(_t('Mantené'))} ${esc(k)}</b> ${esc(_t('para hablar. El audio va a donde hiciste click por última vez: una terminal o el chat de Jarvis.'))}</p>
            <p class="vz-sec">${esc(_t('Doble toque: dictado fijado — grabás sin mantener nada y te movés por el workspace. La misma tecla envía; Esc cancela.'))}</p>
            <div class="vz-ruta" aria-label="${esc(_t('Ruta de la señal'))}">
              <span class="vz-nodo on">${esc(k)}</span>
              <span class="vz-flecha"></span><span class="vz-nodo">${esc(_t('escuchar'))}</span>
              <span class="vz-flecha"></span><span class="vz-nodo">${esc(_t('transcribir'))}</span>
              <span class="vz-flecha"></span><span class="vz-nodo">${esc(_t('terminal activa'))}</span>
            </div>
          </div>
        </div>`;
    };

    // Tono/volumen guardados del aviso "terminé" (defaults si no hay módulo ni storage).
    const _sndPrefs = () => (window.JarvisSonido?.prefs?.() ?? { perfil: 'acorde', vol: 40 });
    const pintar = () => {
      b.innerHTML =
        blk('tecla', 'push-to-talk', pintarTecla(), { key: ptt?.label || 'Hablar' }) +
        blk('dictado', 'sobre lo que dictás',
          _DICTADO_OPTS.map((o, i) => setRow(o.label, o.desc,
            sw(`sx-dic-${i}`, _dictOn(o), _t(o.label)), o.label)).join(''),
          { key: 'Dictado' }) +
        blk('avisos', 'cuando no mirás',
          setRow('Notificaciones del navegador',
            'Apagadas — al activarlas el navegador va a pedir permiso.',
            sw('sx-notif', false, _t('Notificaciones del navegador')),
            'Notificaciones del navegador') +
          setRow('Sonido al terminar una tarea',
            'Un acorde corto cuando un agente termina o queda esperando respuesta.',
            sw('sx-snd', window.JarvisSonido ? window.JarvisSonido.get()
                        : localStorage.getItem('jarvis.sonidoTareas') !== 'off',
               _t('Sonido al terminar tareas')),
            'Sonido al terminar tareas') +
          setRow('Tono del aviso',
            'Tocá uno para elegirlo y oírlo.',
            `<span class="sn-tonos" role="group" aria-label="${esc(_t('Tono del aviso'))}">${
              (window.JarvisSonidoFin?.ORDEN || []).map(id => `
              <button type="button" class="sx-btn sm sn-tono${id === _sndPrefs().perfil ? ' pri' : ''}"
                      data-tono="${id}" aria-pressed="${id === _sndPrefs().perfil}">${esc(_t(window.JarvisSonidoFin.PERFILES[id].label))}</button>`).join('')
            }</span>`,
            'Tono del aviso') +
          setRow('Volumen del aviso',
            '',
            `<span class="sx-slider sn-vol">
               <input type="range" id="sx-snd-vol" min="${window.JarvisSonidoFin?.VOL_MIN ?? 5}" max="${window.JarvisSonidoFin?.VOL_MAX ?? 100}"
                      step="5" value="${_sndPrefs().vol}" aria-label="${esc(_t('Volumen del aviso'))}">
               <output id="sx-snd-vol-o">${_sndPrefs().vol}%</output>
             </span>`,
            'Volumen del aviso'),
          { key: 'Avisos' });

      // Dictado
      _DICTADO_OPTS.forEach((o, i) => {
        const el = b.querySelector(`#sx-dic-${i}`);
        el?.addEventListener('change', () => localStorage.setItem(o.ls, el.checked ? o.on : o.off));
      });
      // Notificaciones del SO: el click ES el gesto que el browser exige.
      const notif = b.querySelector('#sx-notif');
      const notifDesc = notif?.closest('.sx-set')?.querySelector('.sx-set-t span');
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
      // Tono y volumen del aviso "terminé": tocar un tono lo elige Y lo reproduce;
      // el slider suena al soltar (probar en cada pixel del arrastre sería ruido).
      b.querySelectorAll('.sn-tono').forEach(btn => btn.addEventListener('click', () => {
        window.JarvisSonido?.setPrefs({ perfil: btn.dataset.tono });
        b.querySelectorAll('.sn-tono').forEach(x => {
          const on = x === btn;
          x.classList.toggle('pri', on);
          x.setAttribute('aria-pressed', String(on));
        });
        window.JarvisSonido?.probar('TASK_DONE');
      }));
      const vol = b.querySelector('#sx-snd-vol');
      const volO = b.querySelector('#sx-snd-vol-o');
      vol?.addEventListener('input', () => {
        if (volO) volO.textContent = `${vol.value}%`;
        window.JarvisSonido?.setPrefs({ vol: vol.value });
      });
      vol?.addEventListener('change', () => window.JarvisSonido?.probar('TASK_DONE'));
      // Sonido de eventos de agente (fuente de verdad: window.JarvisSonido)
      const snd = b.querySelector('#sx-snd');
      snd?.addEventListener('change', () => {
        if (window.JarvisSonido) window.JarvisSonido.set(snd.checked);
        else localStorage.setItem('jarvis.sonidoTareas', snd.checked ? 'on' : 'off');
      });
      // The voice control opens the voice setup dialog (Groq key + key) instead
      // of capturing inline: it's the only place where it's edited.
      b.querySelector('.set-keybind')?.addEventListener('click', (e) => {
        if (e.currentTarget.dataset.id === 'mic-ptt' && window.JarvisGroqSetup?.abrir) {
          window.JarvisGroqSetup.abrir();
          return;
        }
        window.JarvisControls?.capturar?.(e.currentTarget.dataset.id);
      });
    };

    window.JarvisControls && (window.JarvisControls.onCambio = () => { pintar(); _pintarValores(); });
    pintar();
  }

  /* ═══════════════════════════════════════════════════════════
     2 · TECLADO — un mapa de teclas, no una tabla
     ═══════════════════════════════════════════════════════════ */
  const FILAS = [
    [['Escape', 'esc', 2], ['Digit1', '1', 2], ['Digit2', '2', 2], ['Digit3', '3', 2], ['Digit4', '4', 2],
     ['Digit5', '5', 2], ['Digit6', '6', 2], ['Digit7', '7', 2], ['Digit8', '8', 2], ['Digit9', '9', 2],
     ['Digit0', '0', 2], ['Minus', '-', 2], ['Equal', '=', 2], ['Backspace', '⌫', 4]],
    [['Tab', 'tab', 3], ['KeyQ', 'Q', 2], ['KeyW', 'W', 2], ['KeyE', 'E', 2], ['KeyR', 'R', 2], ['KeyT', 'T', 2],
     ['KeyY', 'Y', 2], ['KeyU', 'U', 2], ['KeyI', 'I', 2], ['KeyO', 'O', 2], ['KeyP', 'P', 2],
     ['BracketLeft', '[', 2], ['BracketRight', ']', 2], ['Backslash', '\\', 3]],
    [['CapsLock', 'caps', 4], ['KeyA', 'A', 2], ['KeyS', 'S', 2], ['KeyD', 'D', 2], ['KeyF', 'F', 2], ['KeyG', 'G', 2],
     ['KeyH', 'H', 2], ['KeyJ', 'J', 2], ['KeyK', 'K', 2], ['KeyL', 'L', 2], ['Semicolon', ';', 2],
     ['Quote', "'", 2], ['Enter', '↵', 4]],
    [['ShiftLeft', 'shift', 5], ['KeyZ', 'Z', 2], ['KeyX', 'X', 2], ['KeyC', 'C', 2], ['KeyV', 'V', 2],
     ['KeyB', 'B', 2], ['KeyN', 'N', 2], ['KeyM', 'M', 2], ['Comma', ',', 2], ['Period', '.', 2],
     ['Slash', '/', 2], ['ShiftRight', 'shift', 5]],
    [['ControlLeft', 'ctrl', 3], ['MetaLeft', '⌘', 3], ['AltLeft', 'alt', 3], ['Space', '', 15],
     ['AltRight', 'alt', 3], ['ControlRight', 'ctrl', 3]],
  ];

  const _ATAJOS_FIJOS = {
    KeyK: { mod: 'Ctrl', que: 'Buscar proyecto' },
    KeyT: { mod: 'Ctrl', que: 'Nuevo workspace' },
    KeyB: { mod: 'Ctrl', que: 'Ocultar / mostrar la franja' },
    KeyP: { mod: 'Ctrl', que: 'Abrir / cerrar el panel' },
    KeyE: { mod: 'Ctrl', que: 'Panel → Editor' },
    KeyJ: { mod: 'Ctrl', que: 'Panel → Jarvis' },
    Escape: { mod: null, que: 'Cerrar / salir de pantalla completa' },
  };
  // En español: se traduce al pintar (_t(a.que), plantilla del dict), así sigue
  // al idioma aunque se cambie después de cargar el módulo.
  for (let i = 1; i <= 9; i++) _ATAJOS_FIJOS[`Digit${i}`] = { mod: 'Ctrl', que: `Saltar al proyecto ${i}` };

  // El code de teclado del binding, o null si está en un botón del mouse
  // (entonces no hay tecla que iluminar en el mapa).
  function _bindingCode(id) {
    try {
      const raw = localStorage.getItem(`jarvis.control.${id}`);
      if (raw === null) return id === 'mic-ptt' ? 'AltLeft' : 'Backslash';
      const b = JSON.parse(raw);
      if (!b || b.value === undefined || b.value === null) return null;
      return b.type === 'mouse' ? null : String(b.value);
    } catch { return null; }
  }

  function _atajosVivos() {
    const m = Object.assign({}, _ATAJOS_FIJOS);
    (window.JarvisControls?.list?.() || []).forEach(c => {
      const code = _bindingCode(c.id);
      if (!code) return;
      m[code] = c.mode === 'press'
        ? { mod: 'Ctrl', que: c.label, cfg: c.id }
        : { mod: null, que: `${c.label} (mantener)`, cfg: c.id };
    });
    return m;
  }

  function _renderAtajos(b) {
    const pintar = () => {
      const A = _atajosVivos();
      const ctrls = window.JarvisControls?.list?.() || [];
      const teclado = `
        <div class="kb">
          ${FILAS.map(f => `<div class="kb-f">${f.map(([code, cap, w]) => {
            const a = A[code];
            return `<button class="kb-k${a ? ' bound' : ''}${a && a.cfg ? ' cfg' : ''}" type="button"
                      style="grid-column: span ${w}" data-code="${code}"
                      ${a ? `data-que="${esc((a.mod ? a.mod + ' + ' : '') + (cap || _t('espacio')))} — ${esc(_t(a.que))}"` : 'tabindex="-1" aria-hidden="true"'}>
                      <span>${esc(cap)}</span>${a && a.mod ? '<i class="kb-mod" aria-hidden="true"></i>' : ''}
                    </button>`;
          }).join('')}</div>`).join('')}
        </div>
        <p class="kb-cap" id="kb-cap"><span class="sx-dim">${esc(_t('Pasá por una tecla iluminada.'))}</span></p>`;

      const reasignar = ctrls.map(c => `
        <div class="sx-set" data-key="${esc(c.label)}">
          <div class="sx-set-t"><b>${esc(c.label)}</b><span>${esc(c.mode === 'press'
            ? _t('Abre el selector de terminal rápida.') : _t('Se mantiene apretada para dictar.'))}</span></div>
          <button class="kb-bind settings-keybind set-keybind" data-id="${esc(c.id)}" type="button">
            <span class="sx-dim">${c.mode === 'press' ? 'Ctrl +' : esc(_t('mantené'))}</span>
            <span class="settings-kbd">${esc(window.JarvisControls.label(c.id))}</span>
          </button>
          <button class="kb-reset set-keybind-reset" data-id="${esc(c.id)}" type="button"
                  title="${esc(_t('Restaurar al default'))}" aria-label="${esc(_t('Restaurar'))}">${icon('refresh', 13)}</button>
        </div>`).join('');

      const mouseSolo = ctrls.filter(c => !_bindingCode(c.id))
        .map(c => `<div><span class="kb-chip">${esc(window.JarvisControls.label(c.id))}</span> ${esc(_t(c.label))} — ${esc(_t('es un botón del mouse, por eso no está en el mapa'))}</div>`).join('');

      b.innerHTML =
        blk('mapa', 'lo iluminado está ocupado', teclado, { wide: true, key: 'Atajos del workspace' }) +
        (reasignar ? blk('reasignar', 'los que cambiás', reasignar, { key: 'Atajos configurables' }) : '') +
        blk('sin tecla', 'mouse y combinaciones', `
          <div class="kb-otros">
            ${mouseSolo}
            <div><span class="kb-chip">${esc(_t('click derecho'))}</span> ${esc(_t('acciones del proyecto'))}</div>
            <div><span class="kb-chip">${esc(_t('arrastrar'))}</span> ${esc(_t('reordenar proyectos y terminales'))}</div>
            <div><span class="kb-chip">Ctrl + Shift + P</span> ${esc(_t('paleta de comandos'))}</div>
          </div>`);

      const cap = b.querySelector('#kb-cap');
      b.querySelectorAll('.kb-k.bound').forEach(k => {
        const mostrar = () => {
          const [tecla, que] = k.dataset.que.split(' — ');
          cap.innerHTML = `<span class="kb-cap-k">${esc(tecla)}</span> ${esc(que || '')}`;
        };
        k.addEventListener('pointerenter', mostrar);
        k.addEventListener('focus', mostrar);
        k.addEventListener('click', () => {
          const id = A[k.dataset.code]?.cfg;
          if (id) window.JarvisControls?.capturar?.(id);
        });
      });
      b.querySelectorAll('.kb-bind').forEach(x =>
        x.addEventListener('click', () => window.JarvisControls?.capturar?.(x.dataset.id)));
      b.querySelectorAll('.kb-reset').forEach(x =>
        x.addEventListener('click', () => { window.JarvisControls?.reset?.(x.dataset.id); pintar(); _pintarValores(); }));
    };
    // Asignación plana: cada visita reemplaza el callback anterior.
    window.JarvisControls && (window.JarvisControls.onCambio = () => { pintar(); _pintarValores(); });
    pintar();
  }

  /* ═══════════════════════════════════════════════════════════
     3 · APARIENCIA — Mode × Accent × Contrast (redesign 2026-12)
     + language + app scale. Built from the shared primitives
     (shared/controls.css: .group, .seg; shared/DESIGN.md). The 24-theme
     grid, Tonalidad, Liquid Glass and the custom background are gone.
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
    // puts `zoom` on <html>); graduated slider with a detent at 100%.
    const escAct = window.JarvisEscala?.actual?.() ?? 100;
    const escMin = window.JarvisEscala?.MIN ?? 70;
    const escMax = window.JarvisEscala?.MAX ?? 150;
    const escDef = window.JarvisEscala?.DEF ?? 100;
    // The thumb (15px) center runs from 7.5px to W−7.5px: the 100% mark sits at
    // fraction·W + (7.5 − fraction·15).
    const fDef = (escDef - escMin) / (escMax - escMin);
    const detente = `calc(${(fDef * 100).toFixed(2)}% + ${(7.5 - fDef * 15).toFixed(2)}px)`;

    const fila = (key, label, desc, control) => `
      <div class="group-row" data-key="${esc(key)}">
        <div class="group-row__text">
          <span class="group-row__label">${esc(_t(label))}</span>
          ${desc ? `<span class="group-row__desc">${esc(_t(desc))}</span>` : ''}
        </div>
        <div class="group-row__control">${control}</div>
      </div>`;
    const seg = (id, aria, opciones, actual, nativo) => `
      <div class="seg" id="${id}" role="radiogroup" aria-label="${esc(_t(aria))}"${nativo ? ' data-i18n-skip' : ''}>
        ${opciones.map(([v, l]) => `<button type="button" role="radio" data-op="${esc(v)}" aria-checked="${v === actual}">${esc(_t(l))}</button>`).join('')}
      </div>`;

    b.innerHTML = `
      <div class="ap">
        <section class="ap-sec" data-key="Modo">
          <h3 class="group-title">${esc(_t('Modo'))}</h3>
          <div class="ap-modos" id="ap-modos" role="radiogroup" aria-label="${esc(_t('Modo'))}">
            ${MODOS.map((m) => `
              <button type="button" class="ap-modo" role="radio" data-modo="${m}" aria-checked="${m === ap.modo}">
                ${_previaModo(m)}
                <span class="ap-modo-n">${esc(_t(_nombreAp('modo', m)))}</span>
              </button>`).join('')}
          </div>
        </section>
        <section class="ap-sec">
          <div class="group">
            ${fila('Color de acento', 'Color de acento', 'Interruptores, foco, selección y links. Nada más.', `
              <div class="ap-acentos" id="ap-acentos" role="radiogroup" aria-label="${esc(_t('Color de acento'))}">
                ${ACENTOS.map((a) => `<button type="button" class="ap-sw" role="radio" data-acento="${a}"
                    aria-checked="${a === ap.acento}" aria-label="${esc(_t(_nombreAp('acento', a)))}"
                    data-tip="${esc(_t(_nombreAp('acento', a)))}" style="--sw: var(--swatch-${a})"></button>`).join('')}
              </div>`)}
            ${fila('Contraste', 'Contraste', 'Más contraste en el texto secundario y los bordes.',
              seg('ap-contraste', 'Contraste', (T.CONTRASTES || ['std', 'high']).map((c) => [c, _nombreAp('contraste', c)]), ap.contraste))}
            ${fila('Idioma de la interfaz', 'Idioma', 'Toda la interfaz, al instante.',
              seg('ap-lang', 'Idioma', [['es', 'Español'], ['en', 'English']], idioma, true))}
            <div class="group-row ap-esc-row" data-key="Escala de la app">
              <div class="group-row__text">
                <span class="group-row__label">${esc(_t('Escala de la app'))}</span>
                <span class="group-row__desc">${esc(_t('Agranda o achica el workspace entero: franja, barra, cards, panel y el texto de las terminales. Es aparte del zoom del navegador y queda guardado.'))}</span>
              </div>
              <div class="group-row__control ap-esc">
                <span class="sx-slider">
                  <span class="ap-esc-track" style="--esc-det:${detente}">
                    <input type="range" id="ap-esc" min="${escMin}" max="${escMax}"
                           step="${window.JarvisEscala?.PASO ?? 5}" value="${escAct}"
                           aria-label="${esc(_t('Escala de la app'))}">
                    <span class="ap-esc-ends" aria-hidden="true"><i>${escMin}%</i><i>${escDef}%</i><i>${escMax}%</i></span>
                  </span>
                  <output id="ap-esc-o"></output>
                </span>
                <button class="btn btn--ghost btn--sm" id="ap-esc-reset" type="button" hidden>${esc(_t('Restablecer'))}</button>
              </div>
            </div>
          </div>
        </section>
      </div>`;

    // ── radiogroups: click + arrow keys (roving) ──
    const radios = (sel, attr, alElegir) => {
      const cont = b.querySelector(sel);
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
    };
    radios('#ap-modos', 'modo', (modo) => { T.aplicar?.({ modo }); _pintarValores(); });
    radios('#ap-acentos', 'acento', (acento) => T.aplicar?.({ acento }));
    // (data-op, not data-v: _pintarValores() writes into every [data-v] of the rail)
    radios('#ap-contraste', 'op', (contraste) => T.aplicar?.({ contraste }));
    radios('#ap-lang', 'op', (l) => window.JarvisI18n?.setLang?.(l));

    // ── App scale ──
    // Applied on RELEASE (change), not on every input: the zoom changes the
    // slider's own physical size under the pointer and per-frame application
    // makes the control run away from the cursor. With the arrow keys, change
    // fires on each key, so the adjustment is still live there.
    const esl = b.querySelector('#ap-esc'), eslOut = b.querySelector('#ap-esc-o');
    const eslReset = b.querySelector('#ap-esc-reset');
    const pintarEsc = () => {
      eslOut.textContent = window.JarvisEscala?.etiqueta?.(esl.value) ?? `${esl.value}%`;
      eslReset.hidden = Number(esl.value) === (window.JarvisEscala?.DEF ?? 100);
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
     4 · CUENTAS Y USO — una fila plana por CUENTA (de cualquier CLI):
     logo · nombre (CLI · plan) · una mini-barra por ventana de uso ·
     «● En uso» o «Usar». Tocar la fila despliega el detalle (todas las
     ventanas con «% usado» y «se reinicia en…», correo, acciones).
     Arriba: rotación automática + actualizar el uso. El motor (fetch,
     alta OAuth con sus 4 flujos, renombrar, quitar, diagnóstico) es el
     mismo de siempre; lo que cambió es la forma.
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

  // Generación del render de Cuentas: cada visita sube el número y el bucle de
  // 4 s de la anterior se apaga solo (antes, volver a la sección o un
  // `refrescar('cuentas')` del WS dejaba bucles viejos corriendo en paralelo).
  let _ctaGen = 0;

  function _renderCuentas(b) {
    const gen = ++_ctaGen;
    let _abiertaId = null;   // cuenta con el detalle desplegado (id)
    let _verMail = false;    // el correo arranca enmascarado; el ojo lo revela
    let _clis = [];
    let _uso = null;         // {account_id: uso} de /api/cuentas/uso; null = cargando
    let _usoErr = false;     // la primera consulta falló (sin datos previos)
    let _usoLlego = 0;       // cuándo llegó la última respuesta de /uso (ms)
    let _usoCargando = false;
    let _usoFirma = '';
    let _rot = null;         // {activa} de /api/cuentas/rotacion; null = sin endpoint → sin switch
    const _diagTxt = {};     // clave (tipo | '*') → texto del diagnóstico (sobrevive al repintado)
    const U = window.JarvisUsoCuentas;

    b.innerHTML = `
      <div class="cu" id="cu">
        <div class="cu-top">
          <div class="cu-rot" id="cu-rot" data-key="Rotación automática" hidden></div>
          <span class="cu-top-sp"></span>
          <span class="cu-upd" id="cu-upd"></span>
          <button class="cu-ref" id="cu-ref" type="button" data-act="uso-refrescar"
                  title="${esc(_t('Actualizar el uso'))}" aria-label="${esc(_t('Actualizar el uso'))}">${icon('refresh', 14)}</button>
        </div>
        <div id="cta-cuerpo">
          <div class="cta-cargando">${icon('loader', 15)} ${esc(_t('Cargando cuentas…'))}</div>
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

    // Modal de alta: cuatro modos (manual, device-code, pegar código, callback).
    // Markup y flujo intactos respecto del diseño anterior — solo cambia dónde
    // se dispara desde la UI nueva.
    function _altaModal(cli, r) {
      if (typeof _altaCerrar === 'function') _altaCerrar();
      const paste = !!r.paste;
      const manual = !!r.manual;
      const codigo = r.codigo || null;
      const ov = document.createElement('div');
      ov.className = 'cta-alta-overlay';
      const introHTML = manual
        ? `<span>El login de</span> <b>${esc(cli.label)}</b> <span>se elige en su propia pantalla (proveedor, región, plan…): abrí la terminal acá abajo (o corré el comando en cualquier otra) y completá los pasos. Apenas termines, detecto la cuenta acá y la guardo sola.</span>`
        : codigo
        ? `Para conectar <b>${esc(cli.label)}</b>: iniciá sesión en la página de login con la cuenta que querés y confirmá que te muestre este código. La página se abre sola; si no, tocá el botón de abajo.`
        : `Se abrió la página de login de <b>${esc(cli.label)}</b> en otra pestaña. Entrá con la cuenta nueva.${r.url ? ` ¿No se abrió? <a href="${esc(r.url)}" target="_blank" rel="noopener">Abrir de nuevo</a>.` : ''}`;
      const cuerpoHTML = manual ? `
            <button type="button" class="cta-alta-link cta-alta-term" data-term>${icon('terminal', 14)} Abrir una terminal con el login</button>
            <div class="cta-alta-codigo">
              <span class="cta-alta-codigo-lbl">O corrélo vos en cualquier terminal</span>
              <button type="button" class="cta-alta-codigo-val cta-alta-cmd" data-copy-cmd title="Copiar comando">${esc(r.comando || '')} ${icon('copy', 13)}</button>
            </div>
            <div class="cta-alta-wait">${icon('loader', 15)} Esperando que completes el login…</div>`
        : codigo ? `
            ${r.url ? `<a class="cta-alta-link" href="${esc(r.url)}" target="_blank" rel="noopener">${icon('external-link', 14)} Abrir la página de login</a>` : ''}
            <div class="cta-alta-codigo">
              <span class="cta-alta-codigo-lbl">Código de un solo uso</span>
              <button type="button" class="cta-alta-codigo-val" data-copy-codigo title="Copiar código">${esc(codigo)} ${icon('copy', 13)}</button>
            </div>
            <div class="cta-alta-wait">${icon('loader', 15)} Esperando que completes el login…</div>`
        : paste ? `
            <label class="cta-alta-lbl">${esc(_t('Pegá el código que te da {cli}:').replace('{cli}', cli.label))}</label>
            <div class="cta-alta-row">
              <input type="text" class="cta-alta-input" id="cta-alta-codigo" placeholder="código de autorización" spellcheck="false" autocomplete="off">
              <button class="sx-btn pri" data-codigo type="button">Conectar</button>
            </div>`
        : `
            <div class="cta-alta-wait">${icon('loader', 15)} Esperando que completes el login…</div>`;
      ov.innerHTML = `
        <div class="cta-alta" role="dialog" aria-modal="true" aria-label="Conectar cuenta">
          <div class="cta-alta-head">
            <span class="cta-cli-logo">${window.cliLogo ? window.cliLogo(cli.tipo, 20) : ''}</span>
            <h3>${esc(_t('Conectando {cli}').replace('{cli}', cli.label))}</h3>
            <button class="cta-alta-x" data-x type="button" aria-label="Cerrar">${icon('x', 16)}</button>
          </div>
          <p class="cta-alta-intro">${introHTML}</p>
          ${cuerpoHTML}
          <div class="cta-alta-estado" id="cta-alta-estado"></div>
        </div>`;
      document.body.appendChild(ov);
      ov.querySelector('[data-copy-codigo]')?.addEventListener('click', (e) => {
        navigator.clipboard?.writeText(codigo).then(() => {
          e.currentTarget.classList.add('copiado');
          window.toast?.('Código copiado', 'info');
        }).catch(() => {});
      });
      ov.querySelector('[data-copy-cmd]')?.addEventListener('click', (e) => {
        navigator.clipboard?.writeText(r.comando || '').then(() => {
          e.currentTarget.classList.add('copiado');
          window.toast?.('Comando copiado', 'info');
        }).catch(() => {});
      });
      const estado = ov.querySelector('#cta-alta-estado');
      let exito = false;
      const cerrar = () => {
        ov.remove(); document.removeEventListener('keydown', onKey, true);
        _altaCerrar = null; _altaResolver = null;
        // Cerrar aborta el login en curso (corta watcher + PTY oculto). El modo
        // manual NO cancela: el usuario puede estar a mitad del wizard.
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
        if (!_projectId) { window.toast?.('Abrí un proyecto para lanzar la terminal', 'error'); return; }
        btn.disabled = true;
        try {
          const creadas = await _ctaFetch(`/api/projects/${_projectId}/terminals/batch`, 'POST', {
            terminales: [{ nombre: `Login ${cli.label}`, tipo_ia: 'manual' }],
            comando: r.comando || '',
          });
          (creadas || []).forEach(t => window.agregarTarjetaTerminal?.(t));
          window.actualizarVista?.();
          window.toast?.('Completá el login en la terminal nueva — la cuenta se detecta y se guarda sola', 'info', 7000);
          cerrar();
          window.JarvisSettings?.close?.();
        } catch (err) {
          btn.disabled = false;
          window.toast?.(err?.message || 'No se pudo abrir la terminal', 'error');
        }
      });

      const enviarCodigo = async () => {
        const inp = ov.querySelector('#cta-alta-codigo');
        const cod = (inp?.value || '').trim();
        if (!cod) { inp?.focus(); return; }
        estado.textContent = 'Verificando el código…';
        try { await _ctaFetch('/api/cuentas/login/codigo', 'POST', { tipo: cli.tipo, codigo: cod }); }
        catch (e) { estado.textContent = e?.message || 'No se pudo enviar el código'; return; }
        estado.innerHTML = `${icon('loader', 13)} Conectando… detecto la cuenta y la guardo sola.`;
      };
      ov.querySelector('[data-codigo]')?.addEventListener('click', enviarCodigo);
      const inp = ov.querySelector('#cta-alta-codigo');
      inp?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); enviarCodigo(); } });
      inp?.focus();

      _altaCerrar = cerrar;
      _altaResolver = (data) => {
        if (data && data.tipo && data.tipo !== cli.tipo) return;
        exito = true;
        if (estado) estado.innerHTML = `<span class="cta-alta-ok">${icon('check', 14)} ¡Cuenta agregada!</span>`;
        setTimeout(cerrar, 1300);
      };
    }

    const _logo = (t) => (window.cliLogo ? window.cliLogo(t, 18) : '');

    // Uso de una cuenta: lo que mandó /uso; si la primera consulta falló, los
    // CLIs que informan su cupo dicen «no se pudo» (no «sin datos»).
    const _usoDe = (c, a) => {
      if (!U) return { estado: 'no_soportado', ventanas: [] };
      const u = U.usoDeCuenta(_uso, { id: a.id, tipo: c.tipo });
      if (_usoErr && u && !_uso?.[String(a.id)] && U.soportaUso(c.tipo)) return { estado: 'error', ventanas: [] };
      return u;
    };

    // Una fila por cuenta. La fila es un botón (abre/cierra el detalle); «Usar»
    // queda AFUERA de ese botón (no se anidan controles).
    function _fila(c, a) {
      const abierta = String(a.id) === String(_abiertaId);
      const uso = _usoDe(c, a);
      const plan = U ? U.nombrePlan(uso && uso.plan) : '';
      return `
      <div class="cu-row${a.activa ? ' on' : ''}${abierta ? ' abierta' : ''}" data-tipo="${esc(c.tipo)}">
        <button class="cu-main" type="button" data-act="detalle" data-id="${a.id}"
                aria-expanded="${abierta}" aria-controls="cu-det-${a.id}">
          <span class="cu-logo">${_logo(c.tipo)}</span>
          <span class="cu-n">
            <b>${esc(a.label || _t('Sin nombre'))}</b>
            <span class="cu-n-s"><span>${esc(c.label)}</span>${plan ? `<span class="cu-plan">${esc(plan)}</span>` : ''}</span>
          </span>
          ${U ? U.htmlVentanas(uso, { compacto: true }) : ''}
        </button>
        <span class="cu-acc">${a.activa
          ? `<span class="cu-on"><i aria-hidden="true"></i>${esc(_t('En uso'))}</span>`
          : `<button class="sx-btn sm cu-usar" type="button" data-act="usar" data-id="${a.id}"
                     title="${esc(_t('Cambiar a esta cuenta'))}">${esc(_t('Usar'))}</button>`}</span>
        ${abierta ? _detalle(c, a, uso) : ''}
      </div>`;
    }

    function _detalle(c, a, uso) {
      const diag = _diagTxt[c.tipo];
      return `
        <div class="cu-det" id="cu-det-${a.id}">
          ${U ? U.htmlVentanas(uso) : ''}
          <dl class="cu-meta">
            <dt>${esc(_t('correo'))}</dt>
            <dd class="ct-mail-dd">${a.email ? `
              <button class="ct-copy" data-act="copy" data-id="${a.id}" type="button"
                      title="${esc(_t('Copiar correo'))}">${esc(_verMail ? a.email : _mask(a.email))}</button>
              <button class="ct-ojo" data-act="vermail" type="button"
                      aria-pressed="${_verMail}"
                      aria-label="${esc(_verMail ? _t('Ocultar el correo') : _t('Mostrar el correo'))}"
                      title="${esc(_verMail ? _t('Ocultar el correo') : _t('Mostrar el correo'))}">${icon(_verMail ? 'eye-off' : 'eye', 14)}</button>`
              : `<span class="sx-dim">${esc(_t('sin correo detectado'))}</span>`}</dd>
            <dt>${esc(_t('vinculada'))}</dt><dd>${esc(_rel(a.created_at) || '—')}</dd>
            <dt>login</dt><dd class="sx-mono">${esc(c.como_loguear || '—')}</dd>
          </dl>
          <div class="cu-det-acc">
            <button class="sx-btn sm" data-act="renombrar" data-id="${a.id}" type="button">${esc(_t('Renombrar'))}</button>
            ${a.activa ? `<button class="sx-btn sm" data-act="recapturar" data-id="${a.id}" type="button"
                    title="${esc(_t('Guardar la sesión actual del CLI en esta cuenta'))}">${esc(_t('Actualizar sesión'))}</button>` : ''}
            <button class="sx-btn sm" data-act="diag-cli" data-tipo="${esc(c.tipo)}" type="button">${esc(_t('Diagnosticar'))}</button>
            <button class="sx-btn sm ct-del" data-act="eliminar" data-id="${a.id}" type="button">${esc(_t('Quitar'))}</button>
          </div>
          <pre class="ct-diag sx-mono" data-diag="${esc(c.tipo)}"${diag ? '' : ' hidden'}>${esc(diag || '')}</pre>
        </div>`;
    }

    function pintar() {
      const conCuentas = _clis.filter(c => (c.cuentas || []).length);
      const total = _clis.reduce((a, c) => a + (c.cuentas || []).length, 0);
      const avisos = _clis.filter(c => c.home_sin_guardar).map(c => `
        <div class="cu-aviso">
          <span class="cu-aviso-t"><i aria-hidden="true"></i>${esc(_t('Hay una sesión de {cli} sin guardar').replace('{cli}', c.label))}</span>
          <button class="sx-btn sm" type="button" data-act="vincular" data-tipo="${esc(c.tipo)}">${esc(_t('Guardar sesión'))}</button>
        </div>`).join('');
      const filas = conCuentas.flatMap(c => c.cuentas.map(a => _fila(c, a))).join('');
      const lista = (filas || avisos)
        ? `<div class="cu-list">${avisos}${filas}</div>
           <p class="ct-pie">${esc(_t('Tocá una cuenta para ver todo su uso y sus acciones. «Usar» la activa al instante, sin volver a loguearte.'))}</p>`
        : `<div class="sx-empty"><b>${esc(_t('Todavía no guardaste ninguna cuenta'))}</b>
             <p>${esc(_t('Conectá una abajo: después cambiás entre cuentas sin volver a loguearte.'))}</p></div>`;
      const chips = _clis.map(c => `
        <button class="ct-chip mas" type="button" data-act="conectar" data-tipo="${esc(c.tipo)}"
                title="${esc(c.como_loguear || _t('Conectar una cuenta nueva'))}">
          <span class="ct-cli-logo">${_logo(c.tipo)}</span><span>${esc(c.label)}</span>
        </button>`).join('');
      const diagG = _diagTxt['*'];
      cuerpo.innerHTML =
        blk('cuentas', `${total} ${total === 1 ? _t('cuenta') : _t('cuentas')} · ${conCuentas.length}/${_clis.length} CLIs`,
          lista, { key: 'Uso de la suscripción' }) +
        blk('conectar', 'otra cuenta en cualquier CLI', `
          <div class="cu-chips">${chips}</div>
          <div class="ct-diag-w">
            <button class="sx-btn gho sm" type="button" data-act="diag">${esc(_t('¿No aparece tu cuenta? Diagnosticar'))}</button>
            <pre class="ct-diag sx-mono" data-diag="*"${diagG ? '' : ' hidden'}>${esc(diagG || '')}</pre>
          </div>`, { key: 'Conectar cuenta nueva' });
      _pintarActualizado();
    }

    // «Actualizado hace N s»: cuándo se midió lo que se ve (el visto más viejo de
    // lo que vino de la API), no cuándo llegó la respuesta (el server cachea 60 s).
    function _pintarActualizado() {
      const el = wrap.querySelector('#cu-upd');
      if (!el) return;
      el.textContent = (_uso && U) ? U.actualizadoHace(U.medidoEn(_uso, _usoLlego || null))
        : (_usoCargando ? _t('Consultando…') : '');
    }

    function _girar(on) {
      const btn = wrap.querySelector('#cu-ref');
      if (!btn) return;
      btn.classList.toggle('girando', on);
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

    // Rotación automática (agent_watch cambia de cuenta sola al ver el límite).
    // Sin el endpoint (server viejo) el interruptor no aparece.
    function _pintarRot() {
      const el = wrap.querySelector('#cu-rot');
      if (!el) return;
      el.hidden = !_rot;
      if (!_rot) { el.innerHTML = ''; return; }
      el.innerHTML = `${sw('cu-rot-sw', _rot.activa, _t('Rotación automática'))}
        <span class="cu-rot-t"><b>${esc(_t('Rotación automática'))}</b>
          <span>${esc(_t('Si una cuenta se queda sin cuota, Jarvis pasa a la siguiente sola.'))}</span></span>`;
      el.querySelector('#cu-rot-sw')?.addEventListener('change', async (e) => {
        const on = e.target.checked;
        e.target.disabled = true;
        try {
          const d = await _ctaFetch('/api/cuentas/rotacion', 'PUT', { activa: on });
          _rot = { activa: (d && typeof d.activa === 'boolean') ? d.activa : on };
        } catch (err) {
          window.toast?.(err?.message || _t('No se pudo cambiar la rotación automática'), 'error');
        }
        if (wrap.isConnected) _pintarRot();
      });
    }
    async function _cargarRot() {
      try {
        const d = await _ctaFetch('/api/cuentas/rotacion');
        _rot = (d && typeof d.activa === 'boolean') ? { activa: d.activa } : null;
      } catch { _rot = null; }
      if (wrap.isConnected) _pintarRot();
    }

    async function recargar() {
      try { const data = await _ctaFetch('/api/cuentas'); _clis = data.clis || []; _ultimo = JSON.stringify(_clis); }
      catch { cuerpo.innerHTML = `<p class="cta-err">${esc(_t('No se pudieron cargar las cuentas.'))}</p>`; return; }
      if (!wrap.isConnected) return;
      _res.cuentas = _clis.reduce((a, c) => a + (c.cuentas || []).length, 0);
      _pintarValores();
      pintar();
      _cargarUso();
    }

    // Re-lee las cuentas SIN parpadeo: se repinta solo si algo cambió. Así, loguearte en una
    // terminal y volver acá muestra la cuenta sola (antes solo se leía al abrir la pantalla).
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
      _res.cuentas = _clis.reduce((a, c) => a + (c.cuentas || []).length, 0);
      _pintarValores(); pintar();
    }
    // EL bucle de la sección (uno solo, cada 4 s mientras está abierta): re-lee
    // las cuentas, avanza el «Actualizado hace N s» y, cuando lo que se ve ya
    // pasó la caché del server (60 s), vuelve a pedir el uso.
    const _tick = setInterval(() => {
      if (gen !== _ctaGen || !wrap.isConnected) {
        clearInterval(_tick); window.removeEventListener('focus', refrescarSilencioso); return;
      }
      if (!_visible()) return;
      refrescarSilencioso();
      _pintarActualizado();
      if (!_usoCargando && _usoLlego && Date.now() - _usoLlego > 60000) _cargarUso();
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
        } catch { /* un tipo que falla no tapa a los demás */ }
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
        _verMail = false;          // cada detalle se abre con el correo tapado
        pintar();
        cuerpo.querySelector(`.cu-main[data-id="${CSS.escape(String(id))}"]`)?.focus();   // el teclado no pierde su lugar
        return;
      }
      if (ds.act === 'vermail') { _verMail = !_verMail; pintar(); return; }
      if (ds.act === 'uso-refrescar') { await _cargarUso(true); return; }
      if (ds.act === 'copy') {
        try { await navigator.clipboard.writeText(_buscar(id)?.email || ''); window.toast?.(_t('Correo copiado')); }
        catch { window.toast?.(_t('No se pudo copiar'), 'error'); }
        return;
      }
      if (ds.act === 'conectar') { await _conectarNueva(_clis.find(c => c.tipo === ds.tipo)); return; }
      try {
        if (ds.act === 'vincular') {
          const label = await window.pedirTexto?.('Ponele un nombre para reconocerla (ej. «Personal», «Trabajo»).',
            { titulo: 'Vincular cuenta actual', placeholder: 'Personal', confirmText: 'Vincular' });
          if (!label) return;
          await _ctaFetch('/api/cuentas', 'POST', { tipo: ds.tipo, label });
          window.toast?.('Cuenta vinculada');
        } else if (ds.act === 'usar') {
          const r = await _ctaFetch(`/api/cuentas/${id}/usar`, 'POST');
          window.toast?.(_t('Activá: {label} — tus terminales de {cli} la usan en el próximo mensaje')
            .replace('{label}', r?.label || 'lista').replace('{cli}', _tipoLabel(r?.tipo)));
        } else if (ds.act === 'recapturar') {
          await _ctaFetch(`/api/cuentas/${id}/recapturar`, 'POST');
          window.toast?.('Sesión actual guardada en esta cuenta');
        } else if (ds.act === 'renombrar') {
          const label = await window.pedirTexto?.('Nuevo nombre para la cuenta:',
            { titulo: 'Renombrar cuenta', valor: _buscar(id)?.label || '', confirmText: 'Guardar' });
          if (!label) return;
          await _ctaFetch(`/api/cuentas/${id}`, 'PUT', { label });
        } else if (ds.act === 'eliminar') {
          const ok = await window.confirmar?.('Se borra el perfil y su snapshot guardado (no desloguea la cuenta del CLI). ¿Quitar?',
            { titulo: 'Quitar cuenta', confirmText: 'Quitar' });
          if (!ok) return;
          await _ctaFetch(`/api/cuentas/${id}`, 'DELETE');
          _abiertaId = null;
        }
      } catch (e) {
        window.toast?.(e?.message || 'No se pudo completar la acción', 'error');
      }
      recargar();
    }

    // Un solo listener delegado por render (el nodo `wrap` es nuevo en cada visita).
    wrap.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (!el || !wrap.contains(el) || el.disabled) return;
      accion(el.dataset);
    });

    recargar();
    _cargarRot();
  }

  /* ═══════════════════════════════════════════════════════════
     5 · EXTENSIONES — "Estudio de extensiones" (extensions.js/.css)
     Plugins y marketplace de Claude Code + las skills/reglas que lee CADA IA
     (Claude, Codex, Gemini, Cursor, Copilot…). Todo el cuerpo lo pinta
     window.JarvisExtensiones; acá sólo se monta y se le pasan los ganchos.
     ═══════════════════════════════════════════════════════════ */
  const _EXT_V = 1;   // subir junto con los ?v= de workspace.html
  let _extCarga = null;
  // Si workspace.html todavía no trae los tags de extensions.*, se cargan acá
  // (idempotente: con los tags presentes no hace nada).
  function _cargarExtensiones() {
    if (window.JarvisExtensiones) return Promise.resolve();
    if (_extCarga) return _extCarga;
    if (!document.querySelector('link[href*="/settings/extensions.css"]')) {
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = `/static/sections/settings/extensions.css?v=${_EXT_V}`;
      document.head.appendChild(l);
    }
    _extCarga = new Promise((ok, mal) => {
      const s = document.createElement('script');
      s.src = `/static/sections/settings/extensions.js?v=${_EXT_V}`;
      s.onload = () => ok();
      s.onerror = () => { _extCarga = null; mal(new Error('extensions.js')); };
      document.head.appendChild(s);
    });
    return _extCarga;
  }

  function _renderSkills(b) {
    const montar = () => {
      if (!_abierta || _seccion !== 'skills' || !b.isConnected) return;
      window.JarvisExtensiones.montar(b, {
        projectId: _projectId,
        onActivos: (n) => { _res.activos = n; _pintarValores(); },
      });
    };
    if (window.JarvisExtensiones) { montar(); return; }
    b.innerHTML = `<div class="cta-cargando">${icon('loader', 15)} ${esc(_t('Cargando…'))}</div>`;
    _cargarExtensiones().then(montar, () => {
      b.innerHTML = `<div class="sx-empty"><b>${esc(_t('No se pudo cargar'))}</b></div>`;
    });
  }

  /* ═══════════════════════════════════════════════════════════
     6 · MEMORIA — consola (antes: una fila con un botón «Abrir»)
     ═══════════════════════════════════════════════════════════ */
  /* ═══════════════════════════════════════════════════════════ */
  window.JarvisSettings = {
    init(projectId) { _projectId = projectId; },
    onProjectChanged(projectId) {
      _projectId = projectId;
      _res.activos = _res.memorias = null;
      if (_abierta) { _renderSeccion(); _cargarResumen(); }
    },
    open, close,
    isOpen() { return _abierta; },
    // Re-renderiza la sección abierta (la usa el WS cuenta_agregada/cuentas_update).
    refrescar(seccion) { if (_abierta && (!seccion || seccion === _seccion)) _renderSeccion(); },
    // El watcher detectó la cuenta nueva: cierra el modal de alta con éxito.
    onCuentaAgregada(data) { try { _altaResolver?.(data); } catch {} },
  };
})();
