// JARVIS — window.JarvisTerminalAvisos: what covers a terminal when its view is not connected.
// The session goes on in tmux: this is only about looking at it.
//   cortada(id)         the connection was lost and didn't come back by itself
//   enOtraVentana(id)   another window has it (a terminal has one owner of its size). It takes
//                       all the ones of the project, so one message and one button for all.
//   libre(id)           that window let go of it: it comes back without a click
(function (global) {
  'use strict';
  const fuera = new Set();         // terminals another window has
  let _manta = null, _t = 0;

  const _cuerpo = (id) => document.getElementById(`term-body-${id}`);
  function _armar({ icono, titulo, texto, boton }, alTocar) {
    const el = document.createElement('div');
    el.className = 'term-aviso';
    el.innerHTML = `${global.icon(icono, 20)}<b></b><span></span><button class="btn btn--sm" type="button"></button>`;
    el.querySelector('b').textContent = titulo;
    el.querySelector('span').textContent = texto;
    const b = el.querySelector('button');
    b.textContent = boton;
    b.addEventListener('click', alTocar);
    return el;
  }
  // What is typed on a covered terminal is not for later.
  const _cortarEntrada = (id) => global.TerminalAttach?.entrada?.cortar(id);

  function quitar(id) {
    fuera.delete(Number(id));
    _cuerpo(id)?.querySelector('.term-aviso')?.remove();
    if (!fuera.size) { _manta?.remove(); _manta = null; }
  }
  function cortada(id) {
    const cuerpo = _cuerpo(id);
    if (!cuerpo) return;
    _cortarEntrada(id);
    quitar(id);
    cuerpo.appendChild(_armar({ icono: 'unplug', titulo: 'Se cortó la conexión', texto: 'Lo que corre en esta terminal sigue', boton: 'Reconectar' },
      () => global.reconectarTerminal(id)));
  }

  function retomar() {
    const ids = [...fuera];
    fuera.clear();
    _manta?.remove(); _manta = null;
    ids.forEach((id) => { quitar(id); global.reconectarTerminal(id); });
    global.JarvisTarjetas?.enfocar?.();
  }
  function enOtraVentana(id) {
    _cortarEntrada(id);
    fuera.add(Number(id));
    clearTimeout(_t);
    _t = setTimeout(() => {              // they leave one by one: count them once
      if (!fuera.size || _manta) return;
      const region = document.getElementById('terminals-grid');
      _manta = _armar({ icono: 'monitor', titulo: 'Este proyecto está abierto en otra ventana', texto: 'Lo que corre en sus terminales sigue', boton: 'Retomar acá' }, retomar);
      _manta.classList.add('term-aviso--todas');
      region.parentElement.appendChild(_manta);
    }, 400);
  }
  function libre(id) {
    if (!fuera.has(Number(id))) return;
    if (document.visibilityState === 'visible') { quitar(id); global.reconectarTerminal(id); }
    else document.addEventListener('visibilitychange', () => libre(id), { once: true });
  }

  global.JarvisTerminalAvisos = { cortada, enOtraVentana, libre, quitar,
    /** Another project comes: nothing here is about it. */
    olvidar() { fuera.clear(); _manta?.remove(); _manta = null; clearTimeout(_t); } };
})(window);
