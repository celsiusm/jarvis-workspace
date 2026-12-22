// JARVIS — Settings (window.JarvisSettings). A full-screen PAGE: the section list on
// the desk color (Volver, search, sections, version line) and the content on the panel
// color, centered. Seven sections, one concept each: Apariencia · Avisos · Voz · Atajos ·
// Cuentas y modelos (cuentas.js + modelos.js) · Agentes (computadora.js) · Memoria del
// proyecto (sections/memory/). Which exist, where old links land and what the search
// finds: secciones.js (pure). Built only from the shared primitives (.group/.group-row,
// .switch, .seg, .btn, .kbd, .row); every row has a data-key the search can jump to.
// API: { init, onProjectChanged, open(section?, row?), close, isOpen, refrescar(section?),
// onCuentaAgregada, piezas }.
(() => {
  'use strict';

  const S = window.JarvisSettingsSecciones;
  let _projectId = null;
  let _abierta   = false;
  let _seccion   = S.SECCIONES[0].id;
  let _prevFocus = null;
  let _resSel    = -1;     // selected search result

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const _t = (s) => window.JarvisI18n?.t?.(s) ?? s;
  const _root = () => document.getElementById('jw-settings');
  const $ = (s) => _root()?.querySelector(s);
  const _ls = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* no storage */ } },
  };
  const FLECHA = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6"/></svg>';

  /* ═══ Building blocks: one level of grouping (DESIGN.md «Settings-style group») ═══ */
  // A titled group: heading + .group with its rows.
  const grupo = (titulo, filas, o = {}) => `
    <section class="sx-grp"${o.key ? ` data-key="${esc(o.key)}"` : ''}>
      ${titulo ? `<div class="sx-grp-h"><h3 class="group-title">${esc(_t(titulo))}</h3></div>` : ''}
      <div class="group">${filas}</div>
    </section>`;
  // One row: label (+ one line that says something the label doesn't) and its control.
  const fila = (label, desc, control, key, cls) => `
    <div class="group-row${cls ? ' ' + cls : ''}" data-key="${esc(key || label)}">
      <div class="group-row__text">
        <span class="group-row__label">${esc(_t(label))}</span>
        ${desc ? `<span class="group-row__desc">${esc(_t(desc))}</span>` : ''}
      </div>
      ${control ? `<div class="group-row__control">${control}</div>` : ''}
    </div>`;
  const sw = (id, on, label) =>
    `<input type="checkbox" class="switch" role="switch" id="${id}" ${on ? 'checked' : ''} aria-label="${esc(label || '')}">`;
  const seg = (id, aria, opciones, actual, nativo) => `
    <div class="seg" id="${id}" role="radiogroup" aria-label="${esc(_t(aria))}"${nativo ? ' data-i18n-skip' : ''}>
      ${opciones.map(([v, l]) => `<button type="button" role="radio" data-op="${esc(v)}" aria-checked="${v === actual}">${esc(nativo ? l : _t(l))}</button>`).join('')}
    </div>`;
  const slider = (id, min, max, paso, valor, aria) => `
    <span class="sx-slider"><input type="range" id="${id}" min="${min}" max="${max}" step="${paso}" value="${valor}" aria-label="${esc(_t(aria))}">
      <output id="${id}-o">${valor}%</output></span>`;

  // Radio group with roving arrows; `alElegir(valor)` on change.
  function _radios(cont, attr, alElegir) {
    if (!cont) return;
    const btns = Array.from(cont.querySelectorAll('[role="radio"]'));
    const marcar = (x) => btns.forEach((y) => { y.setAttribute('aria-checked', String(y === x)); y.tabIndex = y === x ? 0 : -1; });
    marcar(btns.find((x) => x.getAttribute('aria-checked') === 'true') || btns[0]);
    cont.addEventListener('click', (e) => {
      const x = e.target.closest('[role="radio"]');
      if (x) { marcar(x); alElegir(x.dataset[attr]); }
    });
    cont.addEventListener('keydown', (e) => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const x = btns[(btns.findIndex((y) => y.getAttribute('aria-checked') === 'true') + d + btns.length) % btns.length];
      marcar(x); x.focus(); alElegir(x.dataset[attr]);
    });
  }

  /* ═══ Frame ═══ */
  function _render() {
    const root = _root();
    if (!root) return;
    root.innerHTML = `
      <div class="sx">
        <aside class="sx-side">
          <button class="row sx-back" id="sx-close" type="button" data-tip="${esc(_t('Volver al proyecto'))}" data-tip-kbd="Esc">
            ${FLECHA}<span class="row__title">${esc(_t('Volver'))}</span>
          </button>
          <span class="input-wrap sx-find">
            ${icon('search', 14)}
            <input id="sx-q" class="input input--sm" type="text" placeholder="${esc(_t('Buscar ajuste'))}" autocomplete="off"
                   spellcheck="false" aria-label="${esc(_t('Buscar ajuste'))}">
            <span class="kbd">/</span>
          </span>
          <nav class="sx-nav" id="sx-nav" aria-label="${esc(_t('Secciones'))}">
            ${S.SECCIONES.map(i => `
              <button class="row sx-item" type="button" data-sec="${i.id}"${i.id === _seccion ? ' aria-current="page"' : ''}>
                ${icon(i.icon, 16)}<span class="row__title">${esc(_t(i.label))}</span>
              </button>`).join('')}
          </nav>
          <div class="sx-res" id="sx-res" role="listbox" aria-label="${esc(_t('Resultados'))}" hidden></div>
          <!-- «Jarvis vX.Y.Z · al día»: updater.js paints it and keeps it current. -->
          <div class="sx-ver" id="sx-ver" hidden></div>
        </aside>
        <main class="sx-main" id="sx-scroll">
          <div class="sx-page" id="sx-page">
            <header class="sx-head"><h1 class="sx-title" id="sx-t"></h1><p class="sx-sub" id="sx-sub"></p></header>
            <div class="sx-sheet" id="sx-sheet"></div>
          </div>
        </main>
      </div>`;
    $('#sx-close').addEventListener('click', close);
    root.querySelectorAll('.sx-item').forEach(b => b.addEventListener('click', () => setSeccion(b.dataset.sec)));
    // ↑ ↓ move between sections (roving over the nav rows).
    $('#sx-nav').addEventListener('keydown', (e) => {
      const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      const items = [...root.querySelectorAll('.sx-item')];
      const i = items.indexOf(document.activeElement);
      if (!d || i < 0) return;
      e.preventDefault();
      const x = items[(i + d + items.length) % items.length];
      x.focus(); setSeccion(x.dataset.sec);
    });
    _wireBusqueda();
    const ver = $('#sx-ver');
    if (ver) window.JarvisUpdater?.mostrarVersion?.(ver);
    _renderSeccion();
  }

  function setSeccion(sec) {
    if (!sec || sec === _seccion) return;
    _seccion = sec;
    _root()?.querySelectorAll('.sx-item').forEach(b => b.toggleAttribute('aria-current', false));
    $(`.sx-item[data-sec="${sec}"]`)?.setAttribute('aria-current', 'page');
    _renderSeccion();
  }

  function _desmontar() {
    window.JarvisMemory?.desmontar?.();
    window.JarvisCuentas?.desmontar?.();
    if (window.JarvisControls) window.JarvisControls.onCambio = null;   // nothing paints on removed nodes
  }

  const _PINTAR = {
    apariencia: _apariencia, avisos: _avisos, voz: _voz, atajos: _atajos,
    cuentas: (sh) => window.JarvisCuentas.montar(sh, { proyecto: () => _projectId, visible: () => _abierta }),
    agentes: (sh) => window.JarvisComputadora?.montar?.(sh),
    memoria: (sh) => window.JarvisMemory?.montar?.(sh, { projectId: _projectId }),
  };
  function _renderSeccion() {
    const sheet = $('#sx-sheet');
    if (!sheet) return;
    const meta = S.SECCIONES.find((s) => s.id === _seccion);
    _desmontar();
    $('#sx-t').textContent = _t(meta.label);
    $('#sx-sub').textContent = _t(meta.sub || '');
    $('#sx-scroll').setAttribute('data-sec', _seccion);   // Memoria fills the whole area (its panes scroll)
    sheet.innerHTML = '';
    _PINTAR[_seccion](sheet);
    sheet.classList.remove('sx-in'); void sheet.offsetWidth; sheet.classList.add('sx-in');
    $('#sx-scroll').scrollTop = 0;
  }

  /* ── Search: every SETTING, not every section (ranked like the palette) ── */
  function _wireBusqueda() {
    const input = $('#sx-q'), nav = $('#sx-nav'), res = $('#sx-res');
    const filas = S.buscables(_t);
    const pintar = () => {
      const q = input.value.trim();
      nav.hidden = !!q; res.hidden = !q;
      if (!q) { res.innerHTML = ''; _resSel = -1; return; }
      const hits = (window.JarvisPaletaPure?.rankear(filas, q) || []).slice(0, 10);
      _resSel = hits.length ? 0 : -1;
      res.innerHTML = hits.length ? hits.map((h, i) => `
        <button class="row${h.meta ? ' row--2l' : ''} sx-res-i" type="button" role="option" data-sec="${h.sec}" data-fila="${esc(h.fila || '')}" aria-selected="${i === 0}">
          ${icon(S.SECCIONES.find((s) => s.id === h.sec).icon, 16)}
          <span class="row__text"><span class="row__title">${esc(h.titulo)}</span>${h.meta ? `<span class="row__meta">${esc(h.meta)}</span>` : ''}</span>
        </button>`).join('') : `<p class="sx-res-none">${esc(_t('Nada coincide con «{x}».').replace('{x}', q))}</p>`;
      res.querySelectorAll('.sx-res-i').forEach(b => b.addEventListener('click', () => {
        _saltarA(b.dataset.sec, b.dataset.fila || null);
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

  // Go to a row and flash it. Some rows arrive with their data: look for it a moment.
  function _saltarA(sec, key, intento = 0) {
    setSeccion(sec);
    if (!key) return;
    requestAnimationFrame(() => {
      const el = $(`#sx-sheet [data-key="${CSS.escape(key)}"]`);
      if (!el) { if (intento < 20 && _abierta && _seccion === sec) setTimeout(() => _saltarA(sec, key, intento + 1), 100); return; }
      el.scrollIntoView({ block: el.matches('.sx-grp') ? 'start' : 'center' });
      el.classList.add('sx-hit');
      setTimeout(() => el.classList.remove('sx-hit'), 1400);
    });
  }

  /* ── Open / close ── */
  function open(seccion, fila) {
    const d = seccion ? S.resolver(seccion) : { sec: _seccion, fila: null };
    if (fila) d.fila = fila;
    _seccion = d.sec;
    if (!_abierta) {
      _prevFocus = document.activeElement;
      _abierta = true;
      if (_root()) _root().hidden = false;
      document.addEventListener('keydown', _onKey, true);
    }
    _render();
    if (d.fila) _saltarA(d.sec, d.fila);
    requestAnimationFrame(() => $('.sx-item[aria-current="page"]')?.focus({ preventScroll: true }));
  }

  function close() {
    if (!_abierta) return;
    _abierta = false;
    _desmontar();
    window.JarvisControls?.cancelarCaptura?.();
    const root = _root();
    if (root) { root.hidden = true; root.innerHTML = ''; }
    document.removeEventListener('keydown', _onKey, true);
    _prevFocus?.focus?.();
  }

  function _onKey(e) {
    if (!_abierta) return;
    // Memoria first: it owns Esc while editing and / for its own search.
    if (_seccion === 'memoria' && window.JarvisMemory?.tecla?.(e)) return;
    // Esc belongs to whatever is on top: a dialog, a menu, a key being captured, the
    // search box with text.
    if (e.key === 'Escape' && !document.querySelector('.dialog-scrim, .menu, .popover, .set-keybind.capturando') && !$('#sx-q')?.value) {
      e.preventDefault(); e.stopPropagation(); close();
      return;
    }
    if (e.key === '/' && !/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '')) { e.preventDefault(); $('#sx-q')?.focus(); }
  }

  /* ═══ Apariencia ═══ */
  // Mini window drawn with the colors of the mode it previews (System = half/half).
  const _miniatura = (modo) => {
    const win = (alt) => `<span class="ap-prev-win${alt ? ' ap-prev-alt' : ''}"><i class="ap-prev-side"></i><i class="ap-prev-main"><b></b><b class="w"></b><b></b></i></span>`;
    return `<span class="ap-prev ap-prev--${modo}" aria-hidden="true">${win()}${modo === 'system' ? win(true) : ''}</span>`;
  };

  function _apariencia(b) {
    const T = window.JarvisThemes, E = window.JarvisEscala;
    const ap = T.actual();
    const nombre = (tipo, v) => T.NOMBRES?.[tipo]?.[v] || v;
    const claro = T.modoEfectivo() === 'light';
    b.innerHTML = `
      <section class="sx-grp" data-key="Modo">
        <div class="sx-grp-h"><h3 class="group-title">${esc(_t('Modo'))}</h3></div>
        <div class="ap-modos" id="ap-modos" role="radiogroup" aria-label="${esc(_t('Modo'))}">
          ${T.MODOS.map((m) => `<button type="button" class="ap-modo" role="radio" data-modo="${m}" aria-checked="${m === ap.modo}">
            ${_miniatura(m)}<span class="ap-modo-n">${esc(_t(nombre('modo', m)))}</span></button>`).join('')}
        </div>
      </section>
      ${grupo('',
        fila('Color de acento', '', `<div class="ap-acentos" id="ap-acentos" role="radiogroup" aria-label="${esc(_t('Color de acento'))}">
            ${T.ACENTOS.map((a) => `<button type="button" class="ap-sw" role="radio" data-acento="${a}" aria-checked="${a === ap.acento}"
                aria-label="${esc(_t(nombre('acento', a)))}" data-tip="${esc(_t(nombre('acento', a)))}" style="--sw: var(--swatch-${a})"></button>`).join('')}</div>`) +
        fila('Contraste', 'Textos secundarios y bordes más marcados.', seg('ap-contraste', 'Contraste', T.CONTRASTES.map((c) => [c, nombre('contraste', c)]), ap.contraste)) +
        fila('Tamaño', 'De toda la app, terminales incluidas.', `${slider('ap-esc', E?.MIN ?? 70, E?.MAX ?? 150, E?.PASO ?? 5, E?.actual?.() ?? 100, 'Tamaño')}
          <button class="btn-icon btn-icon--sm" id="ap-esc-reset" type="button" data-tip="${esc(_t('Volver a 100%'))}" aria-label="${esc(_t('Volver a 100%'))}">${icon('undo', 14)}</button>`) +
        fila('Terminales claras', claro ? 'Para programas que ya usan su tema claro.' : 'Solo se nota en modo claro.',
          sw('ap-clara', T.terminalClara?.(), _t('Terminales claras'))) +
        fila('Idioma', '', seg('ap-lang', 'Idioma', [['es', 'Español'], ['en', 'English']], window.JarvisI18n?.lang?.() || 'es', true)))}`;

    _radios($('#ap-modos'), 'modo', (modo) => { T.aplicar({ modo }); _pintarClara(); });
    _radios($('#ap-acentos'), 'acento', (acento) => T.aplicar({ acento }));
    _radios($('#ap-contraste'), 'op', (contraste) => T.aplicar({ contraste }));
    _radios($('#ap-lang'), 'op', (l) => window.JarvisI18n?.setLang?.(l));
    const clara = $('#ap-clara');
    clara.addEventListener('change', () => T.ponerTerminalClara?.(clara.checked));
    const _pintarClara = () => {
      const c = T.modoEfectivo() === 'light';
      clara.disabled = !c;
      $('[data-key="Terminales claras"] .group-row__desc').textContent = _t(c ? 'Para programas que ya usan su tema claro.' : 'Solo se nota en modo claro.');
    };
    _pintarClara();
    // Applied on RELEASE (change): the zoom moves the slider under the pointer.
    const esl = $('#ap-esc'), out = $('#ap-esc-o'), reset = $('#ap-esc-reset');
    const pintarEsc = () => { out.textContent = `${esl.value}%`; reset.disabled = Number(esl.value) === (E?.DEF ?? 100); };
    esl.addEventListener('input', pintarEsc);
    esl.addEventListener('change', () => { pintarEsc(); E?.aplicar?.(esl.value); });
    reset.addEventListener('click', () => { esl.value = String(E?.DEF ?? 100); pintarEsc(); E?.aplicar?.(esl.value); });
    pintarEsc();
  }

  /* ═══ Avisos ═══ */
  function _avisos(b) {
    const snd = window.JarvisSonido;
    const on = snd ? snd.get() : _ls.get('jarvis.sonidoTareas') !== 'off';
    const permiso = () => (typeof Notification === 'undefined' ? 'denied' : Notification.permission);
    b.innerHTML = grupo('',
      fila('Sonido cuando un agente termina', 'También cuando te necesita.', sw('sx-snd', on, _t('Sonido cuando un agente termina'))) +
      fila('Volumen', '', slider('sx-vol', 5, 100, 5, snd?.prefs?.().vol ?? 40, 'Volumen')) +
      fila('Notificaciones del navegador', 'Te avisan aunque estés en otra ventana.', sw('sx-notif', _ls.get('jarvis.notif.os') === '1' && permiso() === 'granted', _t('Notificaciones del navegador'))));
    const sonido = $('#sx-snd'), vol = $('#sx-vol'), notif = $('#sx-notif');
    const desc = $('[data-key="Notificaciones del navegador"] .group-row__desc');
    vol.disabled = !on;
    sonido.addEventListener('change', () => {
      if (snd) snd.set(sonido.checked); else _ls.set('jarvis.sonidoTareas', sonido.checked ? 'on' : 'off');
      vol.disabled = !sonido.checked;
    });
    vol.addEventListener('input', () => { $('#sx-vol-o').textContent = `${vol.value}%`; snd?.setPrefs?.({ vol: vol.value }); });
    vol.addEventListener('change', () => snd?.probar?.('TASK_DONE'));   // heard on release, not on every pixel
    const bloqueadas = () => { desc.textContent = _t('El navegador las tiene bloqueadas: permitilas en el candado de la barra de direcciones.'); };
    if (permiso() === 'denied') bloqueadas();
    notif.addEventListener('change', async () => {
      if (!notif.checked) { _ls.set('jarvis.notif.os', null); return; }
      // the click IS the gesture the browser asks for before showing its prompt
      if (await (window.JarvisNotify?.pedirPermiso?.() ?? false)) { _ls.set('jarvis.notif.os', '1'); return; }
      notif.checked = false; _ls.set('jarvis.notif.os', null); bloqueadas();
    });
  }

  /* ═══ Voz ═══ */
  const _PTT = 'mic-ptt';
  // The «Cambiar» button IS .set-keybind: the capture engine finds it by that class and
  // rewrites its content while it listens.
  const _tecla = (id, chord) => {
    const def = { 'mic-ptt': 'AltLeft', 'quick-terminal': 'Backslash' }[id];
    const cambiada = (window.JarvisControls?.binding?.(id)?.value ?? def) !== def;
    return `<span class="sx-chord">${chord}</span>
      ${cambiada ? `<button class="btn-icon btn-icon--sm set-keybind-reset" data-id="${id}" type="button" data-tip="${esc(_t('Volver a la original'))}" aria-label="${esc(_t('Volver a la original'))}">${icon('undo', 14)}</button>` : ''}
      <button class="btn btn--sm set-keybind" data-id="${id}" type="button">${esc(_t('Cambiar'))}</button>`;
  };
  function _cablearTeclas(b, repintar) {
    b.querySelectorAll('.set-keybind').forEach(x => x.addEventListener('click', () => window.JarvisControls?.capturar?.(x.dataset.id)));
    b.querySelectorAll('.set-keybind-reset').forEach(x => x.addEventListener('click', () => { window.JarvisControls?.reset?.(x.dataset.id); repintar(); }));
  }
  const _kbd = (k) => `<span class="kbd">${esc(_t(k))}</span>`;
  const _etiqueta = (id, def) => window.JarvisControls?.label?.(id) || def;

  function _voz(b) {
    let groq = null;
    const pintar = () => {
      b.innerHTML = grupo('',
        fila('Tecla para hablar', 'Mantenela apretada mientras hablás. Con dos toques queda fija; Esc cancela.', _tecla(_PTT, _kbd(_etiqueta(_PTT, 'Alt')))) +
        fila('Traducir a inglés', 'Hablás en español y tus agentes lo reciben en inglés.', sw('sx-traducir', _ls.get('jarvis.voz.traducir') === '1', _t('Traducir a inglés'))) +
        fila('Enviar al soltar la tecla', 'Sin apretar Enter.', sw('sx-enviar', _ls.get('jarvis.voz.autoenviar') === '1', _t('Enviar al soltar la tecla'))) +
        fila('Transcripción más rápida con Groq', groq ? 'Conectada: tu voz se transcribe en Groq.' : 'Opcional y gratis. Sin esto, tu voz se transcribe en esta computadora.',
          groq === null ? '' : `<button class="btn btn--sm" id="sx-groq" type="button">${esc(_t(groq ? 'Cambiar la clave' : 'Conectar'))}</button>`));
      $('#sx-traducir').addEventListener('change', (e) => _ls.set('jarvis.voz.traducir', e.target.checked ? '1' : '0'));
      $('#sx-enviar').addEventListener('change', (e) => _ls.set('jarvis.voz.autoenviar', e.target.checked ? '1' : '0'));
      $('#sx-groq')?.addEventListener('click', async () => { if (await window.JarvisGroqSetup?.abrir?.()) { groq = true; pintar(); } });
      _cablearTeclas(b, pintar);
    };
    if (window.JarvisControls) window.JarvisControls.onCambio = pintar;
    pintar();
    fetch('/api/voice/setup').then((r) => r.json()).then((d) => { groq = !!d.groq; }).catch(() => { groq = false; })
      .then(() => { if (b.isConnected && _seccion === 'voz' && !b.querySelector('.capturando')) pintar(); });
  }

  /* ═══ Atajos ═══ */
  // The fixed ones live in shell/workspace.js: keep this list in sync.
  const _FIJOS = [
    ['Buscar proyectos, terminales y acciones', 'Ctrl K'],
    ['Ir a un archivo', 'Ctrl Shift P'],
    ['Una terminal en grande, o todas', 'Ctrl Shift F'],
    ['Terminal anterior o siguiente', 'Ctrl Shift ←/→'],
    ['Nuevo proyecto', 'Ctrl T'],
    ['Ir al proyecto 1 a 9', 'Ctrl 1–9'],
    ['Del proyecto al último agente, y volver', 'Ctrl .'],
    ['Hablar con Jarvis', 'Ctrl J'],
    ['Archivos y editor', 'Ctrl E'],
    ['Mostrar u ocultar el panel derecho', 'Ctrl P'],
    ['Mostrar u ocultar la barra lateral', 'Ctrl B'],
    ['Configuración', 'Ctrl ,'],
    ['Cerrar lo que está abierto', 'Esc'],
  ];
  function _atajos(b) {
    const pintar = () => {
      b.innerHTML =
        grupo('Los podés cambiar',
          fila('Hablar', '', _tecla(_PTT, _kbd(_etiqueta(_PTT, 'Alt')))) +
          fila('Nueva terminal', '', _tecla('quick-terminal', _kbd('Ctrl') + _kbd(_etiqueta('quick-terminal', '\\'))))) +
        grupo('Siempre los mismos', _FIJOS.map(([que, k]) =>
          fila(que, '', `<span class="sx-chord">${k.split(' ').map(_kbd).join('')}</span>`, null, 'sx-row-sm')).join(''));
      _cablearTeclas(b, pintar);
    };
    if (window.JarvisControls) window.JarvisControls.onCambio = pintar;
    pintar();
  }

  // Language switch: the page is painted with _t(), so it has to be painted again,
  // keeping the place and the focus. Sections with server-born text re-fetch: wait
  // until the shell told the server the new language (window._idiomaReportado).
  window.addEventListener('jarvis:lang', () => {
    if (!_abierta) return;
    const enIdioma = !!document.activeElement?.closest?.('#ap-lang');
    setTimeout(() => Promise.resolve(window._idiomaReportado).finally(() => {
      if (!_abierta) return;
      const y = $('#sx-scroll')?.scrollTop || 0;
      _render();
      if ($('#sx-scroll')) $('#sx-scroll').scrollTop = y;
      if (enIdioma) $('#ap-lang [aria-checked="true"]')?.focus({ preventScroll: true });
    }), 0);
  });

  window.JarvisSettings = {
    init(projectId) { _projectId = projectId; },
    onProjectChanged(projectId) { _projectId = projectId; if (_abierta) _renderSeccion(); },
    open, close,
    isOpen: () => _abierta,
    // Paint the open section again (WS cuenta_agregada / cuentas_update).
    refrescar(seccion) { if (_abierta && (!seccion || S.resolver(seccion).sec === _seccion)) _renderSeccion(); },
    onCuentaAgregada(data) { window.JarvisCuentas?.onCuentaAgregada?.(data); },
    piezas: { grupo, fila, sw },     // the row builders, for the sections that live in their own file
  };
})();
