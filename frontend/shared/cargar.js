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
       teclas:   ['abrir'],                // opens a box to type in: what is typed
     })                                    // meanwhile goes to it, not to a terminal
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
  // that took its place (null while it hasn't); `retener(promise)` holds the keys.
  function hacerPuente(nombre, { carga = [], recuerda = [], fijo = {}, teclas = [] } = {}, cargar, real, retener) {
    const puente = { __puente: nombre };
    const guardado = new Map();   // method → last arguments
    // Whoever loaded the group, what was remembered runs once, before any call.
    puente.__reponer = () => {
      const r = real();
      if (!r) return null;
      const lista = [...guardado];
      guardado.clear();
      for (const [m, args] of lista) if (typeof r[m] === 'function') r[m](...args);
      return r;
    };
    const entrar = () => cargar(nombre).then(() => {
      const r = puente.__reponer();
      if (!r) throw new Error(`JarvisCargar: «${nombre}» cargó sin definirse`);
      return r;
    });
    for (const m of recuerda) {
      puente[m] = (...args) => { guardado.delete(m); guardado.set(m, args); };
    }
    for (const m of carga) {
      puente[m] = (...args) => {
        const p = entrar().then((r) => (typeof r[m] === 'function' ? r[m](...args) : undefined));
        p.catch(() => {});         // `cargar` already said it; a caller that awaits still gets it
        if (retener && teclas.includes(m)) retener(p);
        return p;
      };
    }
    return Object.assign(puente, fijo);
  }

  // PURE: what the keys pressed so far leave written.
  function escribirTecla(texto, e) {
    if (e.key === 'Backspace') return texto.slice(0, -1);
    return e.key.length === 1 ? texto + e.key : texto;
  }

  const pure = { planear, esCss, hacerPuente, escribirTecla };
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
  const _puentes = [];         // {grupo, puente}

  // A group counts on the page's own scripts: one asked for while the page is still
  // being read (a tab that was left open) waits for them.
  const _pagina = document.readyState !== 'loading' ? Promise.resolve()
    : new Promise((ok) => document.addEventListener('DOMContentLoaded', ok, { once: true }));

  /** Downloads it without running it: it stays in the browser's cache for its tag. (Not a
   *  <link rel=preload>: Chrome keeps one that failed and never asks for it again.) */
  async function _bajar(url) {
    if (_urls.has(url)) return;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${url}`);
    await r.arrayBuffer();
  }

  function _traer(url) {
    if (_urls.has(url)) return _urls.get(url);
    const p = new Promise((ok, mal) => {
      const css = esCss(url);
      const el = document.createElement(css ? 'link' : 'script');
      if (css) { el.rel = 'stylesheet'; el.href = url; }
      else { el.src = url; el.async = false; }   // runs in order
      el.onload = () => ok();
      el.onerror = () => { el.remove(); _urls.delete(url); mal(new Error(`No se pudo cargar ${url}`)); };
      document.head.appendChild(el);
    });
    _urls.set(url, p);
    return p;
  }

  function cargar(nombre) {
    if (_grupos.has(nombre)) return _grupos.get(nombre);
    let urls;
    const visto = new Set();   // ends with «@group» for this group and what it depends on
    try { urls = planear(registro(), nombre, visto); }
    catch (e) { return Promise.reject(e); }
    // Nothing runs until all of it is here: a script without the ones before it would take the
    // place of its stand-in, broken until the page is reloaded.
    const p = _pagina.then(() => Promise.all(urls.map(_bajar))).then(() => Promise.all(urls.map(_traer))).then(() => {
      for (const { grupo, puente } of _puentes) if (visto.has('@' + grupo)) puente.__reponer();
      _listos.add(nombre);
    }, (e) => {
      _grupos.delete(nombre);      // the next use tries again
      root.toast?.(root.JarvisI18n?.t?.('No se pudo cargar esta parte de Jarvis. Probá de nuevo.')
        ?? 'No se pudo cargar esta parte de Jarvis. Probá de nuevo.', 'error');
      throw e;
    });
    _grupos.set(nombre, p);
    return p;
  }
  cargar.listo = (nombre) => _listos.has(nombre);

  // Keys pressed while a box to type in is on its way: held, then written in it.
  function _retener(promesa) {
    let texto = '';
    const alApretar = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault(); e.stopImmediatePropagation();
      texto = escribirTecla(texto, e);
    };
    root.addEventListener('keydown', alApretar, true);
    const soltar = () => root.removeEventListener('keydown', alApretar, true);
    promesa.then(() => { soltar(); if (texto) document.execCommand('insertText', false, texto); }, soltar);
  }

  cargar.puente = (global, nombre, contrato) => {
    const real = () => (root[global] && !root[global].__puente ? root[global] : null);
    if (real()) return;
    root[global] = hacerPuente(nombre, contrato, cargar, real, _retener);
    _puentes.push({ grupo: nombre, puente: root[global] });
  };

  // Idle: put every group (or the given ones) in the browser cache, so the
  // first click only has to run it.
  cargar.precargar = (nombres) => {
    const ociosa = root.requestIdleCallback || ((f) => setTimeout(f, 200));
    ociosa(() => {
      // (not the dictionary: it only comes if the language changes)
      for (const n of nombres || Object.keys(registro()).filter((x) => x !== 'ingles')) {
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
