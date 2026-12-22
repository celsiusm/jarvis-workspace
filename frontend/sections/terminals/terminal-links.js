// JARVIS — the links of a terminal: web addresses, and `path:line`, which opens the file here on
// that line. A long path that the terminal cut in two rows is still one link. Pure part tested in Node.
(function (global) {
  'use strict';

  // Only known endings, or `x.com:3000` would look like a file.
  const RE_ARCHIVO_LINEA = /(?:^|[\s("'`\[{<])((?:\.\.?\/)?\/?[A-Za-z0-9_@][A-Za-z0-9_@./-]*\.(?:py|js|mjs|cjs|ts|tsx|jsx|css|scss|html?|jsonc?|md|markdown|ya?ml|toml|ini|cfg|conf|sh|bash|zsh|go|rs|java|kt|rb|php|cs|c|cc|cpp|h|hpp|swift|sql|vue|svelte|astro|lua|txt|env))(?::(\d+))(?::(\d+))?/g;

  /** Links of one logical line. `filas`: the text of its rows, each `cols` cells wide except the
   *  last; `y0`: buffer line (1-based) of the first. `range` in xterm's coordinates (1-based,
   *  end included). */
  function linksArchivo(filas, cols, y0) {
    const ancho = Math.max(1, cols | 0);
    const texto = (filas || []).map((f, i, a) => (i < a.length - 1 ? String(f || '').padEnd(ancho).slice(0, ancho) : String(f || ''))).join('');
    const celda = (off) => ({ x: (off % ancho) + 1, y: y0 + Math.floor(off / ancho) });
    const out = [];
    for (const m of texto.matchAll(RE_ARCHIVO_LINEA)) {
      const full = `${m[1]}:${m[2]}${m[3] ? `:${m[3]}` : ''}`, ini = m.index + m[0].length - full.length;
      if (ini >= 2 && texto.slice(ini - 2, ini) === '//') continue;      // a URL
      out.push({ ruta: m[1], texto: full, linea: parseInt(m[2], 10) || 1, col: m[3] ? parseInt(m[3], 10) : 1,
        range: { start: celda(ini), end: celda(ini + full.length - 1) } });
    }
    return out;
  }
  /** xterm asks row by row. */
  const tocaFila = (link, y) => link.range.start.y <= y && y <= link.range.end.y;

  const LOCALES = ['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]'];
  /** A link clicked in a terminal: only local servers open here (and never Jarvis
   *  itself); anything else goes to the person's own browser → null. */
  function linkAlPreview(uri, jarvisOrigin) {
    let u, j = null;
    try { u = new URL(String(uri)); } catch { return null; }
    if (!/^https?:$/.test(u.protocol) || !LOCALES.includes(u.hostname.toLowerCase())) return null;
    u.hostname = 'localhost';
    const puerto = (x) => x.port || (x.protocol === 'https:' ? '443' : '80');
    try { j = new URL(jarvisOrigin); } catch { /* unknown origin */ }
    return j && puerto(j) === puerto(u) ? null : u.toString();
  }

  /** A web address: the project's own server opens in the browser of the panel, the rest outside. */
  function abrir(uri) {
    const local = linkAlPreview(uri, location.origin);
    if (local && global.JarvisDock?.open && global.WebPreview) {
      global.WebPreview.init?.(document.getElementById('jw-pane-preview'));
      global.JarvisDock.open('preview');
      global.WebPreview.abrirLink(local);
    } else global.open(uri, '_blank', 'noopener,noreferrer');
  }
  /** After term.open(). (The ones a program marks as links by itself: `linkHandler`, terminal.js.) */
  function montar(term) {
    term.loadAddon(new global.WebLinksAddon.WebLinksAddon((_e, uri) => abrir(uri)));
    term.registerLinkProvider({
      provideLinks(y, callback) {
        const buf = term.buffer.active, filas = [];
        let y0 = y - 1;
        while (y0 > 0 && buf.getLine(y0)?.isWrapped) y0--;
        for (let k = y0, l; (l = buf.getLine(k)) && (k === y0 || l.isWrapped); k++) filas.push(l.translateToString(true));
        const links = linksArchivo(filas, term.cols, y0 + 1).filter((l) => tocaFila(l, y))
          .map((l) => ({ range: l.range, text: l.texto, activate: () => global.JarvisAbrirArchivo?.(l.ruta, l.linea, l.col) }));
        callback(links.length ? links : undefined);
      },
    });
  }

  const api = { linksArchivo, tocaFila, linkAlPreview, RE_ARCHIVO_LINEA, abrir, montar };
  global.TerminalLinks = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
