// JARVIS — a project without terminals (#terminals-empty): «¿Qué querés hacer?» and the
// same box as «Nueva terminal».
(function (global) {
  'use strict';
  let c = null, de = null;

  /** The empty project is on screen (terminal-tarjeta.js/actualizarVista calls it). */
  function pintar() {
    const host = document.getElementById('terminals-empty'), proyecto = global.JarvisCliInstalar?.proyecto?.();
    if (!host) return;
    if (!c || de !== proyecto) {
      c?.destruir();
      de = proyecto;
      host.innerHTML = '<div class="nt-vacio"><h2 class="es-title es-title--xl">¿Qué querés hacer?</h2></div>';
      c = global.QuickPicker.caja(host.firstChild, { placeholder: 'Contalo con tus palabras', zona: host });
      global.QuickPicker.anteriores(host.firstChild, { filas: 4 });
    }
    if (!document.activeElement || document.activeElement === document.body) c.foco();
  }

  /** «Nueva terminal» with this box on screen: you write here. false = it isn't, or
   *  it has another text of yours and `tarea` would step on it. */
  function recibir(tarea) {
    if (!c?.el.offsetParent || (tarea && c.texto())) return false;
    if (tarea) c.poner(tarea);
    c.foco();
    return true;
  }

  global.JarvisArranque = { pintar, recibir };
})(window);
