// JARVIS — pure logic of the sidebar and the Bandeja (no DOM; used by
// sections/sidebar/sidebar.js, tested in __tests__/sidebar-pure.test.js).
// Texts come out in Spanish and go through the `t` passed in (JarvisI18n.t),
// the same rule as shared/atencion.js.
//
// Sources:
//   · agentes   → GET /api/agentes (every live terminal of EVERY project: estado,
//                 atencion {motivo, detalle, ts}, pregunta {pregunta,
//                 opciones:[{tecla, texto}], yn}, segundo_plano).
//   · actividad → GET /api/actividad (what finished: termino / error / bloqueado
//                 / cuenta / limite, and rutina / correo / pagina of the agents).
//   · cuentas   → GET /api/cuentas + /api/cuentas/uso (usage windows).
(function (global) {
  'use strict';

  // One rule for how a terminal is named everywhere (shared/nombre-terminal.js).
  const NT = global.JarvisNombreTerminal
    || (typeof require === 'function' ? require('../../shared/nombre-terminal.js') : null);
  const _id = (s) => s;
  const _tr = (t) => (typeof t === 'function' ? t : _id);
  const MIN = 60, HORA = 3600, DIA = 86400;

  // ── Proyectos ──────────────────────────────────────────────────────
  /** Inicial del tile del proyecto (letra o dígito; '?' si no hay). */
  function inicial(nombre) {
    const m = String(nombre || '').match(/[\p{L}\p{N}]/u);
    return m ? m[0].toUpperCase() : '?';
  }

  /** "max" → "Max", "team_premium" → "Team premium"; '' without a plan. */
  function nombrePlan(plan) {
    const s = String(plan ?? '').trim().replace(/[_-]+/g, ' ');
    return s ? s[0].toUpperCase() + s.slice(1) : '';
  }

  // Prioridad del punto de estado: lo que te necesita gana a lo que trabaja.
  const _PESO_DOT = { err: 3, wait: 2, work: 1, '': 0 };
  const _DOT_MOTIVO = { espera: 'wait', bloqueado: 'err', error: 'err', limite: 'err' };

  /** Estado visible de la fila de un proyecto:
   *  {dot: 'wait'|'work'|'err'|'', sub: texto tras el nombre, subErr: bool}.
   *  `avisos` = lista de atencion.pendientes() de ESE proyecto (puede venir vacía). */
  function estadoFila(p, avisos, t) {
    const tr = _tr(t);
    let dot = '';
    let sinCuota = false;
    for (const a of (Array.isArray(avisos) ? avisos : [])) {
      const d = _DOT_MOTIVO[a && a.motivo] || '';
      if (a && a.motivo === 'limite') sinCuota = true;
      if (_PESO_DOT[d] > _PESO_DOT[dot]) dot = d;
    }
    const archivado = p && p.seccion === 'archived';
    if (!dot && p && !archivado && p.status && p.status !== 'idle') dot = 'work';
    if (sinCuota) return { dot, sub: tr('sin cuota'), subErr: true };
    return { dot, sub: (p && p.branch) || '', subErr: false };
  }

  // ── Tiempo relativo ────────────────────────────────────────────────
  /** «ahora», «hace 3 min», «hace 2 h», «ayer», «hace 4 d». ts/ahora en segundos. */
  function hace(ts, ahora, t) {
    const tr = _tr(t);
    const d = Math.max(0, (ahora || 0) - (ts || 0));
    if (d < 45) return tr('ahora');
    if (d < HORA) return tr('hace {n} min').replace('{n}', Math.max(1, Math.round(d / MIN)));
    if (d < DIA) return tr('hace {n} h').replace('{n}', Math.round(d / HORA));
    if (d < 2 * DIA) return tr('ayer');
    return tr('hace {n} d').replace('{n}', Math.floor(d / DIA));
  }

  // ── Agentes ────────────────────────────────────────────────────────
  /** Motivo de atención de un agente: 'espera'|'bloqueado'|'error'|'limite'|''. */
  function motivoDe(a) {
    if (!a) return '';
    if (a.atencion && a.atencion.motivo) return a.atencion.motivo;
    if (a.estado === 'esperando') return 'espera';
    return '';
  }

  /** State dot of a terminal row — ONE visual everywhere: 'work' (spinner) |
   *  'wait' (amber: needs you) | 'err' (red) | '' (idle: nothing). */
  function puntoTerminal(a) {
    const m = motivoDe(a);
    if (m) return m === 'espera' ? 'wait' : 'err';
    const e = a && a.estado;
    if (e === 'caido') return 'err';
    return e === 'trabajando' || e === 'arrancando' ? 'work' : '';
  }

  /** Marca de tiempo (segundos) del último cambio relevante del agente. */
  function finTs(a, ahora) {
    if (!a) return 0;
    if (a.atencion && a.atencion.ts) return Math.floor(a.atencion.ts);
    if (a.estado_hace_s != null && ahora) return Math.floor(ahora - a.estado_hace_s);
    return 0;
  }

  const _clave = (a) => String(a && a.id);
  /** ¿Lo descartaste de la Bandeja? Vuelve si su aviso cambió (otro ts/motivo). */
  function esVisto(a, vistos) {
    const v = vistos && vistos[_clave(a)];
    if (!v) return false;
    const ts = a.atencion && a.atencion.ts ? Math.floor(a.atencion.ts) : null;
    return v.motivo === motivoDe(a) && (ts == null || v.ts === ts);
  }
  /** Registro a guardar al descartar un aviso. */
  function marcaVisto(a) {
    return { motivo: motivoDe(a), ts: a.atencion && a.atencion.ts ? Math.floor(a.atencion.ts) : null };
  }

  const _URGENCIA = { limite: 4, error: 3, bloqueado: 3, espera: 2 };
  /** Agentes que te necesitan (todas los proyectos), más urgentes primero. */
  function bandeja(agentes, vistos, ahora) {
    return (Array.isArray(agentes) ? agentes : [])
      .filter((a) => motivoDe(a) && !a.segundo_plano && !esVisto(a, vistos))
      .sort((x, y) => (_URGENCIA[motivoDe(y)] - _URGENCIA[motivoDe(x)])
        || (finTs(y, ahora) - finTs(x, ahora)));
  }
  function contarAtencion(agentes, vistos) { return bandeja(agentes, vistos, 0).length; }

  /** An unnumbered menu (Claude Code's setup screens): the server sends its
   *  options as `mover:<n>` keys — moving the highlight, then Enter. */
  function _esMenuMover(pregunta) {
    const ops = (pregunta && Array.isArray(pregunta.opciones)) ? pregunta.opciones : [];
    return ops.some((o) => /^mover:/.test(String(o && o.tecla)));
  }
  /** Can the question be answered with free text? Not an unnumbered menu:
   *  text + Enter there selects whatever option is highlighted. */
  function aceptaTextoLibre(pregunta) { return !_esMenuMover(pregunta); }

  /** Botones de respuesta rápida para una pregunta (máx. 3; an unnumbered menu,
   *  whose buttons are the ONLY way to answer, offers up to 6). */
  function respuestasRapidas(pregunta) {
    if (!pregunta) return [];
    const ops = Array.isArray(pregunta.opciones) ? pregunta.opciones : [];
    if (ops.length) {
      return ops.slice(0, _esMenuMover(pregunta) ? 6 : 3).map((o) => ({
        tecla: String(o.tecla),
        texto: String(o.texto || o.tecla).replace(/\s*\((esc|enter)\)\s*$/i, ''),
      }));
    }
    if (pregunta.yn) return [{ tecla: 'y', texto: 'Sí' }, { tecla: 'n', texto: 'No' }];
    return [];
  }

  /** Línea de la Bandeja para un agente con un problema (no una pregunta). */
  function textoProblema(a, t) {
    const tr = _tr(t);
    const m = motivoDe(a);
    const det = (a && a.atencion && a.atencion.detalle) || (a && a.ultimo_evento && a.ultimo_evento.motivo) || '';
    if (m === 'limite') return tr('Se quedó sin cuota y no hay otra cuenta a la que rotar');
    if (m === 'error') return det ? tr('Terminó con error: {m}').replace('{m}', det) : tr('Terminó con error');
    if (m === 'bloqueado') return det ? tr('Se bloqueó: {m}').replace('{m}', det) : tr('Se bloqueó');
    if (m === 'espera') return tr('Espera tu respuesta');
    return '';
  }

  /** The state of a terminal in words (its row's tooltip). '' when idle. */
  function estadoEnPalabras(a, t) {
    const tr = _tr(t);
    const m = motivoDe(a);
    if (m === 'espera') {
      const q = a.pregunta && a.pregunta.pregunta;
      return q ? tr('Te pregunta: {m}').replace('{m}', q) : tr('Espera tu respuesta');
    }
    if (m) return textoProblema(a, t);
    if (a && a.estado === 'caido') return tr('El CLI se cerró');
    return puntoTerminal(a) === 'work' ? tr('Trabajando…') : '';
  }

  // ── Bandeja: lo que terminó ────────────────────────────────────────
  const _ACCION = { termino: 'terminó', error: 'terminó con error', bloqueado: 'se bloqueó', limite: 'se quedó sin cuota' };
  /** One history entry as a sentence: «Tests» «terminó» · «Escribir tests del
   *  carrito». `detalle` = what the agent said when closing, else what it was doing. */
  function fraseHistoria(it, t) {
    const x = it || {};
    const quien = x.nombre || '';
    if (_ACCION[x.tipo]) {
      const haciendo = NT ? NT.partes({ nombre: quien || '·', titulo: x.titulo, tarea: x.tarea }).detalle : (x.titulo || x.tarea || '');
      return { quien, accion: _tr(t)(_ACCION[x.tipo]), detalle: x.texto || haciendo, mal: x.tipo !== 'termino' };
    }
    if (x.tipo === 'cuenta') return { quien, accion: x.texto || '', detalle: '', mal: false };
    return { quien, accion: '', detalle: x.texto || '', mal: false };
  }

  /** What finished, by day and without repeats: [{dia, items: [{…entry, veces}]}].
   *  The same thing several times in a day is ONE line (its last time) with a count. */
  function historia(items, ahora, tzMin) {
    return porDia(items, ahora, tzMin).map((d) => {
      const vistos = new Map();
      const out = [];
      for (const it of d.items) {
        const f = fraseHistoria(it);
        const clave = [it.tipo, it.project_id, it.agente_id || '', f.quien, f.accion, f.detalle].join('\n');
        const previo = vistos.get(clave);
        if (previo) { previo.veces++; continue; }
        const fila = Object.assign({}, it, { veces: 1 });
        vistos.set(clave, fila);
        out.push(fila);
      }
      return { dia: d.dia, items: out };
    });
  }

  /** Agrupa por día: [{dia: 'hoy'|'ayer'|'YYYY-MM-DD', items}] (más nuevo primero).
   *  `ahora` en segundos, `tzMin` = minutos de offset local (Date#getTimezoneOffset). */
  function porDia(items, ahora, tzMin) {
    const off = (tzMin || 0) * 60;
    const diaDe = (ts) => Math.floor((ts - off) / DIA);
    const hoy = diaDe(ahora);
    const out = [];
    const lista = (Array.isArray(items) ? items : []).slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
    for (const it of lista) {
      const d = diaDe(it.ts || 0);
      let clave;
      if (d === hoy) clave = 'hoy';
      else if (d === hoy - 1) clave = 'ayer';
      else clave = new Date((d * DIA) * 1000).toISOString().slice(0, 10);
      const g = out[out.length - 1];
      if (g && g.dia === clave) g.items.push(it);
      else out.push({ dia: clave, items: [it] });
    }
    return out;
  }

  // ── Cuentas y uso (pie del sidebar) ────────────────────────────────
  /** La ventana que resume la cuenta en el anillo: la de 5 h si existe, si no
   *  la semanal general, si no la más usada. */
  function ventanaPrincipal(uso) {
    const vs = (uso && Array.isArray(uso.ventanas)) ? uso.ventanas.filter((v) => v && v.usado != null) : [];
    if (!vs.length) return null;
    return vs.find((v) => v.clave === '5h')
      || vs.find((v) => v.clave === 'semana' && !v.modelo)
      || vs.slice().sort((a, b) => b.usado - a.usado)[0];
  }

  /** Etiqueta corta de una ventana: «Sesión 5 h», «Semana», «Semana Opus», «Mes». */
  function etiquetaVentana(v, t) {
    const tr = _tr(t);
    if (!v) return '';
    let base;
    if (v.clave === '5h') base = tr('Sesión 5 h');
    else if (v.clave === 'semana') base = tr('Semana');
    else if (v.clave === 'mes') base = tr('Mes');
    else base = String(v.clave || '');
    return v.modelo ? `${base} ${v.modelo}` : base;
  }

  /** Cuentas a mostrar en el popover del pie: SOLO las de las IAs que usa el
   *  workspace actual (tipos de sus terminales), la activa de cada tipo. */
  function usoWorkspace(cuentas, usos, tiposEnUso) {
    const tipos = new Set((tiposEnUso || []).map((x) => String(x).toLowerCase()));
    const porId = (usos && typeof usos === 'object') ? usos : {};
    return (Array.isArray(cuentas) ? cuentas : [])
      .filter((c) => c && c.activa && tipos.has(String(c.tipo).toLowerCase()))
      .map((c) => ({ cuenta: c, uso: porId[c.id] || null }));
  }

  /** Lista plana de cuentas a partir de GET /api/cuentas ({clis:[{cuentas}]}). */
  function cuentasPlanas(estado) {
    const clis = (estado && Array.isArray(estado.clis)) ? estado.clis : [];
    return clis.flatMap((c) => (Array.isArray(c.cuentas) ? c.cuentas : []));
  }

  /** Texto del pie: «Personal · Max» (la cuenta activa de Claude o la primera
   *  activa; el plan si se conoce). */
  function resumenPie(cuentas, usos) {
    const activas = (Array.isArray(cuentas) ? cuentas : []).filter((c) => c && c.activa);
    const c = activas.find((x) => x.tipo === 'claude') || activas[0];
    if (!c) return null;
    const u = usos && usos[c.id];
    const plan = (u && u.plan) || '';
    return { cuenta: c, nombre: c.label || c.email || c.tipo, plan, uso: u || null };
  }

  // ── Shell redesign 2026-12: nested terminals, project hue, agent rows ──
  const TONOS = ['azul', 'turquesa', 'verde', 'ambar', 'naranja', 'rojo', 'marron'];
  /** Identity hue of a project tile by its position in the list (adjacent
   *  projects never share a hue). */
  function tonoProyecto(i) { return TONOS[((i | 0) % TONOS.length + TONOS.length) % TONOS.length]; }

  /** Live terminals of project `pid`, in creation order, as sidebar rows. The
   *  ones running in the background (services) are not listed: the top bar has them. */
  function terminalesDe(agentes, pid, t) {
    return (Array.isArray(agentes) ? agentes : [])
      .filter((a) => a && !a.segundo_plano && String(a.project_id) === String(pid))
      .sort((x, y) => Number(x.id) - Number(y.id))
      .map((a) => {
        const p = NT.partes({ nombre: a.nombre, titulo: a.titulo, tarea: a.tarea && a.tarea.texto });
        const punto = puntoTerminal(a);
        const que = punto === 'work' && p.detalle ? _tr(t)('Trabajando: {x}').replace('{x}', p.detalle)
          : (estadoEnPalabras(a, t) || p.detalle);
        return { id: a.id, tipo: a.tipo_ia, nombre: p.principal, detalle: p.detalle, punto,
          tip: [p.principal, que].filter(Boolean).join(' — ') };
      });
  }

  /** Persistent agents (bots) that need you: an approval card or action. */
  function botEspera(b) {
    return !!(b && !b.archivado && (b.aprobacion || (b.pendientes | 0) > 0 || (b.necesita | 0) > 0 || b.estado_vivo === 'esperando'));
  }
  function bandejaBots(bots) {
    return (Array.isArray(bots) ? bots : []).filter(botEspera);
  }

  /** Right side of an agent row: espera (needs you dot) | trabajando (spinner) |
   *  nuevo (unread count) | hora (last message time) | ''. */
  function ladoBot(b, hora) {
    if (botEspera(b)) return { tipo: 'espera', texto: '' };
    if (b && b.estado_vivo === 'trabajando') return { tipo: 'trabajando', texto: '' };
    const n = (b && b.no_leidos) | 0;
    if (n > 0) return { tipo: 'nuevo', texto: n > 9 ? '9+' : String(n) };
    return { tipo: hora ? 'hora' : '', texto: hora || '' };
  }

  /** Bots for the «Agentes» section: alive ones, needs-you first, then the most
   *  recently active. Archived ones are left out. */
  function ordenarBots(bots) {
    const ts = (b) => Date.parse((b.ultimo && b.ultimo.ts) || b.actualizado || '') || 0;
    return (Array.isArray(bots) ? bots : []).filter((b) => b && !b.archivado)
      .map((b, i) => ({ b, i }))
      .sort((x, y) => (Number(botEspera(y.b)) - Number(botEspera(x.b))) || (ts(y.b) - ts(x.b)) || (x.i - y.i))
      .map((x) => x.b);
  }

  /** Class of the 5 h usage ring: '' (< 80 %), 'medio' (≥ 80 %), 'alto' (100 %). */
  function claseAnillo(pct) {
    const p = Number(pct);
    if (!Number.isFinite(p)) return '';
    if (p >= 100) return 'alto';
    if (p >= 80) return 'medio';
    return '';
  }

  // ── Live levels from ONE poll ─────────────────────────────────────
  // GET /api/agentes (every 4 s, plus a debounced refresh on each WS agent
  // event) is the ONE level poll of the workspace: it already carries every
  // active terminal of every project with its live title, phase and pending
  // attention. Before, the shell ALSO polled /terminal-titles and
  // /projects/working every 3 s each for the same answer (40 req/min idle).
  /** {titulos: {tid: title|null} of project `pid`, trabajando: Set(tid) of `pid`,
   *  proyectos: Set(pid) with a working terminal, counts: {pid: n active},
   *  atencion: {pid: [{terminal_id, terminal_nombre, motivo, detalle, ts}]}}.
   *  Only REAL attention (core/atencion, it has a ts) — the server's synthetic
   *  «espera» (ts null) stays a Bandeja thing, as before. */
  function nivelesVivos(agentes, pid) {
    const titulos = {}, counts = {}, atencion = {};
    const trabajando = new Set(), proyectos = new Set();
    const k = String(pid);
    for (const a of (Array.isArray(agentes) ? agentes : [])) {
      if (!a || a.id == null) continue;
      const p = String(a.project_id);
      counts[p] = (counts[p] || 0) + 1;
      const trab = a.fase === 'trabajando';
      if (trab) proyectos.add(p);
      if (p === k) {
        titulos[a.id] = a.titulo || null;
        if (trab) trabajando.add(String(a.id));
      }
      const at = a.atencion;
      if (at && at.motivo && at.ts != null) {
        (atencion[p] = atencion[p] || []).push({
          terminal_id: a.id, terminal_nombre: a.nombre || '', motivo: at.motivo,
          detalle: at.detalle || '', ts: at.ts,
        });
      }
    }
    return { titulos, trabajando, proyectos, counts, atencion };
  }

  /** Working state = the poll OR a WS `agente_trabajando` edge not yet closed.
   *  agent_watch keeps a terminal «working» while it confirms the end (~4-8 s
   *  of quiet) but its phase already reads idle: without the edge the card's
   *  spinner would drop early and come back. `ws`: Map key → {noDesde} (set on
   *  the edge, deleted on agente_termino/espera); an edge the poll contradicts
   *  for longer than `graciaMs` is dropped (a lost end event can't stick).
   *  Mutates `ws`; returns the Set of working keys. */
  function fusionarTrabajo(ws, poll, ahora, graciaMs) {
    const on = new Set(poll || []);
    for (const [key, st] of ws) {
      if (on.has(key)) { st.noDesde = 0; continue; }
      if (!st.noDesde) st.noDesde = ahora;
      if (ahora - st.noDesde > graciaMs) { ws.delete(key); continue; }
      on.add(key);
    }
    return on;
  }

  const pure = {
    nivelesVivos, fusionarTrabajo,
    inicial, estadoFila, hace, motivoDe, finTs, esVisto, marcaVisto,
    bandeja, contarAtencion, respuestasRapidas, aceptaTextoLibre, textoProblema, estadoEnPalabras,
    fraseHistoria, historia, porDia,
    ventanaPrincipal, etiquetaVentana, usoWorkspace, cuentasPlanas, resumenPie, nombrePlan,
    TONOS, tonoProyecto, puntoTerminal, terminalesDe, botEspera, bandejaBots, ladoBot, ordenarBots, claseAnillo,
  };
  global.JarvisSidebarPure = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
})(typeof window !== 'undefined' ? window : globalThis);
