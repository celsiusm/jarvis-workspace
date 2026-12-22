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

  /** What the title bar shows right now, and nothing else: {traer, prs, resumen, ir}.
   *  `ir` is the one button to go on: 'guardar' (this project isn't on GitHub), 'publicar'
   *  (it is), 'subir' (all saved, some of it not on GitHub yet), or null. */
  function barra(e) {
    const nada = { traer: 0, mezclado: false, prs: [], resumen: '', ir: null, ocupado: false };
    if (!e) return nada;
    if (!e.git) return { ...nada, ir: e.nuevo && e.n ? 'guardar' : null };
    const prs = e.prs || [], orden = { fallo: 0, corriendo: 1, ok: 2, sin: 3 };
    const peor = prs.slice().sort((a, b) => (orden[a.resumen] ?? 3) - (orden[b.resumen] ?? 3))[0];
    return {
      traer: e.traer || 0, mezclado: !!e.mezclado, prs, resumen: peor ? peor.resumen : '',
      ir: e.n || e.trabajo ? (e.remoto ? 'publicar' : 'guardar') : e.subir && e.remoto ? 'subir' : null,
      ocupado: !!e.trabajo,
    };
  }

  /** The message that costs nothing: which files and what happened to them, in the
   *  project's language and way of writing. filas: [{path, estado}]. */
  function mensajeDeArchivos(filas, { es = true, tipos = false } = {}) {
    if (!filas || !filas.length) return '';
    const paths = filas.map((f) => f.path), todos = (x) => filas.every((f) => f.estado === x);
    const nombres = paths.map((p) => p.replace(/\/$/, '').split('/').pop());
    const [verbo, tipo] = todos('A') ? [es ? 'agrega' : 'add', 'feat'] : todos('D') ? [es ? 'borra' : 'remove', 'chore'] : [es ? 'cambia' : 'update', 'chore'];
    const y = es ? ' y ' : ' and ', n = nombres.length;
    const lista = n === 1 ? nombres[0] : n <= 3 ? nombres.slice(0, -1).join(', ') + y + nombres[n - 1]
      : nombres.slice(0, 2).join(', ') + y + (es ? `${n - 2} archivos más` : `${n - 2} more files`);
    if (!tipos) return `${verbo[0].toUpperCase()}${verbo.slice(1)} ${lista}`;
    const de = paths.every((p) => /\.(md|mdx|rst|txt|adoc)$/i.test(p)) ? 'docs'
      : paths.every((p) => /(^|\/)(tests?|__tests__|spec)\/|[._-](test|spec)\./i.test(p)) ? 'test' : tipo;
    return `${de}: ${verbo} ${lista}`;
  }

  /** The message somebody wrote still says what these changes are: the files it was
   *  about (`de`) are all pending. Others may have joined; saved ones take it with them. */
  function sigueElMensaje(de, grupos) {
    const hay = new Set((grupos || []).flatMap((g) => g.archivos.map((f) => f.path)));
    return de?.length ? de.every((p) => hay.has(p)) : !hay.size;
  }

  /** The files that start ticked: everything still to publish, except what looks
   *  like a password file and what tools generate. */
  function seleccionInicial(grupos) {
    return new Set((grupos || []).filter((g) => g.id !== 'gen' && !String(g.id).startsWith('pr:')).flatMap(deUnClic));
  }
  /** What ticking a whole group ticks. */
  const deUnClic = (g) => g.archivos.filter((f) => !f.secreto && f.estado !== 'U').map((f) => f.path);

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

  /** The branch, for the title bar: '' on the main one of a project that isn't on GitHub. */
  const ramaQueDice = (e) => (e && (e.remoto || !e.en_base) && e.rama) || '';

  /** Which destinations can be chosen: {commit, subir, pr} → '' or why not. */
  function destinos(c) {
    const e = c.estado, nada = !c.elegidos;
    const libre = { commit: '', subir: '', pr: '' };
    if (nada) libre.commit = 'Elegí al menos un archivo.';
    if (e.suelta) { libre.commit = libre.commit || 'Esta copia no está en ninguna rama: elegí «Pull request».'; libre.subir = 'Esta copia no está en ninguna rama: elegí «Pull request».'; }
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
      // Without GitHub there is nowhere else it could go, and a branch means nothing.
      if (!e.remoto) di(_n(n, '1 archivo queda guardado en esta computadora.', '{n} archivos quedan guardados en esta computadora.'), { n });
      else di(_n(n, '1 archivo queda guardado en {rama}, en esta computadora. No se publica nada.',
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
    if (c.destino === 'subir') return { t: !c.estado.remoto ? 'Crear y subir' : c.elegidos ? 'Guardar y subir' : 'Subir' };
    const n = c.sumar ? c.sumar.numero : ((c.estado.prs || []).find((p) => !c.estado.en_base && p.rama === c.estado.rama) || {}).numero;
    return n ? { t: 'Actualizar el PR {n}', v: { n } } : { t: 'Abrir pull request' };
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

  const pure = { ramaQueDice, slugRama, ramaLibre, barra, mensajeDeArchivos, sigueElMensaje, seleccionInicial, deUnClic, excluidos, prQueCorresponde, destinos, destinoInicial,
    frases, verbo, duracion, esperaChecks };
  global.JarvisPublicarPure = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
})(typeof window !== 'undefined' ? window : globalThis);
