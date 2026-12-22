// JARVIS — a conversation as data: the neutral items a CLI's transcript becomes
// (plotspace/core/conversacion) → turns → the blocks the Chat paints. No DOM.
(function (global) {
  'use strict';

  const NARRA_MAX = 240;
  /** A line the AI says on its way to the next step («Voy a leer el archivo.»). A finished
   *  turn folds these with the steps; anything longer is an answer and stays in sight. */
  function esNarracion(md) {
    const s = String(md || '').trim();
    return s.length <= NARRA_MAX && !/\n\s*\n|```|^\s*([-*]|\d+\.|#|\|)\s/m.test(s);
  }

  /** The conversation. Turns start at a message from the person; the queued ones wait apart. */
  function crear() {
    const m = { turnos: [], cola: [], de: new Map(), sucios: new Set() };   // de: item id → its turn
    let n = 0;
    const nuevo = (al) => { const t = { id: `t${++n}`, items: [] }; if (al === 'principio') m.turnos.unshift(t); else m.turnos.push(t); return t; };
    const quitar1 = (id) => {
      const c = m.cola.findIndex((x) => x.id === id);
      if (c >= 0) { m.cola.splice(c, 1); m.sucios.add('cola'); return; }
      const t = m.de.get(id);
      if (!t) return;
      m.de.delete(id);
      t.items = t.items.filter((x) => x.id !== id);
      m.sucios.add(t.id);
      if (!t.items.length) m.turnos = m.turnos.filter((x) => x !== t);
    };
    const sumar = (t, it) => { t.items.push(it); m.de.set(it.id, t); m.sucios.add(t.id); };
    m.poner = (it) => {
      if (!it || !it.id || it.herramienta === 'EnterPlanMode') return;      // the chip already says it only plans
      if (it.tipo === 'persona' && it.entrega === 'en_cola') {
        const i = m.cola.findIndex((x) => x.id === it.id);
        if (i >= 0) m.cola[i] = it; else m.cola.push(it);
        m.sucios.add('cola');
        return;
      }
      const t = m.de.get(it.id);
      if (t) { t.items[t.items.findIndex((x) => x.id === it.id)] = it; m.sucios.add(t.id); return; }
      quitar1(it.id);                                   // it was queued: now it is part of the talk
      const ult = m.turnos[m.turnos.length - 1];
      if (ult) m.sucios.add(ult.id);                    // it stops being the last one
      sumar(it.tipo === 'persona' || it.tipo === 'comando' || !ult ? nuevo() : ult, it);     // what you do opens a turn
    };
    m.quitar = (ids) => (ids || []).forEach(quitar1);
    /** An earlier page. */
    m.anteponer = (items) => {
      const antes = crear();
      (items || []).filter((x) => !m.de.has(x.id)).forEach(antes.poner);
      for (const t of antes.turnos.reverse()) { const x = nuevo('principio'); t.items.forEach((it) => sumar(x, it)); }
    };
    m.vaciar = () => { m.turnos = []; m.cola = []; m.de.clear(); m.sucios.clear(); };
    m.textos = () => m.turnos.flatMap((t) => t.items.filter((x) => x.tipo === 'persona').map((x) => x.texto));
    return m;
  }

  const nombre = (ruta) => String(ruta || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop();
  const _ms = (ts) => { const x = Date.parse(ts || ''); return Number.isNaN(x) ? null : x; };

  /** Files a list of steps left changed: { ruta, nombre, mas, menos, nuevo }, one per file. */
  function archivos(items) {
    const por = new Map();
    for (const x of items) {
      if (x.tipo !== 'paso' || x.clase !== 'editar' || x.estado !== 'ok' || !x.archivo) continue;
      const a = por.get(x.archivo) || { ruta: x.archivo, nombre: nombre(x.archivo), mas: 0, menos: 0, nuevo: false };
      a.mas += x.mas || 0; a.menos += x.menos || 0; a.nuevo = a.nuevo || !!x.nuevo;
      por.set(x.archivo, a);
    }
    return [...por.values()];
  }

  const PLIEGA = { paso: 1, pensamiento: 1 };
  /** The blocks of a turn, in order. `activo` = it is the last one and still running: what
   *  the AI says stays in sight and its last run of steps is the live line. */
  function bloques(turno, { activo = false } = {}) {
    const out = [];
    let run = null;
    const cerrar = () => { run = null; };
    const ultTexto = turno.items.reduce((a, x, i) => (x.tipo === 'texto' ? i : a), -1);
    turno.items.forEach((x, i) => {
      const narra = x.tipo === 'texto' && !activo && i !== ultTexto && esNarracion(x.md)
        && turno.items.slice(i + 1).some((y) => PLIEGA[y.tipo]);
      if (PLIEGA[x.tipo] || narra) {
        if (!run) { run = { k: 'trabajo', id: `w:${x.id}`, items: [] }; out.push(run); }
        run.items.push(x);
      } else { cerrar(); out.push({ k: x.tipo, id: x.id, item: x }); }
    });
    // A run with nothing but words is not work.
    for (let i = out.length - 1; i >= 0; i--) {
      if (out[i].k === 'trabajo' && !out[i].items.some((x) => PLIEGA[x.tipo])) out.splice(i, 1, ...out[i].items.map((x) => ({ k: 'texto', id: x.id, item: x })));
    }
    if (activo) {
      const ult = out[out.length - 1];
      if (ult && ult.k === 'trabajo') ult.vivo = true;
      else out.push({ k: 'trabajo', id: `v:${turno.id}`, items: [], vivo: true });
    } else {
      const trabajos = out.filter((b) => b.k === 'trabajo');
      if (trabajos.length) trabajos[trabajos.length - 1].ms = duracion(turno);
      const f = archivos(turno.items);
      if (f.length) out.push({ k: 'archivos', id: `f:${turno.id}`, archivos: f });
    }
    return out;
  }

  /** From the message to the last thing that happened, in ms (null = unknown). */
  function duracion(turno) {
    const ts = turno.items.map((x) => _ms(x.ts)).filter((x) => x != null);
    return ts.length > 1 ? Math.max(...ts) - ts[0] : null;
  }

  /** 48 s · 2 min 5 s · 1 h 12 min. Under a second says nothing. */
  function tiempo(ms) {
    const s = Math.round((ms || 0) / 1000);
    if (s < 1) return '';
    if (s < 60) return `${s} s`;
    if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
    return `${Math.floor(s / 3600)} h${Math.floor((s % 3600) / 60) ? ` ${Math.floor((s % 3600) / 60)} min` : ''}`;
  }

  // What each kind of step did: [one, many]. {x} = its file or what it searched.
  const HIZO = {
    leer: ['leyó {x}', 'leyó {n} archivos'], editar: ['editó {x}', 'editó {n} archivos'],
    comando: ['corrió un comando', 'corrió {n} comandos'], buscar: ['buscó en el proyecto', 'buscó en el proyecto'],
    web: ['buscó en internet', 'buscó en internet'], agente: ['pidió ayuda a otra IA', 'pidió ayuda a {n} IA'],
    otro: ['usó {x}', 'usó {n} herramientas'],
    // It didn't happen: you said no, or the file couldn't be changed.
    noEditar: ['quiso editar {x}', 'quiso editar {n} archivos'], noComando: ['quiso correr un comando', 'quiso correr {n} comandos'],
  };
  const HACE = {
    leer: 'Leyendo {x}', editar: 'Editando {x}', comando: 'Corriendo {x}', buscar: 'Buscando {x}',
    web: 'Buscando en internet', agente: 'Otra IA trabaja en {x}', otro: 'Usando {x}',
  };
  const ORDEN = ['leer', 'buscar', 'web', 'editar', 'noEditar', 'comando', 'noComando', 'agente', 'otro'];
  const clase = (x) => (HIZO[x.clase] ? x.clase : 'otro');
  const comoFue = (x) => {
    const c = clase(x);
    if (c === 'comando' && x.estado === 'denegado') return 'noComando';
    return c === 'editar' && ['denegado', 'error', 'interrumpido'].includes(x.estado) ? 'noEditar' : c;
  };
  const llano = (s) => String(s || '').replace(/^mcp__/, '').replace(/__/g, ' · ');
  const _de = (x) => (x.archivo ? nombre(x.archivo) : (clase(x) === 'otro' ? (x.herramienta === 'Skill' && x.detalle) || llano(x.herramienta) : (x.que || x.detalle || x.herramienta || '')));

  /** «Leyó 4 archivos, editó app.js, corrió 2 comandos». `t` translates each piece. */
  function resumen(items, t = (s) => s) {
    const por = {};
    for (const x of items) if (x.tipo === 'paso') (por[comoFue(x)] = por[comoFue(x)] || []).push(x);
    const partes = ORDEN.filter((c) => por[c]).map((c) => {
      const cuales = c === 'leer' || c === 'editar' || c === 'noEditar' ? [...new Set(por[c].map((x) => x.archivo || x.detalle))] : (c === 'otro' ? [...new Set(por[c].map((x) => x.herramienta))] : por[c]);
      if (cuales.length === 1) return t(HIZO[c][0]).replace('{x}', () => _de(por[c][0]));
      const dicho = c === 'editar' && por.leer && new Set(por.leer.map((x) => x.archivo || x.detalle)).size > 1;      // «leyó 4 archivos, editó 3»
      return t(dicho ? 'editó {n}' : HIZO[c][1]).replace('{n}', cuales.length);
    });
    const s = partes.join(', ') || t('pensó');
    return s[0].toUpperCase() + s.slice(1);
  }
  /** What the live line says now. */
  function ahora(items, t = (s) => s) {
    const corre = [...items].reverse().find((x) => x.tipo === 'paso' && x.estado === 'corriendo');
    return corre ? t(HACE[clase(corre)]).replace('{x}', () => _de(corre)) : t('Pensando');
  }
  /** One step inside the open line: «Leyó», «app.js» and how it ended. */
  function paso(x, t = (s) => s) {
    const c = clase(x), verbo = t(HIZO[c][0]);
    const que = c === 'comando' ? (x.detalle || '') : (c === 'buscar' || c === 'web' || c === 'agente' ? (x.detalle || x.que || '') : _de(x));
    const fue = comoFue(x);
    const texto = fue === 'noEditar' ? t('quiso editar') : fue === 'noComando' ? t('quiso correr') : c === 'comando' ? t('corrió') : (c === 'buscar' || c === 'web' || c === 'agente' ? t({ buscar: 'buscó', web: 'buscó en internet', agente: 'pidió ayuda' }[c]) : verbo.replace(/\s*\{x\}/, ''));
    return { verbo: texto[0].toUpperCase() + texto.slice(1), que,
      fin: { error: t('falló'), denegado: t('no lo dejaste'), interrumpido: t('se cortó'), corriendo: x.segundo_plano ? t('sigue de fondo') : '' }[x.estado] || '' };
  }

  // ── What the entry box asks ───────────────────────────────────
  /** «claude-opus-4-5-20251101» → «Opus 4.5». */
  function modelo(id) {
    const s = String(id || '').replace(/\[.*\]$/, '');
    const c = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(s) || /^claude-(\d+)(?:-(\d{1,2}))?-([a-z]+)(?:-\d{8})?$/.exec(s);
    if (c) { const [a, b, d] = /^\d/.test(c[1]) ? [c[3], c[1], c[2]] : [c[1], c[2], c[3]]; return `${a[0].toUpperCase()}${a.slice(1)} ${b}${d ? '.' + d : ''}`; }
    return s.startsWith('<') ? '' : s.replace(/^gpt-/, 'GPT-');
  }
  /** The model a «/model x» of yours left chosen, in its own words; '' = it says nothing of that. */
  const modeloDicho = (x) => (x.tipo === 'comando' && /^\/model\b/.test(x.texto) && (/\bmodel (?:to|as) `?([A-Za-z]+ [\d.]+)/.exec(x.salida || '') || [])[1]) || '';
  const MODOS = [
    { valor: 'default', texto: 'Pide permiso', detalle: 'Pregunta antes de editar o correr algo' },
    { valor: 'acceptEdits', texto: 'Edita sin preguntar', detalle: 'Los comandos los sigue preguntando' },
    { valor: 'plan', texto: 'Solo planea', detalle: 'Lee y propone; no cambia nada' },
    { valor: 'auto', texto: 'Automático', detalle: 'Decide solo y frena ante lo riesgoso' },
  ];
  const modo = (v) => (v === 'bypassPermissions' ? 'Sin preguntar nada' : (MODOS.find((x) => x.valor === v) || {}).texto || '');

  /** A slash command or a «!» line, not a message that starts with a path. */
  const esComando = (s) => /^\/[a-z][\w:-]*(\s|$)/i.test(s) || /^!\s*\S/.test(s);

  /** The «/» list for what you typed: the ones that start with it, then the ones that have it. */
  function filtrarComandos(lista, q, max = 40) {
    const s = String(q || '').toLowerCase(), pos = (x) => x.nombre.toLowerCase().indexOf(s);
    return (lista || []).filter((x) => pos(x) >= 0).sort((a, b) => (pos(a) > 1) - (pos(b) > 1)).slice(0, max);
  }

  /** What an edit would change, as − and + lines. */
  const cambio = (c) => (c ? [...(c.antes ? c.antes.split('\n').map((x) => `- ${x}`) : []), ...(c.despues ? c.despues.split('\n').map((x) => `+ ${x}`) : [])].join('\n') : '');
  /** A step's diff ([{ archivo, lineas }]) → its lines; the @@ marks become a gap. */
  function lineasDiff(diff) {
    const out = [];
    for (const d of diff || []) for (const l of d.lineas || []) { if (!/^@@/.test(l)) out.push(l); else if (out.length) out.push('⋯'); }
    return out;
  }

  /** An open question of the CLI (`pendiente`) → the questions the box asks, one by one.
   *  `item` = the same question in the conversation, if it is there. */
  function preguntas(p, t = (s) => s, item = null) {
    if (!p) return [];
    if (p.clase === 'pregunta' && p.preguntas?.length) {
      return p.preguntas.map((q, i, l) => ({
        clave: q.question, titulo: q.question, varias: !!q.multiSelect, paso: l.length > 1 ? t('{i} de {n}').replace('{i}', i + 1).replace('{n}', l.length) : '',
        opciones: [...(q.options || []).map((o) => ({ valor: o.label, texto: o.label, detalle: o.description || '' })),
          { valor: null, texto: t('Otra respuesta'), pideTexto: t('Escribila') }],
      }));
    }
    if (p.clase === 'plan' && p.via === 'hook') {
      return [{ clave: 'plan', titulo: t('¿Arranca con este plan?'), opciones: [
        { valor: 'acceptEdits', texto: t('Sí, y que edite sin preguntar') }, { valor: 'default', texto: t('Sí, preguntando antes de cada cambio') },
        { valor: 'negar', texto: t('Todavía no'), pideTexto: t('Qué le cambiarías al plan') }] }];
    }
    if (p.via === 'hook') {
      const s = p.siempre;
      const siempre = s && { valor: 'siempre', texto: s.modo === 'acceptEdits' ? t('Sí, y no preguntar más por ediciones') : t('Sí, y no preguntar más por esto'), detalle: s.reglas ? s.reglas.join(' · ') : '' };
      const editar = p.herramienta === 'Edit' || p.herramienta === 'Write' || p.herramienta === 'MultiEdit' || p.herramienta === 'NotebookEdit';
      return [{ clave: 'permiso', titulo: p.herramienta === 'Bash' ? t('¿Corre este comando?') : (editar ? t('¿Edita {x}?').replace('{x}', () => nombre(p.detalle)) : t('¿Usa {x}?').replace('{x}', () => llano(p.herramienta))),
        detalle: p.que || '', codigo: editar ? '' : p.detalle, cambio: p.cambio || null,
        opciones: [{ valor: 'permitir', texto: t('Sí') }, ...(siempre ? [siempre] : []), { valor: 'negar', texto: t('No'), pideTexto: t('Qué tiene que hacer en cambio (opcional)'), vacioOk: true }] }];
    }
    if (p.clase === 'panel') {
      return [{ clave: 'teclas', titulo: t('Hay otra pantalla abierta en la terminal'), detalle: t('Mientras esté abierta no lee mensajes.'), opciones: [{ valor: 'esc', texto: t('Cerrarla y seguir acá') }] }];
    }
    // Read off the screen: its own words and its own keys.
    const llana = (x) => String(x || '').replace(/\s+/g, ' ').trim();
    const q = (item?.preguntas || []).find((x) => llana(x.question) === llana(p.titulo));
    if ((p.opciones || []).some((o) => /^\[.?\] /.test(o.texto))) {
      return [{ clave: 'teclas', titulo: p.titulo, detalle: t('Se pueden elegir varias: contestala en la terminal.'), opciones: [] }];
    }
    // A permission: the conversation has the whole command, the screen what fits.
    const orden = item?.clase === 'comando' && /\b(run|proceed|command)\b/i.test(p.titulo) ? item.detalle : '';
    return [{ clave: 'teclas', titulo: orden ? t('¿Corre este comando?') : p.titulo || t('Te pregunta'), codigo: orden || '',
      detalle: orden ? item.que || '' : q ? '' : p.detalle || '',
      opciones: (p.opciones || []).map((o) => (/^type something/i.test(o.texto) ? { valor: o.tecla, texto: t('Otra respuesta'), pideTexto: t('Escribila') } : { valor: o.tecla, texto: o.texto,
        ...(q && { detalle: (q.options || []).find((x) => llana(x.label) === llana(o.texto))?.description || '' }) })) }];
  }

  const pure = { crear, bloques, archivos, resumen, ahora, paso, tiempo, duracion, esNarracion, modelo, modo, MODOS, esComando, filtrarComandos, cambio, lineasDiff, preguntas, modeloDicho, nombre, llano };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  else global.JarvisConversacionPure = pure;
})(typeof window !== 'undefined' ? window : globalThis);
