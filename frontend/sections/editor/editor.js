// JARVIS — window.JarvisEditor: the files open in the panel's «Archivos» tab. The tree
// (sections/files/) gives way to the file; small tabs, a way back, one line at the foot.
//
// Nobody's work is lost: a file that changed on disk is read again by itself, and if it
// had something unsaved here it says so and lets the person choose. Saving sends the
// version that was read; the server refuses when the disk has another one (409).
// Each open file keeps its own textarea while it is open: undo, selection and scroll stay.
(function (global) {
  'use strict';
  const P = global.JarvisEditorPure;
  const esc = P.esc;
  const T = (tpl, v) => {
    const s = global.JarvisI18n?.t ? global.JarvisI18n.t(tpl) : tpl;
    return v ? s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : s;
  };
  const ico = (n, px = 16) => (global.icon ? global.icon(n, px) : '');
  const ATRAS = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14.5 6-6 6 6 6"/></svg>';
  const SIN_COLOR = 400_000;            // characters: beyond this, plain text

  let _pid = null, _docs = [], _activo = null, _vista = 'arbol', _el = null;
  const pane = () => document.getElementById('jw-pane-files');
  const doc = (path) => _docs.find((d) => d.path === path) || null;
  const nombreDe = (p) => p.slice(p.lastIndexOf('/') + 1);
  const carpetaDe = (p) => p.slice(0, Math.max(0, p.lastIndexOf('/')));
  const sucio = (d) => !!d.ta && d.ta.value !== d.guardado;
  const api = (ruta) => `/api/projects/${encodeURIComponent(_pid)}/files${ruta}`;
  const kAbiertos = () => `jarvis.editor.abiertos.${_pid}`;

  function _recordar() {
    try {
      if (_docs.length) localStorage.setItem(kAbiertos(), JSON.stringify({ rutas: _docs.map((d) => d.path), activo: _activo, vista: _vista }));
      else localStorage.removeItem(kAbiertos());
    } catch (_) { /* no storage */ }
  }
  /** The tree shows which file is open and which ones are not saved. */
  function _avisar() {
    global.dispatchEvent(new CustomEvent('jw-editor', { detail: { activo: _vista === 'archivo' ? _activo : null, sucios: _docs.filter(sucio).map((d) => d.path) } }));
  }

  // ── The frame ─────────────────────────────────────────────────────
  function _armar() {
    const p = pane();
    if (!p || _el) return;
    _el = document.createElement('section');
    _el.className = 'ed';
    _el.innerHTML = `<div class="ed-tira">
        <button class="btn-icon btn-icon--sm" type="button" data-ed="arbol" aria-label="Ver todos los archivos" data-tip="Ver todos los archivos">${ATRAS}</button>
        <div class="ed-tabs" role="tablist" data-i18n-skip></div>
        <button class="btn-icon btn-icon--sm" type="button" data-ed="mas" aria-haspopup="menu" aria-label="Más acciones" data-tip="Más acciones">${ico('dots-h')}</button>
      </div>
      <div class="ed-aviso" role="status" hidden></div>
      <div class="ed-cuerpo" data-i18n-skip></div>
      <footer class="ed-pie"></footer>`;
    p.appendChild(_el);
    _el.addEventListener('click', _click);
    _el.querySelector('.ed-tabs').addEventListener('auxclick', (e) => {
      const t = e.button === 1 && e.target.closest('.ed-tab');
      if (t) { e.preventDefault(); cerrar(t.dataset.path); }
    });
  }
  const $ = (s) => _el.querySelector(s);

  function _click(e) {
    const t = e.target.closest('.ed-tab'), b = e.target.closest('[data-ed]');
    const que = b?.dataset.ed, d = doc(_activo);
    if (que === 'cerrar') { cerrar(t.dataset.path); return; }
    if (t) { _activar(t.dataset.path); return; }
    if (que === 'arbol') verArbol();
    else if (que === 'mas') _menu(b, e.detail === 0);
    else if (!d) return;
    else if (que === 'guardar') guardar(d);
    else if (que === 'cambios') { global.JarvisDock?.open?.('review'); global.JarvisReview?.verArchivo?.(d.path); }
    else if (que === 'diferencias') _verDiferencias(d);
    else if (que === 'lo-mio') _quedarmeConLoMio(d);
    else if (que === 'lo-del-disco') _traerDelDisco(d);
    else if (que === 'cerrar-este') cerrar(d.path);
    else if (que === 'forzar') _cargar(d, true);
  }
  function _menu(ancla, teclado) {
    const d = doc(_activo);
    if (!d) return;
    global.ui.menu(ancla, [
      ...(d.ta ? [{ label: T('Buscar en este archivo'), icon: 'search', kbd: 'Ctrl F', onSelect: () => _buscar(d) }] : []),
      { label: T('Copiar la ruta'), icon: 'copy', onSelect: () => navigator.clipboard.writeText(d.path).then(() => global.toast?.(T('Ruta copiada'), 'success'), () => global.toast?.(d.path, 'info')) },
      ...(_docs.length > 1 ? ['-', { label: T('Cerrar los demás'), icon: 'x', onSelect: () => _cerrarVarios(_docs.filter((x) => x !== d)) }] : []),
    ], { alinear: 'end', teclado });
  }

  // ── Which one is in sight ─────────────────────────────────────────
  function _poner(vista) {
    _vista = _docs.length ? vista : 'arbol';
    const p = pane();
    if (p) p.dataset.vista = _vista;
    global.JarvisDock?.pedirLugar?.('archivo', _docs.length > 0, _pid);
    _recordar();
    _avisar();
  }
  function verArbol() { _poner('arbol'); }

  function _activar(path) {
    const d = doc(path);
    if (!d) return;
    _activo = path;
    _armar();
    if (d.estado === 'nuevo') _cargar(d);
    for (const x of _docs) if (x.el) x.el.hidden = x !== d;
    _pintar();
    _poner('archivo');
    d.alMostrar?.();
  }

  function _pintar() {
    if (!_el) return;
    const repetido = (d) => _docs.some((x) => x !== d && nombreDe(x.path) === nombreDe(d.path));
    $('.ed-tabs').innerHTML = _docs.map((d) => `<div class="ed-tab${sucio(d) ? ' sucio' : ''}" role="tab" tabindex="-1" aria-selected="${d.path === _activo}" data-path="${esc(d.path)}" data-tip="${esc(d.path)}">
      <span>${esc(nombreDe(d.path))}${repetido(d) ? `<small>${esc(nombreDe(carpetaDe(d.path)) || '/')}</small>` : ''}</span>
      <button type="button" class="btn-icon btn-icon--sm" data-ed="cerrar" tabindex="-1" aria-label="${esc(T('Cerrar {n}', { n: nombreDe(d.path) }))}">${ico('x', 12)}</button></div>`).join('');
    $('.ed-tab[aria-selected="true"]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    _pintarAviso();
    _pintarPie();
  }

  function _pintarAviso() {
    const d = doc(_activo), n = $('.ed-aviso');
    const boton = (que, texto) => `<button type="button" class="btn btn--sm" data-ed="${que}">${esc(texto)}</button>`;
    let texto = '', botones = '', clase = '';
    if (d?.choque?.tipo === 'cambio') {
      texto = T('Cambió en el disco mientras lo editabas.');
      botones = boton('diferencias', T('Ver diferencias')) + boton('lo-mio', T('Quedarme con lo mío')) + boton('lo-del-disco', T('Traer lo del disco'));
      clase = ' ed-aviso--ojo';
    } else if (d?.choque) {
      texto = T('Alguien lo borró del disco.');
      botones = boton('lo-mio', T('Guardarlo de nuevo')) + boton('cerrar-este', T('Cerrar'));
      clase = ' ed-aviso--ojo';
    } else if (d?.soloLectura && !d.binario) texto = d.motivo;
    n.hidden = !texto;
    n.className = 'ed-aviso' + clase;
    n.innerHTML = texto ? `<span>${esc(texto)}</span>${botones ? `<div>${botones}</div>` : ''}` : '';
  }

  function _pintarPie() {
    const d = doc(_activo), pie = $('.ed-pie');
    if (!d) { pie.innerHTML = ''; return; }
    const cambio = global.JarvisArchivos?.estado?.(d.path), s = sucio(d);
    pie.innerHTML = `<span class="ed-ruta" data-i18n-skip data-tip="${esc(d.path)}"><bdi>${esc(d.path)}</bdi></span>`
      + (d.info ? `<span class="ed-info">${esc(d.info)}</span>` : '')
      + (s ? `<span class="ed-info">${esc(T('Sin guardar'))}</span><button type="button" class="btn btn--sm" data-ed="guardar" data-tip-kbd="Ctrl S" data-tip="${esc(T('Guardar en el disco'))}"${d.guardando ? ' aria-busy="true"' : ''}>${esc(T('Guardar archivo'))}</button>`
        : d.recien ? `<span class="ed-info">${esc(T('Guardado'))}</span>`
          : cambio ? `<button type="button" class="btn btn--ghost btn--sm" data-ed="cambios">${esc(T('Ver cambios'))}</button>` : '')
      + (d.ta ? '<span class="ed-pos" data-i18n-skip></span>' : '');
    d.posicion?.();
  }
  /** The person typed: only what depends on «saved or not» is painted again. */
  function _alEscribir(d) {
    const s = sucio(d);
    if (s === d.eraSucio) return;
    d.eraSucio = s;
    d.recien = false;
    for (const t of _el.querySelectorAll('.ed-tab')) if (t.dataset.path === d.path) t.classList.toggle('sucio', s);
    if (d.path === _activo) _pintarPie();
    _avisar();
  }

  // ── Opening ───────────────────────────────────────────────────────
  /** The one way in: JarvisAbrirArchivo(path, line, col). */
  function abrir(path, { linea, col } = {}) {
    if (!path || !_pid) return;
    let d = doc(path);
    if (!d) {
      d = { path, estado: 'nuevo' };
      _docs.push(d);
      const sobra = _docs.length > 12 && _docs.find((x) => x !== d && x.path !== _activo && !sucio(x));   // the oldest without anything to lose
      if (sobra) _soltar(sobra);
    }
    d.ir = { linea, col: col || 1 };
    _activar(path);
    if (d.estado === 'error') _cargar(d);
  }

  const _cartel = (d, icono, titulo, desc = '', boton = '') => {
    d.el.innerHTML = `<div class="empty-state">${ico(icono, 20)}<p class="empty-state__title">${esc(titulo)}</p>${desc ? `<p class="empty-state__desc">${esc(desc)}</p>` : ''}${boton}</div>`;
  };
  async function _cargar(d, forzar) {
    const pid = _pid;
    d.estado = 'cargando';
    if (!d.el) {
      d.el = document.createElement('div');
      d.el.className = 'ed-doc';
      $('.ed-cuerpo').appendChild(d.el);
    }
    d.el.innerHTML = '<div class="ed-cargando"><span class="spinner"></span></div>';
    let r, x = null;
    try {
      r = await fetch(api(`/read?path=${encodeURIComponent(d.path)}${forzar ? '&force=true' : ''}`));
      x = await r.json();
    } catch (_) { /* below */ }
    if (pid !== _pid || !_docs.includes(d)) return;
    if (!r?.ok || !x) {
      d.estado = 'error';
      if (r?.status === 404 && d.recordado) { _soltar(d); _seguir(); return; }      // it was open last time and is gone
      if (r?.status === 413) {
        _cartel(d, 'file', T('Es un archivo muy grande'), T('Puede ir lento mientras lo tengas abierto.'),
          forzar ? '' : `<div class="empty-state__actions"><button type="button" class="btn" data-ed="forzar">${esc(T('Abrirlo igual'))}</button></div>`);
      } else _cartel(d, 'alert', r?.status === 404 ? T('Ese archivo no está') : T('No se pudo abrir el archivo'), d.path);
      return;
    }
    _recibir(d, x);
  }

  function _recibir(d, x) {
    d.estado = 'listo';
    d.recordado = false;
    _anotar(d, x);
    if (x.binary) _montarBinario(d, x); else _montarTexto(d, x);
    if (d.path === _activo) { _pintarAviso(); _pintarPie(); d.alMostrar?.(); }
    if (d.ta) _tramos(d);
  }
  function _anotar(d, x) {
    Object.assign(d, { version: x.version, mtime: x.mtime, size: x.size, binario: !!x.binary, soloLectura: !!x.solo_lectura, motivo: x.motivo || '', choque: null });
  }

  function _montarBinario(d, x) {
    d.ta = null;
    const peso = x.size < 1024 ? `${x.size} B` : x.size < 1048576 ? `${Math.round(x.size / 1024)} KB` : `${(x.size / 1048576).toFixed(1)} MB`;
    d.info = peso;
    if (x.kind !== 'image') { _cartel(d, 'file', T('No es un archivo de texto'), x.motivo); return; }
    const img = document.createElement('img');
    img.alt = d.path;
    img.src = api(`/raw?path=${encodeURIComponent(d.path)}&v=${x.mtime}`);
    img.onload = () => { d.info = `${img.naturalWidth} × ${img.naturalHeight} · ${peso}`; if (d.path === _activo) _pintarPie(); };
    img.onerror = () => _cartel(d, 'image', T('No se pudo mostrar la imagen'), d.path);
    d.el.innerHTML = '<div class="ed-imagen"></div>';
    d.el.firstChild.appendChild(img);
  }

  /** Changed since the last version: the bars of the margin. */
  function _tramos(d) {
    const pid = _pid;
    fetch(api(`/git-diff?path=${encodeURIComponent(d.path)}`)).then((r) => (r.ok ? r.json() : null)).then((x) => {
      if (!x || pid !== _pid) return;
      d.marcas = P.marcasDe(x.hunks);
      d.margen?.();
    }).catch(() => {});
  }

  // ── The text ──────────────────────────────────────────────────────
  // A transparent textarea over the coloured text and the numbers; the textarea scrolls
  // and the other two follow. Same font, line height and padding in the three.
  function _montarTexto(d, x) {
    d.info = '';
    d.guardado = x.content;
    d.marcas = d.marcas || {};
    const fam = x.content.length > SIN_COLOR ? 'texto' : P.familia(x.language);
    d.unidad = P.sangriaDe(x.content);
    d.el.innerHTML = `<div class="ce"><div class="ce-margen" aria-hidden="true"></div>
      <div class="ce-capa" aria-hidden="true"><div class="ce-aca"></div><div class="ce-lineas"></div></div>
      <textarea class="ce-texto" wrap="off" spellcheck="false" autocomplete="off" autocapitalize="off" autocorrect="off" aria-label="${esc(d.path)}"${d.soloLectura ? ' readonly' : ''}></textarea>
      <div class="ce-buscar" hidden><span class="input-wrap">${ico('search', 14)}<input class="input input--sm" type="text" spellcheck="false" autocomplete="off" placeholder="${esc(T('Buscar en este archivo'))}" aria-label="${esc(T('Buscar en este archivo'))}"></span>
        <span class="ce-n"></span>
        <button type="button" class="btn-icon btn-icon--sm" data-b="-1" aria-label="${esc(T('Anterior'))}" data-tip="${esc(T('Anterior'))}" data-tip-kbd="Shift Enter"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg></button>
        <button type="button" class="btn-icon btn-icon--sm" data-b="1" aria-label="${esc(T('Siguiente'))}" data-tip="${esc(T('Siguiente'))}" data-tip-kbd="Enter"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>
        <button type="button" class="btn-icon btn-icon--sm" data-b="x" aria-label="${esc(T('Cerrar'))}" data-tip="${esc(T('Cerrar'))}" data-tip-kbd="Esc">${ico('x', 14)}</button></div></div>`;
    const q = (s) => d.el.querySelector(s);
    const ta = d.ta = q('.ce-texto'), margen = q('.ce-margen'), capa = q('.ce-capa'), aca = q('.ce-aca'), caja = q('.ce-lineas');
    ta.value = x.content;
    d.eraSucio = false;

    // Only the lines that changed are coloured and painted again.
    let lineas = [];
    const molde = document.createElement('template');
    d.lineas = () => lineas;
    const pintar = () => {
      const ahora = ta.value.split('\n'), antes = lineas, min = Math.min(ahora.length, antes.length);
      let p = 0, z = 0;
      while (p < min && antes[p].s === ahora[p]) p++;
      while (z < min - p && antes[antes.length - 1 - z].s === ahora[ahora.length - 1 - z]) z++;
      let e = p ? antes[p - 1].sale : '';
      const medio = [], html = [];
      for (let i = p; i < ahora.length - z; i++) {
        const r = P.resaltar(ahora[i], fam, e);
        medio.push({ s: ahora[i], entra: e, sale: r.estado });
        html.push(`<div>${r.html}\n</div>`);
        e = r.estado;
      }
      const sigue = antes[antes.length - z]?.n || null;
      for (let i = p; i < antes.length - z; i++) antes[i].n.remove();
      molde.innerHTML = html.join('');
      [...molde.content.children].forEach((n, i) => { medio[i].n = n; });
      caja.insertBefore(molde.content, sigue);
      lineas = [...antes.slice(0, p), ...medio, ...antes.slice(antes.length - z)];
      // A comment opened or closed above changes the ones below until they agree.
      for (let i = p + medio.length; i < lineas.length && lineas[i].entra !== e; i++) {
        const l = lineas[i], r = P.resaltar(l.s, fam, e);
        l.entra = e; l.sale = e = r.estado;
        l.n.innerHTML = r.html + '\n';
      }
    };
    let firma = '';
    d.margen = () => {
      const f = `${lineas.length}|${JSON.stringify(d.marcas)}`;
      if (f === firma) return;
      firma = f;
      margen.innerHTML = lineas.map((_, i) => `<i${d.marcas[i + 1] ? ` class="${d.marcas[i + 1]}"` : ''}>${i + 1}</i>`).join('');
      margen.scrollTop = ta.scrollTop;
      d.el.firstChild.style.setProperty('--cifras', String(lineas.length).length);
      d.posicion();
    };
    let fila = -1;
    d.posicion = () => {
      const antes = ta.value.slice(0, ta.selectionStart), n = antes.split('\n').length - 1;
      margen.children[fila]?.classList.remove('aca');
      margen.children[n]?.classList.add('aca');
      fila = n;
      aca.style.setProperty('--fila', n);
      if (d.path === _activo) {
        const pos = _el.querySelector('.ed-pos');
        if (pos) pos.textContent = T('Lín. {l}, col. {c}', { l: n + 1, c: antes.length - antes.lastIndexOf('\n') });
      }
    };
    const seguir = () => { capa.scrollTop = margen.scrollTop = ta.scrollTop; capa.scrollLeft = ta.scrollLeft; };
    d.repintar = () => { pintar(); d.margen(); d.posicion(); seguir(); };
    d.alMostrar = () => {
      seguir();
      if (!d.ir) return;
      const { linea, col } = d.ir;
      d.ir = null;
      if (!linea) { ta.focus({ preventScroll: true }); if (!ta.scrollTop && ta.selectionEnd === ta.value.length) ta.setSelectionRange(0, 0); d.posicion(); return; }
      const n = Math.min(Math.max(1, parseInt(linea, 10) || 1), lineas.length) - 1;
      let off = 0;
      for (let i = 0; i < n; i++) off += lineas[i].s.length + 1;
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(off + Math.min(Math.max(1, col) - 1, lineas[n].s.length), off + Math.min(Math.max(1, col) - 1, lineas[n].s.length));
      _alCentro(d, n);
      d.posicion();
      aca.classList.remove('ce-destello'); void aca.offsetWidth; aca.classList.add('ce-destello');
    };

    ta.addEventListener('scroll', seguir);
    ta.addEventListener('input', () => { d.repintar(); _alEscribir(d); });
    ta.addEventListener('keyup', d.posicion);
    ta.addEventListener('pointerup', () => setTimeout(d.posicion));
    ta.addEventListener('keydown', (e) => _tecla(d, e));
    _armarBuscar(d);
    d.repintar();
  }
  function _alCentro(d, n) {
    const alto = d.el.querySelector('.ce-lineas').firstElementChild.offsetHeight;
    d.ta.scrollTop = Math.max(0, n * alto - d.ta.clientHeight / 2);
  }

  /** Writes through the browser's own editing, so Ctrl+Z takes it back. */
  function _escribir(ta, desde, hasta, texto) {
    ta.focus({ preventScroll: true });       // execCommand goes to what has the focus
    ta.setSelectionRange(desde, hasta);
    if (!document.execCommand(texto ? 'insertText' : 'delete', false, texto)) {
      ta.setRangeText(texto, desde, hasta, 'end');
      ta.dispatchEvent(new Event('input'));
    }
  }
  function _tecla(d, e) {
    const ta = d.ta, mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && !e.shiftKey && /^[sf]$/i.test(e.key)) {
      e.preventDefault(); e.stopPropagation();
      if (e.key.toLowerCase() === 's') guardar(d); else _buscar(d);
      return;
    }
    if (d.soloLectura || mod || e.altKey || e.isComposing) return;
    const { selectionStart: a, selectionEnd: b, value } = ta;
    if (e.key === 'Tab') {
      e.preventDefault();
      if (!e.shiftKey && !value.slice(a, b).includes('\n')) { _escribir(ta, a, b, d.unidad); return; }
      const r = P.sangrar(value, a, b, d.unidad, e.shiftKey);
      if (r) { _escribir(ta, r.desde, r.hasta, r.nuevo); ta.setSelectionRange(r.ini, r.fin); }
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const r = P.alEntrar(value, a, d.unidad);
      _escribir(ta, a, b, r.texto);
      if (r.atras) ta.setSelectionRange(ta.selectionStart - r.atras, ta.selectionStart - r.atras);
      _aLaVista(d);
    }
  }
  /** Text put in by code doesn't scroll to the caret by itself. */
  function _aLaVista(d) {
    d.posicion();
    const alto = d.el.querySelector('.ce-lineas').firstElementChild.offsetHeight, y = (d.ta.value.slice(0, d.ta.selectionStart).split('\n').length) * alto;
    if (y + alto * 2 > d.ta.scrollTop + d.ta.clientHeight) d.ta.scrollTop = y + alto * 2 - d.ta.clientHeight;
    d.ta.scrollLeft = 0;
  }

  // ── Search in the file (Ctrl+F) ───────────────────────────────────
  function _rango(linea, col, largo) {
    const r = document.createRange(), andar = document.createTreeWalker(linea, NodeFilter.SHOW_TEXT);
    let n, visto = 0, empezo = false;
    while ((n = andar.nextNode())) {
      if (!empezo && visto + n.length > col) { r.setStart(n, col - visto); empezo = true; }
      if (empezo && visto + n.length >= col + largo) { r.setEnd(n, col + largo - visto); return r; }
      visto += n.length;
    }
    return null;
  }
  function _armarBuscar(d) {
    const barra = d.el.querySelector('.ce-buscar'), inp = barra.querySelector('input'), cuenta = barra.querySelector('.ce-n');
    let halla = [], i = -1;
    const marcar = () => {
      if (!global.CSS?.highlights) return;
      CSS.highlights.delete('ed-halla'); CSS.highlights.delete('ed-actual');
      if (barra.hidden || !halla.length) return;
      const largo = inp.value.length, lineas = d.lineas();
      const rangos = halla.slice(0, 1000).map((h) => _rango(lineas[h.fila].n, h.col, largo)).filter(Boolean);
      CSS.highlights.set('ed-halla', new Highlight(...rangos));
      const este = _rango(lineas[halla[i].fila].n, halla[i].col, largo);
      if (este) { const h = new Highlight(este); h.priority = 1; CSS.highlights.set('ed-actual', h); }
    };
    const ir = (n) => {
      if (halla.length) { i = (n + halla.length) % halla.length; _alCentro(d, halla[i].fila); }
      cuenta.textContent = !inp.value ? '' : halla.length ? `${i + 1}/${halla.length}` : T('Nada');
      marcar();
    };
    const buscar = () => {
      const q = inp.value.toLowerCase();
      halla = [];
      if (q) d.lineas().forEach((l, fila) => { const s = l.s.toLowerCase(); for (let c = s.indexOf(q); c >= 0; c = s.indexOf(q, c + q.length)) halla.push({ fila, col: c }); });
      const desde = d.ta.value.slice(0, d.ta.selectionStart).split('\n').length - 1;
      ir(Math.max(0, halla.findIndex((h) => h.fila >= desde)));
    };
    const cerrarla = () => {
      const h = halla[i], largo = inp.value.length;
      barra.hidden = true;
      marcar();
      d.ta.focus({ preventScroll: true });
      if (h) { const off = d.lineas().slice(0, h.fila).reduce((n, l) => n + l.s.length + 1, 0) + h.col; d.ta.setSelectionRange(off, off + largo); d.posicion(); }
    };
    d.buscar = () => {
      const sel = d.ta.value.slice(d.ta.selectionStart, d.ta.selectionEnd);
      if (sel && !sel.includes('\n')) inp.value = sel;
      barra.hidden = false;
      inp.focus(); inp.select();
      buscar();
    };
    inp.addEventListener('input', buscar);
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); ir(i + (e.shiftKey ? -1 : 1)); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrarla(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); e.stopPropagation(); inp.select(); }
    });
    barra.addEventListener('mousedown', (e) => {
      const b = e.target.closest('[data-b]');
      if (!b) return;
      e.preventDefault();
      if (b.dataset.b === 'x') cerrarla(); else ir(i + Number(b.dataset.b));
    });
  }
  function _buscar(d) { d.buscar?.(); }

  // ── Saving ────────────────────────────────────────────────────────
  /** → true if it is on disk. */
  async function guardar(d, forzado) {
    if (!d.ta || (!forzado && !sucio(d))) return true;
    if (d.soloLectura) { global.toast?.(d.motivo, 'warning'); return false; }
    if (d.guardando) return d.guardando;
    if (d.choque && !forzado) { global.toast?.(T('Primero elegí qué hacer con lo que cambió en el disco.'), 'warning'); return false; }
    const texto = d.ta.value, pid = _pid;
    d.guardando = (async () => {
      let r, x = null;
      try {
        r = await fetch(api('/save'), { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: d.path, content: texto, ...(forzado?.crear ? { crear: true } : { version: forzado?.version || d.version }) }) });
        x = await r.json();
      } catch (_) { /* below */ }
      if (r?.ok && x) {
        Object.assign(d, { guardado: texto, version: x.version, mtime: x.mtime, size: x.size, choque: null, recien: true });
        clearTimeout(d.reloj);
        d.reloj = setTimeout(() => { d.recien = false; if (_el && d.path === _activo) _pintarPie(); }, 2500);
        if (pid === _pid) { _tramos(d); global.JarvisArchivos?.recargarGit?.(); }
        return true;
      }
      if (x?.codigo === 'cambio' || x?.codigo === 'borrado') { _chocar(d, x.codigo, x.actual); return false; }
      if (x?.codigo === 'solo_lectura') { d.soloLectura = true; d.motivo = x.detail; }
      global.toast?.(typeof x?.detail === 'string' ? x.detail : T('No se pudo guardar. Lo que escribiste sigue acá.'), 'error');
      return false;
    })();
    if (_el && d.path === _activo) _pintarPie();
    const ok = await d.guardando;
    d.guardando = null;
    d.eraSucio = null;
    if (_el && _docs.includes(d)) { _alEscribir(d); if (d.path === _activo) { _pintarAviso(); _pintarPie(); } }
    return ok;
  }

  // ── What happens on disk ──────────────────────────────────────────
  function _chocar(d, tipo, actual) {
    d.choque = { tipo, actual };
    if (d.path === _activo) _pintarAviso();
  }
  /** Puts `x` (what /files/read gives) where the old text was, caret in its line. */
  function _reemplazar(d, x) {
    const ta = d.ta, lin = ta.value.slice(0, ta.selectionStart).split('\n'), arriba = ta.scrollTop, izq = ta.scrollLeft;
    ta.value = x.content;
    const ls = x.content.split('\n'), n = Math.min(lin.length, ls.length) - 1;
    const pos = ls.slice(0, n).reduce((s, l) => s + l.length + 1, 0) + Math.min(lin.at(-1).length, ls[n].length);
    ta.setSelectionRange(pos, pos);
    d.guardado = x.content;
    ta.readOnly = !!x.solo_lectura;
    _anotar(d, x);
    d.repintar();
    ta.scrollTop = arriba; ta.scrollLeft = izq;
    d.eraSucio = null;
    _alEscribir(d);
    _tramos(d);
  }
  /** {path: [mtime, size] | null} from the poll of «Archivos». */
  async function alDisco(disco) {
    const pid = _pid;
    for (const d of [..._docs]) {
      const ahora = disco[d.path];
      if (ahora === undefined || d.estado !== 'listo' || d.guardando) continue;
      if (ahora === null) { if (d.choque?.tipo !== 'borrado') _chocar(d, 'borrado', null); continue; }
      if (d.choque?.tipo !== 'borrado' && ahora[0] === d.mtime && ahora[1] === d.size) continue;
      if (d.choque?.visto === ahora.join()) continue;
      const r = await fetch(api(`/read?path=${encodeURIComponent(d.path)}${d.version ? `&version=${encodeURIComponent(d.version)}` : ''}`)).catch(() => null);
      const x = r?.ok ? await r.json().catch(() => null) : null;
      if (pid !== _pid || !_docs.includes(d)) return;
      if (!x || d.guardando) continue;
      if (x.igual) { Object.assign(d, { mtime: x.mtime, size: x.size, choque: null }); if (d.path === _activo) _pintarAviso(); continue; }
      if (x.binary || !d.ta) { if (!d.ta || !sucio(d)) _recibir(d, x); continue; }
      if (!sucio(d)) _reemplazar(d, x);
      else if (x.content === d.ta.value) { d.guardado = x.content; _anotar(d, x); d.eraSucio = null; _alEscribir(d); }
      else { _chocar(d, 'cambio', x); d.choque.visto = ahora.join(); }
      if (d.path === _activo) { _pintarAviso(); _pintarPie(); }
    }
  }

  async function _quedarmeConLoMio(d) {
    const c = d.choque;
    if (!c || !(await guardar(d, c.tipo === 'borrado' ? { crear: true } : { version: c.actual.version })) || c.tipo === 'borrado') return;
    global.toast?.(T('Quedó lo tuyo'), 'success', 10000, { accion: { texto: T('Volver a lo del disco'), alHacer: () => {
      if (!_docs.includes(d)) return;
      _escribir(d.ta, 0, d.ta.value.length, c.actual.content);
      guardar(d);
    } } });
  }
  function _traerDelDisco(d) {
    const mio = d.ta.value, x = d.choque?.actual;
    if (!x || x.binary) return;
    _reemplazar(d, x);
    _pintarAviso(); _pintarPie();
    global.toast?.(T('Quedó lo que había en el disco'), 'success', 10000, { accion: { texto: T('Recuperar lo mío'), alHacer: () => {
      if (!_docs.includes(d)) return;
      _escribir(d.ta, 0, d.ta.value.length, mio);
      d.repintar(); _alEscribir(d);
    } } });
  }
  async function _verDiferencias(d) {
    const x = d.choque?.actual;
    if (!x) return;
    const lista = document.createElement('div');
    lista.className = 'ed-dif';
    lista.dataset.i18nSkip = '';
    lista.innerHTML = P.diferencias(x.content, d.ta.value).slice(0, 4000).map((l) => (l.t === '…' ? '<div class="salto">···</div>'
      : `<div class="${l.t === '+' ? 'add' : l.t === '-' ? 'del' : ''}"><i>${l.t === '-' ? '−' : l.t}</i><code>${esc(l.s) || ' '}</code></div>`)).join('');
    const v = await global.ui.dialogo({ titulo: nombreDe(d.path), descripcion: T('En verde, lo que escribiste vos. En rojo, lo que hay ahora en el disco.'), cuerpo: lista, ancho: 'lg',
      acciones: [{ texto: T('Traer lo del disco'), valor: 'disco' }, { texto: T('Quedarme con lo mío'), valor: 'mio', primaria: true }] });
    if (v === 'disco') _traerDelDisco(d); else if (v === 'mio') _quedarmeConLoMio(d);
  }

  // ── Closing ───────────────────────────────────────────────────────
  function _soltar(d) {
    _docs = _docs.filter((x) => x !== d);
    clearTimeout(d.reloj);
    d.el?.remove();
  }
  /** After one went away: the next one in sight, or the tree. */
  function _seguir() {
    if (!doc(_activo)) _activo = _docs.at(-1)?.path || null;
    if (_activo && _vista === 'archivo') _activar(_activo); else { if (_el) _pintar(); _poner(_vista); }
  }
  /** Asks about what is not saved → false = the person stays. */
  async function _preguntar(ds) {
    const con = ds.filter(sucio);
    if (!con.length) return true;
    const uno = con.length === 1;
    const v = await global.ui.dialogo({ ancho: 'sm', titulo: uno ? T('¿Guardar «{n}»?', { n: nombreDe(con[0].path) }) : T('Hay {n} archivos sin guardar', { n: con.length }),
      descripcion: uno ? T('Tiene cambios que todavía no están en el disco.') : con.map((d) => nombreDe(d.path)).join(', '),
      acciones: [{ texto: T('Cancelar'), valor: null }, { texto: T('No guardar'), valor: 'no' }, { texto: uno ? T('Guardar') : T('Guardar todos'), valor: 'si', primaria: true }] });
    if (v === 'no') return true;
    if (v !== 'si') return false;
    for (const d of con) if (!(await guardar(d))) { _activar(d.path); return false; }
    return true;
  }
  async function _cerrarVarios(ds) {
    if (!(await _preguntar(ds))) return;
    ds.forEach(_soltar);
    _seguir();
  }
  const cerrar = (path) => _cerrarVarios(_docs.filter((d) => d.path === path));

  // ── From outside ──────────────────────────────────────────────────
  /** «Archivos» is in sight (or another project's): what was open comes back. */
  function mostrar() {
    _armar();
    _pintar();
    if (_vista === 'archivo' && _activo) _activar(_activo); else _poner('arbol');
  }
  function onProjectChanged(pid) {
    if (String(pid) === String(_pid)) return;
    _docs.forEach((d) => { clearTimeout(d.reloj); d.el?.remove(); });
    _docs = []; _activo = null; _vista = 'arbol';
    _pid = !pid || pid === 'null' ? null : String(pid);
    let g = null;
    try { g = JSON.parse(localStorage.getItem(kAbiertos())); } catch (_) { /* nothing kept */ }
    if (_pid && Array.isArray(g?.rutas)) {
      _docs = g.rutas.filter((x) => typeof x === 'string').slice(0, 12).map((path) => ({ path, estado: 'nuevo', recordado: true }));
      _activo = doc(g.activo) ? g.activo : _docs[0]?.path || null;
      _vista = g.vista === 'archivo' && _activo ? 'archivo' : 'arbol';
    }
    if (_el) { $('.ed-cuerpo').innerHTML = ''; _pintar(); }
  }
  /** A file or folder has another name now: its open files follow it. */
  function alMover(de, a) {
    for (const d of _docs) {
      const nuevo = P.trasMover(d.path, de, a);
      if (nuevo == null) continue;
      if (_activo === d.path) _activo = nuevo;
      d.path = nuevo;
    }
    _pintar(); _recordar(); _avisar();
  }
  /** About to delete a file or folder → false = the person wants to keep what they wrote. */
  async function antesDeBorrar(path) {
    const con = _docs.filter((d) => P.trasMover(d.path, path, path) != null && sucio(d));
    return !con.length || global.confirmar(T('Tiene cambios sin guardar y se pierden.'), { titulo: T('¿Eliminar «{n}»?', { n: nombreDe(path) }), confirmText: T('Eliminar'), cancelText: T('Cancelar'), peligro: true });
  }
  function alBorrar(path) {
    _docs.filter((d) => P.trasMover(d.path, path, path) != null).forEach(_soltar);
    _seguir();
  }

  global.addEventListener('beforeunload', (e) => { if (_docs.some(sucio)) { e.preventDefault(); e.returnValue = ''; } });
  global.addEventListener('jw-panel-otra-vez', (e) => { if (e.detail.tab === 'files') verArbol(); });
  global.addEventListener('jarvis:lang', () => { if (_el) _pintar(); });

  global.JarvisEditor = {
    abrir, verArbol, mostrar, alDisco, alMover, alBorrar, antesDeBorrar, onProjectChanged,
    abiertos: () => _docs.filter((d) => d.estado === 'listo').map((d) => d.path),
    pintarPie: () => { if (_el) _pintarPie(); },
    /** Before leaving this project: true = go on. */
    confirmarSalida: () => _preguntar(_docs),
  };
})(window);
