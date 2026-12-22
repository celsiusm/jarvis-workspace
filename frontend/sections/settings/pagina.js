// JARVIS — window.JarvisPagina: a view under the title bar, with a list where the
// sidebar is and a page in the middle. Ajustes and the project's memory use it, one at a
// time; the project stays alive underneath and comes back as it was.
(function (global) {
  'use strict';
  const _t = (s) => global.JarvisI18n?.t?.(s) ?? s;
  const FLECHA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6"/></svg>';
  let _viva = null;

  /**
   * const p = JarvisPagina.abrir({ id, nombre, tecla(e) → true if it used the key, alCerrar() });
   * p.lista, p.hoja   the two hosts to fill · p.el · p.cerrar(devolverFoco = true)
   * Esc and «Volver» close it; so does anything pressed in the title bar, and the shortcuts
   * that lead somewhere else (shell/teclas.js calls cerrar()).
   */
  function abrir({ id, nombre, tecla, alCerrar }) {
    _viva?.cerrar(false);
    if (global.JarvisDock?.isMaximized?.()) global.JarvisDock.setMaximized(false);
    const foco = document.activeElement;
    const detras = [document.getElementById('jw-strip'), document.querySelector('.jw-main')].filter(Boolean);
    const el = document.createElement('section');
    el.className = 'pag';
    el.id = `pag-${id}`;
    el.setAttribute('aria-label', _t(nombre));
    el.innerHTML = `<aside class="pag-lista">
        <button class="row pag-volver" type="button">${FLECHA}<span class="row__title">Volver</span><span class="kbd" data-i18n-skip>Esc</span></button>
        <div class="pag-lista-c"></div>
      </aside><main class="pag-hoja" tabindex="-1"></main>`;

    function cerrar(devolverFoco = true) {
      if (_viva !== ctl) return;
      _viva = null;
      window.removeEventListener('keydown', onKey, true);
      document.getElementById('jw-bar')?.removeEventListener('pointerdown', onBarra, true);
      try { alCerrar?.(); } catch (e) { console.error(e); }
      el.remove();
      detras.forEach((n) => { n.inert = false; });
      if (devolverFoco && foco?.isConnected) foco.focus({ preventScroll: true });
    }
    const onBarra = () => cerrar(false);
    function onKey(e) {
      if (global.JarvisControls?.capturando?.() || global.ui.hayDialogo() || document.querySelector('.menu, .popover, .pal-scrim')) return;
      if (tecla?.(e)) { e.preventDefault(); e.stopPropagation(); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); }
    }
    const ctl = { el, lista: el.querySelector('.pag-lista-c'), hoja: el.querySelector('.pag-hoja'), cerrar };
    el.querySelector('.pag-volver').addEventListener('click', () => cerrar());
    window.addEventListener('keydown', onKey, true);
    document.getElementById('jw-bar')?.addEventListener('pointerdown', onBarra, true);
    document.body.appendChild(el);
    detras.forEach((n) => { n.inert = true; });
    _viva = ctl;
    return ctl;
  }

  global.JarvisPagina = { abrir, abierta: () => _viva?.el.id.slice(4) || null, cerrar: () => _viva?.cerrar(false) };
})(window);
