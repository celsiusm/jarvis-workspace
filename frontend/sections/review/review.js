// JARVIS — Review Room (UI).
// Master-detail: lista de archivos AGRUPADA POR AGENTE (GET /review/by-agent) a la
// izquierda + diff del archivo activo a la derecha (Monaco diff, fallback a texto).
// Permite COMMITEAR una selección explícita de archivos (POST /review/commit —
// nunca `git add -A`), DESCARTAR sus cambios (POST /review/revert, con
// confirmación), ABRIR un PR de la rama actual (POST /review/pr, solo fuera de
// la rama base) y ABRIR el archivo en el Editor.
// Expone window.JarvisReview = { init, onProjectChanged, mostrarEnPane, verArchivo }.

(() => {
  let _projectId = null;
  let _data = null;        // GET /review (branch, ultimo, archivos con stats, diff)
  let _byAgent = null;     // GET /review/by-agent (grupos por agente)
  let _selected = new Set();
  let _busqueda = '';
  let _activo = null;      // path con el diff abierto
  let _cargadoEn = 0;
  let _diffEditor = null;
  let _diffModelos = null;
  let _agoTimer = null;
  let _pollTimer = null;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));   // incluye comillas: se usa en atributos;
  const escAttr = (s) => esc(s).replace(/"/g, '&quot;');
  const _t = (s) => (window.JarvisI18n && window.JarvisI18n.t) ? window.JarvisI18n.t(s) : s;
  const _L = (es, en) => (window.JarvisI18n?.lang?.() === 'en' ? en : es);
  const _pane = () => document.getElementById('jw-pane-review');
  const $ = (sel) => _pane()?.querySelector(sel) || null;

  // El dock puede restaurar/abrir la pestaña Review ANTES de que init() haya
  // fijado el proyecto (onTabShown corre mientras workspace.js todavía espera
  // cargarProyecto). En ese hueco _projectId es null → /api/projects/null/...
  // Caemos a la URL (?id=), que siempre está presente en /workspace.
  const _pid = () => _projectId ?? new URLSearchParams(location.search).get('id');

  // FastAPI devuelve `detail` como string O array/objeto (422) → String() daba
  // "[object Object]". Normalizamos a un mensaje legible.
  const _errMsg = (e) => {
    const d = e && e.detail;
    if (Array.isArray(d)) return d.map(x => x?.msg || JSON.stringify(x)).join('; ');
    if (d && typeof d === 'object') return d.msg || d.error || JSON.stringify(d);
    if (typeof d === 'string' && d) return d;
    return String((e && (e.message || e.error)) || e || '');
  };

  // ── Carga ───────────────────────────────────────────────────────────
  async function _cargar() {
    const pid = _pid();
    if (pid == null) throw new Error(_L('El proyecto todavía no está listo', 'Project is not ready yet'));
    const [r1, r2] = await Promise.all([
      fetch(`/api/projects/${pid}/review`),
      fetch(`/api/projects/${pid}/review/by-agent`).catch(() => null),
    ]);
    if (!r1.ok) {
      const e = await r1.json().catch(() => ({}));
      throw new Error(_errMsg(Object.assign({ message: `HTTP ${r1.status}` }, e)));
    }
    const data = await r1.json();
    const byAgent = (r2 && r2.ok) ? await r2.json() : null;
    // Cambió de proyecto mientras viajaba (típico del poll de 12s): NO pisar el
    // estado — si no, la lista de A se pintaba en B y el commit mandaba paths de
    // A a /api/projects/B/review/commit. false = respuesta descartada.
    if (String(pid) !== String(_pid())) return false;
    if (_projectId == null) _projectId = pid;   // adoptamos el de la URL
    _data = data;
    _byAgent = byAgent;
    _cargadoEn = Date.now();
    // Depurar la selección de paths que ya no existen.
    const vivos = new Set([...(_data.archivos || []), ..._entradasByAgent()].map(a => a.path));
    for (const p of [..._selected]) if (!vivos.has(p)) _selected.delete(p);
    return true;
  }

  // ── Datos derivados ─────────────────────────────────────────────────
  // Every path by-agent knows (incl. the files of a new folder /review lists as «web/»).
  const _entradasByAgent = () => [...(_byAgent?.sin_atribuir || []),
    ...(_byAgent?.agentes || []).flatMap(g => g.archivos || [])];

  function _statDe(path) {
    const a = (_data?.archivos || []).find(x => x.path === path);
    if (!a) {
      const s = window.JarvisReviewGrupos?.statDeEntrada?.(_entradasByAgent().find(f => f.path === path));
      if (s) return s;
    }
    return { mas: a?.mas ?? '·', menos: a?.menos ?? '·', estado: a?.estado || 'M' };
  }

  // Clase del backend (core/politica_commit): 'real' | 'artefacto' | 'scratch'.
  // Sin dato (backend viejo) = real: nunca esconder trabajo por las dudas.
  function _claseDe(path) {
    const a = (_data?.archivos || []).find(x => x.path === path);
    if (a?.clase) return a.clase;
    for (const f of [...(_byAgent?.sin_atribuir || []), ...(_byAgent?.agentes || []).flatMap(g => g.archivos || [])]) {
      if (f.path === path && f.clase) return f.clase;
    }
    return 'real';
  }
  const _RG = () => window.JarvisReviewGrupos;
  let _genAbierto = false;   // el grupo de artefactos arranca plegado

  function _grupos() {
    const grupos = [];
    if (_byAgent && ((_byAgent.agentes || []).length || (_byAgent.sin_atribuir || []).length)) {
      for (const ag of (_byAgent.agentes || [])) {
        grupos.push({
          id: 'ag' + ag.terminal_id,
          nombre: ag.nombre || `${_L('Agente', 'Agent')} ${ag.terminal_id}`,
          archivos: (ag.archivos || []).map(f => ({ path: f.path, diff: f.diff, tambien: f.tambien || [] })),
        });
      }
      if ((_byAgent.sin_atribuir || []).length) {
        grupos.push({
          id: 'sin', nombre: _L('Sin atribuir', 'Unattributed'),
          archivos: (_byAgent.sin_atribuir || []).map(f => ({ path: f.path, diff: f.diff, tambien: f.tambien || [] })),
        });
      }
    } else {
      grupos.push({
        id: 'all', nombre: _L('Cambios', 'Changes'),
        archivos: (_data?.archivos || []).map(a => ({ path: a.path })),
      });
    }
    const RG = _RG();
    if (!RG) return grupos;
    return RG.separarArtefactos(grupos, _claseDe).map(g => g.artefacto
      ? Object.assign(g, { nombre: _L('Generado por herramientas', 'Generated by tools') })
      : g);
  }

  function _total() {
    let n = 0, mas = 0, menos = 0;
    for (const a of (_data?.archivos || [])) {
      if (_claseDe(a.path) === 'artefacto') continue;   // no es trabajo del proyecto
      n++; mas += Number(a.mas) || 0; menos += Number(a.menos) || 0;
    }
    return { n, mas, menos };
  }

  function _coincide(path) { return !_busqueda || path.toLowerCase().includes(_busqueda); }

  // ── Render: topbar ──────────────────────────────────────────────────
  function _renderTop() {
    const b = $('.rv-branch');
    if (b) {
      b.innerHTML = `${icon('git-branch', 14)}<span class="rv-branch-n">${esc(_data?.branch || '?')}</span>` +
        (_data?.ultimo ? `<span class="rv-ultimo">${esc(_data.ultimo)}</span>` : '');
      b.setAttribute('data-tip', `${_L('Rama', 'Branch')} ${_data?.branch || '?'}` + (_data?.ultimo ? ` · ${_data.ultimo}` : ''));
    }
    const s = $('.rv-sum');
    if (s) {
      const t = _total();
      s.innerHTML = `${t.n} ${t.n === 1 ? _L('archivo', 'file') : _L('archivos', 'files')}` +
        ` <span class="mas">+${t.mas}</span> <span class="menos">−${t.menos}</span>`;
    }
    _renderAgo();
    _renderPrBtn();
  }

  // «Abrir PR» solo tiene sentido fuera de la rama base (un PR de main a main no existe).
  function _renderPrBtn() {
    const btn = $('#rv-pr');
    if (!btn) return;
    const rama = _data?.branch || '';
    btn.hidden = !rama || !_data?.base || rama === _data.base;
    btn.setAttribute('data-tip', _L(`Subir ${rama} y abrir un PR contra ${_data?.base || ''}`,
                                    `Push ${rama} and open a PR against ${_data?.base || ''}`));
  }

  // «Actualizado hace N s» lives in the refresh button's tooltip (no ticking text).
  function _renderAgo() {
    const el = $('.rv-refresh');
    if (!el || !_cargadoEn) return;
    const s = Math.max(0, Math.round((Date.now() - _cargadoEn) / 1000));
    el.setAttribute('data-tip', _L('Refrescar', 'Refresh') + ' · ' + (s < 60
      ? _L(`actualizado hace ${s} s`, `updated ${s}s ago`)
      : _L(`actualizado hace ${Math.floor(s / 60)} min`, `updated ${Math.floor(s / 60)} min ago`)));
  }

  // ── Render: lista agrupada ──────────────────────────────────────────
  function _renderLista() {
    const cont = $('.rv-lista');
    if (!cont) return;
    const html = [];
    const RG = _RG();
    for (const g of _grupos()) {
      const files = g.archivos.filter(f => _coincide(f.path));
      if (!files.length) continue;
      const est = RG ? RG.estadoGrupo(files.map(f => f.path), _selected) : 'ninguno';
      const plegado = g.artefacto && !_genAbierto && !_busqueda;
      html.push(
        `<div class="rv-grupo${g.artefacto ? ' gen' : ''}${plegado ? ' plegado' : ''}" role="group" aria-label="${escAttr(g.nombre)}">` +
        `<div class="rv-ghead">` +
        `<input type="checkbox" class="check rv-gsel" data-sel="${escAttr(g.id)}"${est === 'todos' ? ' checked' : ''}` +
        `${est === 'algunos' ? ' data-parcial="1"' : ''}${plegado ? ' hidden' : ''} aria-label="${escAttr(_L('Marcar el grupo', 'Select group'))}">` +
        `<span class="rv-gname">${esc(g.nombre)}</span>` +
        `<span class="rv-gcount">${files.length}</span>` +
        (g.artefacto
          ? `<button type="button" class="btn btn--ghost btn--sm rv-gtoggle" aria-expanded="${!plegado}" ` +
            `data-tip="${escAttr(_L('Salida de herramientas (builds, logs): normalmente no se commitea', 'Tool output (builds, logs): usually not committed'))}">` +
            `${plegado ? _L('Mostrar', 'Show') : _L('Ocultar', 'Hide')}</button>`
          : '') +
        `</div>`
      );
      if (plegado) { html.push('</div>'); continue; }
      for (const f of files) {
        const st = _statDe(f.path);
        const activo = f.path === _activo;
        const marcado = _selected.has(f.path) ? ' checked' : '';
        const s = RG?.statTexto(st.mas, st.menos);
        html.push(
          `<div class="rv-fila${activo ? ' activo' : ''}" data-path="${escAttr(f.path)}" role="button" tabindex="0" ` +
          `aria-current="${activo}" data-tip="${escAttr(f.path)}" data-tip-side="left">` +
          `<input type="checkbox" class="check rv-check" data-path="${escAttr(f.path)}"${marcado} aria-label="${escAttr(_L('Seleccionar', 'Select') + ' ' + f.path)}">` +
          `<span class="rv-estado ${esc(st.estado)}" aria-hidden="true">${esc(st.estado)}</span>` +
          `<span class="rv-path">&lrm;${esc(f.path)}&lrm;</span>` +
          ((f.tambien || []).length
            ? `<span class="rv-tambien" data-tip="${escAttr(_L('Otro agente también tiene cambios sin commitear acá. El commit del grupo sube solo los de este agente.', 'Another agent also has uncommitted changes here. The group commit only takes this agent\'s.') + ' (' + f.tambien.join(', ') + ')')}">+ ${esc(f.tambien.join(', '))}</span>`
            : '') +
          (s
            ? `<span class="rv-stat"><span class="mas">${esc(s.mas)}</span> <span class="menos">${esc(s.menos)}</span></span>`
            : `<span class="rv-stat rv-stat-nuevo">${st.estado === 'A' ? _L('nuevo', 'new') : ''}</span>`) +
          `<button type="button" class="btn-icon btn-icon--sm rv-open" data-open="${escAttr(f.path)}" data-tip="${escAttr(_L('Abrir en el editor', 'Open in editor'))}" aria-label="${escAttr(_L('Abrir en el editor', 'Open in editor'))}">${icon('file', 14)}</button>` +
          `</div>`
        );
      }
      html.push('</div>');
    }
    cont.innerHTML = html.join('') || `<p class="rv-vacio">${_L('Sin resultados', 'No results')}</p>`;
    cont.querySelectorAll('.rv-gsel[data-parcial]').forEach(ch => { ch.indeterminate = true; });
    _wireLista();
    _renderCommitBtn();
  }

  function _wireLista() {
    const cont = $('.rv-lista');
    if (!cont) return;
    cont.querySelectorAll('.rv-check').forEach(ch =>
      ch.addEventListener('change', () => {
        if (ch.checked) _selected.add(ch.dataset.path); else _selected.delete(ch.dataset.path);
        _renderLista();
        cont.querySelector(`.rv-check[data-path="${CSS.escape(ch.dataset.path)}"]`)?.focus();
      }));
    cont.querySelectorAll('.rv-fila').forEach(row => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('.rv-check, .rv-open')) return;
        _seleccionar(row.dataset.path);
      });
      row.addEventListener('keydown', (e) => {
        if (e.target !== row) return;
        if (e.key === 'Enter') { e.preventDefault(); _seleccionar(row.dataset.path); }
        else if (e.key === ' ') {
          e.preventDefault();
          const ch = row.querySelector('.rv-check');
          if (ch) { ch.checked = !ch.checked; ch.dispatchEvent(new Event('change')); }
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const filas = [...cont.querySelectorAll('.rv-fila')];
          const i = filas.indexOf(row);
          filas[Math.max(0, Math.min(filas.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
        }
      });
    });
    cont.querySelectorAll('.rv-open').forEach(btn =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        window.JarvisAbrirArchivo?.(btn.dataset.open, 1);
      }));
    cont.querySelectorAll('.rv-gtoggle').forEach(btn =>
      btn.addEventListener('click', () => { _genAbierto = !_genAbierto; _renderLista(); }));
    cont.querySelectorAll('.rv-gsel').forEach(ch =>
      ch.addEventListener('change', () => {
        const g = _grupos().find(x => x.id === ch.dataset.sel);
        if (!g) return;
        const files = g.archivos.filter(f => _coincide(f.path));
        const todos = files.every(f => _selected.has(f.path));
        files.forEach(f => todos ? _selected.delete(f.path) : _selected.add(f.path));
        _renderLista();
      }));
  }

  function _renderCommitBtn() {
    const btn = $('#rv-commit');
    if (!btn) return;
    btn.disabled = _selected.size === 0;
    btn.textContent = _selected.size ? `${_L('Commit', 'Commit')} (${_selected.size})` : _L('Commit', 'Commit');
    btn.setAttribute('data-tip', _selected.size
      ? _L(`Commitear ${_selected.size} archivo(s)`, `Commit ${_selected.size} file(s)`)
      : _L('Marcá los archivos a commitear', 'Select the files to commit'));
    const rev = $('#rv-revert');
    if (rev) {
      rev.disabled = _selected.size === 0;
      const t = _selected.size
        ? _L(`Descartar los cambios de ${_selected.size} archivo(s)`, `Discard changes in ${_selected.size} file(s)`)
        : _L('Descartar cambios', 'Discard changes');
      rev.setAttribute('data-tip', t); rev.setAttribute('aria-label', t);
    }
  }

  // ── Diff ────────────────────────────────────────────────────────────
  // Monaco (shared/monaco.js): una sola carga; el tema 'jarvis-dark' sale de la
  // apariencia actual cada vez que se abre un diff.
  async function _monaco() {
    try { return (await window.JarvisMonaco?.cargar?.()) || window.monaco || null; }
    catch (_) { return window.monaco || null; }
  }

  function _diffsMap() {
    const map = new Map();
    if (_byAgent) {
      for (const ag of (_byAgent.agentes || [])) for (const f of (ag.archivos || [])) map.set(f.path, f.diff || '');
      for (const f of (_byAgent.sin_atribuir || [])) map.set(f.path, f.diff || '');
    }
    return map;
  }

  function _diffTextoDe(path) {
    const m = _diffsMap();
    if (m.has(path)) return m.get(path);
    const full = _data?.diff || '';
    for (const sec of full.split(/(?=^diff --git )/m)) {
      const mm = /^diff --git a\/(.+?) b\/(.+)$/m.exec(sec);
      if (mm && (mm[2] === path || mm[1] === path)) return sec;
    }
    return '';
  }

  function _renderDiffTexto(diff) {
    const out = [];
    for (const linea of diff.split('\n')) {
      if (linea.startsWith('diff --git')) {
        const path = (linea.split(' b/')[1] || '').trim();
        out.push(`<div class="rv-file-sec" data-path="${escAttr(path)}"><div class="rv-file-head">${esc(path)}</div>`);
      } else if (linea.startsWith('@@')) {
        out.push(`<div class="rv-linea hunk">${esc(linea)}</div>`);
      } else if (linea.startsWith('+') && !linea.startsWith('+++')) {
        out.push(`<div class="rv-linea add">${esc(linea)}</div>`);
      } else if (linea.startsWith('-') && !linea.startsWith('---')) {
        out.push(`<div class="rv-linea del">${esc(linea)}</div>`);
      } else if (linea.startsWith('+++') || linea.startsWith('---') || linea.startsWith('index ')
              || linea.startsWith('new file') || linea.startsWith('deleted file')
              || linea.startsWith('similarity') || linea.startsWith('rename ')) {
        out.push(`<div class="rv-linea meta">${esc(linea)}</div>`);
      } else {
        out.push(`<div class="rv-linea">${esc(linea)}</div>`);
      }
    }
    return `<div>${out.join('')}</div>`;
  }

  function _seleccionar(path) {
    _activo = path;
    _renderLista();
    _mostrarDiff(path);
  }

  async function _mostrarDiff(path) {
    const bar = $('.rv-filebar');
    if (bar) bar.innerHTML = `<span class="rv-fpath">&lrm;${esc(path)}&lrm;</span>`;
    const host = $('#rv-diff-host');
    const text = $('.rv-textdiff');
    if (text) { text.hidden = true; text.innerHTML = ''; }
    // El placeholder SOLO se pinta ANTES de crear el editor: una vez creado, su
    // DOM vive dentro de #rv-diff-host y NO se debe vaciar (lo desengancharía y
    // el panel quedaría en blanco en la 2ª selección).
    if (host && !_diffEditor) {
      host.hidden = false;
      host.innerHTML = `<p class="rv-vacio"><span class="spinner"></span>${_L('Cargando diff…', 'Loading diff…')}</p>`;
    }

    let pair = null;
    try {
      const r = await fetch(`/api/projects/${_projectId}/review/file?path=${encodeURIComponent(path)}`);
      if (r.ok) pair = await r.json();
    } catch (_) {}
    if (_activo !== path) return;

    const monaco = await _monaco();
    if (_activo !== path) return;

    const sinContenido = !pair || (!pair.original && !pair.modified);
    if (!monaco || sinContenido || pair.binary || !host) {
      if (host) host.hidden = true;
      if (text) {
        text.hidden = false;
        const d = _diffTextoDe(path);
        text.innerHTML = d ? _renderDiffTexto(d)
          : `<p class="rv-vacio">${_L('Sin diff para este archivo', 'No diff for this file')}</p>`;
      }
      return;
    }

    host.hidden = false;
    if (!_diffEditor) {
      host.innerHTML = '';   // limpiar el placeholder SOLO antes de crear
      _diffEditor = monaco.editor.createDiffEditor(host, {
        readOnly: true, automaticLayout: true, theme: 'jarvis-dark',
        renderSideBySide: false, fontSize: 12, scrollBeyondLastLine: false,
        renderOverviewRuler: false, minimap: { enabled: false },
        originalEditable: false,
      });
    }
    if (_diffModelos) {
      try { _diffModelos.original.dispose(); } catch (_) {}
      try { _diffModelos.modified.dispose(); } catch (_) {}
    }
    const lang = pair.language || 'plaintext';
    _diffModelos = {
      original: monaco.editor.createModel(pair.original || '', lang),
      modified: monaco.editor.createModel(pair.modified || '', lang),
    };
    _diffEditor.setModel(_diffModelos);
    _diffEditor.layout();
  }

  // ── Commit ──────────────────────────────────────────────────────────
  // Si TODO lo seleccionado es de un mismo agente, el commit va "por agente":
  // el server sube solo SUS hunks en archivos que otro también tocó.
  function _agenteDeSeleccion() {
    const grupos = (_byAgent?.agentes || []);
    for (const g of grupos) {
      const suyos = new Set((g.archivos || []).map(f => f.path));
      if (_selected.size && [..._selected].every(p => suyos.has(p))) return g.terminal_id;
    }
    return null;
  }

  async function _commit() {
    const inp = $('#rv-msg');
    const btn = $('#rv-commit');
    const msg = (inp?.value || '').trim();
    if (!msg) {
      toast(_L('Escribí un mensaje de commit', 'Write a commit message'), 'warning');
      inp?.focus();
      return;
    }
    if (!_selected.size) return;
    if (btn) btn.disabled = true;
    try {
      const agente = _agenteDeSeleccion();
      const r = await fetch(`/api/projects/${_projectId}/review/commit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ archivos: [..._selected], mensaje: msg },
          agente != null ? { agente } : {})),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false) throw new Error(_errMsg(d.error ? d : Object.assign({ message: `HTTP ${r.status}` }, d)));
      toast(_L('Commiteado', 'Committed') + (d.commit ? ' ' + d.commit : '') +
        ((d.por_hunk || []).length
          ? _L(` · de ${d.por_hunk.join(', ')} solo los cambios de este agente`, ` · only this agent's changes from ${d.por_hunk.join(', ')}`)
          : ''), 'success', 6000);
      if ((d.omitidos || []).length) {
        toast(_L('Quedaron afuera: ', 'Left out: ') + d.omitidos.map(o => `${o.path} (${o.motivo})`).join('; '), 'warning', 9000);
      }
      _selected.clear();
      _activo = null;
      if (inp) inp.value = '';
      if (await _cargar()) _render();
    } catch (e) {
      toast(_errMsg(e), 'error');
    } finally {
      _renderCommitBtn();
    }
  }

  // Deshace un "Descartar": restaura los archivos desde la copia que guardó el server.
  async function _deshacer(respaldo, archivos) {
    try {
      const r = await fetch(`/api/projects/${_projectId}/review/deshacer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ respaldo, archivos }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false) throw new Error(_errMsg(d.error ? d : Object.assign({ message: `HTTP ${r.status}` }, d)));
      toast(_L(`Recuperados ${(d.restaurados || []).length} archivo(s)`, `Restored ${(d.restaurados || []).length} file(s)`), 'success');
      if (await _cargar()) _render();
    } catch (e) {
      toast(_errMsg(e), 'error');
    }
  }

  // ── Descartar (revert) ──────────────────────────────────────────────
  async function _revertir() {
    if (!_selected.size) return;
    const paths = [..._selected];
    // El <p> del confirm colapsa los saltos de línea: lista corrida con comas.
    const lista = paths.slice(0, 6).join(', ') + (paths.length > 6 ? ` (+${paths.length - 6})` : '');
    const ok = await confirmar(
      _L(`Los cambios de estos archivos vuelven a como están en HEAD y los archivos nuevos se borran. Antes se guarda una copia: vas a poder deshacerlo. Archivos: ${lista}`,
         `These files go back to how they are in HEAD and new files are deleted. A copy is saved first, so you can undo it. Files: ${lista}`),
      { titulo: _L('¿Descartar cambios?', 'Discard changes?'),
        confirmText: _L('Descartar', 'Discard'), cancelText: _L('Cancelar', 'Cancel'), peligro: true });
    if (!ok) return;
    const btn = $('#rv-revert');
    if (btn) btn.disabled = true;
    try {
      const r = await fetch(`/api/projects/${_projectId}/review/revert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ archivos: paths }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false) throw new Error(_errMsg(d.error ? d : Object.assign({ message: `HTTP ${r.status}` }, d)));
      const respaldo = d.respaldo;
      const tocados = [...(d.revertidos || []), ...(d.borrados || [])];
      toast(_L(`Descartados ${paths.length} archivo(s)`, `Discarded ${paths.length} file(s)`), 'success', 12000,
        respaldo && tocados.length ? { accion: { texto: _L('Deshacer', 'Undo'), alHacer: () => _deshacer(respaldo, tocados) } } : {});
      _selected.clear();
      if (paths.includes(_activo)) _activo = null;
      if (await _cargar()) _render();
    } catch (e) {
      toast(_errMsg(e), 'error');
    } finally {
      _renderCommitBtn();
    }
  }

  // ── Abrir PR ────────────────────────────────────────────────────────
  async function _abrirPr() {
    const rama = _data?.branch, base = _data?.base;
    if (!rama || !base || rama === base) return;
    const pendientes = (_data?.archivos || []).length;
    const ok = await confirmar(
      _L(`Se sube la rama ${rama} a origin y se abre un PR contra ${base} con sus commits.` +
           (pendientes ? ` Los ${pendientes} archivo(s) sin commitear NO entran.` : ''),
         `Branch ${rama} is pushed to origin and a PR against ${base} is opened with its commits.` +
           (pendientes ? ` The ${pendientes} uncommitted file(s) are NOT included.` : '')),
      { titulo: _L('¿Abrir PR?', 'Open PR?'),
        confirmText: _L('Abrir PR', 'Open PR'), cancelText: _L('Cancelar', 'Cancel') });
    if (!ok) return;
    const btn = $('#rv-pr');
    if (btn) btn.disabled = true;
    try {
      const r = await fetch(`/api/projects/${_projectId}/review/pr`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false) throw new Error(_errMsg(d.error ? d : Object.assign({ message: `HTTP ${r.status}` }, d)));
      toast((d.existente ? _L('Ya había un PR', 'PR already open') : _L('PR abierto', 'PR opened')) +
            (d.url ? ' ' + d.url : ''), 'success');
      if (d.url && /^https:\/\//.test(d.url)) window.open(d.url, '_blank', 'noopener');
    } catch (e) {
      toast(_errMsg(e), 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ── Render global ───────────────────────────────────────────────────
  function _render() {
    if (!_data) return;
    const body = $('.rv-body');
    const vacio = $('.rv-emptystate');
    if (_data.limpio) {
      if (body) body.hidden = true;
      if (vacio) vacio.hidden = false;
      _renderTop();
      return;
    }
    if (body) body.hidden = false;
    if (vacio) vacio.hidden = true;
    _renderTop();
    _renderLista();
    if (_activo) _mostrarDiff(_activo);
  }

  // Re-traduce los textos fijos (placeholders/títulos) al cambiar de idioma sin
  // reconstruir los inputs (no se pierde lo que el usuario escribió).
  function _alCambiarIdioma() {
    const pane = _pane();
    if (!pane || !pane.querySelector('.rv-modal')) return;
    pane.querySelector('.rv-modal').setAttribute('aria-label', _L('Revisar cambios', 'Review changes'));
    const s = $('#rv-search');
    if (s) { s.placeholder = _L('Filtrar archivos', 'Filter files'); s.setAttribute('aria-label', s.placeholder); }
    const m = $('#rv-msg');
    if (m) { m.placeholder = _L('Mensaje de commit', 'Commit message'); m.setAttribute('aria-label', m.placeholder); }
    const r = pane.querySelector('.rv-refresh');
    if (r) r.setAttribute('aria-label', _L('Refrescar', 'Refresh'));
    const pr = pane.querySelector('#rv-pr');
    if (pr) pr.textContent = _L('Abrir PR', 'Open PR');
    const tit = pane.querySelector('.rv-titulo');
    if (tit) tit.textContent = _L('Cambios', 'Changes');
    _renderCommitBtn();
    const et = pane.querySelector('.rv-emptystate .empty-state__title');
    if (et) et.textContent = _L('Todo commiteado', 'Everything committed');
    const ed = pane.querySelector('.rv-emptystate .empty-state__desc');
    if (ed) ed.textContent = _L('No hay cambios sin commitear en este proyecto.', 'There are no uncommitted changes in this project.');
    if (!_activo) {
      const fb = pane.querySelector('.rv-fpath');
      if (fb) fb.textContent = _L('Elegí un archivo para ver su diff', 'Pick a file to see its diff');
    }
    if (_data) { _renderTop(); _renderLista(); if (_activo) _mostrarDiff(_activo); }
  }

  function _montar() {
    const pane = _pane();
    if (!pane || pane.querySelector('.rv-modal')) return;
    pane.innerHTML = `
      <div class="rv-modal" role="region" aria-label="${_L('Revisar cambios', 'Review changes')}">
        <div class="rv-top">
          <span class="rv-titulo">${_L('Cambios', 'Changes')}</span>
          <span class="rv-sum"></span>
          <span class="rv-spacer"></span>
          <button class="btn btn--sm" id="rv-pr" type="button" hidden>${_L('Abrir PR', 'Open PR')}</button>
          <button class="btn-icon btn-icon--sm rv-refresh" type="button" data-tip="${_L('Refrescar', 'Refresh')}"
                  aria-label="${_L('Refrescar', 'Refresh')}">${icon('refresh', 14)}</button>
        </div>
        <div class="rv-branch"></div>
        <div class="rv-body">
          <div class="rv-side">
            <span class="input-wrap rv-find">
              ${icon('search', 14)}
              <input type="text" class="input input--sm rv-search" id="rv-search" placeholder="${_L('Filtrar archivos', 'Filter files')}"
                     aria-label="${_L('Filtrar archivos', 'Filter files')}" autocomplete="off" spellcheck="false">
            </span>
            <div class="rv-lista"></div>
            <div class="rv-commit">
              <input type="text" class="input input--sm rv-msg" id="rv-msg" placeholder="${_L('Mensaje de commit', 'Commit message')}"
                     aria-label="${_L('Mensaje de commit', 'Commit message')}" autocomplete="off">
              <button type="button" class="btn-icon btn-icon--sm rv-revertbtn" id="rv-revert" disabled>${icon('undo', 14)}</button>
              <button type="button" class="btn btn--sm btn--primary rv-commitbtn" id="rv-commit" disabled>Commit</button>
            </div>
          </div>
          <div class="rv-main">
            <div class="rv-filebar"><span class="rv-fpath">${_L('Elegí un archivo para ver su diff', 'Pick a file to see its diff')}</span></div>
            <div class="rv-diffhost" id="rv-diff-host"></div>
            <div class="rv-textdiff" hidden></div>
          </div>
        </div>
        <div class="rv-emptystate empty-state" hidden>
          ${icon('check', 20)}
          <p class="empty-state__title">${_L('Todo commiteado', 'Everything committed')}</p>
          <p class="empty-state__desc">${_L('No hay cambios sin commitear en este proyecto.', 'There are no uncommitted changes in this project.')}</p>
        </div>
      </div>`;
    pane.querySelector('.rv-refresh').addEventListener('click', async (e) => {
      const b = e.currentTarget;
      b.setAttribute('aria-busy', 'true');
      try { if (await _cargar()) _render(); } catch (err) { toast(_errMsg(err), 'error'); }
      b.removeAttribute('aria-busy');
    });
    pane.querySelector('#rv-search').addEventListener('input', (e) => {
      _busqueda = e.target.value.trim().toLowerCase();
      _renderLista();
    });
    pane.querySelector('#rv-commit').addEventListener('click', _commit);
    pane.querySelector('#rv-revert').addEventListener('click', _revertir);
    pane.querySelector('#rv-pr').addEventListener('click', _abrirPr);
    pane.querySelector('#rv-msg').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); _commit(); }
    });
    window.addEventListener('jarvis:lang', _alCambiarIdioma);
  }

  function _arrancarTimers() {
    if (!_agoTimer) _agoTimer = setInterval(_renderAgo, 1000);
    if (!_pollTimer) {
      _pollTimer = setInterval(async () => {
        const p = _pane();
        if (!p || p.hidden) return;
        if ($('#rv-msg')?.value) return;   // no recargar mientras se escribe el commit
        try { if (await _cargar()) { _renderTop(); _renderLista(); } } catch (_) {}
      }, 12000);
    }
  }

  async function mostrarEnPane() {
    _montar();
    const pane = _pane();
    if (!pane) return;
    _arrancarTimers();
    const lista = $('.rv-lista');
    if (lista && !_data) lista.innerHTML = `<p class="rv-vacio"><span class="spinner"></span>${_L('Cargando…', 'Loading…')}</p>`;
    const pid = _pid();
    try {
      if (!(await _cargar())) return;   // cambió de proyecto mientras cargaba
      _render();
    } catch (e) {
      if (lista) lista.innerHTML = `<p class="rv-vacio rv-err"><span class="dot dot--err"></span>${_L('No se pudieron cargar los cambios', 'Could not load the changes')}: ${esc(_errMsg(e))}</p>`;
    }
  }

  window.JarvisReview = {
    init(projectId) { _projectId = projectId; },
    onProjectChanged(projectId) {
      _projectId = projectId;
      _data = null; _byAgent = null; _activo = null; _selected = new Set();
      if (_diffModelos) {
        try { _diffModelos.original.dispose(); } catch (_) {}
        try { _diffModelos.modified.dispose(); } catch (_) {}
        _diffModelos = null;
      }
      const pane = _pane();
      if (pane && !pane.hidden) mostrarEnPane();
    },
    mostrarEnPane,
    /** Abre el diff de UN archivo (botón «Ver cambios» del editor, borrados de «Archivos»). */
    verArchivo(path) {
      if (!path) return;
      _activo = path;
      if (_data) _seleccionar(path); else mostrarEnPane();
    },
  };
})();
