// JARVIS — files from this computer into the project: chosen, or dropped on the tree.
// A folder keeps its shape; a .zip dropped by itself becomes a folder with its name.
(function (global) {
  'use strict';
  const T = (s, v) => { const x = global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s; return v ? x.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : x; };
  // The server refuses them anyway (projects_files.IGNORE_DIRS): thousands of parts not sent.
  const AFUERA = new Set(['.git', '.worktrees', '__pycache__', 'node_modules', 'venv', '.venv', '.workspace', '.idea', '.vscode', 'dist', 'build', '.next', '.cache']);
  const ignorada = (rel) => rel.split('/').some((s) => AFUERA.has(s));
  const TANDA = 200;

  async function _mandar(pid, ruta, form) {
    const r = await fetch(`/api/projects/${encodeURIComponent(pid)}/files/${ruta}`, { method: 'POST', body: form });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error(typeof d?.detail === 'string' ? d.detail : T('No se pudo subir'));
    return d;
  }

  /** items: [{file, rel}] · zips: [File] → [paths that arrived]. Says how it went. */
  async function _subir(pid, dir, items, zips) {
    const q = dir ? `?target_dir=${encodeURIComponent(dir)}` : '';
    const subidos = [];
    const no = [];
    const sumar = (d) => { subidos.push(...(d.subidos || [])); no.push(...(d.rechazados || [])); };
    items = items.filter((x) => x.rel && !ignorada(x.rel));
    try {
      for (let i = 0; i < items.length; i += TANDA) {
        const f = new FormData();
        for (const x of items.slice(i, i + TANDA)) { f.append('files', x.file); f.append('rel_paths', x.rel); }
        sumar(await _mandar(pid, `upload${q}`, f));
      }
      for (const z of zips) { const f = new FormData(); f.append('file', z); sumar(await _mandar(pid, `upload-zip${q}`, f)); }
    } catch (e) { global.toast?.(e.message, 'error'); }
    const n = subidos.length;
    if (n) global.toast?.(n === 1 ? T('Se agregó 1 archivo') : T('Se agregaron {n} archivos', { n }), 'success');
    if (no.length) {
      const { archivo: a, motivo: m } = no[0];
      global.toast?.(no.length === 1 ? T('No se agregó {a}: {m}.', { a, m }) : T('No se agregaron {n} archivos. {a}: {m}.', { n: no.length, a, m }), 'warning', 8000);
    }
    if (!n && !no.length && !items.length && !zips.length) global.toast?.(T('No había archivos para agregar'), 'info');
    return subidos;
  }

  /** The system's picker. tipo: 'archivos' | 'carpeta' | 'zip'. */
  function elegir(tipo, pid, dir) {
    return new Promise((listo) => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.multiple = true;
      if (tipo === 'carpeta') inp.webkitdirectory = true;
      if (tipo === 'zip') inp.accept = '.zip,application/zip';
      inp.addEventListener('change', () => {
        const fs = [...inp.files];
        if (!fs.length) listo([]);
        else if (tipo === 'zip') listo(_subir(pid, dir, [], fs));
        else listo(_subir(pid, dir, fs.map((file) => ({ file, rel: file.webkitRelativePath || file.name })), []));
      });
      inp.addEventListener('cancel', () => listo([]));
      inp.click();
    });
  }

  const _hijos = (lector) => new Promise((ok) => {
    const todos = [];
    const seguir = () => lector.readEntries((t) => { if (!t.length) ok(todos); else { todos.push(...t); seguir(); } }, () => ok(todos));   // about 100 at a time
    seguir();
  });
  async function _andar(entrada, rel, items) {
    if (ignorada(rel)) return;
    if (entrada.isFile) {
      const file = await new Promise((ok) => entrada.file(ok, () => ok(null)));
      if (file) items.push({ file, rel });
    } else for (const h of await _hijos(entrada.createReader())) await _andar(h, `${rel}/${h.name}`, items);
  }
  /** What was dropped (`dataTransfer` has to be read before the event ends). */
  function soltar(dataTransfer, pid, dir) {
    const entradas = [...(dataTransfer.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    const sueltos = entradas.length ? [] : [...dataTransfer.files];
    return (async () => {
      const items = sueltos.map((file) => ({ file, rel: file.name }));
      for (const e of entradas) await _andar(e, e.name, items);
      const esZip = (x) => !x.rel.includes('/') && /\.zip$/i.test(x.rel);
      return _subir(pid, dir, items.filter((x) => !esZip(x)), items.filter(esZip).map((x) => x.file));
    })();
  }

  global.JarvisSubir = { elegir, soltar };
})(window);
