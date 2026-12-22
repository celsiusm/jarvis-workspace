// JARVIS — window.JarvisSettings: «Ajustes», a view under the title bar (pagina.js): its
// pages on the left, one of them in the middle. General · Avisos y voz · Atajos are here;
// Cuentas y modelos (cuentas.js + modelos.js) and Agentes (computadora.js) have their own
// file. What exists, where old links land and what the search finds: secciones.js (pure).
// Every row is a name and its control (`piezas`) with a data-key the search can jump to.
// API: { init, onProjectChanged, open(page?, row?), close, isOpen, refrescar(page?),
// onCuentaAgregada, piezas }.
(() => {
  'use strict';

  const S = window.JarvisSettingsSecciones;
  let _projectId = null;
  let _vista = null;                    // the open view (JarvisPagina), or null
  let _seccion = S.SECCIONES[0].id;

  const esc = window.JarvisMarkdown.escapar;
  const _t = (s) => window.JarvisI18n?.t?.(s) ?? s;
  const $ = (s) => _vista?.el.querySelector(s) || null;
  const _ls = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* no storage */ } },
  };

  /* ═══ Building blocks ═══ */
  const grupo = (titulo, filas, o = {}) => (filas ? `<section class="sx-grp${o.denso ? ' sx-denso' : ''}"${o.key ? ` data-key="${esc(o.key)}"` : ''}>
      ${titulo ? `<h2 class="group-title">${esc(_t(titulo))}</h2>` : ''}<div class="group">${filas}</div></section>` : '');
  // A row: its name (+ one line that says what the name doesn't) and its control.
  const fila = (label, desc, control, o = {}) => `<div class="group-row" data-key="${esc(o.key || label)}">
      <div class="group-row__text"><span class="group-row__label">${esc(_t(label))}</span>${desc ? `<span class="group-row__desc">${esc(_t(desc))}</span>` : ''}</div>
      ${control ? `<div class="group-row__control">${control}</div>` : ''}</div>`;
  const sw = (id, on, label) =>
    `<input type="checkbox" class="switch" role="switch" id="${id}" ${on ? 'checked' : ''} aria-label="${esc(_t(label))}">`;
  // `opciones`: [[value, text, html before it?]]. `nativo`: the texts are names, not to be translated.
  const seg = (id, aria, opciones, actual, nativo) => `<div class="seg" id="${id}" role="radiogroup" aria-label="${esc(_t(aria))}"${nativo ? ' data-i18n-skip' : ''}>
      ${opciones.map(([v, l, antes = '']) => `<button type="button" role="radio" data-op="${esc(v)}" aria-checked="${v === actual}">${antes}${esc(nativo ? l : _t(l))}</button>`).join('')}</div>`;

  // Radio group: arrows move and choose; `alElegir(value)` on change.
  function radios(cont, alElegir) {
    if (!cont) return;
    const btns = [...cont.querySelectorAll('[role="radio"]')];
    const marcar = (x) => btns.forEach((y) => { y.setAttribute('aria-checked', String(y === x)); y.tabIndex = y === x ? 0 : -1; });
    marcar(btns.find((x) => x.getAttribute('aria-checked') === 'true') || btns[0]);
    const elegir = (x) => { if (x.getAttribute('aria-checked') !== 'true') { marcar(x); alElegir(x.dataset.op); } };
    cont.addEventListener('click', (e) => { const x = e.target.closest('[role="radio"]'); if (x) elegir(x); });
    cont.addEventListener('keydown', (e) => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const x = btns[(btns.indexOf(e.target.closest('[role="radio"]')) + d + btns.length) % btns.length];
      x.focus(); elegir(x);
    });
  }

  /* ═══ The view ═══ */
  function open(pagina, fila) {
    const d = pagina ? S.resolver(pagina) : { sec: _seccion, fila: null };
    _seccion = d.sec;
    if (!_vista) {
      _vista = window.JarvisPagina.abrir({ id: 'ajustes', nombre: 'Ajustes', tecla: _tecla, alCerrar: () => { _vista = null; _desmontar(); window.JarvisControls?.cancelarCaptura?.(); } });
    }
    _marco();
    if (fila || d.fila) _saltarA(d.sec, fila || d.fila);
    $('.sx-item[aria-current="page"]')?.focus({ preventScroll: true });
  }
  const close = () => _vista?.cerrar();

  function _marco() {
    _vista.lista.innerHTML = `
      <span class="input-wrap">${icon('search', 14)}<input id="sx-q" class="input input--sm" type="text" placeholder="${esc(_t('Buscar ajuste'))}"
        autocomplete="off" spellcheck="false" aria-label="${esc(_t('Buscar ajuste'))}"></span>
      <nav class="sx-nav" id="sx-nav" aria-label="${esc(_t('Ajustes'))}">${S.SECCIONES.map((s) => `
        <button class="row sx-item" type="button" data-sec="${s.id}">${icon(s.icon, 16)}<span class="row__title">${esc(_t(s.label))}</span></button>`).join('')}</nav>
      <div class="sx-nav" id="sx-res" role="listbox" aria-label="${esc(_t('Resultados'))}" hidden></div>
      <div class="sx-ver" id="sx-ver" hidden></div>`;
    const nav = $('#sx-nav');
    nav.addEventListener('click', (e) => { const b = e.target.closest('.sx-item'); if (b) _ir(b.dataset.sec); });
    nav.addEventListener('keydown', (e) => {
      const d = { ArrowDown: 1, ArrowUp: -1 }[e.key], items = [...nav.children], i = items.indexOf(document.activeElement);
      if (!d || i < 0) return;
      e.preventDefault();
      const x = items[(i + d + items.length) % items.length];
      x.focus(); _ir(x.dataset.sec);
    });
    _buscador();
    window.JarvisUpdater?.mostrarVersion?.($('#sx-ver'));      // «Jarvis v1.7 · Buscar actualizaciones»
    _pintar();
  }

  function _ir(sec) { if (sec !== _seccion) { _seccion = sec; _pintar(); } }

  function _desmontar() {
    window.JarvisCuentas?.desmontar?.();
    if (window.JarvisControls) window.JarvisControls.onCambio = null;     // nothing paints on removed nodes
  }

  const _PINTAR = {
    general: _general, avisos: _avisos, atajos: _atajos,
    cuentas: (h) => window.JarvisCuentas.montar(h, { proyecto: () => _projectId, visible: () => !!_vista }),
    agentes: (h) => window.JarvisComputadora.montar(h),
  };
  function _pintar() {
    _desmontar();
    for (const b of _vista.el.querySelectorAll('.sx-item')) b.toggleAttribute('aria-current', false);
    $(`.sx-item[data-sec="${_seccion}"]`).setAttribute('aria-current', 'page');
    _vista.hoja.innerHTML = `<div class="sx-hoja"><h1 class="sx-t">${esc(_t(S.SECCIONES.find((s) => s.id === _seccion).label))}</h1><div class="sx-cuerpo"></div></div>`;
    _vista.hoja.scrollTop = 0;
    _PINTAR[_seccion]($('.sx-cuerpo'));
  }

  // The search finds settings, not pages; ↑ ↓ Enter go to one.
  function _buscador() {
    const q = $('#sx-q'), nav = $('#sx-nav'), res = $('#sx-res'), filas = S.buscables(_t);
    let hits = [], sel = 0;
    const pintar = () => {
      const x = q.value.trim();
      nav.hidden = !!x; res.hidden = !x;
      hits = S.filtrar(filas, x); sel = 0;
      res.innerHTML = !x ? '' : hits.map((h, i) => `<button class="row" type="button" role="option" data-i="${i}" aria-selected="${i === 0}">
          <span class="row__title">${esc(h.titulo)}</span>${h.meta ? `<span class="row__meta">${esc(h.meta)}</span>` : ''}</button>`).join('')
        || `<p class="sx-nada">${esc(_t('Nada coincide con «{x}».').replace('{x}', () => x))}</p>`;
    };
    const ir = (h) => { q.value = ''; pintar(); _saltarA(h.sec, h.fila); };
    q.addEventListener('input', pintar);
    q.addEventListener('keydown', (e) => {
      const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (d && hits.length) {
        e.preventDefault();
        sel = (sel + d + hits.length) % hits.length;
        [...res.children].forEach((b, i) => { b.setAttribute('aria-selected', String(i === sel)); if (i === sel) b.scrollIntoView({ block: 'nearest' }); });
      } else if (e.key === 'Enter' && hits.length) { e.preventDefault(); ir(hits[sel]); }
    });
    res.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) ir(hits[+b.dataset.i]); });
  }

  // Go to a row and tint it for a moment. Some rows arrive with their data: wait for them.
  function _saltarA(sec, key, intento = 0) {
    _ir(sec);
    if (!key) return;
    const el = $(`.sx-cuerpo [data-key="${CSS.escape(key)}"]`);
    if (!el) { if (intento < 20) setTimeout(() => { if (_vista && _seccion === sec) _saltarA(sec, key, intento + 1); }, 100); return; }
    el.scrollIntoView({ block: 'center' });
    el.classList.add('sx-aca');
    setTimeout(() => el.classList.remove('sx-aca'), 1400);
  }

  function _tecla(e) {
    const q = $('#sx-q');
    if (e.key === 'Escape' && q?.value) { q.value = ''; q.dispatchEvent(new Event('input')); return true; }
    if (e.key === ',' && (e.ctrlKey || e.metaKey)) { close(); return true; }
    if (e.key === '/' && !/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '')) { q?.focus(); return true; }
    return false;
  }

  /* ═══ General ═══ */
  const K_VISTA = 'jarvis.vista.nueva';       // 'terminal' (default) | 'chat': how a new terminal opens
  function _general(h) {
    const T = window.JarvisThemes, E = window.JarvisEscala, ap = T.actual();
    const nombre = (tipo, v) => T.NOMBRES[tipo][v];
    const muestra = (a) => `<span class="sx-muestra" style="background: var(--swatch-${a})"></span>`;
    h.innerHTML = grupo('',
      fila('Idioma', '', seg('sx-idioma', 'Idioma', [['es', 'Español'], ['en', 'English']], window.JarvisI18n?.lang?.() || 'es', true)) +
      fila('Cómo preferís trabajar', 'Con qué se abre una terminal nueva. Cada una se cambia cuando quieras.',
        seg('sx-vista', 'Cómo preferís trabajar', [['terminal', 'Terminal'], ['chat', 'Chat']], _ls.get(K_VISTA) === 'chat' ? 'chat' : 'terminal'))) +
    grupo('Apariencia',
      fila('Modo', '', seg('sx-modo', 'Modo', T.MODOS.map((m) => [m, nombre('modo', m)]), ap.modo)) +
      fila('Terminales claras', 'Solo si tu IA usa su tema claro: con el oscuro, parte del texto no se ve.', sw('sx-clara', T.terminalClara(), 'Terminales claras')) +
      fila('Color', '', seg('sx-color', 'Color', T.ACENTOS.map((a) => [a, nombre('acento', a), muestra(a)]), ap.acento)) +
      fila('Más contraste', '', sw('sx-contraste', ap.contraste === 'high', 'Más contraste')) +
      fila('Tamaño', 'De toda la app, terminales incluidas.', `<span class="sx-paso">
        <button class="btn-icon" type="button" data-paso="-1" aria-label="${esc(_t('Más chico'))}" data-tip="${esc(_t('Más chico'))}">${MENOS}</button>
        <output id="sx-tam"></output>
        <button class="btn-icon" type="button" data-paso="1" aria-label="${esc(_t('Más grande'))}" data-tip="${esc(_t('Más grande'))}">${icon('plus', 16)}</button></span>`));

    radios($('#sx-idioma'), (l) => window.JarvisI18n?.setLang?.(l));
    radios($('#sx-vista'), (v) => { _ls.set(K_VISTA, v === 'chat' ? v : null); window.dispatchEvent(new CustomEvent('jw-vista-nueva', { detail: v })); });
    // Light terminals only mean something while the app is light.
    const clara = () => { $('[data-key="Terminales claras"]').hidden = T.modoEfectivo() !== 'light'; };
    radios($('#sx-modo'), (modo) => { T.aplicar({ modo }); clara(); });
    radios($('#sx-color'), (acento) => T.aplicar({ acento }));
    $('#sx-clara').addEventListener('change', (e) => T.ponerTerminalClara(e.target.checked));
    $('#sx-contraste').addEventListener('change', (e) => T.aplicar({ contraste: e.target.checked ? 'high' : 'std' }));
    clara();
    const tam = () => {
      const v = E.actual();
      $('#sx-tam').textContent = `${v}%`;
      $('[data-paso="-1"]').disabled = v <= E.MIN;
      $('[data-paso="1"]').disabled = v >= E.MAX;
    };
    h.querySelector('.sx-paso').addEventListener('click', (e) => {
      const b = e.target.closest('[data-paso]');
      if (b) { E.aplicar(E.actual() + b.dataset.paso * 10); tam(); }
    });
    tam();
  }
  const MENOS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>';

  /* ═══ Avisos y voz ═══ */
  const K_NOTIF = 'jarvis.notif.os', K_TECLA = 'jarvis.voz.tecla';
  const BLOQUEADAS = 'El navegador las tiene bloqueadas. Permitilas en el candado de la barra de direcciones.';
  function _avisos(h) {
    let voz = null;                                      // GET /api/voice/setup
    const permiso = () => (typeof Notification === 'undefined' ? 'denied' : Notification.permission);
    // Whoever already dictated keeps the key on until they turn it off (voz.js).
    const dicta = () => { const v = _ls.get(K_TECLA); return v === '1' || (v === null && !!voz?.lista); };
    const pintar = () => {
      const on = dicta(), tecla = window.JarvisControls?.label?.('mic-ptt') || 'Alt';
      h.innerHTML = grupo('Avisos',
        fila('Sonido', 'Cuando una terminal termina o te necesita.', sw('sx-snd', window.JarvisSonido?.get?.(), 'Sonido')) +
        fila('Notificaciones del navegador', permiso() === 'denied' ? BLOQUEADAS : 'Lo mismo, mientras mirás otra ventana.',
          sw('sx-notif', _ls.get(K_NOTIF) === '1' && permiso() === 'granted', 'Notificaciones del navegador'))) +
      grupo('Voz',
        fila('Dictar con la voz', _t('Mantené {k} apretada y hablá: se escribe donde apunta el mouse. La tecla se cambia en Atajos.').replace('{k}', () => tecla),
          sw('sx-dictar', on, 'Dictar con la voz')) +
        (on && voz ? _quien(voz) : ''));
      $('#sx-snd').addEventListener('change', (e) => window.JarvisSonido?.set(e.target.checked));
      $('#sx-notif').addEventListener('change', async (e) => {
        // the click IS the gesture the browser asks for before showing its own question
        const ok = e.target.checked && await (window.JarvisNotify?.pedirPermiso?.() ?? false);
        _ls.set(K_NOTIF, ok ? '1' : null);
        if (e.target.checked && !ok) pintar();
      });
      $('#sx-dictar').addEventListener('change', (e) => { _ls.set(K_TECLA, e.target.checked ? '1' : '0'); pintar(); $('#sx-dictar').focus(); });
      radios($('#sx-quien'), async (v) => { if (v === 'groq' && !voz.clave_groq) await window.JarvisGroqSetup.abrir(); else await _motor(v); cargar(); });
      $('#sx-bajar')?.addEventListener('click', async (e) => {
        e.currentTarget.setAttribute('aria-busy', 'true');
        await _pedir('/api/voice/local'); cargar();
      });
      $('#sx-clave')?.addEventListener('click', async () => { if (await window.JarvisGroqSetup.abrir()) cargar(); });
    };
    const _motor = (v) => _pedir('/api/voice/motor', { motor: v });
    async function _pedir(url, body) {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).catch(() => null);
      if (!r?.ok) window.toast?.((await r?.json().catch(() => null))?.detail || _t('No se pudo guardar. Probá de nuevo.'), 'error', 9000);
    }
    async function cargar() {
      try { voz = await (await fetch('/api/voice/setup')).json(); } catch { voz = null; }
      if (h.isConnected && _seccion === 'avisos') pintar();
    }
    pintar();
    cargar();
  }
  // Which engine turns the voice into text, and what it still needs.
  function _quien(v) {
    const groq = !!v.groq;
    const estado = groq ? 'Tu voz va a los servidores de Groq: es gratis y más rápido.'
      : v.local === 'listo' ? 'Tu voz no sale de esta computadora.'
      : v.local === 'descargando' ? 'Bajando el motor de voz. Te aviso cuando esté.'
      : v.local === 'sin_modelo' ? 'Falta bajar el motor de voz: 640 MB, una sola vez. Después anda sin internet.'
      : 'El motor de voz de esta computadora no está instalado. Groq es gratis y no necesita nada más.';
    return fila('Quién transcribe', estado,
      (groq ? `<button class="btn btn--ghost btn--sm" id="sx-clave" type="button">${esc(_t('Cambiar la clave'))}</button>` : '') +
      (!groq && v.local === 'sin_modelo' ? `<button class="btn" id="sx-bajar" type="button">${esc(_t('Bajar'))}</button>` : '') +
      seg('sx-quien', 'Quién transcribe', [['local', 'Esta computadora'], ['groq', 'Groq']], groq ? 'groq' : 'local'));
  }

  /* ═══ Atajos ═══ */
  // The list is the table that runs them (shell/teclas.js). The voice key is only here.
  const _COPIAR = [{ que: 'Copiar lo seleccionado en la terminal', kbd: 'Ctrl Shift C' }, { que: 'Pegar', kbd: 'Ctrl Shift V' }];
  const _FABRICA = { 'mic-ptt': 'AltLeft', 'quick-terminal': 'Backslash' };
  const _teclas = (k) => `<span class="kbd">${esc(k.split(' ').map(_t).join(' '))}</span>`;
  function _atajos(h) {
    // `.set-keybind[data-id]` is what the capture (shell/controles.js) looks for and rewrites.
    const propia = (id, kbd) => `${_teclas(kbd)}
      ${(window.JarvisControls?.binding?.(id)?.value ?? _FABRICA[id]) !== _FABRICA[id]
        ? `<button class="btn btn--ghost btn--sm set-keybind-reset" data-id="${id}" type="button">${esc(_t('Volver a la original'))}</button>` : ''}
      <button class="btn btn--sm set-keybind" data-id="${id}" type="button">${esc(_t('Cambiar'))}</button>`;
    const pintar = () => {
      // ⌘ on a Mac; the ones to copy and paste are Ctrl there too (terminal.js)
      const lista = window.JarvisTeclas.lista().map((a) => ({ ...a, kbd: window.ui.kbd(a.kbd) })), fijas = lista.filter((a) => !a.control).concat(_COPIAR);
      h.innerHTML = grupo('Los que podés cambiar', lista.filter((a) => a.control).map((a) => fila(a.que, '', propia(a.control, a.kbd))).join('') +
          fila('Dictar', _ls.get(K_TECLA) === '1' ? 'Mantenela apretada mientras hablás. Dos toques la dejan fija y Esc cancela.' : 'Se prende en Avisos y voz.',
            propia('mic-ptt', window.JarvisControls.label('mic-ptt')))) +
        grupo('Los demás', fijas.map((a) => fila(a.que, '', _teclas(a.kbd))).join(''), { denso: true });
      h.querySelectorAll('.set-keybind').forEach((b) => b.addEventListener('click', () => window.JarvisControls?.capturar?.(b.dataset.id)));
      h.querySelectorAll('.set-keybind-reset').forEach((b) => b.addEventListener('click', () => { window.JarvisControls?.reset?.(b.dataset.id); pintar(); }));
    };
    if (window.JarvisControls) window.JarvisControls.onCambio = pintar;
    pintar();
  }

  // The page is painted with _t(): a language change paints it again, once the server knows
  // the new one (some rows are born there), keeping the place and the focus.
  window.addEventListener('jarvis:lang', () => setTimeout(() => Promise.resolve(window._idiomaReportado).finally(() => {
    if (!_vista) return;
    const enIdioma = !!document.activeElement?.closest?.('#sx-idioma'), y = _vista.hoja.scrollTop;
    _marco();
    _vista.hoja.scrollTop = y;
    if (enIdioma) $('#sx-idioma [aria-checked="true"]')?.focus({ preventScroll: true });
  }), 0));

  window.JarvisSettings = {
    init(projectId) { _projectId = projectId; },
    onProjectChanged(projectId) { _projectId = projectId; },
    open, close,
    isOpen: () => !!_vista,
    // Paint the open page again (live events: an account arrived, the voice engine is ready).
    refrescar(pagina) { if (_vista && (!pagina || S.resolver(pagina).sec === _seccion)) _pintar(); },
    onCuentaAgregada(data) { window.JarvisCuentas?.onCuentaAgregada?.(data); },
    piezas: { grupo, fila, sw, seg, radios },
  };
})();
