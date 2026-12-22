// JARVIS — the panel's «Cambios» tab: the changed files grouped by who wrote them, each one
// with its diff right under it, comments on lines that go to that terminal, and discarding,
// which can be undone for a week (the line at the top). Saving is the title bar's button.
//
// It has no poll of its own: JarvisPublicar's state carries a fingerprint (`huella`) of the
// changed files and the list is read again only when it moves. A repaint touches only what
// changed: whoever is writing a comment keeps the keyboard.
//
//   window.JarvisReview = { init, onProjectChanged, mostrarEnPane, verArchivo }
(function (global) {
  'use strict';
  const J = global.JarvisPublicar;
  const R = global.JarvisReviewPure;
  const { esc, T, ico } = J._u;
  const MAX_FILAS = 1500;             // of one diff at once; the rest on demand

  let _pid = null, _data = null, _huella = null, _cargando = null;
  const _abiertos = new Set();        // paths with their diff open
  const _plegados = new Set(['gen']);
  const _vistos = new Set();          // groups that already got their first fold
  const _diffs = new Map();           // path → {diff, …} as last painted
  const _secs = new Map();            // path → its element, kept between paints
  let _notas = [], _editor = null;    // comments; the one being written {path, lado, linea, texto, borrador}

  const _pane = () => document.getElementById('jw-pane-review');
  const $ = (s) => _pane()?.querySelector(s) || null;
  const _visible = () => { const p = _pane(); return !!p && !p.hidden && !document.getElementById('jw-dock')?.hidden; };
  const kNotas = (pid) => `jarvis.cambios.notas.${pid}`;
  const _leerNotas = (pid) => { try { return JSON.parse(localStorage.getItem(kNotas(pid))) || []; } catch (_) { return []; } };
  const _guardarNotas = (pid = _pid, xs = _notas) => { try { if (xs.length) localStorage.setItem(kNotas(pid), JSON.stringify(xs)); else localStorage.removeItem(kNotas(pid)); } catch (_) {} };

  async function _json(ruta, cuerpo, pid = _pid) {
    const r = await fetch(`/api/projects/${encodeURIComponent(pid)}/review${ruta}`, cuerpo === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d) throw new Error((d && typeof d.detail === 'string' && d.detail) || `HTTP ${r.status}`);
    return d;
  }
  const _mal = (e) => { global.toast(String(e.message || e), 'error', 8000); };

  // ── Loading ─────────────────────────────────────────────────────────
  function _cargar() {
    if (_cargando) return _cargando;
    const pid = _pid;
    const p = _cargando = _json('').then((d) => {
      if (pid !== _pid) return;
      _data = d;
      const hay = new Set(d.grupos.flatMap((g) => g.archivos.map((f) => f.path)));
      for (const x of [..._secs.keys()]) if (!hay.has(x)) { _secs.delete(x); _abiertos.delete(x); _diffs.delete(x); }
      _pintar();
      return Promise.all([..._abiertos].map(_cargarDiff));
    }).catch((e) => {
      const l = $('.rv-l');
      if (l && pid === _pid && !_data) l.innerHTML = `<p class="rv-nada">${esc(T('No se pudieron cargar los cambios'))}: ${esc(e.message || e)}</p>`;
    }).finally(() => { if (_cargando === p) _cargando = null; });
    return p;
  }
  J.alCambiar((e) => {
    if (!_visible() || String(J.pid()) !== String(_pid)) return;
    if (e.huella !== _huella) { _huella = e.huella; _cargar(); }
  });

  async function _cargarDiff(path) {
    let d;
    try { d = await _json(`/diff?path=${encodeURIComponent(path)}`); } catch (e) { d = { diff: '', error: String(e.message || e) }; }
    const previo = _diffs.get(path);
    if (previo && previo.diff === d.diff && previo.error === d.error && previo.pintado) return;
    d.todo = previo?.todo;
    _diffs.set(path, d);
    _pintarDiff(path);
  }

  // ── Painting ────────────────────────────────────────────────────────
  function _montar() {
    const pane = _pane();
    if (!pane || pane.querySelector('.rv')) return;
    pane.innerHTML = `<div class="rv">
      <p class="rv-desc" hidden></p>
      <div class="rv-l" data-i18n-skip></div>
      <footer class="rv-envio" hidden></footer></div>`;
    pane.querySelector('.rv-desc').addEventListener('click', _clickDescarte);
    pane.querySelector('.rv-envio').addEventListener('click', _clickEnvio);
    const l = pane.querySelector('.rv-l');
    l.addEventListener('click', _click);
    l.addEventListener('input', (ev) => { if (ev.target.classList.contains('rv-ta') && _editor) _editor.borrador = ev.target.value; });
    l.addEventListener('keydown', (ev) => {
      if (ev.target.classList.contains('rv-ta')) {
        if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); _agregarNota(); }
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); _cerrarEditor(); }
        return;
      }
      if (!ev.target.classList.contains('rv-fila')) return;
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.target.click(); return; }
      const paso = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
      if (!paso) return;
      ev.preventDefault();
      const xs = [...l.querySelectorAll('.rv-fila')];
      xs[xs.indexOf(ev.target) + paso]?.focus();
    });
  }

  const _nombreGrupo = (g) => (g.terminal_id != null ? g.nombre || `#${g.terminal_id}`
    : g.id === 'gen' ? T('Generado por herramientas')
      : String(g.id).startsWith('pr:') ? (g.pr ? T('Ya está en el PR {n}', { n: g.pr }) : T('Ya está en la rama {r}', { r: g.rama })) : T('Otros cambios'));
  const _descartable = (g) => g.id !== 'gen' && !String(g.id).startsWith('pr:');
  const _nums = (mas, menos) => `${mas ? `<span class="mas">+${mas}</span>` : ''}${menos ? `<span class="menos">−${menos}</span>` : ''}`;

  /** `hijos`, in that order, as the children of `padre`. A node that moves loses the
   *  keyboard, so everything is placed around the one that has it. */
  function _ordenar(padre, hijos) {
    for (const n of [...padre.children]) if (!hijos.includes(n)) n.remove();
    if (hijos.every((h, i) => padre.children[i] === h)) return;
    const i = hijos.findIndex((h) => h.parentNode === padre && h.contains(document.activeElement));
    if (i < 0) { padre.append(...hijos); return; }
    hijos[i].before(...hijos.slice(0, i));
    padre.append(...hijos.slice(i + 1));
  }

  function _vacio() {
    const sin = !_data.git && J.estado()?.nuevo;
    if (!_data.git && !sin) return `<p class="rv-nada">${esc(T('No se pudieron leer los cambios de esta carpeta.'))}</p>`;
    return sin ? `<div class="empty-state">${ico('history', 20)}<p class="empty-state__title">${esc(T('Acá vas a ver qué cambia cada IA'))}</p><p class="empty-state__desc">${esc(T('Guardá el proyecto una primera vez y desde ahí se comparan los cambios.'))}</p>${J.estado()?.n ? `<div class="empty-state__actions"><button type="button" class="btn" data-empezar>${esc(T('Guardar'))}</button></div>` : ''}</div>`
      : `<div class="empty-state">${ico('check', 20)}<p class="empty-state__title">${esc(T('No hay cambios'))}</p><p class="empty-state__desc">${esc(T('Cuando una IA cambie un archivo, lo ves acá.'))}</p></div>`;
  }

  function _pintar() {
    const l = $('.rv-l');
    if (!l || !_data) return;
    _pintarDescarte();
    _pintarEnvio();
    if (!_data.git || !_data.grupos.length) { l.innerHTML = _vacio(); return; }
    if (l.firstElementChild && !l.firstElementChild.classList.contains('rv-g')) l.innerHTML = '';
    const act = document.activeElement, foco = l.contains(act) ? { act, ini: act.selectionStart, fin: act.selectionEnd } : null;
    for (const g of _data.grupos) if (String(g.id).startsWith('pr:') && !_vistos.has(g.id)) { _vistos.add(g.id); _plegados.add(g.id); }
    const solo = _data.grupos.length === 1 && _data.grupos[0].id === 'otros';     // nothing to tell apart
    _ordenar(l, _data.grupos.map((g) => {
      let el = l.querySelector(`.rv-g[data-g="${CSS.escape(g.id)}"]`);
      if (!el) {
        el = document.createElement('section');
        el.className = `rv-g${_descartable(g) ? '' : ' rv-g--aparte'}`;
        el.dataset.g = g.id;
        el.innerHTML = '<div class="rv-gh"></div><div class="rv-ga"></div>';
      }
      const pleg = !solo && _plegados.has(g.id), suma = (k) => g.archivos.reduce((s, f) => s + (f[k] || 0), 0);
      const h = solo ? '' : `<button type="button" class="rv-gt" aria-expanded="${!pleg}" data-plegar>${g.terminal_id != null ? global.cliLogo(g.tipo_ia, 16) : ''}<b>${esc(_nombreGrupo(g))}</b><span class="rv-num">${_nums(suma('mas'), suma('menos')) || g.archivos.length}</span></button>
        ${_descartable(g) ? `<button type="button" class="btn btn--ghost btn--sm rv-dg" data-descartar-g>${esc(T('Descartar'))}</button>` : ''}`;
      if (el._h !== h) { el._h = h; el.firstChild.innerHTML = h; el.firstChild.hidden = solo; }
      _ordenar(el.lastChild, pleg ? [] : g.archivos.map((f) => _seccion(g, f)));
      return el;
    }));
    if (foco && foco.act.isConnected && document.activeElement !== foco.act) {      // its file changed hands
      foco.act.focus({ preventScroll: true });
      if (foco.ini != null) foco.act.setSelectionRange(foco.ini, foco.fin);
    }
  }

  function _seccion(g, f) {
    let el = _secs.get(f.path);
    if (!el) {
      el = document.createElement('div');
      el.className = 'rv-file';
      el.dataset.path = f.path;
      el.innerHTML = '<div class="rv-fila" role="button" tabindex="0"></div><div class="rv-diff" hidden></div>';
      _secs.set(f.path, el);
    }
    const { archivo, carpeta } = R.partirRuta(f.path), ab = _abiertos.has(f.path), carp = f.path.endsWith('/');
    const est = f.estado === 'U' ? `<em class="mal">${esc(T('en conflicto'))}</em>` : f.secreto ? `<em class="ojo">${esc(T('puede tener claves'))}</em>`
      : f.estado === 'A' ? `<em>${esc(T('nuevo'))}</em>` : f.estado === 'D' ? `<em>${esc(T('borrado'))}</em>` : f.estado === 'R' ? `<em>${esc(T('renombrado'))}</em>` : '';
    const otros = (f.tambien || []).map((t) => t.nombre).join(', '), n = _notas.filter((x) => x.path === f.path).length;
    const accion = (que, icono, texto) => `<button type="button" class="btn-icon btn-icon--sm" data-${que} data-tip="${esc(texto)}" aria-label="${esc(texto)}">${ico(icono, 14)}</button>`;
    const h = `<svg class="rv-chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
      <span class="rv-nom" data-tip="${esc(f.origen ? `${f.origen} → ${f.path}` : f.path)}"><span>${esc(archivo)}</span><small>${esc(carpeta)}</small></span>
      ${otros ? `<em>${esc(T('y {n}', { n: otros }))}</em>` : ''}${est}${n ? `<em class="rv-con">${ico('message', 12)}${n}</em>` : ''}
      <span class="rv-num">${f.mas == null ? (f.n ? esc(T('{n} archivos', { n: f.n })) : '') : _nums(f.mas, f.menos) || '0'}</span>
      <span class="rv-acc">${f.estado === 'D' || carp ? '' : accion('editar', 'edit', T('Abrir el archivo'))}${f.secreto && f.estado === 'A' ? accion('ignorar', 'eye-off', T('No guardarlo nunca')) : ''}${_descartable(g) ? accion('descartar', 'undo', T('Descartar')) : ''}</span>`;
    const fila = el.firstChild;
    if (el._h !== h) { el._h = h; fila.innerHTML = h; }
    fila.setAttribute('aria-expanded', String(ab));
    el.classList.toggle('abierto', ab);
    el.lastChild.hidden = !ab;
    return el;
  }

  function _pintarDiff(path) {
    const caja = _secs.get(path)?.lastChild, d = _diffs.get(path);
    if (!caja || !d) return;
    const nada = (t) => { caja.innerHTML = `<p class="rv-nada">${esc(t)}</p>`; d.pintado = true; };
    if (d.error) return nada(d.error);
    if (d.protegido) return nada(T('No se muestra porque puede tener claves.'));
    if (d.binario) return nada(T('Es un archivo binario (imagen, fuente…): no se compara línea por línea.'));
    const tramos = R.parsearDiff(d.diff);
    if (!tramos.length) return nada(T('Cambió solo el nombre o los permisos.'));
    const notas = _notas.filter((x) => x.path === path), aca = _editor?.path === path ? _editor : null;
    const tip = esc(T('Comentar esta línea'));
    const viejo = caja.querySelector('.rv-ta'), conTeclado = viejo && viejo === document.activeElement, ini = viejo?.selectionStart, fin = viejo?.selectionEnd;
    let cupo = d.todo ? Infinity : MAX_FILAS, cortado = 0, puesto = false;
    // Said once, on the first diff in sight, until a comment is left.
    const dicho = _yaComento() || [..._pane().querySelectorAll('.rv-pista')].some((x) => !caja.contains(x));
    const out = dicho ? [] : [`<p class="rv-pista">${esc(T('Tocá una línea para pedir un cambio ahí.'))}</p>`];
    tramos.forEach((h, i) => {
      if (cupo <= 0) { cortado += h.filas.length; return; }
      if (i || h.cab) out.push(`<div class="rv-tramo">${esc(h.cab || '···')}</div>`);
      for (const f of h.filas) {
        if (cupo-- <= 0) { cortado++; continue; }
        const lado = f.t === '-' ? 'viejo' : 'nuevo', num = f.t === '-' ? f.v : f.n;
        out.push(`<div class="rv-li${f.t === '+' ? ' add' : f.t === '-' ? ' del' : ''}" data-lado="${lado}" data-linea="${num}"><button type="button" class="rv-ln" tabindex="-1" aria-label="${tip} ${num}"><i>${f.v ?? ''}</i><i>${f.n ?? ''}</i></button><span class="rv-sg">${f.t === ' ' ? '' : f.t === '-' ? '−' : '+'}</span><code>${esc(f.s) || ' '}</code></div>`);
        for (const x of notas) if (x.lado === lado && x.linea === num) out.push(_notaHtml(x));
        if (aca && aca.lado === lado && aca.linea === num) { out.push(_editorHtml()); puesto = true; }
      }
    });
    // The line it was about is gone (somebody rewrote it): what was being written stays.
    if (aca && !puesto) out.unshift(`<p class="rv-pista">${esc(T('La línea {n} ya cambió: tu comentario sigue acá.', { n: aca.linea }))}</p>`, _editorHtml());
    if (cortado) out.push(`<button type="button" class="btn btn--sm rv-mas" data-todo>${esc(T('Mostrar {n} líneas más', { n: cortado }))}</button>`);
    if (d.truncado) out.push(`<p class="rv-nada">${esc(T('El cambio es muy grande: el resto se ve abriendo el archivo.'))}</p>`);
    caja.innerHTML = out.join('');
    caja.classList.toggle('rv-diff--nuevo', tramos.every((h) => h.filas.every((f) => f.v == null)));
    d.pintado = true;
    const ta = caja.querySelector('.rv-ta');
    if (!ta) return;
    ta.value = aca.borrador || '';
    if (conTeclado || aca.recien) { ta.focus({ preventScroll: true }); if (conTeclado) ta.setSelectionRange(ini, fin); }
    aca.recien = false;
  }

  const _yaComento = () => { try { return localStorage.getItem('jarvis.cambios.comento') === '1'; } catch (_) { return true; } };
  const _notaHtml = (x) => `<div class="rv-nota" data-nota="${esc(x.id)}"><p>${esc(x.comentario)}</p><button type="button" class="btn-icon btn-icon--sm" data-borrar-nota data-tip="${esc(T('Borrar'))}" aria-label="${esc(T('Borrar'))}">${ico('x', 14)}</button></div>`;
  const _editorHtml = () => `<div class="rv-ed"><textarea class="textarea rv-ta" rows="2" placeholder="${esc(T('Qué tiene que cambiar'))}" aria-label="${esc(T('Comentario'))}"></textarea><div><button type="button" class="btn btn--ghost btn--sm" data-cancelar-nota>${esc(T('Cancelar'))}</button><button type="button" class="btn btn--sm" data-agregar-nota>${esc(T('Agregar'))}</button></div></div>`;

  // ── Comments ────────────────────────────────────────────────────────
  function _abrirEditor(path, li) {
    const previo = _editor, { lado, linea } = li.dataset;
    if (previo?.path === path && previo.lado === lado && previo.linea === Number(linea)) return;
    _editor = { path, lado, linea: Number(linea), texto: li.querySelector('code').textContent, borrador: previo?.borrador || '', recien: true };
    if (previo && previo.path !== path) _pintarDiff(previo.path);
    _pintarDiff(path);
    $('.rv-ed')?.scrollIntoView({ block: 'nearest' });
  }
  function _cerrarEditor() { const p = _editor?.path; _editor = null; if (p) { _pintarDiff(p); _secs.get(p)?.firstChild.focus({ preventScroll: true }); } }
  function _agregarNota() {
    const txt = _editor?.borrador?.trim();
    if (!txt) { $('.rv-ta')?.focus(); return; }
    const { path, lado, linea, texto } = _editor;
    try { localStorage.setItem('jarvis.cambios.comento', '1'); } catch (_) {}
    _notas.push({ id: Math.random().toString(36).slice(2, 9), path, lado, linea, texto, comentario: txt });
    _guardarNotas();
    _editor = null;
    _pintarDiff(path);
    _pintar();
    _secs.get(path)?.firstChild.focus({ preventScroll: true });
  }
  /** Changes the comments of a project, which may not be the one on screen any more: an
   *  «Deshacer» or an answer can come after going to another. */
  function _cambiarNotas(pid, xs, cambio) {
    if (pid !== _pid) { _guardarNotas(pid, cambio(_leerNotas(pid))); return; }
    _notas = cambio(_notas);
    _guardarNotas();
    new Set(xs.map((x) => x.path)).forEach(_pintarDiff);
    _pintar();
  }
  function _sacarNotas(xs, pid = _pid) {
    const ids = new Set(xs.map((x) => x.id));
    _cambiarNotas(pid, xs, (todas) => todas.filter((x) => !ids.has(x.id)));
  }

  function _destinos() {
    const { porAutor, huerfanas } = R.repartir(_notas, R.autores(_data?.grupos));
    const vivos = new Map((global.JarvisPublicarPr?.agentes?.() || []).map((a) => [a.id, a]));
    const autores = [...porAutor.keys()].filter((t) => vivos.has(t));
    return { porAutor, vivos, autores, completo: !huerfanas.length && autores.length === porAutor.size && autores.length > 0 };
  }
  function _pintarEnvio() {
    const pie = $('.rv-envio');
    if (!pie) return;
    pie.hidden = !_notas.length;
    if (!_notas.length) return;
    const x = _destinos(), n = _notas.length;
    const a = x.completo ? (x.autores.length === 1 ? T('Mandar a {n}', { n: x.vivos.get(x.autores[0]).nombre }) : T('Mandar a quien los escribió')) : T('Mandar a…');
    const h = `<button type="button" class="btn btn--ghost btn--sm" data-lista aria-haspopup="dialog">${esc(n === 1 ? T('1 comentario') : T('{n} comentarios', { n }))}</button>
      <button type="button" class="btn btn--sm" data-mandar><span data-i18n-skip>${esc(a)}</span></button>${x.completo ? `<button type="button" class="btn-icon btn-icon--sm" data-otro aria-haspopup="menu" data-tip="${esc(T('Mandárselo a otra terminal'))}" aria-label="${esc(T('Mandárselo a otra terminal'))}">${ico('dots-h', 14)}</button>` : ''}`;
    if (pie._h !== h) { pie._h = h; pie.innerHTML = h; }
  }
  /** Every comment not sent yet, also the ones whose file has no changes any more. */
  function _listaDeNotas(ancla) {
    const caja = document.createElement('div');
    caja.className = 'rv-notas';
    caja.dataset.i18nSkip = '';
    const pintar = () => {
      caja.innerHTML = _notas.map((x) => `<div class="rv-nota" data-nota="${esc(x.id)}"><p><small>${esc(x.path)}:${x.linea}</small>${esc(x.comentario)}</p><button type="button" class="btn-icon btn-icon--sm" data-borrar-nota aria-label="${esc(T('Borrar'))}" data-tip="${esc(T('Borrar'))}">${ico('x', 14)}</button></div>`).join('')
        + (_notas.length > 1 ? `<button type="button" class="btn btn--ghost btn--sm" data-todas>${esc(T('Borrar todos'))}</button>` : '');
    };
    pintar();
    const pid = _pid;
    const pop = global.ui.popover(ancla, caja, { lado: 'top', alinear: 'start', pad: true });
    caja.addEventListener('click', (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      const fuera = 'todas' in b.dataset ? _notas.slice() : _notas.filter((x) => x.id === b.closest('.rv-nota').dataset.nota);
      _sacarNotas(fuera);
      global.toast(fuera.length === 1 ? T('Comentario borrado') : T('Comentarios borrados'), 'info', null, { accion: { texto: T('Deshacer'), alHacer: () => _cambiarNotas(pid, fuera, (todas) => [...todas, ...fuera]) } });
      if (_notas.length) pintar(); else pop.close();
    });
  }
  async function _clickEnvio(ev) {
    const b = ev.target.closest('button');
    if (!b) return;
    if ('lista' in b.dataset) { _listaDeNotas(b); return; }
    const x = _destinos();
    if ('mandar' in b.dataset && x.completo) {
      b.setAttribute('aria-busy', 'true');
      const pid = _pid;
      for (const t of x.autores) await _mandar(t, x.porAutor.get(t), pid);
      b.removeAttribute('aria-busy');
      return;
    }
    global.JarvisPublicarPr.elegirAgente(b, (d) => _mandar(d.terminal_id, _notas.slice()), { nuevo: false, sugerido: x.autores[0] });
  }
  async function _mandar(tid, notas, pid = _pid) {
    notas = notas.slice().sort((a, b) => a.path.localeCompare(b.path) || a.linea - b.linea);
    try {
      const d = await _json('/comentar', { terminal_id: tid, comentarios: notas }, pid);
      if (!d.ok) { global.toast(`${d.motivo}. ${T('Los comentarios siguen acá.')}`, 'warning', 9000); return; }
      _sacarNotas(notas, pid);
      global.toast(notas.length === 1 ? T('Le mandé 1 comentario a {n}', { n: d.terminal }) : T('Le mandé {c} comentarios a {n}', { c: notas.length, n: d.terminal }), 'success');
    } catch (e) { _mal(e); }
  }

  // ── Clicks on the list ──────────────────────────────────────────────
  function _alternar(path) {
    const sec = _secs.get(path);
    if (!sec) return;
    const ab = !_abiertos.has(path);
    if (ab) _abiertos.add(path); else _abiertos.delete(path);
    sec.classList.toggle('abierto', ab);
    sec.firstChild.setAttribute('aria-expanded', String(ab));
    sec.lastChild.hidden = !ab;
    if (!ab) return;
    if (!_diffs.get(path)?.pintado) sec.lastChild.innerHTML = '<p class="rv-nada"><span class="spinner"></span></p>';
    _cargarDiff(path);
  }
  function _click(ev) {
    const b = ev.target.closest('button'), path = ev.target.closest('.rv-file')?.dataset.path;
    const li = ev.target.closest('.rv-li');
    if (li && !String(global.getSelection?.() || '')) { _abrirEditor(path, li); return; }      // (selecting text is not a click)
    if (!b) { if (ev.target.closest('.rv-fila') && !path.endsWith('/')) _alternar(path); return; }
    if ('empezar' in b.dataset) { J.abrir(); return; }
    if ('plegar' in b.dataset) {
      const id = b.closest('.rv-g').dataset.g;
      if (!_plegados.delete(id)) _plegados.add(id);
      _pintar();
      $(`.rv-g[data-g="${CSS.escape(id)}"] [data-plegar]`)?.focus({ preventScroll: true });
      return;
    }
    if ('descartarG' in b.dataset) { _descartar(_data.grupos.find((x) => x.id === b.closest('.rv-g').dataset.g)?.archivos, b); return; }
    if (!path) return;
    if ('editar' in b.dataset) global.JarvisAbrirArchivo?.(path);
    else if ('ignorar' in b.dataset) _ignorar(path);
    else if ('descartar' in b.dataset) _descartar([_data.grupos.flatMap((g) => g.archivos).find((f) => f.path === path)], b);
    else if ('agregarNota' in b.dataset) _agregarNota();
    else if ('cancelarNota' in b.dataset) _cerrarEditor();
    else if ('borrarNota' in b.dataset) _sacarNotas(_notas.filter((x) => x.id === b.closest('.rv-nota').dataset.nota));
    else if ('todo' in b.dataset) { _diffs.get(path).todo = true; _pintarDiff(path); }
  }

  // ── Discard: at once, because it can be taken back (the server keeps a copy) ──
  async function _descartar(archivos, boton) {
    if (!archivos?.length) return;
    boton.setAttribute('aria-busy', 'true');
    try {
      const d = await _json('/revert', { archivos: archivos.map((f) => (f.origen ? `${f.origen} -> ${f.path}` : f.path)) });
      if (!d.ok) throw new Error(d.error);
      await _cargar();
      J.refrescar();
    } catch (e) { _mal(e); }
    boton.removeAttribute('aria-busy');
  }
  function _pintarDescarte() {
    const p = $('.rv-desc'), d = _data?.descarte;
    p.hidden = !d;
    if (!d) return;
    const min = Math.floor(Math.max(0, Date.now() / 1000 - d.ts) / 60);
    const hace = min < 1 ? T('recién') : min < 60 ? T('hace {n} min', { n: min }) : min < 1440 ? T('hace {n} h', { n: Math.floor(min / 60) }) : T('hace {n} d', { n: Math.floor(min / 1440) });
    const que = d.n === 1 ? T('Descartaste {f}', { f: R.partirRuta(d.archivo).archivo }) : T('Descartaste {n} archivos', { n: d.n });
    const h = `<span data-i18n-skip>${esc(que)} <small>${esc(hace)}</small></span><button type="button" class="btn btn--sm" data-deshacer>${esc(T('Deshacer'))}</button><button type="button" class="btn-icon btn-icon--sm" data-olvidar data-tip="${esc(T('No mostrar más'))}" aria-label="${esc(T('No mostrar más'))}">${ico('x', 14)}</button>`;
    if (p._h !== h) { p._h = h; p.innerHTML = h; }
  }
  async function _clickDescarte(ev) {
    const b = ev.target.closest('button'), d = _data?.descarte;
    if (!b || !d) return;
    b.setAttribute('aria-busy', 'true');
    const pid = _pid;
    try {
      if ('olvidar' in b.dataset) await _json('/olvidar', { id: d.id });
      else {
        let r = await _json('/deshacer', { id: d.id });
        if (r.pisaria) {
          const n = r.pisaria.length;
          if (!(await global.confirmar(T('Quedaría como cuando lo descartaste. Lo que hay ahora se guarda en una copia.'),
            { titulo: n === 1 ? T('{f} cambió después', { f: R.partirRuta(r.pisaria[0]).archivo }) : T('{n} archivos cambiaron después', { n }), confirmText: T('Deshacer igual'), cancelText: T('Cancelar') }))) return;
          r = await _json('/deshacer', { id: d.id, igual: true }, pid);
        }
        if (!r.ok) throw new Error(r.error);
      }
      await _cargar();
      J.refrescar();
    } catch (e) { _mal(e); } finally { b.removeAttribute('aria-busy'); }
  }

  async function _ignorar(path) {
    try {
      await _json('/ignorar', { path });
      global.toast(T('{f} queda afuera para siempre (está en .gitignore)', { f: R.partirRuta(path).archivo }), 'success');
      await _cargar();
      J.refrescar();
    } catch (e) { _mal(e); }
  }

  // ── Outside ─────────────────────────────────────────────────────────
  function _poner(pid) {
    if (pid == null || String(pid) === String(_pid)) return;
    _pid = String(pid);
    _data = null; _huella = null; _editor = null; _cargando = null;
    _abiertos.clear(); _diffs.clear(); _vistos.clear(); _secs.clear();
    _plegados.clear(); _plegados.add('gen');
    _notas = _leerNotas(_pid);
    const l = $('.rv-l');
    if (l) { l.innerHTML = ''; $('.rv-desc').hidden = true; _pintarEnvio(); }
    if (_visible()) mostrarEnPane();
  }
  function mostrarEnPane() {
    _montar();
    if (_pid == null) _poner(new URLSearchParams(location.search).get('id'));
    if (_pid == null || !$('.rv')) return;
    if (!_data) $('.rv-l').innerHTML = '<p class="rv-nada"><span class="spinner"></span></p>';
    _huella = J.estado()?.huella || null;
    _cargar();
    J.refrescar();
  }
  global.addEventListener('jarvis:lang', () => {
    if (!$('.rv')) return;
    _secs.clear();
    $('.rv-l').innerHTML = '';
    _diffs.forEach((d) => { d.pintado = false; });
    if (_data) { _pintar(); _abiertos.forEach(_pintarDiff); }
  });

  global.JarvisReview = {
    init: _poner,
    onProjectChanged: _poner,
    mostrarEnPane,
    /** Opens the diff of ONE file («Ver cambios» of the editor and of the tree). */
    async verArchivo(path) {
      if (!path) return;
      mostrarEnPane();
      await _cargando;
      const g = _data?.grupos.find((x) => x.archivos.some((f) => f.path === path));
      if (!g) return;
      if (_plegados.delete(g.id)) _pintar();
      if (!_abiertos.has(path)) _alternar(path);
      _secs.get(path)?.scrollIntoView({ block: 'start' });
    },
  };
})(window);
