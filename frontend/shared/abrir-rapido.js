// JARVIS — files of the project by name (pure): what the palette ranks for «/…» and
// Ctrl+Shift+P (shell/paleta.js), and how a path from a terminal link, Review or an
// agent becomes one the editor can open (JarvisAbrirArchivo in shell/workspace.js).
(function (global) {
  'use strict';

  /** Ruta relativa al proyecto, o null si es absoluta y cae FUERA de `raiz`. Puro. */
  function normalizarRuta(ruta, raiz) {
    let p = String(ruta || '').trim().replace(/^file:\/\//, '');
    if (!p) return null;
    const base = String(raiz || '').replace(/\/+$/, '');
    if (p.startsWith('/')) {
      if (base && (p === base || p.startsWith(base + '/'))) p = p.slice(base.length + 1);
      else return null;
    }
    p = p.replace(/^(\.\/)+/, '').replace(/^\/+/, '');
    return p || null;
  }

  /** Árbol de /files/tree → [{name, path}] de los ARCHIVOS. Puro. */
  function aplanar(nodos) {
    const out = [];
    (function walk(ns) {
      for (const n of ns || []) {
        if (n.type === 'file') out.push({ name: n.name, path: n.path });
        else if (n.children) walk(n.children);
      }
    })(nodos);
    return out;
  }

  /** Subsecuencia difusa: null si no matchea; score menor = mejor. Premia
   *  contigüidad, inicio de palabra (tras / _ - .) y match temprano. Puro. */
  function fuzzy(q, texto) {
    if (!q) return { score: 0, posiciones: [] };
    const lt = String(texto).toLowerCase(), lq = String(q).toLowerCase();
    const posiciones = [];
    let ti = 0, score = 0, prev = -2;
    for (let qi = 0; qi < lq.length; qi++) {
      const found = lt.indexOf(lq[qi], ti);
      if (found === -1) return null;
      score += found === prev + 1 ? 1 : (found - prev) + 5;
      const antes = found > 0 ? lt[found - 1] : '/';
      if (antes === '/' || antes === '_' || antes === '-' || antes === '.') score -= 3;
      posiciones.push(found);
      prev = found;
      ti = found + 1;
    }
    return { score: score + posiciones[0], posiciones };
  }

  /** Los mejores `max` archivos para la consulta; los de carpetas ocultas (.jarvis,
   *  .github…) van al final. Puro. */
  function filtrar(q, archivos, max = 200) {
    const res = [];
    for (const a of archivos || []) {
      const m = fuzzy(q, a.path);
      if (m) res.push({ ...a, score: m.score + (/(^|\/)\./.test(a.path) ? 200 : 0), posiciones: m.posiciones });
    }
    res.sort((x, y) => x.score - y.score || x.path.length - y.path.length);
    return res.slice(0, max);
  }

  const pure = { normalizarRuta, aplanar, fuzzy, filtrar };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  else global.JarvisAbrirRapido = pure;
})(typeof window !== 'undefined' ? window : globalThis);
