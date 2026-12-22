// JARVIS — window.JarvisChat: the wire between the Jarvis panel (orchestrator.js) and the
// server. Keeps each project's thread, sends the question, streams the answer into the panel
// and applies what Jarvis did (terminals opened or closed).
(function (global) {
  'use strict';

  const t = (s) => (typeof s === 'string' && s && global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const _panel = () => global.jarvisPanel;
  const _pid = () => global.JarvisShell?.proyecto?.() ?? null;
  const _esActual = (pid) => String(pid) === String(_pid());

  let _estado = 'idle';       // idle | recording | processing
  let _enCurso = null;        // AbortController of the question on its way (one at a time)

  // ── Threads: one per project, in localStorage (last 60 messages), so they survive a reload ──
  const _hilos = {};
  const _clave = (pid) => `jarvis.chat.${pid}`;
  function _hilo(pid) {
    if (!_hilos[pid]) {
      let s = [];
      try {
        const v = JSON.parse(localStorage.getItem(_clave(pid)) || '[]');
        if (Array.isArray(v)) s = v.filter((m) => m && typeof m.rol === 'string' && typeof m.texto === 'string');
      } catch { /* blocked or broken storage: a new thread */ }
      _hilos[pid] = s;
    }
    return _hilos[pid];
  }
  function _guardar(pid) {
    try {
      const s = (_hilos[pid] || []).slice(-60).map((m) => ({ rol: m.rol, texto: String(m.texto || '').slice(0, 8000) }));
      localStorage.setItem(_clave(pid), JSON.stringify(s));
    } catch { /* no storage */ }
  }

  // The body of a message is outside the translator (data-i18n-skip): what Jarvis says is
  // translated here, what the person wrote is left alone.
  const _visible = (rol, texto) => (rol === 'jarvis' ? t(texto) : texto);
  const _rol = (rol) => (rol === 'jarvis' ? 'jarvis' : 'user');
  const _nuevoId = () => crypto.randomUUID?.() ?? String(Date.now() + Math.random());

  function _pintar(rol, texto, extras) {
    _panel()?.addMessage({ id: _nuevoId(), role: _rol(rol), content: _visible(rol, texto), ...(extras || {}) });
  }

  /** A message in the open project's thread. rol: 'user' | 'jarvis'. */
  function agregar(rol, texto, extras) {
    const pid = _pid();
    _hilo(pid).push({ rol, texto });
    _guardar(pid);
    _pintar(rol, texto, extras);
  }

  /** The panel shows the open project's thread. */
  function restaurar() {
    const pid = _pid();
    _panel()?.setMessages(_hilo(pid).map((m, i) => ({
      id: `restore-${pid}-${i}`, role: _rol(m.rol), content: _visible(m.rol, m.texto),
    })));
  }

  function nueva() {
    const pid = _pid();
    _panel()?.clearMessages?.();
    _hilos[pid] = [];
    _guardar(pid);
    caja()?.focus();
  }

  const caja = () => _panel()?.$textarea || null;

  function estado(s) {
    _estado = s;
    _panel()?.setSphereState(s === 'recording' ? 'listening' : s);
  }

  // The person is typing in another field, or inside a page of the browser tab.
  function _focoEnOtroLado() {
    const a = document.activeElement;
    if (!a || a === document.body || a === caja()) return false;
    return a.tagName === 'IFRAME' || global.FocoHover.esEditable(a);
  }
  function enfocar() { if (!_focoEnOtroLado()) caja()?.focus(); }

  // ── Sending ────────────────────────────────────────────────────────
  async function enviar(texto, imagenBase64 = null, mediaType = null) {
    if (!texto && !imagenBase64) return;
    if (_estado === 'recording' || _estado === 'processing') return;

    // The answer takes a while and the person may change project meanwhile: everything
    // (request, thread, painting) belongs to THIS one.
    const pid = _pid();
    const historial = _hilo(pid).slice(-12).map((m) => ({
      role: m.rol === 'jarvis' ? 'assistant' : 'user', content: String(m.texto || '').slice(0, 4000),
    }));
    agregar('user', texto + (imagenBase64 ? (texto ? ' ' : '') + t('[imagen adjunta]') : ''));
    estado('processing');
    const abort = new AbortController();
    _enCurso = abort;
    _panel()?.setBusy?.(true);

    try {
      // As written: Jarvis reads by itself the files the person mentions.
      const body = { project_id: parseInt(pid, 10), message: texto || '', lang: global.JarvisI18n?.lang?.() === 'es' ? 'es' : 'en' };
      if (historial.length) body.historial = historial;
      if (imagenBase64) { body.image_base64 = imagenBase64; body.media_type = mediaType || 'image/jpeg'; }

      let data;
      try {
        data = await _enVivo(body, pid, abort.signal);
      } catch (e) {
        if (e?.name === 'AbortError') { if (_esActual(pid)) agregar('jarvis', t('Cancelado.')); return; }
        // The server already gave a concrete reason: asking again would only repeat the
        // question — and, if it had started, its actions.
        if (e?.sinReintento) throw e;
        data = await _deUnaVez(body);
        if (_esActual(pid)) agregar('jarvis', data.response);
        else { _hilo(pid).push({ rol: 'jarvis', texto: data.response }); _guardar(pid); }
      }

      if (_esActual(pid)) {
        if (data.closed_all) global.cerrarTodasLasTerminales();
        if (data.created_terminals?.length) {
          data.created_terminals.forEach(global.agregarTarjetaTerminal);
          global.actualizarVista();
        }
      }
    } catch (e) {
      if (_esActual(pid)) {
        const mudo = e instanceof TypeError || /^HTTP \d/.test(e.message);   // no answer at all, or a bare code
        agregar('jarvis', t(mudo ? 'No se pudo hablar con Jarvis. Probá de nuevo en un momento.' : e.message), _remedio(e.codigo));
      }
    } finally {
      if (_enCurso === abort) _enCurso = null;
      _panel()?.setBusy?.(false);
      estado('idle');
      enfocar();
    }
  }

  const _VERBO = { Read: 'Leyendo', Grep: 'Buscando', Glob: 'Explorando' };
  function _progreso(ev) {
    const verbo = t(_VERBO[ev.herramienta] || 'Consultando');
    const det = String(ev.detalle || '').split('/').slice(-2).join('/');
    return det ? `${verbo} ${det}…` : `${verbo}…`;
  }

  async function _porQue(res) {
    const err = new Error(`HTTP ${res.status}`);
    try {
      const d = (await res.json())?.detail;
      if (typeof d === 'string') err.message = d;
      else if (d?.message) { err.message = d.message; err.codigo = d.error || null; }
    } catch { /* no body */ }
    return err;
  }

  /** POST /chat-stream, painting the answer as it comes. Resolves to the `done` event
   *  (response, created_terminals, closed_all). Throws only if nothing had arrived. */
  async function _enVivo(body, pid, signal) {
    const res = await fetch('/api/orchestrator/chat-stream', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
    });
    if (!res.ok || !res.body) {
      if (res.status >= 400 && res.status < 500) throw Object.assign(await _porQue(res), { sinReintento: true });
      throw new Error(`HTTP ${res.status}`);
    }

    const id = _nuevoId();
    let burbuja = false, texto = '', done = null, algo = false, buf = '';
    const mostrar = (s) => {
      if (!_esActual(pid)) return;
      if (!burbuja) { _pintar('jarvis', s, { id }); burbuja = true; } else _panel()?.updateMessage(id, s);
    };
    const espera = (s) => { if (_esActual(pid) && !burbuja) _panel()?.setTypingStatus?.(s); };
    const fin = (response, extras) => ({ response, actions: [], created_terminals: [], closed_all: false, extras });

    const reader = res.body.getReader();
    const dec = new TextDecoder();
    for (;;) {
      let chunk;
      try { chunk = await reader.read(); }
      catch (e) { if (e?.name === 'AbortError' || !algo) throw e; break; }
      if (chunk.done) break;
      buf += dec.decode(chunk.value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const linea = buf.slice(0, i).trim();
        buf = buf.slice(i + 2);
        if (!linea.startsWith('data:')) continue;
        let ev;
        try { ev = JSON.parse(linea.slice(5).trim()); } catch { continue; }
        algo = true;
        if (ev.type === 'token') { texto += ev.chunk; mostrar(texto); }
        else if (ev.type === 'reinicio') texto = '';        // a new message of the assistant: don't repeat the old one
        else if (ev.type === 'contexto') { if (ev.bloques?.length) espera(`${t('Mirando')}: ${ev.bloques.map(t).join(' · ')}`); }
        else if (ev.type === 'progreso') espera(_progreso(ev));
        else if (ev.type === 'done') done = ev;
        else if (ev.type === 'error') {
          // what had arrived stays; below it, what went wrong and how to fix it
          done = fin([texto, t(ev.detail || 'Jarvis no pudo contestar.')].filter(Boolean).join('\n\n'), _remedio(ev.codigo));
        }
      }
    }

    if (!done) {
      if (!algo) throw new Error('empty stream');
      done = fin([texto, t('La respuesta se cortó.')].filter(Boolean).join('\n\n'), _remedio());
    }
    mostrar(done.response || texto);
    if (done.extras && _esActual(pid)) _panel()?.updateMessage(id, done.response, done.extras);
    _hilo(pid).push({ rol: 'jarvis', texto: done.response || texto });
    _guardar(pid);
    return done;
  }

  async function _deUnaVez(body) {
    const res = await fetch('/api/orchestrator/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!res.ok) throw await _porQue(res);
    return res.json();
  }

  /** A failed answer carries the button that fixes it (orchestrator-pure.js remedio). */
  function _remedio(codigo) {
    const r = global.JarvisChatPure?.remedio?.(codigo);
    if (!r) return { error: true };
    return { error: true, accion: { texto: r.texto, alHacer: async () => {
      if (r.hacer === 'cuentas') { global.JarvisSettings?.open?.('cuentas'); return; }
      if (r.hacer === 'instalar') {
        const CI = global.JarvisCliInstalar;
        if (!CI?.cliPorId?.('claude')) await CI?.refrescar?.();
        CI?.instalar?.('claude');
        return;
      }
      // Ask again in place: the failed question and its error give way to the retry.
      const s = _hilo(_pid());
      const i = s.findLastIndex((m) => m.rol === 'user');
      if (i < 0) return;
      const [ultimo] = s.splice(i);
      restaurar();
      enviar(ultimo.texto);
    } } };
  }

  /** Files of the project for the «@» of the box. */
  async function _archivos(q) {
    try {
      const res = await fetch(`/api/projects/${_pid()}/files/tree`);
      if (!res.ok) return [];
      const F = global.JarvisAbrirRapido;
      return F.filtrar(q, F.aplanar((await res.json()).children), 12);
    } catch { return []; }
  }

  global.JarvisChat = { agregar, enviar, restaurar, nueva, estado, enfocar, caja,
    ocupado: () => !!_enCurso, mandar: () => _panel()?._send?.() };

  // What the panel asks for (orchestrator.js).
  global._orchOnSend = enviar;
  global._orchOnStop = () => _enCurso?.abort();
  global._orchOnNueva = nueva;
  global._orchGetFiles = _archivos;

  // ── What reaches the chat by itself (shell/eventos.js) ─────────────
  const _avisar = (texto) => { agregar('jarvis', texto); global.JarvisDock?.notify?.('jarvis', 1); };
  global.JarvisEventos?.on('orquestador_mensaje', (d) => _avisar(d.message));
  // The terminals Jarvis opened report back: one line when they finish, get stuck or fail.
  global.JarvisEventos?.on('task_event', (d) => {
    if (d.origen !== 'jarvis' || d.terminal_id == null) return;
    const frase = d.event === 'TASK_DONE' ? '{n} terminó su tarea.' : d.event === 'TASK_BLOCKED' ? '{n} se trabó: {m}' : '{n} tuvo un error: {m}';
    _avisar(t(frase).replace('{n}', () => d.terminal_nombre || `#${d.terminal_id}`).replace('{m}', () => String(d.motivo || '').trim() || '—'));
  });
})(window);
