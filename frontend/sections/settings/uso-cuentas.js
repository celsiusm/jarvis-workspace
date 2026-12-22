'use strict';
/* JARVIS — Uso de la suscripción por cuenta (Settings → Cuentas y modelos).
   Pinta cuánto lleva usado cada cuenta de cada CLI con los datos de
   GET /api/cuentas/uso (plotspace/core/uso_suscripcion.py). Lógica pura
   exportada para los tests de Node; el DOM lo arma cuentas.js.

   Contrato de una ventana: {clave, modelo, usado (0-100), reinicia (ISO|null)}.
   `clave`: '5h' (o 'sesion', el nombre viejo), 'semana', 'mes', 'dia' u otra.
   Claude puede mandar varias 'semana', una por modelo ('Opus', 'Sonnet', o uno
   futuro) además de la general (modelo null). Estado de una cuenta: ok ·
   sin_datos · sin_credencial · token_vencido · error · no_soportado. */
(function (global) {
  const _t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const _esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* CLIs cuyo backend informa (o va a informar) su cupo. Una cuenta de uno de
     estos sin entrada en /uso = "sin datos todavía"; de cualquier otro = el CLI
     no lo informa. La lista no filtra qué se pinta: lo que el server mande, se ve. */
  const TIPOS_USO = ['claude', 'codex', 'grok', 'antigravity', 'cursor'];
  const soportaUso = (tipo) => TIPOS_USO.includes(String(tipo || ''));

  /* Nivel de la barra según cuánto se usó: ok · medio · critico. */
  function nivel(usado) {
    const u = Number(usado) || 0;
    if (u >= 90) return 'critico';
    if (u >= 70) return 'medio';
    return 'ok';
  }

  function restante(usado) {
    return Math.max(0, Math.round(100 - (Number(usado) || 0)));
  }

  const _pct = (usado) => Math.min(100, Math.max(0, Math.round(Number(usado) || 0)));

  /* "2 h 10 min" / "3 d 4 h" / "12 min" hasta `iso`. null si no hay fecha o ya pasó. */
  function faltaPara(iso, ahora = Date.now()) {
    if (!iso) return null;
    const t = new Date(iso).getTime();
    if (isNaN(t)) return null;
    let s = Math.round((t - ahora) / 1000);
    if (s <= 0) return null;
    const d = Math.floor(s / 86400); s -= d * 86400;
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.max(1, Math.floor(s / 60));
    if (d > 0) return h ? `${d} d ${h} h` : `${d} d`;
    if (h > 0) return m && m < 60 ? `${h} h ${m} min` : `${h} h`;
    return `${m} min`;
  }

  /* ── Etiqueta corta de una ventana ──
     «Sesión 5 h» · «Semana» · «Semana Fable» (el modelo va pegado) · «Mes» ·
     «Mes · Auto» (cupo automático/incluido: `auto`/`incluido` true o modelo
     "Auto"). Las genéricas del backend: '8h' → «Sesión 8 h», '3d' → «3 días»,
     'periodo' → «Período». Una clave desconocida usa la `etiqueta` que mande el
     backend o la clave misma con mayúscula — nunca se pierde una ventana nueva. */
  const _BASES = { '5h': 'Sesión 5 h', sesion: 'Sesión 5 h', semana: 'Semana', mes: 'Mes', dia: 'Día', periodo: 'Período' };
  function _base(v) {
    const clave = String((v && v.clave) || '').trim();
    const k = clave.toLowerCase();
    if (_BASES[k]) return _t(_BASES[k]);
    let m = /^(\d+)\s*h$/.exec(k);                       // ventana genérica en horas: '8h'
    if (m) return _t('Sesión {n} h').replace('{n}', m[1]);
    m = /^(\d+)\s*d$/.exec(k);                           // … o en días: '3d'
    if (m) return _t('{n} días').replace('{n}', m[1]);
    const propia = v && (v.etiqueta || v.label);
    if (propia) return String(propia);
    return clave ? clave[0].toUpperCase() + clave.slice(1) : _t('Uso');
  }
  function _partesEtiqueta(v) {
    const base = _base(v);
    const modelo = String((v && v.modelo) || '').trim();
    const auto = !!(v && (v.auto === true || v.incluido === true)) || /^auto$/i.test(modelo);
    const sufijo = [modelo && !/^auto$/i.test(modelo) ? ` ${modelo}` : '', auto ? ` · ${_t('Auto')}` : ''].join('');
    return { base, sufijo };
  }
  function etiquetaCorta(v) {
    if (!v) return '';
    const p = _partesEtiqueta(v);
    return p.base + p.sufijo;
  }
  // En HTML la base va en su propio nodo de texto: el motor i18n la traduce
  // aunque el idioma cambie con la página abierta (el modelo es un nombre propio).
  const _htmlEtiqueta = (v) => { const p = _partesEtiqueta(v); return `<span>${_esc(p.base)}</span>${_esc(p.sufijo)}`; };

  /* La ventana que más aprieta (la de menos restante). */
  function masApretada(ventanas) {
    if (!Array.isArray(ventanas) || !ventanas.length) return null;
    return ventanas.reduce((a, b) => (Number(b.usado) > Number(a.usado) ? b : a));
  }

  /* Texto largo de un estado sin barras (detalle de la cuenta). */
  function textoEstado(uso) {
    switch (uso && uso.estado) {
      case 'token_vencido': return _t('Se actualiza sola la próxima vez que uses esta cuenta.');
      case 'sin_credencial': return _t('Se perdió la sesión de esta cuenta: volvé a iniciarla.');
      case 'sin_datos': return _t('El proveedor no devolvió datos de uso para este plan.');
      case 'error': return _t('No se pudo consultar el uso ahora. Probá actualizar en un rato.');
      case 'no_soportado': return _t('Este CLI no informa cuánto te queda de cuota.');
      default: return '';
    }
  }

  /* Texto corto de la fila (cuando no hay barras que mostrar). */
  function textoCorto(uso) {
    if (!uso) return _t('Consultando…');
    switch (uso.estado) {
      case 'ok': return (uso.ventanas || []).length ? '' : _t('Sin datos de uso');
      case 'token_vencido': return _t('Uso sin actualizar');
      case 'sin_credencial': return _t('Falta iniciar sesión');
      case 'error': return _t('No se pudo consultar el uso');
      case 'no_soportado': return _t('Este CLI no informa su uso');
      default: return _t('Sin datos de uso');
    }
  }

  /* El uso de UNA cuenta dentro del mapa {account_id: uso} de /api/cuentas/uso.
     null = todavía cargando. Sin entrada: el server no la midió — un CLI que
     informa su cupo queda "sin datos"; uno que no, "no soportado". */
  function usoDeCuenta(mapa, cuenta) {
    if (!mapa) return null;
    const u = cuenta ? mapa[String(cuenta.id)] : null;
    if (u && typeof u === 'object') return u;
    return { estado: soportaUso(cuenta && cuenta.tipo) ? 'sin_datos' : 'no_soportado', ventanas: [] };
  }

  /* "max" → "Max", "team_premium" → "Team premium". Vacío si no hay plan. */
  function nombrePlan(plan) {
    const s = String(plan ?? '').trim().replace(/[_-]+/g, ' ');
    return s ? s[0].toUpperCase() + s.slice(1) : '';
  }

  /* Cuándo se midió el uso que se está mostrando: el `visto` MÁS VIEJO de lo que
     vino de la API del proveedor (el server lo cachea 60 s). Lo que sale de la
     sesión del CLI (fuente 'sesion') es otro dato (puede tener días) y no cuenta.
     Sin nada medible → `respaldo` (cuándo llegó la respuesta). Epoch ms o null. */
  function medidoEn(mapa, respaldo = null) {
    let min = null;
    Object.values(mapa || {}).forEach((u) => {
      if (!u || u.fuente === 'sesion' || u.estado === 'no_soportado' || !u.visto) return;
      const t = new Date(u.visto).getTime();
      if (!isNaN(t) && (min === null || t < min)) min = t;
    });
    return min ?? respaldo;
  }

  /* «Actualizado hace 12 s» / «… hace 3 min» / «… hace 2 h». '' sin fecha. */
  function actualizadoHace(ts, ahora = Date.now()) {
    if (ts == null || isNaN(Number(ts))) return '';
    const s = Math.max(0, Math.round((ahora - Number(ts)) / 1000));
    if (s < 60) return _t('Actualizado hace {n} s').replace('{n}', s);
    if (s < 3600) return _t('Actualizado hace {n} min').replace('{n}', Math.floor(s / 60));
    return _t('Actualizado hace {n} h').replace('{n}', Math.floor(s / 3600));
  }

  /* ── Las barras ──
     opts.compacto = la fila de la lista: una mini-barra por ventana (etiqueta
     corta + %); el detalle completo (sin compacto) lleva etiqueta, barra,
     «N% usado» y «se reinicia en …». Sin datos → un texto corto y honesto.
     La barra se llena con lo USADO (verde → ámbar ≥70% → rojo ≥90%). */
  function htmlVentanas(uso, opts = {}) {
    const ahora = opts.ahora || Date.now();
    const compacto = !!opts.compacto;
    const ventanas = (uso && uso.estado === 'ok' && Array.isArray(uso.ventanas)) ? uso.ventanas : [];
    if (!ventanas.length) {
      const msg = compacto ? textoCorto(uso) : (textoEstado(uso) || textoCorto(uso));
      const cls = !uso ? ' cargando' : '';
      return `<span class="cu-vs vacio${compacto ? ' compacto' : ''}${cls}">${_esc(msg)}</span>`;
    }
    if (compacto) {
      return `<span class="cu-vs compacto">${ventanas.map((v) => {
        const p = _pct(v.usado);
        const falta = faltaPara(v.reinicia, ahora);
        const tip = [etiquetaCorta(v), _t('{n}% usado').replace('{n}', p),
          falta ? _t('se reinicia en {t}').replace('{t}', falta) : ''].filter(Boolean).join(' · ');
        return `<span class="cu-m ${nivel(v.usado)}" data-tip="${_esc(tip)}">
            <span class="cu-m-t"><span class="cu-m-l">${_htmlEtiqueta(v)}</span><span class="cu-m-p">${p}%</span></span>
            <span class="cu-bar" aria-hidden="true"><i style="width:${p}%"></i></span>
          </span>`;
      }).join('')}</span>`;
    }
    const filas = ventanas.map((v) => {
      const p = _pct(v.usado);
      const falta = faltaPara(v.reinicia, ahora);
      return `<div class="cu-v ${nivel(v.usado)}">
          <span class="cu-v-l">${_htmlEtiqueta(v)}</span>
          <span class="cu-bar" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p}"
                aria-label="${_esc(etiquetaCorta(v))}"><i style="width:${p}%"></i></span>
          <span class="cu-v-p">${_esc(_t('{n}% usado').replace('{n}', p))}</span>
          <span class="cu-v-r">${falta ? _esc(_t('se reinicia en {t}').replace('{t}', falta)) : ''}</span>
        </div>`;
    }).join('');
    const nota = uso.fuente === 'sesion'
      ? `<p class="cu-vs-nota">${_esc(_t('Dato de la última sesión del CLI'))}</p>` : '';
    return `<div class="cu-vs">${filas}${nota}</div>`;
  }

  const api = {
    TIPOS_USO, soportaUso, nivel, restante, faltaPara, etiquetaCorta, masApretada,
    textoEstado, textoCorto, usoDeCuenta, nombrePlan, medidoEn, actualizadoHace, htmlVentanas,
  };
  global.JarvisUsoCuentas = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
