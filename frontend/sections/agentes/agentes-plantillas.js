// JARVIS — «Nuevo agente»: its starting points (pure UMD, tested in Node).
//
// Each one fills everything a good agent needs: a name, instructions (a [hueco] is what the
// person still has to write: the dialog leaves it selected), what it can touch, whether it
// may act on pages without asking, and when it runs on its own (`auto`) or which dialog
// opens next (`despues`). Texts are Spanish keys of shared/i18n-dict.js.
(function (global) {
  'use strict';

  const LISTA = [
    { id: 'pr', icono: 'git-branch', titulo: 'Revisar pull requests', nombre: 'Revisor', toca: 'proyectos',
      instrucciones: 'Revisás los pull requests abiertos del proyecto. De cada uno mirás el diff y me contás en pocas líneas qué cambia, qué puede romper (con archivo y línea) y si lo aprobarías. No comentás en GitHub: me lo contás a mí.',
      auto: { texto: 'Que los revise solo los días hábiles a las 9:00', nombre: 'Revisar pull requests', cron: '0 9 * * 1-5',
        prompt: 'Revisá los pull requests abiertos que todavía no me contaste. Si no hay nada nuevo, decilo en una línea.' } },
    { id: 'resumen', icono: 'clock', titulo: 'Resumen de cada mañana', nombre: 'Resumen diario', toca: 'computadora',
      instrucciones: 'Cada mañana me armás un resumen corto con el clima en [mi ciudad] y las novedades de [mis temas]. Cinco puntos como mucho, cada uno con su enlace.',
      auto: { texto: 'Que lo mande solo todos los días a las 8:00', nombre: 'Resumen de la mañana', cron: '0 8 * * *',
        prompt: 'Armá el resumen de hoy.' } },
    { id: 'vigilar', icono: 'eye', titulo: 'Vigilar una página o un correo', nombre: 'Vigía', toca: 'computadora',
      instrucciones: 'Estás atento a lo que te digo y me avisás sólo cuando vale la pena, en una o dos líneas: qué cambió y por qué me importa.',
      despues: { texto: 'Al crearlo elegís qué página o qué correo vigila.', disparador: 'pagina' } },
    { id: 'investigar', icono: 'search', titulo: 'Investigar en la web', nombre: 'Investigador', toca: 'computadora', navega: true,
      instrucciones: 'Investigás en la web lo que te pido: abrís varias fuentes, las comparás y me respondés con un resumen claro y los enlaces. Decís qué está confirmado y qué no.' },
    { id: 'probar', icono: 'globe', titulo: 'Probar mi app como un usuario', nombre: 'Probador', toca: 'computadora', navega: true,
      instrucciones: 'Probás mi app en tu navegador como lo haría una persona: [http://localhost:5173]. Recorrés las pantallas, completás los formularios, probás lo raro y me contás qué falla, cómo repetirlo y qué confunde.' },
  ];

  const de = (id) => LISTA.find((p) => p.id === id) || null;

  // Confined to its computer it doesn't ask about commands nor files; when it touches something of
  // the person's (a project, the machine), it does. On a page it asks before acting, unless that is its job.
  function permisos(p, toca) {
    const suyo = toca === 'computadora' ? 'permitir' : 'preguntar';
    return { permisos: { comandos: suyo, archivos: suyo, navegador: p && p.navega && toca !== 'maquina' ? 'permitir' : 'preguntar', web: 'permitir' } };
  }

  const api = { LISTA, de, permisos };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.JarvisAgentesPlantillas = api;
})(typeof window !== 'undefined' ? window : globalThis);
