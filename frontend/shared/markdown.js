'use strict';
/* JARVIS — a small, safe Markdown → HTML (pure; Node tests). One renderer for the texts
   written by agents: the Jarvis chat and the project memory. It ESCAPES FIRST and marks
   up after, so nothing in the text can become a tag; links are only http(s).
   Supported: # headings, lists (-, *, 1.), > quotes, ``` blocks, `code`, **bold**,
   *italics* / _italics_, [text](https://…), bare URLs, --- and, with opts.nota, the
   memory's [[links]]: opts.nota(texto) → HTML for one. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JarvisMarkdown = api;
})(typeof self !== 'undefined' ? self : this, function () {
  function escapar(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  const A = (url, txt) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${txt}</a>`;

  function linea(txt, opts) {
    // Pieces already in their final form wait outside the text: nothing marks them up twice.
    const listo = [];
    const guardar = (h) => { listo.push(h); return `\u0000${listo.length - 1}\u0000`; };
    let h = escapar(String(txt).replace(/\u0000/g, '')).replace(/`([^`\n]+)`/g, (_, c) => guardar(`<code>${c}</code>`));
    if (opts && opts.nota) h = h.replace(/\[\[([^\]\n]+)\]\]/g, (_, t) => guardar(opts.nota(t)));
    h = h.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, t, url) => guardar(A(url, t)));
    h = h.replace(/(^|[\s(])(https?:\/\/[^\s<]+?)(?=[.,;:!?)]*(?:\s|$))/g, (_, a, url) => a + guardar(A(url, url)));
    h = h.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
    h = h.replace(/(^|[\s(¿¡«])([*_])([^*_\s](?:[^*_\n]*[^*_\s])?)\2(?=[\s).,;:!?»]|$)/g, '$1<i>$3</i>');
    for (let i = 0; i < 3 && h.includes('\u0000'); i++) h = h.replace(/\u0000(\d+)\u0000/g, (_, n) => listo[+n]);
    return h;
  }

  function html(src, opts) {
    const lineas = String(src == null ? '' : src).replace(/\r\n?/g, '\n').split('\n');
    const L = (l) => linea(l, opts);
    const out = [];
    let para = [], lista = null, cita = [];
    const cerrar = () => {
      if (para.length) { out.push(`<p>${para.map(L).join('<br>')}</p>`); para = []; }
      if (lista) { out.push(`<${lista.tag}${lista.desde > 1 ? ` start="${lista.desde}"` : ''}>${lista.items.map((i) => `<li>${L(i)}</li>`).join('')}</${lista.tag}>`); lista = null; }
      if (cita.length) { out.push(`<blockquote>${cita.map(L).join('<br>')}</blockquote>`); cita = []; }
    };
    for (let i = 0; i < lineas.length; i++) {
      const l = lineas[i];
      let m;
      if (/^\s*```/.test(l)) {              // an unclosed block (still streaming) runs to the end
        cerrar();
        const buf = [];
        while (++i < lineas.length && !/^\s*```\s*$/.test(lineas[i])) buf.push(lineas[i]);
        out.push(`<pre><code>${escapar(buf.join('\n'))}</code></pre>`);
      } else if (!l.trim()) {
        // a blank line between two items of the same list doesn't split it
        const sig = lineas[i + 1] || '';
        if (!(lista && (lista.tag === 'ol' ? /^\s*\d+[.)]\s+\S/ : /^\s*[-*•]\s+\S/).test(sig))) cerrar();
      } else if ((m = l.match(/^\s*(#{1,6})\s+(.+?)\s*#*$/))) {
        cerrar();
        const n = Math.min(m[1].length, 3);
        out.push(`<h${n}>${L(m[2])}</h${n}>`);
      } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { cerrar(); out.push('<hr>');
      } else if ((m = l.match(/^\s*>\s?(.*)$/))) { if (para.length || lista) cerrar(); cita.push(m[1]);
      } else if ((m = l.match(/^\s*([-*•]|(\d+)[.)])\s+(.+)$/))) {
        const tag = m[2] ? 'ol' : 'ul';
        if (para.length || cita.length || (lista && lista.tag !== tag)) cerrar();
        if (!lista) lista = { tag, items: [], desde: m[2] ? Number(m[2]) : 1 };
        lista.items.push(m[3]);
      } else if (lista && /^\s{2,}\S/.test(l)) { lista.items[lista.items.length - 1] += ' ' + l.trim();
      } else { if (lista || cita.length) cerrar(); para.push(l); }
    }
    cerrar();
    return out.join('');
  }

  return { html, escapar };
});
