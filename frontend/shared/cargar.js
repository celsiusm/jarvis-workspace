/* ════════════════════════════════════════════════════════════════
   JarvisCargar — parts of the UI that load the first time they're used.

   The groups live in workspace.html, in one JSON block (#jw-carga):
     { "review": ["/static/…/review.css", "/static/…/review.js"], … }
   The server versions those URLs like any other (core/estaticos.py), so a
   group is never stale. "@otro" inside a group = load that group first.

     await JarvisCargar('review')          loads it once; then it's instant
     JarvisCargar.listo('review')          → already here?
     JarvisCargar.precargar()              downloads what's missing while idle
                                           (download only: nothing runs)
     JarvisCargar.puente('JarvisReview', 'review', {
       carga:    ['abrir', 'verArchivo'],  // a call loads the group and goes through
       recuerda: ['init', 'onProjectChanged'],   // kept, replayed once it loads
       fijo:     { abierto: () => false },       // answered without loading
     })
   `puente` puts a stand-in in window.JarvisReview so callers don't change; the
   real module simply takes its place when it loads.
═══════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  // PURE: the group's URLs in order, its dependencies first, each URL once.
  function planear(registro, nombre, _visto) {
    const visto = _visto || new Set();
    if (visto.has('@' + nombre)) return [];
    visto.add('@' + nombre);
    const lista = registro && registro[nombre];
    if (!Array.isArray(lista)) throw new Error(`JarvisCargar: no existe «${nombre}»`);
    const out = [];
    for (const x of lista) {
      if (x[0] === '@') out.push(...planear(registro, x.slice(1), visto));
      else if (!visto.has(x)) { visto.add(x); out.push(x); }
    }
    return out;
  }
  const esCss = (url) => /^[^?]*\.css(\?|$)/.test(url);

  // PURE: the stand-in object. `cargar(nombre)` → promise; `real()` → the object
  // that took its place (null while it hasn't).
  function hacerPuente(nombre, { carga = [], recuerda = [], fijo = {} } = {}, cargar, real) {
    const puente = { __puente: nombre };
    const guardado = new Map();   // method → last arguments
    let repuesto = false;
    const entrar = () => cargar(nombre).then(() => {
      const r = real();
      if (!r) throw new Error(`JarvisCargar: «${nombre}» cargó sin definirse`);
      if (!repuesto) {
        repuesto = true;
        for (const [m, args] of guardado) if (typeof r[m] === 'function') r[m](...args);
      }
      return r;
    });
    for (const m of recuerda) {
      puente[m] = (...args) => { guardado.delete(m); guardado.set(m, args); };
    }
    for (const m of carga) {
      puente[m] = (...args) => entrar().then((r) => (typeof r[m] === 'function' ? r[m](...args) : undefined));
    }
    Object.assign(puente, fijo);
    puente.__entrar = entrar;
    return puente;
  }

  const pure = { planear, esCss, hacerPuente };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  let _registro = null;
  function registro() {
    if (!_registro) {
      const el = document.getElementById('jw-carga');
      try { _registro = JSON.parse(el ? el.textContent : '{}'); } catch (_) { _registro = {}; }
    }
    return _registro;
  }

  const _urls = new Map();     // url → promise (a URL shared by two groups loads once)
  const _grupos = new Map();   // group → promise
  const _listos = new Set();

  function _traer(url) {
    if (_urls.has(url)) return _urls.get(url);
    const p = new Promise((ok, mal) => {
      const css = esCss(url);
      const el = document.createElement(css ? 'link' : 'script');
      if (css) { el.rel = 'stylesheet'; el.href = url; }
      else { el.src = url; el.async = false; }   // downloads in parallel, runs in order
      el.onload = () => ok();
      el.onerror = () => { el.remove(); _urls.delete(url); mal(new Error(`No se pudo cargar ${url}`)); };
      document.head.appendChild(el);
    });
    _urls.set(url, p);
    return p;
  }

  function cargar(nombre) {
    if (_grupos.has(nombre)) return _grupos.get(nombre);
    let p;
    try { p = Promise.all(planear(registro(), nombre).map(_traer)); }
    catch (e) { return Promise.reject(e); }
    p = p.then(() => { _listos.add(nombre); }, (e) => {
      _grupos.delete(nombre);      // the next use tries again
      root.toast?.(root.JarvisI18n?.t?.('No se pudo cargar esta parte de Jarvis. Probá de nuevo.')
        ?? 'No se pudo cargar esta parte de Jarvis. Probá de nuevo.', 'error');
      throw e;
    });
    _grupos.set(nombre, p);
    return p;
  }
  cargar.listo = (nombre) => _listos.has(nombre);

  cargar.puente = (global, nombre, contrato) => {
    const real = () => (root[global] && !root[global].__puente ? root[global] : null);
    if (real()) return;
    root[global] = hacerPuente(nombre, contrato, cargar, real);
  };

  // Idle: put every group (or the given ones) in the browser cache, so the
  // first click only has to run it.
  cargar.precargar = (nombres) => {
    const ociosa = root.requestIdleCallback || ((f) => setTimeout(f, 200));
    ociosa(() => {
      for (const n of nombres || Object.keys(registro())) {
        if (_grupos.has(n)) continue;
        for (const url of planear(registro(), n)) {
          if (_urls.has(url) || document.querySelector(`link[rel="prefetch"][href="${url}"]`)) continue;
          const l = document.createElement('link');
          l.rel = 'prefetch'; l.as = esCss(url) ? 'style' : 'script'; l.href = url;
          document.head.appendChild(l);
        }
      }
    }, { timeout: 4000 });
  };

  cargar._pure = pure;
  root.JarvisCargar = cargar;
})(typeof window !== 'undefined' ? window : globalThis);
