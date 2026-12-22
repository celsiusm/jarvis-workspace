// JARVIS — «Archivos», pure logic (Node-tested): the rows of the tree, the search by
// name, where a new or moved file goes.
(function (global) {
  'use strict';

  /** Git code (projects_files._mapear_xy) → what the row says. */
  const marcaDe = (code) => ({ M: 'Modificado', R: 'Modificado', A: 'Nuevo', C: 'Nuevo', U: 'Nuevo' }[code] || '');

  /** The code of a file or folder. Git names a folder that is all new once (`lib/`),
   *  without listing what is inside. */
  function codigoDe(files, path) {
    if (files?.[path]) return files[path];
    return [...ancestros(path), path].some((c) => files?.[`${c}/`]) ? 'U' : '';
  }

  /** Every folder that contains a change. */
  function carpetasConCambios(files) {
    const out = new Set();
    for (const p of Object.keys(files || {})) ancestros(p).forEach((c) => out.add(c));
    return out;
  }
  /** The files on disk may differ from the tree on screen: some appeared or went (a
   *  commit clears the marks too: cheap to read once more). */
  function cambioElArbol(antes, ahora) {
    const k = (f) => Object.keys(f || {}).filter((p) => f[p] !== 'M').sort().join('\n');
    return k(antes) !== k(ahora);
  }

  /** The tree flattened into rows: [{path, name, tipo: dir|file, depth, abierta, marca,
   *  cambios}]. `hueco` = {dir} leaves a row {tipo: 'hueco'} where a new thing gets its name. */
  function filas(nodos, { abiertas = new Set(), files = {}, hueco = null } = {}) {
    const con = carpetasConCambios(files), out = [];
    const nuevo = (dir, depth) => { if (hueco && hueco.dir === dir) out.push({ tipo: 'hueco', depth }); };
    const andar = (ns, depth) => {
      for (const n of ns || []) {
        if (n.type === 'dir') {
          const abierta = abiertas.has(n.path);
          out.push({ path: n.path, name: n.name, tipo: 'dir', depth, abierta, marca: '', cambios: con.has(n.path) || !!codigoDe(files, n.path), enlace: !!n.enlace });
          if (abierta) { nuevo(n.path, depth + 1); andar(n.children, depth + 1); }
        } else out.push({ path: n.path, name: n.name, tipo: 'file', depth, abierta: false, marca: marcaDe(codigoDe(files, n.path)), cambios: false });
      }
    };
    nuevo('', 0);
    andar(nodos, 0);
    return out;
  }

  /** src/a/b.js → ['src', 'src/a']. */
  function ancestros(path) {
    const partes = String(path || '').split('/'), out = [];
    for (let i = 1; i < partes.length; i++) out.push(partes.slice(0, i).join('/'));
    return out;
  }
  const carpetaDe = (p) => String(p || '').split('/').slice(0, -1).join('/');
  const nombreDe = (p) => String(p || '').split('/').pop();
  const unir = (dir, nombre) => (dir ? `${dir}/${nombre}` : nombre);

  /** Files whose name or path has `q`: the ones that start with it first, tools' folders last. */
  function porNombre(archivos, q, max = 40) {
    const b = String(q || '').trim().toLowerCase();
    if (!b) return [];
    const nota = (a) => {
      const n = a.name.toLowerCase(), i = n.indexOf(b);
      if (i < 0 && !a.path.toLowerCase().includes(b)) return null;
      return (i === 0 ? 0 : i > 0 ? 1 : 2) + (/(^|\/)\./.test(a.path) ? 4 : 0);
    };
    return (archivos || []).map((a) => ({ ...a, nota: nota(a) })).filter((a) => a.nota != null)
      .sort((x, y) => x.nota - y.nota || x.path.length - y.path.length || x.path.localeCompare(y.path)).slice(0, max);
  }

  /** Lines found in the content, by file: [{path, lineas: […]}]. */
  function porArchivo(resultados) {
    const m = new Map();
    for (const r of resultados || []) { if (!m.has(r.path)) m.set(r.path, []); m.get(r.path).push(r); }
    return [...m].map(([path, lineas]) => ({ path, lineas }));
  }

  /** What the person typed as a name (it may be a path, `a/b.js`) → clean, or why not. */
  function nombreValido(texto) {
    const s = String(texto || '').trim().replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
    if (!s) return { error: 'Escribí un nombre' };
    if (s.split('/').some((p) => !p.trim() || p === '.' || p === '..')) return { error: 'Ese nombre no sirve' };
    return { nombre: s };
  }

  const pure = { marcaDe, codigoDe, carpetasConCambios, cambioElArbol, filas, ancestros, carpetaDe, nombreDe, unir, porNombre, porArchivo, nombreValido };
  global.JarvisArchivosPure = pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
})(typeof window !== 'undefined' ? window : globalThis);
