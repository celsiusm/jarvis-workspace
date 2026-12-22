// JARVIS — window.JarvisEventos: the live channel of the open project (/ws/events/{id}).
// One table says what each kind of message does; a section that owns one adds it with
// `JarvisEventos.on(type, fn)`. Some messages are about every project (terminal_estado,
// proyecto_atencion, projects_update).
(function (global) {
  'use strict';

  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const _tabla = new Map();        // type → [handlers]
  function on(tipo, fn) { if (!_tabla.has(tipo)) _tabla.set(tipo, []); _tabla.get(tipo).push(fn); }
  function onVarios(tipos, fn) { tipos.forEach((x) => on(x, fn)); }

  // ── The socket ─────────────────────────────────────────────────────
  let _ws = null, _pid = null, _intentos = 0, _boot = null, _avisoTope = false;

  function conectar(pid) {
    if (pid != null) _pid = pid;
    if (_ws) {
      // Silence the old one before closing it: its late onclose would schedule a
      // reconnection over the socket of the new project.
      const viejo = _ws;
      viejo.onopen = viejo.onmessage = viejo.onerror = viejo.onclose = null;
      try { viejo.close(); } catch { /* already closed */ }
    }
    const ws = _ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/events/${_pid}`);
    ws.onopen = () => { _intentos = 0; global.WsStatus?.set?.('conectado'); };
    ws.onerror = () => { global.WsStatus?.set?.('caido'); };
    ws.onmessage = (e) => {
      let d;
      try { d = JSON.parse(e.data); } catch { return; }
      recibir(d);
    };
    ws.onclose = (e) => {
      global.WsStatus?.set?.('reconectando');
      global.JarvisUpdater?.avisarPosibleCaida?.();      // did the server die, or only the socket?
      let espera;
      if (e?.code === 1013) {                            // too many sockets: insisting doesn't free any
        if (!_avisoTope) { _avisoTope = true; global.toast?.(t('Demasiadas conexiones abiertas: cerrá alguna pestaña.'), 'info'); }
        espera = 30000;
      } else {
        _avisoTope = false;
        espera = global.WsStatus?._pure?.proximoDelay?.(_intentos++) ?? 3000;
      }
      setTimeout(() => { if (_ws === ws && ws.readyState !== WebSocket.OPEN) conectar(); }, espera);
    };
  }

  // A hidden tab's timers run once a minute: coming back doesn't wait for the next try.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && _ws?.readyState === WebSocket.CLOSED) { _intentos = 0; conectar(); }
  });

  function recibir(d) {
    // Persistent agents: their events belong to the agents module.
    if (global.JarvisAgentes?.TIPOS_WS?.has(d.type)) { global.JarvisAgentes.evento(d); return; }
    for (const fn of _tabla.get(d.type) || []) {
      try { fn(d); } catch (e) { console.error(`[eventos] ${d.type}`, e); }
    }
  }

  // ── What each message does ─────────────────────────────────────────
  const _nombre = (d) => d.terminal_nombre || global.JarvisTarjetas?.nombre?.(d.terminal_id) || `Terminal ${d.terminal_id}`;
  const _chequearVersion = () => global.JarvisUpdater?.chequear?.();
  // Something happened in a terminal the person may not be looking at.
  function _aviso(tid, tipo, evento) {
    global.TerminalAura?.notificar?.(evento, tid);
    global.JarvisTarjetas?.evento?.(tid, tipo);
  }
  const _notificar = (d, tipo) => global.JarvisNotify?.avisar?.({ tipo, nombre: _nombre(d), sonidoOn: global.JarvisSonido?.get() });

  // The server restarted (an update): reload once it has its tmux sessions back; before
  // that the terminals would come back black.
  on('hola', (d) => {
    if (_boot && d.boot_id !== _boot) {
      Promise.resolve(global.JarvisUpdater.recargarCuandoListo()).catch(() => location.reload());
      return;
    }
    _boot = d.boot_id;
  });
  // A commit is not «finished»: agents commit many times along a task. Only the version row looks.
  onVarios(['codigo_commiteado', 'actualizacion_disponible'], _chequearVersion);

  // The state of some terminal changed: one reading of the list for a burst of events.
  let _deb = 0;
  function pedirNiveles() { clearTimeout(_deb); _deb = setTimeout(() => global.JarvisSidebar?.refrescar?.(), 300); }
  onVarios(['agente_termino', 'agente_espera', 'agente_trabajando', 'task_event', 'cuenta_rotada', 'limite_sin_cuenta',
    'agente_no_siguio', 'dev_server_detectado', 'dev_server_caido', 'live_update', 'agentes_update'], pedirNiveles);

  on('task_event', (d) => {
    const bien = d.event === 'TASK_DONE';
    if (bien) global.JarvisSonido?.termino(d.terminal_id); else global.JarvisSonido?.evento(d.event);
    if (d.terminal_id == null) return;
    if (bien) global.JarvisDock?.notify?.('review', 1);
    _aviso(d.terminal_id, bien ? 'fin' : 'error', d.event);
  });
  on('agente_termino', (d) => {
    global.JarvisSonido?.termino(d.terminal_id);
    _aviso(d.terminal_id, 'fin', d.type);
    _notificar(d, 'termino');
    _chequearVersion();                 // the last one at work may have been holding the update back
  });
  on('agente_espera', (d) => {
    global.JarvisSonido?.evento('TASK_BLOCKED');
    _aviso(d.terminal_id, 'espera', d.type);
    _notificar(d, 'espera');
  });
  on('agente_trabajando', (d) => {
    global.TerminalAura?.apagar?.(d.terminal_id);
    global.JarvisTarjetas?.evento?.(d.terminal_id, '');
    _chequearVersion();
  });
  on('mailbox_aviso', (d) => _aviso(d.terminal_id, 'mensaje', d.type));

  on('limite_sin_cuenta', (d) => {
    global.JarvisSonido?.evento('TASK_BLOCKED');
    _aviso(d.terminal_id, 'espera', 'agente_espera');
    global.toast?.(t('{n} llegó al límite de uso y no hay otra cuenta de {cli} para rotar. Sumá una en Ajustes → Cuentas o esperá el reset.')
      .replace('{n}', () => _nombre(d)).replace('{cli}', () => d.tipo_ia || 'CLI'), 'warning', 9000);
  });
  on('cuenta_rotada', (d) => {
    global.toast?.(t(d.seguira ? '{n} llegó al límite de uso: rotado de {de} a {a}. Sigue solo con la cuenta nueva.'
      : '{n} llegó al límite de uso: rotado de {de} a {a}.')
      .replace('{n}', () => _nombre(d)).replace('{de}', () => d.de_label || '?').replace('{a}', () => d.a_label || '?'), 'info', 6000);
  });
  on('agente_no_siguio', (d) => {
    _aviso(d.terminal_id, 'espera', 'agente_espera');
    global.toast?.(t('{n} cambió de cuenta pero no pudo seguir solo: {m}. Escribile vos.')
      .replace('{n}', () => _nombre(d)).replace('{m}', () => d.motivo || '?'), 'warning', 9000);
  });

  // Terminals that come and go without this tab asking: an agent handed over a task, the
  // API, another window, `exit`, «Deshacer».
  on('terminal_creada', (d) => {
    if (!d.terminal || String(d.project_id) !== String(_pid) || document.getElementById(`terminal-card-${d.terminal.id}`)) return;
    global.agregarTarjetaTerminal(d.terminal);
    global.actualizarVista();
  });
  on('terminal_cerrada', (d) => { global.JarvisTarjetas?.soltar?.(d.terminal_id); pedirNiveles(); });
  on('terminal_libre', (d) => global.JarvisTarjetas?.libre?.(d.terminal_id));
  on('terminal_renombrada', (d) => global.JarvisTarjetas?.renombrada?.(d.terminal_id, d.nombre));
  on('terminal_tarea', (d) => global.QuickPicker?.avisoTarea?.(d));

  // A server came up, fell or changed. Nothing opens by itself; a page already open reloads.
  on('dev_server_detectado', (d) => global.WebPreview?.refrescarSiExiste?.(d.url));
  onVarios(['dev_server_detectado', 'dev_server_caido', 'servicios_cambio'], () => global.JarvisServicios?.refrescar?.());

  on('sistema_huerfanos', (d) => global.toast?.(t('⚠ {n} proceso(s) huérfano(s) comiendo CPU en tus proyectos (sin terminal). Revisalos con ps.')
    .replace('{n}', (d.procesos || []).length), 'warning', 9000));
  on('voz_motor', (d) => (d.ok
    ? global.toast?.(t('La voz está lista: mantené {k} y hablá.').replace('{k}', () => global.JarvisControls.label('mic-ptt')), 'success', 9000)
    : global.toast?.(d.error, 'error', 12000)));

  on('cuenta_agregada', (d) => {
    global.toast?.(t('✓ Cuenta agregada: {label}').replace('{label}', () => d.label || d.email || d.tipo), 'success');
    global.JarvisSettings?.onCuentaAgregada?.(d);
  });
  onVarios(['cuenta_agregada', 'cuenta_watch_timeout', 'cuentas_update'], () => global.JarvisSettings?.refrescar?.('cuentas'));

  global.JarvisEventos = { on, conectar, recibir, pedirNiveles };
})(window);
