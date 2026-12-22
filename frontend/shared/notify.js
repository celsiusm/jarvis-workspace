// JARVIS — window.JarvisNotify: the one way to tell the person that something needs them, or
// ended, while they aren't looking: a sound, the title of the tab and, if they turned them
// on (Ajustes → Avisos y voz), a system notification that takes them there. On screen,
// nothing: the state is already on the terminal's header and on its row.
//
//   JarvisNotify.avisar({ titulo, cuerpo, clave, tono: 'fin' | 'espera', alHacer })
//   JarvisNotify.pedirPermiso() → Promise<bool>   from a click: the browser asks
//
// The terminals of every project arrive as `terminal_estado` (shell/estados.js paints them).
(function (global) {
  'use strict';

  const DICE = { espera: '{n} te espera', error: '{n} tuvo un error', fin: '{n} terminó' };

  /** What a state says when it is news: {titulo, cuerpo, tono} or null. `antes` = the last
   *  one told of that terminal. A new question in the same terminal is news too. PURE. */
  function noticia(d, antes, proyecto, tr = (s) => s) {
    const frase = DICE[d.marca];
    if (!frase || (antes && antes.marca === d.marca && antes.porque === (d.porque || ''))) return null;
    return { titulo: tr(frase).replace('{n}', () => d.terminal_nombre || 'Terminal'), tono: d.marca === 'fin' ? 'fin' : 'espera',
      cuerpo: [d.marca === 'fin' ? '' : d.porque, proyecto].filter(Boolean).join('\n') };
  }

  const pure = { noticia };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  const t = (s) => global.JarvisI18n?.t?.(s) ?? s;
  const con = (s, datos) => Object.entries(datos).reduce((x, [k, v]) => x.replace(`{${k}}`, () => v), t(s));
  const K_SO = 'jarvis.notif.os', K_MIRANDO = 'jarvis.mirando';
  const leer = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const guardar = (k, v) => { try { localStorage.setItem(k, v); } catch { /* no storage */ } };
  const mirando = () => !document.hidden && document.hasFocus();

  // ── The title of the tab: the news while away, the usual one on coming back ──
  let _base = null, _puesto = '', _urge = false;
  function _titulo(texto, urge) {
    if (_base === null) _base = document.title;
    else if (document.title !== _puesto) _base = document.title;       // the project changed meanwhile
    if (_urge && !urge && _puesto) return;                             // «needs you» isn't covered by «finished»
    _urge = urge;
    document.title = _puesto = texto;
  }
  function _volver() {
    if (_base === null) return;
    if (document.title === _puesto) document.title = _base;
    _base = null; _puesto = ''; _urge = false;
  }

  function _decir({ titulo, cuerpo = '', clave = titulo, tono = 'fin', alHacer }) {
    if (tono === 'fin') global.JarvisSonido?.termino(clave); else global.JarvisSonido?.necesita();
    if (mirando()) return;
    _titulo(titulo, tono !== 'fin');
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || leer(K_SO) !== '1') return;
    try {
      const n = new Notification(titulo, { body: cuerpo, tag: `jarvis-${clave}`, renotify: true });
      n.onclick = () => { window.focus(); n.close(); alHacer?.(); };
    } catch { /* the system may refuse: the title already says it */ }
  }

  // With Jarvis open in several windows only one speaks: the one being looked at, or any.
  function avisar(x) {
    if (mirando()) { guardar(K_MIRANDO, String(Date.now())); _decir(x); return; }
    setTimeout(() => {
      if (Date.now() - Number(leer(K_MIRANDO) || 0) < 1000) return;
      if (!navigator.locks) { _decir(x); return; }
      navigator.locks.request(`jarvis-aviso-${x.clave || x.titulo}`, { ifAvailable: true }, async (mio) => {
        if (!mio) return;
        _decir(x);
        await new Promise((ok) => setTimeout(ok, 2000));
      });
    }, 250);
  }

  async function pedirPermiso() {
    try { return typeof Notification !== 'undefined' && (await Notification.requestPermission()) === 'granted'; } catch { return false; }
  }

  const _antes = new Map();       // terminal → the last state told
  function _estado(d) {
    const k = String(d.terminal_id), antes = _antes.get(k);
    _antes.set(k, { marca: d.marca, porque: d.porque || '' });
    const proyecto = global.JarvisLista?.todos?.().find((p) => String(p.id) === String(d.project_id))?.nombre || '';
    const x = noticia(d, antes, proyecto, t);
    if (x) avisar({ ...x, clave: `t${k}`, alHacer: () => global.JarvisIrATerminal?.(d.project_id, d.terminal_id) });
  }

  // ── Accounts and voice: things that happened by themselves and leave something to do ──
  const _nombre = (d) => d.terminal_nombre || global.JarvisTarjetas?.nombre?.(d.terminal_id) || 'Terminal';
  const _cuentas = () => ({ accion: { texto: t('Ver cuentas'), alHacer: () => global.JarvisSettings?.open?.('cuentas') } });
  const EVENTOS = {
    limite_sin_cuenta: (d) => global.toast?.(con('{n} se quedó sin cuota. Conectá otra cuenta o esperá a que se renueve.', { n: _nombre(d) }), 'warning', 9000, _cuentas()),
    cuenta_rotada: (d) => global.toast?.(con('{n} llegó al límite y pasó a tu cuenta «{a}».', { n: _nombre(d), a: d.a_label || '?' }), 'info', 6000),
    agente_no_siguio: (d) => global.toast?.(con('{n} cambió de cuenta, pero no pudo seguir sola: {m}.', { n: _nombre(d), m: d.motivo || '?' }), 'warning', 9000),
    cuenta_agregada: (d) => {
      global.toast?.(con('Cuenta conectada: {x}', { x: d.label || d.email || d.tipo }), 'success');
      global.JarvisSettings?.onCuentaAgregada?.(d);
    },
    voz_motor: (d) => {
      global.JarvisSettings?.refrescar?.('avisos');      // the row said it was downloading
      if (!d.ok) { global.toast?.(d.error, 'error', 12000); return; }
      global.toast?.(leer('jarvis.voz.tecla') === '1' ? con('La voz está lista: mantené {k} y hablá.', { k: global.JarvisControls.label('mic-ptt') })
        : t('La voz está lista.'), 'success', 9000);
    },
  };

  document.addEventListener('visibilitychange', () => { if (!document.hidden) _volver(); });
  window.addEventListener('focus', _volver);
  document.addEventListener('DOMContentLoaded', () => {
    const on = global.JarvisEventos?.on;
    if (!on) return;
    on('terminal_estado', _estado);
    for (const [k, fn] of Object.entries(EVENTOS)) on(k, fn);
    for (const k of ['cuenta_agregada', 'cuenta_watch_timeout', 'cuentas_update']) on(k, () => global.JarvisSettings?.refrescar?.('cuentas'));
  });

  global.JarvisNotify = { _pure: pure, avisar, pedirPermiso };
})(typeof window !== 'undefined' ? window : globalThis);
