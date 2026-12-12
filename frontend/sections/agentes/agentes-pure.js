// JARVIS — lógica pura de la sección «Agentes» (lista, chat, pasos, tarjetas).
//
// Todo lo que decide QUÉ se muestra sin tocar el DOM, para testear en Node:
//   · animo(): el ánimo del agente que manda en el avatar, la fila y el panel
//   · secciones(): «Te necesitan» primero, después el resto
//   · previa() / chipFila(): la 2.ª línea y lo de la derecha de cada fila
//   · items(): mensajes → burbujas, separadores de hora, pasos plegados, avisos
//   · resumenPasos() / etiquetaVivo(): «3 pasos en 23 s», «Escribiendo», …
//   · tarjeta(): título, «por qué» y código de una aprobación
//   · md(): el texto del agente a HTML seguro (bloques de código, `código`, **negrita**)
//   · marcas y tarjetas del chat (rutinas, correos, páginas, «Acción necesaria»,
//     delegaciones), el texto «cuándo · próxima en 3 h» y lo que vence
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
    if (ap.categoria === 'navegador') return ap.sitio ? t('Quiere usar el navegador en {x}').replace('{x}', ap.sitio) : t('Quiere usar el navegador');
    if (ap.categoria === 'escritorio') return t('Quiere usar tu computadora');
    if (ap.categoria === 'automatizacion') {
      if (ap.herramienta === 'pedir_a_agente') return t('Quiere pedirle algo a {x}').replace('{x}', recorte(e.agente || '', 40));
      return t({ rutina_crear: 'Quiere crear una rutina', rutina_editar: 'Quiere cambiar una rutina',
        rutina_borrar: 'Quiere borrar una rutina', rutina_pausar: 'Quiere reanudar una rutina' }[ap.herramienta] || 'Te pide permiso');
    }
    return t('Te pide permiso');
  }

  function base(p) { const s = String(p || ''); const i = s.lastIndexOf('/'); return i >= 0 ? s.slice(i + 1) : s; }

  // «[Rutina «X» (rut_…)]\n…» → «X» (el texto con el que una rutina entra al chat).
  function rutinaDeTexto(texto) {
    const m = /^\[Rutina «([^»]*)»/.exec(String(texto || ''));
    return m ? m[1] : '';
  }

  // Una acción suya espera que le devuelvas el control que tomaste (navegador | escritorio).
  function esperaControl(fuente, t) {
    t = t || ident;
    if (!fuente) return '';
    return fuente === 'escritorio' ? t('Espera que le devuelvas su escritorio') : t('Espera que le devuelvas el navegador');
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
      return x ? fill(t('Corrió «{x}»'), { x }) : t('Corrió una rutina');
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

  function resumenPasos(pasos, t) {
    t = t || ident;
    const lista = (pasos || []).filter((p) => p && p.tipo !== 'plan');
    const n = lista.length;
    if (!n) return null;
    const ini = Math.min(...lista.map((p) => p.inicio || 0));
    const fin = Math.max(...lista.map((p) => p.fin || p.inicio || 0));
    const fallos = lista.filter((p) => p.estado === 'error').length;
    const mem = lista.filter((p) => p.tipo === 'memoria').length;
    let txt = (n === 1 ? t('1 paso en {d}') : t('{n} pasos en {d}').replace('{n}', n)).replace('{d}', dur(fin - ini));
    if (mem) txt += ' · ' + (mem === 1 ? t('Memoria: 1 guardada') : t('Memoria: {n} guardadas').replace('{n}', mem));
    return { n, texto: txt, fallos, fallosTxt: fallos ? (fallos === 1 ? t('1 falló') : t('{n} fallaron').replace('{n}', fallos)) : '' };
  }

  const FRASES = ['Pensándolo', 'Mirando el panorama', 'Ordenando las ideas', 'Los engranajes giran', 'Juntando piezas'];

  // La etiqueta de la fila en vivo (con brillo) mientras trabaja.
  function etiquetaVivo(turno, ahora, esperando, t) {
    t = t || ident;
    if (esperando) return t('Te está esperando');
    if (!turno) return t('Trabajando');
    const corriendo = (turno.pasos || []).filter((p) => p.estado === 'corriendo');
    if (corriendo.length) {
      const p = corriendo[corriendo.length - 1];
      return t(p.titulo) + (p.detalle && p.tipo !== 'comando' ? ` · ${recorte(p.detalle, 48)}` : '');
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
  const TARJETAS = new Set(['correo', 'pagina', 'accion_necesaria', 'aprobacion_expirada', 'delegacion', 'pantalla_parada']);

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
  // se pinta como «N pasos en X» (plegado) y después su burbuja. Un separador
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
  function tarjeta(ap, t) {
    t = t || ident;
    const e = ap.entrada || {};
    let titulo, codigo = '', diff = null;
    switch (ap.categoria) {
      case 'comandos':
        if (ap.tipo === 'terminal' || /terminal_tarea$/.test(String(ap.herramienta || ''))) {
          titulo = t('Pasarle una tarea a una terminal'); codigo = e.tarea || ap.detalle || '';
        } else if (/escritorio_abrir_app$/.test(String(ap.herramienta || ''))) {
          titulo = t('Abrir un programa en su escritorio'); codigo = e.comando || ap.detalle || '';
        } else { titulo = t('Ejecutar un comando'); codigo = e.command || ap.detalle || ''; }
        break;
      case 'archivos':
        titulo = ap.herramienta === 'Write' ? t('Escribir un archivo') : t('Cambiar un archivo');
        codigo = e.file_path || e.notebook_path || ap.detalle || '';
        if (e.old_string != null || e.new_string != null) diff = { antes: String(e.old_string || ''), despues: String(e.new_string || '') };
        else if (e.content != null) diff = { antes: '', despues: String(e.content) };
        break;
      case 'navegador':
        titulo = ap.sitio ? t('Usar el navegador en {x}').replace('{x}', ap.sitio) : t('Usar el navegador');
        codigo = ap.herramienta === 'navegador_escribir' ? `${t('Escribir')} «${recorte(e.texto, 120)}»${e.ref ? ` → [${e.ref}]` : ''}`
          : ap.herramienta === 'navegador_tecla' ? `${t('Tecla')} ${e.tecla || ''}`
            : `${t('Clic')} ${e.ref ? `[${e.ref}]` : `(${e.x}, ${e.y})`}`;
        break;
      case 'escritorio':
        titulo = t('Usar tu computadora');
        codigo = `${t(ap.titulo || 'Usar la computadora')}${ap.detalle ? ' · ' + ap.detalle : ''}`;
        break;
      case 'escritorio_propio':
        titulo = t('Usar su escritorio virtual');
        codigo = `${t(ap.titulo || 'Usó su escritorio virtual')}${ap.detalle ? ' · ' + ap.detalle : ''}`;
        break;
      case 'web': titulo = t('Usar la web'); codigo = ap.detalle || ''; break;
      case 'automatizacion': {
        // Crear/cambiar/borrar rutinas o pedirle algo a otro agente: en los turnos que
        // disparó un correo, una página o un webhook pregunta (core/agentes_flujo).
        const h = ap.herramienta;
        if (h === 'pedir_a_agente') { titulo = t('Pedirle algo a otro agente'); codigo = `«${e.agente || '?'}»: ${recorte(e.mensaje, 300)}`; break; }
        titulo = t({ rutina_crear: 'Crear una rutina', rutina_editar: 'Cambiar una rutina', rutina_borrar: 'Borrar una rutina', rutina_pausar: 'Reanudar una rutina' }[h] || 'Usar una herramienta');
        const cuando = e.cuando == null ? '' : (typeof e.cuando === 'string' ? e.cuando : JSON.stringify(e.cuando));
        codigo = [e.nombre ? `«${e.nombre}»` : (e.id || ''), recorte(cuando, 160), recorte(e.que_hacer, 200)].filter(Boolean).join(' · ');
        break;
      }
      default: titulo = t('Usar una herramienta'); codigo = ap.herramienta || '';
    }
    const enCarpeta = ap.categoria === 'comandos' || ap.categoria === 'archivos';
    return { titulo, motivo: ap.motivo || '', codigo, diff, lugar: enCarpeta ? (ap.directorio || '') : '',
             sitio: ap.categoria === 'navegador' ? (ap.sitio || '') : '',
             soloTarea: ap.categoria === 'escritorio', terceros: !!ap.terceros, expira: ap.expira || null };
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

  // La pista de una fila: «Días hábiles a las 8:00 · próxima en 3 h», o lo que falla.
  // nivel: '' normal · 'warn' (necesita algo de vos) · 'err' (falló) · 'off' (pausada).
  function pistaRutina(r, ahora, t) {
    t = t || ident;
    if (!r) return { texto: '', nivel: '' };
    const cuando = r.cuando || '';
    const con = r.conexion || null;
    if (r.estado === 'sin_conexion' || (con && ['credencial', 'pausada'].includes(con.estado))) {
      return { texto: t('Necesita conectar el correo'), nivel: 'warn' };
    }
    if (r.estado === 'bloqueada') return { texto: r.detalle || t('Pausada: la página la bloquea'), nivel: 'warn' };
    if (r.estado === 'error') return { texto: fill(t('Error: {x}'), { x: r.detalle || (con && con.detalle) || '' }), nivel: 'err' };
    if (con && con.estado === 'error') return { texto: fill(t('Error: {x}'), { x: con.detalle || '' }), nivel: 'err' };
    if (!r.activa && r.silenciada_hasta) return { texto: fill(t('Silenciada hasta las {x}'), { x: horaCorta(r.silenciada_hasta) }), nivel: 'off' };
    if (!r.activa) return { texto: fill(t('Pausada · {x}'), { x: cuando }), nivel: 'off' };
    if (r.proxima) return { texto: `${cuando} · ${fill(t('próxima {x}'), { x: relativo(r.proxima, ahora, t) })}`, nivel: '' };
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

  function host(url) {
    try { return new URL(url).host; } catch (_) { return String(url || ''); }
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
      detenida: t('La pestaña del navegador se cayó'),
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
      resuelta: !!meta.resuelta, dialogo: meta.dialogo || null, fuente: meta.fuente || 'navegador',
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
    if (m && m.rol === 'rutina') return fill(t('Rutina «{x}»'), { x: m.rutina || rutinaDeTexto(m.texto) });
    return recorte(m && m.texto, 120);
  }

  // ¿Su computadora está en uso? (el ícono del monitor se enciende).
  function computadoraEnUso(a) {
    return !!a && !!((a.navegador && a.navegador.abierto) || (a.escritorio && a.escritorio.activo) || a.pantalla_en_uso);
  }

  // ── Panel ────────────────────────────────────────────────────────
  function lugar(a) {
    if (!a) return '';
    if (a.proyecto) return a.proyecto;
    const d = String(a.directorio || a.carpeta || '');
    return d.replace(/^\/home\/[^/]+/, '~').replace(/^\/Users\/[^/]+/, '~');
  }

  function estadoPanel(a, t) {
    t = t || ident;
    const m = animo(a);
    if (m === 'esperando') return { clase: 'wait', texto: t('Te está esperando') };
    if (m === 'trabajando') return { clase: 'work', texto: t('Trabajando en {x}').replace('{x}', lugar(a)) };
    if (m === 'fallo') return { clase: 'err', texto: t('Se cortó la última vez') };
    return { clase: 'ok', texto: t('En {x}').replace('{x}', lugar(a)) };
  }

  function tinta(color) {
    const A = global.JarvisAgentesAvatar || (typeof require === 'function' ? require('./agentes-avatar.js') : null);
    return A && A.CLAROS.has(color) ? 'oscura' : 'clara';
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
    computadoraEnUso, host, NOMBRE_MOTOR, esGratis, etiquetaModelo, filtrarModelos, filtrarGrupos, grupoDe, motorDeModelo, equipoDe, jefesDe, secciones, previa, quiere, chipFila, hora, dur, resumenPasos, etiquetaVivo,
    transcurrido, items, ordenar, esperaControl, separador, tarjeta, lugar, estadoPanel, tinta, md, recorte, FRASES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.JarvisAgentesPure = api;
})(typeof window !== 'undefined' ? window : globalThis);
