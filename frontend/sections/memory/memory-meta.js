'use strict';
// ─── Memoria: lógica pura ─────────────────────────────────────────────────────
// SIN DOM (UMD): categorías, estados, filtro de la lista, vecindario (links y
// backlinks), resumen de salud del linter, fechas relativas y el markdown mini.
// memory.js la consume; los tests corren en Node.

(function (root) {

  const _t = (s) => (root.JarvisI18n && root.JarvisI18n.t) ? root.JarvisI18n.t(s) : s;

  // Contadores no-cero del endpoint /memory/salud → [{k, n}] para el strip.
  // Incluye los chequeos de la capa de coherencia.
  function problemasSalud(salud) {
    if (!salud) return [];
    const out = [];
    const push = (k, n) => { if (n) out.push({ k: k, n: n }); };
    push('rotos', (salud.rotos || []).length);
    push('citas', (salud.citas_muertas || []).length);
    push('huerfanas', (salud.huerfanas || []).length);
    push('contrato', (salud.contrato || []).length);
    push('choques', (salud.choques || []).length);
    push('cuarentena', (salud.cuarentena || []).length);
    push('duplicados', (salud.duplicados || []).length);
    return out;
  }

  // ── Categorías ────────────────────────────────────────────────────────────
  // Each project has its OWN list: GET /api/projects/{id}/memory returns it as
  // `categorias` ([{id, nombre}] — a generic default, or the project's
  // .jarvis/categorias.json) and memory.js passes it to fijarCategorias().
  // CATEGORIAS (Jarvis's own boxes) is only the fallback for an older server
  // that doesn't send the field.
  const CATEGORIAS = [
    { id: 'terminales', nombre: 'Terminales & tmux' },
    { id: 'ui',         nombre: 'UI · Workspace' },
    { id: 'swarm',      nombre: 'Backend & Swarm' },
    { id: 'diseno',     nombre: 'Diseño & Craft' },
    { id: 'preview',    nombre: 'Web Preview' },
    { id: 'cuentas',    nombre: 'Cuentas & CLIs' },
    { id: 'voz',        nombre: 'Voz & Audio' },
    { id: 'desktop',    nombre: 'Desktop' },
    { id: 'entorno',    nombre: 'Entorno · WSL & Git' },
    { id: 'producto',   nombre: 'Producto & Roadmap' },
  ];
  const SIN_CAT = { id: 'sin-clasificar', nombre: 'Sin clasificar', neutra: true };

  let _activas = CATEGORIAS;
  /** The project's categories from the server; anything else → the fallback. */
  function fijarCategorias(lista) {
    const ok = Array.isArray(lista)
      ? lista.filter(c => c && typeof c.id === 'string' && c.id)
          .map(c => ({ id: c.id, nombre: String(c.nombre || c.id) }))
      : null;
    _activas = ok || CATEGORIAS;
    return _activas;
  }
  function categorias() { return _activas.slice(); }

  function categoria(id) {
    return _activas.find(c => c.id === id) || (id && id !== SIN_CAT.id
      ? { id: id, nombre: id, neutra: true } : SIN_CAT);
  }

  // Categorías presentes con su cantidad, en el orden canónico (las
  // desconocidas y sin-clasificar al final).
  function contarCategorias(memorias) {
    const n = {};
    for (const m of memorias || []) {
      const id = (m && m.categoria) || SIN_CAT.id;
      n[id] = (n[id] || 0) + 1;
    }
    const orden = _activas.map(c => c.id);
    return Object.keys(n)
      .sort((a, b) => {
        const ia = orden.indexOf(a), ib = orden.indexOf(b);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
      })
      .map(id => Object.assign({}, categoria(id), { n: n[id] }));
  }

  // Estado normalizado (lápida con tilde también vale).
  function estadoDe(m) {
    const e = String((m && m.estado) || 'vigente').toLowerCase().replace('á', 'a');
    return e || 'vigente';
  }
  const esLeccion = (m) => ((m && m.tags) || []).some(t => String(t).toLowerCase() === 'leccion');

  // Filtro de la lista.
  // f = { q, cats: [ids] (vacío = todas), estado: 'todas'|'vigente'|'obsoleta'
  //       |'lapida'|'archivo'|'leccion', slugs: [slugs] | null }
  function filtrar(memorias, f) {
    f = f || {};
    const q = String(f.q || '').trim().toLowerCase();
    const cats = f.cats && f.cats.length ? new Set(f.cats) : null;
    const slugs = f.slugs ? new Set(f.slugs) : null;
    const estado = f.estado || 'todas';
    return (memorias || []).filter(m => {
      if (cats && !cats.has(m.categoria || SIN_CAT.id)) return false;
      if (slugs && !slugs.has(m.slug)) return false;
      if (estado === 'leccion' && !esLeccion(m)) return false;
      if (estado !== 'todas' && estado !== 'leccion' && estadoDe(m) !== estado) return false;
      if (!q) return true;
      return [m.titulo, m.resumen, m.slug, m.autor].some(s => String(s || '').toLowerCase().includes(q))
        || (m.tags || []).some(t => String(t).toLowerCase().includes(q));
    });
  }

  // Cuántas memorias hay por estado (para los chips del filtro).
  function contarEstados(memorias) {
    const out = { todas: 0, vigente: 0, obsoleta: 0, lapida: 0, archivo: 0, leccion: 0 };
    for (const m of memorias || []) {
      out.todas++;
      const e = estadoDe(m);
      if (e in out) out[e]++;
      if (esLeccion(m)) out.leccion++;
    }
    return out;
  }

  // Vecindario de una memoria: a quién enlaza, quién la cita y qué links
  // apuntan a memorias que no existen (todavía).
  function conexiones(slug, edges, memorias) {
    const salientes = [], entrantes = [];
    for (const e of edges || []) {
      if (e.from === slug && !salientes.includes(e.to)) salientes.push(e.to);
      if (e.to === slug && !entrantes.includes(e.from)) entrantes.push(e.from);
    }
    const existe = new Set((memorias || []).map(m => m.slug));
    const propia = (memorias || []).find(m => m.slug === slug);
    const rotos = ((propia && propia.links) || []).filter(l => l !== slug && !existe.has(l));
    return { salientes, entrantes, rotos };
  }

  // slug → [tipos de problema] desde /memory/salud (para marcar las filas).
  function marcasSalud(salud) {
    const out = {};
    if (!salud) return out;
    const add = (slug, k) => {
      if (!slug) return;
      const arr = out[slug] || (out[slug] = []);
      if (!arr.includes(k)) arr.push(k);
    };
    for (const x of salud.rotos || []) add(x.slug, 'rotos');
    for (const x of salud.citas_muertas || []) add(x.slug, 'citas');
    for (const s of salud.huerfanas || []) add(typeof s === 'string' ? s : s.slug, 'huerfanas');
    for (const x of salud.contrato || []) add(x.slug, 'contrato');
    for (const x of salud.choques || []) { add(x.a, 'choques'); add(x.b, 'choques'); }
    for (const s of salud.cuarentena || []) add(typeof s === 'string' ? s : s.slug, 'cuarentena');
    for (const x of salud.duplicados || []) { add(x.a, 'duplicados'); add(x.b, 'duplicados'); }
    return out;
  }

  // Slugs afectados por UN tipo de problema (el chip de salud filtra la lista).
  function slugsDe(salud, k) {
    const m = marcasSalud(salud);
    return Object.keys(m).filter(s => m[s].includes(k)).sort();
  }

  // Kinds that INFORM but are not a problem: an orphan (no [[link]] in or out)
  // is the normal shape of a note — the protocol asks for ONE short note, never
  // for links. Their chip still filters the list; they don't dent the score
  // nor paint a warning dot on the row.
  const INFORMATIVOS = new Set(['huerfanas']);
  const esProblema = (k) => !INFORMATIVOS.has(k);

  // Pulso de salud: % de memorias sin ningún problema del linter.
  function puntajeSalud(salud, total) {
    if (!total) return null;
    const marcas = marcasSalud(salud);
    const conProblemas = Object.keys(marcas).filter(s => marcas[s].some(esProblema)).length;
    const sanas = Math.max(0, total - conProblemas);
    return { pct: Math.round(sanas / total * 100), sanas: sanas, conProblemas: conProblemas };
  }

  // "2026-07-09" (o ISO) → "hoy" / "ayer" / "hace 3 d" / "hace 2 sem" / …
  function fechaRelativa(fecha, ahora) {
    if (!fecha) return '';
    const d = new Date(String(fecha).length === 10 ? fecha + 'T12:00:00' : fecha);
    if (isNaN(d)) return String(fecha);
    const hoy = ahora ? new Date(ahora) : new Date();
    const a = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    const b = Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
    const dias = Math.round((b - a) / 86400000);
    if (dias <= 0) return _t('hoy');
    if (dias === 1) return _t('ayer');
    if (dias < 14) return _t('hace {n} d').replace('{n}', dias);
    if (dias < 60) return _t('hace {n} sem').replace('{n}', Math.round(dias / 7));
    if (dias < 365) return _t('hace {n} mes').replace('{n}', Math.round(dias / 30));
    return _t('hace {n} a').replace('{n}', Math.round(dias / 365));
  }

  // ── Markdown mini (puro): escapa PRIMERO, después marca. ──────────────────
  // Soporta: #/##/###, listas (-, *, 1.), > cita, ``` bloques, `código`,
  // **negrita**, *itálica*, [texto](http…), --- y [[wikilinks]] (botón con
  // data-link; opts.wikiIcon = HTML del ícono que lo acompaña).
  function escHTML(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function _inline(txt, opts) {
    const code = [];
    let h = escHTML(txt).replace(/`([^`\n]+)`/g, (_, c) => { code.push(c); return '\u0000' + (code.length - 1) + '\u0000'; });
    h = h.replace(/\[\[([^\]\n]+)\]\]/g, (_, t) =>
      `<button type="button" class="mem-wikilink" data-link="${t}">${opts.wikiIcon || ''}<span>${t}</span></button>`);
    h = h.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    h = h.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
    h = h.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>');
    h = h.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${code[+i]}</code>`);
    return h;
  }

  function markdown(src, opts) {
    opts = opts || {};
    const lineas = String(src == null ? '' : src).replace(/\r\n?/g, '\n')
      .replace(/^---\n[\s\S]*?\n---\s*/, '').split('\n');
    const out = [];
    let para = [], lista = null, cita = [];
    const cerrarPara = () => { if (para.length) { out.push(`<p>${para.map(l => _inline(l, opts)).join('<br>')}</p>`); para = []; } };
    const cerrarLista = () => { if (lista) { out.push(`<${lista.tag}>${lista.items.map(i => `<li>${_inline(i, opts)}</li>`).join('')}</${lista.tag}>`); lista = null; } };
    const cerrarCita = () => { if (cita.length) { out.push(`<blockquote>${cita.map(l => _inline(l, opts)).join('<br>')}</blockquote>`); cita = []; } };
    const cerrar = () => { cerrarPara(); cerrarLista(); cerrarCita(); };
    for (let i = 0; i < lineas.length; i++) {
      const l = lineas[i];
      const fence = l.match(/^\s*```\s*([\w+-]*)\s*$/);
      if (fence) {
        cerrar();
        const buf = [];
        i++;
        while (i < lineas.length && !/^\s*```\s*$/.test(lineas[i])) buf.push(lineas[i++]);
        out.push(`<pre${fence[1] ? ` data-lang="${escHTML(fence[1])}"` : ''}><code>${escHTML(buf.join('\n'))}</code></pre>`);
        continue;
      }
      let m;
      if (!l.trim()) { cerrar(); continue; }
      if ((m = l.match(/^(#{1,4})\s+(.+)$/))) {
        cerrar();
        const n = Math.min(m[1].length, 3);
        out.push(`<h${n}>${_inline(m[2], opts)}</h${n}>`);
        continue;
      }
      if (/^\s*(---|\*\*\*)\s*$/.test(l)) { cerrar(); out.push('<hr>'); continue; }
      if ((m = l.match(/^\s*>\s?(.*)$/))) { cerrarPara(); cerrarLista(); cita.push(m[1]); continue; }
      if ((m = l.match(/^\s*([-*]|\d+[.)])\s+(.+)$/))) {
        cerrarPara(); cerrarCita();
        const tag = /\d/.test(m[1]) ? 'ol' : 'ul';
        if (lista && lista.tag !== tag) cerrarLista();
        if (!lista) lista = { tag: tag, items: [] };
        lista.items.push(m[2]);
        continue;
      }
      if (lista && /^\s{2,}\S/.test(l)) { lista.items[lista.items.length - 1] += ' ' + l.trim(); continue; }
      cerrarLista(); cerrarCita();
      para.push(l);
    }
    cerrar();
    return out.join('');
  }

  // Texto de un [[wikilink]] → slug (mismo criterio que _slugify del router:
  // sin acentos, minúsculas, todo lo no alfanumérico = guión).
  function slugDeLink(t) {
    const s = String(t || '').normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return s.slice(0, 64) || 'memoria';
  }

  const api = { problemasSalud, slugDeLink, CATEGORIAS, categorias, fijarCategorias, categoria, contarCategorias, estadoDe, esLeccion,
    filtrar, contarEstados, conexiones, marcasSalud, slugsDe, puntajeSalud, esProblema, fechaRelativa, escHTML, markdown };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JarvisMemoryMeta = api;

}(typeof self !== 'undefined' ? self : this));
