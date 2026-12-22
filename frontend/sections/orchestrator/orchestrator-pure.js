'use strict';
/* JARVIS — Jarvis chat: pure logic (Node tests). What to suggest when nothing was said yet,
   from how the project's terminals are, what to offer when an answer fails, and how the
   messages group on screen. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JarvisChatPure = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const SHELL = new Set(['manual', 'shell', 'bash', '']);

  /** Three things worth asking right now: [{plantilla, x?}] («{x}» = a terminal's name).
   *  `terminales` = the project's ones (JarvisEstados). What needs you goes first. */
  function sugerencias(terminales) {
    const ias = (terminales || []).filter((a) => a && !a.servicio && !SHELL.has(String(a.tipo_ia || '')));
    const con = (marca, plantilla) => { const a = ias.find((f) => f.marca === marca); return a ? [{ plantilla, x: a.nombre }] : []; };
    return [
      ...con('espera', '¿Qué está preguntando «{x}»?'),
      ...con('error', '¿Por qué falló «{x}»?'),
      ...(ias.some((a) => a.marca === 'trabajando') ? [{ plantilla: '¿Cómo van las terminales?' }] : []),
      { plantilla: 'Contame de qué se trata este proyecto' },
      { plantilla: 'Buscá errores y arreglalos en una terminal nueva' },
      { plantilla: 'Escribí tests para lo que todavía no tiene' },
    ].slice(0, 3);
  }

  /** Error code (core/orq_cli.diagnosticar) → the button that fixes it. */
  function remedio(codigo) {
    if (codigo === 'login') return { texto: 'Conectar mi cuenta', hacer: 'cuentas' };
    if (codigo === 'limite') return { texto: 'Usar otra cuenta', hacer: 'cuentas' };
    if (codigo === 'no_instalado' || codigo === 'no_cli') return { texto: 'Instalar Claude Code', hacer: 'instalar' };
    return { texto: 'Reintentar', hacer: 'reintentar' };
  }

  /** The thread in turns: one opens with each message of the person. */
  function turnos(hilo) {
    const out = [];
    for (const m of hilo || []) {
      if (m.rol === 'persona' || !out.length) out.push({ id: m.id, items: [] });
      out[out.length - 1].items.push(m);
    }
    return out;
  }

  return { sugerencias, remedio, turnos };
});
