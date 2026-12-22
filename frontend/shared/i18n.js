/* ════════════════════════════════════════════════════════════════
   Jarvis i18n — traductor de interfaz español ⇆ inglés.

   La app está escrita en español (en el HTML y en los strings de JS). En vez de
   etiquetar cientos de strings en cada archivo, este motor traduce el DOM en
   runtime contra un diccionario es→en y observa los cambios (las secciones que
   re-renderizan se traducen solas). Cambiar de idioma NO recarga la página.

   - lang 'es' = original (no se toca nada). 'en' = traduce contra DICT.
   - Se respeta el contenido del USUARIO / dinámico: subárboles con
     [data-i18n-skip], terminales (.xterm),
     <textarea>, <canvas>, <script>, <style> y los iframes (no se entra) quedan
     intactos.
   - Persistencia: localStorage 'jarvis.lang' (default 'en').
   - This file runs right after <body> opens. In English the dictionary
     (i18n-dict.js) follows it, so the page is translated while it is parsed; in
     Spanish it isn't downloaded, and setLang('en') loads it before changing
     anything (never half a page in each language).
═══════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.JarvisI18n = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Diccionario es→en. Se completa con las frases de toda la UI (ver final del
  // archivo, sección DICT). Clave = frase en español NORMALIZADA (espacios
  // colapsados, sin espacios al borde).
  var DICT = {};

  // Atributos de texto a traducir además del contenido.
  // data-tip: the tooltip text of shared/tip.js (it moves button titles there).
  var ATTRS = ['placeholder', 'title', 'aria-label', 'data-tip'];

  function normalizar(s) { return (s == null ? '' : String(s)).replace(/\s+/g, ' ').trim(); }

  // PURA: compila las claves con {marcadores} del dict a plantillas regex.
  // Así un texto con valores adentro ("hace 5 min", "Error en Backend: …",
  // los avisos del backend al chat) se traduce sin que cada sitio del código
  // tenga que llamar a t() antes de interpolar. Una clave sin texto fijo
  // ("{a} {b}") se ignora: matchearía cualquier cosa.
  var _RE_MARCA = /\{([A-Za-z_][\w]*)\}/g;
  function _escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function compilarPlantillas(dict) {
    var out = [];
    for (var k in dict) {
      if (!Object.prototype.hasOwnProperty.call(dict, k) || k.indexOf('{') < 0) continue;
      var trozos = k.split(_RE_MARCA);           // [lit, marca, lit, marca, lit…]
      if (trozos.length < 3) continue;
      var re = '^', nombres = [], ancla = '';
      for (var i = 0; i < trozos.length; i++) {
        if (i % 2) { re += '([\\s\\S]*?)'; nombres.push(trozos[i]); }
        else { re += _escRe(trozos[i]); if (trozos[i].length > ancla.length) ancla = trozos[i]; }
      }
      if (!/[A-Za-zÀ-ÿ¿¡]/.test(ancla) || ancla.trim().length < 2) continue;
      var fijo = k.replace(_RE_MARCA, '').length;
      // Poco texto fijo ("hace {t}", "en {branch}") = plantilla genérica que
      // también calzaría con contenido del usuario ("hace falta el login"):
      // solo vale si cada valor capturado trae un número ("hace 5 min").
      out.push({ clave: k, re: new RegExp(re + '$'), nombres: nombres, ancla: ancla, en: dict[k],
                 fijo: fijo, conNumero: fijo < 6 });
    }
    // Más texto fijo primero: la plantilla más específica gana.
    out.sort(function (a, b) { return b.fijo - a.fijo; });
    return out;
  }

  // PURA: traducción de una frase a `lang` contra `dict` (y, si vienen, sus
  // plantillas compiladas), o null si no aplica (idioma es, frase vacía, sin
  // entrada, o traducción == original).
  function traducir(texto, lang, dict, pats) {
    if (lang !== 'en') return null;
    var k = normalizar(texto);
    if (!k) return null;
    var v = dict[k];
    if (v) return v !== k ? v : null;
    if (!pats || !pats.length) return null;
    for (var i = 0; i < pats.length; i++) {
      var p = pats[i];
      if (k.indexOf(p.ancla) < 0) continue;
      var m = p.re.exec(k);
      if (!m) continue;
      if (p.conNumero && !m.slice(1).every(function (c) { return /\d/.test(c); })) continue;
      var vals = {};
      for (var j = 0; j < p.nombres.length; j++) {
        var cap = m[j + 1], trc = dict[normalizar(cap)];
        vals[p.nombres[j]] = (trc && cap.trim()) ? cap.replace(normalizar(cap), trc) : cap;
      }
      var r = String(p.en).replace(_RE_MARCA, function (x, n) { return (n in vals) ? vals[n] : x; });
      return r !== k ? r : null;
    }
    return null;
  }

  // PURA: parte un valor de texto en (pre-espacios, núcleo, post-espacios) para
  // poder traducir el núcleo conservando el whitespace que lo rodea.
  function partes(valor) {
    var m = String(valor == null ? '' : valor).match(/^(\s*)([\s\S]*?)(\s*)$/);
    return { pre: m[1], core: m[2], post: m[3] };
  }

  // PURE: tip.js turns `title` into `data-tip` (and into an aria-label when the
  // button has none). If the title was already translated, the attribute that
  // appears is born in English: its original is the title's, or going back to
  // Spanish would leave that tooltip in English. Returns it, or null.
  function originalHeredado(attr, actual, guardado, lang, dict, pats) {
    if (attr !== 'data-tip' && attr !== 'aria-label') return null;
    if (attr in guardado || guardado.title == null) return null;
    return actual === traducir(guardado.title, lang, dict, pats) ? guardado.title : null;
  }

  // PURA: qué valor ORIGINAL (en español) usar para un atributo. `guardado`
  // es el original que se recordó al traducirlo; `actual`, lo que tiene ahora.
  // Si `actual` no es ni el original ni su traducción, lo cambió la APP (p.ej.
  // el botón Enviar que pasa a Detener): ese es el nuevo original. Antes se
  // restauraba siempre el guardado y ningún aria-label/title dinámico
  // sobrevivía en inglés.
  function origenAtributo(guardado, actual, lang, dict, pats) {
    if (guardado == null) return actual;
    if (actual === guardado || actual === traducir(guardado, lang, dict, pats)) return guardado;
    return actual;
  }

  // PURE: the language of the interface: the one the person chose or, until then, the first
  // of the browser's that Jarvis speaks.
  function idiomaInicial(guardado, navegador) {
    if (guardado === 'en' || guardado === 'es') return guardado;
    for (var i = 0; i < (navegador || []).length; i++) {
      var l = String(navegador[i] || '').slice(0, 2).toLowerCase();
      if (l === 'es' || l === 'en') return l;
    }
    return 'en';
  }

  // ── Motor DOM (solo navegador) ───────────────────────────────────────────
  if (typeof document !== 'undefined') {
    var _lang = (function () {
      var v = null;
      try { v = localStorage.getItem('jarvis.lang'); } catch (e) { /* no storage */ }
      return idiomaInicial(v, navigator.languages || [navigator.language]);
    })();
    var _pats = null;          // plantillas compiladas (null = recompilar)
    var _cache = new Map();    // frase -> traducción|null (se vacía al agregar)
    function _tr(s) {
      if (_lang !== 'en') return null;
      if (_cache.has(s)) return _cache.get(s);
      if (!_pats) _pats = compilarPlantillas(DICT);
      var r = traducir(s, 'en', DICT, _pats);
      if (_cache.size > 4000) _cache.clear();
      _cache.set(s, r);
      return r;
    }
    var WM_TXT = new WeakMap();   // textNode -> nodeValue original (es)
    var WM_ATTR = new WeakMap();  // element  -> { attr: valorOriginal }
    var _obs = null;
    var _SKIP_TAGS = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, CANVAS: 1, NOSCRIPT: 1 };
    // Para ATRIBUTOS (placeholder/title/aria-label) NO excluimos <textarea>: su
    // CONTENIDO es dato del usuario (y eso sí lo salta el walker de texto), pero
    // su placeholder/aria-label son chrome de UI y deben traducirse.
    var _SKIP_TAGS_ATTR = { SCRIPT: 1, STYLE: 1, CANVAS: 1, NOSCRIPT: 1 };

    function _enZonaExcluidaPor(el, tags) {
      for (; el && el.nodeType === 1; el = el.parentElement) {
        if (tags[el.tagName]) return true;
        if (el.hasAttribute('data-i18n-skip')) return true;
        var c = el.classList;
        if (c && c.contains('xterm')) return true;
      }
      return false;
    }
    function _enZonaExcluida(el) { return _enZonaExcluidaPor(el, _SKIP_TAGS); }
    function _enZonaExcluidaAttrs(el) { return _enZonaExcluidaPor(el, _SKIP_TAGS_ATTR); }

    function _traducirTexto(node) {
      if (_enZonaExcluida(node.parentElement)) return;
      var orig = WM_TXT.has(node) ? WM_TXT.get(node) : node.nodeValue;
      if (_lang === 'en') {
        var p = partes(orig);
        var tr = _tr(p.core);
        if (tr != null) {
          if (!WM_TXT.has(node)) WM_TXT.set(node, orig);
          var nuevo = p.pre + tr + p.post;
          if (node.nodeValue !== nuevo) node.nodeValue = nuevo;
        }
      } else if (WM_TXT.has(node)) {            // volver a es
        if (node.nodeValue !== orig) node.nodeValue = orig;
        WM_TXT.delete(node);
      }
    }

    function _traducirAttrs(el) {
      if (_enZonaExcluidaAttrs(el)) return;
      for (var i = 0; i < ATTRS.length; i++) {
        var a = ATTRS[i];
        if (!el.hasAttribute(a)) continue;
        var guard = WM_ATTR.get(el) || {};
        var actual = el.getAttribute(a);
        if (!_pats) _pats = compilarPlantillas(DICT);
        if (_lang === 'en') {
          var her = originalHeredado(a, actual, guard, 'en', DICT, _pats);
          if (her != null) { guard[a] = her; WM_ATTR.set(el, guard); }
        }
        var orig = origenAtributo((a in guard) ? guard[a] : null, actual, 'en', DICT, _pats);
        if ((a in guard) && orig !== guard[a]) delete guard[a];   // lo cambió la app
        if (_lang === 'en') {
          var tr = _tr(orig);
          if (tr != null) {
            if (!(a in guard)) { guard[a] = orig; WM_ATTR.set(el, guard); }
            if (actual !== tr) el.setAttribute(a, tr);
          }
        } else if (a in guard) {
          if (el.getAttribute(a) !== orig) el.setAttribute(a, orig);
          delete guard[a];
        }
      }
    }

    function _recorrer(root) {
      if (!root) return;
      // Atributos: el root y sus descendientes elementos.
      if (root.nodeType === 1) {
        _traducirAttrs(root);
        var els = root.querySelectorAll('[placeholder],[title],[aria-label],[data-tip]');
        for (var i = 0; i < els.length; i++) _traducirAttrs(els[i]);
      }
      // Texto: TreeWalker de nodos de texto.
      var base = root.nodeType === 1 ? root : root.parentElement;
      if (!base) { if (root.nodeType === 3) _traducirTexto(root); return; }
      var tw = document.createTreeWalker(base, NodeFilter.SHOW_TEXT, null);
      var n; var lista = [];
      while ((n = tw.nextNode())) lista.push(n);
      for (var j = 0; j < lista.length; j++) _traducirTexto(lista[j]);
    }

    function aplicar(root) { _recorrer(root || document.body); }

    // Only in English: in Spanish there is nothing to translate, so nothing listens.
    function _observar() {
      if (_lang !== 'en') { if (_obs) { _obs.disconnect(); _obs = null; } return; }
      if (_obs || !document.body) return;
      _obs = new MutationObserver(function (muts) {
        for (var i = 0; i < muts.length; i++) {
          var m = muts[i];
          if (m.type === 'attributes' && m.target.nodeType === 1) { _traducirAttrs(m.target); continue; }
          for (var k = 0; k < m.addedNodes.length; k++) {
            var nd = m.addedNodes[k];
            if (nd.nodeType === 1) _recorrer(nd);
            else if (nd.nodeType === 3) _traducirTexto(nd);
          }
        }
      });
      _obs.observe(document.body, {
        childList: true, subtree: true,
        attributes: true, attributeFilter: ATTRS,
      });
    }

    var _pedido = null;   // the language asked for while its dictionary loads
    function setLang(lang) {
      lang = (lang === 'en') ? 'en' : 'es';
      _pedido = lang;
      if (lang === _lang) return Promise.resolve();
      if (lang === 'en' && !api.dictListo && window.JarvisCargar) {
        return window.JarvisCargar('ingles').then(function () { if (_pedido === 'en') _cambiar('en'); }, function () {});
      }
      _cambiar(lang);
      return Promise.resolve();
    }
    function _cambiar(lang) {
      if (lang === _lang) return;
      _lang = lang;
      try { localStorage.setItem('jarvis.lang', lang); } catch (e) {}
      document.documentElement.setAttribute('lang', lang);
      aplicar(document.body);
      _observar();
      try { window.dispatchEvent(new CustomEvent('jarvis:lang', { detail: { lang: lang } })); } catch (e) {}
    }

    function t(esFrase) {
      var tr = _tr(esFrase);
      return tr != null ? tr : esFrase;
    }

    function init() {
      document.documentElement.setAttribute('lang', _lang);
      if (_lang === 'en') aplicar(document.body);
      _observar();
    }
    // While the page is parsed the observer sees each piece before it is painted;
    // DOMContentLoaded goes over the whole page once more.
    if (document.body) init();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);

    var api = {
      _pure: { idiomaInicial: idiomaInicial, traducir: traducir, normalizar: normalizar, partes: partes, origenAtributo: origenAtributo, originalHeredado: originalHeredado, compilarPlantillas: compilarPlantillas },
      t: t, setLang: setLang, aplicar: aplicar,
      lang: function () { return _lang; },
      DICT: DICT,
      dictListo: false,          // i18n-dict.js turns it on
      agregar: function (mas) {
        for (var k in mas) if (mas.hasOwnProperty(k)) DICT[normalizar(k)] = mas[k];
        _pats = null; _cache.clear();
      },
    };
    // El IIFE externo asigna root.JarvisI18n = factory(); acá solo retornamos
    // (la factory no tiene `root` en su scope — referirlo tiraba ReferenceError).
    return api;
  }

  // ── Export para Node (tests de la lógica pura) ─────────────────────────────
  return {
    _pure: { idiomaInicial: idiomaInicial, traducir: traducir, normalizar: normalizar, partes: partes, origenAtributo: origenAtributo, originalHeredado: originalHeredado, compilarPlantillas: compilarPlantillas },
    DICT: DICT,
  };
}));
