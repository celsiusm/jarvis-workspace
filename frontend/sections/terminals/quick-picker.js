// JARVIS — «Nueva terminal» (Ctrl+\ · the sidebar's compose icon · «+» of Foco).
// One field, «¿Qué tiene que hacer?» (optional), over the list of CLIs: ↑/↓ choose
// even while you type, Enter opens the chosen one and it gets the task as soon as
// it is ready. With the field empty, 1–9 open one right away. The last AI you used
// is already chosen. CLIs that aren't installed follow under «Sin instalar», with
// «Instalar» (shared/cli-instalar.js).
// onPick(tipo, tarea) → workspace.js creates the terminal.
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
  const LS_ULTIMA = 'jarvis.nueva.ia';

  /** ↑/↓ on a list of `total` rows (wraps). null = the key doesn't move. */
  function moverEnLista(idx, key, total) {
    if (!total) return null;
    const i = Math.min(Math.max(0, idx | 0), total - 1);
    if (key === 'ArrowDown') return (i + 1) % total;
    if (key === 'ArrowUp') return (i - 1 + total) % total;
    return null;
  }

  /** Quick-select digit 1–9 → row index (only while nothing is written). */
  function teclaRapida(key, escrito) {
    if (String(escrito || '').trim()) return null;
    return /^[1-9]$/.test(String(key)) ? Number(key) - 1 : null;
  }

  // Does the focused element block the Ctrl+\ shortcut? xterm's hidden textarea is
  // the exception: with focus in a terminal the shortcut runs all the same.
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

  const _SUELTAS = new Set(('a al ante con de del desde e el en entre hacia hasta la las lo los para por que se sin sobre su un una y o u mi '
    + 'the an and or of to in on for with from into my our that it its at by').split(' '));
  /** The name a terminal is born with: what it is going to do, in a few words («Agregá
   *  un carrito»), or its AI. The server makes it unique («Claude Code #2»). */
  function nombreInicial(tipo, tarea) {
    const label = (OPCIONES.find((o) => o.tipo === tipo) || { label: 'Terminal' }).label;
    const frase = String(tarea || '').trim().split(/[\n.:;,!?()«»"`]/).map((x) => x.replace(/^[^\p{L}\p{N}/]+/u, '').trim()).find(Boolean);
    if (!frase || tipo === 'manual') return label;
    const out = [];
    for (const w of frase.split(/\s+/)) {
      if (out.length === 5 || (out.concat(w).join(' ').length > 30 && out.length)) break;
      out.push(w);
    }
    while (out.length > 1 && _SUELTAS.has(out[out.length - 1].toLowerCase())) out.pop();
    const n = out.join(' ').slice(0, 30);
    return n.length < 3 ? label : n[0].toUpperCase() + n.slice(1);
  }

  /** The CLI chosen at first: the last one used, if it is still there. */
  function preferido(ultima, instalados) {
    return instalados.includes(ultima) ? ultima : (instalados[0] || 'claude');
  }

  const pure = { OPCIONES, moverEnLista, teclaRapida, focoBloqueaAtajo, lineaTarjeta, nombreInicial, preferido };
  global.QuickPicker = Object.assign(global.QuickPicker || {}, { _pure: pure, ...pure });

  if (typeof document !== 'undefined') {
    let _el = null, _onPick = null, _prevFocus = null, _sel = null, _vis = [];
    let _clis = null;                          // GET /api/clis (null = unknown yet)
    const _I = () => global.JarvisCliInstalar;
    const _t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const $ = (sel) => _el && _el.querySelector(sel);
    const _ta = () => $('.qp-tarea textarea');
    const faltaDe = (tipo) => { const st = (_clis || []).find((c) => c.id === tipo); return !!st && !st.instalado; };

    function _leerClis() {
      _clis = Array.isArray(global.JarvisClisEstado?.clis) ? global.JarvisClisEstado.clis : null;
      if (_clis) return;
      try {
        const prev = JSON.parse(localStorage.getItem('jarvis_clis_estado') || 'null');
        if (prev && Array.isArray(prev.clis)) _clis = prev.clis;
      } catch { /* broken storage: go without it */ }
    }
    const ultima = () => { try { return localStorage.getItem(LS_ULTIMA); } catch { return null; } };
    const recordar = (tipo) => { if (tipo !== 'manual') try { localStorage.setItem(LS_ULTIMA, tipo); } catch { /* no storage */ } };
    /** AIs ready to use + the shell, in order; then the ones to install. */
    function opciones() {
      _leerClis();
      const orden = _I() ? _I().ordenarClis(OPCIONES.map((o) => o.tipo), _clis) : OPCIONES.map((o) => o.tipo);
      const ops = orden.map((tp) => OPCIONES.find((o) => o.tipo === tp));
      return { listos: ops.filter((o) => !faltaDe(o.tipo)), faltan: ops.filter((o) => faltaDe(o.tipo)) };
    }
    const elegida = () => preferido(ultima(), opciones().listos.filter((o) => o.tipo !== 'manual').map((o) => o.tipo));

    /** A task field grows with its text, up to `max` lines. */
    function crecer(ta, max = 6) {
      ta.style.height = 'auto';
      const linea = parseFloat(getComputedStyle(ta).lineHeight) || 20;
      ta.style.height = Math.min(ta.scrollHeight, linea * max + 4) + 'px';
      ta.style.overflowY = ta.scrollHeight > linea * max + 4 ? 'auto' : 'hidden';
    }

    function _build() {
      _el = document.createElement('div');
      _el.className = 'pal-scrim qp-scrim';
      _el.hidden = true;
      _el.innerHTML = `
        <div class="pal qp" role="dialog" aria-modal="true">
          <div class="qp-tarea"><textarea rows="1" spellcheck="false" autocomplete="off" maxlength="20000"></textarea><span class="qp-donde" data-i18n-skip></span></div>
          <div class="pal-list qp-list" role="listbox"></div>
          <div class="pal-foot" data-i18n-skip></div>
        </div>`;
      document.body.appendChild(_el);
      const ta = _ta();
      ta.addEventListener('input', () => { crecer(ta); _pintar(); });
      ta.addEventListener('keydown', (e) => {
        if (e.isComposing) return;
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); return; }
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); _elegir(_sel); return; }
        if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
        const r = teclaRapida(e.key, ta.value);
        if (r != null) { e.preventDefault(); if (_vis[r]) _elegir(_vis[r]); return; }
        if (ta.value.includes('\n')) return;                  // several lines: arrows move the caret
        const n = moverEnLista(_vis.indexOf(_sel), e.key, _vis.length);
        if (n != null) { e.preventDefault(); _seleccionar(_vis[n]); }
      });
      _el.addEventListener('pointerdown', (e) => { if (e.target === _el) cerrar(); });
      const lista = $('.qp-list');
      lista.addEventListener('click', (e) => {
        const row = e.target.closest('.qp-row');
        if (!row) return;
        if (e.target.closest('[data-qp-instalar]')) { e.stopPropagation(); _instalar(row.dataset.tipo); return; }
        _elegir(row.dataset.tipo);
      });
      lista.addEventListener('mousemove', (e) => { const row = e.target.closest('.qp-row'); if (row && row.dataset.tipo !== _sel) _seleccionar(row.dataset.tipo); });
      // Installation state changed (one finished, another started): repaint.
      global.addEventListener('clis-estado', () => { if (!_el.hidden) _pintar(); });
    }

    function _seleccionar(tipo) {
      _sel = tipo;
      _el.querySelectorAll('.qp-row').forEach((r) => r.setAttribute('aria-selected', String(r.dataset.tipo === tipo)));
      _el.querySelector('.qp-row[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    }

    function _fila(op, i, falta, conTarea) {
      const I = _I();
      const cli = (_clis || []).find((c) => c.id === op.tipo) || null;
      const e = I ? I.estadoFila(cli, { hayProyecto: I.hayProyecto(), enCurso: I.enCurso(op.tipo) })
                  : { falta, instalando: false, accionable: false };
      const cuenta = lineaTarjeta(op, global.JarvisSidebar?.cuentas?.() || []);
      const der = falta
        ? ((e.accionable || e.instalando)
          ? `<button class="btn btn--sm qp-inst" type="button" data-qp-instalar ${e.instalando ? 'aria-busy="true" disabled' : ''}
              data-tip="${esc(e.plan && e.plan.accion === 'sitio' ? _t('Se instala desde su sitio oficial') : (e.comando ? _t('Abre una terminal y corre:') + ' ' + e.comando : ''))}">${esc(e.instalando ? _t('Instalando…') : (e.plan && e.plan.accion === 'sitio' ? _t('Cómo instalar') : _t('Instalar')))}</button>`
          : '')
        : `<span class="qp-cuenta" data-i18n-skip>${esc(cuenta === op.desc ? '' : cuenta)}</span>${i < 9 && !conTarea ? `<span class="kbd qp-n">${i + 1}</span>` : ''}`;
      const desc = op.tipo === 'manual' && conTarea ? 'El texto queda escrito en la línea, sin ejecutarse' : op.desc;
      return `<div class="qp-row${falta ? ' off' : ''}" role="option" data-tipo="${op.tipo}" aria-selected="false" aria-disabled="${falta}">
          <span class="qp-logo">${global.cliLogo ? global.cliLogo(op.tipo, 20) : ''}</span>
          <span class="qp-tx"><b class="qp-name" data-i18n-skip>${esc(op.label)}</b><small class="qp-line">${esc(_t(desc))}</small></span>
          <span class="qp-der">${der}</span>
        </div>`;
    }

    function _pintar() {
      const { listos, faltan } = opciones();
      const conTarea = !!_ta().value.trim();
      _vis = [...listos, ...faltan].map((o) => o.tipo);
      $('.qp-list').innerHTML = listos.map((o, i) => _fila(o, i, false, conTarea)).join('')
        + (faltan.length ? `<div class="pal-group">${esc(_t('Sin instalar'))}</div>` + faltan.map((o) => _fila(o, 99, true, conTarea)).join('') : '');
      const k = (tecla, que) => `<span><span class="kbd">${tecla}</span>${esc(_t(que))}</span>`;
      $('.pal-foot').innerHTML = k('↑↓', 'elegir') + k('↵', conTarea ? 'abrir y pasarle la tarea' : 'abrir')
        + (conTarea ? k('Shift ↵', 'otra línea') : k('1–9', 'abrir directo'));
      _seleccionar(_vis.includes(_sel) ? _sel : _vis[0]);
    }

    function _elegir(tipo) {
      if (!tipo) return;
      if (faltaDe(tipo)) { _instalar(tipo); return; }
      const cb = _onPick, tarea = _ta().value.trim();
      recordar(tipo);
      cerrar();
      cb?.(tipo, tarea);
    }

    // «Instalar»: opens a terminal with the command (the picker closes so it is
    // seen) or the official site (it stays open).
    function _instalar(tipo) {
      const I = _I();
      if (!I) return;
      const cli = (_clis || []).find((c) => c.id === tipo);
      const e = I.estadoFila(cli, { hayProyecto: I.hayProyecto(), enCurso: I.enCurso(tipo) });
      if (!e.accionable) return;
      if (!(e.plan && e.plan.accion === 'sitio')) cerrar();
      I.instalar(tipo);
    }

    function abrir({ proyecto, onPick, tarea } = {}) {
      if (!_el) _build();
      _prevFocus = document.activeElement;
      _onPick = onPick || _onPick;
      const ta = _ta();
      $('.qp').setAttribute('aria-label', _t('Nueva terminal'));
      ta.placeholder = _t('¿Qué tiene que hacer? (opcional)');
      ta.setAttribute('aria-label', _t('¿Qué tiene que hacer? (opcional)'));
      $('.qp-donde').textContent = proyecto ? _t('en {p}').replace('{p}', () => proyecto) : '';
      ta.value = tarea || '';
      _el.hidden = false;
      _sel = elegida();
      crecer(ta);
      _pintar();
      ta.focus();
      if (tarea) ta.setSelectionRange(0, 0);      // it comes with context: what you want goes first
      _I()?.refrescar?.();        // someone may have installed one by hand: «clis-estado» repaints
    }
    function cerrar() {
      if (_el) _el.hidden = true;
      const pf = _prevFocus;
      _prevFocus = null;
      pf?.focus?.();
    }

    /** WS `terminal_tarea`: what happened with the task a terminal was born with. */
    function avisoTarea(d) {
      if (d.estado === 'esperando') {
        global.toast?.(`${d.motivo}. ${_t('Le paso la tarea apenas esté listo.')}`, 'warning', 10000,
          { accion: { texto: _t('Ir'), alHacer: () => global.JarvisIrATerminal?.(null, d.terminal_id) } });
      } else if (d.estado === 'no_entregada') {
        global.toast?.(_t('No le pude pasar la tarea: {m}').replace('{m}', () => d.motivo || '?'), 'error', 20000,
          { accion: { texto: _t('Copiar la tarea'), alHacer: () => { navigator.clipboard?.writeText(d.tarea || '').catch(() => {}); } } });
      }
    }

    function init(opts) { _onPick = opts?.onPick || null; }
    Object.assign(global.QuickPicker, { abrir, cerrar, init, avisoTarea, opciones, elegida, recordar, faltaDe, crecer,
      estaAbierto() { return !!_el && !_el.hidden; } });
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
})(typeof window !== 'undefined' ? window : globalThis);
