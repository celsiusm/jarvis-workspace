// JARVIS — dock tab «Cambios»: the changed files grouped by the agent that wrote them,
// each one with its diff right under it, comments on lines that go to that agent, and
// discarding (with undo). Publishing opens the dialog of sections/publicar.
//
// It has no poll of its own: JarvisPublicar's state carries a fingerprint (`huella`) of
// the changed files and the list is read again only when it moves.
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
  const _diffs = new Map();           // path → {diff, …} as last painted
  let _notas = [], _editor = null;    // comments; the one being written {path, lado, linea, texto}

  const _pane = () => document.getElementById('jw-pane-review');
  const $ = (s) => _pane()?.querySelector(s) || null;
  const _visible = () => { const p = _pane(); return !!p && !p.hidden && !document.getElementById('jw-dock')?.hidden; };
  const kNotas = () => `jarvis.cambios.notas.${_pid}`;
  const _leerNotas = () => { try { return JSON.parse(localStorage.getItem(kNotas())) || []; } catch (_) { return []; } };
  const _guardarNotas = () => { try { if (_notas.length) localStorage.setItem(kNotas(), JSON.stringify(_notas)); else localStorage.removeItem(kNotas()); } catch (_) {} };

  async function _json(ruta, cuerpo) {
    const r = await fetch(`/api/projects/${encodeURIComponent(_pid)}/review${ruta}`, cuerpo === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d) throw new Error((d && typeof d.detail === 'string' && d.detail) || `HTTP ${r.status}`);
    return d;
  }

  // ── Loading ─────────────────────────────────────────────────────────
  function _cargar() {
    if (_cargando) return _cargando;
    const pid = _pid;
    _cargando = _json('').then((d) => {
      if (pid !== _pid) return;
      _data = d;
      const hay = new Set(d.grupos.flatMap((g) => g.archivos.map((f) => f.path)));
      for (const p of [..._abiertos]) if (!hay.has(p)) { _abiertos.delete(p); _diffs.delete(p); }
      _pintar();
      return Promise.all([..._abiertos].map(_cargarDiff));
    }).catch((e) => {
      const l = $('.rv-l');
      if (l && pid === _pid && !_data) l.innerHTML = `<p class="rv-nada"><span class="dot dot--err"></span>${esc(T('No se pudieron cargar los cambios'))}: ${esc(e.message || e)}</p>`;
    }).finally(() => { _cargando = null; });
    return _cargando;
  }
  J.alCambiar((e) => {
    if (!_visible() || String(J.pid()) !== String(_pid)) return;
    _pintarCabeza();
    if (e.huella !== _huella) { _huella = e.huella; _cargar(); }
  });

  async function _cargarDiff(path) {
    let d;
    try { d = await _json(`/diff?path=${encodeURIComponent(path)}`); } catch (e) { d = { diff: '', error: String(e.message || e) }; }
    const previo = _diffs.get(path);
    if (previo && previo.diff === d.diff && previo.pintado) return;
    d.todo = previo?.todo;
    _diffs.set(path, d);
    _pintarDiff(path);
  }

  // ── Painting ────────────────────────────────────────────────────────
  function _montar() {
    const pane = _pane();
    if (!pane || pane.querySelector('.rv')) return;
    pane.innerHTML = `<div class="rv">
      <header class="rv-h"><div class="rv-h1"><span class="rv-n"></span><button type="button" class="btn btn--sm btn--primary" id="rv-publicar">${ico('upload', 14)}${esc(T('Publicar'))}</button></div>
        <div class="rv-h2">${ico('git-branch', 14)}<span class="rv-rama" data-i18n-skip></span><span class="rv-ult" data-i18n-skip></span></div></header>
      <div class="rv-cuerpo"><div class="rv-prs"></div><div class="rv-l" data-i18n-skip></div></div>
      <footer class="rv-envio" hidden></footer></div>`;
    pane.querySelector('#rv-publicar').addEventListener('click', () => J.abrir());
    pane.querySelector('.rv-l').addEventListener('click', _click);
    pane.querySelector('.rv-l').addEventListener('keydown', (ev) => {
      if (!ev.target.classList.contains('rv-ta')) return;
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); _agregarNota(); }
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); _cerrarEditor(); }
    });
    pane.querySelector('.rv-envio').addEventListener('click', _clickEnvio);
  }

  function _pintarCabeza() {
    const e = J.estado(), d = _data;
    if (!$('.rv')) return;
    const n = d ? d.n : (e?.n || 0);
    const cuenta = $('.rv-n');
    cuenta.innerHTML = `${esc(n === 1 ? T('1 archivo') : T('{n} archivos', { n }))}${d && (d.mas || d.menos) ? ` <span class="mas">+${d.mas}</span>${d.menos ? ` <span class="menos">−${d.menos}</span>` : ''}` : ''}`;
    $('.rv-h1').hidden = !n && !(e?.subir);
    cuenta.hidden = !n;
    $('#rv-publicar').hidden = !(n || e?.subir);
    $('.rv-h2').hidden = !(d?.git && d.rama);
    $('.rv-h').hidden = $('.rv-h1').hidden && $('.rv-h2').hidden;
    $('.rv-rama').textContent = d?.rama || '';
    $('.rv-ult').textContent = d?.ultimo || '';
    $('.rv-ult').title = d?.ultimo || '';
    const prs = $('.rv-prs');
    prs.hidden = !global.JarvisPublicarPr?.pintar?.(prs, !(n || e?.subir));
  }

  function _nombreGrupo(g) {
    if (g.terminal_id != null) return g.nombre || `#${g.terminal_id}`;
    if (g.id === 'gen') return T('Generado por herramientas');
    if (String(g.id).startsWith('pr:')) return g.pr ? T('Ya está en el PR {n}', { n: g.pr }) : T('Ya está en la rama {r}', { r: g.rama });
    return T('Otros cambios');
  }
  const _descartable = (g) => g.id !== 'gen' && !String(g.id).startsWith('pr:');

  function _pintar() {
    _pintarCabeza();
    const l = $('.rv-l');
    if (!l || !_data) return;
    if (!_data.git || (!_data.grupos.length)) {
      const sin = J.estado()?.nuevo;
      l.innerHTML = !_data.git && !sin ? `<p class="rv-nada">${esc(T('No se pudieron leer los cambios de esta carpeta.'))}</p>` : sin
        ? `<div class="empty-state">${ico('history', 20)}<p class="empty-state__title">${esc(T('Este proyecto no guarda versiones'))}</p><p class="empty-state__desc">${esc(T('Guardalas para ver qué cambia cada agente y poder volver atrás.'))}</p><div class="empty-state__actions"><button type="button" class="btn btn--primary" data-empezar>${esc(T('Empezar a guardar versiones'))}</button></div></div>`
        : `<div class="empty-state">${ico('check', 20)}<p class="empty-state__title">${esc(T('Todo guardado'))}</p><p class="empty-state__desc">${esc(T('Cuando un agente cambie un archivo, lo ves acá.'))}</p></div>`;
      _pintarEnvio();
      return;
    }
    for (const g of _data.grupos) if (String(g.id).startsWith('pr:') && !_vistos.has(g.id)) { _vistos.add(g.id); _plegados.add(g.id); }
    const foco = document.activeElement?.closest?.('.rv-fila')?.dataset.path;
    // The diffs already painted move to the new list instead of being rebuilt.
    const hechos = new Map([...l.querySelectorAll('.rv-file')].map((s) => [s.dataset.path, s.querySelector('.rv-diff')]));
    l.innerHTML = _data.grupos.map((g) => {
      const pleg = _plegados.has(g.id);
      return `<section class="rv-g${_descartable(g) ? '' : ' rv-g--aparte'}" data-g="${esc(g.id)}"><div class="rv-gh"><button type="button" class="rv-gt" aria-expanded="${!pleg}" data-plegar>${g.terminal_id != null ? global.cliLogo(g.tipo_ia, 16) : ''}<b>${esc(_nombreGrupo(g))}</b><span>${g.archivos.length}</span></button>
        ${_descartable(g) ? `<button type="button" class="btn btn--ghost btn--sm rv-dg" data-descartar-g>${esc(T('Descartar cambios'))}</button>` : ''}</div>${pleg ? '' : g.archivos.map((f) => _filaHtml(g, f)).join('')}</section>`;
    }).join('');
    for (const p of _abiertos) {
      const sec = l.querySelector(`.rv-file[data-path="${CSS.escape(p)}"]`), viejo = hechos.get(p);
      if (sec && viejo) sec.querySelector('.rv-diff').replaceWith(viejo);
      else if (sec && _diffs.has(p)) _pintarDiff(p);
    }
    if (foco) l.querySelector(`.rv-fila[data-path="${CSS.escape(foco)}"]`)?.focus({ preventScroll: true });
    _pintarEnvio();
  }
  const _vistos = new Set();

  function _filaHtml(g, f) {
    const { archivo, carpeta } = R.partirRuta(f.path);
    const ab = _abiertos.has(f.path), nNotas = _notas.filter((x) => x.path === f.path).length;
    const est = f.estado === 'U' ? `<em class="mal">${esc(T('en conflicto'))}</em>` : f.secreto ? `<em class="ojo">${esc(T('puede tener claves'))}</em>`
      : f.estado === 'A' ? `<em>${esc(T('nuevo'))}</em>` : f.estado === 'D' ? `<em>${esc(T('borrado'))}</em>` : f.estado === 'R' ? `<em>${esc(T('renombrado'))}</em>` : '';
    const nums = f.mas == null ? (f.n ? esc(T('{n} archivos', { n: f.n })) : '') : `<span class="mas">+${f.mas}</span>${f.menos ? `<span class="menos">−${f.menos}</span>` : ''}`;
    const otros = (f.tambien || []).map((t) => t.nombre).join(', ');
    return `<div class="rv-file${ab ? ' abierto' : ''}" data-path="${esc(f.path)}"><div class="rv-fila" data-path="${esc(f.path)}" role="button" tabindex="0" aria-expanded="${ab}">
      <svg class="rv-chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
      <span class="rv-nom" title="${esc(f.origen ? `${f.origen} → ${f.path}` : f.path)}"><span>${esc(archivo)}</span><small>${esc(carpeta)}</small></span>
      ${otros ? `<em class="rv-tam" data-tip="${esc(T('También escribió acá: {n}', { n: otros }))}">+${(f.tambien || []).length}</em>` : ''}${est}${nNotas ? `<span class="badge">${nNotas}</span>` : ''}
      <span class="rv-num">${nums}</span>
      <span class="rv-acc">${f.estado === 'D' || f.path.endsWith('/') ? '' : `<button type="button" class="btn-icon btn-icon--sm" data-editar data-tip="${esc(T('Abrir en el editor'))}" aria-label="${esc(T('Abrir en el editor'))}">${ico('edit', 14)}</button>`}
      ${f.secreto && f.estado === 'A' ? `<button type="button" class="btn-icon btn-icon--sm" data-ignorar data-tip="${esc(T('No publicarlo nunca'))}" aria-label="${esc(T('No publicarlo nunca'))}">${ico('eye-off', 14)}</button>` : ''}
      ${_descartable(g) ? `<button type="button" class="btn-icon btn-icon--sm" data-descartar data-tip="${esc(T('Descartar cambios'))}" aria-label="${esc(T('Descartar cambios'))}">${ico('undo', 14)}</button>` : ''}</span></div>
      <div class="rv-diff" ${ab ? '' : 'hidden'}>${ab ? `<p class="rv-nada"><span class="spinner"></span></p>` : ''}</div></div>`;
  }

  function _pintarDiff(path) {
    const caja = $(`.rv-file[data-path="${CSS.escape(path)}"] .rv-diff`), d = _diffs.get(path);
    if (!caja || !d) return;
    if (_editor?.path === path && caja.querySelector('.rv-ta')) _editor.borrador = caja.querySelector('.rv-ta').value;
    const nada = (t) => { caja.innerHTML = `<p class="rv-nada">${esc(t)}</p>`; d.pintado = true; };
    if (d.error) return nada(d.error);
    if (d.protegido) return nada(T('No se muestra porque puede tener claves.'));
    if (d.binario) return nada(T('Es un archivo binario (imagen, fuente…): no se compara línea por línea.'));
    const tramos = R.parsearDiff(d.diff);
    if (!tramos.length) return nada(T('Cambió solo el nombre o los permisos.'));
    const notas = _notas.filter((x) => x.path === path);
    const tip = esc(T('Comentar esta línea'));
    const soloNuevo = tramos.every((h) => h.filas.every((f) => f.v == null));
    let cupo = d.todo ? Infinity : MAX_FILAS, cortado = 0;
    // Said once, on the first diff in sight, until a comment is left.
    const dicho = _yaComento() || [..._pane().querySelectorAll('.rv-pista')].some((x) => !caja.contains(x));
    const out = dicho ? [] : [`<p class="rv-pista">${esc(T('Tocá el número de una línea para dejarle un comentario al agente.'))}</p>`];
    tramos.forEach((h, i) => {
      if (cupo <= 0) { cortado += h.filas.length; return; }
      if (i || h.cab) out.push(`<div class="rv-tramo">${esc(h.cab || '···')}</div>`);
      for (const f of h.filas) {
        if (cupo-- <= 0) { cortado++; continue; }
        const lado = f.t === '-' ? 'viejo' : 'nuevo', num = f.t === '-' ? f.v : f.n;
        out.push(`<div class="rv-li ${f.t === '+' ? 'add' : f.t === '-' ? 'del' : ''}"><button type="button" class="rv-ln" data-lado="${lado}" data-linea="${num}" tabindex="-1" data-tip="${tip}" data-tip-side="right" aria-label="${tip} ${num}"><i>${f.v ?? ''}</i><i>${f.n ?? ''}</i></button><span class="rv-sg">${f.t === ' ' ? '' : f.t === '-' ? '−' : '+'}</span><code>${esc(f.s) || ' '}</code></div>`);
        for (const x of notas) if (x.lado === lado && x.linea === num) out.push(_notaHtml(x));
        if (_editor && _editor.path === path && _editor.lado === lado && _editor.linea === num) out.push(_editorHtml());
      }
    });
    if (cortado) out.push(`<button type="button" class="btn btn--ghost btn--sm rv-mas" data-todo>${esc(T('Mostrar {n} líneas más', { n: cortado }))}</button>`);
    if (d.truncado) out.push(`<p class="rv-nada">${esc(T('El cambio es muy grande: el resto se ve en el editor.'))}</p>`);
    caja.innerHTML = out.join('');
    caja.classList.toggle('rv-diff--nuevo', soloNuevo);
    d.pintado = true;
    const ta = caja.querySelector('.rv-ta');
    if (ta && _editor) { ta.value = _editor.borrador || ''; ta.focus({ preventScroll: true }); }
  }

  const _yaComento = () => { try { return localStorage.getItem('jarvis.cambios.comento') === '1'; } catch (_) { return true; } };
  const _notaHtml = (x) => `<div class="rv-nota" data-nota="${esc(x.id)}"><p>${esc(x.comentario)}</p><button type="button" class="btn-icon btn-icon--sm" data-borrar-nota data-tip="${esc(T('Borrar'))}" aria-label="${esc(T('Borrar'))}">${ico('x', 14)}</button></div>`;
  const _editorHtml = () => `<div class="rv-ed"><textarea class="textarea rv-ta" rows="2" placeholder="${esc(T('Qué tiene que cambiar'))}" aria-label="${esc(T('Comentario'))}"></textarea><div><button type="button" class="btn btn--ghost btn--sm" data-cancelar-nota>${esc(T('Cancelar'))}</button><button type="button" class="btn btn--sm" data-agregar-nota>${esc(T('Comentar'))}</button></div></div>`;

  // ── Comments ────────────────────────────────────────────────────────
  function _abrirEditor(path, b) {
    const previo = _editor;
    const texto = b.parentElement.querySelector('code').textContent;
    _editor = { path, lado: b.dataset.lado, linea: Number(b.dataset.linea), texto };
    if (previo && previo.path !== path) _pintarDiff(previo.path);
    _pintarDiff(path);
    $('.rv-ta')?.scrollIntoView({ block: 'nearest' });
  }
  function _cerrarEditor() { const p = _editor?.path; _editor = null; if (p) _pintarDiff(p); }
  function _agregarNota() {
    const txt = $('.rv-ta')?.value.trim();
    if (!txt || !_editor) { $('.rv-ta')?.focus(); return; }
    const { path, lado, linea, texto } = _editor;
    try { localStorage.setItem('jarvis.cambios.comento', '1'); } catch (_) {}
    _notas.push({ id: Math.random().toString(36).slice(2, 9), path, lado, linea, texto, comentario: txt });
    _guardarNotas();
    _editor = null;
    _repintarNotas(path);
  }
  function _repintarNotas(path) {
    _pintarDiff(path);
    const fila = $(`.rv-fila[data-path="${CSS.escape(path)}"]`);
    if (fila) {
      const n = _notas.filter((x) => x.path === path).length;
      let b = fila.querySelector('.badge');
      if (!n) b?.remove();
      else { if (!b) { b = document.createElement('span'); b.className = 'badge'; fila.querySelector('.rv-num').before(b); } b.textContent = n; }
    }
    _pintarEnvio();
  }

  function _destinos() {
    const autorDe = R.autores(_data?.grupos);
    const { porAutor, huerfanas } = R.repartir(_notas, autorDe);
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
    pie.innerHTML = `<span>${esc(n === 1 ? T('1 comentario') : T('{n} comentarios', { n }))}</span><button type="button" class="btn-icon btn-icon--sm" data-vaciar data-tip="${esc(T('Borrar'))}" aria-label="${esc(T('Borrar'))}">${ico('trash', 14)}</button>
      <button type="button" class="btn btn--sm" data-mandar>${ico('send', 14)}<span data-i18n-skip>${esc(a)}</span></button>${x.completo ? `<button type="button" class="btn-icon btn-icon--sm" data-otro data-tip="${esc(T('Mandárselo a otro agente'))}" aria-label="${esc(T('Mandárselo a otro agente'))}">${ico('dots-h', 14)}</button>` : ''}`;
  }
  async function _clickEnvio(ev) {
    const b = ev.target.closest('button');
    if (!b) return;
    if ('vaciar' in b.dataset) {
      if (_notas.length > 1 && !(await global.confirmar(T('Se borran los {n} comentarios sin mandar.', { n: _notas.length }), { titulo: T('¿Borrar los comentarios?'), confirmText: T('Borrar'), peligro: true }))) return;
      _sacarNotas(_notas.slice());
      return;
    }
    const x = _destinos();
    if ('mandar' in b.dataset && x.completo) {
      b.setAttribute('aria-busy', 'true');
      for (const t of x.autores) await _mandar(t, x.porAutor.get(t));
      b.removeAttribute('aria-busy');
      return;
    }
    global.JarvisPublicarPr.elegirAgente(b, (d) => _mandar(d.terminal_id, _notas.slice()), { nuevo: false, sugerido: x.autores[0] });
  }
  async function _mandar(tid, notas) {
    notas = notas.slice().sort((a, b) => a.path.localeCompare(b.path) || a.linea - b.linea);
    try {
      const d = await _json('/comentar', { terminal_id: tid, comentarios: notas });
      if (d.ok) {
        _sacarNotas(notas);
        global.toast(notas.length === 1 ? T('Le mandé 1 comentario a {n}', { n: d.terminal }) : T('Le mandé {c} comentarios a {n}', { c: notas.length, n: d.terminal }), 'success');
      } else global.toast(T('No se lo pude mandar a {n}: {m}.', { n: d.terminal || `#${tid}`, m: d.motivo }) + ' ' + T('Los comentarios siguen acá.'), 'warning', 9000);
    } catch (e) { global.toast(String(e.message || e), 'error'); }
  }
  function _sacarNotas(xs) {
    const ids = new Set(xs.map((x) => x.id)), paths = new Set(xs.map((x) => x.path));
    _notas = _notas.filter((x) => !ids.has(x.id));
    _guardarNotas();
    paths.forEach(_repintarNotas);
  }

  // ── Clicks on the list ──────────────────────────────────────────────
  function _alternar(path) {
    const sec = $(`.rv-file[data-path="${CSS.escape(path)}"]`);
    if (!sec) return;
    const ab = !_abiertos.has(path);
    if (ab) _abiertos.add(path); else _abiertos.delete(path);
    sec.classList.toggle('abierto', ab);
    sec.querySelector('.rv-fila').setAttribute('aria-expanded', String(ab));
    const caja = sec.querySelector('.rv-diff');
    caja.hidden = !ab;
    if (ab && !_diffs.get(path)?.pintado) caja.innerHTML = '<p class="rv-nada"><span class="spinner"></span></p>';
    if (ab) _cargarDiff(path);
  }
  function _click(ev) {
    const b = ev.target.closest('button');
    const sec = ev.target.closest('.rv-file'), path = sec?.dataset.path;
    if (!b) { if (ev.target.closest('.rv-fila') && path && !path.endsWith('/')) _alternar(path); return; }
    if ('empezar' in b.dataset) { J.abrir(); return; }
    if ('plegar' in b.dataset) {
      const id = b.closest('.rv-g').dataset.g;
      if (_plegados.has(id)) _plegados.delete(id); else _plegados.add(id);
      _pintar();
      return;
    }
    if ('descartarG' in b.dataset) {
      const g = _data.grupos.find((x) => x.id === b.closest('.rv-g').dataset.g);
      if (g) _descartar(g.archivos, _nombreGrupo(g), g.terminal_id != null);
      return;
    }
    if (!path) return;
    if ('editar' in b.dataset) global.JarvisAbrirArchivo?.(path, 1);
    else if ('ignorar' in b.dataset) _ignorar(path);
    else if ('descartar' in b.dataset) _descartar([_data.grupos.flatMap((g) => g.archivos).find((f) => f.path === path)]);
    else if (b.classList.contains('rv-ln')) _abrirEditor(path, b);
    else if ('agregarNota' in b.dataset) _agregarNota();
    else if ('cancelarNota' in b.dataset) _cerrarEditor();
    else if ('borrarNota' in b.dataset) _sacarNotas(_notas.filter((x) => x.id === b.closest('.rv-nota').dataset.nota));
    else if ('todo' in b.dataset) { _diffs.get(path).todo = true; _pintarDiff(path); }
  }

  // ── Discard (undoable: the server keeps a copy first) ───────────────
  async function _descartar(archivos, quien, deAgente) {
    const uno = archivos.length === 1 && !quien;
    const compartido = archivos.some((f) => (f.tambien || []).length);
    const ok = await global.confirmar(
      (uno ? (archivos[0].estado === 'A' ? T('El archivo nuevo se borra.') : T('El archivo vuelve a como estaba en la última versión guardada.'))
        : T('{n} archivos vuelven a como estaban en la última versión guardada; los nuevos se borran.', { n: archivos.length }))
        + (compartido ? ' ' + T('Otro agente también escribió ahí: sus cambios se van con estos.') : '') + ' ' + T('Vas a poder deshacerlo.'),
      { titulo: uno ? T('¿Descartar {f}?', { f: R.partirRuta(archivos[0].path).archivo }) : deAgente ? T('¿Descartar lo que hizo {n}?', { n: quien }) : T('¿Descartar estos cambios?'),
        confirmText: T('Descartar cambios'), cancelText: T('Cancelar'), peligro: true });
    if (!ok) return;
    const paths = archivos.map((f) => (f.origen ? `${f.origen} -> ${f.path}` : f.path));
    try {
      const d = await _json('/revert', { archivos: paths });
      if (!d.ok) throw new Error(d.error);
      const tocados = [...(d.revertidos || []), ...(d.borrados || [])];
      global.toast(archivos.length === 1 ? T('Descartado {f}', { f: R.partirRuta(archivos[0].path).archivo }) : T('Descartados {n} archivos', { n: archivos.length }), 'success', 12000,
        d.respaldo && tocados.length ? { accion: { texto: T('Deshacer'), alHacer: () => _deshacer(d.respaldo, tocados) } } : {});
      J.refrescar();
    } catch (e) { global.toast(String(e.message || e), 'error', 8000); }
  }
  async function _deshacer(respaldo, archivos) {
    try {
      const d = await _json('/deshacer', { respaldo, archivos });
      if (!d.ok) throw new Error(d.error);
      global.toast(d.restaurados.length === 1 ? T('Volvió 1 archivo') : T('Volvieron {n} archivos', { n: d.restaurados.length }), 'success');
      J.refrescar();
    } catch (e) { global.toast(String(e.message || e), 'error', 8000); }
  }

  async function _ignorar(path) {
    try {
      await _json('/ignorar', { path });
      global.toast(T('{f} queda afuera para siempre (está en .gitignore)', { f: R.partirRuta(path).archivo }), 'success');
      J.refrescar();
    } catch (e) { global.toast(String(e.message || e), 'error'); }
  }

  // ── Outside ─────────────────────────────────────────────────────────
  function _poner(pid) {
    if (pid == null || String(pid) === String(_pid)) return;
    _pid = String(pid);
    _data = null; _huella = null; _editor = null; _cargando = null;
    _abiertos.clear(); _diffs.clear(); _vistos.clear();
    _plegados.clear(); _plegados.add('gen');
    _notas = _leerNotas();
    J.onProjectChanged(_pid);
    const l = $('.rv-l');
    if (l) l.innerHTML = '';
    if (_visible()) mostrarEnPane();
  }
  function mostrarEnPane() {
    _montar();
    if (_pid == null) _poner(new URLSearchParams(location.search).get('id'));
    if (_pid == null || !$('.rv')) return;
    if (!_data) $('.rv-l').innerHTML = `<p class="rv-nada"><span class="spinner"></span>${esc(T('Cargando…'))}</p>`;
    _huella = J.estado()?.huella || null;
    _cargar();
    J.refrescar();
  }
  global.addEventListener('jarvis:lang', () => {
    const r = _pane()?.querySelector('.rv');
    if (!r) return;
    r.remove();
    _diffs.forEach((d) => { d.pintado = false; });
    _montar();
    if (_data) { _pintar(); _abiertos.forEach(_pintarDiff); }
  });

  global.JarvisReview = {
    init: _poner,
    onProjectChanged: _poner,
    mostrarEnPane,
    /** Opens the diff of ONE file («Ver cambios» of the editor, a deleted file in «Archivos»). */
    async verArchivo(path) {
      if (!path) return;
      if (!_data) { mostrarEnPane(); await _cargando; }
      const g = _data?.grupos.find((x) => x.archivos.some((f) => f.path === path));
      if (!g) return;
      if (_plegados.delete(g.id)) _pintar();
      if (!_abiertos.has(path)) _alternar(path);
      $(`.rv-file[data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: 'start' });
    },
  };
})(window);
