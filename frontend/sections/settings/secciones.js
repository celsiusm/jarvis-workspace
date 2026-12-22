'use strict';
/* JARVIS — Settings: which sections exist, where the old links land and what the
   search finds. Pure data + two functions (settings.js paints; Node tests in
   __tests__/secciones.test.js). */
(function (global) {
  const SECCIONES = [
    { id: 'apariencia', label: 'Apariencia', icon: 'sliders' },
    { id: 'avisos', label: 'Avisos', icon: 'bell' },
    { id: 'voz', label: 'Voz', icon: 'mic', sub: 'Hablale a una terminal, a un agente o a Jarvis: el texto va a donde apunta el mouse.' },
    { id: 'atajos', label: 'Atajos', icon: 'keyboard' },
    { id: 'cuentas', label: 'Cuentas y modelos', icon: 'key', sub: 'La inteligencia artificial con la que trabajan tus terminales y agentes.' },
    { id: 'agentes', label: 'Agentes', icon: 'monitor', sub: 'La computadora propia de cada agente y qué pueden usar.' },
    { id: 'memoria', label: 'Memoria del proyecto', icon: 'brain', sub: 'Lo que tus agentes saben de este proyecto y leen antes de trabajar.' },
  ];

  // Ids of removed or renamed sections (links in other modules, bookmarks, habit).
  const VIEJAS = {
    modelos: ['cuentas', 'Otras compañías'], proveedores: ['cuentas', 'Otras compañías'], uso: ['cuentas'],
    computadora: ['agentes'], teclado: ['atajos'], alertas: ['avisos'], notificaciones: ['avisos'], sonido: ['avisos'],
    extensiones: ['memoria'], skills: ['memoria'], idioma: ['apariencia', 'Idioma'], tema: ['apariencia', 'Modo'],
  };

  /** Any section id, current or old → {sec, fila} (fila = the row to scroll to, or null).
   *  Unknown → the first section: a stale link must never open a blank page. */
  function resolver(id) {
    const k = String(id == null ? '' : id).toLowerCase();
    if (SECCIONES.some((s) => s.id === k)) return { sec: k, fila: null };
    const v = VIEJAS[k];
    return v ? { sec: v[0], fila: v[1] || null } : { sec: SECCIONES[0].id, fila: null };
  }

  // Every row of every section: [section, label = its data-key, other words for it].
  const FILAS = [
    ['apariencia', 'Modo', 'tema sistema claro oscuro noche theme light dark'],
    ['apariencia', 'Color de acento', 'azul cielo turquesa verde naranja mono accent blue teal green orange'],
    ['apariencia', 'Contraste', 'alto accesibilidad high contrast accessibility'],
    ['apariencia', 'Tamaño', 'escala zoom agrandar achicar letra grande size scale font'],
    ['apariencia', 'Terminales claras', 'terminal blanca fondo claro light terminal'],
    ['apariencia', 'Idioma', 'español english inglés language lang'],
    ['avisos', 'Sonido cuando un agente termina', 'acorde aviso alerta sound chime notification'],
    ['avisos', 'Volumen', 'fuerte bajo volume loud quiet'],
    ['avisos', 'Notificaciones del navegador', 'sistema permiso alertas push notifications'],
    ['voz', 'Tecla para hablar', 'push to talk ptt dictado micrófono key'],
    ['voz', 'Traducir a inglés', 'traducción translate english'],
    ['voz', 'Enviar al soltar la tecla', 'auto enviar solo enter send'],
    ['voz', 'Transcripción más rápida con Groq', 'motor clave whisper engine api key'],
    ['atajos', 'Atajos', 'teclado teclas ctrl keyboard shortcuts'],
    ['cuentas', 'Tus suscripciones', 'cuenta claude chatgpt codex gemini grok cursor login sesión uso cuota límite plan account subscription usage quota'],
    ['cuentas', 'Al llegar al límite', 'rotación automática cuota cambiar seguir auto rotate switch limit'],
    ['cuentas', 'Otras compañías', 'modelos anthropic openai google gemini xai deepseek openrouter groq mistral ollama lm studio opencode clave api key provider free gratis'],
    ['agentes', 'Agentes', 'computadora navegador terminal aislado permisos carpetas computer browser sandbox permissions'],
    ['memoria', 'Memoria del proyecto', 'notas conocimiento memory notes'],
  ];

  /** Rows for the search box, in the shape shell/paleta.js ranks (accent-insensitive,
   *  fuzzy). `t` translates, so with the UI in English you search in English too. */
  function buscables(t) {
    const tr = typeof t === 'function' ? t : (s) => s;
    const nombre = (id) => tr(SECCIONES.find((s) => s.id === id).label);
    const secs = SECCIONES.map((s) => ({ sec: s.id, fila: null, titulo: tr(s.label), buscar: s.label }));
    const filas = FILAS.filter(([sec, fila]) => fila !== SECCIONES.find((s) => s.id === sec).label)
      .map(([sec, fila, extra]) => ({ sec, fila, titulo: tr(fila), buscar: `${fila} ${extra}`, meta: nombre(sec) }));
    for (const s of secs) {
      const f = FILAS.find(([sec, fila]) => sec === s.sec && fila === SECCIONES.find((x) => x.id === sec).label);
      if (f) s.buscar += ' ' + f[2];
    }
    return secs.concat(filas);
  }

  const api = { SECCIONES, VIEJAS, FILAS, resolver, buscables };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.JarvisSettingsSecciones = api;
})(typeof window !== 'undefined' ? window : globalThis);
