// JARVIS — «Publicar», pure logic (Node-tested): what the top bar shows, what the
// dialog proposes and the sentence that says exactly what is going to happen.
// Texts are Spanish templates with {markers}: the callers translate them (i18n).
(function (global) {
  'use strict';

  const _CONV = /^(\w+)(?:\(([^)]*)\))?(!)?:\s*(.+)$/;

  const _VACIAS = new Set('a al and an con de del el en for from in la las lo los of on para por que se the to un una with y'.split(' '));

  /** «feat(tienda): Agregá el botón» → agrega-boton. The same rule as
   *  core/publicar.slug_rama (tested against the same cases). */
  function slugRama(mensaje) {
    const asunto = String(mensaje || '').trim().split('\n')[0];
    const m = _CONV.exec(asunto);
    const todas = (m ? m[4] : asunto).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
    const utiles = todas.filter((p) => !_VACIAS.has(p));
    const palabras = utiles.length ? utiles : todas;
    let r = '';
    for (const p of palabras) {
      if (r.length + p.length + 1 > 36) break;
      r += (r ? '-' : '') + p;
    }
    return r || (palabras.length ? palabras[0].slice(0, 36) : 'cambios');
  }

  function ramaLibre(deseada, existentes) {
    const hay = new Set(existentes || []);
    let n = 2, r = deseada;
    while (hay.has(r)) r = `${deseada}-${n++}`;
    return r;
  }

  /** What applies in the top bar right now (nothing else is shown). */
  function barra(e) {
    if (!e) return { visible: false };
    if (!e.git) return { visible: !!e.nuevo, empezar: true, publicar: true, prs: [], cambios: 0, traer: 0, mas: false };
    const prs = e.prs || [];
    const orden = { fallo: 0, corriendo: 1, ok: 2, sin: 3 };
    const peor = prs.slice().sort((a, b) => (orden[a.resumen] ?? 3) - (orden[b.resumen] ?? 3))[0];
    const b = {
      empezar: !!e.nuevo, cambios: e.n || 0, prs,
      publicar: !!((e.n || 0) + (e.subir || 0)) || !!e.trabajo || !!e.nuevo,
      resumen: peor ? peor.resumen : '',
      traer: e.traer || 0, mezclado: !!e.mezclado,
      mas: !!e.remoto,
    };
    b.visible = b.publicar || b.mas || !!b.cambios || !!prs.length || !!b.traer;
    return b;
  }

  /** The files that start ticked: everything still to publish, except what looks
   *  like a password file and what tools generate. */
  function seleccionInicial(grupos) {
    const s = new Set();
    for (const g of grupos || []) {
      if (g.id === 'gen' || String(g.id).startsWith('pr:')) continue;
      for (const f of g.archivos) if (!f.secreto && f.estado !== 'U') s.add(f.path);
    }
    return s;
  }

  /** Agents whose group is entirely unticked: in a file they share with someone
   *  who does go in, their lines stay out. */
  function excluidos(grupos, sel) {
    return (grupos || []).filter((g) => g.terminal_id != null && !g.archivos.some((f) => sel.has(f.path)))
      .map((g) => g.terminal_id);
  }

  /** The open PR the ticked files (or the local commits) belong to: the one that
   *  already changed any of them. '' = a new one. */
  function prQueCorresponde(sel, prs) {
    const p = (prs || []).find((x) => x.propia && (x.archivos || []).some((a) => sel.has(a)));
    return p ? p.rama : '';
  }

  /** Which destinations can be chosen: {commit, subir, pr} → '' or why not. */
  function destinos(c) {
    const e = c.estado, nada = !c.elegidos;
    const libre = { commit: '', subir: '', pr: '' };
    if (nada) libre.commit = 'Elegí al menos un archivo.';
    if (e.suelta) { libre.commit = libre.commit || 'Esta copia no está en ninguna rama: pedí una revisión.'; libre.subir = 'Esta copia no está en ninguna rama: pedí una revisión.'; }
    if (!e.remoto) libre.pr = 'Primero subilo a GitHub.';
    else if (nada && !e.subir) {
      libre.subir = 'Elegí al menos un archivo.';
      if (e.en_base) libre.pr = 'Elegí al menos un archivo.';
    }
    return libre;
  }

  /** The remembered destination if it still makes sense, else the first that does.
   *  A change to files an open PR already has (`enPr`) belongs in that PR. */
  function destinoInicial(c, recordado, enPr) {
    const d = destinos(c);
    const e = c.estado;
    const pref = [enPr ? 'pr' : null, recordado, !e.en_base && (e.prs || []).some((p) => p.rama === e.rama) ? 'pr' : null,
      e.remoto ? 'subir' : 'commit', 'pr', 'subir', 'commit'];
    return pref.find((x) => x && d[x] === '') || 'commit';
  }

  const _n = (n, uno, varios) => (n === 1 ? uno : varios);

  /** What is going to happen, in one or two sentences: [{t: template, v: vars}]. */
  function frases(c) {
    const e = c.estado, out = [];
    const base = e.base || 'main', rama = e.rama || base;
    const n = c.elegidos, s = e.subir || 0;
    const di = (t, v) => out.push({ t, v: v || {} });
    if (c.destino === 'commit') {
      di(_n(n, '1 archivo queda guardado en {rama}, en esta computadora. No se publica nada.',
        '{n} archivos quedan guardados en {rama}, en esta computadora. No se publica nada.'), { n, rama });
      return out;
    }
    if (c.destino === 'subir' && !e.remoto) {
      di(c.privado ? 'Se crea el repositorio privado {repo} en tu GitHub y se sube todo el proyecto. Solo lo ves vos.'
        : 'Se crea el repositorio público {repo} en tu GitHub y se sube todo el proyecto. Lo puede ver cualquiera.', { repo: c.repo });
      return out;
    }
    if (c.destino === 'subir') {
      if (n) di(_n(n, 'Se guarda 1 archivo en {rama} y se sube a {repo}.', 'Se guardan {n} archivos en {rama} y se suben a {repo}.'), { n, rama, repo: e.remoto.repo });
      if (s) di(n ? _n(s, 'También sube 1 versión que ya tenías guardada.', 'También suben {s} versiones que ya tenías guardadas.')
        : _n(s, 'Se sube a {repo} 1 versión que ya tenías guardada en {rama}.', 'Se suben a {repo} {s} versiones que ya tenías guardadas en {rama}.'), { s, repo: e.remoto.repo, rama });
    } else if (c.sumar) {
      di('Se suma al PR {n} (rama {rama}) y sus checks corren de nuevo. Tus archivos quedan como están.', { n: c.sumar.numero || '', rama: c.sumar.rama });
    } else if (!e.en_base) {
      const pr = (e.prs || []).find((p) => p.rama === rama);
      if (pr) di('Se sube a la rama {rama} y se actualiza el PR {n}.', { rama, n: pr.numero });
      else di(c.sinGh ? 'Se sube la rama {rama} y terminás el pull request contra {base} en el navegador.'
        : 'Se sube la rama {rama} y se abre un pull request contra {base}.', { rama, base });
    } else {
      if (!c.ramaNueva) di(c.sinGh ? 'Se crea una rama nueva, se sube y terminás el pull request contra {base} en el navegador. Tus archivos quedan como están.'
        : 'Se crea una rama nueva, se sube y se abre un pull request contra {base}. Tus archivos quedan como están.', { base });
      else di(c.sinGh ? 'Se crea la rama {rama}, se sube y terminás el pull request contra {base} en el navegador. Tus archivos quedan como están.'
        : 'Se crea la rama {rama}, se sube y se abre un pull request contra {base}. Tus archivos quedan como están.', { rama: c.ramaNueva, base });
      if (s) di(_n(s, 'También lleva 1 versión guardada en {base} que no habías subido.', 'También lleva {s} versiones guardadas en {base} que no habías subido.'), { s, base });
    }
    if (c.publico) di('El repositorio es público: lo puede ver cualquiera.');
    return out;
  }

  /** The label of the button that starts it. */
  function verbo(c) {
    if (c.destino === 'commit') return { t: 'Guardar' };
    if (c.destino === 'subir') return { t: c.estado.remoto ? 'Subir a GitHub' : 'Crear y subir' };
    const n = c.sumar ? c.sumar.numero : ((c.estado.prs || []).find((p) => !c.estado.en_base && p.rama === c.estado.rama) || {}).numero;
    return n ? { t: 'Actualizar el PR {n}', v: { n } } : { t: 'Pedir revisión' };
  }

  /** 65 → «1 min 5 s». */
  function duracion(s) {
    if (s == null) return '';
    if (s < 60) return `${s} s`;
    const m = Math.floor(s / 60), r = s % 60;
    if (m < 60) return r ? `${m} min ${r} s` : `${m} min`;
    return `${Math.floor(m / 60)} h ${m % 60} min`;
  }

  /** How long to wait before looking at a PR again; 0 = don't poll. */
  function esperaChecks(prs) {
    const pendiente = (prs || []).some((p) => p.resumen === 'corriendo' || p.por_que_codigo === 'calculando'
      // Just published: GitHub hasn't listed its checks yet.
      || (p.resumen === 'sin' && p._visto && p._ahora - p._visto < 90000));
    return pendiente ? 20000 : 0;
  }

  const pure = { slugRama, ramaLibre, barra, seleccionInicial, excluidos, prQueCorresponde, destinos, destinoInicial,
    frases, verbo, duracion, esperaChecks };
  global.JarvisPublicarPure = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
})(typeof window !== 'undefined' ? window : globalThis);
