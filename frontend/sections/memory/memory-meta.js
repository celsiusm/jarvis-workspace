'use strict';
/* JARVIS — Project memory: pure logic (no DOM; Node tests). What a person sees of a note:
   a title, one line, who wrote it and when. The frontmatter, categories and states are
   the agents' business (plotspace/routers/memory.py); the editor never shows them. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JarvisMemoryMeta = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const id = (s) => s;
  const plano = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const estadoDe = (m) => plano(m && m.estado) || 'vigente';
  /** Still true? Retired notes stay readable, at the end and dimmed. */
  const vigente = (m) => estadoDe(m) === 'vigente';

  /** The list: notes with every word of `q` (accent-insensitive), the ones that still
   *  hold first, newest first. */
  function lista(memorias, q) {
    const palabras = plano(q).split(/\s+/).filter(Boolean);
    const fecha = (m) => m.actualizado || m.creado || '';
    return (memorias || [])
      .filter((m) => { const t = plano([m.titulo, m.resumen, m.slug, (m.tags || []).join(' ')].join(' ')); return palabras.every((p) => t.includes(p)); })
      .sort((a, b) => (vigente(b) - vigente(a)) || fecha(b).localeCompare(fecha(a)) || a.titulo.localeCompare(b.titulo));
  }

  /** Why a note is dimmed, in words ('' = it holds). */
  function nota(m, t = id) {
    const e = estadoDe(m);
    return e === 'vigente' ? '' : t(e === 'lapida' ? 'Se descartó: no volver a hacerlo' : 'Ya no se usa');
  }

  /** Who wrote it, for a person. */
  function autor(m, t = id) {
    const a = String((m && m.autor) || '').trim();
    if (!a) return '';
    if (a === 'usuario') return t('la escribiste vos');
    if (a === 'scan-automatico') return t('la escribió Jarvis');
    return t('la escribió {x}').replace('{x}', a);
  }

  /** The notes it points to and the ones that point to it, without repeats. */
  function relacionadas(slug, edges, memorias) {
    const out = [];
    for (const e of edges || []) {
      const otro = e.from === slug ? e.to : e.to === slug ? e.from : null;
      if (otro && otro !== slug && !out.includes(otro) && (memorias || []).some((m) => m.slug === otro)) out.push(otro);
    }
    return out;
  }

  // A note on disk = frontmatter + body. The editor handles a title and a body.
  const FRONT = /^---\s*\n([\s\S]*?)\n---\s*\n?/;
  /** Note source → {front (without its title line), titulo, cuerpo}. */
  function partir(src) {
    const s = String(src == null ? '' : src).replace(/\r\n?/g, '\n');
    const m = FRONT.exec(s);
    if (!m) return { front: null, titulo: '', cuerpo: s };
    const lineas = m[1].split('\n');
    const i = lineas.findIndex((l) => /^\s*titulo\s*:/i.test(l));
    const titulo = i < 0 ? '' : lineas[i].replace(/^[^:]*:/, '').trim().replace(/^(["'])(.*)\1$/, '$2');
    return { front: lineas.filter((_, k) => k !== i).join('\n'), titulo, cuerpo: s.slice(m[0].length).replace(/^\n+/, '') };
  }
  /** …and back, keeping every other field of its frontmatter. */
  function armar(front, titulo, cuerpo) {
    const t = String(titulo || '').replace(/\s+/g, ' ').trim();
    const c = String(cuerpo || '').trim() + '\n';
    if (front === null && !t) return c;
    return `---\ntitulo: ${t}\n${front ? front + '\n' : ''}---\n\n${c}`;
  }

  /** «2026-07-09» → «hoy», «ayer», «hace 3 d», «hace 2 sem»… */
  function fechaRelativa(fecha, ahora, t = id) {
    if (!fecha) return '';
    const d = new Date(String(fecha).length === 10 ? fecha + 'T12:00:00' : fecha);
    if (isNaN(d)) return String(fecha);
    const hoy = ahora ? new Date(ahora) : new Date();
    const dia = (x) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
    const dias = Math.round((dia(hoy) - dia(d)) / 86400000);
    if (dias <= 0) return t('hoy');
    if (dias === 1) return t('ayer');
    const [tpl, n] = dias < 14 ? ['hace {n} d', dias] : dias < 60 ? ['hace {n} sem', Math.round(dias / 7)]
      : dias < 365 ? ['hace {n} mes', Math.round(dias / 30)] : ['hace {n} a', Math.round(dias / 365)];
    return t(tpl).replace('{n}', n);
  }

  /** Text of a [[link]] → slug (same rule as _slugify in the router). */
  function slugDeLink(t) {
    return plano(String(t || '').normalize('NFKD')).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'memoria';
  }

  return { vigente, lista, nota, autor, relacionadas, partir, armar, fechaRelativa, slugDeLink };
});
