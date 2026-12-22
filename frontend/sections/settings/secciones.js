'use strict';
/* JARVIS — Ajustes: which pages exist, where the old links land and what the search
   finds. Pure data + three functions (settings.js paints; Node tests in
   __tests__/secciones.test.js). The command palette reads it too. */
(function (global) {
  const SECCIONES = [
    { id: 'general', label: 'General', icon: 'sliders' },
    { id: 'avisos', label: 'Avisos y voz', icon: 'bell' },
    { id: 'atajos', label: 'Atajos', icon: 'keyboard' },
    { id: 'cuentas', label: 'Cuentas y modelos', icon: 'key' },
    { id: 'agentes', label: 'Agentes', icon: 'monitor' },
  ];

  // Ids other modules and habit still use → [page, row].
  const VIEJAS = {
    apariencia: ['general', 'Modo'], tema: ['general', 'Modo'], idioma: ['general', 'Idioma'],
    voz: ['avisos', 'Dictar con la voz'], sonido: ['avisos', 'Sonido'], notificaciones: ['avisos', 'Notificaciones del navegador'],
    teclado: ['atajos'], computadora: ['agentes'], uso: ['cuentas'],
    modelos: ['cuentas', 'Otros modelos'], proveedores: ['cuentas', 'Otros modelos'],
  };

  /** Any page id, current or old → {sec, fila} (fila = the row to go to, or null).
   *  Unknown → the first page: a stale link never opens a blank one. */
  function resolver(id) {
    const k = String(id == null ? '' : id).toLowerCase();
    if (SECCIONES.some((s) => s.id === k)) return { sec: k, fila: null };
    const v = VIEJAS[k];
    return v ? { sec: v[0], fila: v[1] || null } : { sec: SECCIONES[0].id, fila: null };
  }

  // Every row: [page, label = its data-key, other words for it].
  const FILAS = [
    ['general', 'Idioma', 'español english inglés language lang'],
    ['general', 'Cómo preferís trabajar', 'terminal chat composer conversación vista default view'],
    ['general', 'Modo', 'tema sistema claro oscuro noche apariencia theme light dark appearance'],
    ['general', 'Color', 'acento azul turquesa tinta accent blue teal ink'],
    ['general', 'Más contraste', 'alto accesibilidad high contrast accessibility'],
    ['general', 'Tamaño', 'escala zoom agrandar achicar letra grande size scale font'],
    ['general', 'Terminales claras', 'terminal blanca fondo claro light terminal'],
    ['avisos', 'Sonido', 'aviso alerta termina sound chime notification'],
    ['avisos', 'Notificaciones del navegador', 'sistema permiso alertas push notifications'],
    ['avisos', 'Dictar con la voz', 'hablar micrófono dictado push to talk voice dictation'],
    ['avisos', 'Quién transcribe', 'motor groq whisper clave descargar engine api key'],
    ['atajos', 'Atajos', 'teclado teclas ctrl keyboard shortcuts'],
    ['cuentas', 'Tus cuentas', 'suscripción claude chatgpt codex gemini grok cursor login sesión uso cuota límite plan account subscription usage quota'],
    ['cuentas', 'Cuando una cuenta llega al límite', 'rotación automática cuota cambiar seguir auto rotate switch limit'],
    ['cuentas', 'Otros modelos', 'compañías anthropic openai google gemini xai deepseek openrouter groq mistral ollama lm studio opencode clave api key provider free gratis'],
    ['agentes', 'La computadora de cada agente', 'navegador pantalla aislado computer browser sandbox'],
    ['agentes', 'Las terminales de tus proyectos', 'delegar tarea permisos permissions terminals'],
  ];

  /** Rows for a search box: {sec, fila, titulo, buscar, meta}. `t` translates, so with the
   *  interface in English you search in English too. */
  function buscables(t) {
    const tr = typeof t === 'function' ? t : (s) => s;
    const label = (sec) => SECCIONES.find((s) => s.id === sec).label;
    return SECCIONES.map((s) => {
      const f = FILAS.find(([sec, fila]) => sec === s.id && fila === s.label);
      return { sec: s.id, fila: null, titulo: tr(s.label), buscar: `${s.label} ${f ? f[2] : ''}`.trim() };
    }).concat(FILAS.filter(([sec, fila]) => fila !== label(sec))
      .map(([sec, fila, extra]) => ({ sec, fila, titulo: tr(fila), buscar: `${fila} ${extra}`, meta: tr(label(sec)) })));
  }

  const plano = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  /** The rows that have every word of `q` (accents don't count), title matches first. */
  function filtrar(filas, q) {
    const palabras = plano(q).split(/\s+/).filter(Boolean);
    if (!palabras.length) return [];
    const peso = (f) => {
      const titulo = plano(f.titulo), todo = ` ${titulo} ${plano(f.buscar)}`;
      if (!palabras.every((p) => todo.includes(p))) return -1;
      if (titulo.startsWith(palabras[0])) return 3;
      if (palabras.every((p) => titulo.includes(p))) return 2;
      return todo.includes(` ${palabras[0]}`) ? 1 : 0;
    };
    return filas.map((f, i) => ({ f, i, p: peso(f) })).filter((x) => x.p >= 0)
      .sort((a, b) => b.p - a.p || a.i - b.i).map((x) => x.f);
  }

  const api = { SECCIONES, VIEJAS, FILAS, resolver, buscables, filtrar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.JarvisSettingsSecciones = api;
})(typeof window !== 'undefined' ? window : globalThis);
