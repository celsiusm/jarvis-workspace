// JARVIS — Appearance: Mode × Accent × Contrast (redesign 2026-12).
// Replaces the 24 themes + Tonalidad. Three settings, written on <html>:
//   data-mode="dark|light"   (System resolves through prefers-color-scheme)
//   data-accent="<swatch>"   (blue = default → no attribute)
//   data-contrast="high"     (std = default → no attribute)
// tokens.css owns the values; this module only picks the attributes.
// Pure logic (normalizar, migrar, resolverModo…) is tested in Node
// (shared/__tests__/themes.test.js); the DOM part runs only in the browser.
(function (global) {
  'use strict';

  const MODOS = ['system', 'light', 'dark'];
  // Cool + neutral on purpose: NO violet / pink / magenta swatch (owner
  // decision 2026-12 — the old violet/pink gradient look is retired).
  const ACENTOS = ['blue', 'sky', 'teal', 'green', 'orange', 'mono'];
  const CONTRASTES = ['std', 'high'];
  const DEFAULT = Object.freeze({ modo: 'system', acento: 'blue', contraste: 'std' });

  // Visible names (Spanish source; i18n-dict.js has the English). Settings
  // paints each swatch with var(--swatch-<accent>) from tokens.css.
  const NOMBRES = {
    modo: { system: 'Sistema', light: 'Claro', dark: 'Oscuro' },
    acento: { blue: 'Azul', sky: 'Cielo', teal: 'Turquesa', green: 'Verde', orange: 'Naranja', mono: 'Mono' },
    contraste: { std: 'Estándar', high: 'Alto' },
  };

  // <meta name="theme-color"> per effective mode (= --ob-bg-0).
  const META_COLOR = { dark: '#1a1e22', light: '#e9ecef' };

  // Migration of the old 24 themes (localStorage 'jarvis.theme'):
  // papel/alba were the light ones; every other theme was dark. The accent
  // maps to the nearest swatch of the new set (spec §4.1) — except that every
  // violet / pink / magenta theme (the old default 'violeta' included) lands
  // on the neutral palette + Blue: that look does not survive the redesign.
  // crepusculo, neon and aurora had an orange / cyan / teal accent on a
  // violet-ish background, so they keep their accent's hue.
  const ACENTO_DE_TEMA = {
    violeta: 'blue', medianoche: 'blue', orquidea: 'blue', rosa: 'blue', sakura: 'blue',
    azul: 'blue', hielo: 'blue', oceano: 'blue', tinta: 'blue',
    neon: 'sky', aurora: 'teal', crepusculo: 'orange',
    verde: 'green', esmeralda: 'green', lima: 'green', salvia: 'green', bosque: 'green', petroleo: 'green',
    naranja: 'orange', oro: 'orange', rojo: 'orange',
    grafito: 'mono',
    papel: 'blue', alba: 'blue',
  };
  const TEMAS_CLAROS_VIEJOS = ['papel', 'alba'];
  // Keys of removed features, deleted once on migration.
  const CLAVES_VIEJAS = ['jarvis.theme', 'jarvis.tinte', 'jarvis.glass', 'jarvis.fondo'];

  function _de(lista, v, def) { return lista.includes(v) ? v : def; }

  // Any input (null, junk, partial object) → a complete, valid appearance.
  function normalizar(a) {
    const src = (a && typeof a === 'object') ? a : {};
    return {
      modo: _de(MODOS, src.modo, DEFAULT.modo),
      acento: _de(ACENTOS, src.acento, DEFAULT.acento),
      contraste: _de(CONTRASTES, src.contraste, DEFAULT.contraste),
    };
  }

  // Old theme name → { modo, acento } (unknown/removed names → null).
  function migrarTema(nombre) {
    if (!Object.prototype.hasOwnProperty.call(ACENTO_DE_TEMA, nombre)) return null;
    return {
      modo: TEMAS_CLAROS_VIEJOS.includes(nombre) ? 'light' : 'dark',
      acento: ACENTO_DE_TEMA[nombre],
    };
  }

  // What to boot with, from the raw localStorage values:
  //   guardado = 'jarvis.apariencia' (JSON string or null)
  //   temaViejo = 'jarvis.theme' (old theme name or null)
  // → { apariencia, migrado } — migrado=true means "persist it and delete the
  // old keys". A saved appearance always wins over the old theme.
  function arrancar(guardado, temaViejo) {
    if (guardado != null) {
      let obj = null;
      try { obj = JSON.parse(guardado); } catch (_) { obj = null; }
      if (obj && typeof obj === 'object') return { apariencia: normalizar(obj), migrado: false };
    }
    const m = temaViejo != null ? migrarTema(String(temaViejo)) : null;
    if (m) return { apariencia: normalizar({ ...m, contraste: 'std' }), migrado: true };
    return { apariencia: normalizar(null), migrado: temaViejo != null };
  }

  // 'system' + the OS preference → the mode actually painted.
  function resolverModo(modo, prefiereOscuro) {
    if (modo === 'light' || modo === 'dark') return modo;
    return prefiereOscuro === false ? 'light' : 'dark';
  }

  // The attributes to write on <html> (null = remove the attribute).
  function atributos(apariencia, prefiereOscuro) {
    const a = normalizar(apariencia);
    return {
      'data-mode': resolverModo(a.modo, prefiereOscuro),
      'data-accent': a.acento === DEFAULT.acento ? null : a.acento,
      'data-contrast': a.contraste === 'high' ? 'high' : null,
    };
  }

  const pure = {
    MODOS, ACENTOS, CONTRASTES, DEFAULT, NOMBRES, META_COLOR, ACENTO_DE_TEMA,
    CLAVES_VIEJAS, normalizar, migrarTema, arrancar, resolverModo, atributos,
  };
  global.JarvisThemes = Object.assign(global.JarvisThemes || {}, { _pure: pure, ...pure });

  if (typeof document !== 'undefined') {
    const KEY = 'jarvis.apariencia';
    let _actual = null;
    let _mq = null;

    const _ls = {
      get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
      set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
      del(k) { try { localStorage.removeItem(k); } catch (_) {} },
    };
    function _prefiereOscuro() {
      try { return !window.matchMedia || window.matchMedia('(prefers-color-scheme: dark)').matches; }
      catch (_) { return true; }
    }

    function _pintar() {
      const el = document.documentElement;
      const attrs = atributos(_actual, _prefiereOscuro());
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null) el.removeAttribute(k); else el.setAttribute(k, v);
      }
      // Old theme attributes must never linger (sections had papel/alba rules).
      el.removeAttribute('data-theme');
      el.removeAttribute('data-glass');
      el.removeAttribute('data-fondo');
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', META_COLOR[attrs['data-mode']]);
    }

    function _avisar() {
      try {
        window.dispatchEvent(new CustomEvent('theme-changed', {
          detail: { ..._actual, modoEfectivo: modoEfectivo() },
        }));
      } catch (_) {}
    }

    function actual() {
      if (!_actual) _actual = arrancar(_ls.get(KEY), _ls.get('jarvis.theme')).apariencia;
      return { ..._actual };
    }
    function modoEfectivo() { return resolverModo(actual().modo, _prefiereOscuro()); }

    // aplicar({ modo?, acento?, contraste? }) — merges, persists, repaints.
    function aplicar(parcial) {
      _actual = normalizar({ ...actual(), ...(parcial || {}) });
      _ls.set(KEY, JSON.stringify(_actual));
      _pintar();
      _avisar();
      return { ..._actual };
    }

    // «Terminales claras» (off by default: terminals stay graphite in light mode).
    // terminal.js re-reads its colors on theme-changed.
    const K_CLARA = 'jarvis.terminal.clara';
    function terminalClara() { return document.documentElement.getAttribute('data-terminal') === 'clara'; }
    function ponerTerminalClara(on) {
      if (on) document.documentElement.setAttribute('data-terminal', 'clara');
      else document.documentElement.removeAttribute('data-terminal');
      _ls.set(K_CLARA, on ? '1' : '0');
      _avisar();
    }

    function init() {
      const { apariencia, migrado } = arrancar(_ls.get(KEY), _ls.get('jarvis.theme'));
      _actual = apariencia;
      if (migrado) _ls.set(KEY, JSON.stringify(_actual));
      // Keys of the removed theme/tint/glass/background features go for good
      // (a saved appearance already won over any of them).
      for (const k of CLAVES_VIEJAS) _ls.del(k);
      _pintar();
      // System mode follows the OS live.
      if (!_mq && window.matchMedia) {
        try {
          _mq = window.matchMedia('(prefers-color-scheme: dark)');
          _mq.addEventListener('change', () => {
            if (actual().modo !== 'system') return;
            _pintar();
            _avisar();
          });
        } catch (_) {}
      }
    }

    Object.assign(global.JarvisThemes, { actual, aplicar, modoEfectivo, terminalClara, ponerTerminalClara, init });
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
})(typeof window !== 'undefined' ? window : globalThis);
