// JARVIS — «Ejecutar»: pure logic (no DOM). What the button of the title bar says, how a
// row reads, which changes deserve a notice and the log's ANSI colors.
// Data: GET /api/projects/{id}/servicios → {servicios, comandos}.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JarvisServiciosPure = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const lista = (x) => (Array.isArray(x) ? x : []);
  const _tr = (t) => t || ((s) => s);

  /** The button keeps its name: {estado: ''|'arrancando'|'corriendo'|'caido', texto, tip}.
   *  Something running beats something that crashed: that one says it in its row. */
  function boton(servicios, t) {
    const tr = _tr(t), s = lista(servicios);
    const vivos = s.filter((x) => x.estado === 'corriendo' || x.estado === 'arrancando');
    const caido = s.find((x) => x.estado === 'caido');
    if (vivos.length) {
      const listo = vivos.find((x) => x.url && x.estado === 'corriendo') || vivos.find((x) => x.estado === 'corriendo');
      return { estado: listo ? 'corriendo' : 'arrancando', texto: tr('Ejecutando'), tip: vivos.map((x) => textoFila(x, t)).join('\n') };
    }
    if (caido) return { estado: 'caido', texto: tr('Se cayó'), tip: caido.error || caido.nombre };
    return { estado: '', texto: tr('Ejecutar'), tip: '' };
  }
  const _sitio = (s) => (s.puerto ? `localhost:${s.puerto}` : '');
  const textoFila = (s, t) => [s.nombre, _sitio(s) || textoEstado(s, t)].filter(Boolean).join(' · ');

  /** The state of a row, in words. */
  function textoEstado(s, t) {
    const tr = _tr(t);
    if (s.estado === 'caido') return tr('Se cayó');
    if (s.estado === 'terminado') return tr('Terminó');
    if (s.estado === 'arrancando') return tr('Arrancando…');
    return _sitio(s) || tr('Corriendo');
  }

  const _ORDEN = { caido: 0, arrancando: 1, corriendo: 2, terminado: 3 };
  /** What needs you first; stable otherwise. */
  function ordenar(servicios) {
    return lista(servicios).map((s, i) => ({ s, i })).sort((a, b) => (_ORDEN[a.s.estado] - _ORDEN[b.s.estado]) || (a.i - b.i)).map((x) => x.s);
  }

  /** The ones that can be opened in the browser. */
  const abribles = (servicios) => lista(servicios).filter((s) => s.url && s.estado === 'corriendo');

  /** What happened to the services this window knew: one came up with its page, or crashed.
   *  `antes` null = first load (nothing is news). */
  function novedades(antes, ahora) {
    const prev = new Map(lista(antes).map((s) => [s.id, s]));
    const out = [];
    for (const s of lista(ahora)) {
      const a = prev.get(s.id);
      if (s.clase !== 'servicio' || !a || a.estado === s.estado) continue;
      if (s.estado === 'corriendo' && s.url && a.estado === 'arrancando') out.push({ tipo: 'listo', s });
      else if (s.estado === 'caido' && (a.estado === 'arrancando' || a.estado === 'corriendo')) out.push({ tipo: 'caido', s });
    }
    return out;
  }

  // ── Log: ANSI → escaped HTML ───────────────────────────────────────────
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);
  const NOMBRES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];

  /** The 16 colors, bold and dim become spans (.an-red, .an-red-b, .an-bold…);
   *  anything else a terminal can say is dropped. The text is always escaped. */
  function ansiAHtml(texto) {
    let color = '', negrita = false, tenue = false, out = '';
    const abrir = (s) => {
      if (!s) return '';
      const cls = [color && `an-${color}`, negrita && 'an-bold', tenue && 'an-dim'].filter(Boolean).join(' ');
      return cls ? `<span class="${cls}">${esc(s)}</span>` : esc(s);
    };
    const re = /\x1b\[([0-9;]*)m|\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-_]/g;
    let i = 0, m;
    const s = String(texto == null ? '' : texto).replace(/\r/g, '');
    while ((m = re.exec(s))) {
      out += abrir(s.slice(i, m.index));
      i = re.lastIndex;
      if (m[1] === undefined) continue;
      const ps = m[1] === '' ? [0] : m[1].split(';').map(Number);
      for (let k = 0; k < ps.length; k++) {
        const p = ps[k];
        if (p === 0) { color = ''; negrita = tenue = false; }
        else if (p === 1) negrita = true;
        else if (p === 2) tenue = true;
        else if (p === 22) negrita = tenue = false;
        else if (p === 39) color = '';
        else if (p >= 30 && p <= 37) color = NOMBRES[p - 30];
        else if (p >= 90 && p <= 97) color = `${NOMBRES[p - 90]}-b`;
        else if (p === 38) {                    // 256 colors / truecolor: only the first 16 are ours
          const modo = ps[k + 1];
          if (modo === 5) { const n = ps[k + 2]; color = n < 8 ? NOMBRES[n] : n < 16 ? `${NOMBRES[n - 8]}-b` : ''; k += 2; }
          else if (modo === 2) { color = ''; k += 4; }
        } else if (p === 48) k += ps[k + 1] === 5 ? 2 : ps[k + 1] === 2 ? 4 : 0;
      }
    }
    return out + abrir(s.slice(i));
  }

  return { boton, textoEstado, ordenar, abribles, novedades, ansiAHtml };
});
