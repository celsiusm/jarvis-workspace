'use strict';
/* JARVIS — how much of a subscription is used, in words (Ajustes → Cuentas y modelos).
   Pure (Node tests); cuentas.js paints. Data: GET /api/cuentas/uso
   (plotspace/core/uso_suscripcion.py): {estado, ventanas, plan, fuente}; a window is
   {clave, modelo, usado (0-100), reinicia (ISO|null)}. Claude may send several 'semana',
   one per model besides the general one. */
(function (global) {
  const _t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);

  /* The CLIs that say how much is left. One of these without an entry yet = «no data»;
     any other = it doesn't tell. */
  const TIPOS_USO = ['claude', 'codex', 'grok', 'antigravity', 'cursor'];

  const pct = (usado) => Math.min(100, Math.max(0, Math.round(Number(usado) || 0)));
  /** Almost nothing left: the only case that gets a color. */
  const casiSinCuota = (uso) => !!(uso && uso.estado === 'ok' && (uso.ventanas || []).some((v) => pct(v.usado) >= 90));

  /** «2 h 10 min», «3 d 4 h», «12 min» until `iso`; null without a date or once it passed. */
  function faltaPara(iso, ahora = Date.now()) {
    const t = iso ? new Date(iso).getTime() : NaN;
    if (isNaN(t) || t <= ahora) return null;
    const min = Math.max(1, Math.round((t - ahora) / 60000));
    const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
    if (d) return h ? `${d} d ${h} h` : `${d} d`;
    if (h) return m ? `${h} h ${m} min` : `${h} h`;
    return `${m} min`;
  }

  const _DE = { '5h': '{n} % de la sesión', sesion: '{n} % de la sesión', semana: '{n} % de la semana', mes: '{n} % del mes',
    dia: '{n} % del día', periodo: '{n} % del período' };
  /** «42 % de la sesión», «3 % de la semana (Opus)». */
  function parte(v) {
    const clave = String((v && v.clave) || '').trim(), k = clave.toLowerCase();
    const generica = /^(\d+)\s*([hd])$/.exec(k);
    let s;
    if (_DE[k]) s = _t(_DE[k]);
    else if (generica) s = _t(generica[2] === 'h' ? '{n} % de las {c} h' : '{n} % de los {c} días').replace('{c}', generica[1]);
    else s = _t('{n} % de {c}').replace('{c}', () => v.etiqueta || v.label || clave || _t('la cuota'));
    s = s.replace('{n}', pct(v.usado));
    const modelo = String(v.modelo || '').trim();
    return modelo ? `${s} (${modelo})` : s;
  }

  const lista = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${_t('y')} ${xs[xs.length - 1]}`);

  const _SIN = {
    token_vencido: 'El uso se actualiza la próxima vez que trabajes con esta cuenta.',
    sin_credencial: 'Se cerró la sesión de esta cuenta. Volvé a iniciarla.',
    error: 'No se pudo consultar el uso.',
  };
  /** The line under an account. `uso` null = still asking. '' = nothing worth saying. */
  function enPalabras(uso, ahora = Date.now()) {
    if (!uso) return _t('Consultando el uso…');
    const vs = uso.estado === 'ok' ? (uso.ventanas || []) : [];
    if (!vs.length) return _t(_SIN[uso.estado] || '');
    const partes = vs.map((v) => {
      const f = faltaPara(v.reinicia, ahora);
      return parte(v) + (f ? ` (${_t('se renueva en {t}').replace('{t}', f)})` : '');
    });
    return _t('Usaste {x}.').replace('{x}', () => lista(partes));
  }

  /** The entry of ONE account in the map of /api/cuentas/uso; null = still loading. */
  function usoDeCuenta(mapa, cuenta) {
    if (!mapa) return null;
    const u = mapa[String(cuenta.id)];
    return u && typeof u === 'object' ? u : { estado: TIPOS_USO.includes(cuenta.tipo) ? 'sin_datos' : 'no_soportado', ventanas: [] };
  }

  /** «max_20x» → «Max 20x». */
  function nombrePlan(plan) {
    const s = String(plan ?? '').trim().replace(/[_-]+/g, ' ');
    return s ? s[0].toUpperCase() + s.slice(1) : '';
  }

  const api = { casiSinCuota, faltaPara, parte, enPalabras, usoDeCuenta, nombrePlan };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.JarvisUsoCuentas = api;
})(typeof window !== 'undefined' ? window : globalThis);
