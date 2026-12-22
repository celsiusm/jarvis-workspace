// JARVIS — «Servicios»: pure logic (no DOM). What the chip of the top bar says,
// how a row reads, which changes deserve a toast and the log's ANSI colors.
// Data: GET /api/projects/{id}/servicios → {servicios, comandos}.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JarvisServiciosPure = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const _id = (s) => s;
  const lista = (x) => (Array.isArray(x) ? x : []);

  /** The chip: null = nothing runs (→ «Ejecutar»). One problem beats everything;
   *  then what is running, by port. {tono: run|work|err|'', girando, texto}. */
  function resumenChip(servicios, t) {
    const tr = t || _id;
    const s = lista(servicios).filter((x) => x.estado !== 'terminado');
    if (!s.length) return null;
    const caido = s.find((x) => x.estado === 'caido');
    if (caido) return { tono: 'err', girando: false, texto: tr('{n} se cayó').replace('{n}', () => caido.nombre) };
    const vivos = s.filter((x) => x.clase !== 'terminal' || x.puerto);
    if (!vivos.length) {
      return { tono: '', girando: false,
        texto: s.length === 1 ? tr('1 en segundo plano') : tr('{n} en segundo plano').replace('{n}', s.length) };
    }
    const conPuerto = vivos.find((x) => x.puerto);
    if (!conPuerto && vivos.every((x) => x.estado === 'arrancando')) return { tono: '', girando: true, texto: tr('Arrancando…') };
    const principal = conPuerto || vivos.find((x) => x.estado === 'corriendo') || vivos[0];
    const mas = vivos.length - 1;
    return { tono: 'run', girando: false, texto: (principal.puerto ? `:${principal.puerto}` : principal.nombre) + (mas ? ` +${mas}` : '') };
  }

  /** The state of a row, in words. */
  function textoEstado(s, t) {
    const tr = t || _id;
    if (s.estado === 'caido') return s.codigo ? tr('Se cayó (código {n})').replace('{n}', s.codigo) : tr('Se cayó');
    if (s.estado === 'terminado') return tr('Terminó');
    if (s.estado === 'arrancando') return tr('Arrancando…');
    return s.puerto ? tr('Corriendo en :{p}').replace('{p}', s.puerto) : tr('Corriendo');
  }

  const _ORDEN = { caido: 0, arrancando: 1, corriendo: 2, terminado: 3 };
  /** What needs you first; background agents last; stable otherwise. */
  function ordenar(servicios) {
    return lista(servicios).map((s, i) => ({ s, i }))
      .sort((a, b) => (Number(a.s.clase === 'terminal') - Number(b.s.clase === 'terminal'))
        || (_ORDEN[a.s.estado] - _ORDEN[b.s.estado]) || (a.i - b.i))
      .map((x) => x.s);
  }

  /** The ones that can be opened in the browser. */
  const abribles = (servicios) => lista(servicios).filter((s) => s.url && s.estado === 'corriendo');

  /** Transitions worth telling when nobody is looking at the popover: a service
   *  the person started came up (with its address), or one that worked crashed.
   *  `antes` null = first load (nothing is news). */
  function novedades(antes, ahora) {
    if (!antes) return [];
    const prev = new Map(lista(antes).map((s) => [s.id, s]));
    const out = [];
    for (const s of lista(ahora)) {
      const a = prev.get(s.id);
      if (s.clase !== 'servicio' || !a) continue;
      if (a.estado === 'arrancando' && s.estado === 'corriendo' && s.url) out.push({ tipo: 'listo', s });
      else if ((a.estado === 'arrancando' || a.estado === 'corriendo') && s.estado === 'caido') out.push({ tipo: 'caido', s });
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

  return { resumenChip, textoEstado, ordenar, abribles, novedades, ansiAHtml };
});
