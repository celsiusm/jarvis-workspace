/* ═══════════════════════════════════════════════════════════════════════
   window.JarvisSlideEditor — el editor de código (rediseño 2026-12).
   Se acomoda a la DERECHA de las terminales, pegado a la pestaña «Archivos»
   del panel (sections/files/): una sola fila con las pestañas planas y las
   acciones (ver cambios, copiar ruta, maximizar, cerrar), barras de cambios
   de git en el margen de números y un pie mínimo (ruta · +N · Ln/Col ·
   lenguaje · rama). Divisor arrastrable contra las terminales; el ancho se
   recuerda por proyecto. Contenido vía GET /files/read, guardado con Ctrl+S.

   DOM esperado (en workspace.html, dentro de .jw-content):
     <section class="jw-ed" id="jw-editor">
       <div class="ed-tabs"  id="jw-ed-tabs"></div>
       <div class="ed-body"  id="jw-ed-body"></div>
       <div class="ed-status" id="jw-ed-status"></div>
     </section>
     <div id="jw-editor-split"></div>
   ═══════════════════════════════════════════════════════════════════════ */
(function (global) {
  'use strict';

  // ── iconos ──
  const IC = {
    file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3v5h5"/></svg>',
    diff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5V15a3 3 0 0 0 3 3h6.5M18 15.5V9a3 3 0 0 0-3-3H8.5"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8"/></svg>',
    max:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M20 9V5.5A1.5 1.5 0 0 0 18.5 4H15M4 15v3.5A1.5 1.5 0 0 0 5.5 20H9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15"/></svg>',
    close:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    x:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>',
    img:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4.5-4.5L5 21"/></svg>',
    folderOpen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M6 14l1.5-3.5A2 2 0 0 1 9.3 9H21l-2.4 6.3A2 2 0 0 1 16.7 17H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h4.5a2 2 0 0 1 1.4.6L11 6h5a2 2 0 0 1 2 2v1"/></svg>',
    up:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M18 15l-6-6-6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 9l6 6 6-6"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>',
    rama: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 7v10M18 10c0 4-6 3-11.5 6.5"/></svg>',
  };
  // Tono del ícono del archivo por extensión (mismo criterio que «Archivos»).
  const _TONO = { js: 85, mjs: 85, ts: 230, tsx: 230, jsx: 85, py: 240, md: 260, html: 30, htm: 30, css: 200, scss: 200, json: 60, sh: 140, yml: 330, yaml: 330 };
  const _tono = (name) => _TONO[(String(name).split('.').pop() || '').toLowerCase()] ?? 260;
  const _t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);

  // ── resaltador de sintaxis (char-walker por línea; barato, sin deps) ──
  const KW = new Set(('def class return import from as async await if elif else for while try except finally with lambda True False None self and or not in is const let var function of new this typeof export default public private static void int float string bool null true false struct enum interface type match case switch break continue yield raise throw pass del global nonlocal').split(' '));
  // lenguaje de Monaco (/files/read) → modo del resaltador
  const LANGMAP = {
    python: 'py', shell: 'py', bash: 'py', shellscript: 'py', yaml: 'py', toml: 'py', ini: 'py', dockerfile: 'py', ruby: 'py', r: 'py', makefile: 'py', properties: 'py',
    javascript: 'js', typescript: 'js', javascriptreact: 'js', typescriptreact: 'js', json: 'js', jsonc: 'js', java: 'js', c: 'js', cpp: 'js', csharp: 'js', go: 'js', rust: 'js', php: 'js', swift: 'js', kotlin: 'js', scala: 'js', dart: 'js', sql: 'js',
    css: 'css', scss: 'css', less: 'css',
    markdown: 'md', plaintext: 'md', text: 'md', log: 'md',
    html: 'html', xml: 'html', svg: 'html', vue: 'html',
  };
  const NOMBRE_LANG = { javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python', json: 'JSON', markdown: 'Markdown', html: 'HTML',
    css: 'CSS', scss: 'SCSS', shell: 'Shell', yaml: 'YAML', plaintext: 'Texto', go: 'Go', rust: 'Rust', java: 'Java' };
  const hlLang = (m) => LANGMAP[m] || 'js';
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function isW(c) { return c && /[A-Za-z0-9_@$]/.test(c); }
  function hl(raw, lang) {
    const py = lang === 'py', sl = (lang === 'js' || lang === 'css');
    let o = '', i = 0, n = raw.length;
    if (lang === 'md') { if (/^\s*#/.test(raw)) return '<span class="c-kw">' + esc(raw) + '</span>'; return esc(raw).replace(/(`[^`]+`)/g, '<span class="c-str">$1</span>'); }
    while (i < n) {
      const c = raw[i];
      if (py && c === '#') { o += '<span class="c-com">' + esc(raw.slice(i)) + '</span>'; break; }
      if (sl && c === '/' && raw[i + 1] === '*') { let e = raw.indexOf('*/', i + 2); e = e < 0 ? n : e + 2; o += '<span class="c-com">' + esc(raw.slice(i, e)) + '</span>'; i = e; continue; }
      if (sl && c === '/' && raw[i + 1] === '/') { o += '<span class="c-com">' + esc(raw.slice(i)) + '</span>'; break; }
      if (c === '"' || c === "'" || c === '`') { const q = c; let j = i + 1; while (j < n) { if (raw[j] === '\\') { j += 2; continue; } if (raw[j] === q) break; j++; } j = Math.min(j, n); o += '<span class="c-str">' + esc(raw.slice(i, j + 1)) + '</span>'; i = j + 1; continue; }
      if (/[0-9]/.test(c) && !isW(raw[i - 1])) { let j = i; while (j < n && /[0-9a-fA-FxX.%_]/.test(raw[j])) j++; o += '<span class="c-num">' + esc(raw.slice(i, j)) + '</span>'; i = j; continue; }
      if (c === '@' && /[A-Za-z_]/.test(raw[i + 1] || '')) { let j = i + 1; while (j < n && isW(raw[j])) j++; o += '<span class="c-dec">' + esc(raw.slice(i, j)) + '</span>'; i = j; continue; }
      if (/[A-Za-z_$]/.test(c)) { let j = i; while (j < n && isW(raw[j])) j++; const w = raw.slice(i, j); const cl = KW.has(w) ? 'c-kw' : (raw[j] === '(' ? 'c-fn' : ''); o += cl ? '<span class="' + cl + '">' + esc(w) + '</span>' : esc(w); i = j; continue; }
      if ('{}()[];:,.=+-*<>&|'.includes(c)) { o += '<span class="c-punc">' + esc(c) + '</span>'; i++; continue; }
      o += esc(c); i++;
    }
    return o;
  }

  // ── Lógica pura: barras de cambios del margen y ancho ──
  /** Hunks de /files/git-diff ([{start, end, type: add|mod|del}]) → clase por
   *  número de línea (1-based) + cuántas líneas cambiaron. */
  function marcasDeHunks(hunks) {
    const porLinea = {};
    let cambiadas = 0;
    for (const h of Array.isArray(hunks) ? hunks : []) {
      const a = Math.max(1, h.start | 0), b = Math.max(a, h.end | 0);
      if (h.type === 'del') { porLinea[a] = porLinea[a] || 'del'; continue; }
      for (let l = a; l <= b; l++) porLinea[l] = h.type === 'add' ? 'add' : 'mod';
      cambiadas += b - a + 1;
    }
    return { porLinea, cambiadas };
  }
  /** Ancho del editor a restaurar: el guardado del proyecto, acotado. */
  function anchoInicial(guardado, contentW) {
    const max = Math.max(320, Math.round((contentW || 0) * 0.72));
    // No saved width: 600, but never more than half the content (the terminals keep room).
    const w = Number.isFinite(guardado) ? guardado : Math.min(600, Math.round((contentW || 0) * 0.5));
    return Math.min(max, Math.max(320, Math.round(w)));
  }
  const pure = { marcasDeHunks, anchoInicial };
  if (typeof module !== 'undefined' && module.exports) { module.exports = pure; }
  if (typeof document === 'undefined') return;

  // ── estado ──
  const state = { open: [], active: null, editorOpen: false, w: 600 };
  const _cache = {};          // path -> {content,language,size,saved,dirty,hunks} | {binary,kind,size}
  let _projId = null;
  let _reorderEndAt = 0;

  const $ = (id) => document.getElementById(id);
  const contentEl = () => $('jw-content');
  const editorEl  = () => $('jw-editor');
  const relayoutTerms = () => { try { global.TerminalLayout?.relayoutAll?.(); } catch (_) {} };
  const _z = () => (global.JarvisEscala && global.JarvisEscala.zoom) ? global.JarvisEscala.zoom() : 1;
  const setInteract = (v) => { try { global.TerminalLayout?.setInteracting?.(v); } catch (_) {} };
  const _avisar = (detail) => { try { global.dispatchEvent(new CustomEvent('jarvis:editor', { detail })); } catch (_) {} };
  // Room the editor shares with the terminals: #jw-content minus the right dock
  // (it lives inside #jw-content). Counting the dock made «at most half» give the
  // editor ~2/3 of the real space and squeezed 9 terminals to ~50 px each.
  function _espacioW() {
    const c = contentEl(); if (!c) return 0;
    let w = c.getBoundingClientRect().width;
    for (const id of ['jw-dock', 'jw-dock-splitter']) {
      const el = $(id);
      if (el && !el.hidden && el.offsetParent !== null) w -= el.getBoundingClientRect().width;
    }
    return Math.max(0, w) / _z();
  }
  const _kAncho = () => `jarvis.editor.w.${_projId}`;
  function _anchoGuardado() { try { return parseInt(localStorage.getItem(_kAncho()), 10); } catch (_) { return NaN; } }

  // ════════════════ API ════════════════
  // A qué línea ir cuando el archivo termine de montarse (links `archivo:línea`
  // de las terminales, «Abrir» de Review). Se consume al pintar ESE archivo.
  let _irA = null;   // { path, linea, col }
  async function abrirArchivo(projId, path, opts) {
    if (!path) return;
    _projId = projId;
    _irA = opts && opts.linea ? { path, linea: opts.linea, col: opts.col || 1 } : null;
    const name = path.split('/').pop();
    if (!state.open.find(t => t.path === path)) { state.open.push({ path, name }); if (state.open.length > 8) state.open.shift(); }
    state.active = path;
    _ensureOpen();
    renderTabs();
    renderActive();
    _avisar({ tipo: 'activo', path });
  }
  function cerrar() {
    state.editorOpen = false; state.active = null; state.open = [];
    const c = contentEl(); if (c) { c.removeAttribute('data-editor-open'); c.classList.remove('jw-ed-max'); }
    _avisar({ tipo: 'activo', path: null });
    _animRefit();
  }
  // The editor's width NEVER animates (xterm rule): open/close is instant and the
  // terminals refit ONCE on the next frame, after the new layout is in place.
  let _animT = null;
  function _animRefit() {
    setInteract(true);
    if (_animT) cancelAnimationFrame(_animT);
    _animT = requestAnimationFrame(() => { _animT = null; setInteract(false); relayoutTerms(); });
  }
  function toggle() {
    if (state.editorOpen) cerrar();
    else if (state.open.length) { _ensureOpen(); renderTabs(); renderActive(); _avisar({ tipo: 'activo', path: state.active }); }
  }
  function onProjectChanged(projId) {
    _projId = projId;
    for (const k in _cache) delete _cache[k];
    cerrar();
  }
  function isOpen() { return state.editorOpen; }
  // ¿Hay algún archivo con cambios sin guardar? onProjectChanged vacía _cache
  // (donde viven los buffers), así que el shell pregunta ANTES de cambiar de proyecto.
  function hayDirty() { return Object.values(_cache).some(b => b && b.dirty); }
  async function confirmarDescarteSiSucio() {
    if (!hayDirty()) return true;
    return global.confirmar?.(_t('Hay archivos sin guardar. ¿Descartar los cambios y continuar?'), {
      titulo: _t('Cambios sin guardar'), confirmText: _t('Descartar y salir'),
      cancelText: _t('Seguir editando'), peligro: true,
    }) ?? true;
  }
  // Aviso nativo al cerrar/recargar la pestaña (una sola vez, no por proyecto).
  global.addEventListener('beforeunload', e => {
    if (hayDirty()) { e.preventDefault(); e.returnValue = ''; }
  });

  // ════════════════ apertura / layout ════════════════
  function _ensureOpen() {
    const ya = state.editorOpen;
    state.editorOpen = true;
    const c = contentEl(), ed = editorEl();
    if (!c || !ed) return;
    if (!ya) state.w = anchoInicial(_anchoGuardado(), _espacioW());
    c.setAttribute('data-editor-open', '');
    if (!c.classList.contains('jw-ed-max')) ed.style.width = state.w + 'px';
    if (!ya) _animRefit();   // instant open; one xterm refit on the next frame
  }

  // ════════════════ render del archivo activo ════════════════
  function renderActive() {
    const path = state.active; if (!path) return;
    const body = $('jw-ed-body'); if (!body) return;
    const cached = _cache[path];
    if (cached) { _paint(body, path, cached); return; }
    body.innerHTML = `<div class="ed-msg">${esc(_t('Cargando…'))}</div>`;
    _renderStatus(null);
    fetch(`/api/projects/${encodeURIComponent(_projId)}/files/read?path=${encodeURIComponent(path)}`)
      .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(data => {
        _cache[path] = data.binary ? { binary: true, kind: data.kind, size: data.size } : { content: data.content, saved: data.content, language: data.language, size: data.size, hunks: [] };
        if (state.active === path) _paint(body, path, _cache[path]);
        if (!data.binary) _cargarHunks(path);
      })
      .catch(() => { if (state.active === path) { body.innerHTML = `<div class="ed-msg">${IC.warn}<span>${esc(_t('No se pudo abrir el archivo'))}</span></div>`; _renderStatus(null); } });
  }
  // Rangos cambiados vs HEAD → barras del margen y el «+N» del pie.
  function _cargarHunks(path) {
    fetch(`/api/projects/${encodeURIComponent(_projId)}/files/git-diff?path=${encodeURIComponent(path)}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        const buf = _cache[path];
        if (!d || !buf || buf.binary) return;
        buf.hunks = d.hunks || [];
        if (state.active === path) { buf._gut?.(); _renderStatus(buf); }
      })
      .catch(() => {});
  }
  // capa resaltada PLANA (una línea por línea del textarea, para alinear el overlay)
  function renderCodeFlat(content, lang) {
    return content.split('\n').map(l => l.length ? hl(l, lang) : '').join('\n');
  }
  function _paint(body, path, data) {
    if (data.binary) {
      body.innerHTML = data.kind === 'image'
        ? `<div class="ed-msg">${IC.img}<span>${esc(_t('Imagen — se ve en el navegador'))}</span></div>`
        : `<div class="ed-msg">${IC.warn}<span>${esc(_t('Archivo binario'))}</span></div>`;
      _renderStatus(data);
      return;
    }
    body.innerHTML = `<div class="code-wrap" data-i18n-skip></div>`;   // data-i18n-skip: el i18n NO debe tocar el código
    _mountEditor(body.querySelector('.code-wrap'), path, data.content, hlLang(data.language));
    _renderStatus(data);
    if (data.dirty) _markDirty(path, true);
  }
  // Monta el editor: textarea transparente (front, editable) + capa resaltada (atrás)
  // + margen de números (con las barras de cambios) + línea activa. El textarea es
  // el scroller; los demás sincronizan.
  function _mountEditor(wrap, path, content, lang) {
    wrap.innerHTML = '';
    const gutter = document.createElement('div'); gutter.className = 'ce-gutter';
    const hlEl = document.createElement('div'); hlEl.className = 'ce-hl';
    const bg = document.createElement('div'); bg.className = 'ce-line-bg';
    const code = document.createElement('code'); code.className = 'ce-code';
    hlEl.append(bg, code);
    const ta = document.createElement('textarea'); ta.className = 'ce-input';
    ta.spellcheck = false; ta.value = content;
    ['wrap', 'autocomplete', 'autocapitalize', 'autocorrect'].forEach(a => ta.setAttribute(a, 'off'));
    wrap.append(gutter, hlEl, ta);
    const cs = getComputedStyle(ta), lh = parseFloat(cs.lineHeight) || 21.25, pt = parseFloat(cs.paddingTop) || 14;
    let curLine = -1, gFirma = '';
    const buf = _cache[path];
    const repaint = () => { code.innerHTML = renderCodeFlat(ta.value, lang) + '\n'; };
    const gutUpdate = () => {
      const n = ta.value.split('\n').length;
      const m = marcasDeHunks(buf && buf.hunks);
      const firma = n + '|' + JSON.stringify(m.porLinea);
      if (firma === gFirma) return; gFirma = firma;
      let s = '';
      for (let i = 1; i <= n; i++) {
        const cls = [i - 1 === curLine ? 'on' : '', m.porLinea[i] || ''].filter(Boolean).join(' ');
        s += '<i' + (cls ? ` class="${cls}"` : '') + '>' + i + '</i>';
      }
      gutter.innerHTML = s;
    };
    if (buf) buf._gut = () => { gFirma = ''; gutUpdate(); };
    const activeUpdate = () => {
      const antes = ta.value.slice(0, ta.selectionStart);
      const line = antes.split('\n').length - 1;
      bg.style.top = (pt + line * lh) + 'px';
      if (line !== curLine) {
        gutter.children[curLine]?.classList.remove('on');
        gutter.children[line]?.classList.add('on');
        curLine = line;
      }
      const pos = $('jw-ed-status')?.querySelector('.ed-pos');
      if (pos) pos.textContent = `${_t('Ln')} ${line + 1}, ${_t('Col')} ${antes.length - antes.lastIndexOf('\n')}`;
    };
    if (buf) buf._pos = activeUpdate;   // el pie se re-arma después de montar: que vuelva a pintar Ln/Col
    const syncScroll = () => { hlEl.scrollTop = ta.scrollTop; hlEl.scrollLeft = ta.scrollLeft; gutter.scrollTop = ta.scrollTop; };

    // ── Buscar en el archivo (Ctrl+F) ──────────────────────────────────────
    // Las cajas de coincidencia van como hijas directas de .ce-hl (como .ce-line-bg)
    // → scrollean con el contenido automáticamente.
    const _cw = (() => { const g = document.createElement('canvas').getContext('2d'); g.font = cs.fontSize + ' ' + cs.fontFamily; return g.measureText('0'.repeat(100)).width / 100 || 7.5; })();
    const gutPx = parseFloat(cs.paddingLeft) || 60;
    const clearMarks = () => hlEl.querySelectorAll('.ce-mark').forEach(m => m.remove());
    const findBar = document.createElement('div'); findBar.className = 'ce-find'; findBar.hidden = true;
    findBar.innerHTML = `<span class="ce-find-ico">${IC.search}</span><input class="ce-find-in" placeholder="${esc(_t('Buscar…'))}" spellcheck="false" autocomplete="off">` +
      `<span class="ce-find-count">0/0</span>` +
      `<button class="ce-find-btn" data-f="prev" title="${esc(_t('Anterior (Shift+Enter)'))}" tabindex="-1">${IC.up}</button>` +
      `<button class="ce-find-btn" data-f="next" title="${esc(_t('Siguiente (Enter)'))}" tabindex="-1">${IC.down}</button>` +
      `<button class="ce-find-btn" data-f="close" title="${esc(_t('Cerrar (Esc)'))}" tabindex="-1">${IC.x}</button>`;
    wrap.appendChild(findBar);
    const fIn = findBar.querySelector('.ce-find-in'), fCount = findBar.querySelector('.ce-find-count');
    let fMatches = [], fi = -1, fQ = '';
    const drawMarks = () => {
      clearMarks();
      for (let k = 0; k < fMatches.length; k++) {
        const m = fMatches[k], line = ta.value.slice(0, m).split('\n').length - 1, col = m - (ta.value.lastIndexOf('\n', m - 1) + 1);
        const box = document.createElement('div');
        box.className = 'ce-mark' + (k === fi ? ' cur' : '');
        box.style.cssText = `left:${gutPx + col * _cw}px;top:${pt + line * lh}px;width:${fQ.length * _cw}px;height:${lh}px`;
        hlEl.appendChild(box);
      }
    };
    const updCount = () => { fCount.textContent = fMatches.length ? (fi + 1) + '/' + fMatches.length : (fQ ? '0/0' : ''); };
    const gotoMatch = (i) => {
      if (!fMatches.length) return;
      fi = (i + fMatches.length) % fMatches.length;
      const line = ta.value.slice(0, fMatches[fi]).split('\n').length - 1;
      ta.scrollTop = Math.max(0, pt + line * lh - ta.clientHeight / 2);   // dispara syncScroll
      drawMarks(); updCount();
    };
    const runFind = () => {
      fQ = fIn.value; fMatches = [];
      if (fQ) { const hay = ta.value.toLowerCase(), nd = fQ.toLowerCase(); let idx = hay.indexOf(nd); while (idx !== -1) { fMatches.push(idx); idx = hay.indexOf(nd, idx + nd.length); } }
      fi = fMatches.length ? 0 : -1; drawMarks(); updCount();
      if (fi >= 0) gotoMatch(0);
      findBar.classList.toggle('nores', !!fQ && !fMatches.length);
    };
    const openFind = () => {
      findBar.hidden = false;
      const sel = ta.value.substring(ta.selectionStart, ta.selectionEnd);
      if (sel && !sel.includes('\n')) fIn.value = sel;
      fIn.focus(); fIn.select(); runFind();
    };
    const closeFind = () => { findBar.hidden = true; fMatches = []; fQ = ''; clearMarks(); findBar.classList.remove('nores'); ta.focus(); };
    fIn.addEventListener('input', runFind);
    fIn.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); gotoMatch(fi + (e.shiftKey ? -1 : 1)); }
      else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); fIn.select(); }
    });
    findBar.querySelectorAll('.ce-find-btn').forEach(btn => btn.addEventListener('mousedown', e => {
      e.preventDefault();   // no robar el foco del input
      const f = btn.dataset.f;
      if (f === 'close') closeFind(); else if (f === 'next') gotoMatch(fi + 1); else gotoMatch(fi - 1);
    }));
    ta.addEventListener('input', () => {
      if (buf) buf.content = ta.value;
      repaint(); gutUpdate(); activeUpdate();
      // dirty = distinto del último GUARDADO. Si volvés el contenido a como estaba,
      // "sin guardar" se apaga solo (no basta con que hayas tocado algo).
      const nowDirty = !!(buf && ta.value !== buf.saved);
      const wasDirty = !!(buf && buf.dirty);
      if (nowDirty !== wasDirty) { _markDirty(path, nowDirty); _renderStatus(buf); activeUpdate(); }
    });
    ta.addEventListener('scroll', syncScroll);
    ta.addEventListener('keyup', activeUpdate);
    ta.addEventListener('click', activeUpdate);
    ta.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); _guardar(path); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); e.stopPropagation(); openFind(); return; }
      if (e.key === 'Tab') {                          // Tab inserta 2 espacios (editor, no navegación)
        e.preventDefault();
        const s = ta.selectionStart, en = ta.selectionEnd;
        ta.value = ta.value.slice(0, s) + '  ' + ta.value.slice(en);
        ta.selectionStart = ta.selectionEnd = s + 2;
        ta.dispatchEvent(new Event('input'));
      }
    });
    repaint(); gutUpdate(); activeUpdate();
    if (_irA && _irA.path === path) {
      const { linea, col } = _irA; _irA = null;
      // Cursor en línea:col, la línea centrada y un destello para encontrarla.
      const lineas = ta.value.split('\n');
      const n = Math.min(Math.max(1, parseInt(linea, 10) || 1), lineas.length);
      const c = Math.min(Math.max(1, parseInt(col, 10) || 1), lineas[n - 1].length + 1);
      let off = 0; for (let i = 0; i < n - 1; i++) off += lineas[i].length + 1;
      ta.focus({ preventScroll: true });
      ta.selectionStart = ta.selectionEnd = off + c - 1;
      requestAnimationFrame(() => {
        ta.scrollTop = Math.max(0, pt + (n - 1) * lh - ta.clientHeight / 2);
        syncScroll(); activeUpdate();
        bg.classList.remove('ce-flash'); void bg.offsetWidth; bg.classList.add('ce-flash');
      });
    }
  }

  // ════════════════ pie ════════════════
  // ruta · (sin guardar + Guardar) · +N · Ln/Col · lenguaje · rama
  function _renderStatus(data) {
    const st = $('jw-ed-status'); if (!st) return;
    const path = state.active || '';
    const dirs = path.split('/').filter(Boolean);
    const crumb = dirs.map((s, i) => `<span${i === dirs.length - 1 ? ' class="ult"' : ''}>${esc(s)}</span>`).join('<i>/</i>');
    const rama = global.JarvisArchivos?.rama?.() || '';
    const ramaHTML = rama ? `<span class="ed-rama">${IC.rama}${esc(rama)}</span>` : '';
    if (!data || data.binary) { st.innerHTML = `<span class="ed-crumb" title="${esc(path)}">${crumb}</span><span class="sp"></span>${ramaHTML}`; return; }
    const dirty = !!data.dirty;
    const { cambiadas } = marcasDeHunks(data.hunks);
    const lang = NOMBRE_LANG[data.language] || (data.language ? data.language[0].toUpperCase() + data.language.slice(1) : '');
    st.innerHTML = `<span class="ed-crumb" title="${esc(path)}">${crumb}</span><span class="sp"></span>`
      + (dirty ? `<span class="dirty">${esc(_t('sin guardar'))}</span><button class="ed-save" type="button" title="${esc(_t('Guardar (Ctrl+S)'))}">${esc(_t('Guardar'))}</button>` : '')
      + (cambiadas ? `<span class="ed-chg" title="${esc(_t('Líneas cambiadas desde el último commit'))}">+${cambiadas}</span>` : '')
      + `<span class="ed-pos"></span><span class="ed-lang">${esc(lang)}</span>${ramaHTML}`;
    if (dirty) st.querySelector('.ed-save')?.addEventListener('click', () => _guardar(state.active));
    data._pos?.();
  }
  function _markDirty(path, dirty) {
    const t = state.open.find(x => x.path === path); if (t) t.dirty = dirty;
    if (_cache[path]) _cache[path].dirty = dirty;
    const el = document.querySelector(`#jw-ed-tabs .ed-tab[data-tab="${CSS.escape(encodeURIComponent(path))}"]`);
    if (el) el.classList.toggle('dirty', dirty);
    _avisar({ tipo: 'sucio', path, sucio: dirty });   // el punto en «Archivos»
  }
  function isDirty(path) { return !!(_cache[path] && _cache[path].dirty); }
  async function _guardar(path) {
    const buf = _cache[path];
    if (!buf || buf.binary || !buf.dirty) return;
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(_projId)}/files/save`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, content: buf.content }),
      });
      if (!res.ok) throw new Error(res.status);
      const d = await res.json();
      buf.dirty = false; buf.size = d.size; buf.saved = buf.content;   // nuevo punto de referencia = lo recién guardado
      _markDirty(path, false);
      if (state.active === path) _renderStatus(buf);
      _cargarHunks(path);
      global.JarvisArchivos?.recargarGit?.();
      try { global.toast?.(_t('Guardado'), 'ok'); } catch (_) {}
    } catch (_) {
      try { global.toast?.(_t('No se pudo guardar (¿archivo protegido?)'), 'error'); } catch (_) {}
    }
  }

  // ════════════════ fila de arriba: pestañas + acciones ════════════════
  function _marcaTab(path) {
    const code = global.JarvisArchivos?.estado?.(path);
    const m = global.JarvisArchivosPure?.marcaDe?.(code);
    return m ? `<span class="ed-g ${m.cls}">${m.letra}</span>` : '';
  }
  function renderTabs(skipScroll) {
    const tabs = $('jw-ed-tabs'); if (!tabs) return;
    const accion = (id, ic, txt) => `<button class="ed-btn" id="${id}" type="button" title="${esc(_t(txt))}" aria-label="${esc(_t(txt))}">${ic}</button>`;
    tabs.innerHTML = `<div class="ed-tablist" id="jw-ed-tablist" data-i18n-skip>${state.open.map(t => `<button class="ed-tab ${t.path === state.active ? 'active' : ''} ${t.dirty ? 'dirty' : ''}" type="button" data-tab="${encodeURIComponent(t.path)}" title="${esc(t.path)}" style="--ed-h:${_tono(t.name)}">${IC.file}<span class="tn">${esc(t.name)}</span>${_marcaTab(t.path)}<span class="x" data-close="${encodeURIComponent(t.path)}" aria-label="${esc(_t('Cerrar'))} ${esc(t.name)}">${IC.x}</span></button>`).join('')}</div>
      <div class="ed-tools">
        ${accion('jw-ed-diffbtn', IC.diff, 'Ver cambios (diff)')}
        ${accion('jw-ed-copybtn', IC.copy, 'Copiar ruta')}
        ${accion('jw-ed-maxbtn', IC.max, 'Maximizar')}
        ${accion('jw-ed-closebtn', IC.close, 'Cerrar editor')}
      </div>`;
    tabs.querySelectorAll('.ed-tab').forEach(el => el.addEventListener('click', e => {
      if (e.target.closest('[data-close]')) return;
      if (performance.now() - _reorderEndAt < 260) return;
      state.active = decodeURIComponent(el.dataset.tab); renderActive(); renderTabs(true);
      _avisar({ tipo: 'activo', path: state.active });
    }));
    tabs.querySelectorAll('[data-close]').forEach(x => x.addEventListener('click', e => { e.stopPropagation(); cerrarTab(decodeURIComponent(x.dataset.close)); }));
    $('jw-ed-maxbtn').classList.toggle('on', !!contentEl()?.classList.contains('jw-ed-max'));
    $('jw-ed-maxbtn').addEventListener('click', () => {
      const c = contentEl(); c.classList.toggle('jw-ed-max');
      $('jw-ed-maxbtn').classList.toggle('on', c.classList.contains('jw-ed-max'));
      relayoutTerms();
    });
    $('jw-ed-closebtn').addEventListener('click', cerrar);
    $('jw-ed-diffbtn').disabled = !state.active;
    $('jw-ed-diffbtn').addEventListener('click', () => {
      if (!state.active) return;
      global.JarvisDock?.open?.('review');
      global.JarvisReview?.verArchivo?.(state.active);
    });
    $('jw-ed-copybtn').disabled = !state.active;
    $('jw-ed-copybtn').addEventListener('click', async () => {
      if (!state.active) return;
      try { await navigator.clipboard.writeText(state.active); global.toast?.(_t('Ruta copiada'), 'ok'); }
      catch (_) { global.toast?.(state.active, 'info'); }
    });
    wireTabReorder();
    if (!skipScroll) {
      // La pestaña activa tiene que quedar COMPLETA a la vista: se repite tras el layout y tras la animación
      // de ancho del panel (al medir antes, la lista todavía es angosta y la pestaña queda cortada).
      const verActiva = () => $('jw-ed-tablist')?.querySelector('.ed-tab.active')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      verActiva(); requestAnimationFrame(verActiva); setTimeout(verActiva, 340);
    }
  }
  function cerrarTab(path) {
    state.open = state.open.filter(t => t.path !== path);
    if (state.active === path) {
      const nx = state.open[state.open.length - 1];
      // Cerrar la ÚLTIMA pestaña NO sale del editor (eso es solo el botón "cerrar editor"):
      // deja el editor abierto con un mensaje de vacío. Así tampoco redimensiona las terminales.
      if (nx) { state.active = nx.path; renderActive(); renderTabs(); }
      else { state.active = null; renderTabs(true); _renderEmpty(); }
      _avisar({ tipo: 'activo', path: state.active });
    } else renderTabs();
  }
  function _renderEmpty() {
    const body = $('jw-ed-body');
    if (body) body.innerHTML = `<div class="ed-msg ed-empty">${IC.folderOpen}<div class="ed-empty-txt"><b>${esc(_t('Ningún archivo abierto'))}</b><span>${esc(_t('Elegí un archivo en «Archivos» para verlo o editarlo.'))}</span></div></div>`;
    _renderStatus(null);
  }

  // ════════════════ reorder de pestañas ════════════════
  let _reorderWired = false;
  function wireTabReorder() {
    if (_reorderWired) return; _reorderWired = true;
    const host = $('jw-ed-tabs');
    host.addEventListener('pointerdown', e => {
      const tab = e.target.closest('.ed-tab');
      if (!tab || e.target.closest('[data-close]')) return;
      const list = $('jw-ed-tablist');
      const items = [...list.querySelectorAll('.ed-tab')];
      const from = items.indexOf(tab);
      if (items.length < 2 || from < 0) return;
      const rects = items.map(el => el.getBoundingClientRect());
      const centers0 = rects.map(r => r.left + r.width / 2);
      const draggedOuter = rects[from].width;
      const scroll0 = list.scrollLeft, startX = e.clientX;
      let started = false, to = from, raf = null, px = startX;
      const frame = () => {
        const lr = list.getBoundingClientRect(), EDGE = 48, MAX = 17, maxScroll = list.scrollWidth - list.clientWidth;
        if (px < lr.left + EDGE && list.scrollLeft > 0) list.scrollLeft = Math.max(0, list.scrollLeft - MAX * Math.min(1, (lr.left + EDGE - px) / EDGE));
        else if (px > lr.right - EDGE && list.scrollLeft < maxScroll) list.scrollLeft = Math.min(maxScroll, list.scrollLeft + MAX * Math.min(1, (px - (lr.right - EDGE)) / EDGE));
        const sd = list.scrollLeft - scroll0;
        const dc = centers0[from] + (px - startX);
        let nt = from;
        for (let i = 0; i < centers0.length; i++) { if (i === from) continue; const ci = centers0[i] - sd; if (i < from && dc < ci) nt = Math.min(nt, i); if (i > from && dc > ci) nt = Math.max(nt, i); }
        to = nt;
        for (let i = 0; i < items.length; i++) { if (i === from) continue; let dx = 0; if (from < to && i > from && i <= to) dx = -draggedOuter; else if (from > to && i < from && i >= to) dx = draggedOuter; items[i].style.transform = dx ? `translateX(${dx}px)` : ''; }
        items[from].style.transform = `translateX(${(px - startX + sd).toFixed(1)}px)`;
        raf = requestAnimationFrame(frame);
      };
      const move = ev => {
        px = ev.clientX;
        if (!started) { if (Math.abs(ev.clientX - startX) < 4) return; started = true; tab.classList.add('reordering'); list.classList.add('reordering-active'); document.body.style.userSelect = 'none'; try { tab.setPointerCapture(ev.pointerId); } catch (_) {} raf = requestAnimationFrame(frame); }
        ev.preventDefault();
      };
      const up = () => {
        document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up);
        document.body.style.userSelect = '';
        if (!started) return;
        if (raf) { cancelAnimationFrame(raf); raf = null; }
        _reorderEndAt = performance.now();
        const sl = list.scrollLeft;
        const firsts = {}; items.forEach(el => { firsts[el.dataset.tab] = el.getBoundingClientRect().left; });
        if (to !== from) { const [it] = state.open.splice(from, 1); state.open.splice(to, 0, it); }
        renderTabs(true);
        const list2 = $('jw-ed-tablist'); list2.scrollLeft = sl; list2.classList.add('reordering-active');
        const news = [...list2.querySelectorAll('.ed-tab')];
        news.forEach(el => { const first = firsts[el.dataset.tab]; if (first == null) return; const dx = first - el.getBoundingClientRect().left; if (Math.abs(dx) < 0.5) return; el.style.transition = 'none'; el.style.transform = `translateX(${dx}px)`; });
        requestAnimationFrame(() => { news.forEach(el => { el.style.transition = 'transform .2s var(--ez)'; el.style.transform = ''; }); setTimeout(() => { news.forEach(el => { el.style.transition = ''; }); list2.classList.remove('reordering-active'); }, 230); });
      };
      document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
    });
  }

  // ════════════════ divisor contra las terminales (ancho recordado por proyecto) ════════════════
  function wireSplitter() {
    const sp = $('jw-editor-split'), ed = editorEl(); if (!sp || !ed) return;
    let drag = false, x0, w0;
    sp.addEventListener('pointerdown', e => {
      drag = true; x0 = e.clientX; w0 = parseFloat(getComputedStyle(ed).width);
      sp.classList.add('drag'); try { sp.setPointerCapture(e.pointerId); } catch (_) {}
      document.body.style.userSelect = 'none'; setInteract(true);
    });
    sp.addEventListener('pointermove', e => {
      if (!drag) return;
      const d = -(e.clientX - x0) / _z();   // el editor está a la DERECHA del divisor
      const cw = _espacioW();
      const w = Math.max(320, Math.min(cw * 0.72, w0 + d));
      ed.style.width = w + 'px'; state.w = w;
      sp.dataset.px = `${Math.round(w)} px`;
      relayoutTerms();
    });
    const fin = e => {
      if (!drag) return; drag = false; sp.classList.remove('drag');
      document.body.style.userSelect = ''; try { sp.releasePointerCapture(e.pointerId); } catch (_) {}
      try { localStorage.setItem(_kAncho(), String(Math.round(state.w))); } catch (_) {}
      setInteract(false); relayoutTerms();
    };
    sp.addEventListener('pointerup', fin);
    sp.addEventListener('pointercancel', fin);
    sp.addEventListener('dblclick', () => {   // doble click: vuelve al ancho por defecto
      state.w = anchoInicial(NaN, _espacioW());
      ed.style.width = state.w + 'px';
      try { localStorage.removeItem(_kAncho()); } catch (_) {}
      relayoutTerms();
    });
  }

  // La rama y las marcas M/A de las pestañas siguen al estado git de «Archivos».
  global.addEventListener('jarvis:git-archivos', () => {
    if (!state.editorOpen) return;
    renderTabs(true);
    if (state.active) { _renderStatus(_cache[state.active] || null); _cargarHunks(state.active); }
  });

  // ── init ──
  function init() { wireSplitter(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // Cierra la pestaña de un archivo (si está abierto) y limpia su buffer — lo usa el
  // borrado de «Archivos» para que no quede una pestaña de un archivo ya eliminado.
  function cerrarArchivo(path) {
    if (_cache[path]) delete _cache[path];
    if (state.open.find(t => t.path === path)) cerrarTab(path);
  }
  global.JarvisSlideEditor = { abrirArchivo, cerrar, toggle, onProjectChanged, isOpen, isDirty, hayDirty, confirmarDescarteSiSucio, cerrarArchivo, _pure: pure };
})(typeof window !== 'undefined' ? window : globalThis);
