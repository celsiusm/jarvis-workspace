// JARVIS — The ONE tooltip engine (redesign 2026-12). shared/DESIGN.md §Tooltip.
//
//   <button class="btn-icon" data-tip="Maximizar" data-tip-kbd="Ctrl M">…</button>
//   optional: data-tip-side="top|bottom|left|right"   ·   data-tip-skip (no tooltip)
//
// - 500 ms open delay; skip-delay: if a tooltip closed < 300 ms ago (or one is
//   open), the next opens instantly. Hides on leave, press, key, wheel/scroll,
//   blur. Mouse only (never on touch/pen); keyboard focus (:focus-visible)
//   shows it after the same delay.
// - Smart placement: preferred side, flips when it overflows, 6 px from the
//   trigger, clamped 8 px from the viewport edges, position: fixed (never clipped).
// - AUTO-UPGRADE: a MutationObserver moves the native `title` of buttons,
//   [role=button|tab|menuitem], links and .btn-icon to `data-tip` (and copies
//   it to aria-label when there is none), so every button in the app gets this
//   tooltip without touching each file. Opt out with `data-tip-skip`; text
//   inputs and everything else keep their native title.
// - i18n: data-tip is translated by shared/i18n.js like title (ATTRS). Load
//   this file BEFORE i18n.js so its observer runs first and i18n translates the
//   moved attribute.
//
// Pure part (placement + delay + conversion rules) is UMD → Node tests in
// shared/__tests__/tip.test.js. The DOM engine only runs in the browser.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api._pure;
  if (typeof window !== 'undefined') root.JarvisTip = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const DEMORA_MS = 500;      // open delay
  const SKIP_MS = 300;        // skip-delay window after a close
  const OFFSET = 6;           // gap trigger ↔ tooltip
  const MARGEN = 8;           // min distance to the viewport edge
  const LADOS = ['top', 'bottom', 'left', 'right'];
  const OPUESTO = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

  // How long to wait before opening, given the last close and whether a
  // tooltip is visible right now (moving across a toolbar = instant).
  function demora(ahora, ultimoCierre, visible) {
    if (visible) return 0;
    if (ultimoCierre != null && ahora - ultimoCierre < SKIP_MS) return 0;
    return DEMORA_MS;
  }

  function _clamp(v, min, max) { return max < min ? min : Math.min(max, Math.max(min, v)); }

  // Space available on each side of the anchor.
  function _espacio(a, vista) {
    return { top: a.top, bottom: vista.height - a.bottom, left: a.left, right: vista.width - a.right };
  }

  // Where a box of size `caja` goes next to `ancla` (a rect: left/top/right/
  // bottom/width/height) inside `vista` ({width, height}).
  //   lado: preferred side · alinear: 'center' | 'start' | 'end' (cross axis)
  // → { x, y, lado } in the same units as the inputs (top-left corner).
  function colocar({ ancla, caja, vista, lado = 'bottom', alinear = 'center', offset = OFFSET, margen = MARGEN }) {
    const a = {
      left: ancla.left, top: ancla.top,
      right: ancla.right != null ? ancla.right : ancla.left + (ancla.width || 0),
      bottom: ancla.bottom != null ? ancla.bottom : ancla.top + (ancla.height || 0),
    };
    a.width = a.right - a.left; a.height = a.bottom - a.top;
    if (!LADOS.includes(lado)) lado = 'bottom';
    const esp = _espacio(a, vista);
    const necesita = (l) => ((l === 'top' || l === 'bottom') ? caja.height : caja.width) + offset + margen;
    let elegido = lado;
    if (esp[lado] < necesita(lado)) {
      const op = OPUESTO[lado];
      if (esp[op] >= necesita(op)) elegido = op;
      else {
        // neither fits: take the side (of the same axis) with more room
        elegido = esp[op] > esp[lado] ? op : lado;
      }
    }
    let x, y;
    if (elegido === 'top' || elegido === 'bottom') {
      y = elegido === 'top' ? a.top - offset - caja.height : a.bottom + offset;
      if (alinear === 'start') x = a.left;
      else if (alinear === 'end') x = a.right - caja.width;
      else x = a.left + a.width / 2 - caja.width / 2;
      x = _clamp(x, margen, vista.width - margen - caja.width);
      y = _clamp(y, margen, vista.height - margen - caja.height);
    } else {
      x = elegido === 'left' ? a.left - offset - caja.width : a.right + offset;
      if (alinear === 'start') y = a.top;
      else if (alinear === 'end') y = a.bottom - caja.height;
      else y = a.top + a.height / 2 - caja.height / 2;
      y = _clamp(y, margen, vista.height - margen - caja.height);
      x = _clamp(x, margen, vista.width - margen - caja.width);
    }
    return { x: Math.round(x), y: Math.round(y), lado: elegido };
  }

  // Default side when the trigger does not say: right in the collapsed
  // sidebar rail, top near the bottom of the screen (footers, composer),
  // bottom otherwise (top bar, pane headers).
  function ladoInferido({ explicito, enRail, centroY, altoVista }) {
    if (LADOS.includes(explicito)) return explicito;
    if (enRail) return 'right';
    if (altoVista && centroY > altoVista * 0.62) return 'top';
    return 'bottom';
  }

  // Should this element's native `title` move to data-tip?
  //   info: { tag, role, clases: [..], tipoInput, tieneTitle, skip }
  const _ROLES = ['button', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'switch'];
  function debeConvertir(info) {
    if (!info || !info.tieneTitle || info.skip) return false;
    const tag = String(info.tag || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'IFRAME') return false;
    if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY') return true;
    if (_ROLES.includes(String(info.role || ''))) return true;
    const cl = info.clases || [];
    return cl.includes('btn-icon') || cl.includes('btn') || cl.includes('tip-auto');
  }

  // data-tip-kbd → chords to render, one <kbd> each ("Ctrl K / Ctrl P").
  function acordes(kbd) {
    return String(kbd || '').split(/\s+\/\s+|\s*,\s+/).map((s) => s.trim()).filter(Boolean);
  }

  // A tooltip that only repeats the label already on screen is noise
  // ("Inbox" over "Inbox"); in the collapsed rail the label is hidden, so the
  // same button does get it.
  const _norm = (t) => String(t || '').replace(/\s+/g, ' ').trim().toLowerCase();
  function redundante(textoVisible, tip) {
    const v = _norm(textoVisible);
    return !!v && v === _norm(tip);
  }

  const _pure = { DEMORA_MS, SKIP_MS, OFFSET, MARGEN, demora, colocar, ladoInferido, debeConvertir, acordes, redundante };
  const api = { _pure };
  if (typeof document === 'undefined') return api;

  /* ═════════════════════ DOM engine ═════════════════════ */
  const SEL_TIP = '[data-tip]';
  const SEL_CONV = 'button[title], a[title], summary[title], [role][title], .btn-icon[title], .btn[title], .tip-auto[title]';
  let _el = null, _txt = null, _kbd = null;
  let _trigger = null;          // element whose tooltip is shown or pending
  let _visible = false;
  let _ultimoCierre = null;
  let _timer = 0;
  let _describedPrev = null;

  // Its menu/popover is open: the tooltip would sit on top of it.
  const _abierto = (el) => el.matches('[aria-haspopup][aria-expanded="true"]');
  const _zoom = () => (window.JarvisEscala && window.JarvisEscala.zoom ? window.JarvisEscala.zoom() : 1);

  function _armar() {
    if (_el) return;
    _el = document.createElement('div');
    _el.className = 'tip';
    _el.id = 'jw-tip';
    _el.setAttribute('role', 'tooltip');
    _el.setAttribute('data-i18n-skip', '');   // its text is already translated at the source attribute
    _txt = document.createElement('span');
    _txt.className = 'tip__txt';
    _kbd = document.createElement('span');
    _kbd.className = 'tip__kbd';
    _el.append(_txt, _kbd);
    document.body.appendChild(_el);
  }

  // ── title → data-tip ──
  function _convertir(el) {
    if (!el || el.nodeType !== 1 || !el.hasAttribute('title')) return;
    const info = {
      tag: el.tagName, role: el.getAttribute('role'), clases: Array.from(el.classList || []),
      tieneTitle: true, skip: el.hasAttribute('data-tip-skip'),
    };
    if (!debeConvertir(info)) return;
    const t = el.getAttribute('title');
    el.removeAttribute('title');
    if (!t) return;
    el.setAttribute('data-tip', t);
    if (!el.hasAttribute('aria-label') && !(el.textContent || '').trim()) el.setAttribute('aria-label', t);
    if (el === _trigger && _visible) _pintar(el);
  }
  function _convertirArbol(raiz) {
    if (!raiz || raiz.nodeType !== 1) return;
    _convertir(raiz);
    raiz.querySelectorAll?.(SEL_CONV).forEach(_convertir);
  }
  function _observar() {
    _convertirArbol(document.body);
    new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'attributes') {
          if (m.attributeName === 'title') _convertir(m.target);
          else if (_visible && m.target === _trigger) _pintar(_trigger);      // the state it tells changed under the mouse
          continue;
        }
        for (const n of m.addedNodes) if (n.nodeType === 1) _convertirArbol(n);
        // A trigger removed while its tooltip is up: hide.
        if (_trigger && !_trigger.isConnected) ocultar();
      }
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['title', 'data-tip'] });
  }

  // ── show / hide ──
  function _pintar(trigger) {
    _armar();
    _txt.textContent = trigger.getAttribute('data-tip') || '';
    _kbd.textContent = '';
    for (const c of acordes(trigger.getAttribute('data-tip-kbd'))) {
      const k = document.createElement('kbd');
      k.textContent = window.ui?.kbd?.(c) ?? c;
      _kbd.appendChild(k);
    }
    _kbd.hidden = !_kbd.childElementCount;
    const z = _zoom();
    const r = trigger.getBoundingClientRect();
    _el.style.transform = 'translate3d(-9999px, 0, 0)';
    _el.setAttribute('data-measure', '');
    const caja = _el.getBoundingClientRect();
    _el.removeAttribute('data-measure');
    const lado = ladoInferido({
      explicito: trigger.getAttribute('data-tip-side'),
      enRail: document.body.classList.contains('jw-rail') && !!trigger.closest('.jw-strip'),
      centroY: r.top + r.height / 2,
      altoVista: window.innerHeight,
    });
    const pos = colocar({
      ancla: r, caja: { width: caja.width, height: caja.height },
      vista: { width: window.innerWidth, height: window.innerHeight },
      lado, offset: OFFSET * z, margen: MARGEN * z,
    });
    _el.dataset.lado = pos.lado;
    _el.style.transform = `translate3d(${pos.x / z}px, ${pos.y / z}px, 0)`;
  }

  function mostrar(trigger) {
    if (!trigger || !trigger.isConnected || !trigger.getAttribute('data-tip') || _abierto(trigger)) return;
    clearTimeout(_timer);
    _timer = 0;
    if (_trigger && _trigger !== trigger) _soltarDescribed();
    _trigger = trigger;
    _pintar(trigger);
    _el.setAttribute('data-open', '');
    _visible = true;
    _describedPrev = trigger.getAttribute('aria-describedby');
    trigger.setAttribute('aria-describedby', _describedPrev ? `${_describedPrev} jw-tip` : 'jw-tip');
  }

  function _soltarDescribed() {
    if (!_trigger) return;
    if (_describedPrev) _trigger.setAttribute('aria-describedby', _describedPrev);
    else if (_trigger.getAttribute('aria-describedby') === 'jw-tip') _trigger.removeAttribute('aria-describedby');
    _describedPrev = null;
  }

  function ocultar() {
    clearTimeout(_timer);
    _timer = 0;
    if (_visible) {
      _el.removeAttribute('data-open');
      _ultimoCierre = performance.now();
    }
    _soltarDescribed();
    _visible = false;
    _trigger = null;
  }

  function _programar(trigger) {
    if (trigger === _trigger && (_visible || _timer)) return;
    if (!trigger.hasAttribute('data-tip-kbd') && redundante(trigger.innerText, trigger.getAttribute('data-tip'))) return;
    clearTimeout(_timer);
    _timer = 0;
    if (_trigger && _trigger !== trigger) { _soltarDescribed(); }
    const espera = demora(performance.now(), _ultimoCierre, _visible);
    if (_visible) { _el.removeAttribute('data-open'); _visible = false; }
    _trigger = trigger;
    if (espera === 0) { mostrar(trigger); return; }
    _timer = setTimeout(() => { _timer = 0; if (_trigger === trigger) mostrar(trigger); }, espera);
  }

  function _triggerDe(target) {
    const t = target && target.closest ? target.closest(SEL_TIP) : null;
    if (!t || t.hasAttribute('data-tip-skip')) return null;
    return t;
  }

  function _enlazar() {
    document.addEventListener('pointerover', (e) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      const t = _triggerDe(e.target);
      if (!t) return;
      _programar(t);
    }, true);
    document.addEventListener('pointerout', (e) => {
      if (!_trigger) return;
      const hacia = e.relatedTarget;
      if (hacia && _trigger.contains(hacia)) return;
      if (hacia && _triggerDe(hacia)) return;   // pointerover of the next trigger takes it
      ocultar();
    }, true);
    const cerrar = () => { if (_trigger) ocultar(); };
    document.addEventListener('pointerdown', cerrar, true);
    document.addEventListener('wheel', cerrar, { capture: true, passive: true });
    document.addEventListener('scroll', cerrar, true);
    window.addEventListener('blur', cerrar);
    window.addEventListener('resize', cerrar);
    document.addEventListener('keydown', (e) => {
      if (!_trigger) return;
      if (e.key === 'Tab' || e.key === 'Shift') return;   // focus moves; focusin decides
      ocultar();
    }, true);
    document.addEventListener('focusin', (e) => {
      const t = _triggerDe(e.target);
      if (!t) return;
      let fv = false;
      try { fv = t.matches(':focus-visible'); } catch (_) {}
      if (fv) _programar(t);
    });
    document.addEventListener('focusout', (e) => { if (_trigger && e.target === _trigger) ocultar(); });
  }

  function init() {
    _armar();
    _enlazar();
    _observar();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  Object.assign(api, { mostrar, ocultar, convertir: _convertirArbol });
  return api;
});
