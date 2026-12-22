// JARVIS — the code editor, pure logic (Node-tested): syntax colours line by line,
// what Tab and Enter write, the bars of the margin, what changed between two texts.
(function (global) {
  'use strict';

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ── Colours ───────────────────────────────────────────────────────
  const CLAVES = new Set(('def class return import from as async await if elif else for while try except finally with lambda True False None self '
    + 'and or not in is const let var function of new this typeof export default public private static void int float string bool null true false '
    + 'struct enum interface type match case switch break continue yield raise throw pass del global nonlocal extends implements package func fn '
    + 'mut impl pub use namespace then fi do done echo local').split(' '));
  // language of /files/read → family of rules
  const FAMILIAS = {
    '#': 'python shell bash shellscript yaml toml ini dockerfile ruby r makefile properties perl elixir',
    css: 'css scss less', md: 'markdown', texto: 'plaintext text log csv', html: 'html xml svg vue',
  };
  const _FAM = Object.fromEntries(Object.entries(FAMILIAS).flatMap(([f, l]) => l.split(' ').map((x) => [x, f])));
  const familia = (lenguaje) => _FAM[lenguaje] || 'c';
  const _pal = (c) => c !== undefined && /[\w@$]/.test(c);

  /** One line → {html, estado}. `estado` is what is still open at its end (a block
   *  comment, a string of several lines): the next line starts with it. */
  function resaltar(linea, fam, estado = '') {
    let out = '', i = 0;
    const n = linea.length, s = linea;
    const span = (cl, txt) => { out += `<span class="c-${cl}">${esc(txt)}</span>`; };
    if (fam === 'texto') return { html: esc(s), estado: '' };
    if (fam === 'md') {
      if (/^\s*(```|~~~)/.test(s)) { span('com', s); return { html: out, estado: estado ? '' : '```' }; }
      if (estado) return { html: `<span class="c-str">${esc(s)}</span>`, estado };
      if (/^#{1,6}\s/.test(s)) { span('kw', s); return { html: out, estado: '' }; }
      return { html: esc(s).replace(/`[^`]+`/g, (m) => `<span class="c-str">${m}</span>`), estado: '' };
    }
    if (estado) {
      const fin = s.indexOf(estado), cl = estado === '*/' || estado === '-->' ? 'com' : 'str';
      if (fin < 0) { span(cl, s); return { html: s ? out : '', estado }; }
      span(cl, s.slice(0, fin + estado.length));
      i = fin + estado.length;
      estado = '';
    }
    const hastaCierre = (cl, abre, cierra) => {
      const fin = s.indexOf(cierra, i + abre.length);
      if (fin < 0) { span(cl, s.slice(i)); i = n; estado = cierra; } else { span(cl, s.slice(i, fin + cierra.length)); i = fin + cierra.length; }
    };
    while (i < n) {
      const c = s[i];
      if (fam === 'html') {
        if (s.startsWith('<!--', i)) { hastaCierre('com', '<!--', '-->'); continue; }
        const tag = /^<\/?[A-Za-z][\w:-]*|^\/?>/.exec(s.slice(i));
        if (tag) { span('kw', tag[0]); i += tag[0].length; continue; }
        const atr = /^[A-Za-z_:@][\w:.-]*(?==)/.exec(s.slice(i));
        if (atr && !_pal(s[i - 1])) { span('fn', atr[0]); i += atr[0].length; continue; }
        const cad = /^=("[^"]*"?|'[^']*'?)/.exec(s.slice(i));
        if (cad) { out += '='; span('str', cad[1]); i += cad[0].length; continue; }
        out += esc(c); i++; continue;
      }
      if (fam === '#') {
        if (c === '#' && (i === 0 || /[\s;(]/.test(s[i - 1]))) { span('com', s.slice(i)); break; }
        const tres = s.slice(i, i + 3);
        if (tres === '"""' || tres === "'''") { hastaCierre('str', tres, tres); continue; }
      } else {
        if (s.startsWith('/*', i)) { hastaCierre('com', '/*', '*/'); continue; }
        if (fam === 'c' && s.startsWith('//', i)) { span('com', s.slice(i)); break; }
      }
      if (c === '"' || c === "'" || (c === '`' && fam === 'c')) {
        let j = i + 1;
        while (j < n && s[j] !== c) j += s[j] === '\\' ? 2 : 1;
        if (c === '`' && j >= n) estado = '`';
        span('str', s.slice(i, j + 1));
        i = j + 1;
        continue;
      }
      if (/[0-9]/.test(c) && !_pal(s[i - 1])) {
        const num = /^[\da-fA-FxX._%]+/.exec(s.slice(i))[0];
        span('num', num); i += num.length; continue;
      }
      if (/[A-Za-z_$@]/.test(c)) {
        let j = i + 1;
        while (j < n && _pal(s[j])) j++;
        const w = s.slice(i, j);
        if (c === '@') span('dec', w); else if (CLAVES.has(w)) span('kw', w); else if (s[j] === '(') span('fn', w); else out += esc(w);
        i = j;
        continue;
      }
      if ('{}()[];:,.=+-*<>&|'.includes(c)) span('punc', c); else out += esc(c);
      i++;
    }
    return { html: out, estado };
  }

  // ── Margin ────────────────────────────────────────────────────────
  /** Ranges of /files/git-diff ([{start, end, type: add|mod|del}]) → {line: class}. */
  function marcasDe(tramos) {
    const m = {};
    for (const h of Array.isArray(tramos) ? tramos : []) {
      const a = Math.max(1, h.start | 0), b = Math.max(a, h.end | 0);
      if (h.type === 'del') m[a] = m[a] || 'del';
      else for (let l = a; l <= b; l++) m[l] = 'add';
    }
    return m;
  }

  // ── Writing ───────────────────────────────────────────────────────
  /** What this file indents with: a tab, or N spaces (the most common step). */
  function sangriaDe(texto) {
    let tabs = 0, previa = 0;
    const pasos = {};
    for (const l of String(texto).split('\n', 2000)) {
      if (!l.trim()) continue;
      const m = /^(\t+| *)/.exec(l)[0];
      if (m[0] === '\t') { tabs++; continue; }
      const d = Math.abs(m.length - previa);
      if (d === 2 || d === 4 || d === 8) pasos[d] = (pasos[d] || 0) + 1;
      previa = m.length;
    }
    const [mejor, veces] = Object.entries(pasos).sort((a, b) => b[1] - a[1])[0] || [2, 0];
    return tabs > veces ? '\t' : ' '.repeat(Number(mejor));
  }

  /** Enter: the text to insert, with the indentation of the line it leaves, one step
   *  more after an opening; and how far back the caret goes (between two braces). */
  function alEntrar(texto, pos, unidad) {
    const linea = texto.slice(texto.lastIndexOf('\n', pos - 1) + 1, pos);
    const base = /^[ \t]*/.exec(linea)[0], sigue = texto[pos];
    const abre = /[{([]\s*$/.exec(linea) || (/:\s*$/.test(linea) && /^\s*(def|class|if|elif|else|for|while|try|except|finally|with|async|case|match)\b/.test(linea));
    if (!abre) return { texto: '\n' + base, atras: 0 };
    const par = Array.isArray(abre) && { '{': '}', '(': ')', '[': ']' }[abre[0][0]] === sigue;
    return { texto: '\n' + base + unidad + (par ? '\n' + base : ''), atras: par ? base.length + 1 : 0 };
  }

  /** Tab over several lines, or Shift+Tab: which piece is replaced, by what, and the
   *  selection afterwards. null = nothing to do. */
  function sangrar(texto, ini, fin, unidad, menos) {
    const desde = texto.lastIndexOf('\n', ini - 1) + 1;
    const ultimo = fin > ini && texto[fin - 1] === '\n' ? fin - 1 : fin;
    let hasta = texto.indexOf('\n', ultimo);
    if (hasta < 0) hasta = texto.length;
    const antes = texto.slice(desde, hasta).split('\n');
    const quita = new RegExp(`^(\\t| {1,${unidad === '\t' ? 4 : unidad.length}})`);
    const ahora = antes.map((l) => (menos ? l.replace(quita, '') : l ? unidad + l : l));
    const nuevo = ahora.join('\n');
    if (nuevo === antes.join('\n')) return null;
    const primera = ahora[0].length - antes[0].length;
    return { desde, hasta, nuevo, ini: Math.max(desde, ini + primera), fin: Math.max(desde, fin + nuevo.length - (hasta - desde)) };
  }

  // ── What is different ─────────────────────────────────────────────
  /** Lines of `a` (on disk) against `b` (here): [{t: ' '|'-'|'+', s}] with `contexto`
   *  equal lines around each change and {t: '…'} where lines are skipped. */
  function diferencias(a, b, contexto = 3) {
    const A = String(a).split('\n'), B = String(b).split('\n');
    let p = 0, z = 0;
    while (p < A.length && p < B.length && A[p] === B[p]) p++;
    while (z < A.length - p && z < B.length - p && A[A.length - 1 - z] === B[B.length - 1 - z]) z++;
    const X = A.slice(p, A.length - z), Y = B.slice(p, B.length - z), medio = [];
    if (X.length * Y.length > 4e6) {        // too different to compare line by line
      medio.push(...X.map((s) => ({ t: '-', s })), ...Y.map((s) => ({ t: '+', s })));
    } else {
      const w = Y.length + 1, L = new Uint32Array((X.length + 1) * w);
      for (let i = X.length - 1; i >= 0; i--) for (let j = Y.length - 1; j >= 0; j--) {
        L[i * w + j] = X[i] === Y[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
      }
      let i = 0, j = 0;
      while (i < X.length || j < Y.length) {
        if (i < X.length && j < Y.length && X[i] === Y[j]) { medio.push({ t: ' ', s: X[i] }); i++; j++; }
        else if (i < X.length && (j >= Y.length || L[(i + 1) * w + j] >= L[i * w + j + 1])) medio.push({ t: '-', s: X[i++] });
        else medio.push({ t: '+', s: Y[j++] });
      }
    }
    if (!medio.length) return [];
    const todas = [...A.slice(0, p).map((s) => ({ t: ' ', s })), ...medio, ...A.slice(A.length - z).map((s) => ({ t: ' ', s }))];
    const cerca = new Uint8Array(todas.length);
    todas.forEach((l, i) => { if (l.t !== ' ') for (let k = Math.max(0, i - contexto); k <= Math.min(todas.length - 1, i + contexto); k++) cerca[k] = 1; });
    const out = [];
    todas.forEach((l, i) => { if (cerca[i]) out.push(l); else if (out.at(-1)?.t !== '…') out.push({ t: '…', s: '' }); });
    return out;
  }

  /** Where `path` ends up when `de` (a file or a folder) is now `a`; null = not affected. */
  function trasMover(path, de, a) {
    return path === de ? a : path.startsWith(de + '/') ? a + path.slice(de.length) : null;
  }

  const pure = { esc, familia, resaltar, marcasDe, sangriaDe, alEntrar, sangrar, diferencias, trasMover };
  global.JarvisEditorPure = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
})(typeof window !== 'undefined' ? window : globalThis);
