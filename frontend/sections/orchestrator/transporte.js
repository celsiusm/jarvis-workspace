// JARVIS — window.JarvisChat: the conversation with Jarvis, without its look (orchestrator.js
// paints it when its tab is opened). One per project: what was said, what waits its turn and
// the question on its way. The answer is born on the server and outlives this page
// (core/orq_turno.py): after a reload, or a cut, it is followed again from the beginning.
//
//   message = { id, rol: 'persona' | 'jarvis' | 'aviso', texto, ts, adjuntos: [{ nombre, tipo, ruta }],
//               terminales: [{ id, nombre }] it opened, error: code (orchestrator-pure.js remedio) }
//   ver() → { pid, hilo, cola, turno, vivo, linea }      window event `jw-jarvis` when it changes
(function (global) {
  'use strict';

  const t = (s) => (typeof s === 'string' && s && global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const URL_ = '/api/orchestrator/chat-stream';
  const QUEDAN = 60, LARGO = 8000;
  const NO_HAY = 'No se pudo hablar con Jarvis. Probá de nuevo en un momento.';
  const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
  const nuevoId = () => global.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const _pid = () => { const p = global.JarvisShell?.proyecto?.(); return p == null ? null : String(p); };

  // ── Kept in this browser, shared by its windows ────────────────────
  const _todos = new Map();          // pid → { hilo, cola, turno } + what only this window knows: { vivo, linea, sigue }
  const clave = (pid) => `jarvis.chat.${pid}`;
  let _sinDisco = false;

  function _leer(pid) {
    if (_sinDisco) return null;
    try {
      const v = JSON.parse(localStorage.getItem(clave(pid)) || 'null');
      const de = (l) => (Array.isArray(l) ? l : []).filter((m) => m && typeof m.texto === 'string' && typeof m.rol === 'string')
        .map((m, i) => ({ ...m, id: m.id || `v${i}`, rol: m.rol === 'user' ? 'persona' : m.rol }));
      return { hilo: de(Array.isArray(v) ? v : v?.hilo), cola: de(v?.cola), turno: v?.turno || null };
    } catch { return null; }
  }
  function _de(pid) {
    if (!_todos.has(pid)) _todos.set(pid, { hilo: [], cola: [], turno: null, vivo: '', linea: '', sigue: null, ..._leer(pid) });
    return _todos.get(pid);
  }
  const _avisar = (pid) => { if (pid === _pid()) global.dispatchEvent(new CustomEvent('jw-jarvis')); };
  /** Every change: over what another window may have written meanwhile. */
  function _cambiar(pid, hacer) {
    const s = Object.assign(_de(pid), _leer(pid));
    hacer(s);
    try {
      localStorage.setItem(clave(pid), JSON.stringify({ turno: s.turno, cola: s.cola,
        hilo: s.hilo.slice(-QUEDAN).map((m) => ({ ...m, texto: m.texto.slice(0, LARGO) })) }));
    } catch { _sinDisco = true; }       // no storage: it lasts as long as the page
    _avisar(pid);
    return s;
  }
  global.addEventListener('storage', (e) => {
    const pid = _pid();
    if (pid === null || e.key !== clave(pid)) return;
    Object.assign(_de(pid), _leer(pid));
    _avisar(pid);
    _seguir(pid);
  });

  // ── Asking ─────────────────────────────────────────────────────────
  /** Sends it, or leaves it waiting if Jarvis is still answering. */
  function enviar(x) {
    const { texto = '', adjuntos = [] } = typeof x === 'string' ? { texto: x } : x;
    const pid = _pid();
    if (pid === null || (!texto && !adjuntos.length)) return false;
    _cambiar(pid, (s) => s.cola.push({ id: nuevoId(), rol: 'persona', texto, ts: Date.now(),
      ...(adjuntos.length ? { adjuntos: adjuntos.map(({ nombre, tipo, ruta }) => ({ nombre, tipo, ruta })) } : {}) }));
    _avanzar(pid);
    return true;
  }

  /** The first one that waits, if nothing is being answered. */
  function _avanzar(pid) {
    let m = null;
    _cambiar(pid, (s) => {
      if (s.turno || !s.cola.length) return;
      m = s.cola.shift();
      s.hilo.push(m); s.turno = m.id;
    });
    if (m) _preguntar(pid, m);
  }

  const _cuerpo = (pid, m) => {
    const { hilo } = _de(pid);
    const antes = hilo.slice(0, hilo.findIndex((x) => x.id === m.id)).slice(-12)
      .map((x) => ({ role: x.rol === 'persona' ? 'user' : 'assistant', content: x.texto.slice(0, 4000) }));
    // As written: Jarvis reads by itself the files the person mentions or attaches.
    return { project_id: Number(pid), message: m.texto, turno: m.id, lang: global.JarvisI18n?.lang?.() === 'es' ? 'es' : 'en',
      ...(antes.length ? { historial: antes } : {}), ...(m.adjuntos ? { adjuntos: m.adjuntos.map((a) => a.ruta) } : {}) };
  };

  async function _preguntar(pid, m) {
    const s = _de(pid);
    s.sigue = m.id; s.vivo = ''; s.linea = '';
    for (;;) {
      let res = null;
      try {
        res = await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(_cuerpo(pid, m)) });
      } catch { /* it may have arrived all the same: _contar looks for it */ }
      if (!res || res.ok) { await _contar(pid, m.id, res, !res); return; }
      const d = (await res.json().catch(() => ({}))).detail;
      if (d?.error === 'ocupado') {               // another browser is asking in this project
        s.linea = t('Terminando otro pedido'); _avisar(pid);
        await _oir(await fetch(`${URL_}/${pid}/${encodeURIComponent(d.turno)}`).catch(() => null), () => {});
        await pausa(300);
        if (_de(pid).turno !== m.id) return;
        s.linea = '';
        continue;
      }
      const dicho = typeof d === 'string' ? d : d?.message;
      _terminar(pid, m.id, { texto: dicho || t(NO_HAY), error: d?.error || 'otro' });
      return;
    }
  }

  /** A question on its way that this window isn't following: after a reload, or asked in another one. */
  function _seguir(pid) {
    const s = _de(pid);
    if (s.turno && s.sigue !== s.turno) { s.sigue = s.turno; s.vivo = ''; s.linea = ''; _contar(pid, s.turno, null); }
    else if (!s.turno && s.cola.length) _avanzar(pid);
  }

  // ── The answer ─────────────────────────────────────────────────────
  /** Hands each event of a stream to `dar`. True = it was told to the end. */
  async function _oir(res, dar) {
    if (!res?.ok || !res.body) return false;
    const lector = res.body.getReader(), dec = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { done, value } = await lector.read();
        if (done) return false;
        buf += dec.decode(value, { stream: true });
        for (let i; (i = buf.indexOf('\n\n')) >= 0; buf = buf.slice(i + 2)) {
          if (!buf.startsWith('data:')) continue;
          const ev = JSON.parse(buf.slice(5, i));
          if (ev.type === 'fin') return true;
          dar(ev);
        }
      }
    } catch { return false; }
  }

  const _HACE = { Read: 'Leyendo {x}', Grep: 'Buscando {x}', Glob: 'Buscando {x}' };
  const _progreso = (ev) => {
    const x = String(ev.detalle || '').split('/').slice(-2).join('/');
    return x && _HACE[ev.herramienta] ? t(_HACE[ev.herramienta]).replace('{x}', () => x) : '';
  };

  /** Follows the answer to `turno` from the beginning until it ends; `res` = its stream, if
   *  there is one open. The network blinks and the server restarts: it is picked up again.
   *  `dudosa`: maybe the question never arrived. */
  async function _contar(pid, turno, res, dudosa) {
    const s = _de(pid), recien = !!res;
    let fin = null, cortado = false;
    for (let intento = 0; ; intento++) {
      let texto = '';
      const alDia = () => { if (s.sigue === turno) { s.vivo = texto; _avisar(pid); } };
      if (!res) res = await fetch(`${URL_}/${pid}/${encodeURIComponent(turno)}`).catch(() => null);
      if (await _oir(res, (ev) => {
        if (ev.type === 'token') { texto += ev.chunk; alDia(); }
        else if (ev.type === 'reinicio') { texto = ''; alDia(); }        // a new message: the last one is the answer
        else if (ev.type === 'progreso') { if (s.sigue === turno) { s.linea = _progreso(ev); _avisar(pid); } }
        else if (ev.type === 'done') fin = { texto: ev.response || texto, terminales: (ev.created_terminals || []).map(({ id, nombre }) => ({ id, nombre })), cerradas: ev.cerradas };
        else if (ev.type === 'cancelado') fin = { texto, frenado: true };
        else if (ev.type === 'error') fin = { texto: [texto, ev.detail || t('Jarvis no pudo contestar.')].filter(Boolean).join('\n\n'), error: ev.codigo || 'otro' };
      })) break;
      // 404: it isn't there. It may be on its way (another window has just asked it), or lost
      // with the server.
      if (_de(pid).turno !== turno || intento >= (res?.status === 404 ? 2 : 20)) { cortado = true; break; }
      res = null;
      await pausa(Math.min(600 * (intento + 1), 3000));
    }
    if (cortado && !fin) fin = { texto: t(dudosa ? NO_HAY : 'La respuesta se cortó.'), error: 'corte' };
    _terminar(pid, turno, fin || { texto: '' });
    // Only the one who saw it happen offers to undo it: after a reload it is already old.
    if (recien && fin?.cerradas?.length) _ofrecerDeshacer(fin.cerradas);
  }

  function _terminar(pid, turno, { texto, terminales, error, frenado }) {
    const yo = _de(pid);
    if (yo.sigue === turno) Object.assign(yo, { sigue: null, vivo: '', linea: '' });
    let nueva = false;
    _cambiar(pid, (s) => {
      if (s.turno === turno) s.turno = null;
      const i = s.hilo.findIndex((m) => m.id === turno);
      // The conversation it belonged to is gone, or another window already wrote it.
      if (i < 0 || s.hilo.some((m) => m.a === turno)) return;
      const trae = [];
      if (texto) trae.push({ id: nuevoId(), a: turno, rol: 'jarvis', texto, ts: Date.now(), ...(error ? { error } : {}), ...(terminales?.length ? { terminales } : {}) });
      if (frenado) trae.push({ id: nuevoId(), a: turno, rol: 'aviso', texto: t('Lo frenaste'), ts: Date.now() });
      s.hilo.push(...trae);
      nueva = trae.length > 0;
    });
    if (nueva && pid === _pid()) global.JarvisDock?.notify?.('jarvis');
    _avanzar(pid);
  }

  function _ofrecerDeshacer(ids) {
    const uno = ids.length === 1 && global.JarvisEstados?.fila?.(ids[0])?.nombre;
    global.toast?.(uno ? t('Jarvis cerró {n}').replace('{n}', () => uno) : t('Jarvis cerró {n} terminales').replace('{n}', ids.length), 'info', 10000,
      { asunto: 'terminal-cerrada', accion: { texto: t('Deshacer'), alHacer: async () => {
        for (const id of ids) {
          const r = await fetch(`/api/terminals/${id}/restaurar`, { method: 'POST' }).catch(() => null);
          if (!r?.ok) { global.toast?.(t('No se pudo traer de vuelta: {m}').replace('{m}', () => `#${id}`), 'error'); return; }
        }
      } } });
  }

  // ── What the person does with it ───────────────────────────────────
  function parar() {
    const pid = _pid();
    if (_de(pid).turno) fetch(`${URL_}/${pid}/parar`, { method: 'POST' }).catch(() => { /* nobody to stop */ });
  }
  /** Takes out one that waits, to change it: resolves to it. */
  function sacar(id) {
    let m = null;
    _cambiar(_pid(), (s) => { const i = s.cola.findIndex((x) => x.id === id); if (i >= 0) [m] = s.cola.splice(i, 1); });
    return m;
  }
  /** Asks again in place: the failed answer goes. */
  function reintentar(id) {
    const pid = _pid();
    let m = null;
    _cambiar(pid, (s) => {
      const mala = s.hilo.find((x) => x.id === id);
      const i = s.hilo.findIndex((x) => x.id === mala?.a);
      if (i < 0 || s.turno) return;
      const [q] = s.hilo.splice(i, 1);
      s.hilo = s.hilo.filter((x) => x.a !== q.id);
      m = { ...q, id: nuevoId(), ts: Date.now() };
      s.cola.unshift(m);
    });
    if (m) _avanzar(pid);
  }
  function nueva() {
    const pid = _pid();
    let antes = null;
    parar();
    _cambiar(pid, (s) => {
      antes = { hilo: s.hilo, cola: s.cola };
      if (s.turno) antes.hilo = [...s.hilo, { id: nuevoId(), a: s.turno, rol: 'aviso', texto: t('Lo frenaste'), ts: Date.now() }];
      s.hilo = []; s.cola = []; s.turno = null;
    });
    Object.assign(_de(pid), { sigue: null, vivo: '', linea: '' });
    _avisar(pid);
    if (!antes.hilo.length) return;
    global.toast?.(t('Empezaste una conversación nueva'), 'info', 10000, { asunto: 'jarvis-nueva', accion: { texto: t('Deshacer'), alHacer: () => {
      _cambiar(pid, (s) => { s.hilo = [...antes.hilo, ...s.hilo]; s.cola = [...antes.cola, ...s.cola]; });
      _seguir(pid);
    } } });
  }

  /** What reaches the conversation by itself: a line of text. */
  function agregar(texto) {
    const pid = _pid();
    if (pid === null || !texto) return;
    _cambiar(pid, (s) => {
      if (s.hilo.some((m) => m.rol === 'aviso' && m.texto === texto && Date.now() - m.ts < 5000)) return;      // told by another window
      s.hilo.push({ id: nuevoId(), rol: 'aviso', texto, ts: Date.now() });
    });
    global.JarvisDock?.notify?.('jarvis');
  }

  global.JarvisChat = {
    enviar, parar, sacar, reintentar, nueva, agregar,
    /** The open project's one; what was on its way when the page left goes on. */
    restaurar() { const pid = _pid(); if (pid === null) return; _avisar(pid); _seguir(pid); },
    ver: () => { const pid = _pid(); return { pid, ...(pid === null ? { hilo: [], cola: [], turno: null, vivo: '', linea: '' } : _de(pid)) }; },
    caja: () => global.JarvisChatVista?.caja?.() || null,
  };

  // The terminals Jarvis opened report back: one line when they finish, get stuck or fail.
  global.JarvisEventos?.on('orquestador_mensaje', (d) => agregar(d.message));
  global.JarvisEventos?.on('task_event', (d) => {
    if (d.origen !== 'jarvis' || d.terminal_id == null) return;
    const frase = d.event === 'TASK_DONE' ? '{n} terminó su tarea.' : d.event === 'TASK_BLOCKED' ? '{n} se trabó: {m}' : '{n} tuvo un error: {m}';
    agregar(t(frase).replace('{n}', () => d.terminal_nombre || `#${d.terminal_id}`).replace('{m}', () => String(d.motivo || '').trim() || '—'));
  });
})(window);
