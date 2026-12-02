// JARVIS — «Nuevo agente» (Ctrl+\ · botón de la franja · estado vacío del
// proyecto). Grilla de tarjetas, una por CLI: tocás una y esa terminal se crea
// en el proyecto actual — sin cantidades, sin mensaje, sin números. Las flechas
// recorren la grilla y Enter crea. Los CLIs que faltan instalar se ven en su
// lugar, atenuados, con «Instalar» (shared/cli-instalar.js).
// onPick({[tipo]: 1}, null) → workspace.js crea la terminal.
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
  const COLS = 3;

  /** Nueva posición en la grilla para una flecha (null si la tecla no mueve).
   *  Horizontal recorre en orden (pasa de fila); vertical se queda en la columna. */
  function moverEnGrilla(idx, key, cols, total) {
    if (!total) return null;
    const i = Math.min(Math.max(0, idx | 0), total - 1);
    if (key === 'ArrowRight') return (i + 1) % total;
    if (key === 'ArrowLeft') return (i - 1 + total) % total;
    if (key === 'ArrowDown') return i + cols < total ? i + cols : i % cols;
    if (key === 'ArrowUp') {
      if (i - cols >= 0) return i - cols;
      const ultFila = Math.floor((total - 1) / cols) * cols;
      const j = ultFila + (i % cols);
      return j < total ? j : j - cols;
    }
    if (key === 'Home') return 0;
    if (key === 'End') return total - 1;
    return null;
  }

  // ¿El elemento enfocado debe bloquear el atajo Ctrl+\? (true = no abrir)
  // El textarea oculto de xterm es la excepción: con foco en una terminal el
  // atajo corre igual (el listener consume la tecla antes de que llegue al PTY).
  function focoBloqueaAtajo(el) {
    if (!el) return false;
    if (el.classList?.contains('xterm-helper-textarea')) return false;
    return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || !!el.isContentEditable;
  }

  /** Línea chica de la tarjeta: la cuenta activa de ese CLI (si hay) o su descripción. */
  function lineaTarjeta(opcion, cuentas) {
    const c = (Array.isArray(cuentas) ? cuentas : []).find((x) => x && x.activa && x.tipo === opcion.tipo);
    return c ? (c.label || c.email || opcion.desc) : opcion.desc;
  }

  const pure = { OPCIONES, COLS, moverEnGrilla, focoBloqueaAtajo, lineaTarjeta };
  global.QuickPicker = Object.assign(global.QuickPicker || {}, { _pure: pure, ...pure });

  if (typeof document !== 'undefined') {
    let _el = null, _onPick = null, _prevFocus = null, _sel = 0;
    let _clisEstado = null;                         // GET /api/clis (null = no lo sé todavía)
    let _orden = OPCIONES.map((o) => o.tipo);       // orden mostrado (usables primero)
    const _I = () => global.JarvisCliInstalar;
    const _t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const _ICO_BAJAR = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5v7.5M4.8 7.2 8 10.4l3.2-3.2M3 13h10"/></svg>';
    const _ICO_SITIO = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.5H4A1.5 1.5 0 0 0 2.5 5v7A1.5 1.5 0 0 0 4 13.5h7a1.5 1.5 0 0 0 1.5-1.5V9.5M9.5 2.5h4v4M13.5 2.5 7.5 8.5"/></svg>';

    const _tarjetas = () => [..._el.querySelectorAll('.qp-card')];
    const _faltaDe = (tipo) => { const st = (_clisEstado || []).find((c) => c.id === tipo); return !!st && !st.instalado; };

    function _build() {
      _el = document.createElement('div');
      _el.className = 'qp-overlay';
      _el.hidden = true;
      _el.innerHTML = `
        <div class="qp-panel" role="dialog" aria-modal="true" aria-labelledby="qp-tit" tabindex="-1">
          <div class="qp-head">
            <div class="qp-head-txt">
              <h2 class="qp-title" id="qp-tit">Nuevo agente</h2>
              <p class="qp-sub"><span>Se crea en</span> <b class="qp-proyecto" data-i18n-skip></b></p>
            </div>
            <button class="qp-x" type="button" title="Cerrar (Esc)" aria-label="Cerrar"><svg viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="m2 2 8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>
          </div>
          <div class="qp-grid" role="listbox" aria-label="Agentes">
            ${OPCIONES.map((o) => `
              <div class="qp-card cli-fila" data-tipo="${o.tipo}" role="option" aria-selected="false" tabindex="-1">
                <span class="qp-logo">${global.cliLogo ? global.cliLogo(o.tipo, 26) : ''}</span>
                <b class="qp-name" data-i18n-skip>${esc(o.label)}</b>
                <small class="qp-line"></small>
                <small class="qp-falta" hidden>Falta instalar</small>
                ${o.tipo !== 'manual' ? '<span class="cli-inst" role="button" tabindex="0" hidden></span>' : ''}
              </div>`).join('')}
          </div>
        </div>`;
      document.body.appendChild(_el);
      _el.addEventListener('click', (e) => {
        if (e.target === _el) { cerrar(); return; }
        if (e.target.closest('.qp-x')) { cerrar(); return; }
        const card = e.target.closest('.qp-card');
        if (!card) return;
        if (e.target.closest('.cli-inst')) { e.stopPropagation(); _instalar(card.dataset.tipo); return; }
        _crear(card.dataset.tipo);
      });
      _el.addEventListener('mousemove', (e) => {
        const card = e.target.closest('.qp-card');
        if (card) _seleccionar(_orden.indexOf(card.dataset.tipo), false);
      });
      _el.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); return; }
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.target.closest?.('.cli-inst')) { e.preventDefault(); e.stopPropagation(); _instalar(e.target.closest('.qp-card').dataset.tipo); return; }
          e.preventDefault(); e.stopPropagation();
          _crear(_orden[_sel]);
          return;
        }
        const n = moverEnGrilla(_sel, e.key, COLS, _orden.length);
        if (n != null) { e.preventDefault(); e.stopPropagation(); _seleccionar(n, true); }
      });
      // Cambió el estado de instalación (terminó una, empezó otra): repintar.
      global.addEventListener('clis-estado', (e) => {
        if (e.detail && Array.isArray(e.detail.clis)) _clisEstado = e.detail.clis;
        if (_el && !_el.hidden) _pintar();
      });
    }

    function _seleccionar(i, foco) {
      if (i < 0) return;
      _sel = i;
      const tipo = _orden[i];
      _tarjetas().forEach((c) => {
        const on = c.dataset.tipo === tipo;
        c.classList.toggle('sel', on);
        c.setAttribute('aria-selected', String(on));
        if (on && foco) c.focus({ preventScroll: false });
      });
    }

    // Estado de instalación + cuenta de cada tarjeta, y el orden (usables primero).
    function _pintar() {
      const I = _I();
      const cuentas = global.JarvisSidebar?.cuentas?.() || [];
      _tarjetas().forEach((card) => {
        const tipo = card.dataset.tipo;
        const op = OPCIONES.find((o) => o.tipo === tipo);
        const cli = (_clisEstado || []).find((c) => c.id === tipo) || null;
        const e = I ? I.estadoFila(cli, { hayProyecto: I.hayProyecto(), enCurso: I.enCurso(tipo) })
                    : { falta: !!cli && !cli.instalado, instalando: false, accionable: false };
        const falta = !!e.falta;
        card.classList.toggle('off', falta);
        card.classList.toggle('instalando', !!e.instalando);
        card.setAttribute('aria-disabled', String(falta));
        const linea = card.querySelector('.qp-line');
        linea.textContent = falta ? (e.comando || '') : _t(lineaTarjeta(op, cuentas));
        linea.title = linea.textContent;
        const chip = card.querySelector('.qp-falta');
        chip.hidden = !falta;
        chip.textContent = e.instalando ? _t('Instalando…') : _t('Falta instalar');
        const btn = card.querySelector('.cli-inst');
        if (!btn) return;
        const ver = falta && (e.accionable || e.instalando);
        btn.hidden = !ver;
        if (!ver) return;
        const sitio = e.plan && e.plan.accion === 'sitio';
        const txt = e.instalando ? _t('Instalando…') : (sitio ? _t('Cómo instalar') : _t('Instalar'));
        btn.dataset.estado = e.instalando ? 'instalando' : (sitio ? 'sitio' : 'instalar');
        btn.innerHTML = (e.instalando ? '<i class="cli-inst-spin" aria-hidden="true"></i>' : (sitio ? _ICO_SITIO : _ICO_BAJAR))
          + `<span class="cli-inst-t">${esc(txt)}</span>`;
        btn.setAttribute('aria-label', `${txt} ${op.label}`);
        btn.title = sitio ? _t('Se instala desde su sitio oficial')
          : (e.comando ? `${_t('Abre una terminal y corre:')} ${e.comando}` : '');
      });
      const grid = _el.querySelector('.qp-grid');
      const tipoSel = _orden[_sel];
      _orden = I ? I.ordenarClis(OPCIONES.map((o) => o.tipo), _clisEstado) : OPCIONES.map((o) => o.tipo);
      if (I && I.reordenar) I.reordenar(grid, _orden, grid.dataset.ord === '1');
      grid.dataset.ord = '1';
      const i = _orden.indexOf(tipoSel);
      _seleccionar(i >= 0 ? i : 0, false);
    }

    function _crear(tipo) {
      if (!tipo) return;
      if (_faltaDe(tipo)) { _instalar(tipo); return; }
      const cb = _onPick;
      cerrar();
      cb?.({ [tipo]: 1 }, null);
    }

    // «Instalar»: abre la terminal con el comando (el selector se cierra para que
    // se vea) o el sitio oficial (queda abierto).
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
      _el.querySelector('.qp-proyecto').textContent = proyecto || '';
      // Estado desde la cache global (la carga el shell al arrancar) o la última
      // detección guardada: el aviso «Falta instalar» sale al instante.
      _clisEstado = Array.isArray(global.JarvisClisEstado?.clis) ? global.JarvisClisEstado.clis : null;
      if (!_clisEstado) {
        try {
          const prev = JSON.parse(localStorage.getItem('jarvis_clis_estado') || 'null');
          if (prev && Array.isArray(prev.clis)) _clisEstado = prev.clis;
        } catch { /* localStorage roto: seguimos sin cache */ }
      }
      _sel = 0;
      _el.querySelector('.qp-grid').dataset.ord = '';
      _el.hidden = false;
      _pintar();
      _seleccionar(0, true);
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
