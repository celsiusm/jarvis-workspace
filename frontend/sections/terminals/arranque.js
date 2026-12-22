'use strict';
// JARVIS — A project without terminals (#terminals-empty): «¿Qué querés hacer?»,
// which AI does it, «Empezar». The same idea as «Nueva terminal», without a dialog.
// Quiet links: an empty terminal · run the project (Servicios).
(function (global) {
  const Q = () => global.QuickPicker;
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const $ = (id) => document.getElementById(id);
  let _tipo = null, _listo = false;

  function _montar() {
    if (_listo || !$('arr-form')) return;
    _listo = true;
    const ta = $('arr-tarea');
    ta.addEventListener('input', () => Q().crecer(ta, 8));
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); _empezar(); }
    });
    $('arr-form').addEventListener('submit', (e) => { e.preventDefault(); _empezar(); });
    $('arr-ia').addEventListener('click', (e) => _elegirIA(e.currentTarget, e.detail === 0));
    $('arr-vacia').addEventListener('click', () => global.JarvisCrearTerminal?.('manual', ''));
    $('arr-correr').addEventListener('click', () => global.JarvisServicios?.abrir?.());
    global.addEventListener('clis-estado', _pintarIA);
    global.addEventListener('jarvis:lang', _pintarIA);
  }

  function _elegirIA(ancla, teclado) {
    const { listos, faltan } = Q().opciones();
    const it = (o) => ({ label: o.label, icon: global.cliLogo(o.tipo, 16), checked: o.tipo === _tipo,
      onSelect: () => { _tipo = o.tipo; Q().recordar(o.tipo); _pintarIA(); $('arr-tarea').focus(); } });
    global.ui.menu(ancla, [
      ...listos.filter((o) => o.tipo !== 'manual').map(it),
      faltan.length ? { group: t('Sin instalar') } : null,
      ...faltan.map((o) => ({ label: o.label, icon: global.cliLogo(o.tipo, 16), hint: t('Instalar'), onSelect: () => global.JarvisCliInstalar?.instalar?.(o.tipo) })),
    ].filter(Boolean), { lado: 'bottom', alinear: 'start', teclado });
  }

  function _pintarIA() {
    if (!_listo) return;
    if (!_tipo || Q().faltaDe(_tipo)) _tipo = Q().elegida();
    const op = Q().OPCIONES.find((o) => o.tipo === _tipo);
    const falta = Q().faltaDe(_tipo);
    $('arr-ia').innerHTML = `${global.cliLogo(_tipo, 16)}<span>${op.label}</span>
      <svg class="arr-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
    $('arr-empezar').textContent = falta ? `${t('Instalar')} ${op.label}` : t('Empezar');
  }

  async function _empezar() {
    if (Q().faltaDe(_tipo)) { global.JarvisCliInstalar?.instalar?.(_tipo); return; }
    const ta = $('arr-tarea');
    const b = $('arr-empezar');
    if (b.disabled) return;
    b.disabled = true;
    const ok = await global.JarvisCrearTerminal(_tipo, ta.value.trim());
    b.disabled = false;
    if (ok) { ta.value = ''; Q().crecer(ta, 8); }          // it failed: what you wrote is still here
  }

  /** The empty project is on screen (workspace.js/actualizarVista calls it). */
  function pintar() {
    _montar();
    _pintarIA();
    const ta = $('arr-tarea');
    if (ta && (!document.activeElement || document.activeElement === document.body)) ta.focus({ preventScroll: true });
  }

  global.JarvisArranque = { pintar };
})(typeof window !== 'undefined' ? window : globalThis);
