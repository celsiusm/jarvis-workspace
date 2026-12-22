// JARVIS — Appearance: Mode × Accent × Contrast, written on <html> as data-mode,
// data-accent (blue is the default: no attribute) and data-contrast="high".
// tokens.css owns the values; this module only picks the attributes. The pure part
// is tested in shared/__tests__/themes.test.js.
(function (global) {
  'use strict';

  const MODOS = ['system', 'light', 'dark'];
  // Only hues nobody can mistake for a state (amber waits, red fails, green is fine),
  // and never violet or pink.
  const ACENTOS = ['blue', 'teal', 'ink'];
  // Accents of older installs → the nearest one that exists.
  const ACENTO_VIEJO = { sky: 'blue', green: 'teal', orange: 'blue', mono: 'ink' };
  const CONTRASTES = ['std', 'high'];
  const DEFAULT = Object.freeze({ modo: 'system', acento: 'blue', contraste: 'std' });

  // Visible names (Spanish source; i18n-dict.js has the English). Settings
  // paints each swatch with var(--swatch-<accent>) from tokens.css.
  const NOMBRES = {
    modo: { system: 'Sistema', light: 'Claro', dark: 'Oscuro' },
    acento: { blue: 'Azul', teal: 'Turquesa', ink: 'Tinta' },
    contraste: { std: 'Estándar', high: 'Alto' },
  };

  // <meta name="theme-color"> per effective mode (= --chrome).
  const META_COLOR = { dark: '#17191c', light: '#f0f2f4' };

  // Keys of removed features, deleted once on migration.
  const CLAVES_VIEJAS = ['jarvis.theme', 'jarvis.tinte', 'jarvis.glass', 'jarvis.fondo'];

  function _de(lista, v, def) { return lista.includes(v) ? v : def; }

  // Any input (null, junk, partial object) → a complete, valid appearance.
  function normalizar(a) {
    const src = (a && typeof a === 'object') ? a : {};
    return {
      modo: _de(MODOS, src.modo, DEFAULT.modo),
      acento: _de(ACENTOS, ACENTO_VIEJO[src.acento] || src.acento, DEFAULT.acento),
      contraste: _de(CONTRASTES, src.contraste, DEFAULT.contraste),
    };
  }

  // What to boot with, from the raw localStorage values: the saved appearance and the
  // theme of a very old install (only whether it was a light one matters).
  // → { apariencia, migrado }: migrado means «save it and delete the old keys».
  function arrancar(guardado, temaViejo) {
    if (guardado != null) {
      let obj = null;
      try { obj = JSON.parse(guardado); } catch (_) { obj = null; }
      if (obj && typeof obj === 'object') return { apariencia: normalizar(obj), migrado: false };
    }
    if (temaViejo == null) return { apariencia: normalizar(null), migrado: false };
    return { apariencia: normalizar({ modo: ['papel', 'alba'].includes(temaViejo) ? 'light' : 'dark' }), migrado: true };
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
    MODOS, ACENTOS, CONTRASTES, DEFAULT, NOMBRES, META_COLOR,
    CLAVES_VIEJAS, normalizar, arrancar, resolverModo, atributos,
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
