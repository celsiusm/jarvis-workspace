// JARVIS — «Nueva terminal» (Ctrl+\ · the sidebar's compose icon · the empty
// project). A palette-style list (spec §8.10): one row per CLI — logo, name,
// what it is and its active account. Type to filter («cod» → Codex), ↑/↓ +
// Enter or 1–9 to create that terminal in the current project. CLIs that are
// not installed follow under «Sin instalar» with an «Instalar» button whose
// tooltip shows the exact command (shared/cli-instalar.js runs it).
// onPick({[tipo]: 1}, null) → workspace.js creates the terminal.
(function (global) {
  'use strict';

  const OPCIONES = [
    { tipo: 'claude',      label: 'Claude Code', desc: 'El agente de Anthropic' },
    { tipo: 'codex',       label: 'Codex',       desc: 'El CLI de OpenAI' },
    { tipo: 'opencode',    label: 'OpenCode',    desc: 'Agente open-source' },
    { tipo: 'qwen',        label: 'Qwen Code',   desc: 'El coder de Alibaba' },
    { tipo: 'antigravity', label: 'Antigravity', desc: 'El agente de Google' },
    { tipo: 'grok',        label: 'Grok Build',  desc: 'El agente de xAI' },
    { tipo: 'cursor',      label: 'Cursor',      desc: 'El agente de Cursor' },
    { tipo: 'pi',          label: 'Pi',          desc: 'El agente de Earendil' },
    { tipo: 'manual',      label: 'Shell',       desc: 'Terminal sin agente' },
  ];

  const _norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  /** Options matching the filter (label, id or description); order kept. */
  function filtrar(opciones, q) {
    const f = _norm(q).trim();
    if (!f) return (opciones || []).slice();
    return (opciones || []).filter((o) => _norm(o.label).includes(f) || _norm(o.tipo).includes(f) || _norm(o.desc).includes(f));
  }

  /** ↑/↓/Home/End on a list of `total` rows (wraps). null = the key doesn't move. */
  function moverEnLista(idx, key, total) {
    if (!total) return null;
    const i = Math.min(Math.max(0, idx | 0), total - 1);
    if (key === 'ArrowDown') return (i + 1) % total;
    if (key === 'ArrowUp') return (i - 1 + total) % total;
    if (key === 'Home') return 0;
    if (key === 'End') return total - 1;
    return null;
  }

  /** Quick-select digit 1–9 → row index (only with an empty filter). */
  function teclaRapida(key, filtro) {
    if (String(filtro || '').trim()) return null;
    return /^[1-9]$/.test(String(key)) ? Number(key) - 1 : null;
  }

  // ¿El elemento enfocado debe bloquear el atajo Ctrl+\? (true = no abrir)
  // El textarea oculto de xterm es la excepción: con foco en una terminal el
  // atajo corre igual (el listener consume la tecla antes de que llegue al PTY).
  function focoBloqueaAtajo(el) {
    if (!el) return false;
    if (el.classList?.contains('xterm-helper-textarea')) return false;
    return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || !!el.isContentEditable;
  }

  /** The row's secondary line: the CLI's active account (if any), else what it is. */
  function lineaTarjeta(opcion, cuentas) {
    const c = (Array.isArray(cuentas) ? cuentas : []).find((x) => x && x.activa && x.tipo === opcion.tipo);
    return c ? (c.label || c.email || opcion.desc) : opcion.desc;
  }

  const pure = { OPCIONES, filtrar, moverEnLista, teclaRapida, focoBloqueaAtajo, lineaTarjeta };
  global.QuickPicker = Object.assign(global.QuickPicker || {}, { _pure: pure, ...pure });

  if (typeof document !== 'undefined') {
    let _el = null, _onPick = null, _prevFocus = null, _sel = 0, _vis = [];
    let _clisEstado = null;                          // GET /api/clis (null = unknown yet)
    const _I = () => global.JarvisCliInstalar;
    const _t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const $ = (sel) => _el && _el.querySelector(sel);
    const _faltaDe = (tipo) => { const st = (_clisEstado || []).find((c) => c.id === tipo); return !!st && !st.instalado; };

    function _build() {
      _el = document.createElement('div');
      _el.className = 'pal-scrim qp-scrim';
      _el.hidden = true;
      _el.innerHTML = `
        <div class="pal qp" role="dialog" aria-modal="true" aria-label="${esc(_t('Nueva terminal'))}">
          <div class="pal-in">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 17 6-6-6-6M12 19h8"/></svg>
            <input type="text" spellcheck="false" autocomplete="off" role="combobox" aria-expanded="true" placeholder="${esc(_t('Nueva terminal: elegí qué agente abrir…'))}">
            <span class="qp-donde" data-i18n-skip></span>
          </div>
          <div class="pal-list qp-list" role="listbox"></div>
          <div class="pal-foot"><span><span class="kbd">↑↓</span>${esc(_t('navegar'))}</span><span><span class="kbd">↵</span>${esc(_t('crear'))}</span><span><span class="kbd">1–9</span>${esc(_t('elegir rápido'))}</span><span><span class="kbd">Esc</span>${esc(_t('cerrar'))}</span></div>
        </div>`;
      document.body.appendChild(_el);
      const inp = $('.pal-in input');
      inp.addEventListener('input', () => { _sel = 0; _pintar(); });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); return; }
        if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); _elegir(_vis[_sel]); return; }
        const r = teclaRapida(e.key, inp.value);
        if (r != null) { e.preventDefault(); if (_vis[r]) _elegir(_vis[r]); return; }
        const n = moverEnLista(_sel, e.key, _vis.length);
        if (n != null) { e.preventDefault(); _seleccionar(n); }
      });
      _el.addEventListener('pointerdown', (e) => { if (e.target === _el) cerrar(); });
      $('.qp-list').addEventListener('click', (e) => {
        const row = e.target.closest('.qp-row');
        if (!row) return;
        if (e.target.closest('[data-qp-instalar]')) { e.stopPropagation(); _instalar(row.dataset.tipo); return; }
        _elegir(row.dataset.tipo);
      });
      $('.qp-list').addEventListener('mousemove', (e) => {
        const row = e.target.closest('.qp-row');
        if (row) { const i = _vis.indexOf(row.dataset.tipo); if (i >= 0 && i !== _sel) _seleccionar(i); }
      });
      // Installation state changed (one finished, another started): repaint.
      global.addEventListener('clis-estado', (e) => {
        if (e.detail && Array.isArray(e.detail.clis)) _clisEstado = e.detail.clis;
        if (_el && !_el.hidden) _pintar();
      });
    }

    function _seleccionar(i) {
      _sel = i;
      _el.querySelectorAll('.qp-row').forEach((r) => r.setAttribute('aria-selected', String(r.dataset.tipo === _vis[i])));
      _el.querySelector('.qp-row[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    }

    function _fila(op, i, falta) {
      const I = _I();
      const cli = (_clisEstado || []).find((c) => c.id === op.tipo) || null;
      const e = I ? I.estadoFila(cli, { hayProyecto: I.hayProyecto(), enCurso: I.enCurso(op.tipo) })
                  : { falta, instalando: false, accionable: false };
      const cuentas = global.JarvisSidebar?.cuentas?.() || [];
      const der = falta
        ? ((e.accionable || e.instalando)
          ? `<button class="btn btn--sm qp-inst" type="button" data-qp-instalar ${e.instalando ? 'aria-busy="true" disabled' : ''}
              data-tip="${esc(e.plan && e.plan.accion === 'sitio' ? _t('Se instala desde su sitio oficial') : (e.comando ? _t('Abre una terminal y corre:') + ' ' + e.comando : ''))}">${esc(e.instalando ? _t('Instalando…') : (e.plan && e.plan.accion === 'sitio' ? _t('Cómo instalar') : _t('Instalar')))}</button>`
          : '')
        : `<span class="qp-cuenta" data-i18n-skip>${esc(lineaTarjeta(op, cuentas) === op.desc ? '' : lineaTarjeta(op, cuentas))}</span>${i < 9 ? `<span class="kbd qp-n">${i + 1}</span>` : ''}`;
      return `<div class="qp-row${falta ? ' off' : ''}" role="option" data-tipo="${op.tipo}" aria-selected="false" aria-disabled="${falta}">
          <span class="qp-logo">${global.cliLogo ? global.cliLogo(op.tipo, 20) : ''}</span>
          <span class="qp-tx"><b class="qp-name" data-i18n-skip>${esc(op.label)}</b><small class="qp-line">${esc(_t(op.desc))}</small></span>
          <span class="qp-der">${der}</span>
        </div>`;
    }

    function _pintar() {
      if (!_el) return;
      const I = _I();
      const q = $('.pal-in input').value;
      const orden = I ? I.ordenarClis(OPCIONES.map((o) => o.tipo), _clisEstado) : OPCIONES.map((o) => o.tipo);
      const ops = filtrar(orden.map((tp) => OPCIONES.find((o) => o.tipo === tp)), q);
      const listos = ops.filter((o) => !_faltaDe(o.tipo));
      const faltan = ops.filter((o) => _faltaDe(o.tipo));
      _vis = [...listos, ...faltan].map((o) => o.tipo);
      if (_sel >= _vis.length) _sel = 0;
      const lista = $('.qp-list');
      if (!_vis.length) {
        lista.innerHTML = `<div class="pal-vacio" data-i18n-skip>${esc(_t('Sin resultados para «{x}»').replace('{x}', q.trim()))}</div>`;
        return;
      }
      lista.innerHTML = listos.map((o, i) => _fila(o, i, false)).join('')
        + (faltan.length ? `<div class="pal-group">${esc(_t('Sin instalar'))}</div>` + faltan.map((o) => _fila(o, 99, true)).join('') : '');
      _seleccionar(_sel);
    }

    function _elegir(tipo) {
      if (!tipo) return;
      if (_faltaDe(tipo)) { _instalar(tipo); return; }
      const cb = _onPick;
      cerrar();
      cb?.({ [tipo]: 1 }, null);
    }

    // «Instalar»: opens a terminal with the command (the picker closes so it is
    // seen) or the official site (it stays open).
    function _instalar(tipo) {
      const I = _I();
      if (!I) return;
      const cli = (_clisEstado || []).find((c) => c.id === tipo);
      const e = I.estadoFila(cli, { hayProyecto: I.hayProyecto(), enCurso: I.enCurso(tipo) });
      if (!e.accionable) return;
      if (!(e.plan && e.plan.accion === 'sitio')) cerrar();
      I.instalar(tipo);
    }

    function abrir({ proyecto, onPick } = {}) {
      if (!_el) _build();
      _prevFocus = document.activeElement;
      _onPick = onPick || _onPick;
      $('.qp-donde').textContent = proyecto ? _t('en {p}').replace('{p}', proyecto) : '';
      // Cached state (the shell loads it at boot) or the last detection saved:
      // «Sin instalar» shows at once.
      _clisEstado = Array.isArray(global.JarvisClisEstado?.clis) ? global.JarvisClisEstado.clis : null;
      if (!_clisEstado) {
        try {
          const prev = JSON.parse(localStorage.getItem('jarvis_clis_estado') || 'null');
          if (prev && Array.isArray(prev.clis)) _clisEstado = prev.clis;
        } catch { /* broken localStorage: go without cache */ }
      }
      _sel = 0;
      $('.pal-in input').value = '';
      _el.hidden = false;
      _pintar();
      $('.pal-in input').focus();
      fetch('/api/clis')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d && !_el.hidden) {
            _clisEstado = Array.isArray(d.clis) ? d.clis : null;
            global.JarvisClisEstado = d;
            _pintar();
          }
        })
        .catch(() => {});
    }
    function cerrar() {
      if (_el) _el.hidden = true;
      const pf = _prevFocus;
      _prevFocus = null;
      pf?.focus?.();
    }
    function init(opts) { _onPick = opts?.onPick || null; }
    Object.assign(global.QuickPicker, { abrir, cerrar, init,
      estaAbierto() { return !!_el && !_el.hidden; } });
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
})(typeof window !== 'undefined' ? window : globalThis);
