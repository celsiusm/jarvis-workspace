// JARVIS — lógica pura de la sección «Agentes» (lista, chat, pasos, tarjetas).
//
// Todo lo que decide QUÉ se muestra sin tocar el DOM, para testear en Node:
//   · animo(): el ánimo del agente que manda en el avatar, la fila y el panel
//   · secciones(): «Te necesitan» primero, después el resto
//   · previa() / chipFila(): la 2.ª línea y lo de la derecha de cada fila
//   · items(): mensajes → burbujas, separadores de hora, pasos plegados, avisos
//   · resumenPasos() / etiquetaVivo(): «Buscó en Google · abrió 3 páginas», «Escribiendo», …
//   · fraseCompu(), puntoEnPantalla(), queHaceLaTecla(): la computadora en vivo
//   · tarjeta(): título, «por qué» y código de una aprobación
//   · md(): el texto del agente a HTML seguro (bloques de código, `código`, **negrita**)
//   · marcas y tarjetas del chat (rutinas, correos, páginas, «Acción necesaria»,
//     delegaciones), el texto «cuándo · en 3 h» y lo que vence
(function (global) {
  'use strict';

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]); }
  function ident(s) { return s; }
  // Plantilla «{x}» → valor, sin que un «$&» del valor se interprete.
  function fill(tpl, vals) {
    return String(tpl).replace(/\{(\w+)\}/g, (m, k) => (vals && vals[k] != null ? String(vals[k]) : m));
  }

  function ms(ts) {
    if (ts == null || ts === '') return NaN;
    if (typeof ts === 'number') return ts < 1e12 ? ts * 1000 : ts;
    const v = Date.parse(ts);
    return Number.isNaN(v) ? NaN : v;
  }

  // ── Ánimo ────────────────────────────────────────────────────────
  // Prioridad (como OpenBot / Grok Bot): te espera (una aprobación o una
  // «Acción necesaria») > trabajando > falló > aviso de una vigilancia >
  // respuesta sin leer > dormido > tranquilo. Dormido = más de 24 h quieto Y
  // ninguna rutina en las próximas 24 h (`proxima_rutina`, regla de OpenBot).
  const DIA = 24 * 3600 * 1000;
  function necesita(a) { return !!a && (a.estado_vivo === 'esperando' || (a.pendientes | 0) > 0 || (a.necesita | 0) > 0); }
  function animo(a, ahora) {
    if (!a) return 'idle';
    if (a.archivado) return 'dormido';
    if (necesita(a)) return 'esperando';
    if (a.estado_vivo === 'trabajando') return 'trabajando';
    const u = a.ultimo;
    if (u && u.rol !== 'yo' && u.estado === 'error') return 'fallo';
    if (a.aviso) return 'aviso';
    if ((a.no_leidos | 0) > 0) return 'listo';
    const h = ahora || Date.now();
    const t = ms((u && u.ts) || a.actualizado);
    const prox = ms(a.proxima_rutina);
    const rutinaCerca = !Number.isNaN(prox) && prox - h < DIA;
    if (!Number.isNaN(t) && h - t > DIA && !rutinaCerca) return 'dormido';
    return 'idle';
  }

  // Aprobaciones en vivo (WS agente_aprobacion / agente_aprobacion_fin): la lista
  // y el conteo `pendientes` van juntos, así `necesita()` — el «!» del avatar,
  // «Te está esperando», el chip de la fila — se apaga apenas se resuelve.
  // `a` = el detalle (con `aprobaciones`) o una fila de la lista (con `aprobacion`).
  function nuevaAprobacion(a, ap) {
    if (!a || !ap) return a;
    a.aprobaciones = (a.aprobaciones || []).filter((x) => x.id !== ap.id).concat([ap]);
    a.pendientes = a.aprobaciones.length;
    if (!a.aprobacion) a.aprobacion = a.aprobaciones[0];
    a.estado_vivo = 'esperando';
    return a;
  }
  function finAprobacion(a, id) {
    if (!a) return a;
    if (Array.isArray(a.aprobaciones)) {
      a.aprobaciones = a.aprobaciones.filter((x) => x.id !== id);
      a.pendientes = a.aprobaciones.length;
    } else if (a.aprobacion && a.aprobacion.id === id) {
      a.pendientes = Math.max(0, (a.pendientes | 0) - 1);
    }
    if (a.aprobacion && a.aprobacion.id === id) a.aprobacion = (a.aprobaciones || [])[0] || null;
    // El `agente_estado` que sigue trae el estado real; hasta entonces, sin nada
    // pendiente ni el control esperado, ya no «espera».
    if (!(a.pendientes | 0) && a.estado_vivo === 'esperando' && !a.espera_control) {
      a.estado_vivo = a.turno ? 'trabajando' : 'libre';
    }
    return a;
  }

  function secciones(agentes, filtro) {
    const f = String(filtro || '').trim().toLowerCase();
    const vivos = (agentes || []).filter((a) => !a.archivado && (!f || String(a.nombre).toLowerCase().includes(f)));
    const necesitan = vivos.filter(necesita);
    const resto = vivos.filter((a) => !necesitan.includes(a));
    const orden = (x, y) => (ms(y.actualizado) || 0) - (ms(x.actualizado) || 0);
    return { necesitan: necesitan.sort(orden), agentes: resto.sort(orden),
             archivados: (agentes || []).filter((a) => a.archivado) };
  }

  function recorte(s, n) {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  }

  // Lo que quiere el agente, en una línea («Quiere ejecutar sudo …»).
  function quiere(ap, t) {
    t = t || ident;
    if (!ap) return '';
    const e = ap.entrada || {};
    if (ap.categoria === 'comandos') return t('Quiere ejecutar {x}').replace('{x}', recorte(e.command || ap.detalle, 60));
    if (ap.categoria === 'archivos') return t('Quiere cambiar {x}').replace('{x}', recorte(base(e.file_path || ap.detalle), 60));
    if (ap.categoria === 'navegador') return ap.sitio ? fill(t('Quiere tocar algo en {x}'), { x: ap.sitio }) : t('Quiere usar su navegador');
    if (ap.categoria === 'automatizacion') {
      if (ap.herramienta === 'pedir_a_agente') return t('Quiere pedirle algo a {x}').replace('{x}', recorte(e.agente || '', 40));
      return t({ rutina_crear: 'Quiere crear una automatización', rutina_editar: 'Quiere cambiar una automatización',
        rutina_borrar: 'Quiere borrar una automatización', rutina_pausar: 'Quiere reanudar una automatización' }[ap.herramienta] || 'Te pide permiso');
    }
    return t('Te pide permiso');
  }

  function base(p) { const s = String(p || ''); const i = s.lastIndexOf('/'); return i >= 0 ? s.slice(i + 1) : s; }

  // «[Rutina «X» (rut_…)]\n…» → «X» (el texto con el que una rutina entra al chat).
  function rutinaDeTexto(texto) {
    const m = /^\[Rutina «([^»]*)»/.exec(String(texto || ''));
    return m ? m[1] : '';
  }

  // Una acción suya espera que le devuelvas el control de su computadora.
  function esperaControl(fuente, t) {
    t = t || ident;
    return fuente ? t('Espera que le devuelvas el control') : '';
  }

  function previa(a, t) {
    t = t || ident;
    if (a.aprobacion) return quiere(a.aprobacion, t);
    if (a.espera_control) return esperaControl(a.espera_control, t);
    if ((a.necesita | 0) > 0) return t('Acción necesaria');
    if (a.estado_vivo === 'trabajando') return a.paso_actual ? t(a.paso_actual) : t('Trabajando…');
    const u = a.ultimo;
    if (!u) return t('Sin mensajes todavía');
    if (u.rol === 'rutina') {
      const x = rutinaDeTexto(u.texto);
      return x ? fill(t('Corrió «{x}»'), { x }) : t('Corrió una automatización');
    }
    if (u.rol === 'yo') return t('Vos: {x}').replace('{x}', recorte(u.texto, 80));
    if (u.estado === 'error') return t('Se cortó: {x}').replace('{x}', recorte(u.texto, 70));
    if (u.estado === 'parado') return t('Parado.');
    return recorte(u.texto, 90) || t('Listo.');
  }

  function hora(ts, ahora) {
    const v = ms(ts);
    if (Number.isNaN(v)) return '';
    const d = new Date(v), h = new Date(ahora || Date.now());
    const dosD = (n) => String(n).padStart(2, '0');
    const hm = `${dosD(d.getHours())}:${dosD(d.getMinutes())}`;
    if (d.toDateString() === h.toDateString()) return hm;
    const ayer = new Date(h); ayer.setDate(h.getDate() - 1);
    if (d.toDateString() === ayer.toDateString()) return 'Ayer';
    return `${dosD(d.getDate())}/${dosD(d.getMonth() + 1)}`;
  }

  // Lo de la derecha de la fila: aprobar · puntitos trabajando · no leídos · hora.
  function chipFila(a, ahora) {
    if (a.aprobacion || a.estado_vivo === 'esperando') return { tipo: 'aprobar', texto: 'Aprobar' };
    if ((a.necesita | 0) > 0) return { tipo: 'aprobar', texto: 'Te espera' };
    if (a.estado_vivo === 'trabajando') return { tipo: 'puntos', texto: '' };
    const n = a.no_leidos | 0;
    if (n > 0) return { tipo: 'nuevo', texto: n > 9 ? '9+' : String(n) };
    return { tipo: 'hora', texto: hora((a.ultimo && a.ultimo.ts) || '', ahora) };
  }

  // ── Duraciones ───────────────────────────────────────────────────
  function dur(segundos) {
    const s = Math.max(0, Math.round(segundos || 0));
    if (s < 60) return `${s} s`;
    const m = Math.floor(s / 60), r = s % 60;
    if (m < 60) return r ? `${m} min ${r} s` : `${m} min`;
    const h = Math.floor(m / 60);
    return `${h} h ${m % 60} min`;
  }

  function host(url) {
    try { return new URL(url).host.replace(/^www\./, ''); } catch (_) { return String(url || ''); }
  }
  const _buscador = (url) => /^https?:\/\/(www\.)?(google\.[a-z.]+\/search|duckduckgo\.com\/\?|(www\.)?bing\.com\/search)/i.test(String(url || ''));

  // Lo que hizo, en una línea que se lee: «Buscó en Google · abrió 3 páginas · ejecutó un
  // comando». Los pasos iguales se cuentan; lo que sólo miró no se nombra si hizo algo.
  function fraseDePasos(pasos, t) {
    t = t || ident;
    const n = {};
    const sitios = new Set();
    const suma = (k) => { n[k] = (n[k] || 0) + 1; };
    for (const p of pasos || []) {
      const h = p.herramienta || '';
      if (h === 'navegador_abrir') { if (_buscador(p.detalle)) suma('busco'); else { suma('abrio'); sitios.add(host(p.detalle)); } }
      else if (/^navegador_(click|escribir|tecla|dialogo)$/.test(h)) suma('toco');
      else if (/^navegador_/.test(h)) suma('miro');
      else if (h === 'escritorio_abrir_app') suma('programa');
      else if (h === 'escritorio_ver') suma('miro');
      else if (/^escritorio_/.test(h)) suma('pantalla');
      else suma({ comando: 'comando', leer: 'leyo', buscar: 'leyo', crear: 'cambio', editar: 'cambio', web: 'web', terminal: 'terminal',
        agente: 'agente', memoria: 'memoria', rutina: 'rutina', correo: 'correo', pr: 'pr' }[p.tipo] || 'otro');
    }
    const uno = sitios.size === 1 ? [...sitios][0] : '';
    const T = {
      busco: ['buscó en Google', 'buscó {n} veces en Google'], abrio: [uno ? 'abrió {x}' : 'abrió una página', uno ? 'recorrió {x}' : 'abrió {n} páginas'],
      toco: ['tocó algo en la página', 'usó la página'], programa: ['abrió un programa', 'abrió {n} programas'], pantalla: ['usó su pantalla', 'usó su pantalla'],
      comando: ['ejecutó un comando', 'ejecutó {n} comandos'], cambio: ['cambió un archivo', 'cambió {n} archivos'],
      web: ['buscó en la web', 'buscó en la web'], terminal: ['le pasó una tarea a una terminal', 'usó las terminales'],
      agente: ['le pidió ayuda a otro agente', 'les pidió ayuda a otros agentes'], correo: ['leyó el correo', 'leyó el correo'],
      rutina: ['cambió sus automatizaciones', 'cambió sus automatizaciones'], pr: ['miró los pull requests', 'miró los pull requests'],
      memoria: ['guardó un recuerdo', 'guardó {n} recuerdos'], leyo: ['leyó un archivo', 'leyó {n} archivos'],
      miro: ['miró su computadora', 'miró su computadora'], otro: ['usó una herramienta', 'usó {n} herramientas'],
    };
    let ks = Object.keys(T).filter((k) => n[k]);
    const hizo = ks.filter((k) => !['leyo', 'miro', 'otro'].includes(k));
    if (hizo.length) ks = hizo.concat(ks.filter((k) => k === 'leyo'));
    if (!ks.length) return '';
    const partes = ks.slice(0, 3).map((k) => fill(t(T[k][n[k] === 1 ? 0 : 1]), { n: n[k], x: uno }));
    if (ks.length > 3) partes.push(t('y más'));
    const txt = partes.join(' · ');
    return txt.charAt(0).toUpperCase() + txt.slice(1);
  }

  function resumenPasos(pasos, t) {
    t = t || ident;
    const lista = (pasos || []).filter((p) => p && p.tipo !== 'plan');
    const n = lista.length;
    if (!n) return null;
    const ini = Math.min(...lista.map((p) => p.inicio || 0));
    const fin = Math.max(...lista.map((p) => p.fin || p.inicio || 0));
    const fallos = lista.filter((p) => p.estado === 'error').length;
    return { n, texto: fraseDePasos(lista, t), dura: dur(fin - ini), fallos,
      fallosTxt: fallos ? (fallos === 1 ? t('algo falló') : fill(t('{n} cosas fallaron'), { n: fallos })) : '' };
  }

  // ── Su computadora ───────────────────────────────────────────────
  // Qué está pasando ahí, en palabras: {texto, icono: 'spin'|'work'|'run'|'off'}.
  function fraseCompu(a, v, t) {
    t = t || ident;
    const x = (a && a.nombre) || '';
    const s = v || {};
    if (s.quien === 'persona') {
      return s.esperando ? { icono: 'work', texto: fill(t('{x} espera que le devuelvas el control'), { x }) }
        : { icono: 'work', texto: t('En pausa: tenés el control') };
    }
    const turno = a && a.turno;
    if (!turno && (!a || a.estado_vivo !== 'trabajando')) return { icono: 'off', texto: fill(t('{x} no la está usando'), { x }) };
    if (a.estado_vivo === 'esperando') return { icono: 'work', texto: fill(t('{x} te está esperando'), { x }) };
    const ps = ((turno && turno.pasos) || []).filter((p) => p.tipo !== 'plan');
    const p = ps[ps.length - 1];
    const h = (p && p.herramienta) || '';
    const url = h === 'navegador_abrir' ? p.detalle : (s.nav && s.nav.url) || '';
    const sitio = /^https?:\/\/(inicio|archivos)\.jarvis/.test(url) || !url ? '' : host(url);
    let que = '';
    if (/^navegador_/.test(h)) {
      if (_buscador(url)) que = t('{x} está buscando en Google');
      else if (h === 'navegador_abrir') que = sitio ? t('{x} está abriendo {s}') : '';
      else if (h === 'navegador_escribir') que = sitio ? t('{x} está escribiendo en {s}') : t('{x} está escribiendo');
      else que = sitio ? t('{x} está mirando {s}') : '';
    } else if (h === 'escritorio_abrir_app') que = t('{x} está abriendo un programa');
    else if (/^escritorio_/.test(h)) que = t('{x} está usando su pantalla');
    return { icono: 'spin', texto: fill(que || t('{x} está trabajando'), { x, s: sitio }) };
  }

  // Dónde cae el puntero en la pantalla del agente: proporción pura, así vale con
  // cualquier tamaño, zoom del navegador o escala de la app.
  function puntoEnPantalla(e, r, ancho, alto) {
    const lim = (v, m) => Math.max(0, Math.min(m - 1, Math.round(v)));
    return { x: lim(((e.clientX - r.left) / (r.width || 1)) * ancho, ancho), y: lim(((e.clientY - r.top) / (r.height || 1)) * alto, alto) };
  }

  // Una tecla con el control tomado: 'texto' (la compone el navegador: ñ, tildes con tecla
  // muerta, AltGr, emoji), 'pegar' (llega por «paste»), 'copiar', 'tecla' o 'nada'.
  const _SOLAS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'NumLock', 'ScrollLock', 'Fn', 'OS', 'Unidentified']);
  function queHaceLaTecla(e) {
    const k = String(e.key || '');
    if (_SOLAS.has(k)) return 'nada';
    if (e.isComposing || k === 'Dead' || k === 'Process' || k === 'Compose') return 'texto';
    const altgr = typeof e.getModifierState === 'function' && e.getModifierState('AltGraph');
    const mando = (e.ctrlKey || e.metaKey) && !altgr;
    if (mando && !e.altKey && k.toLowerCase() === 'v') return 'pegar';
    if (e.shiftKey && k === 'Insert') return 'pegar';
    if (mando && !e.altKey && (k.toLowerCase() === 'c' || k.toLowerCase() === 'x')) return 'copiar';
    if ([...k].length === 1 && !mando && (!e.altKey || altgr)) return 'texto';
    return 'tecla';
  }

  const FRASES = ['Pensándolo', 'Mirando el panorama', 'Ordenando las ideas', 'Los engranajes giran', 'Juntando piezas'];

  // El paso que corre, en presente: «Abriendo tienda.example.com».
  function haciendo(p, t) {
    const h = p.herramienta || '', x = p.detalle || '';
    if (h === 'navegador_abrir') return _buscador(x) ? t('Buscando en Google') : fill(t('Abriendo {x}'), { x: recorte(host(x), 48) });
    if (h === 'navegador_escribir') return t('Escribiendo en la página');
    if (/^navegador_(click|tecla|dialogo)$/.test(h)) return t('Usando la página');
    if (/^navegador_/.test(h)) return t('Mirando la página');
    if (h === 'escritorio_abrir_app') return t('Abriendo un programa');
    if (/^escritorio_/.test(h)) return t('Usando su pantalla');
    if (p.tipo === 'crear' || p.tipo === 'editar') return fill(t('Escribiendo {x}'), { x: recorte(x.split('/').pop() || t('un archivo'), 48) });
    return t({ comando: 'Ejecutando un comando', leer: 'Leyendo archivos', buscar: 'Buscando en los archivos', web: 'Buscando en la web',
      terminal: 'Trabajando con una terminal', agente: 'Pidiéndole ayuda a otro agente', memoria: 'Guardando un recuerdo',
      rutina: 'Cambiando sus automatizaciones', correo: 'Leyendo el correo', pr: 'Mirando los pull requests' }[p.tipo] || 'Trabajando');
  }

  // La etiqueta de la fila en vivo (con brillo) mientras trabaja.
  function etiquetaVivo(turno, ahora, esperando, t) {
    t = t || ident;
    if (esperando) return t('Te está esperando');
    if (!turno) return t('Trabajando');
    const corriendo = (turno.pasos || []).filter((p) => p.estado === 'corriendo');
    if (corriendo.length) {
      return haciendo(corriendo[corriendo.length - 1], t);
    }
    if (turno.vivo) return t('Escribiendo');
    const seg = ((ahora || Date.now()) / 1000) - (turno.inicio || 0);
    return t(FRASES[Math.floor(Math.max(0, seg) / 6) % FRASES.length]);
  }

  function transcurrido(turno, ahora) {
    if (!turno || !turno.inicio) return '';
    const s = ((ahora || Date.now()) / 1000) - turno.inicio;
    return s >= 5 ? dur(s) : '';
  }

  // ── Transcripción ────────────────────────────────────────────────
  function separador(v, ahora, t) {
    t = t || ident;
    const d = new Date(v), h = new Date(ahora || Date.now());
    const dosD = (n) => String(n).padStart(2, '0');
    const hm = `${dosD(d.getHours())}:${dosD(d.getMinutes())}`;
    if (d.toDateString() === h.toDateString()) return t('Hoy {h}').replace('{h}', hm);
    const ayer = new Date(h); ayer.setDate(h.getDate() - 1);
    if (d.toDateString() === ayer.toDateString()) return t('Ayer {h}').replace('{h}', hm);
    return `${dosD(d.getDate())}/${dosD(d.getMonth() + 1)} ${hm}`;
  }

  // Los avisos del server que se pintan como tarjeta o marca propia (meta.tipo).
  const TARJETAS = new Set(['correo', 'pagina', 'accion_necesaria', 'aprobacion_expirada', 'delegacion']);

  // El orden del chat: lo que esperó en la cola va donde EMPEZÓ (`meta.tras` = el
  // último mensaje que había al arrancar su turno, core/agentes.marcar_envio), y lo
  // que todavía espera (`ocultar`: los ids de la cola) no se pinta: ya está en
  // «Esperando para enviar».
  function ordenar(mensajes, ocultar) {
    const fuera = new Set([...(ocultar || [])].map(Number));
    return (mensajes || []).filter((m) => m && !fuera.has(Number(m.id)))
      .map((m, i) => {
        const tras = m.meta && m.meta.tras;
        return { m, i, k: tras != null && Number.isFinite(Number(tras)) ? Number(tras) + 0.5 : Number(m.id) };
      })
      .sort((a, b) => (a.k - b.k) || (a.i - b.i))
      .map((x) => x.m);
  }

  // Mensajes → elementos del chat, en orden. Un mensaje del agente con pasos
  // se pinta como una línea con lo que hizo (plegada) y después su burbuja. Un separador
  // de hora cada vez que pasa más de una hora entre mensajes.
  // `opts.ocultar` = ids que siguen en la cola (no se pintan).
  function items(mensajes, ahora, t, opts) {
    t = t || ident;
    const out = [];
    let ultimoTs = NaN, ultimoRol = null, ultimoV = NaN;
    for (const m of ordenar(mensajes, opts && opts.ocultar)) {
      const v = ms(m.ts);
      if (!Number.isNaN(v) && (Number.isNaN(ultimoTs) || v - ultimoTs > 60 * 60 * 1000)) {
        out.push({ tipo: 'hora', texto: separador(v, ahora, t), key: `h${m.id}` });
        ultimoRol = null;
      }
      if (!Number.isNaN(v)) ultimoTs = v;
      const meta = m.meta || {};
      if (m.rol === 'rutina') {
        // Marcador de rutina: centrado, nunca una burbuja (ni cuenta como no leído).
        out.push({ tipo: 'rutina', sub: meta.tipo || 'corrida', meta, texto: m.texto || '', ts: m.ts, id: m.id, key: `m${m.id}` });
        ultimoRol = null;
        continue;
      }
      if (m.rol === 'aviso') {
        if (meta.tipo === 'pedido') out.push({ tipo: 'pedido-hecho', a: meta.a, a_id: meta.a_id, texto: meta.texto || '', key: `m${m.id}` });
        else if (TARJETAS.has(meta.tipo)) out.push({ tipo: 'tarjeta', sub: meta.tipo, meta, texto: m.texto || '', ts: m.ts, id: m.id, key: `m${m.id}` });
        else out.push({ tipo: 'aviso', texto: m.texto, error: m.estado === 'error', key: `m${m.id}` });
        ultimoRol = null;
        continue;
      }
      if (m.rol === 'yo') {
        const junta = ultimoRol === 'yo' && v - ultimoV < 5 * 60 * 1000;
        if (meta.de) out.push({ tipo: 'pedido', de: meta.de, de_id: meta.de_id, texto: m.texto, id: m.id, key: `m${m.id}` });
        else out.push({ tipo: 'yo', texto: m.texto, junta, enCola: !!meta.en_cola, id: m.id, key: `m${m.id}` });
        ultimoRol = meta.de ? null : 'yo';
        ultimoV = v;
        continue;
      }
      const r = resumenPasos(m.pasos, t);
      if (r) out.push({ tipo: 'pasos', pasos: m.pasos, resumen: r, key: `p${m.id}` });
      if (m.estado === 'parado') {
        if (m.texto) out.push({ tipo: 'agente', texto: m.texto, junta: false, id: m.id, key: `m${m.id}` });
        out.push({ tipo: 'aviso', texto: t('Parado.'), key: `s${m.id}` });
      } else if (m.estado === 'error') {
        out.push({ tipo: 'aviso', texto: m.texto || t('Se cortó.'), error: true, codigo: meta.codigo || '', key: `m${m.id}` });
      } else if (m.texto) {
        const junta = ultimoRol === 'agente' && v - ultimoV < 5 * 60 * 1000 && !r;
        const recibo = meta.recibo != null ? { turno: meta.recibo, acciones: meta.recibo_acciones | 0 } : null;
        out.push({ tipo: 'agente', texto: m.texto, junta, recibo, id: m.id, key: `m${m.id}` });
      }
      ultimoRol = 'agente';
      ultimoV = v;
    }
    return out;
  }

  // ── Tarjeta de permiso ───────────────────────────────────────────
  // En una frase, qué va a hacer si le decís que sí: {titulo, codigo, diff, …}. `codigo`
  // sólo cuando es lo exacto que va a correr (un comando, un archivo).
  function tarjeta(ap, t) {
    t = t || ident;
    const e = ap.entrada || {};
    const h = String(ap.herramienta || '');
    const donde = ap.sitio || t('la página');
    const que = ap.elemento || '';
    let titulo, codigo = '', diff = null;
    switch (ap.categoria) {
      case 'comandos':
        if (h === 'terminal_tarea') { titulo = e.proyecto ? fill(t('Pasarle esta tarea a una terminal de {x}'), { x: e.proyecto }) : t('Pasarle esta tarea a una terminal'); codigo = e.tarea || ap.detalle || ''; }
        else if (h === 'escritorio_abrir_app') { titulo = t('Abrir un programa en su computadora'); codigo = e.comando || ap.detalle || ''; }
        else if (/^escritorio_/.test(h)) { titulo = t('Escribir en la terminal de su computadora'); codigo = e.texto || e.tecla || ap.detalle || ''; }
        else { titulo = t('Ejecutar este comando'); codigo = e.command || ap.detalle || ''; }
        break;
      case 'archivos': {
        const f = e.file_path || e.notebook_path || ap.detalle || '';
        titulo = fill(t(h === 'Write' ? 'Escribir el archivo {x}' : 'Cambiar el archivo {x}'), { x: base(f) });
        codigo = rutaCorta(f);
        if (e.old_string != null || e.new_string != null) diff = { antes: String(e.old_string || ''), despues: String(e.new_string || '') };
        else if (e.content != null) diff = { antes: '', despues: String(e.content) };
        break;
      }
      case 'navegador':
        if (/_escribir$/.test(h)) titulo = fill(t(que ? 'Escribir «{x}» en {q}, en {s}' : 'Escribir «{x}» en {s}'), { x: recorte(e.texto, 120), q: que, s: donde });
        else if (/_tecla$/.test(h)) titulo = fill(t('Apretar {x} en {s}'), { x: e.tecla || '', s: donde });
        else if (/_dialogo$/.test(h)) titulo = fill(t(e.accion === 'aceptar' ? 'Aceptar lo que pregunta {s}' : 'Cancelar lo que pregunta {s}'), { s: donde });
        else titulo = fill(t(que ? 'Tocar {q} en {s}' : 'Hacer clic en {s}'), { q: que, s: donde });
        break;
      case 'web': titulo = t('Buscar en la web'); codigo = ap.detalle || ''; break;
      case 'automatizacion': {
        // Crear/cambiar/borrar automatizaciones o pedirle algo a otro agente: en los turnos
        // que disparó un correo, una página o una URL pregunta (core/agentes_flujo).
        if (h === 'pedir_a_agente') { titulo = fill(t('Pedirle algo a {x}'), { x: e.agente || '?' }); codigo = recorte(e.mensaje, 300); break; }
        titulo = t({ rutina_crear: 'Crear una automatización', rutina_editar: 'Cambiar una automatización', rutina_borrar: 'Borrar una automatización', rutina_pausar: 'Reanudar una automatización' }[h] || 'Usar una herramienta');
        const cuando = e.cuando == null ? '' : (typeof e.cuando === 'string' ? e.cuando : JSON.stringify(e.cuando));
        codigo = [e.nombre ? `«${e.nombre}»` : (e.id || ''), recorte(cuando, 160), recorte(e.que_hacer, 200)].filter(Boolean).join(' · ');
        break;
      }
      default: titulo = t('Usar una herramienta'); codigo = h;
    }
    // Por qué pregunta igual, cuando no es lo que la persona eligió.
    const nota = ap.terceros ? t('Lo pidió un correo, una página o una URL: confirmá vos.')
      : { maquina: t('Esta máquina no puede aislar sus comandos: por eso pregunta cada vez.'),
        terminal: t('Una terminal trabaja con todo tu acceso: por eso pregunta siempre.'),
        opencode: t('OpenCode no puede aislar sus comandos: por eso pregunta.') }[ap.sin_aislar] || '';
    return { titulo, motivo: ap.motivo || '', codigo, diff, nota, terminal: ap.categoria === 'comandos' && h !== 'terminal_tarea',
      sitio: ap.categoria === 'navegador' ? (ap.sitio || '') : '',
      siempre: !ap.terceros && !ap.sin_aislar, tarea: !['maquina', 'terminal'].includes(ap.sin_aislar), expira: ap.expira || null };
  }

  // «Vence en 29 min» / «Expiró» para las aprobaciones de corridas sin la persona.
  function vence(expira, ahora, t) {
    t = t || ident;
    const v = ms(expira);
    if (Number.isNaN(v)) return '';
    const s = Math.round((v - (ahora || Date.now())) / 1000);
    if (s <= 0) return t('Expiró');
    if (s < 60) return t('Vence en menos de un minuto');
    if (s < 3600) return fill(t('Vence en {n} min'), { n: Math.ceil(s / 60) });
    return fill(t('Vence en {n} h'), { n: Math.round(s / 3600) });
  }

  // ── Tiempo corto y relativo ──────────────────────────────────────
  function horaCorta(ts) {
    const v = ms(ts);
    if (Number.isNaN(v)) return '';
    const d = new Date(v);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  // «en 3 h» · «en 25 min» · «en 2 días» · «hace 5 min» · «ahora».
  function relativo(ts, ahora, t) {
    t = t || ident;
    const v = ms(ts);
    if (Number.isNaN(v)) return '';
    const d = v - (ahora || Date.now());
    const a = Math.abs(d) / 60000;
    if (a < 1) return t('ahora');
    let n, u;
    if (a < 60) { n = Math.round(a); u = 'min'; }
    else if (a < 60 * 24) { n = Math.round(a / 60); u = 'h'; }
    else { n = Math.round(a / 60 / 24); u = n === 1 ? 'día' : 'días'; }
    return fill(t(d > 0 ? `en {n} ${u}` : `hace {n} ${u}`), { n });
  }

  // ── Rutinas y vigilancias ────────────────────────────────────────
  const VIGILA = new Set(['correo', 'pagina']);
  function esVigilancia(r) { return !!r && VIGILA.has(r.disparador); }

  const ICONO_DISPARADOR = { horario: 'reloj', una_vez: 'reloj', webhook: 'enlace', correo: 'sobre', pagina: 'globo' };
  const ICONO_FUENTE = { rutina: 'reloj', webhook: 'enlace', correo: 'sobre', pagina: 'globo' };

  // La pista de una fila: «Días hábiles a las 8:00 · en 3 h», o lo que falla.
  // nivel: '' normal · 'warn' (necesita algo de vos) · 'err' (falló) · 'off' (pausada).
  function pistaRutina(r, ahora, t) {
    t = t || ident;
    if (!r) return { texto: '', nivel: '' };
    const cuando = r.cuando || '';
    const con = r.conexion || null;
    if (r.estado === 'sin_conexion' || (con && ['credencial', 'pausada'].includes(con.estado))) {
      return { texto: t('Falta conectar el correo'), nivel: 'warn' };
    }
    if (r.estado === 'bloqueada') return { texto: r.detalle || t('Pausada: la página la bloquea'), nivel: 'warn' };
    if (r.estado === 'error') return { texto: fill(t('Error: {x}'), { x: r.detalle || (con && con.detalle) || '' }), nivel: 'err' };
    if (con && con.estado === 'error') return { texto: fill(t('Error: {x}'), { x: con.detalle || '' }), nivel: 'err' };
    if (!r.activa && r.silenciada_hasta) return { texto: fill(t('Silenciada hasta las {x}'), { x: horaCorta(r.silenciada_hasta) }), nivel: 'off' };
    if (!r.activa) return { texto: fill(t('Pausada · {x}'), { x: cuando }), nivel: 'off' };
    if (r.proxima) return { texto: `${cuando} · ${relativo(r.proxima, ahora, t)}`, nivel: '' };
    return { texto: cuando, nivel: '' };
  }

  // La próxima corrida de un agente (de /api/rutinas/proximas) → ISO o null.
  function proximaDe(proximas, aid) {
    let mejor = null;
    for (const p of proximas || []) {
      if (Number(p.agente_id) !== Number(aid) || !p.proxima) continue;
      if (mejor == null || ms(p.proxima) < ms(mejor)) mejor = p.proxima;
    }
    return mejor;
  }

  const ESTADO_CORRIDA = {
    en_cola: ['En cola', 'info'], corriendo: ['Corriendo', 'spin'], ok: ['Hecha', 'run'],
    error: ['Error', 'err'], parada: ['Parada', 'off'], omitida: ['Omitida', 'off'], saltada: ['Saltada', 'off'],
  };
  function estadoCorrida(estado, t) {
    t = t || ident;
    const e = ESTADO_CORRIDA[estado] || [estado || '', 'off'];
    return { texto: t(e[0]), punto: e[1] };
  }

  // Una marca de rutina en el chat → {icono, texto, accion}.
  function marcaRutina(it, t) {
    t = t || ident;
    const m = it.meta || {};
    const x = m.rutina || rutinaDeTexto(it.texto) || '';
    if (it.sub === 'saltada') {
      return { icono: 'reloj', texto: fill(t('Se saltó «{x}» ({h}): Jarvis estaba apagado'), { x, h: horaCorta(m.programada || it.ts) }), accion: 'ejecutar' };
    }
    if (it.sub === 'nada_importante') {
      const txt = m.fuente === 'pagina' ? t('Revisó la página · nada importante')
        : (m.n | 0) === 1 ? t('Revisó 1 correo · nada importante') : fill(t('Revisó {n} correos · nada importante'), { n: m.n | 0 });
      return { icono: ICONO_FUENTE[m.fuente] || 'sobre', texto: txt, accion: null };
    }
    return { icono: ICONO_FUENTE[m.fuente] || 'reloj', texto: fill(t('Corrió «{x}» · {h}'), { x, h: horaCorta(it.ts) }), accion: null };
  }

  // La tarjeta de correos nuevos: título y una línea por correo.
  function tarjetaCorreo(meta, t) {
    t = t || ident;
    const n = (meta.n | 0) || (meta.items || []).length;
    return {
      titulo: n === 1 ? t('1 correo nuevo') : fill(t('{n} correos nuevos'), { n }),
      items: (meta.items || []).slice(0, 10).map((x) => ({ de: x.de_nombre || x.de || '', asunto: x.asunto || t('(sin asunto)'), hora: horaCorta(x.fecha) })),
      mas: meta.mas | 0,
      prueba: !!meta.prueba,
    };
  }

  // La tarjeta de una página que cambió: título y las líneas del cambio.
  function tarjetaPagina(meta, t) {
    t = t || ident;
    const lineas = [];
    if (meta.sin_cambios) lineas.push({ tipo: 'igual', texto: t('Sin cambios desde la última vez.') });
    else if (meta.que_mirar === 'numero') lineas.push({ tipo: 'numero', antes: meta.antes == null ? '' : String(meta.antes), ahora: meta.ahora == null ? '' : String(meta.ahora) });
    else if (meta.que_mirar === 'existe') lineas.push({ tipo: meta.aparece === false ? 'menos' : 'mas', texto: fill(t(meta.aparece === false ? 'Ya no aparece «{x}»' : 'Apareció «{x}»'), { x: meta.buscar || '' }) });
    else {
      for (const x of (meta.agregado || []).slice(0, 6)) lineas.push({ tipo: 'mas', texto: String(x) });
      for (const x of (meta.quitado || []).slice(0, 6)) lineas.push({ tipo: 'menos', texto: String(x) });
    }
    return { titulo: fill(t('Cambió {x}'), { x: host(meta.url) }), url: meta.url || '', lineas, prueba: !!meta.prueba };
  }

  // «Acción necesaria» (navegador del agente, correo, página) → título y botones.
  function tarjetaAccion(meta, texto, t) {
    t = t || ident;
    const nec = meta.necesidad || meta.motivo || '';
    const sitio = meta.sitio || (meta.url ? host(meta.url) : '');
    const T = {
      login: fill(t('Iniciá sesión en {x}'), { x: sitio }),
      verificacion: fill(t('{x} pide verificar que sos una persona'), { x: sitio }),
      dialogo: t('La página espera una respuesta'),
      detenida: t('La pestaña de su navegador se cayó'),
      conectar_correo: t('Conectá tu correo'),
      correo_credencial: t('El correo rechazó la contraseña'),
      pagina_bloqueada: fill(t('«{x}» se pausó'), { x: meta.rutina || '' }),
    };
    const ACC = {
      login: ['tomar'], verificacion: ['tomar'], dialogo: ['aceptar', 'cancelar', 'tomar'], detenida: [],
      conectar_correo: ['proveedores'], correo_credencial: ['arreglar'], pagina_bloqueada: ['reanudar'],
    };
    return {
      necesidad: nec, titulo: T[nec] || t('Acción necesaria'),
      detalle: meta.detalle || texto || '',
      acciones: meta.resuelta ? [] : (ACC[nec] || []),
      resuelta: !!meta.resuelta, dialogo: meta.dialogo || null,
    };
  }

  const ESTADO_DELEGACION = { trabajando: ['Trabajando', 'spin'], hecha: ['Hecha', 'run'], bloqueada: ['Bloqueada', 'work'], error: ['Error', 'err'] };
  function estadoDelegacion(meta, t) {
    t = t || ident;
    const e = ESTADO_DELEGACION[meta && meta.estado] || ESTADO_DELEGACION.trabajando;
    return { texto: t(e[0]), punto: e[1] };
  }

  // Un elemento de la cola: lo del usuario, o «Rutina «X»» (nunca el prompt).
  function textoCola(m, t) {
    t = t || ident;
    if (m && m.rol === 'rutina') return fill(t('Automatización «{x}»'), { x: m.rutina || rutinaDeTexto(m.texto) });
    return recorte(m && m.texto, 120);
  }

  // ── Panel ────────────────────────────────────────────────────────
  // «~/…» y nada más: la carpeta de la persona no se deletrea.
  function rutaCorta(r) {
    return String(r || '').replace(/^\/home\/[^/]+/, '~').replace(/^\/Users\/[^/]+/, '~').replace(/^\/root(?=\/|$)/, '~')
      .replace(/^.*?\/(Jarvis\/agentes\/)/, '~/$1');
  }
  function lugar(a) {
    if (!a) return '';
    return a.proyecto || rutaCorta(a.directorio || a.carpeta);
  }

  function estadoPanel(a, t) {
    t = t || ident;
    const m = animo(a);
    if (m === 'esperando') return { clase: 'wait', texto: t('Te está esperando') };
    if (m === 'trabajando') return { clase: 'work', texto: t('Trabajando') };
    if (m === 'fallo') return { clase: 'err', texto: t('Se cortó la última vez') };
    return { clase: 'ok', texto: t('Libre') };
  }

  // «Qué puede tocar», en palabras.
  function queToca(a, t) {
    t = t || ident;
    if (!a || a.toca === 'maquina') return t('Toda tu máquina');
    return a.toca === 'proyectos' ? t('Su computadora y los proyectos que le diste') : t('Solo su computadora');
  }

  // ── Markdown mínimo y seguro ─────────────────────────────────────
  function inline(s) {
    return s
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[\s(«])\*([^*\s][^*\n]*?)\*(?=[\s.,;:!?)»]|$)/g, '$1<i>$2</i>')
      .replace(/(^|[\s(])(https?:\/\/[^\s<)"']+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
  }
  function md(texto) {
    const partes = String(texto || '').split(/```/);
    return partes.map((p, i) => {
      if (i % 2 === 1) {
        const cuerpo = p.replace(/^[\w+-]*\n/, '');
        return `<pre class="ag-pre"><code>${esc(cuerpo.replace(/\n$/, ''))}</code></pre>`;
      }
      return esc(p).split(/\n{2,}/).map((par) => par.trim()
        ? `<p>${inline(par).replace(/\n/g, '<br>')}</p>` : '').join('');
    }).join('');
  }

  // ── Motores y modelos ────────────────────────────────────────────
  const NOMBRE_MOTOR = { claude: 'Claude Code', opencode: 'OpenCode' };
  const MODELOS_CLAUDE = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' };

  // Igual que core/agentes_motores.es_gratis: «free» como palabra del id.
  function esGratis(modelo) { return /(^|[-:/_.])free($|[-:/_.])/i.test(String(modelo || '')); }

  function etiquetaModelo(cli, modelo, t) {
    t = t || ident;
    const m = String(modelo || '');
    if ((cli || 'claude') === 'claude') return MODELOS_CLAUDE[m] || (m ? m.charAt(0).toUpperCase() + m.slice(1) : 'Sonnet');
    if (!m) return t('Predeterminado de OpenCode');
    return m.includes('/') ? m.slice(m.indexOf('/') + 1) : m;
  }

  function filtrarModelos(lista, q) {
    const f = String(q || '').trim().toLowerCase();
    const xs = (lista || []).filter((m) => !f || String(m.id).toLowerCase().includes(f));
    return xs.slice().sort((a, b) => (b.gratis ? 1 : 0) - (a.gratis ? 1 : 0));
  }

  // Los grupos por compañía de /api/bots/modelos/todos filtrados por texto: si el texto
  // nombra a la compañía («google») quedan todos sus modelos; si no, los que coinciden.
  function filtrarGrupos(grupos, q) {
    const f = String(q || '').trim().toLowerCase();
    return (grupos || []).map((g) => {
      if (!f || String(g.nombre || '').toLowerCase().includes(f) || String(g.id || '').toLowerCase().includes(f)) return g;
      const ms = (g.modelos || []).filter((m) => String(m.id).toLowerCase().includes(f) || String(m.nombre || '').toLowerCase().includes(f));
      return ms.length ? Object.assign({}, g, { modelos: ms }) : null;
    }).filter(Boolean);
  }

  // ¿En qué grupo está ese modelo con ese motor? (null = uno escrito a mano).
  function grupoDe(grupos, cli, modelo) {
    return (grupos || []).find((g) => g.cli === cli && (g.modelos || []).some((m) => m.id === modelo)) || null;
  }

  // «u otro»: proveedor/modelo corre con OpenCode; opus/sonnet/haiku, con Claude Code.
  function motorDeModelo(modelo) {
    const m = String(modelo || '').trim().toLowerCase();
    return MODELOS_CLAUDE[m] ? 'claude' : 'opencode';
  }

  // El equipo de un orquestador (en su orden) y los orquestadores de un agente.
  function equipoDe(agentes, ids) {
    const por = new Map((agentes || []).map((a) => [a.id, a]));
    return (ids || []).map((i) => por.get(Number(i))).filter(Boolean);
  }
  function jefesDe(agentes, id) {
    return (agentes || []).filter((a) => a.id !== id && (a.equipo || []).map(Number).includes(Number(id)));
  }

  const api = { esc, ms, fill, animo, necesita, nuevaAprobacion, finAprobacion, rutinaDeTexto, TARJETAS, vence, horaCorta, relativo, esVigilancia, ICONO_DISPARADOR, ICONO_FUENTE,
    pistaRutina, proximaDe, estadoCorrida, marcaRutina, tarjetaCorreo, tarjetaPagina, tarjetaAccion, estadoDelegacion, textoCola,
    host, NOMBRE_MOTOR, esGratis, etiquetaModelo, filtrarModelos, filtrarGrupos, grupoDe, motorDeModelo, equipoDe, jefesDe, secciones, previa, quiere, chipFila, hora, dur, resumenPasos, etiquetaVivo,
    transcurrido, items, ordenar, esperaControl, separador, tarjeta, lugar, rutaCorta, estadoPanel, queToca, md, recorte, FRASES,
    fraseDePasos, fraseCompu, puntoEnPantalla, queHaceLaTecla };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.JarvisAgentesPure = api;
})(typeof window !== 'undefined' ? window : globalThis);
