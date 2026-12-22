// JARVIS — pure logic of the list on the left (no DOM): which rows it has and what each
// says, who climbs when it starts working, when it folds, and the account at its foot.
// Texts come out in Spanish and go through the `t` passed in (JarvisI18n.t).
(function (global) {
  'use strict';

  const NT = global.JarvisNombreTerminal
    || (typeof require === 'function' ? require('../../shared/nombre-terminal.js') : null);
  const _tr = (t) => (typeof t === 'function' ? t : (s) => s);
  const _lista = (x) => (Array.isArray(x) ? x : []);
  const _igual = (a, b) => String(a) === String(b);

  /** The letter a project or an account goes by when only a square fits. */
  function inicial(nombre) {
    const m = String(nombre || '').match(/[\p{L}\p{N}]/u);
    return m ? m[0].toUpperCase() : '?';
  }

  // ── Rows ───────────────────────────────────────────────────────────
  /** Terminals of project `pid`: the ones on screen in the order of the grid (`orden`, ids),
   *  then the hidden ones. Commands run by «Ejecutar» are not places to go. */
  function terminalesDe(filas, pid, orden, t) {
    const pos = new Map(_lista(orden).map((id, i) => [String(id), i]));
    const lugar = (f) => (pos.has(String(f.id)) ? pos.get(String(f.id)) : 1e6 + Number(f.id));
    return _lista(filas).filter((f) => f && !f.servicio && _igual(f.project_id, pid))
      .sort((a, b) => (Number(!!a.segundo_plano) - Number(!!b.segundo_plano)) || (lugar(a) - lugar(b)))
      .map((f) => {
        const p = NT.partes({ nombre: f.nombre, titulo: f.titulo, tarea: f.tarea && f.tarea.texto });
        const que = f.porque || (f.cerrada ? _tr(t)('Su programa se cerró') : p.detalle);
        return { clave: `t${f.id}`, tipo: 'terminal', id: f.id, pid: f.project_id, cli: f.tipo_ia, nombre: p.principal,
          marca: f.marca || '', oculta: !!f.segundo_plano,
          tip: [p.principal, que].filter(Boolean).join('\n') };
      });
  }

  /** The projects and, under the open one, its terminals. `marcaDe(pid)` = what the
   *  terminals of a project say together (JarvisEstados.deProyecto); it goes on the row only
   *  when they aren't listed below. An archived project that is open is always in sight. */
  function filas(o) {
    const out = [];
    const proyectos = _lista(o.proyectos);
    let n = 0;
    const agregar = (p) => {
      const abierto = _igual(p.id, o.abierto);
      const terminales = abierto ? terminalesDe(o.terminales, p.id, o.orden, o.t) : [];
      const m = terminales.length ? { marca: '', tid: null, porque: '' } : o.marcaDe(p.id);
      const archivado = p.seccion === 'archived';
      if (!archivado) n++;
      out.push({ clave: `p${p.id}`, tipo: 'proyecto', id: p.id, nombre: p.nombre, seccion: p.seccion || 'active', abierto, archivado,
        marca: m.marca, tid: m.tid, numero: !archivado && n <= 9 ? n : 0,
        tip: [p.nombre, m.porque || o.ruta?.(p) || ''].filter(Boolean).join('\n') });
      out.push(...terminales);
    };
    proyectos.filter((p) => p.seccion !== 'archived').forEach(agregar);
    const archivados = proyectos.filter((p) => p.seccion === 'archived');
    if (archivados.length) {
      out.push({ clave: 'archivados', tipo: 'archivados', abiertos: !!o.verArchivados });
      archivados.filter((p) => o.verArchivados || _igual(p.id, o.abierto)).forEach(agregar);
    }
    return out;
  }

  // ── A project that starts working climbs over the quiet ones above it ──
  /** New order of the ids of a section, or null if nothing moves. Whoever was passed while
   *  quiet keeps a claim (`reclamos`: id → who passed it) and takes its place back the next
   *  time it works. `trabaja(id)`. Returns {ids, reclamos}. */
  function subir(ids, pid, trabaja, reclamos) {
    const lista = _lista(ids).map(String), k = String(pid), i = lista.indexOf(k);
    if (i <= 0) return null;
    const r = Object.assign({}, reclamos);
    let destino = Math.min(i, ..._lista(r[k]).map((x) => lista.indexOf(String(x))).filter((j) => j >= 0));
    while (destino > 0 && !trabaja(lista[destino - 1])) destino--;
    delete r[k];
    if (destino === i) return null;
    for (const quieto of lista.slice(destino, i)) if (!trabaja(quieto)) r[quieto] = [...new Set([..._lista(r[quieto]), k])];
    lista.splice(i, 1);
    lista.splice(destino, 0, k);
    return { ids: lista, reclamos: r };
  }

  // ── Width ──────────────────────────────────────────────────────────
  const ANCHO_LISTA = 248, ANCHO_PLEGADA = 44, ANCHO_ANGOSTO = 720, CENTRO_MINIMO = 700, ANCHO_PANEL = 400;
  /** Does it have to fold by itself? In a window that is too narrow, or when the panel is
   *  open and the terminals would get less than they need. `amplio`: a file or a page is
   *  open in the panel, which then takes half of the room. All in CSS px. */
  function debePlegarse({ ancho, panel, amplio, anchoPanel }) {
    if (!Number.isFinite(ancho)) return false;
    if (ancho < ANCHO_ANGOSTO) return true;
    if (!panel) return false;
    const sitio = ancho - ANCHO_LISTA;
    return (amplio ? sitio / 2 : sitio - (anchoPanel || ANCHO_PANEL)) < CENTRO_MINIMO;
  }

  // ── Account at the foot ────────────────────────────────────────────
  /** "max" → "Max", "team_premium" → "Team premium"; '' without a plan. */
  function nombrePlan(plan) {
    const s = String(plan ?? '').trim().replace(/[_-]+/g, ' ');
    return s ? s[0].toUpperCase() + s.slice(1) : '';
  }
  /** The window that sums an account up: the 5 h one, else the general week, else the most used. */
  function ventanaPrincipal(uso) {
    const vs = _lista(uso && uso.ventanas).filter((v) => v && v.usado != null);
    if (!vs.length) return null;
    return vs.find((v) => v.clave === '5h') || vs.find((v) => v.clave === 'semana' && !v.modelo)
      || vs.slice().sort((a, b) => b.usado - a.usado)[0];
  }
  /** «Sesión 5 h», «Semana», «Semana Opus», «Mes». */
  function etiquetaVentana(v, t) {
    if (!v) return '';
    const base = { '5h': 'Sesión 5 h', semana: 'Semana', mes: 'Mes' }[v.clave];
    const s = base ? _tr(t)(base) : String(v.clave || '');
    return v.modelo ? `${s} ${v.modelo}` : s;
  }
  /** The active account of each AI this project uses, with its usage. */
  function usoWorkspace(cuentas, usos, tiposEnUso) {
    const tipos = new Set(_lista(tiposEnUso).map((x) => String(x).toLowerCase()));
    const porId = (usos && typeof usos === 'object') ? usos : {};
    return _lista(cuentas).filter((c) => c && c.activa && tipos.has(String(c.tipo).toLowerCase()))
      .map((c) => ({ cuenta: c, uso: porId[c.id] || null }));
  }
  /** GET /api/cuentas ({clis: [{cuentas}]}) → flat list. */
  function cuentasPlanas(estado) {
    return _lista(estado && estado.clis).flatMap((c) => _lista(c.cuentas));
  }
  /** The account at the foot: Claude's active one, else the first active. */
  function resumenPie(cuentas, usos) {
    const activas = _lista(cuentas).filter((c) => c && c.activa);
    const c = activas.find((x) => x.tipo === 'claude') || activas[0];
    if (!c) return null;
    const u = usos && usos[c.id];
    return { cuenta: c, nombre: c.label || c.email || c.tipo, plan: (u && u.plan) || '', uso: u || null };
  }
  /** '' (< 80 %), 'medio' (≥ 80 %), 'alto' (100 %). */
  function claseUso(pct) {
    const p = Number(pct);
    return p >= 100 ? 'alto' : p >= 80 ? 'medio' : '';
  }

  const pure = { inicial, terminalesDe, filas, subir, debePlegarse, ANCHO_LISTA, ANCHO_PLEGADA, ANCHO_ANGOSTO,
    nombrePlan, ventanaPrincipal, etiquetaVentana, usoWorkspace, cuentasPlanas, resumenPie, claseUso };
  global.JarvisSidebarPure = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
})(typeof window !== 'undefined' ? window : globalThis);
