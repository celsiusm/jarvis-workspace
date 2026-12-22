// JARVIS — «Cambios», pure logic (Node-tested): a unified diff as numbered lines, and
// who gets the comments left on them.
(function (global) {
  'use strict';

  /** Unified diff of ONE file → [{cab, filas: [{t: '+'|'-'|' ', v, n, s}]}] with the
   *  old (v) and new (n) line numbers; null where the line doesn't exist on that side. */
  function parsearDiff(texto) {
    const tramos = [];
    let h = null, v = 0, n = 0;
    for (const l of String(texto || '').split('\n')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(l);
      if (m) { v = +m[1]; n = +m[2]; h = { cab: m[3], filas: [] }; tramos.push(h); continue; }
      if (!h) continue;                                   // the file's header
      const t = l[0], s = l.slice(1).replace(/\r$/, '');
      if (t === '+') h.filas.push({ t, v: null, n: n++, s });
      else if (t === '-') h.filas.push({ t, v: v++, n: null, s });
      else if (t === ' ') h.filas.push({ t, v: v++, n: n++, s });
    }
    return tramos;
  }

  /** {path: terminal id} from the groups of GET /review. */
  function autores(grupos) {
    const a = {};
    for (const g of grupos || []) if (g.terminal_id != null) for (const f of g.archivos) a[f.path] = g.terminal_id;
    return a;
  }

  /** Comments split by the agent that wrote each file: {porAutor: Map(tid → notes), huerfanas}. */
  function repartir(notas, autorDe) {
    const porAutor = new Map(), huerfanas = [];
    for (const x of notas || []) {
      const t = autorDe[x.path];
      if (t == null) huerfanas.push(x);
      else porAutor.set(t, [...(porAutor.get(t) || []), x]);
    }
    return { porAutor, huerfanas };
  }

  /** A path as {archivo, carpeta} (a new folder keeps its slash). */
  function partirRuta(p) {
    const s = String(p || ''), sin = s.replace(/\/$/, ''), i = sin.lastIndexOf('/') + 1;
    return { archivo: s.slice(i), carpeta: s.slice(0, Math.max(0, i - 1)) };
  }

  const pure = { parsearDiff, autores, repartir, partirRuta };
  global.JarvisReviewPure = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
})(typeof window !== 'undefined' ? window : globalThis);
