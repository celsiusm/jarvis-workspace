// JARVIS — ⚙ → Extensiones (read-only, redesign 2026-12).
//
// Answers one question: "what will EACH AI read in this project?" — the
// skills, commands, agents, rules and instructions of Claude Code, Codex,
// Gemini, Cursor, Copilot… (core/skills_ia.py) plus the Claude Code plugins
// installed in your user. Nothing is toggled, created or installed here:
// plugins are managed with /plugin inside Claude Code, and the files are
// plain files («Archivos» / the editor). A row opens the file read-only in a
// dialog (project files can jump to the editor; user-scope files show only
// their summary, never their content).
// Backend: GET /api/projects/{id}/skills/detectadas (+ /contenido?path=) and
// GET /api/plugins/instalados.
//
// Exposes window.JarvisExtensiones = { montar(el, opts), desmontar(), pure }.
// The pure logic (filter, grouping) is exported for the Node tests
// (__tests__/extensions.test.js).
(function (global) {
  'use strict';

  /* ═══════════════════════════════════════════════════════════
     PURE LOGIC (no DOM)
     ═══════════════════════════════════════════════════════════ */

  const KINDS = {
    skill:        { label: 'Skill',         uno: 'skill',         varios: 'skills' },
    command:      { label: 'Comando',       uno: 'comando',       varios: 'comandos' },
    agent:        { label: 'Agente',        uno: 'agente',        varios: 'agentes' },
    rules:        { label: 'Reglas',        uno: 'regla',         varios: 'reglas' },
    instructions: { label: 'Instrucciones', uno: 'archivo de instrucciones', varios: 'archivos de instrucciones' },
    config:       { label: 'Config',        uno: 'config',        varios: 'config' },
  };

  // Monogram for the AIs without a logo in shared/icons (cliLogo falls back to "$").
  const MONOGRAMA = { gemini: 'G', copilot: 'Co', windsurf: 'W', cline: 'Cl', roo: 'R' };

  // Case- and accent-insensitive: "configuracion" finds "Configuración".
  const _norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  function coincide(campos, q) {
    const n = _norm(q).trim();
    if (!n) return true;
    const heno = _norm((Array.isArray(campos) ? campos : [campos]).join(' '));
    return n.split(/\s+/).every(t => heno.includes(t));
  }

  function filtrarItems(items, { ia = 'todas', q = '' } = {}) {
    return (items || []).filter(i =>
      (ia === 'todas' || i.ia === ia) &&
      coincide([i.nombre, i.descripcion, i.path, i.ia_label, (KINDS[i.kind] || {}).label, i.detalle], q));
  }

  // [{ herr, items }] in catalog order (Claude first). AIs without items don't
  // show; `sinArchivos` lists them apart (the "we also looked for").
  function agrupar(items, catalogo) {
    const por = new Map();
    for (const it of items || []) {
      if (!por.has(it.ia)) por.set(it.ia, []);
      por.get(it.ia).push(it);
    }
    const grupos = [];
    for (const h of catalogo || []) if (por.has(h.id)) grupos.push({ herr: h, items: por.get(h.id) });
    // AIs the catalog doesn't know (shouldn't happen) go last, never lost.
    for (const [id, its] of por) if (!(catalogo || []).some(h => h.id === id)) {
      grupos.push({ herr: { id, label: its[0].ia_label || id, lee: [] }, items: its });
    }
    return grupos;
  }

  function sinArchivos(catalogo, herramientas) {
    const con = new Set((herramientas || []).map(h => h.id));
    return (catalogo || []).filter(h => !con.has(h.id));
  }

  // "1 regla" / "3 reglas": the count in each AI's header.
  const etiquetaCuenta = (kind, n) => {
    const k = KINDS[kind];
    return k ? (n === 1 ? k.uno : k.varios) : String(kind);
  };

  const pure = { KINDS, MONOGRAMA, coincide, filtrarItems, agrupar, sinArchivos, etiquetaCuenta };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  /* ═══════════════════════════════════════════════════════════
     DOM
     ═══════════════════════════════════════════════════════════ */

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const _t = (s) => global.JarvisI18n?.t?.(s) ?? s;
  const ic = (n, s = 14) => (typeof global.icon === 'function' ? global.icon(n, s) : '');
  // `detalle` arrives in Spanish from the backend (core/skills_ia.py): 'siempre',
  // 'modo {m}', 'aplica a {carpeta}/' or a glob.
  const _det = (d) => {
    const s = String(d ?? '');
    const m = /^modo (.+)$/.exec(s);
    return m ? _t('modo {m}').replace('{m}', m[1]) : _t(s);
  };

  const S = { root: null, pid: null, q: '', plugins: null, det: null, err: { plugins: '', det: '' }, gen: 0 };

  function marca(h, size = 16) {
    const id = h?.id || h;
    if (h?.logo && typeof global.cliLogo === 'function') {
      return `<span class="ex-mark" data-ia="${esc(id)}">${global.cliLogo(h.logo, size)}</span>`;
    }
    const mono = MONOGRAMA[id] || String(h?.label || id).slice(0, 1);
    return `<span class="ex-mark ex-mono" data-ia="${esc(id)}" aria-hidden="true">${esc(mono)}</span>`;
  }
  const catalogo = () => S.det?.catalogo || [];
  const herrDe = (id) => catalogo().find(h => h.id === id) || { id, label: id, lee: [] };
  const $ = (sel) => S.root?.querySelector(sel);

  /* ── Mount ── */
  function montar(el, opts = {}) {
    desmontar();
    S.root = el; S.pid = opts.projectId ?? null; S.q = '';
    S.plugins = null; S.det = null; S.err = { plugins: '', det: '' };
    const gen = ++S.gen;
    el.innerHTML = `
      <div class="ex">
        <span class="input-wrap ex-find">
          ${ic('search', 14)}
          <input type="text" class="input input--sm ex-q" placeholder="${esc(_t('Filtrar skills, reglas o plugins'))}"
                 autocomplete="off" spellcheck="false" aria-label="${esc(_t('Filtrar skills, reglas o plugins'))}">
        </span>
        <div class="ex-files"></div>
        <div class="ex-plugins"></div>
      </div>`;
    const ex = el.querySelector('.ex');
    ex.addEventListener('click', _onClick);
    ex.querySelector('.ex-q').addEventListener('input', (e) => { S.q = e.target.value; _pintar(); });
    _pintar();
    if (S.pid) _cargarDetectadas(gen);
    _cargarPlugins(gen);
  }

  function desmontar() {
    S.gen++;
    S.root = null;
  }

  /* ── Load ── */
  async function _json(url) {
    const r = await fetch(url);
    if (!r.ok) {
      let det = `HTTP ${r.status}`;
      try { det = (await r.json()).detail || det; } catch {}
      throw new Error(det);
    }
    return r.json();
  }

  async function _cargarPlugins(gen = S.gen) {
    try {
      const inst = await _json('/api/plugins/instalados');
      if (gen !== S.gen) return;
      S.plugins = inst || []; S.err.plugins = '';
    } catch (e) {
      if (gen !== S.gen) return;
      S.plugins = S.plugins || []; S.err.plugins = e.message;
    }
    _pintarPlugins();
  }

  async function _cargarDetectadas(gen = S.gen) {
    try {
      const d = await _json(`/api/projects/${S.pid}/skills/detectadas`);
      if (gen !== S.gen) return;
      S.det = d; S.err.det = '';
    } catch (e) {
      if (gen !== S.gen) return;
      S.det = S.det || { items: [], herramientas: [], catalogo: [] }; S.err.det = e.message;
    }
    _pintarArchivos();
  }

  /* ── Paint ── */
  function _pintar() { _pintarArchivos(); _pintarPlugins(); }

  const _cargando = (txt) => `<p class="sx-loading"><span class="spinner"></span>${esc(_t(txt))}</p>`;
  const _error = (msg, act) => `
    <p class="sx-error"><span class="dot dot--err"></span>${esc(_t('No se pudo cargar'))}: ${esc(msg)}
      <button type="button" class="btn btn--ghost btn--sm" data-act="${act}">${esc(_t('Reintentar'))}</button></p>`;

  function _pintarArchivos() {
    const v = $('.ex-files');
    if (!v) return;
    if (!S.pid) {
      v.innerHTML = `<div class="empty-state sx-empty">${ic('folder', 20)}
        <p class="empty-state__title">${esc(_t('Sin proyecto abierto'))}</p>
        <p class="empty-state__desc">${esc(_t('Abrí un proyecto para ver sus skills, reglas e instrucciones.'))}</p></div>`;
      return;
    }
    if (!S.det) { v.innerHTML = _cargando('Buscando lo que lee cada IA…'); return; }
    if (S.err.det && !S.det.items.length) { v.innerHTML = _error(S.err.det, 'recargar-det'); return; }
    const visibles = filtrarItems(S.det.items, { q: S.q });
    const grupos = agrupar(visibles, S.det.catalogo);
    const faltan = sinArchivos(S.det.catalogo, S.det.herramientas);
    const pie = faltan.length && !S.q
      ? `<p class="sx-pie ex-faltan">${esc(_t('Sin archivos en este proyecto'))}: ${faltan.map(h => esc(h.label)).join(' · ')}</p>`
      : '';
    if (!grupos.length) {
      v.innerHTML = `<section class="sx-grp"><div class="sx-grp-h"><h3 class="group-title">${esc(_t('Skills e instrucciones'))}</h3></div>
        <p class="ex-vacio">${S.q ? `${esc(_t('Nada coincide con'))} «${esc(S.q)}».`
          : esc(_t('Ninguna IA tiene skills, reglas ni instrucciones en este proyecto.'))}</p>${pie}</section>`;
      return;
    }
    v.innerHTML = grupos.map(_grupoHTML).join('') + pie;
  }

  function _grupoHTML({ herr, items }) {
    const kinds = {};
    items.forEach(i => { kinds[i.kind] = (kinds[i.kind] || 0) + 1; });
    const resumen = Object.entries(kinds).map(([k, n]) => `${n} ${_t(etiquetaCuenta(k, n))}`).join(' · ');
    const lee = (herr.lee || []).slice(0, 4).join(' · ');
    return `
      <section class="sx-grp ex-grp" data-ia="${esc(herr.id)}">
        <div class="sx-grp-h">${marca(herr, 16)}<h3 class="group-title">${esc(herr.label)}</h3>
          <span class="ex-grp-m">${esc(resumen)}</span>
          ${lee ? `<span class="ex-lee" data-i18n-skip>${esc(_t('lee') + ' ' + lee)}</span>` : ''}</div>
        <div class="group">${items.map(_filaHTML).join('')}</div>
      </section>`;
  }

  function _filaHTML(it) {
    const k = KINDS[it.kind] || { label: it.kind };
    const usr = it.alcance === 'usuario';
    return `
      <button type="button" class="ex-row" data-act="abrir" data-path="${esc(it.path)}" data-ia="${esc(it.ia)}">
        <span class="ex-row-t">
          <span class="ex-row-n" data-i18n-skip>${esc(it.nombre)}</span>
          <span class="ex-row-d" data-i18n-skip>${esc(it.descripcion || '')}<code>${esc('‎' + it.path + '‎')}</code></span>
        </span>
        ${it.detalle ? `<span class="ex-row-x">${esc(_det(it.detalle))}</span>` : ''}
        ${usr ? `<span class="tag" data-tip="${esc(_t('De tu usuario (~/): aplica a todos tus proyectos'))}">${esc(_t('Usuario'))}</span>` : ''}
        <span class="tag">${esc(_t(k.label))}</span>
      </button>`;
  }

  function _pintarPlugins() {
    const v = $('.ex-plugins');
    if (!v) return;
    const claude = typeof global.cliLogo === 'function' ? `<span class="ex-mark">${global.cliLogo('claude', 16)}</span>` : '';
    const head = `<div class="sx-grp-h">${claude}<h3 class="group-title">${esc(_t('Plugins de Claude Code'))}</h3>
      <span class="ex-lee">${esc(_t('Se instalan y se prenden con /plugin en Claude Code'))}</span></div>`;
    if (S.plugins == null) { v.innerHTML = `<section class="sx-grp" data-key="Plugins instalados">${head}${_cargando('Cargando plugins…')}</section>`; return; }
    if (S.err.plugins && !S.plugins.length) { v.innerHTML = `<section class="sx-grp">${head}${_error(S.err.plugins, 'recargar-plug')}</section>`; return; }
    const lista = S.plugins.filter(p => coincide([p.nombre, p.descripcion, p.full_id], S.q));
    const cuerpo = !S.plugins.length
      ? `<p class="ex-vacio">${esc(_t('Ningún plugin instalado.'))}</p>`
      : !lista.length
      ? `<p class="ex-vacio">${esc(_t('Nada coincide con'))} «${esc(S.q)}».</p>`
      : `<div class="group">${lista.map(p => `
          <div class="ex-row ex-plug" data-tip="${esc(p.full_id)}" data-tip-side="top">
            <span class="ex-row-t">
              <span class="ex-row-n" data-i18n-skip>${esc(p.nombre)}</span>
              ${p.descripcion ? `<span class="ex-row-d" lang="en" data-i18n-skip>${esc(p.descripcion)}</span>` : ''}
            </span>
            ${p.version && p.version !== 'unknown' ? `<span class="tag" data-i18n-skip>v${esc(p.version)}</span>` : ''}
          </div>`).join('')}</div>`;
    v.innerHTML = `<section class="sx-grp" data-key="Plugins instalados">${head}${cuerpo}</section>`;
  }

  /* ── Actions ── */
  function _onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b || !S.root?.contains(b)) return;
    const act = b.dataset.act;
    if (act === 'abrir') _leer(b.dataset.path);
    else if (act === 'recargar-det') { S.det = null; _pintarArchivos(); _cargarDetectadas(); }
    else if (act === 'recargar-plug') { S.plugins = null; _pintarPlugins(); _cargarPlugins(); }
  }

  // Read-only view of one detected file. User-scope files (~/) show only
  // their summary: their content never leaves the backend.
  async function _leer(path) {
    const it = (S.det?.items || []).find(i => i.path === path);
    if (!it || !global.ui?.dialogo) return;
    const h = herrDe(it.ia);
    const usr = it.alcance === 'usuario';
    const tipo = _t((KINDS[it.kind] || { label: it.kind }).label);
    const cuerpo = document.createElement('div');
    cuerpo.className = 'ex-leer';
    cuerpo.innerHTML = `
      ${it.descripcion ? `<p class="ex-leer-d" data-i18n-skip>${esc(it.descripcion)}</p>` : ''}
      <dl class="ex-leer-dl">
        <dt>${esc(_t('Lo lee'))}</dt><dd>${marca(h, 14)}${esc(h.label)}</dd>
        <dt>${esc(_t('Tipo'))}</dt><dd>${esc(tipo)}</dd>
        <dt>${esc(_t('Alcance'))}</dt><dd>${esc(usr ? _t('Tu usuario (~/) — aplica a todos tus proyectos') : _t('Este proyecto'))}</dd>
        ${it.detalle ? `<dt>${esc(_t('Aplica a'))}</dt><dd><code>${esc(_det(it.detalle))}</code></dd>` : ''}
        <dt>${esc(_t('Ubicación'))}</dt><dd><code data-i18n-skip>${esc(it.path)}</code></dd>
      </dl>
      ${usr
        ? `<p class="ex-leer-lock">${ic('eye-off', 14)}${esc(_t('Archivo de tu usuario: se muestra solo el resumen, nunca el contenido.'))}</p>`
        : `<pre class="ex-leer-pre" data-i18n-skip aria-label="${esc(_t('Contenido'))}">${esc(_t('Cargando…'))}</pre>`}`;
    const acciones = usr ? [{ texto: _t('Cerrar'), valor: null, primaria: true }]
      : [{ texto: _t('Abrir en el editor'), valor: 'editor' }, { texto: _t('Cerrar'), valor: null, primaria: true }];
    const p = global.ui.dialogo({ titulo: it.nombre, cuerpo, ancho: 'lg', acciones, clase: 'ex-dialogo' });
    if (!usr) {
      try {
        const d = await _json(`/api/projects/${S.pid}/skills/detectadas/contenido?path=${encodeURIComponent(it.path)}`);
        const pre = cuerpo.querySelector('.ex-leer-pre');
        if (pre) pre.textContent = d.content + (d.truncado ? `\n\n… ${_t('(truncado)')}` : '');
      } catch (err) {
        const pre = cuerpo.querySelector('.ex-leer-pre');
        if (pre) pre.textContent = `${_t('No se pudo leer')}: ${err.message}`;
      }
    }
    if (await p === 'editor') {
      if (!global.JarvisAbrirArchivo) { global.toast?.(_t('El editor no está disponible'), 'warning'); return; }
      global.JarvisSettings?.close?.();
      global.JarvisAbrirArchivo(it.path);
    }
  }

  global.JarvisExtensiones = { montar, desmontar, pure };
})(typeof window !== 'undefined' ? window : globalThis);
