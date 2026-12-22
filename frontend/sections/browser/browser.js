'use strict';
// JARVIS — «Navegador» (dock tab): one page at a time, with tabs only when there are
// two or more. The page runs in a Chromium on the server (core/remote_browser.py,
// WS /ws/browser/{sid}: frames in, input out), so any site loads.
//
// Its start page is the project: what is running (one click opens it) or the button
// that runs it. A page that doesn't open says why and what to do. «Mandar al agente»
// pastes a screenshot + the address + the console errors into a terminal's prompt,
// without sending. The running servers come from sections/servicios (`jw-servicios`).
//
// window.WebPreview = { init, setUrl, getUrl, openTab, abrirLink, refresh,
//   refrescarSiExiste, activarSiExiste, openExternal, onProjectChanged, _pure }

(function (root) {
  // ── Pure ───────────────────────────────────────────────────────────
  const _LOOPBACK = ['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]'];
  /** What someone types → http(s) URL, or null. `5173` = localhost:5173. */
  function normalizarUrl(input) {
    const s = String(input == null ? '' : input).trim();
    if (!s || s.startsWith('/')) return null;
    const m = /^([a-z][a-z0-9+.-]*):(\/\/)?(.*)$/i.exec(s);
    let url;
    if (m && (m[2] || !/^\d+(\/|$)/.test(m[3]))) {            // a scheme, not host:port
      if (!/^https?$/i.test(m[1]) || !m[2]) return null;
      url = s;
    } else url = /^\d+$/.test(s) ? `http://localhost:${s}` : `http://${s}`;
    return url.replace(/^(\w+:\/\/)(127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?=[:/]|$)/i, '$1localhost');
  }
  /** The address field: an address, or words to search. */
  function interpretarEntrada(valor) {
    const s = String(valor == null ? '' : valor).trim();
    if (!s) return null;
    if (/^https?:\/\//i.test(s) || (!/\s/.test(s) && /^localhost|^\d{2,5}$|^[\w-]+(\.[\w-]+)+([:/?#]|$)|:\d+/.test(s))) return normalizarUrl(s);
    return `https://www.google.com/search?q=${encodeURIComponent(s)}`;
  }
  /** A link clicked in a terminal: only local servers open here (and never Jarvis
   *  itself); anything else goes to the person's own browser → null. */
  function linkAlPreview(uri, jarvisOrigin) {
    let u, j = null;
    try { u = new URL(String(uri)); } catch { return null; }
    if (!/^https?:$/.test(u.protocol) || !_LOOPBACK.includes(u.hostname.toLowerCase())) return null;
    u.hostname = 'localhost';
    const puerto = (x) => x.port || (x.protocol === 'https:' ? '443' : '80');
    try { j = new URL(jarvisOrigin); } catch { /* unknown origin */ }
    return j && puerto(j) === puerto(u) ? null : u.toString();
  }
  /** The address as it is shown: no http://, no lone slash at the end. */
  function urlCorta(url) { return String(url || '').replace(/^http:\/\//i, '').replace(/^([^/]+)\/$/, '$1'); }
  function hostDe(url) { try { return new URL(url).host.replace(/^www\./, ''); } catch { return ''; } }
  const mismoSitio = (a, b) => !!hostDe(a) && hostDe(normalizarUrl(a)) === hostDe(normalizarUrl(b));

  const MEDIDAS = { ajustar: null, escritorio: [1280, 800], tablet: [768, 1024], celular: [390, 844] };
  const medidaValida = (m) => (Object.prototype.hasOwnProperty.call(MEDIDAS, m) ? m : 'ajustar');
  /** Size of the page and how much it shrinks to fit the panel. */
  function medidaPagina(medida, panelW, panelH, margen = 12) {
    const d = MEDIDAS[medidaValida(medida)];
    if (!d) return { w: Math.max(240, Math.round(panelW)), h: Math.max(160, Math.round(panelH)), escala: 1 };
    const escala = Math.min(1, (panelW - margen * 2) / d[0], (panelH - margen * 2) / d[1]);
    return { w: d[0], h: d[1], escala: Math.max(0.1, escala) };
  }

  /** What to say, and offer, when a page doesn't open. `acc`: reintentar · ejecutar ·
   *  externo · instalar · direccion (the first one is the primary button). */
  function explicarError(codigo, url, t) {
    const tr = t || ((s) => s), h = hostDe(url) || String(url || '');
    const f = (s) => tr(s).replace('{h}', () => h);
    const E = {
      nadie: ['No hay nada corriendo en {h}', 'Ejecutá el proyecto y la página se abre sola.', ['ejecutar', 'reintentar']],
      ajeno: ['{h} no es de tus proyectos', 'Por seguridad, acá se abren solo los servidores de tus proyectos.', ['externo']],
      no_existe: ['No se encontró {h}', 'Revisá que la dirección esté bien escrita.', ['direccion', 'reintentar']],
      sin_red: ['No hay conexión a internet', 'Lo que corre en tu computadora se abre igual.', ['reintentar']],
      certificado: ['El certificado de {h} no es válido', 'Si confiás en el sitio, abrilo en tu navegador.', ['externo', 'reintentar']],
      tiempo: ['{h} tarda demasiado en responder', 'Puede estar arrancando todavía o caído.', ['reintentar', 'externo']],
      cortada: ['{h} cortó la conexión', 'Suele pasar mientras el servidor se reinicia.', ['reintentar', 'externo']],
      no_permitida: ['Esta dirección no se puede abrir acá', 'Es parte de tu red privada. Abrila en tu navegador.', ['externo']],
      lleno: ['Hay demasiadas páginas abiertas', 'Cerrá alguna pestaña y volvé a intentar.', ['reintentar']],
      sin_chromium: ['Falta instalar el navegador', 'Jarvis usa su propio Chromium. Se descarga una sola vez.', ['instalar', 'reintentar']],
      desconectado: ['Se cortó la conexión con el navegador', '', ['reintentar']],
    };
    const [titulo, texto, acc] = E[codigo] || ['No se pudo abrir {h}', '', ['reintentar', 'externo']];
    return { titulo: f(titulo), texto: texto && f(texto), acciones: acc };
  }

  /** The line pasted next to the screenshot. */
  function textoParaAgente({ url, ancho, alto, errores }, t) {
    const tr = t || ((s) => s);
    const es = (errores || []).slice(0, 5).map((e) => String(e).replace(/\s+/g, ' ').trim()).filter(Boolean);
    return tr('Así se ve {u} ({w}×{a}).').replace('{u}', () => url).replace('{w}', ancho).replace('{a}', alto)
      + (es.length ? ` ${tr('Errores en la consola:')} ${es.join(' | ')}` : '') + ' ';
  }

  /** Under the address field: the project's servers, then pages you opened. */
  function sugerencias(texto, servidores, recientes, max = 6) {
    const q = String(texto || '').trim().toLowerCase().replace(/^https?:\/\//, '');
    const vistos = new Set(), out = [];
    const sumar = (tipo, url, titulo) => {
      const c = urlCorta(url);
      if (!c || vistos.has(c) || (q && !(`${c} ${titulo || ''}`.toLowerCase().includes(q)))) return;
      vistos.add(c); out.push({ tipo, url, titulo: titulo || '' });
    };
    (servidores || []).forEach((s) => sumar('servidor', s.url, s.nombre));
    (recientes || []).forEach((u) => sumar('reciente', u));
    return out.slice(0, max);
  }

  const _pure = { normalizarUrl, interpretarEntrada, linkAlPreview, urlCorta, hostDe, mismoSitio, MEDIDAS, medidaValida, medidaPagina,
    explicarError, textoParaAgente, sugerencias };
  root.WebPreview = { _pure };
  if (typeof module !== 'undefined' && module.exports) module.exports = _pure;
  if (typeof document === 'undefined') return;

  // ── State ──────────────────────────────────────────────────────────
  const MAX_TABS = 5;                    // each one is a live page on the server
  const LS_MEDIDA = 'jarvis.browser.medida', LS_RECIENTES = 'jarvis.browser.recientes';
  const t = (s) => (root.JarvisI18n?.t ? root.JarvisI18n.t(s) : s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (n, s = 14) => root.icon(n, s);
  const svg = (d, s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IC_MEDIDA = { ajustar: ic('monitor'), escritorio: ic('monitor'),
    tablet: svg('<rect x="5" y="2.5" width="14" height="19" rx="2"/><path d="M11 18.5h2"/>'), celular: ic('phone') };
  const NOMBRE_MEDIDA = { ajustar: 'Ajustar al panel', escritorio: 'Escritorio', tablet: 'Tablet', celular: 'Celular' };
  const S = () => root.JarvisServicios;
  const _corriendo = () => (S()?.lista?.() || []).filter((s) => s.url && s.estado === 'corriendo');

  let _cont = null, _cuerpo = null, _input = null, _pid = null, _pendiente = null;
  let _tabs = [], _activaId = null, _sigId = 1, _medida = 'ajustar';
  let _visible = false, _tResize = 0, _sug = null, _alCorrer = false;
  const _activa = () => _tabs.find((x) => x.id === _activaId) || null;
  const $ = (s) => _cont && _cont.querySelector(s);

  function init(el) {
    if (_cont) return;
    _cont = el || document.getElementById('jw-pane-preview');
    if (!_cont) return;
    try { _medida = medidaValida(localStorage.getItem(LS_MEDIDA)); } catch { /* no storage */ }
    _montar();
    _nuevaTab();
    root.addEventListener('jarvis:lang', () => { const a = _input.value; _montar(); _tabs.forEach((x) => _cuerpo.appendChild(x.el)); _tabs.forEach(_pintarPagina); _pintar(); _input.value = a; });
    root.addEventListener('jw-servicios', _alCambiarServicios);
    if (_pendiente) { const u = _pendiente; _pendiente = null; setUrl(u); }
  }

  function _montar() {
    const b = (id, icono, tip, extra = '') => `<button class="btn-icon btn-icon--sm" id="${id}" type="button" aria-label="${esc(t(tip))}" data-tip="${esc(t(tip))}"${extra}>${icono}</button>`;
    _cont.innerHTML = `
      <div class="br" data-i18n-skip>
        <div class="br-tabs" id="br-tabs" role="tablist" aria-label="${esc(t('Pestañas'))}" hidden></div>
        <div class="br-barra">
          ${b('br-atras', svg('<path d="m14.5 6-6 6 6 6"/>'), 'Atrás')}
          ${b('br-adelante', svg('<path d="m9.5 6 6 6-6 6"/>'), 'Adelante')}
          ${b('br-recargar', ic('refresh'), 'Recargar')}
          <input class="input input--sm br-url" id="br-url" type="text" spellcheck="false" autocomplete="off"
                 placeholder="${esc(t('Dirección o búsqueda'))}" aria-label="${esc(t('Dirección'))}">
          ${b('br-agente', `${ic('send')}<span class="dot dot--err" id="br-errores" hidden></span>`, 'Mandar al agente')}
          ${b('br-medida', IC_MEDIDA[_medida], 'Tamaño de pantalla', ' aria-haspopup="menu"')}
          ${b('br-externo', ic('external-link'), 'Abrir en tu navegador')}
          ${b('br-mas', ic('dots-h'), 'Más acciones', ' aria-haspopup="menu"')}
        </div>
        <div class="br-cuerpo" id="br-cuerpo"></div>
      </div>`;
    _cuerpo = $('#br-cuerpo'); _input = $('#br-url');
    $('#br-atras').addEventListener('click', () => _enviar(_activa(), { t: 'back' }));
    $('#br-adelante').addEventListener('click', () => _enviar(_activa(), { t: 'fwd' }));
    $('#br-recargar').addEventListener('click', refresh);
    $('#br-agente').addEventListener('click', (e) => _menuAgente(e.currentTarget, e.detail === 0));
    $('#br-medida').addEventListener('click', (e) => root.ui.menu(e.currentTarget, Object.keys(MEDIDAS).map((m) => ({
      label: t(NOMBRE_MEDIDA[m]), hint: MEDIDAS[m] ? MEDIDAS[m].join(' × ') : '', checked: m === _medida, onSelect: () => _elegirMedida(m),
    })), { lado: 'bottom', alinear: 'end', teclado: e.detail === 0 }));
    $('#br-externo').addEventListener('click', openExternal);
    $('#br-mas').addEventListener('click', (e) => {
      const url = getUrl();
      root.ui.menu(e.currentTarget, [
        { label: t('Nueva pestaña'), icon: 'plus', disabled: _tabs.length >= MAX_TABS, onSelect: () => openTab() },
        { label: t('Abrir en tu navegador'), icon: 'external-link', disabled: !url, onSelect: openExternal },
        { label: t('Copiar dirección'), icon: 'copy', disabled: !url, onSelect: () => navigator.clipboard?.writeText(url).then(() => root.toast?.(t('Copiado'), 'success', 1400), () => {}) },
      ], { lado: 'bottom', alinear: 'end', teclado: e.detail === 0 });
    });
    _input.addEventListener('keydown', _teclaDireccion);
    _input.addEventListener('input', () => _sugerir(_input.value));
    _input.addEventListener('focus', () => { _input.value = _activa()?.url || ''; _input.select(); _sugerir(''); });
    _input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== _input) { _cerrarSug(); _pintarBarra(); } }, 120));
    const tabs = $('#br-tabs');
    tabs.addEventListener('click', (e) => {
      if (e.target.closest('[data-nueva]')) { openTab(); return; }
      const x = e.target.closest('.br-tab');
      if (!x) return;
      if (e.target.closest('[data-cerrar]')) _cerrarTab(+x.dataset.id); else _activar(+x.dataset.id);
    });
    tabs.addEventListener('auxclick', (e) => { const x = e.button === 1 && e.target.closest('.br-tab'); if (x) _cerrarTab(+x.dataset.id); });
    // Size of the panel → size of the page; a panel nobody sees doesn't stream.
    new ResizeObserver(() => {
      const v = _cuerpo.clientWidth > 0;
      if (v !== _visible) { _visible = v; _tabs.forEach(_pausar); }
      if (v) { clearTimeout(_tResize); _encuadrar(_activa()); _tResize = setTimeout(_avisarMedida, 180); }
    }).observe(_cuerpo);
  }

  // ── Tabs ───────────────────────────────────────────────────────────
  function _nuevaTab() {
    const tab = { id: _sigId++, url: null, titulo: '', ws: null, listo: false, cargando: false, error: null, consola: 0, atras: false, adelante: false };
    const el = tab.el = document.createElement('div');
    el.className = 'br-pagina';
    el.tabIndex = 0;
    el.innerHTML = '<div class="br-marco"><img class="br-img" alt="" draggable="false"></div><div class="br-panel"></div>';
    tab.img = el.querySelector('.br-img');
    tab.marco = el.querySelector('.br-marco');
    tab.panel = el.querySelector('.br-panel');
    const raton = (a) => (e) => {
      if (a === 'down') el.focus({ preventScroll: true });
      const r = tab.img.getBoundingClientRect(), k = r.width / tab.w || 1;
      _enviar(tab, { t: 'mouse', a, x: Math.round((e.clientX - r.left) / k), y: Math.round((e.clientY - r.top) / k),
        b: ['left', 'middle', 'right'][e.button] || 'left', n: e.detail });
    };
    tab.img.addEventListener('mousemove', raton('move'));
    tab.img.addEventListener('mousedown', raton('down'));
    tab.img.addEventListener('mouseup', raton('up'));
    tab.img.addEventListener('contextmenu', (e) => e.preventDefault());
    tab.img.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = tab.img.getBoundingClientRect(), k = r.width / tab.w || 1;
      _enviar(tab, { t: 'wheel', x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k, dx: e.deltaX, dy: e.deltaY });
    }, { passive: false });
    const tecla = (a) => (e) => {
      if (e.target !== el || !tab.listo || e.ctrlKey || e.metaKey) return;      // Ctrl+… belongs to Jarvis (paste: below)
      e.preventDefault();
      _enviar(tab, { t: 'key', a, key: e.key, code: e.code, mods: (e.altKey ? 1 : 0) | (e.shiftKey ? 8 : 0) });
    };
    el.addEventListener('keydown', tecla('down'));
    el.addEventListener('keyup', tecla('up'));
    el.addEventListener('paste', (e) => {
      const v = e.target === el && e.clipboardData?.getData('text/plain');
      if (v) { e.preventDefault(); _enviar(tab, { t: 'texto', v }); }
    });
    tab.panel.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b) _accion(tab, b); });
    _tabs.push(tab);
    _cuerpo.appendChild(el);
    _activar(tab.id);
    return tab;
  }

  function _activar(id) {
    _activaId = id;
    _tabs.forEach((x) => { x.el.hidden = x.id !== id; _pausar(x); });
    _pintarPagina(_activa());
    _encuadrar(_activa());
    _avisarMedida();
    _pintar();
  }

  function _cerrarTab(id) {
    const i = _tabs.findIndex((x) => x.id === id);
    if (i < 0) return;
    const [tab] = _tabs.splice(i, 1);
    _colgar(tab);
    tab.el.remove();
    if (!_tabs.length) _nuevaTab();
    else if (_activaId === id) _activar(_tabs[Math.min(i, _tabs.length - 1)].id);
    else _pintar();
  }

  function _pintar() { _pintarTabs(); _pintarBarra(); }

  function _pintarTabs() {
    const el = $('#br-tabs');
    el.hidden = _tabs.length < 2;
    el.innerHTML = el.hidden ? '' : _tabs.map((x) => {
      const n = x.titulo || urlCorta(x.url) || t('Nueva pestaña');
      return `<div class="br-tab" role="tab" data-id="${x.id}" aria-selected="${x.id === _activaId}" data-tip="${esc(n)}"><span>${esc(n)}</span>
        <button class="btn-icon btn-icon--sm" type="button" data-cerrar aria-label="${esc(t('Cerrar pestaña'))}">${ic('x', 12)}</button></div>`;
    }).join('') + `<button class="btn-icon btn-icon--sm" type="button" data-nueva aria-label="${esc(t('Nueva pestaña'))}" data-tip="${esc(t('Nueva pestaña'))}"${_tabs.length >= MAX_TABS ? ' disabled' : ''}>${ic('plus')}</button>`;
  }

  function _pintarBarra() {
    const x = _activa();
    if (!x) return;
    if (document.activeElement !== _input) _input.value = urlCorta(x.url);
    $('#br-atras').disabled = !x.atras;
    $('#br-adelante').disabled = !x.adelante;
    const r = $('#br-recargar');
    r.disabled = $('#br-externo').disabled = !x.url;
    r.innerHTML = x.cargando ? '<span class="spinner"></span>' : ic('refresh');
    const a = $('#br-agente');
    a.disabled = !x.listo || !!x.error;
    $('#br-errores').hidden = !x.consola;
    a.dataset.tip = x.consola ? t('Mandar al agente (la página tiene {n} errores)').replace('{n}', x.consola) : t('Mandar al agente');
    const m = $('#br-medida');
    m.innerHTML = IC_MEDIDA[_medida];
    m.setAttribute('aria-pressed', String(_medida !== 'ajustar'));
  }

  // ── The page: the live frame, or a panel (start · opening · error) ──
  function _pintarPagina(tab) {
    if (!tab) return;
    const viva = tab.listo && !tab.error;
    tab.marco.hidden = !viva;
    tab.panel.hidden = viva;
    if (viva) return;
    tab.panel.innerHTML = tab.error ? _htmlError(tab)
      : tab.url ? `<div class="br-abriendo"><span class="spinner"></span><span>${esc(t('Abriendo {u}…').replace('{u}', () => urlCorta(tab.url)))}</span></div>` : _htmlInicio();
  }

  function _htmlInicio() {
    const serv = (S()?.lista?.() || []).filter((s) => s.url || s.clase === 'servicio');
    const cmds = S()?.comandos?.() || [];
    if (serv.length) {
      return `<div class="br-inicio"><h2>${esc(t('Tu proyecto'))}</h2>${serv.map((s) => {
        const anda = s.estado === 'corriendo' && s.url, cae = s.estado === 'caido' || s.estado === 'terminado';
        return `<button class="br-serv" type="button" data-act="${anda ? 'servidor' : 'registro'}" data-url="${esc(s.url || '')}" data-tid="${esc(s.terminal_id ?? '')}">
          ${anda ? '<span class="dot dot--run"></span>' : cae ? '<span class="dot dot--err"></span>' : '<span class="spinner"></span>'}
          <span class="br-serv__tx"><b>${esc(s.nombre)}</b><small>${esc(anda ? urlCorta(s.url) : cae ? (s.error || t('Se cayó')) : s.estado === 'corriendo' ? t('Corriendo') : t('Arrancando…'))}</small></span>
          <span class="br-serv__ir">${esc(anda ? t('Abrir') : t('Ver registro'))}</span></button>`;
      }).join('')}</div>`;
    }
    if (!S()?.listo?.()) return '';
    return `<div class="empty-state">${ic('globe', 24)}
        <p class="empty-state__title">${esc(cmds.length ? t('Tu proyecto no está corriendo') : t('Acá ves tu proyecto funcionando'))}</p>
        <p class="empty-state__desc">${esc(cmds.length ? t('Ejecutalo y se abre acá.') : t('No encontré cómo se ejecuta. Escribí el comando una vez y queda guardado.'))}</p>
        <div class="br-acc">${cmds.length ? `<button class="btn btn--primary" type="button" data-act="ejecutar">${ic('play')}${esc(t('Ejecutar el proyecto'))}</button>
          <button class="btn btn--ghost" type="button" data-act="otro">${esc(t('Otro comando…'))}</button>` : `<button class="btn btn--primary" type="button" data-act="otro">${esc(t('Escribir el comando'))}</button>`}</div>
        ${cmds.length ? `<code class="br-cmd">${esc(cmds[0].comando)}</code>` : ''}</div>`;
  }

  function _htmlError(tab) {
    const e = tab.error, x = explicarError(e.codigo, e.url || tab.url, t);
    const NOMBRES = { reintentar: 'Reintentar', externo: 'Abrir en tu navegador', direccion: 'Corregir la dirección', instalar: 'Instalar' };
    const hayCmd = (S()?.comandos?.() || []).length > 0, otro = e.codigo === 'nadie' && _corriendo()[0];
    if (otro) x.texto = t('Lo que está corriendo es {u}.').replace('{u}', () => urlCorta(otro.url));
    return `<div class="empty-state">${ic(e.codigo === 'nadie' ? 'unplug' : 'alert', 24)}
        <p class="empty-state__title">${esc(x.titulo)}</p>
        ${x.texto ? `<p class="empty-state__desc">${esc(x.texto)}</p>` : ''}
        <div class="br-acc">${x.acciones.map((a, i) => `<button class="btn${i ? ' btn--ghost' : ' btn--primary'}" type="button" data-act="${a}">${esc(a !== 'ejecutar' ? t(NOMBRES[a]) : otro ? `${t('Abrir')} ${urlCorta(otro.url)}` : t(hayCmd ? 'Ejecutar el proyecto' : 'Escribir el comando'))}</button>`).join('')}</div>
        ${e.comando ? `<code class="br-cmd">${esc(e.comando)}</code>` : e.codigo === 'otro' && e.msg ? `<code class="br-cmd">${esc(e.msg)}</code>` : ''}</div>`;
  }

  function _accion(tab, b) {
    const act = b.dataset.act;
    if (act === 'servidor') setUrl(b.dataset.url);
    else if (act === 'registro') S()?.abrir?.({ registro: b.dataset.tid });
    else if (act === 'otro') { _alCorrer = true; S()?.abrir?.({ escribir: true }); }
    else if (act === 'ejecutar' && _corriendo().length) setUrl(_corriendo()[0].url);
    else if (act === 'ejecutar') {
      const c = (S()?.comandos?.() || [])[0];
      _alCorrer = true;                                   // you asked to see it: it opens by itself
      if (c) { b.disabled = true; S().ejecutar(c).then((ok) => { if (!ok) _pintarPagina(tab); }); } else S()?.abrir?.({ escribir: true });
    } else if (act === 'reintentar') refresh();
    else if (act === 'externo') openExternal();
    else if (act === 'direccion') _input.focus();
    else if (act === 'instalar') root.JarvisCrearTerminal?.('manual', tab.error.comando).then(() => root.toast?.(t('El comando ya está escrito: apretá Enter. Cuando termine, tocá «Reintentar».'), 'info', 9000));
  }

  /** What the project runs changed (sections/servicios). */
  function _alCambiarServicios() {
    const x = _activa();
    if (!x) return;
    if (_alCorrer && (!x.url || x.error)) {
      const s = _corriendo()[0];
      if (s) { _alCorrer = false; setUrl(s.url); return; }
    }
    if (!x.url) _pintarPagina(x);
  }

  // ── The session of a tab ───────────────────────────────────────────
  function _enviar(tab, obj) { if (tab?.ws?.readyState === 1) tab.ws.send(JSON.stringify(obj)); }
  function _colgar(tab) { const ws = tab.ws; tab.ws = null; try { ws?.close(); } catch { /* closed */ } }
  function _pausar(tab) {
    const v = !_visible || tab.id !== _activaId;
    if (tab.pausada === v) return;
    tab.pausada = v;
    _enviar(tab, { t: 'pausa', v });
  }

  function _medir() { return medidaPagina(_medida, _cuerpo.clientWidth, _cuerpo.clientHeight); }
  /** Places the frame: the whole panel, or a device centred and shrunk to fit. */
  function _encuadrar(tab) {
    if (!tab || !_cuerpo.clientWidth) return;
    const m = _medir(), fijo = _medida !== 'ajustar';
    tab.el.classList.toggle('br-pagina--disp', fijo);
    tab.marco.style.width = fijo ? `${Math.round(m.w * m.escala)}px` : '';
    tab.marco.style.height = fijo ? `${Math.round(m.h * m.escala)}px` : '';
  }
  function _avisarMedida() {
    const tab = _activa();
    if (!tab?.ws || !_cuerpo.clientWidth) return;
    const { w, h } = _medir();
    if (w === tab.w && h === tab.h) return;
    tab.w = w; tab.h = h;
    _enviar(tab, { t: 'resize', w, h });
  }
  function _elegirMedida(m) {
    _medida = medidaValida(m);
    try { localStorage.setItem(LS_MEDIDA, _medida); } catch { /* no storage */ }
    _encuadrar(_activa());
    _avisarMedida();
    _pintarBarra();
  }

  function _conectar(tab, url) {
    _colgar(tab);
    const { w, h } = _medir();
    Object.assign(tab, { w, h, listo: false, pausada: false });
    const ws = tab.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/browser/${Date.now()}-${tab.id}?w=${w}&h=${h}`);
    ws.addEventListener('open', () => { if (tab.ws === ws) { _enviar(tab, { t: 'nav', url }); _pausar(tab); } });
    ws.addEventListener('message', (ev) => { if (tab.ws === ws) { try { _recibir(tab, JSON.parse(ev.data)); } catch { /* not ours */ } } });
    ws.addEventListener('close', () => {
      if (tab.ws !== ws) return;
      tab.ws = null;
      if (!tab.error) _fallar(tab, { codigo: 'desconectado', url: tab.url });
    });
  }

  function _fallar(tab, m) {
    Object.assign(tab, { error: m, cargando: false, consola: 0 });
    tab.foto?.(null);
    _pintarPagina(tab);
    if (tab.id === _activaId) _pintarBarra();
  }

  function _recibir(tab, m) {
    if (m.t === 'frame') { tab.img.src = `data:image/jpeg;base64,${m.data}`; return; }
    if (m.t === 'nav') {
      if (m.url === 'about:blank') return;
      const nueva = !tab.listo || tab.error;
      Object.assign(tab, { url: m.url, titulo: m.titulo || '', listo: true, cargando: false, error: null, atras: !!m.atras, adelante: !!m.adelante });
      _recordar(m.url);
      if (nueva) _pintarPagina(tab);
      _pintar();
    } else if (m.t === 'consola') { tab.consola = m.n; if (tab.id === _activaId) _pintarBarra(); }
    else if (m.t === 'ventana') openTab(m.url);
    else if (m.t === 'foto') tab.foto?.(m.data ? m : null);
    else if (m.t === 'err') _fallar(tab, m);
  }

  // ── «Mandar al agente» ─────────────────────────────────────────────
  function _menuAgente(ancla, teclado) {
    const JT = root.JarvisTarjetas;
    const ias = [...document.querySelectorAll('.terminal-card')].map((c) => c.id.replace('terminal-card-', ''))
      .map((id) => ({ id, v: JT?.vista?.(id) })).filter((x) => x.v && x.v.tipo !== 'manual');
    root.ui.menu(ancla, [
      { group: t('Pegar una captura en…') },
      ...ias.map(({ id, v }) => ({ label: v.nombre, icon: root.cliLogo(v.tipo, 16), hint: v.estado === 'espera' ? t('Espera una respuesta tuya') : '',
        disabled: v.estado === 'espera', onSelect: () => _mandar(id) })),
      { label: t('Nueva terminal…'), icon: 'plus', onSelect: () => _mandar(null) },
    ], { lado: 'bottom', alinear: 'end', teclado });
  }

  function _sacarFoto(tab) {
    return new Promise((ok) => {
      const fin = (m) => { clearTimeout(reloj); tab.foto = null; ok(m); };
      const reloj = setTimeout(() => fin(null), 12000);
      tab.foto = fin;
      _enviar(tab, { t: 'foto' });
    });
  }

  /** Screenshot + address + console errors in the prompt of terminal `id` (null = a
   *  new one, with the task to write). Never presses Enter. */
  async function _mandar(id) {
    const tab = _activa();
    const m = await _sacarFoto(tab);
    if (!m) { root.toast?.(t('No se pudo sacar la captura. Recargá la página y probá de nuevo.'), 'error'); return; }
    try {
      const bin = Uint8Array.from(atob(m.data), (c) => c.charCodeAt(0));
      const ruta = await root.subirImagenTerminal(new Blob([bin], { type: 'image/png' }), id || 0, 'captura.png');
      const texto = textoParaAgente(m, t);
      if (!id) { root.JarvisNuevoAgente?.({ tarea: `\n\n${ruta}\n${texto.trim()}` }); return; }
      if (!root.pegarEnTerminal(id, ruta)) throw new Error(t('La terminal está reconectando'));
      await new Promise((r) => setTimeout(r, 200));           // the CLI turns the path into an attached image
      root.pegarEnTerminal(id, texto);
      await root.JarvisIrATerminal?.(null, id);
      root.toast?.(t('Pegado en {n}. Escribí qué querés y apretá Enter.').replace('{n}', () => root.JarvisTarjetas.nombre(id)), 'success', 5000);
    } catch (e) { root.toast?.(e.message, 'error'); }
  }

  // ── Address field ──────────────────────────────────────────────────
  function _recientes() { try { const l = JSON.parse(localStorage.getItem(LS_RECIENTES) || '[]'); return Array.isArray(l) ? l.filter((u) => typeof u === 'string') : []; } catch { return []; } }
  function _recordar(url) {
    try { localStorage.setItem(LS_RECIENTES, JSON.stringify([url, ..._recientes().filter((u) => urlCorta(u) !== urlCorta(url))].slice(0, 12))); } catch { /* no storage */ }
  }
  function _cerrarSug() { const s = _sug; _sug = null; s?.pop.close(false); }
  function _sugerir(texto) {
    const actual = urlCorta(_activa()?.url);
    if (!actual && !String(texto).trim()) { _cerrarSug(); return; }      // the start page already lists them
    const lista = sugerencias(texto, _corriendo(), _recientes()).filter((x) => urlCorta(x.url) !== actual);
    if (!lista.length) { _cerrarSug(); return; }
    if (!_sug) {
      const el = document.createElement('div');
      el.className = 'br-sug';
      el.dataset.i18nSkip = '';
      el.addEventListener('pointerdown', (e) => {
        const i = e.target.closest('[data-i]');
        if (i) { e.preventDefault(); _irA(_sug.lista[+i.dataset.i].url); }
      });
      const pop = root.ui.popover($('.br-barra'), el, { lado: 'bottom', alinear: 'start', foco: false, clase: 'br-sug-pop', offset: 0, onClose: () => { _sug = null; } });
      if (!pop.el) return;
      pop.el.style.width = `${_cont.clientWidth - 16}px`;
      _sug = { pop, el, lista, i: -1 };
    }
    _sug.lista = lista; _sug.i = -1;
    _pintarSug();
    _sug.pop.reubicar();
  }
  function _pintarSug() {
    _sug.el.innerHTML = _sug.lista.map((x, i) => `<div class="br-sug__i" data-i="${i}" aria-selected="${i === _sug.i}">
      ${x.tipo === 'servidor' ? '<span class="dot dot--run"></span>' : ic('history')}<span class="br-sug__u">${esc(urlCorta(x.url))}</span>${x.titulo ? `<small>${esc(x.titulo)}</small>` : ''}</div>`).join('');
  }
  function _irA(url) { _cerrarSug(); setUrl(url); _activa()?.el.focus({ preventScroll: true }); }
  function _teclaDireccion(e) {
    if (e.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      const url = _sug && _sug.i >= 0 ? _sug.lista[_sug.i].url : interpretarEntrada(_input.value);
      if (url) _irA(url);
    } else if (_sug && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const n = _sug.lista.length + 1;                       // one extra stop: what you typed
      _sug.i = (_sug.i + 1 + (e.key === 'ArrowDown' ? 1 : n - 1)) % n - 1;
      _pintarSug();
    } else if (e.key === 'Escape') { e.stopPropagation(); _cerrarSug(); _activa()?.el.focus({ preventScroll: true }); }
  }

  // ── Public ─────────────────────────────────────────────────────────
  function setUrl(url) {
    const u = normalizarUrl(url);
    if (!u) return;
    if (!_cont) { _pendiente = u; return; }
    const tab = _activa();
    const viva = tab.listo && !tab.error && tab.ws;
    Object.assign(tab, { url: u, cargando: true, error: null, consola: 0 });
    if (viva) _enviar(tab, { t: 'nav', url: u });
    else { tab.titulo = ''; _conectar(tab, u); _pintarPagina(tab); }
    _pintar();
  }
  const getUrl = () => _activa()?.url || null;
  function openTab(url) {
    if (!_cont) { if (url) _pendiente = url; return; }
    const libre = _tabs.find((x) => !x.url);                  // an empty one is already there
    if (libre) _activar(libre.id);
    else if (_tabs.length >= MAX_TABS) { root.toast?.(t('Hasta {n} pestañas a la vez. Cerrá alguna.').replace('{n}', MAX_TABS), 'warning'); return; }
    else _nuevaTab();
    if (url) setUrl(url); else _input.focus();
  }
  /** A link from a terminal or a server's «Abrir»: its own tab if it is already open. */
  function abrirLink(url) {
    if (!_cont) { _pendiente = url; return; }
    const ya = _tabs.find((x) => x.url && urlCorta(x.url) === urlCorta(normalizarUrl(url)));
    if (ya) { _activar(ya.id); if (ya.error) refresh(); } else setUrl(url);
  }
  function _recargar(tab) {
    if (!tab?.url) return;
    if (tab.error || !tab.ws) {                               // back from an error: a clean start
      Object.assign(tab, { error: null, cargando: true, listo: false });
      _conectar(tab, tab.url);
      _pintarPagina(tab);
    } else { tab.cargando = true; _enviar(tab, { t: 'reload' }); }
    if (tab.id === _activaId) _pintarBarra();
  }
  function refresh() { _recargar(_activa()); }
  /** An agent restarted its server: whoever is looking at it sees the change. */
  function refrescarSiExiste(url) {
    const suyas = _tabs.filter((x) => x.url && mismoSitio(x.url, url));
    suyas.forEach(_recargar);
    return suyas.length > 0;
  }
  function activarSiExiste(url) {
    const x = _tabs.find((y) => y.url && mismoSitio(y.url, url));
    if (x && x.id !== _activaId) _activar(x.id);
    return !!x;
  }
  function openExternal() { const u = getUrl(); if (u) root.open(u, '_blank', 'noopener'); }
  function onProjectChanged(pid) {
    if (String(pid) === String(_pid)) return;
    _pid = pid; _alCorrer = false; _pendiente = null;
    if (!_cont) return;
    _cerrarSug();
    _tabs.forEach((x) => { _colgar(x); x.el.remove(); });
    _tabs = [];
    _nuevaTab();
  }

  Object.assign(root.WebPreview, { init, setUrl, getUrl, openTab, abrirLink, refresh, refrescarSiExiste, activarSiExiste, openExternal, onProjectChanged });
})(typeof window !== 'undefined' ? window : globalThis);
