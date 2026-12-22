// JARVIS — Workspace: terminales + orquestador + sidebar de proyectos

// projectId es mutable: cambia al navegar entre proyectos sin recargar
let projectId = new URLSearchParams(location.search).get('id');

// El idioma de la UI también lo usan los textos que nacen en el server
// (core/idioma_ui): se lo contamos en cada cambio, y al arrancar solo si el que
// tiene (viene en la página) es otro.
function _reportarIdioma(e) {
  try {
    const lang = window.JarvisI18n?.lang?.() === 'en' ? 'en' : 'es';
    if (!e && document.querySelector('meta[name="jw-idioma"]')?.content === lang) return;
    // Exposed so a view that repaints with server-born text (Settings) can wait
    // for the server to know the new language first.
    window._idiomaReportado = fetch('/api/system/idioma', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lang }), keepalive: true,
    }).catch(() => {});
  } catch (_) {}
}
_reportarIdioma();
window.addEventListener('jarvis:lang', _reportarIdioma);
window.JarvisCliInstalar?.init?.({ proyectoId: () => projectId });
const _bootstrapNuevo = new URLSearchParams(location.search).get('launcher') === 'nuevo';
// ?agente=<id> (agent view): the project underneath is the remembered one (or
// the most recent — resolved in inicializar). Without either, `/` picks one.
const _qAgenteInicial = window.JarvisShellPure?.leerUrl?.(location.search)?.agente || null;
if (!projectId && _qAgenteInicial) {
  try { projectId = localStorage.getItem('jarvis.shell.ultimoProyecto') || null; } catch { projectId = null; }
}
if (!projectId && !_bootstrapNuevo && !_qAgenteInicial) location.href = '/';

// ─── Referencias DOM ──────────────────────────────────────────────
const elTitulo         = document.getElementById('project-title');
const elGrid           = document.getElementById('terminals-grid');
const elVacio          = document.getElementById('terminals-empty');
const elSidebarNav     = document.getElementById('sidebar-nav');

// CTA del empty state de terminales ("+ Nueva terminal") → abre el PICKER de
// terminal rápida (crear una terminal EN el proyecto actual), NO el launcher de
// Nuevo proyecto (ese pide carpeta/ubicación = flujo de "workspaces"). Pedido del
// usuario 2026-07-06: estando en un proyecto sin terminales, el botón tiene que
// dejarte crear una terminal, no mandarte a crear otro proyecto.
// _abrirQuickPicker es function declaration (hoisted) → disponible al click.
document.getElementById('terminals-empty-cta')?.addEventListener('click', () => {
  _abrirQuickPicker();
});
// Las otras cards del "Arranque" (rediseño 2026-07-10): Jarvis / Editor.
document.getElementById('tea-card-jarvis')?.addEventListener('click', () => window.JarvisDock?.setTab?.('jarvis'));
document.getElementById('tea-card-editor')?.addEventListener('click', () => _abrirEditorWorkspace());
// Welcome without projects: «Pegar link de GitHub» opens «Nuevo proyecto» on the link field.
document.getElementById('jw-welcome-git')?.addEventListener('click', () => window.JarvisProyectoNuevo?.abrir?.({ modo: 'git' }));
// Keycaps vivas del Arranque: la tecla CONFIGURADA (no la de fábrica), y al
// cambiarla en Configuración. (Zona i18n-skip: label() ya viene traducida.)
function _teaKeycaps() {
  const kt = document.getElementById('tea-kbd-term');
  if (kt) kt.textContent = `Ctrl ${window.JarvisControls.label('quick-terminal')}`;
  const pk = document.getElementById('tea-ptt-key');
  if (pk) pk.textContent = window.JarvisControls.label('mic-ptt');
}
_teaKeycaps();
window.addEventListener('jw-controles', _teaKeycaps);
window.addEventListener('jarvis:lang', _teaKeycaps);
// "Editor" tiene que MOSTRAR el editor del workspace actual, siempre. toggle()
// sin pestañas abiertas era un no-op (el deslizante solo abría al clickear un
// archivo del árbol) → acá: abierto = cerrar (toggle de siempre); con pestañas
// previas = reabrirlas; sin nada = abrir el primer archivo con sentido del
// proyecto (README/CLAUDE/package.json…, si no el primero del árbol).
// «Ir a archivo» (Ctrl+Shift+P): buscar en el árbol del proyecto y abrir en el editor.
function _abrirIrAArchivo() {
  if (window.JarvisPaleta) { window.JarvisPaleta.abrir('/'); return; }
  window.JarvisAbrirRapido?.abrir?.(projectId, (path) => _sbAbrirArchivo(projectId, path));
}

async function _abrirEditorWorkspace() {
  const ed = window.JarvisSlideEditor;
  if (!ed) return;
  if (ed.isOpen?.()) { ed.toggle?.(); return; }
  setSidebarView('editor');               // la pestaña «Archivos» del panel muestra el árbol
  ed.toggle?.();                          // con pestañas previas esto ya lo abre
  if (ed.isOpen?.()) return;
  const data = await _sbFetchTree(projectId);
  const pick = _primerArchivoDelArbol(data?.children || []);
  if (!pick) { toast(window.JarvisI18n?.t?.('El proyecto no tiene archivos todavía') ?? 'El proyecto no tiene archivos todavía', 'info'); return; }
  _sbAbrirArchivo(projectId, pick);
}
window.JarvisAbrirEditor = _abrirEditorWorkspace;
function _primerArchivoDelArbol(nodes) {
  const files = nodes.filter(n => n.type === 'file');
  // primero los "portada" del proyecto, en este orden
  const pref = ['readme.md', 'claude.md', 'agents.md', 'package.json', 'index.html', 'main.py'];
  for (const nombre of pref) {
    const hit = files.find(f => f.name.toLowerCase() === nombre);
    if (hit) return hit.path;
  }
  if (files[0]) return files[0].path;
  for (const d of nodes.filter(n => n.type === 'dir')) {   // root sin archivos → primera hoja
    const sub = _primerArchivoDelArbol(d.children || []);
    if (sub) return sub;
  }
  return null;
}

// Helpers para acceder al nuevo OrchestratorPanel (disponible tras DOMContentLoaded)
const _panel  = () => window.jarvisPanel;
const _panelTA = () => _panel()?.$textarea;

// True si el usuario tiene el foco en otro campo editable o dentro de un
// iframe: no hay que robárselo.
function _focoOcupadoEnOtroLado() {
  const a = document.activeElement;
  if (!a || a === document.body) return false;
  if (a === _panelTA()) return false;        // ya está en el composer de Jarvis
  if (a.tagName === 'IFRAME') return true;   // interactuando con un preview
  return window.FocoHover.esEditable(a);     // tipeando en otro campo
}

let sphereState   = 'idle';
let eventsWs      = null;

// (El estado de los paneles vive en window.JarvisDock. El editor de código es el
// deslizante — window.JarvisSlideEditor; el Monaco del dock se retiró.)

const chatSesiones = {};
// The Jarvis chat survives a reload: each project's thread lives in localStorage
// (last 60 messages, text capped) and comes back on load — the history the
// orchestrator gets as context comes back with it.
const _CHAT_LS = (pid) => `jarvis.chat.${pid}`;
function _sesionChat(pid) {
  if (!chatSesiones[pid]) {
    let s = [];
    try {
      const v = JSON.parse(localStorage.getItem(_CHAT_LS(pid)) || '[]');
      if (Array.isArray(v)) s = v.filter((m) => m && typeof m.rol === 'string' && typeof m.texto === 'string');
    } catch (_) {}
    chatSesiones[pid] = s;
  }
  return chatSesiones[pid];
}
function _guardarChat(pid) {
  try {
    const s = (chatSesiones[pid] || []).slice(-60).map((m) => ({ rol: m.rol, texto: String(m.texto || '').slice(0, 8000) }));
    localStorage.setItem(_CHAT_LS(pid), JSON.stringify(s));
  } catch (_) {}
}

// id de la terminal marcada `.activa` (la última clickeada), o null.
function _idCardActiva() { return window.FocoHover.idDeCard(document.querySelector('.terminal-card.activa')); }

// ─── Lo que la voz necesita de la pantalla (shell/voz.js) ─────────────
window.JarvisVozHost = {
  proyecto:   () => projectId,
  terminales: () => [...terminales.keys()],
  activa:     () => _idCardActiva(),
  // El NOMBRE de la terminal, no el título vivo del pane: a quién le hablás tiene
  // que ser reconocible de un vistazo, y el título cambia con lo que hace el agente.
  nombre(id) {
    const el = document.querySelector(`#terminal-card-${id} .t-name`);
    return (el?.dataset.nombre || el?.textContent || '').trim() || `Terminal ${id}`;
  },
  // Escribe en el prompt de la terminal (sin Enter). '' = listo, o por qué no.
  escribir(id, texto) {
    const inst = terminales.get(id);
    if (!inst) return 'Esa terminal ya no existe.';
    if (inst.ws?.readyState !== WebSocket.OPEN) return 'Esa terminal está desconectada. Probá de nuevo en un momento.';
    inst.ws.send(JSON.stringify({ type: 'input', data: texto }));
    inst.term?.focus();
    inst.term?.scrollToBottom();
    return '';
  },
  jarvis: {
    caja:    () => _panelTA(),
    visible: () => window.JarvisDock?.activeTab?.() === 'jarvis',
    // Una consulta en curso manda sobre el estado del chat: la voz no la pisa.
    estado:  (s) => { if (!_orchAbort) setEstado(s); },
    abrir:   () => window.JarvisDock?.open?.('jarvis'),
    enviar:  (texto) => enviarMensaje(texto),
    mandar:  () => { if (!_orchAbort) _panel()?._send?.(); },
  },
  agente: {
    caja:   () => (window.JarvisShell?.modo?.() === 'agente' ? document.getElementById('agv-ta') : null),
    nombre: () => document.getElementById('jw-crumb-ag-t')?.textContent.trim() || _sbT('El agente'),
  },
};

function setEstado(estado) {
  sphereState = estado;
  _panel()?.setSphereState(estado === 'recording' ? 'listening' : estado);
}

// ─── Chat — delega al OrchestratorPanel ──────────────────────────

function agregarMensajeChat(rol, texto, extras) {
  _sesionChat(projectId).push({ rol, texto });
  _guardarChat(projectId);
  _renderMensaje(rol, texto, extras);
}

const _chatT = (s) => (typeof s === 'string' && s && window.JarvisI18n?.t) ? window.JarvisI18n.t(s) : s;

function _renderMensaje(rol, texto, extras) {
  _panel()?.addMessage({
    id:        crypto.randomUUID?.() ?? String(Date.now() + Math.random()),
    role:      rol === 'jarvis' ? 'jarvis' : 'user',
    author:    rol === 'jarvis' ? 'Jarvis' : 'Tú',
    badge:     rol === 'jarvis' ? 'orchestrator' : undefined,
    timestamp: new Date(),
    // .orch-msg-body es zona i18n-skip: los textos de Jarvis (avisos propios y
    // del backend) se traducen acá con t() (exacto/plantilla; lo demás queda igual).
    content:   rol === 'jarvis' ? _chatT(texto) : texto,
    ...(extras || {}),
  });
}

// ─── WebSocket de eventos ─────────────────────────────────────────────────────

let _wsIntentos    = 0;      // # de reintentos (backoff exponencial del WS)
let _bootIdServer = null;    // boot_id del server al cargar la página (FE Watch)
// Última fase conocida de cada terminal según agent_watch (WS agente_*): el ✕
// de la card la consulta para pedir confirmación SOLO si el agente está
// trabajando (auditoría 2026-07-02: un misclick sobre una terminal ocupada
// mataba horas de trabajo sin preguntar; en idle sigue sin fricción). Best
// effort: si la página cargó después del último evento, no hay fase → sin confirm.
const _faseTerminales = {};

let _wsAvisoTope = false;   // ya avisamos del tope global (1013) en esta ráfaga
// Eventos WS que cambian el estado de algún agente → la barra lateral
// (Bandeja / Recientes / Agentes) se refresca al instante.
const _EVENTOS_AGENTES = new Set([
  'agente_termino', 'agente_espera', 'agente_trabajando', 'task_event',
  'cuenta_rotada', 'limite_sin_cuenta', 'agente_no_siguio', 'dev_server_detectado', 'dev_server_caido',
  'live_update', 'agentes_update',
]);

function conectarEventosWs() {
  if (eventsWs) {
    // Soltar los handlers ANTES de cerrar: si no, el onclose del socket viejo
    // corre async tras el cambio de proyecto → pinta "Reconectando…" con el
    // nuevo ya abierto, infla el backoff, sondea /api/health y agenda un
    // reconnect que puede voltear al socket nuevo.
    const viejo = eventsWs;
    viejo.onopen = viejo.onmessage = viejo.onerror = viejo.onclose = null;
    try { viejo.close(); } catch (_) {}
    eventsWs = null;
  }

  const url = `ws://${location.host}/ws/events/${projectId}`;
  eventsWs  = new WebSocket(url);

  eventsWs.onopen = () => {
    _wsIntentos = 0;
    window.WsStatus?.set?.('conectado');
  };

  eventsWs.onmessage = e => {
    let data;
    try { data = JSON.parse(e.data); } catch { return; }
    // Persistent agents: their events belong to the agents module (the sidebar
    // rows follow its `jw-agentes` window event — contract shell ⇄ agentes).
    if (window.JarvisAgentes?.TIPOS_WS?.has(data.type)) { window.JarvisAgentes.evento(data); return; }

    // FE Watch — UN solo camino de reload autorizado (pedido del usuario 2026-07-03):
    // - 'hola' trae el boot_id del server; si cambió desde que cargó la página,
    //   el server se reinició (camino autorizado: el botón Actualizar) → recargar.
    // - Las ediciones de frontend SIN commit NO recargan la vista (parpadeaba el
    //   workspace mientras el enjambre iteraba). El único disparador de reload por
    //   CÓDIGO es el banner "Actualizar ahora", que se basa en COMMITS.
    if (data.type === 'hola') {
      if (_bootIdServer && data.boot_id !== _bootIdServer) {
        // El server se reinició. NO recargar de una: esperar a que reconcilie las
        // sesiones tmux (/api/system/ready) ANTES de recargar. Si no, la página
        // fresca re-attachea las N terminales contra un tmux todavía arrancando →
        // seeds vacíos/tardíos → cards negras + scroll muerto (bug del update).
        // recargarCuandoListo pone recargando=true (que ninguna terminal auto-
        // reintente en paralelo con el reload — doble re-attach, auditoría
        // 2026-07-02). Sin updater (edge): reload directo con el guard, como antes.
        if (window.JarvisUpdater?.recargarCuandoListo) {
          window.JarvisUpdater.recargarCuandoListo();
        } else {
          if (window.JarvisUpdater) window.JarvisUpdater.recargando = true;
          location.reload();
        }
        return;
      }
      _bootIdServer = data.boot_id;
      return;
    }
    // 'codigo_commiteado' = fe_watch detectó un commit nuevo. Un commit NO es
    // "tarea terminada": los agentes commitean MUCHAS veces mientras trabajan (uno
    // por archivo/subtarea), así que sonar la campanita acá la disparaba una y otra
    // vez a mitad de tarea. Pedido del usuario (2026-07-04): que suene SOLO cuando el
    // agente terminó DE VERDAD todo. Por eso acá NO suena — la campanita "terminé"
    // queda a cargo de `agente_termino` (quietud real del pane, agent_watch) y del
    // TASK_DONE del protocolo. Este evento solo re-chequea el banner "Actualizar
    // ahora" (que SÍ se basa en commits).
    if (data.type === 'codigo_commiteado' || data.type === 'actualizacion_disponible') {
      // actualizacion_disponible = fe_watch found new commits upstream (public install).
      window.JarvisUpdater?.chequear?.();
      return;
    }
    // Cualquier cambio de estado de un agente refresca la barra lateral.
    if (_EVENTOS_AGENTES.has(data.type)) {
      _pingSidebar();   // Bandeja / Recientes / Agentes al instante (el poll de 4 s es la red)
    }

    if (data.type === 'task_event') {
      // The Jarvis chat follows up on the agents IT launched (origen 'jarvis'):
      // one line per closure, with the reason when it got stuck. (It used to stay
      // silent «because the Tasks monitor shows it» — that monitor is gone.)
      if (data.origen === 'jarvis' && data.terminal_id != null) {
        const n = data.terminal_nombre || `#${data.terminal_id}`;
        const m = String(data.motivo || '').trim() || '—';
        const plantilla = data.event === 'TASK_DONE' ? '{n} terminó su tarea.'
          : data.event === 'TASK_BLOCKED' ? '{n} se trabó: {m}' : '{n} tuvo un error: {m}';
        agregarMensajeChat('jarvis', _sbT(plantilla).replace('{n}', () => n).replace('{m}', () => m));
        window.JarvisDock?.notify?.('jarvis', 1);
      }
      // Sonido de notificación: el agente avisa que terminó (o que necesita atención).
      if (data.event === 'TASK_DONE') window.JarvisSonido?.termino(data.terminal_id);
      else window.JarvisSonido?.evento(data.event);
      // Pip de estado de la card: keyword real del agente
      if (data.terminal_id != null) {
        if (data.event === 'TASK_DONE') {
          setTerminalStatus(data.terminal_id, 'watching');
          window.JarvisDock?.notify?.('review', 1);
        } else if (data.event === 'TASK_BLOCKED' || data.event === 'TASK_ERROR') {
          setTerminalStatus(data.terminal_id, 'error');
        }
        // Aura de notificación (si la card no es la activa)
        _marcarAviso(data.terminal_id, data.event === 'TASK_DONE' ? 'fin' : data.event === 'TASK_ERROR' ? 'error' : 'espera');
        window.TerminalAura?.notificar?.(data.event, data.terminal_id);
      }
    } else if (data.type === 'terminal_creada') {
      // Una terminal nacida fuera del chat de Jarvis (un Agente le pasó una
      // tarea, core/agentes_delegar): su card aparece ya, sin F5.
      const t = data.terminal;
      if (t && String(data.project_id) === String(projectId)
          && !document.getElementById(`terminal-card-${t.id}`)) {
        agregarTarjetaTerminal(t);
        actualizarVista();
      }
    } else if (data.type === 'projects_update') {
      // La lista de proyectos cambió en el server (creado por CLI/API/otro
      // cliente/el orquestador): refrescar el sidebar en vivo, sin F5.
      cargarSidebar();
    } else if (data.type === 'orquestador_mensaje') {
      // Mensajes intermedios del orquestador — solo chat, sin TTS
      agregarMensajeChat('jarvis', data.message);
      window.JarvisDock?.notify?.('jarvis', 1);
    } else if (data.type === 'dev_server_detectado') {
      // "Menú-primero" (pedido del usuario 2026-07-12): un dev server / demo
      // detectado NO abre NUNCA una pestaña sola. Antes cada detección (este
      // "callback") amontonaba pestañas de puertos sin sentido — el http.server
      // de unos backups, cada mockup que un agente imprimía, el MISMO server por
      // 127.0.0.1 y por localhost — y con 8 iframes compitiendo algunos daban
      // error. Ahora el localhost vive en el menú #jw-localhosts-btn (con
      // contador) y lo abre el usuario desde ahí, o maximizando/seleccionando la
      // card del agente (_saltarLocalhostDeTerminal). Acá solo:
      //   1) si el usuario YA tenía abierta la pestaña de ese server, la
      //      recargamos (un reinicio por un cambio de diseño muestra lo fresco);
      //   2) si no, un badge discreto en la pestaña Preview del dock (sin
      //      abrirlo) — señal de que hay algo nuevo en el menú;
      //   3) refrescar el menú de localhost.
      window.WebPreview?.init?.(document.getElementById('jw-pane-preview'));
      const refrescada = window.WebPreview?.refrescarSiExiste?.(data.url);
      if (!refrescada) window.JarvisDock?.notify?.('preview', 1);
      window.JarvisDevServers?.refrescar?.();
    } else if (data.type === 'dev_server_caido') {
      // El server murió (o lo reinició para un cambio): resincronizar el menú.
      // La pestaña, si el usuario la tenía abierta, queda como esté (la recarga
      // la trae de vuelta al reconectarse).
      window.JarvisDevServers?.refrescar?.();
    } else if (data.type === 'agente_termino') {
      // agent_watch (heurística server-side, ~4s): el agente terminó DE VERDAD su
      // trabajo — venía cambiando el pane y quedó quieto, sin prompt de pregunta
      // (mientras trabaja el spinner del CLI redibuja cada ~1s, así que esto NO
      // salta entre commits ni en pausas de pensamiento). Esta es LA señal de
      // "terminó todo", no el commit. Acorde ascendente.
      _faseTerminales[data.terminal_id] = 'quieto';
      _trabWs.delete(String(data.terminal_id));
      document.getElementById(`terminal-card-${data.terminal_id}`)?.classList.remove('t-trabajando');
      window.JarvisSonido?.termino(data.terminal_id);
      _marcarAviso(data.terminal_id, 'fin');
      window.TerminalAura?.notificar?.('agente_termino', data.terminal_id);
      window.JarvisNotify?.avisar?.({ tipo: 'termino', nombre: _nombreTerm(data.terminal_id), sonidoOn: window.JarvisSonido?.get() });
      // ¿Era el último agente ocupado? El banner del updater puede aparecer.
      window.JarvisUpdater?.chequear?.();
      _pingTitulos();   // el título cambió → refrescar YA, sin esperar el poll
    } else if (data.type === 'agente_espera') {
      // El agente quedó esperando una respuesta del usuario (prompt y/n,
      // permiso) — mismas notas graves de atención que TASK_BLOCKED.
      _faseTerminales[data.terminal_id] = 'quieto';
      _trabWs.delete(String(data.terminal_id));
      document.getElementById(`terminal-card-${data.terminal_id}`)?.classList.remove('t-trabajando');
      window.JarvisSonido?.evento('TASK_BLOCKED');
      _marcarAviso(data.terminal_id, 'espera');
      window.TerminalAura?.notificar?.('agente_espera', data.terminal_id);
      window.JarvisNotify?.avisar?.({ tipo: 'espera', nombre: _nombreTerm(data.terminal_id), sonidoOn: window.JarvisSonido?.get() });
      _pingTitulos();
    } else if (data.type === 'limite_sin_cuenta') {
      // agent_watch vio la firma de rate-limit y NO hay otra cuenta sana del
      // CLI a la que rotar: el agente queda parado hasta que el usuario haga
      // algo (esperar el reset o sumar una cuenta en ⚙→Cuentas). Antes nadie
      // escuchaba este evento y el agente quedaba mudo.
      window.JarvisSonido?.evento('TASK_BLOCKED');
      _marcarAviso(data.terminal_id, 'espera');
      window.TerminalAura?.notificar?.('agente_espera', data.terminal_id);
      toast(_sbT('{n} llegó al límite de uso y no hay otra cuenta de {cli} para rotar. Sumá una en Ajustes → Cuentas o esperá el reset.')
        .replace('{n}', _nombreTerm(data.terminal_id) || `Terminal ${data.terminal_id}`)
        .replace('{cli}', data.tipo_ia || 'CLI'), 'warning', 9000);
    } else if (data.type === 'cuenta_rotada') {
      // Auto-rotación: el agente llegó al límite y se pasó solo a otra cuenta.
      // Con «seguir solo» (⚙ → Cuentas y uso) Jarvis además le escribe que siga.
      toast(_sbT(data.seguira
        ? '{n} llegó al límite de uso: rotado de {de} a {a}. Sigue solo con la cuenta nueva.'
        : '{n} llegó al límite de uso: rotado de {de} a {a}.')
        .replace('{n}', _nombreTerm(data.terminal_id) || `Terminal ${data.terminal_id}`)
        .replace('{de}', data.de_label || '?').replace('{a}', data.a_label || '?'), 'info', 6000);
    } else if (data.type === 'agente_no_siguio') {
      // «Seguir solo» no pudo escribirle (un menú en pantalla, el CLI caído…).
      _marcarAviso(data.terminal_id, 'espera');
      toast(_sbT('{n} cambió de cuenta pero no pudo seguir solo: {m}. Escribile vos.')
        .replace('{n}', _nombreTerm(data.terminal_id) || `Terminal ${data.terminal_id}`)
        .replace('{m}', data.motivo || '?'), 'warning', 9000);
    } else if (data.type === 'agente_trabajando') {
      // El agente retomó actividad: el aura vieja ya no informa nada.
      _faseTerminales[data.terminal_id] = 'trabajando';
      _trabWs.set(String(data.terminal_id), { noDesde: 0 });
      // Marca la card como "trabajando" (spinner del logo) SOLO mientras el
      // agente trabaja; el poll de /api/agentes la reconcilia por nivel.
      document.getElementById(`terminal-card-${data.terminal_id}`)?.classList.add('t-trabajando');
      window.TerminalAura?.apagar?.(data.terminal_id);
      // Y si el banner de update estaba visible, se esconde al toque.
      window.JarvisUpdater?.chequear?.();
      _pingTitulos();
    } else if (data.type === 'proyecto_atencion') {
      // Un agente de OTRO proyecto te necesita (core/atencion.py, global). En el
      // proyecto que mirás ya avisaron sus propios eventos (sonido + aura).
      const pidA = String(data.project_id);
      const lista = (_sbAtencionRaw[pidA] || []).filter(x => String(x.terminal_id) !== String(data.terminal_id));
      _sbAtencionRaw[pidA] = [...lista, data];
      _sbAplicarAtencion();
      if (window.JarvisAtencion?.debeAvisar(data, projectId)) {
        const frase = window.JarvisAtencion.frase(data, _sbT);
        const ir = () => cambiarProyecto(data.project_id);
        window.JarvisSonido?.evento(data.motivo === 'error' ? 'TASK_ERROR' : 'TASK_BLOCKED');
        toast(`${data.project_nombre ? data.project_nombre + ' · ' : ''}${frase}`, 'warning', 10000,
          { accion: { texto: _sbT('Ir'), alHacer: ir } });
        window.JarvisNotify?.avisar?.({ tipo: data.motivo, nombre: data.terminal_nombre,
          proyecto: data.project_nombre, sonidoOn: window.JarvisSonido?.get(), alHacer: ir });
      }
    } else if (data.type === 'voz_motor') {
      // Terminó de bajar el motor de voz que pediste (Configuración → Voz).
      if (data.ok) toast(_sbT('La voz está lista: mantené {k} y hablá.').replace('{k}', () => window.JarvisControls.label('mic-ptt')), 'success', 9000);
      else toast(data.error, 'error', 12000);
    } else if (data.type === 'proyecto_trabajo') {
      // Anillo VERDE del orbe en la franja: ON mientras el workspace tenga
      // agentes trabajando, OFF al terminar. Señal GLOBAL (agent_watch) → aplica
      // a CUALQUIER proyecto, no solo al activo.
      _sbAplicarTrabajo(data.project_id, data.trabajando);
    } else if (data.type === 'mailbox_aviso') {
      // Otro agente le dejó un mensaje a ESTA terminal (mailbox 1-a-1) → aura
      // sutil en su card, sin sonido (es un "tenés mensaje", no una alarma).
      _marcarAviso(data.terminal_id, 'fin');
      window.TerminalAura?.notificar?.('mailbox_aviso', data.terminal_id);
    } else if (data.type === 'live_update' || data.type === 'permiso_pedido'
               || data.type === 'permiso_resuelto' || data.type === 'conflicto_archivo') {
      // Agents Live → pestaña Live del modal de Memoria (si está abierto)
      window.JarvisMemory?.onLiveEvent?.(data);
    } else if (data.type === 'sistema_huerfanos') {
      // Janitor (post-mortem segfault tmux 2026-07-02): procesos huérfanos
      // pesados de los proyectos quemando CPU sin terminal. No se matan solos
      // (pueden ser legítimos): se avisa para que el usuario decida.
      const n = (data.procesos || []).length;
      toast(_sbT('⚠ {n} proceso(s) huérfano(s) comiendo CPU en tus proyectos (sin terminal). Revisalos con ps.').replace('{n}', n),
            'warning', 9000);
    } else if (data.type === 'cuenta_agregada') {
      // Configuración → Cuentas: el watcher detectó la cuenta nueva tras el login.
      toast(_sbT('✓ Cuenta agregada: {label}').replace('{label}', data.label || data.email || data.tipo), 'success');
      window.JarvisSettings?.onCuentaAgregada?.(data);
      window.JarvisSettings?.refrescar?.('cuentas');
    } else if (data.type === 'cuenta_watch_timeout') {
      // Venció la ventana de login sin detectar cuenta nueva (el usuario abandonó).
      window.JarvisSettings?.refrescar?.('cuentas');
    } else if (data.type === 'cuentas_update') {
      // Cambió el estado de cuentas en otro cliente/acción: refrescar si está abierto.
      window.JarvisSettings?.refrescar?.('cuentas');
    }
  };

  eventsWs.onerror  = () => { window.WsStatus?.set?.('caido'); };
  eventsWs.onclose  = (event) => {
    window.WsStatus?.set?.('reconectando');
    // ¿El server murió de verdad? (p.ej. un agente lo reinició) → el updater
    // prueba /api/health y, si no responde, muestra el aviso "Un agente está
    // actualizando algo" y recarga sola cuando el server vuelve.
    window.JarvisUpdater?.avisarPosibleCaida?.();
    // 1013 = el server llegó al tope global de WS (demasiadas conexiones): no es
    // una caída, es saturación → reintentar al toque no libera presión. Esperamos
    // largo (30s) y avisamos al usuario que cierre pestañas, una sola vez por ráfaga.
    if (event && event.code === 1013) {
      if (!_wsAvisoTope) {
        _wsAvisoTope = true;
        toast(_sbT('Demasiadas conexiones abiertas: cerrá alguna pestaña.'), 'info');
      }
      setTimeout(() => { if (eventsWs && eventsWs.readyState !== WebSocket.OPEN) conectarEventosWs(); }, 30000);
      return;
    }
    _wsAvisoTope = false;
    // Backoff exponencial (3→6→12→24s, cap 30) en vez de 3s fijo.
    const delay = window.WsStatus?._pure?.proximoDelay?.(_wsIntentos++) ?? 3000;
    setTimeout(() => { if (eventsWs && eventsWs.readyState !== WebSocket.OPEN) conectarEventosWs(); }, delay);
  };
}

// The card's quiet status shows WHY its aura is on: 'espera' (needs you, a
// static --ob-work bar), 'fin' (finished, not seen: accent dot) or 'error'.
function _marcarAviso(tid, tipo) {
  const card = document.getElementById(`terminal-card-${tid}`);
  if (card) card.dataset.aviso = tipo;
}

// Al VOLVER a visible: si el WS de eventos quedó CERRADO durante el idle, se
// reconecta AL TOQUE. Sin esto, el reintento vive en un setTimeout de backoff
// que Chrome throttlea a 1/min en pestañas ocultas — al volver podías esperar
// hasta 30s sin eventos globales (auras, live, títulos) con la app "muda".
// CONNECTING/OPEN/CLOSING no se tocan: churn cero en el caso sano.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (eventsWs && eventsWs.readyState === WebSocket.CLOSED) {
      _wsIntentos = 0;
      conectarEventosWs();
    }
  });
}

// Limpia el chat del panel y restaura el historial del proyecto activo.
function _restaurarChat() {
  const p = _panel();
  if (!p) return;
  const sesion = _sesionChat(projectId);
  if (sesion?.length > 0) {
    p.setMessages(sesion.map((m, i) => ({
      id:        `restore-${projectId}-${i}`,
      role:      m.rol === 'jarvis' ? 'jarvis' : 'user',
      author:    m.rol === 'jarvis' ? 'Jarvis' : 'Tú',
      badge:     m.rol === 'jarvis' ? 'orchestrator' : undefined,
      timestamp: new Date(),
      content:   m.rol === 'jarvis' ? _chatT(m.texto) : m.texto,
    })));
  } else {
    p.setMessages([{
      id: `welcome-${projectId}`,
      role: 'jarvis', author: 'Jarvis', badge: 'orchestrator',
      timestamp: new Date(),
      content: _chatT('¿Qué hacemos, señor?'),
      quickReplies: ['Ver estado', 'Lanzar Claude Code', 'Nueva terminal'],
    }]);
  }
}

// ─── Inicialización ───────────────────────────────────────────────

// Bootstrap: sin proyectos todavía. No cargamos workspace; abrimos «Nuevo
// proyecto». Al terminar, JarvisIrAProyecto navega a /workspace?id=<nuevo>.
if (_bootstrapNuevo && !projectId) {
  window.addEventListener('DOMContentLoaded', () => {
    // Bienvenida de fondo (antes quedaba el empty de terminales + "cargando"):
    // si el usuario cierra el launcher sin crear nada, ve un estado con sentido
    // y un CTA que lo reabre.
    document.getElementById('terminals-empty')?.classList.add('oculto');
    document.getElementById('jw-welcome')?.classList.remove('oculto');
    document.getElementById('jw-welcome-cta')?.addEventListener('click', () => abrirLauncher());
    const _saludo = () => { if (elTitulo) elTitulo.textContent = window.JarvisI18n?.t?.('Bienvenido') ?? 'Bienvenido'; };
    _saludo();
    window.addEventListener('jarvis:lang', _saludo);  // #project-title es zona i18n-skip
    setTimeout(() => abrirLauncher(), 150);
  });
} else {
  inicializar();
}

async function inicializar() {
  try {
    // Inicializar el motor de layout de terminales (window.TerminalLayout) ANTES
    // de cargarProyecto(): esa carga crea las cards y llama TerminalLayout.add(id),
    // que necesita _grid seteado para aplicar grid-area. Si init() corriera después,
    // _grid sería null en add() (cards sin tamaño = cajitas diminutas) y además
    // init() hace _layout={} borrando lo que add() acababa de registrar.
    window.TerminalLayout?.setRefitCallback(window.refitTerminal);
    window.TerminalLayout?.setContainer(elGrid);
    window.TerminalLayout?.init(projectId, elGrid);
    window.TerminalLayout?.enableInteractions();
    document.getElementById('jw-layout-btn')?.addEventListener('click', (e) => _menuDisposicion(e.currentTarget, e.detail === 0));

    // JarvisShell (one sidebar, two kinds of rows): plug project navigation in.
    window.JarvisShell?.conectar?.({
      proyecto: () => projectId,
      irAProyecto: async (id, o = {}) => {
        _cambioPush = o.push !== false;
        try { await cambiarProyecto(id); } finally { _cambioPush = true; }
      },
      refit: () => { window.TerminalLayout?.relayoutAll?.(); terminales.forEach((_, id) => refitTerminal?.(id)); },
    });
    if (!projectId) {   // ?agente=<id> without a remembered project: the most recent one
      try {
        const r = await fetch('/api/projects');
        const lista = r.ok ? await r.json() : [];
        projectId = window.JarvisShellPure?.proyectoInicial?.(lista, null) || null;
      } catch { projectId = null; }
      if (!projectId) { location.href = '/'; return; }
    }

    // El preview necesita conocer el proyecto ANTES de que el dock restaure
    // su pestaña activa: si es preview, su init() restaura las pestañas
    // persistidas de este proyecto desde localStorage.
    window.WebPreview?.onProjectChanged?.(projectId);

    // Panel Único (dock): cablea su DOM, restaura open/tab del proyecto.
    window.JarvisDock?.init({
      onTabShown: (tab) => _onDockTabShown(tab),
      onResized: () => {
        if (typeof terminales !== 'undefined') terminales.forEach((_, id) => refitTerminal?.(id));
      },
    });
    window.JarvisDock?.setProject(projectId);

    await Promise.all([cargarProyecto(), cargarSidebar()]);

    window.JarvisMemory?.init(projectId);
    window.JarvisReview?.init(projectId);
    window.JarvisSettings?.init(projectId);
    // El dock puede haber restaurado una pestaña (p.ej. Review) en init()/
    // setProject() ANTES de estas líneas: ahí onTabShown corrió mientras el
    // módulo de la sección todavía no existía o no conocía el proyecto, y el
    // pane quedaba en blanco (o cargaba con projectId null). Re-disparamos la
    // pestaña activa ya con todo inicializado.
    if (window.JarvisDock?.isOpen?.()) _onDockTabShown(window.JarvisDock.activeTab());
    // Persistent agents live in the main column: mount the two hosts once
    // (contract shell ⇄ agentes) and open ?agente=<id> if the URL asks for it.
    window.JarvisShell?.montar?.();
    if (_qAgenteInicial) window.JarvisShell?.abrirAgente?.(_qAgenteInicial, { push: false });

    // ?agentes=1: proyecto recién agregado desde la bienvenida → poner terminales
    // The clean project URL (?id=, keeping &qa=1) so a reload reopens THIS
    // project, not the «Nuevo proyecto» flow (B9).
    const _urlProyecto = () => window.JarvisShell?.url?.('proyecto', projectId) ?? `/workspace?id=${projectId}`;
    if (new URLSearchParams(location.search).get('agentes') === '1') {
      history.replaceState({ projectId }, '', _urlProyecto());
      if (terminales.size === 0) setTimeout(_abrirQuickPicker, 300);
    }
    // ?launcher=nuevo (desde la home): abrir «Nuevo proyecto»
    if (new URLSearchParams(location.search).get('launcher') === 'nuevo') {
      history.replaceState({ projectId }, '', _urlProyecto());
      setTimeout(() => abrirLauncher(), 150);
    }

    // Conectar canal de eventos en tiempo real
    conectarEventosWs();

    // Registrar bridges para el OrchestratorPanel
    window._orchOnSend       = (texto, imagenBase64, mediaType) => enviarMensaje(texto, imagenBase64, mediaType);

    // «Nueva terminal» (Ctrl+\ — configurable)
    window.QuickPicker?.init({ onPick: _quickCrearTerminal });

    // Menú de localhost activos (botón #jw-localhosts-btn con contador + popover
    // para ver los dev servers vivos del proyecto, abrirlos en el preview y
    // cerrarlos). Se nutre de GET /api/orchestrator/preview/{id}/servers.
    window.JarvisDevServers?.init();
    window.JarvisDevServers?.cargar?.(projectId);

    // Bridge: OrchestratorPanel llama esto para buscar archivos del proyecto por @query
    window._orchGetFiles = async (query) => {
      try {
        const res = await fetch(`/api/projects/${projectId}/files/tree`);
        if (!res.ok) return [];
        const tree = await res.json();
        const flat = [];
        (function flatten(nodes) {
          for (const n of nodes) {
            if (n.type === 'file') flat.push({ name: n.name, path: n.path });
            if (n.children) flatten(n.children);
          }
        })(tree.children || []);
        if (!query) return flat.slice(0, 12);
        const q = query.toLowerCase();
        return flat.filter(f =>
          f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)
        ).slice(0, 12);
      } catch { return []; }
    };

    if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
    setEstado('idle');
    _restaurarChat();
    // No robar el foco si el usuario ya se puso a escribir en otro campo
    // o está interactuando con un iframe.
    if (!_focoOcupadoEnOtroLado()) _panelTA()?.focus();

    // Lo que no hace falta para empezar, con las terminales ya en pantalla y la
    // página quieta: la voz, qué CLIs hay instalados (para que «Nueva terminal»
    // diga «Sin instalar» al instante) y la descarga de lo que se abre después.
    (window.requestIdleCallback || ((f) => setTimeout(f, 500)))(() => {
      window.JarvisCargar('voz').catch(() => {});
      _cargarEstadoClis();
      window.JarvisCargar.precargar();
    }, { timeout: 2500 });

  } catch (err) {
    console.error('Error inicializando workspace:', err);
    toast('No se pudo cargar el proyecto.', 'error');
    // `/` lleva al último proyecto abierto: si ES este, sería un bucle.
    const qa = new URLSearchParams(location.search).has('qa') ? '&qa=1' : '';
    location.href = `/?evitar=${encodeURIComponent(projectId || '')}${qa}`;
  }
}

// Carga el estado del proyecto activo y renderiza sus terminales.
// Reutilizable al cambiar de proyecto.
async function cargarProyecto() {
  const res = await fetch(`/api/workspace/${projectId}/state`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const estado = await res.json();

  // Breadcrumb: project / branch; the full path lives in the tooltip.
  if (elTitulo) elTitulo.textContent = estado.project.nombre;
  const _elPath = document.getElementById('project-path');
  const _ruta = window.JarvisRuta?.rutaCorta(estado.project.ruta)
    ?? (estado.project.ruta || '').replace(/^\/home\/[^/]+/, '~');
  if (_elPath) _elPath.textContent = estado.project.branch || '';
  _pintarRamaCrumb();
  const _crumb = document.getElementById('jw-crumb-proy');
  if (_crumb) _crumb.dataset.tip = estado.project.ruta || _ruta || '';
  window.JarvisShell?.recordarProyecto?.(projectId);
  if (window.JarvisShell?.modo?.() !== 'agente') document.title = `JARVIS — ${estado.project.nombre}`;

  // Entering a project invalidates the "no workspace" welcome (bootstrap
  // ?launcher=nuevo): hide it or it sits ON TOP of #terminals-empty (same box)
  // and swallows its buttons' clicks (overlap bug 2026-09-10).
  document.getElementById('jw-welcome')?.classList.add('oculto');

  // xterm measures its cells with the font loaded at open(): wait (bounded)
  // for the vendored JetBrains Mono before creating the cards (terminal.js).
  await window.esperarFuenteTerminal?.();
  for (const t of estado.terminals) {
    agregarTarjetaTerminal(t);
  }
  actualizarVista();
}

// ─── Sidebar: lista de proyectos (V4) ────────

let _sbProyectos = [];        // cache local de todos los proyectos
let _sbQuery     = '';        // texto de búsqueda actual
let _sbFirma     = '';        // firma del último render (skip si nada cambió)

function _sbHash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

// Identity hue by POSITION in the canonical list (sidebar-pure tonoProyecto):
// adjacent projects never share a hue. Name-only falls back to a stable hash.
function _sbTonoDe(p) {
  const P = window.JarvisSidebarPure;
  const i = _sbProyectos.findIndex(x => String(x.id) === String(p && p.id));
  return P?.tonoProyecto ? P.tonoProyecto(i >= 0 ? i : _sbHash((p && p.nombre) || '')) : 'azul';
}

// AURA + figura de grilla = "este workspace tiene agentes trabajando" (la fila
// NO cambia de tamaño). La prende/apaga el evento global `proyecto_trabajo`
// (agent_watch) + el nivel del poll de /api/agentes (_aplicarNivelesVivos).
// HISTÉRESIS del repliegue (pedido 2026-07-12): agent_watch apaga a los ~16s de
// panes quietos, pero una tarea real tiene pausas más largas (test silencioso,
// prompt de permiso, agente pensando) → el aura "parpadeaba" en medio del
// trabajo. Encendido INSTANTÁNEO; apagado recién tras 60s de señal idle
// SOSTENIDA — cualquier retome dentro de la ventana cancela la cuenta regresiva.
var _SB_REPLIEGUE_GRACIA_MS = 60000;   // var a propósito: overrideable en QA
const _sbRepliegueTimers = new Map();  // pid(String) → timeout id (sobrevive rebuilds)

// La gracia debe sobrevivir a los RELOADS: al aplicar un update el server
// re-ejecuta, agent_watch arranca frío unos segundos y la página recargada
// pintaba la ficha CHICA en pleno trabajo (el flap que la histéresis evita,
// pero en el borde del reinicio). Se persiste qué proyectos estaban grandes
// (localStorage, ventana 90s): el primer paint los respeta y les arma la
// gracia normal — si la señal se re-arma, quedan; si no, se repliegan a los 60s.
const _SB_FICHAS_LS = 'jarvis.fichasGrandes';
function _sbPersistirFichas(ids) {
  try { localStorage.setItem(_SB_FICHAS_LS, JSON.stringify({ ts: Date.now(), ids: [...ids] })); } catch {}
}
function _sbFichasPersistidas() {
  try {
    const d = JSON.parse(localStorage.getItem(_SB_FICHAS_LS) || 'null');
    if (!d || Date.now() - d.ts > 90000) return new Set();
    return new Set((d.ids || []).map(String));
  } catch { return new Set(); }
}

function _sbAplicarTrabajo(pid, trabajando) {
  const key = String(pid);
  if (trabajando) {
    const t = _sbRepliegueTimers.get(key);
    if (t) { clearTimeout(t); _sbRepliegueTimers.delete(key); }
    _sbAplicarTrabajoAhora(pid, true);
    return;
  }
  if (_sbRepliegueTimers.has(key)) return;   // cuenta regresiva ya corriendo
  const p = _sbProyectos.find(x => String(x.id) === key);
  const fila = elSidebarNav?.querySelector(`.sb-row[data-id="${CSS.escape(key)}"]`);
  const grande = (p?.status === 'run') || !!fila?.classList.contains('status-run');
  if (!grande) return;                        // ya está replegada: nada que demorar
  _sbRepliegueTimers.set(key, setTimeout(() => {
    _sbRepliegueTimers.delete(key);
    _sbAplicarTrabajoAhora(pid, false);
  }, _SB_REPLIEGUE_GRACIA_MS));
}

// Aplica el estado YA, sin gracia (la capa de arriba decide el cuándo).
// Actualiza el cache y la fila en el DOM sin re-render (para que el re-render
// también quede correcto): el punto verde de la fila = trabajando.
function _sbAplicarTrabajoAhora(pid, trabajando) {
  const p = _sbProyectos.find(x => String(x.id) === String(pid));
  const archived = p ? p.seccion === 'archived' : false;
  if (p) p.status = (archived ? 'idle' : (trabajando ? 'run' : 'idle'));
  const row = _sbRowById(pid);
  if (!row) return;
  const activo = trabajando && !archived;
  if (activo === row.classList.contains('status-run')) return;   // sin cambio real (el poller de 3s lo llama seguido)
  row.classList.toggle('status-run', activo);
  if (p) _sbPintarEstadoFila(row, p);
  if (activo) _sbSubirPorTrabajo(pid);       // orden vivo: el que trabaja sube sobre los quietos
}

// ─── Orden vivo (pedido 2026-07-12): el que TRABAJA sube sobre los quietos ───
// Al ponerse a trabajar, el proyecto pasa por encima del bloque de proyectos
// QUIETOS contiguos arriba suyo (misma sección). El ascenso es PERSISTENTE
// (queda aunque termine — regla 3). Cada destronado guarda un RECLAMO: cuando
// ÉL vuelva a trabajar recupera su posición (vuelve arriba del que lo pasó,
// aunque el otro siga trabajando — regla 2). Si nunca trabaja, el reclamo no se
// ejerce y el ascenso queda (regla 1+3). Reclamos en localStorage (sobreviven
// reloads); el orden va por POST /reorder → projects_update → el FLIP del
// re-render hace visible el deslizamiento en todos los clientes.
const _SB_RECLAMOS_LS = 'jarvis.reclamos';
function _sbReclamos() { try { return JSON.parse(localStorage.getItem(_SB_RECLAMOS_LS) || '{}'); } catch { return {}; } }
function _sbGuardarReclamos(r) { try { localStorage.setItem(_SB_RECLAMOS_LS, JSON.stringify(r)); } catch {} }

let _sbSubirCola = Promise.resolve();   // serializa reorders (los edges vienen en ráfaga)
function _sbSubirPorTrabajo(pid) {
  _sbSubirCola = _sbSubirCola.then(() => _sbSubirAhora(String(pid))).catch(() => {});
}
async function _sbSubirAhora(pid) {
  const p = _sbProyectos.find(x => String(x.id) === pid);
  // SOLO la sección "active": los FIJADOS van siempre primeros y su orden es
  // sagrado (nunca los pasa nadie; solo el drag manual del usuario los mueve) —
  // pedido 2026-07-12. Los archivados no trabajan.
  if (!p || (p.seccion || 'active') !== 'active') return;
  const seccion = 'active';
  const lista = _sbProyectos.filter(x => (x.seccion || 'active') === seccion).map(x => String(x.id));
  const i = lista.indexOf(pid);
  if (i <= 0) return;   // ya está arriba de todo (o no está)
  const trabaja = (id) => {
    const q = _sbProyectos.find(x => String(x.id) === id);
    return !!q && q.status !== 'idle';
  };
  const reclamos = _sbReclamos();

  // 1) RECLAMO: si me pasaron por encima mientras estaba quieto, recupero mi
  //    posición (arriba del más alto de mis usurpadores), trabajen o no.
  let destino = i;
  const usurpadores = (reclamos[pid] || []).map(id => lista.indexOf(id)).filter(k => k >= 0 && k < i);
  if (usurpadores.length) destino = Math.min(...usurpadores);

  // 2) BURBUJA: sigo subiendo por encima del bloque contiguo de QUIETOS.
  while (destino > 0 && !trabaja(lista[destino - 1])) destino--;

  if (destino === i) { delete reclamos[pid]; _sbGuardarReclamos(reclamos); return; }
  // Cada QUIETO que paso gana su reclamo contra mí (recupera el lugar al trabajar).
  for (let k = destino; k < i; k++) {
    const victima = lista[k];
    if (trabaja(victima)) continue;
    reclamos[victima] = [...new Set([...(reclamos[victima] || []), pid])];
  }
  delete reclamos[pid];   // mi reclamo se consume al ejercerlo
  _sbGuardarReclamos(reclamos);

  lista.splice(i, 1); lista.splice(destino, 0, pid);
  const res = await fetch('/api/projects/reorder', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seccion, ids: lista.map(Number) }),
  });
  if (!res.ok) return;
  // Reflejar el orden nuevo en el cache local YA (los edges encolados lo usan;
  // el projects_update del server confirma canónicamente y dispara el FLIP).
  const pos = new Map(lista.map((id, k) => [id, k]));
  _sbProyectos.sort((a, b) => {
    const sa = a.seccion || 'active', sb = b.seccion || 'active';
    if (sa !== sb) return 0;                       // el orden entre secciones lo da el server
    if (sa !== seccion) return 0;
    return (pos.get(String(a.id)) ?? 0) - (pos.get(String(b.id)) ?? 0);
  });
}

function _sbMatch(proyecto, q) {
  if (!q) return true;
  const ql = q.toLowerCase();
  return (proyecto.nombre || '').toLowerCase().includes(ql)
      || (proyecto.branch || '').toLowerCase().includes(ql)
      || (proyecto.ruta   || '').toLowerCase().includes(ql);
}

// ─── Archivos del proyecto: cache del árbol + íconos ────────────────
// El árbol vive en la pestaña «Archivos» del panel derecho (sections/files/);
// acá quedan el cache de /files/tree y las acciones que comparte con el shell
// (crear, subir, eliminar, abrir en el editor).
const _sbTreeCache = {};          // id → JSON del árbol (lazy fetch)
const _SB_CHEV   = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
const _SB_FOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h6l2 2h10v10a2 2 0 0 1-2 2H3z"/></svg>';
const _SB_FILE   = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M14 3v5h5"/><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/></svg>';
const _SB_NEWFILE   = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3v5h5M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4"/><path d="M18 14v6M15 17h6"/></svg>';
const _SB_NEWFOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h6l2 2h10v5M3 6v13a2 2 0 0 0 2 2h8"/><path d="M18 14v6M15 17h6"/></svg>';
const _SB_TRASH  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 6.5h17M9.5 6V4.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V6M6 6.5l1 13a1 1 0 0 0 1 .9h8a1 1 0 0 0 1-.9l1-13"/></svg>';
const _SB_REFRESH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6"/></svg>';
const _SB_UPLOAD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>';
const _SB_ZIP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3v5h5M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M10.5 7h1.5M10.5 10h1.5M10.5 13h1.5"/></svg>';
// Traductor para los textos de la franja (zona i18n-skip: el observer NO la toca,
// así que hay que traducir en el render con t()). Se re-renderiza al cambiar idioma.
const _sbT = (s) => window.JarvisI18n?.t?.(s) ?? s;

async function cargarSidebar() {
  if (!elSidebarNav) return;
  try {
    const res = await fetch('/api/projects');
    if (!res.ok) return;
    const nuevos = await res.json();
    // Refresh imperceptible: si nada cambió, no reconstruir el DOM
    const firma = JSON.stringify(nuevos);
    if (firma === _sbFirma) return;
    _sbFirma = firma;
    _sbProyectos = nuevos;
    // Proyectos en gracia de repliegue: el server ya dice idle pero la ficha
    // sigue grande a propósito (histéresis) — mantener el rebuild consistente.
    for (const p of _sbProyectos)
      if (p.status === 'idle' && _sbRepliegueTimers.has(String(p.id))) p.status = 'run';
    // Primer fetch de la sesión: si un proyecto estaba GRANDE hace <90s (página
    // anterior / update del server), pintarlo grande y armarle la gracia normal —
    // cubre la señal fría de agent_watch tras un re-exec sin que la ficha parpadee.
    if (!cargarSidebar._overlayHecho) {
      cargarSidebar._overlayHecho = true;
      const previas = _sbFichasPersistidas();
      const resucitar = _sbProyectos.filter(p =>
        p.status === 'idle' && p.seccion !== 'archived' && previas.has(String(p.id)));
      for (const p of resucitar) p.status = 'run';
      if (resucitar.length) setTimeout(() => {
        for (const p of resucitar) _sbAplicarTrabajo(p.id, false);   // arma la cuenta regresiva de 60s
      }, 0);
    }
    renderSidebar();
  } catch { /* silencioso */ }
}

// Archivados plegados por defecto (se recuerda): la lista queda corta.
const _SB_ARCH_LS = 'jarvis.sb.archivados';
let _sbArchAbiertos = (() => { try { return localStorage.getItem(_SB_ARCH_LS) === '1'; } catch { return false; } })();

function renderSidebar() {
  if (!elSidebarNav) return;
  // FLIP: posiciones previas por id — la fila que se muda en el rebuild
  // (fijar/desfijar/archivar reordenan la lista) DESLIZA a su nuevo lugar en
  // vez de teletransportarse. Solo transform (compositado, one-shot).
  const _prevTop = new Map();
  elSidebarNav.querySelectorAll('.sb-row').forEach(r =>
    _prevTop.set(r.dataset.id, r.getBoundingClientRect().top));
  const filtrados = _sbProyectos.filter(p => _sbMatch(p, _sbQuery));

  if (filtrados.length === 0) {
    elSidebarNav.innerHTML = `<div class="sb-vacio">${_sbT(_sbQuery ? 'Sin resultados' : 'Todavía no hay proyectos')} <a class="link" data-sb-nuevo-proy>${_sbT('Abrir uno')}</a></div>`;
    elSidebarNav.querySelector('[data-sb-nuevo-proy]')?.addEventListener('click', () => abrirLauncher());
    return;
  }

  // Fijados y activos juntos (los fijados primero, como los da el server);
  // archivados al final, plegados detrás de «Archivados (N)».
  const vivos = filtrados.filter(p => p.seccion !== 'archived');
  const archivados = filtrados.filter(p => p.seccion === 'archived');
  const verArch = _sbArchAbiertos || !!_sbQuery;
  let idx = 0;
  const html = vivos.map(p => _sbRowHTML(p, ++idx));
  if (archivados.length) {
    html.push(`<button class="sb-arch" type="button" aria-expanded="${verArch}">` +
      `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>` +
      `${_sbT('Archivados')} <span>${archivados.length}</span></button>`);
    if (verArch) html.push(...archivados.map(p => _sbRowHTML(p, ++idx)));
  }
  elSidebarNav.innerHTML = html.join('');
  // FLIP (2ª mitad): las filas que cambiaron de lugar deslizan desde su posición
  // previa. Corre antes del paint (mismo task que el innerHTML) → sin flash.
  if (_prevTop.size && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    elSidebarNav.querySelectorAll('.sb-row').forEach(r => {
      const antes = _prevTop.get(r.dataset.id);
      if (antes == null) return;
      const d = antes - r.getBoundingClientRect().top;
      if (Math.abs(d) < 2) return;
      r.animate([{ transform: `translateY(${d}px)` }, { transform: 'translateY(0)' }],
                { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' });
    });
  }
  elSidebarNav.querySelector('.sb-arch')?.addEventListener('click', () => {
    _sbArchAbiertos = !_sbArchAbiertos;
    try { localStorage.setItem(_SB_ARCH_LS, _sbArchAbiertos ? '1' : '0'); } catch {}
    renderSidebar();
  });

  // Cablear eventos (click, contextmenu, drag&drop)
  elSidebarNav.querySelectorAll('.sb-row').forEach(row => {
    const id = row.dataset.id;
    row.addEventListener('click', (e) => { if (e.target.closest('.sb-chev')) return; _irAProyecto(id); });
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); _irAProyecto(id); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const abierto = row.getAttribute('aria-expanded') === 'true';
        if ((e.key === 'ArrowRight') !== abierto) { e.preventDefault(); window.JarvisSidebar?.alternarExpandido?.(id); }
      }
    });
    row.addEventListener('contextmenu', e => {
      e.preventDefault();
      _sbAbrirContextMenu(e.clientX, e.clientY, id);
    });
    _sbCablearDragDrop(row);
  });
  _sbAplicarAtencion();   // el rebuild arma filas nuevas: re-marcar sin esperar al poll
  window.JarvisSidebar?.pintarTerminales?.();   // nested live terminals of the expanded projects
  _pintarRamaCrumb();
}

// ─── Archivos ─────────────────────────────────────────────────────
// El árbol de archivos ya no vive en la franja (el conmutador Workspaces ⇄
// Editor se fue con el rediseño 2026-12): está en la pestaña «Archivos» del
// panel derecho (sections/files/files.js). setSidebarView('editor') quedó como
// el pedido de «mostrame los archivos».
function setSidebarView(v) {
  if (v === 'editor') window.JarvisArchivos?.mostrar?.();
}

let _sbDragged = null;  // row siendo arrastrada

function _sbCablearDragDrop(row) {
  row.addEventListener('dragstart', (e) => {
    _sbDragged = row;
    row.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', row.dataset.id); } catch {}
  });

  row.addEventListener('dragend', () => {
    row.classList.remove('dragging');
    _sbLimpiarIndicadores();
    _sbDragged = null;
  });

  row.addEventListener('dragover', (e) => {
    if (!_sbDragged || _sbDragged === row) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const rect = row.getBoundingClientRect();
    const above = e.clientY < rect.top + rect.height / 2;
    _sbLimpiarIndicadores();
    row.classList.add(above ? 'drop-above' : 'drop-below');
  });

  row.addEventListener('dragleave', () => {
    row.classList.remove('drop-above', 'drop-below');
  });

  row.addEventListener('drop', async (e) => {
    if (!_sbDragged || _sbDragged === row) return;
    e.preventDefault();
    const rect = row.getBoundingClientRect();
    const above = e.clientY < rect.top + rect.height / 2;
    const seccionDestino = row.dataset.section;
    _sbLimpiarIndicadores();

    // Insertar en el DOM en la nueva posición
    if (above) row.parentNode.insertBefore(_sbDragged, row);
    else       row.parentNode.insertBefore(_sbDragged, row.nextSibling);

    // Marcar la dragged con la nueva sección (si cambió)
    _sbDragged.dataset.section = seccionDestino;

    // Recolectar el orden final de la sección destino y persistir
    const idsEnSeccion = [...elSidebarNav.querySelectorAll(
      `.sb-row[data-section="${seccionDestino}"]`
    )].map(r => parseInt(r.dataset.id, 10)).filter(Number.isFinite);

    try {
      const res = await fetch('/api/projects/reorder', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ seccion: seccionDestino, ids: idsEnSeccion }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await cargarSidebar();  // refrescar con datos canónicos del server
    } catch (err) {
      toast(`Error reordenando: ${err.message}`, 'error');
      await cargarSidebar();  // revertir UI al estado real
    }
  });
}

function _sbLimpiarIndicadores() {
  elSidebarNav?.querySelectorAll('.drop-above, .drop-below').forEach(el => {
    el.classList.remove('drop-above', 'drop-below');
  });
}

// Project row: hue tile · name · branch (or «sin cuota») · status (amber = needs
// you, spinner = working, red = error/no quota) · chevron that folds its live
// terminals (they are painted into the .sb-terms right after it by sidebar.js).
function _sbRowHTML(p, idx) {
  const esActivo  = String(p.id) === String(projectId);
  const archivado = (p.seccion === 'archived');
  const e = _sbEstadoFila(p);
  const tip = `${p.nombre}${p.branch ? ' · ' + p.branch : ''}`;
  const inicial = window.JarvisSidebarPure?.inicial?.(p.nombre) || '?';
  const kbd = idx <= 9 && !archivado ? `Ctrl ${idx}` : '';
  return `
    <div class="sb-row${esActivo ? ' activo' : ''}${archivado ? ' archived' : ''}${e.dot === 'work' ? ' status-run' : ''}"
         data-id="${esc(p.id)}" data-idx="${idx}" data-section="${esc(p.seccion || 'active')}"
         draggable="true" data-tip="${esc(tip)}" data-tip-side="right"${kbd ? ` data-tip-kbd="${kbd}"` : ''} role="button" tabindex="0"${esActivo ? ' aria-current="true"' : ''}>
      <span class="sb-tile" data-tono="${_sbTonoDe(p)}" aria-hidden="true">${esc(inicial)}</span>
      <span class="sb-row-name">${esc(p.nombre)}</span>
      <span class="sb-row-sub${e.subErr ? ' err' : ''}">${e.sub ? esc(e.sub) : ''}</span>
      <span class="sb-dot${e.dot ? ' ' + e.dot : ''}" aria-hidden="true"></span>
      <button class="sb-chev" type="button" tabindex="-1" aria-label="${esc(_sbT('Terminales'))}" data-tip="${esc(_sbT('Mostrar u ocultar sus terminales'))}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
    </div><div class="sb-terms" data-pid="${esc(p.id)}" hidden></div>`;
}
// A project row was chosen: through JarvisShell so an open agent view steps aside.
function _irAProyecto(id) {
  if (window.JarvisShell) window.JarvisShell.abrirProyecto(id);
  else cambiarProyecto(id);
}
// Estado visible de la fila (lógica pura en sidebar-pure.js): los avisos de
// atención de ESE proyecto (incluido el activo: la franja es el mapa de todo).
function _sbEstadoFila(p) {
  const avisos = _sbAtencionRaw[String(p.id)] || [];
  return window.JarvisSidebarPure?.estadoFila?.(p, avisos, _sbT) || { dot: '', sub: p.branch || '', subErr: false };
}
function _sbPintarEstadoFila(row, p) {
  const e = _sbEstadoFila(p);
  const dot = row.querySelector('.sb-dot');
  if (dot) dot.className = 'sb-dot' + (e.dot ? ' ' + e.dot : '');
  const sub = row.querySelector('.sb-row-sub');
  if (sub) {
    sub.classList.toggle('err', !!e.subErr);
    const txt = e.sub || '';
    if (sub.textContent !== txt) sub.textContent = txt;
  }
}

// Breadcrumb branch: the project list (GET /api/projects) carries it; the
// workspace state does not. Called when either arrives.
function _pintarRamaCrumb() {
  const el = document.getElementById('project-path');
  const p = _sbProyectos.find((x) => String(x.id) === String(projectId));
  if (el && p && el.textContent !== (p.branch || '')) el.textContent = p.branch || '';
}

function _sbRowById(id) {
  return elSidebarNav?.querySelector(`.sb-row[data-id="${CSS.escape(String(id))}"]`);
}
async function _sbFetchTree(id) {
  if (id == null || id === '' || id === 'null') return null;   // no workspace open (?agente=…)
  if (_sbTreeCache[id]) return _sbTreeCache[id];
  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(id)}/files/tree`);
    if (!res.ok) return null;
    const data = await res.json();
    _sbTreeCache[id] = data;
    return data;
  } catch { return null; }
}
async function _sbCrear(id, name, tipo) {
  try {
    if (tipo === 'folder') {
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}/files/mkdir`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: name }),
      });
      if (!res.ok) { const e = await res.json().catch(() => ({})); window.toast?.(e.detail || _sbT('No se pudo crear la carpeta'), 'error'); }
      else window.toast?.(_sbT('Carpeta creada'), 'ok');
    } else {
      // archivo: colisión chequeada contra el árbol CACHEADO (sin pegarle al backend → sin 404 en consola).
      // Si ya existe a nivel raíz NO lo pisamos → lo abrimos; si no, lo creamos vacío con save.
      const yaExiste = (_sbTreeCache[id]?.children || []).some(n => n.path === name || n.name === name);
      if (yaExiste) { window.toast?.(_sbT('Ese archivo ya existe'), 'info'); }
      else {
        const res = await fetch(`/api/projects/${encodeURIComponent(id)}/files/save`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: name, content: '' }),
        });
        if (!res.ok) { const e = await res.json().catch(() => ({})); window.toast?.(e.detail || _sbT('No se pudo crear el archivo'), 'error'); return _sbRefrescarArbol(id); }
        window.toast?.(_sbT('Archivo creado'), 'ok');
      }
      _sbAbrirArchivo(id, name);   // abrir el archivo nuevo (o el existente) en el editor
    }
  } catch (_) { window.toast?.(_sbT('No se pudo crear'), 'error'); }
  _sbRefrescarArbol(id);
}
function _sbRefrescarArbol(id) {
  _sbTreeCache[id] = null;                                // invalidar cache
  _sbFetchTree(id).then(data => window.JarvisArchivos?.refrescar?.(id, data));   // la pestaña Archivos, si muestra este proyecto
}
// ─── Subida al proyecto: archivos sueltos / carpeta entera / ZIP extraído ───
// Carpetas ruidosas que NO se suben (espejo de IGNORE_DIRS del backend: no
// mandar miles de parts de .git/node_modules que igual serían rechazados).
const _SB_UP_IGNORE = new Set([
  '.git', '.worktrees', '__pycache__', 'node_modules',
  'venv', '.venv', '.workspace', '.idea', '.vscode',
  'dist', 'build', '.next', '.cache',
]);
const _sbRutaIgnorada = (rel) => rel.split('/').some(s => _SB_UP_IGNORE.has(s));

// Subir archivos REALES de la PC (cualquier tipo: foto, pdf, código, lo que sea).
// Preserva estructura de carpetas vía rel_paths (webkitRelativePath del picker
// de carpeta o rel sintético del drag&drop). Batching de a 200 como el editor.
async function _sbSubir(id, fileList) {
  const items = [];
  for (const f of [...fileList]) {
    const rel = (f.webkitRelativePath || f._sbRel || f.name || '').replace(/\\/g, '/');
    if (!rel || _sbRutaIgnorada(rel)) continue;
    items.push({ file: f, rel });
  }
  if (!items.length) return;
  const BATCH = 200;
  let subidos = 0, rechazados = 0, primero = null;
  try {
    for (let i = 0; i < items.length; i += BATCH) {
      const fd = new FormData();
      for (const it of items.slice(i, i + BATCH)) {
        fd.append('files', it.file);        // mismo bucle → orden alineado con rel_paths
        fd.append('rel_paths', it.rel);
      }
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}/files/upload`, { method: 'POST', body: fd });
      if (!res.ok) { const e = await res.json().catch(() => ({})); window.toast?.(e.detail || _sbT('No se pudo subir'), 'error'); return; }
      const d = await res.json();
      subidos += (d.subidos || []).length;
      rechazados += (d.rechazados || []).length;
      if (!primero && d.subidos?.[0]) primero = d.subidos[0];
    }
    if (subidos) window.toast?.(`${subidos} ${_sbT('archivo(s) subido(s)')}`, 'ok');
    if (rechazados) window.toast?.(`${rechazados} ${_sbT('rechazado(s)')}`, 'info');
    _sbRefrescarArbol(id);
    // abrir en el editor SOLO si fue un archivo único (con una carpeta sería ruido)
    if (subidos === 1 && primero) _sbAbrirArchivo(id, primero);
  } catch (_) { window.toast?.(_sbT('No se pudo subir'), 'error'); }
}

// Sube un .zip y el backend lo extrae EN MODO CARPETA (envuelto en <nombre-del-zip>/
// si el zip no trae una única carpeta raíz — nunca desparramado en la raíz).
async function _sbSubirZip(id, file) {
  if (!file) return;
  const fd = new FormData();
  fd.append('file', file);
  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(id)}/files/upload-zip`, { method: 'POST', body: fd });
    if (!res.ok) { const e = await res.json().catch(() => ({})); window.toast?.(e.detail || _sbT('No se pudo extraer el ZIP'), 'error'); return; }
    const d = await res.json();
    const n = (d.subidos || []).length;
    if (n) window.toast?.(`${n} ${_sbT('archivo(s) extraído(s) en')} ${d.carpeta ? d.carpeta + '/' : '/'}`, 'ok');
    else window.toast?.(_sbT('El ZIP no tenía archivos extraíbles'), 'info');
    if ((d.rechazados || []).length) window.toast?.(`${d.rechazados.length} ${_sbT('rechazado(s)')}`, 'info');
    _sbRefrescarArbol(id);
  } catch (_) { window.toast?.(_sbT('No se pudo extraer el ZIP'), 'error'); }
}

// Mini-menú del botón subir: archivos / carpeta / ZIP. Reusa el elemento y las
// clases del context-menu de la franja (cierre por click-afuera/Esc ya cablado).
function _sbMenuSubir(anchor, id) {
  if (!anchor || !window.ui?.menu) return;
  window.ui.menu(anchor, [
    { label: _sbT('Subir archivos'), icon: 'file', onSelect: () => _sbElegirYSubir('files', id) },
    { label: _sbT('Subir carpeta'), icon: 'folder', onSelect: () => _sbElegirYSubir('dir', id) },
    { label: _sbT('Subir ZIP (se extrae como carpeta)'), icon: 'archive', onSelect: () => _sbElegirYSubir('zip', id) },
  ], { lado: 'bottom', alinear: 'start' });
}

// Abre el picker que corresponde y sube al proyecto `id` (onchange por invocación:
// los inputs #fx-* son globales y el proyecto destino cambia según quién los abre).
function _sbElegirYSubir(tipo, id) {
  const inp = document.getElementById(tipo === 'dir' ? 'fx-dir' : tipo === 'zip' ? 'fx-zip' : 'fx-file');
  if (!inp) return;
  inp.onchange = async () => {
    const files = [...(inp.files || [])];
    inp.value = '';   // permite volver a subir lo mismo
    if (!files.length) return;
    if (tipo === 'zip') { for (const f of files) await _sbSubirZip(id, f); }
    else await _sbSubir(id, files);
  };
  inp.click();
}

// Click derecho sobre un .zip del árbol → menú "Extraer en «nombre»/".
// El zip se extrae al lado (carpeta con su nombre) y el .zip original QUEDA
// (pedido del usuario 2026-07-16). Reusa el elemento del context-menu.
function _sbMenuZip(x, y, projId, path, nombre) {
  if (!window.ui?.menu) return;
  const stem = nombre.replace(/\.zip$/i, '').trim() || 'zip-extraido';
  window.ui.menu({ x, y }, [
    { label: `${_sbT('Extraer en')} «${stem}/»`, icon: 'archive', onSelect: () => _sbExtraerZip(projId, path) },
  ]);
}

async function _sbExtraerZip(id, path) {
  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(id)}/files/extract-zip`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }),
    });
    if (!res.ok) { const e = await res.json().catch(() => ({})); window.toast?.(e.detail || _sbT('No se pudo extraer el ZIP'), 'error'); return; }
    const d = await res.json();
    const n = (d.subidos || []).length;
    if (n) window.toast?.(`${n} ${_sbT('archivo(s) extraído(s) en')} ${d.carpeta ? d.carpeta + '/' : '/'}`, 'ok');
    else window.toast?.(_sbT('El ZIP no tenía archivos extraíbles'), 'info');
    if ((d.rechazados || []).length) window.toast?.(`${d.rechazados.length} ${_sbT('rechazado(s)')}`, 'info');
    _sbRefrescarArbol(id);
  } catch (_) { window.toast?.(_sbT('No se pudo extraer el ZIP'), 'error'); }
}

// Recorre un FileSystemEntry (archivo o carpeta arrastrada del escritorio) y
// acumula Files con ruta relativa sintética. Drena el DirectoryReader hasta
// vacío (readEntries devuelve tandas de ~100). Mismo patrón que el editor.
function _sbLeerEntry(entry, prefijo, acc) {
  return new Promise((resolve) => {
    if (entry.isFile) {
      entry.file((file) => {
        const rel = prefijo ? `${prefijo}/${file.name}` : file.name;
        if (!_sbRutaIgnorada(rel)) {
          try { Object.defineProperty(file, 'webkitRelativePath', { value: rel }); } catch (_) {}
          try { file._sbRel = rel; } catch (_) {}
          acc.push(file);
        }
        resolve();
      }, () => resolve());
    } else if (entry.isDirectory) {
      const nombreDir = prefijo ? `${prefijo}/${entry.name}` : entry.name;
      if (_sbRutaIgnorada(nombreDir)) { resolve(); return; }
      const reader = entry.createReader();
      const hijos = [];
      const drenar = () => {
        reader.readEntries(async (tanda) => {
          if (!tanda.length) {
            await Promise.all(hijos.map(h => _sbLeerEntry(h, nombreDir, acc)));
            resolve();
            return;
          }
          hijos.push(...tanda);
          drenar();   // una sola llamada NO devuelve todo
        }, () => resolve());
      };
      drenar();
    } else {
      resolve();
    }
  });
}

// Drop de archivos/carpetas del ESCRITORIO sobre el árbol del proyecto (id null =
// el proyecto actual al momento de soltar).
// Un .zip suelto arriba de todo se extrae como carpeta; zips dentro de una
// carpeta arrastrada se suben como archivos (son parte del contenido).
function _sbCablearDropSubida(zona, id) {
  const esDeArchivos = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  zona.addEventListener('dragover', (e) => {
    if (!esDeArchivos(e)) return;
    e.preventDefault(); e.stopPropagation();
    zona.classList.add('sb-drop-over');
  });
  zona.addEventListener('dragleave', (e) => {
    if (!zona.contains(e.relatedTarget)) zona.classList.remove('sb-drop-over');
  });
  zona.addEventListener('drop', async (e) => {
    if (!esDeArchivos(e)) return;
    e.preventDefault(); e.stopPropagation();
    zona.classList.remove('sb-drop-over');
    const entries = [];
    for (const it of (e.dataTransfer.items || [])) {
      const en = it.webkitGetAsEntry?.();
      if (en) entries.push(en);
    }
    const acc = [];
    if (entries.length) { for (const en of entries) await _sbLeerEntry(en, '', acc); }
    else acc.push(...(e.dataTransfer.files || []));   // fallback sin webkitGetAsEntry
    const esZipSuelto = (f) => /\.zip$/i.test(f.name) && (f.webkitRelativePath || f.name) === f.name;
    const zips  = acc.filter(esZipSuelto);
    const resto = acc.filter(f => !esZipSuelto(f));
    const pid = id ?? projectId;   // sin id fijo (pestaña «Archivos»): el proyecto que estás mirando
    for (const z of zips) await _sbSubirZip(pid, z);
    if (resto.length) await _sbSubir(pid, resto);
  });
}
// Eliminar archivo/carpeta CON confirmación (modal glass). tipo: 'file' | 'dir'.
async function _sbEliminar(id, path, tipo, name) {
  const esDir = tipo === 'dir';
  const cuerpo = esDir ? _sbT('Se eliminará esta carpeta y todo su contenido. Esta acción no se puede deshacer.')
                       : _sbT('Se eliminará este archivo. Esta acción no se puede deshacer.');
  const ok = await window.confirmar?.(
    `"${name}"\n${cuerpo}`,
    { titulo: _sbT(esDir ? 'Eliminar carpeta' : 'Eliminar archivo'), confirmText: _sbT('Eliminar'), cancelText: _sbT('Cancelar'), peligro: true }
  );
  if (!ok) return;
  try {
    const url = esDir
      ? `/api/projects/${encodeURIComponent(id)}/files/dir?path=${encodeURIComponent(path)}`
      : `/api/projects/${encodeURIComponent(id)}/files?path=${encodeURIComponent(path)}`;
    const res = await fetch(url, { method: 'DELETE' });
    if (!res.ok) { const e = await res.json().catch(() => ({})); window.toast?.(e.detail || _sbT('No se pudo eliminar'), 'error'); return; }
    if (!esDir) window.JarvisSlideEditor?.cerrarArchivo?.(path);   // si estaba abierto en el editor, cerrar su pestaña
    window.toast?.(_sbT(esDir ? 'Carpeta eliminada' : 'Archivo eliminado'), 'ok');
    _sbRefrescarArbol(id);
  } catch (_) { window.toast?.(_sbT('No se pudo eliminar'), 'error'); }
}
async function _sbAbrirArchivo(projId, path, opts) {
  try {
    if (String(projId) !== String(projectId)) await cambiarProyecto(projId);
    // El editor se acomoda a la derecha de las terminales, al lado de «Archivos».
    window.JarvisSlideEditor?.abrirArchivo?.(projId, path, opts);
  } catch {}
}

// Acciones que la pestaña «Archivos» (sections/files/) le pide al shell: siempre
// sobre el proyecto ACTUAL.
window.JarvisArchivosHost = {
  arbol: (forzar) => { if (forzar) _sbTreeCache[projectId] = null; return _sbFetchTree(projectId); },
  abrir: (path, opts) => _sbAbrirArchivo(projectId, path, opts),
  crear: (nombre, tipo) => _sbCrear(projectId, nombre, tipo),
  subir: (anchor) => _sbMenuSubir(anchor, projectId),
  eliminar: (path, tipo, nombre) => _sbEliminar(projectId, path, tipo, nombre),
  menuZip: (x, y, path, nombre) => _sbMenuZip(x, y, projectId, path, nombre),
  cablearDrop: (zona) => _sbCablearDropSubida(zona, null),
};

// Abrir `ruta` (relativa al proyecto, o absoluta dentro de él) en el editor, en
// `linea`:`col`. La usan los links `archivo:línea` de las terminales, «Abrir» de
// Review y de Extensiones — antes llamaban al Monaco del dock, que ya no se veía.
window.JarvisAbrirArchivo = (ruta, linea, col) => {
  const raiz = _sbProyectos.find(p => String(p.id) === String(projectId))?.ruta || '';
  const rel = window.JarvisAbrirRapido?.normalizarRuta?.(ruta, raiz);
  if (!rel) {
    toast(_sbT('Ese archivo está fuera del proyecto'), 'info');
    return false;
  }
  _sbAbrirArchivo(projectId, rel, linea ? { linea, col } : undefined);
  return true;
};

function actualizarSidebarActivo() {
  document.querySelectorAll('.sb-row').forEach(el => {
    el.classList.toggle('activo', String(el.dataset.id) === String(projectId));
  });
}

// Terminales vivas del proyecto activo: la fila ya no muestra un contador
// (rediseño 2026-12: el estado lo da el punto); el número queda en el cache.
function actualizarSidebarBadge(count) {
  const p = _sbProyectos.find(x => String(x.id) === String(projectId));
  if (p) p.terminales_activas = count;
}

// ─── Atención entre proyectos (core/atencion.py → shared/atencion.js) ───
// Agentes de OTROS proyectos que esperan respuesta / se bloquearon / fallaron /
// se quedaron sin cuota: la fila de su proyecto se marca (contador ámbar + la
// lista en el tooltip). Llega por NIVEL en el poll de /api/agentes
// (_aplicarNivelesVivos, self-healing) y al instante por el WS global `proyecto_atencion`. El proyecto
// que estás mirando no se marca: ahí avisan sus propias cards.
let _sbAtencionRaw = {};   // {pid: [avisos]} tal cual el server (incluye el activo)
function _sbAplicarAtencion() {
  window.JarvisSidebar?.setAtencion?.(_sbAtencionRaw);
  if (!elSidebarNav) return;
  const A = window.JarvisAtencion;
  elSidebarNav.querySelectorAll('.sb-row').forEach(row => {
    const p = _sbProyectos.find(x => String(x.id) === String(row.dataset.id));
    if (!p) return;
    _sbPintarEstadoFila(row, p);
    // tooltip: quién te necesita en ese proyecto
    if (row.dataset.tituloBase === undefined) row.dataset.tituloBase = row.title || '';
    const lista = _sbAtencionRaw[String(p.id)];
    const resumen = (A && lista && lista.length) ? A.resumen(lista, _sbT) : '';
    row.title = row.dataset.tituloBase + (resumen ? '\n\n' + resumen : '');
  });
}

// ─── Context menu (right-click sobre un proyecto) ─────────────────

function _sbAbrirContextMenu(x, y, projId) {
  const p = _sbProyectos.find(pr => String(pr.id) === String(projId));
  if (!p || !window.ui?.menu) return;
  const run = (accion) => () => _sbEjecutarAccion(accion, projId);
  window.ui.menu({ x, y }, [
    { label: _sbT('Abrir'), icon: 'folder', onSelect: () => _irAProyecto(projId) },
    { label: _sbT('Nueva terminal aquí'), icon: 'terminal', onSelect: async () => { await _irAProyecto(projId); _abrirQuickPicker(); } },
    '-',
    p.seccion !== 'pinned'
      ? { label: _sbT('Fijar arriba'), icon: 'pin', onSelect: run('pin') }
      : { label: _sbT('Desfijar'), icon: 'pin', onSelect: run('unpin') },
    p.seccion !== 'archived'
      ? { label: _sbT('Archivar'), icon: 'archive', onSelect: run('archive') }
      : { label: _sbT('Desarchivar'), icon: 'archive', onSelect: run('unarchive') },
    { label: _sbT('Renombrar…'), icon: 'edit', onSelect: run('rename') },
    { label: _sbT('Copiar ruta'), icon: 'copy', onSelect: run('copy-path') },
    '-',
    { label: _sbT('Quitar del workspace'), icon: 'x', danger: true, onSelect: run('remove') },
  ]);
}


async function _sbEjecutarAccion(accion, projId) {
  const p = _sbProyectos.find(pr => String(pr.id) === String(projId));
  if (!p) return;
  try {
    if (accion === 'pin' || accion === 'unpin' || accion === 'archive' || accion === 'unarchive') {
      const nuevaSec = (accion === 'pin')       ? 'pinned'
                    : (accion === 'unpin')      ? 'active'
                    : (accion === 'archive')    ? 'archived'
                    :                              'active';
      const res = await fetch(`/api/projects/${projId}/section`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ seccion: nuevaSec }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await cargarSidebar();
    } else if (accion === 'rename') {
      const nuevo = (await pedirTexto(_sbT('Nombre del proyecto'), { titulo: _sbT('Renombrar proyecto'), valor: p.nombre, confirmText: _sbT('Renombrar') }) || '').trim();
      if (!nuevo || nuevo === p.nombre) return;
      try {
        const res = await fetch(`/api/projects/${projId}/rename`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nombre: nuevo }),
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || `HTTP ${res.status}`);
        if (String(projId) === String(projectId)) {
          if (elTitulo) elTitulo.textContent = nuevo;
          document.title = `JARVIS — ${nuevo}`;
        }
        await cargarSidebar();
      } catch (err) { toast(_sbT('No se pudo renombrar: {m}').replace('{m}', _sbT(err.message)), 'error'); }
    } else if (accion === 'copy-path') {
      try {
        await navigator.clipboard.writeText(p.ruta);
        toast('Ruta copiada al portapapeles', 'success');
      } catch { toast('Ruta: ' + p.ruta, 'info'); }
    } else if (accion === 'remove') {
      // Quitar del workspace SIN tocar la carpeta del disco
      const mensaje = _sbT('Quitar «{nombre}» del workspace.').replace('{nombre}', p.nombre) + '\n\n' +
                      _sbT('La carpeta {ruta} y todo su contenido quedan intactos en el disco.').replace('{ruta}', p.ruta) + '\n' +
                      _sbT('Podés volver a agregar el proyecto después si querés.');
      if (!(await confirmar(mensaje, { titulo: 'Quitar del workspace', confirmText: 'Quitar' }))) return;
      await _sbBorrarProyecto(projId, { keepFolder: true });
    }
  } catch (err) {
    toast(`Error: ${err.message}`, 'error');
  }
}

async function _sbBorrarProyecto(projId, opts = {}) {
  const keepFolder = opts.keepFolder === true;
  const url = `/api/projects/${projId}` + (keepFolder ? '?keep_folder=true' : '');
  const res = await fetch(url, { method: 'DELETE' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `HTTP ${res.status}`);
  }
  // Solo avisar de errores de carpeta cuando SÍ querías borrarla.
  if (!keepFolder && !data.folder_deleted && data.folder_error) {
    toast(_sbT('Proyecto quitado del workspace, pero hubo un problema con la carpeta: {err}. Podés borrarla manualmente desde WSL si querés.').replace('{err}', data.folder_error), 'warning', 7000);
  }
  // Si era el proyecto activo, mandar al primero disponible (o a home)
  if (String(projId) === String(projectId)) {
    const otros = _sbProyectos.filter(p => String(p.id) !== String(projId));
    if (otros.length > 0) {
      await cambiarProyecto(otros[0].id);
    } else {
      location.href = '/';
      return;
    }
  }
  await cargarSidebar();
}

// (The sidebar's «filter projects» box is gone: Ctrl+K opens the command
// palette — shell/paleta.js — which filters projects, agents, terminals,
// actions and files in one place.)
document.getElementById('sb2-nuevo-proy')?.addEventListener('click', () => abrirLauncher());

// Cambio de idioma: el sidebar vive en zona i18n-skip y sus headers se traducen
// en el render (t()), así que hay que re-renderizar para que tomen el idioma nuevo.
window.addEventListener('jarvis:lang', () => renderSidebar());

// (El Historial de terminal —Ctrl+Shift+H / botón 📜 / abrirSeleccionTerminal /
//  abrirHistorialTerminal + el endpoint GET /api/terminals/{id}/history— se
//  REMOVIÓ por completo el 2026-07-05: ya se copia y scrollea directo en la
//  terminal, el modal era redundante.)


// A modal dialog (shared/ui.js dialogo/confirmar/pedirTexto, the account and
// voice setup dialogs) is open: the workspace shortcuts stand down.
function _hayDialogo() { return !!document.querySelector('.dialog-scrim'); }

// Shortcuts globales: ⌘P panel · ⌘K palette · ⌘. code ⇄ agents · ⌘, settings ·
// ⌘1-9 = jump al N-ésimo. CAPTURE so ⌘P wins over the native print dialog.
document.addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (!mod) return;
  // Rebinding a shortcut (Settings → Teclado): the chord belongs to the capture,
  // which refuses the taken ones — Ctrl+K used to open the palette instead.
  // A modal dialog is modal for the keyboard too: Ctrl+. used to stack a second
  // «Nueva terminal» dialog and Ctrl+, opened Settings under it (Esc then did nothing).
  if (window.JarvisControls.capturando()) return;
  if (_hayDialogo()) { if (e.key === 'p' || e.key === 'P') e.preventDefault(); return; }   // no print dialog either
  if (!e.shiftKey && !e.altKey && (e.key === '.' || e.code === 'Period' || e.key === ',' || e.code === 'Comma')) {
    // From anywhere but Monaco: a text field has no use for ⌘. / ⌘, and the agent
    // chat focuses its composer on open — guarding fields left you stuck in agent mode.
    const ae = document.activeElement;
    if (ae?.closest?.('.monaco-editor')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === '.' || e.code === 'Period') window.JarvisShell?.alternar?.();
    else window.JarvisSettings?.open?.();
    return;
  }
  // ⌘P: toggle del dock. ⌘⇧P: «Ir a archivo» → lo abre en el editor deslizante.
  if ((e.key === 'p' || e.key === 'P') && !e.altKey) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.shiftKey) _abrirIrAArchivo();
    else window.JarvisDock?.toggle();
    return;
  }
  // Atajos del Panel Único (contrato). No interferir si se tipea en un campo.
  const _tagAtajo = document.activeElement?.tagName;
  const _editando = _tagAtajo === 'INPUT' || _tagAtajo === 'TEXTAREA'
    || document.activeElement?.isContentEditable;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === 'e' && !_editando) { e.preventDefault(); _abrirEditorWorkspace(); return; }
    if (k === 'j' && !_editando) { e.preventDefault(); window.JarvisDock?.setTab?.('jarvis'); return; }
    if (k === 't' && !_editando) { e.preventDefault(); abrirLauncher(); return; }
  }
  if ((e.key === 'k' || e.key === 'K') && !e.shiftKey && !e.altKey) {
    // Monaco keeps its Ctrl+K chords. Everywhere else — terminals (stopped here so
    // ^K never reaches the PTY), the agent and Jarvis composers, Settings — it opens
    // the palette, like Slack/Linear: no text field here uses Ctrl+K itself.
    const ae = document.activeElement;
    if (ae?.closest?.('.monaco-editor')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (window.JarvisPaleta?.abierta?.()) window.JarvisPaleta.cerrar(); else window.JarvisPaleta?.abrir?.();
    return;
  }
  if (e.key >= '1' && e.key <= '9') {
    // No interferir si el foco está en un input/textarea (escribiendo). La
    // textarea helper de xterm NO cuenta: con el foco-por-hover casi siempre hay
    // una terminal enfocada y Ctrl+1…9 no andaba nunca (una terminal no usa
    // Ctrl+dígito para nada).
    const ae = document.activeElement;
    const tag = ae?.tagName;
    if ((tag === 'INPUT' || tag === 'TEXTAREA') && !ae.classList.contains('xterm-helper-textarea')) return;
    const n = parseInt(e.key, 10);
    const fila = elSidebarNav?.querySelector(`.sb-row[data-idx="${n}"]`);
    if (fila) {
      e.preventDefault();
      _irAProyecto(fila.dataset.id);
    }
  }
}, true);

// Esc: salir de maximizado del dock (contrato §2.4). Listener aparte porque el
// handler de ⌘P/⌘K de arriba descarta los eventos sin modificador (if (!mod) return).
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (window.JarvisDock?.isMaximized?.()) { window.JarvisDock.setMaximized(false); return; }
  }
});

// ─── Navegación entre proyectos sin recargar ──────────────────────

// Serialización de cambios de proyecto: dos cambiarProyecto SOLAPADOS (clicks
// rápidos por la franja) corrían teardown/attach de xterm a la vez → carrera
// ("dimensions" undefined) y movimiento tosco. Con la cola, el click más nuevo
// GANA: si hay un cambio en vuelo se anota como pendiente y corre al terminar.
let _cambioEnCurso  = false;
let _cambioPendiente = null;
let _cambioPush = true;   // popstate navigations don't push a new entry

function _sbMarcarActivo(id) {
  document.querySelectorAll('.sb-row').forEach(el =>
    el.classList.toggle('activo', String(el.dataset.id) === String(id)));
  _sbAplicarAtencion();
}

async function cambiarProyecto(nuevoId) {
  if (String(nuevoId) === String(projectId) && !_cambioEnCurso) return;
  if (_cambioEnCurso) {
    _cambioPendiente = nuevoId;
    _sbMarcarActivo(nuevoId);   // feedback inmediato aunque el viaje esté encolado
    return;
  }
  _cambioEnCurso = true;
  try {

  // 0. Avisar si hay archivos sin guardar en el editor: sin preguntar, el cambio
  // de proyecto los tiraba en silencio. Si el usuario cancela, abortar.
  if ((await window.JarvisSlideEditor?.confirmarDescarteSiSucio?.()) === false) {
    _cambioPendiente = null; _sbMarcarActivo(projectId); return;
  }

  // 0.5 Respuesta visual INMEDIATA (mock "El Roster"): la selección se pinta en
  // ESTE frame, antes del trabajo pesado (teardown de xterm + fetches). Sin esto
  // el .activo aterrizaba recién en el paso 5, 300-1000ms después del click →
  // el movimiento de la card se sentía tosco. El yield deja salir el paint
  // (fallback por timeout: rAF no corre en tabs ocultas); la reentrancia que
  // abre este gap la maneja la cola de arriba.
  _sbMarcarActivo(nuevoId);
  await new Promise(r => { requestAnimationFrame(() => setTimeout(r, 0)); setTimeout(r, 80); });
  if (_cambioPendiente != null) return;   // llegó un click más nuevo: este viaje se cancela

  // 1. Desconectar terminales del proyecto actual (tmux sigue vivo)
  desconectarTodasLasTerminales();

  // 2. Actualizar ID y URL sin recargar
  projectId = String(nuevoId);
  if (_cambioPush !== false) history.pushState({ projectId }, '', window.JarvisShell?.url?.('proyecto', projectId) ?? `/workspace?id=${projectId}`);
  window.JarvisShell?.recordarProyecto?.(projectId);

  window.JarvisSlideEditor?.onProjectChanged?.(projectId);
  window.TerminalLayout?.onProjectChanged(projectId);
  window.JarvisMemory?.onProjectChanged(projectId);
  window.JarvisReview?.onProjectChanged(projectId);
  window.JarvisSettings?.onProjectChanged(projectId);
  window.JarvisSidebar?.onProjectChanged?.(projectId);
  window.JarvisArchivos?.onProjectChanged?.(projectId);
  window.WebPreview?.onProjectChanged?.(projectId);
  window.JarvisDock?.onProjectChanged(projectId);
  window.TerminalAura?.reset?.();  // las auras son del proyecto que dejamos
  window.AgentSemaphore?.reset?.();   // el semáforo también es del proyecto viejo

  // Re-detectar el preview del proyecto recién cargado si la pestaña está visible.
  if (window.JarvisDock && window.JarvisDock.isOpen?.() && window.JarvisDock.activeTab?.() === 'preview') {
    window.WebPreview?.init?.(document.getElementById('jw-pane-preview'));
    window.WebPreview?.detectar?.(projectId);
  }

  // 3. Restaurar historial de chat del nuevo proyecto
  _restaurarChat();

  // Reconectar canal de eventos al nuevo proyecto
  conectarEventosWs();

  // 4. Cargar el nuevo proyecto
  try {
    await cargarProyecto();
  } catch (err) {
    console.error('Error cargando proyecto:', err);
    agregarMensajeChat('jarvis', _sbT('No pude cargar el proyecto ({m})').replace('{m}', _sbT(err.message)));
  }

  // 5. Resaltar el nuevo activo en el sidebar y refrescar el menú de localhost
  actualizarSidebarActivo();
  actualizarSidebarBadge(terminales.size);
  window.JarvisDevServers?.cargar?.(projectId);

  } finally {
    _cambioEnCurso = false;
    const pend = _cambioPendiente; _cambioPendiente = null;
    if (pend != null && String(pend) !== String(projectId)) cambiarProyecto(pend);
  }
}

// ─── Saltos desde el sidebar (Bandeja · Recientes · Agentes · Nuevo proyecto) ──
// Ir a un proyecto. Con {nuevo: true} (recién agregado): si todavía no tiene
// terminales, abre «Nueva terminal» para ponerlas.
window.JarvisIrAProyecto = async (id, opts = {}) => {
  if (id == null) return;
  if (!projectId) {   // bienvenida sin workspace: no hay shell cargado, se navega
    // (keeps ?qa=1: a QA browser that creates the first project must stay an observer)
    const qa = new URLSearchParams(location.search).has('qa') ? '&qa=1' : '';
    location.href = `/workspace?id=${encodeURIComponent(id)}${opts.nuevo ? '&agentes=1' : ''}${qa}`;
    return;
  }
  await cargarSidebar();   // el proyecto recién agregado tiene que estar en la lista
  if (window.JarvisShell?.modo?.() === 'agente') await window.JarvisShell.abrirProyecto(id);
  else if (String(id) !== String(projectId)) await cambiarProyecto(id);
  if (opts.nuevo && String(id) === String(projectId) && terminales.size === 0) setTimeout(_abrirQuickPicker, 150);
};
// Ir a la terminal `tid` del proyecto `pid`: cambia de proyecto si hace falta,
// espera a que su card exista, la destella y le da el foco.
window.JarvisIrATerminal = async (pid, tid) => {
  if (window.JarvisShell?.modo?.() === 'agente') await window.JarvisShell.abrirProyecto(pid);
  else if (pid != null && String(pid) !== String(projectId)) await cambiarProyecto(pid);
  for (let i = 0; i < 30; i++) {
    const card = document.getElementById(`terminal-card-${tid}`);
    if (card) {
      if (terminalMaximizadaId != null && String(terminalMaximizadaId) !== String(tid)) toggleMaximizarTerminal(terminalMaximizadaId);
      card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      card.classList.remove('t-destello'); void card.offsetWidth; card.classList.add('t-destello');
      (terminales.get(Number(tid)) || terminales.get(String(tid)))?.term?.focus();
      return;
    }
    await new Promise(r => setTimeout(r, 100));
  }
};
// Los proyectos en el orden de la franja (el panel Agentes agrupa con este orden).
window.JarvisProyectos = () => _sbProyectos.slice();

// Manejo del botón "Atrás" del browser
window.addEventListener('popstate', async e => {
  const vista = window.JarvisShellPure?.leerUrl?.(location.search);
  if (vista && vista.modo === 'agente') { window.JarvisShell?.abrirAgente?.(vista.agente, { push: false }); return; }
  const id = new URLSearchParams(location.search).get('id');
  if (window.JarvisShell?.modo?.() === 'agente') {
    _cambioPush = false;
    try { await window.JarvisShell.abrirProyecto(id || projectId, { push: false }); } finally { _cambioPush = true; }
    return;
  }
  if (id && id !== String(projectId)) {
    // `?.()` → undefined si el editor no está cargado; undefined !== false → se continúa.
    const _popDescartarOk = await window.JarvisSlideEditor?.confirmarDescarteSiSucio?.() !== false;
    if (_popDescartarOk === false) {
      // El usuario canceló: re-empujar la URL del proyecto actual para no dejar
      // la barra de direcciones desincronizada del estado real.
      history.pushState({ projectId }, '', `/workspace?id=${projectId}`);
      return;
    }
    // Mismo criterio que cambiarProyecto: NO cerrar el preview móvil — init
    // estaciona sus teléfonos/cards vivos (pool) y volver es instantáneo.
    desconectarTodasLasTerminales();
    projectId = id;
    window.JarvisSlideEditor?.onProjectChanged?.(projectId);
    window.TerminalLayout?.onProjectChanged(projectId);
    window.JarvisMemory?.onProjectChanged(projectId);
    window.JarvisReview?.onProjectChanged(projectId);
    window.JarvisSettings?.onProjectChanged(projectId);
    window.JarvisSidebar?.onProjectChanged?.(projectId);
    window.JarvisArchivos?.onProjectChanged?.(projectId);
    window.WebPreview?.onProjectChanged?.(projectId);
    window.JarvisDock?.onProjectChanged(projectId);
    window.TerminalAura?.reset?.();                   // auras/semáforo eran del proyecto viejo
    window.AgentSemaphore?.reset?.();
    _restaurarChat();
    // El canal /ws/events es POR proyecto: sin re-suscribir, tras Atrás/Adelante
    // seguían llegando los eventos del proyecto anterior (chat, sonidos, links).
    conectarEventosWs();
    try {
      await cargarProyecto();
    } catch (err) {
      console.error('Error cargando proyecto:', err);
      agregarMensajeChat('jarvis', _sbT('No pude cargar el proyecto ({m})').replace('{m}', _sbT(err.message)));
    }
    actualizarSidebarActivo();
    actualizarSidebarBadge(terminales.size);
  }
});

// ─── Enviar mensaje al orquestador ───────────────────────────────
// texto + opcional imagenBase64/mediaType vienen del OrchestratorPanel

async function enviarMensaje(texto, imagenBase64 = null, mediaType = null) {
  if (!texto && !imagenBase64) return;
  if (sphereState === 'recording' || sphereState === 'processing') return;

  // Capturar el proyecto AL ENVIAR: la respuesta tarda y el usuario puede navegar a otro
  // proyecto mientras tanto. Todo (request, historial, render) va a ESTE pid, no al actual.
  const pid = projectId;

  // Turnos PREVIOS del thread (capturados ANTES de pushear el mensaje actual):
  // le dan memoria conversacional al orquestador. El server sanea y capea igual.
  const historial = _sesionChat(pid).slice(-12).map(m => ({
    role: m.rol === 'jarvis' ? 'assistant' : 'user',
    content: String(m.texto || '').slice(0, 4000),
  }));

  const textoMostrar = texto + (imagenBase64 ? (texto ? ' ' : '') + _chatT('[imagen adjunta]') : '');
  agregarMensajeChat('user', textoMostrar);
  setEstado('processing');
  const abort = new AbortController();
  _orchAbort = abort;
  _panel()?.setBusy?.(true);

  try {
    // The message goes as written: paths the person mentions are already in it
    // and the orchestrator reads them itself (Read/Glob/Grep in the project).
    // (The browser used to paste the first 3,000 chars of up to 5 mentioned
    // files — up to 15 KB more per message, rarely the relevant part.)
    const body = { project_id: parseInt(pid), message: texto || '' };
    if (historial.length) body.historial = historial;
    // Idioma de la interfaz: Jarvis responde (y avisa) en el mismo idioma.
    body.lang = window.JarvisI18n?.lang?.() === 'es' ? 'es' : 'en';
    if (imagenBase64) {
      body.image_base64 = imagenBase64;
      body.media_type   = mediaType || 'image/jpeg';
    }

    // Intentar STREAMING (la respuesta aparece en vivo, token a token). Si falla
    // ANTES de empezar, fallback automático al /chat clásico → red de seguridad.
    let data;
    try {
      data = await _chatStream(body, pid, abort.signal);   // crea/actualiza la burbuja en vivo; devuelve el 'done'
    } catch (errStream) {
      // Cancelado por el usuario, o el server ya contestó un error concreto
      // (sin CLI, proyecto inexistente): reintentar por /chat repetiría la
      // consulta — y, si ya había arrancado, las acciones.
      if (errStream?.name === 'AbortError') {
        if (pid === projectId) agregarMensajeChat('jarvis', _sbT('Cancelado.'));
        return;
      }
      if (errStream?.sinFallback) throw errStream;
      console.warn('[orch] streaming no disponible → fallback /chat:', errStream?.message || errStream);
      data = await _chatNoStream(body);
      if (pid === projectId) agregarMensajeChat('jarvis', data.response);
      else { _sesionChat(pid).push({ rol: 'jarvis', texto: data.response }); _guardarChat(pid); }
    }

    if (data?.error_codigo && pid === projectId) _accionErrorChat(data.error_codigo);

    // Acciones/terminales — SOLO si seguimos en el MISMO proyecto (si el usuario
    // navegó, el trabajo ya quedó hecho server-side para `pid` y se verá al volver allí).
    if (pid === projectId) {
      if (data.closed_all) cerrarTodasLasTerminales();
      if (data.created_terminals?.length) {
        for (const t of data.created_terminals) agregarTarjetaTerminal(t);
        actualizarVista();
      }
    }

  } catch (err) {
    if (pid === projectId) {
      agregarMensajeChat('jarvis', `Error: ${err.message}`);
      if (err.codigo) _accionErrorChat(err.codigo);
    }
  } finally {
    if (_orchAbort === abort) _orchAbort = null;
    _panel()?.setBusy?.(false);
    setEstado('idle');
    // Solo recuperar el foco si el usuario no está escribiendo en otro campo
    // ni metido en un iframe (la respuesta tarda segundos; robarle el foco
    // le corta el tipeo o le deselecciona el input de la app del preview).
    if (!_focoOcupadoEnOtroLado()) _panelTA()?.focus();
  }
}

// Consulta en curso (una por vez): el botón Detener del panel la aborta.
let _orchAbort = null;
window._orchOnStop = () => _orchAbort?.abort();

// Texto de progreso para cada tool de lectura que usa el orquestador.
const _ORCH_VERBO_TOOL = { Read: 'Leyendo', Grep: 'Buscando', Glob: 'Explorando' };
function _textoProgreso(ev) {
  const verbo = _sbT(_ORCH_VERBO_TOOL[ev.herramienta] || 'Consultando');
  const det = String(ev.detalle || '').split('/').slice(-2).join('/');
  return det ? `${verbo} ${det}…` : `${verbo}…`;
}

// POST /chat-stream + revela el 'message' token a token. Devuelve el evento 'done'
// (response + actions + created_terminals + closed_all), igual que /chat. Solo
// LANZA (→ fallback) si falla ANTES de recibir cualquier evento; si el server ya
// empezó a contestar, finaliza con lo que haya (reintentar por /chat repetiría
// las acciones). Mientras espera muestra qué contexto recibió Jarvis y qué lee.
async function _chatStream(body, pid, signal) {
  const res = await fetch('/api/orchestrator/chat-stream', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const err = new Error(`HTTP ${res.status}`);
    if (res.status >= 400 && res.status < 500) {
      // Error concreto del server (409 sin CLI, 404…): /chat daría lo mismo.
      err.sinFallback = true;
      try {
        const j = await res.json();
        const d = j?.detail;
        err.message = (typeof d === 'string' ? d : d?.message) || err.message;
        if (d && typeof d === 'object' && d.error) err.codigo = d.error;   // p.ej. no_cli → «Instalar»
      } catch {}
    }
    throw err;
  }

  const msgId = crypto.randomUUID?.() ?? String(Date.now() + Math.random());
  let burbuja = false, acumulado = '', done = null, recibido = false;
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';

  // Render solo si seguimos en el proyecto que envió (si navegó, el panel es de otro
  // proyecto → no pintar ahí; el texto se preserva en chatSesiones[pid] al cerrar).
  const mostrar = (t) => {
    if (pid !== projectId) return;
    if (!burbuja) { _renderMensaje('jarvis', t, { id: msgId }); burbuja = true; }
    else _panel()?.updateMessage(msgId, t);
  };
  const estado = (t) => { if (pid === projectId && !burbuja) _panel()?.setTypingStatus?.(t); };

  for (;;) {
    let chunk;
    try { chunk = await reader.read(); }
    catch (e) {
      if (e?.name === 'AbortError') throw e;
      if (!recibido) throw e;    // error antes de cualquier evento → fallback
      break;
    }
    if (chunk.done) break;
    buf += dec.decode(chunk.value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const linea = buf.slice(0, i).trim();
      buf = buf.slice(i + 2);
      if (!linea.startsWith('data:')) continue;
      let ev;
      try { ev = JSON.parse(linea.slice(5).trim()); } catch { continue; }
      recibido = true;
      if (ev.type === 'token') {
        acumulado += ev.chunk;
        mostrar(acumulado);
      } else if (ev.type === 'reinicio') {
        acumulado = '';          // mensaje nuevo del asistente: no duplicar el texto
      } else if (ev.type === 'contexto') {
        if (ev.bloques?.length) estado(`${_sbT('Mirando')}: ${ev.bloques.map(_sbT).join(' · ')}`);
      } else if (ev.type === 'progreso') {
        estado(_textoProgreso(ev));
      } else if (ev.type === 'done') {
        done = ev;
      } else if (ev.type === 'error') {
        done = { response: acumulado || ('⚠ ' + _chatT(ev.detail || 'Error')), actions: [],
                 created_terminals: [], closed_all: false, error_codigo: ev.codigo || null };
      }
    }
  }

  if (!done) {
    if (!recibido) throw new Error('stream vacío');   // → fallback
    done = { response: acumulado || ('⚠ ' + _sbT('La respuesta se cortó.')), actions: [],
             created_terminals: [], closed_all: false };
  }
  mostrar(done.response || acumulado);   // texto final autoritativo
  _sesionChat(pid).push({ rol: 'jarvis', texto: done.response || acumulado });
  _guardarChat(pid);
  return done;
}

async function _chatNoStream(body) {
  const res = await fetch('/api/orchestrator/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.ok) {
    // El server dice POR QUÉ ({error: codigo, message}): sin sesión, sin cuota…
    const err = new Error(`HTTP ${res.status}`);
    try {
      const d = (await res.json())?.detail;
      if (typeof d === 'string') err.message = d;
      else if (d?.message) { err.message = d.message; err.codigo = d.error || null; }
    } catch {}
    throw err;
  }
  return await res.json();
}

// Falla del motor de Jarvis con remedio conocido → un botón que lleva al remedio
// (el chat ya mostró el motivo; esto es el «qué hago»). codigo: orq_cli.diagnosticar.
function _accionErrorChat(codigo) {
  if (codigo === 'login' || codigo === 'limite') {
    toast(_sbT(codigo === 'login' ? 'Jarvis necesita una sesión de Claude' : 'La cuenta de Claude llegó a su límite'),
      'warning', 12000, { accion: { texto: _sbT('Abrir Cuentas'), alHacer: () => window.JarvisSettings?.open?.('cuentas') } });
  } else if ((codigo === 'no_instalado' || codigo === 'no_cli') && window.JarvisCliInstalar?.instalar) {
    toast(_sbT('Falta el CLI de Claude'), 'warning', 12000,
      { accion: { texto: _sbT('Instalar'), alHacer: async () => {
        const CI = window.JarvisCliInstalar;
        if (!CI.cliPorId('claude')) await CI.refrescar();   // estado de /api/clis aún sin cargar
        CI.instalar('claude');
      } } });
  }
}

// ─── Grid de terminales ───────────────────────────────────────────

function actualizarLayoutGrid() {
  // El template del grid lo controla el motor (window.TerminalLayout); este
  // helper queda como puente que pide un relayout/refit al motor.
  window.TerminalLayout?.relayoutAll();
}

function actualizarVista() {
  const n = terminales.size;
  if (n === 0) {
    elVacio?.classList.remove('oculto');
    elGrid?.classList.add('oculto');
  } else {
    elVacio?.classList.add('oculto');
    elGrid?.classList.remove('oculto');
  }
  actualizarLayoutGrid();
  actualizarSidebarBadge(n);
  window.JarvisSidebar?.pintarTerminales?.();
  // rAF en vez de setTimeout(50): el refit corre tras el layout real (el grid recién
  // mostrado ya está medido) ~16ms en vez de 50ms → más snappy y igual de correcto.
  requestAnimationFrame(() => terminales.forEach((_, id) => refitTerminal(id)));
}

// ─── Tarjeta de terminal ──────────────────────────────────────────

function agregarTarjetaTerminal(terminal) {
  const { id, nombre, tipo_ia } = terminal;

  const card = document.createElement('div');
  card.className = 'terminal-card';
  card.id        = `terminal-card-${id}`;
  card.innerHTML = `
    <div class="terminal-chrome">
      <span class="t-logo" id="ia-logo-${id}" data-tipo="${esc(tipo_ia)}" title="${esc(nombre)}" data-i18n-skip>
        ${window.cliLogo ? cliLogo(tipo_ia, 14) : ''}<span class="t-estado" aria-hidden="true"></span>
      </span>
      <span class="t-name" id="name-${id}" data-nombre="${esc(nombre)}" title="${esc(nombre)}" data-i18n-skip>${esc(nombre)}</span>
      <span class="t-drag" aria-hidden="true"></span>
      <span class="t-status t-status-idle" id="status-${id}" aria-hidden="true"></span>
      <span class="t-acciones">
        <button class="btn-icon btn-icon--sm t-btn t-btn-more" type="button" data-id="${id}" aria-label="Más acciones" data-tip="Más acciones">${icon('dots-h', 14)}</button>
        <button class="btn-icon btn-icon--sm t-btn t-btn-max" type="button" data-id="${id}" aria-label="Maximizar" data-tip="Maximizar">
          <svg class="t-icon-max" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
          <svg class="t-icon-restore" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>
        </button>
        <button class="btn-icon btn-icon--sm t-btn t-btn-close" type="button" data-id="${id}" aria-label="Cerrar terminal" data-tip="Cerrar terminal (mata el agente)">${icon('x', 14)}</button>
      </span>
    </div>
    <div class="terminal-body" id="term-body-${id}"></div>
  `;

  if (!elGrid) return;
  elGrid.appendChild(card);
  crearTerminal(`term-body-${id}`, id, tipo_ia);
  window.TerminalLayout?.add(id);

  // El nombre de la card es de SOLO LECTURA: al hacer hover, el atributo `title`
  // muestra el nombre completo (útil cuando la card angosta lo trunca con "…").
  // Se quitó la edición inline a pedido del usuario — antes el hover mostraba
  // "Click para editar nombre" en vez del nombre real. Además, los nombres de
  // terminal son la identidad de coordinación del swarm (mailbox / Agents Live),
  // así que renombrarlos al vuelo era riesgoso.

  // Botones del chrome: max → toggle; close → eliminar. (El botón Historial se
  // removió el 2026-07-05: se copia y scrollea directo en la terminal. El menú
  // ⋯ de ajustes se fue con el subsistema de shells de la era Windows: con
  // tmux el shell es el del login y no había nada que configurar.)
  card.querySelector('.t-btn-max')?.addEventListener('click', () => toggleMaximizarTerminal(id));
  card.querySelector('.t-btn-more')?.addEventListener('click', (e) => _menuTerminal(e.currentTarget, id, e.detail === 0));
  card.querySelector('.t-btn-close')?.addEventListener('click', async () => {
    // ✕ = ELIMINAR de verdad: DELETE → mata la sesión tmux/agente, marca activa=0
    // en la DB y libera el cupo. Antes solo DESCONECTABA (la card desaparecía pero
    // la terminal seguía activa=1) → seguía contando para el máximo y reaparecía
    // en F5: el usuario "sacaba" terminales que volvían solas. eliminarTerminal()
    // ya hace desconectar + DELETE + quitar card + relayout + actualizarVista.
    // Guard anti-misclick (2026-07-02): SOLO si agent_watch la vio trabajando
    // hace un momento se pide confirmación — un click errado sobre un agente a
    // mitad de tarea perdía todo sin preguntar. En idle: cero fricción, como siempre.
    if (_faseTerminales[id] === 'trabajando') {
      const nom = document.getElementById(`name-${id}`)?.dataset.nombre || `Terminal ${id}`;
      const ok = await confirmar(
        _sbT('{nombre} está trabajando ahora mismo. Eliminarla mata al agente y su trabajo sin commitear.').replace('{nombre}', nom),
        { titulo: _sbT('¿Eliminar la terminal?'), confirmText: 'Eliminar', peligro: true },
      );
      if (!ok) return;
    }
    eliminarTerminal(id);
  });
}

// «⋯» of a terminal card: the actions that don't deserve a permanent button.
function _menuTerminal(anchor, id, teclado) {
  if (!window.ui?.menu) return;
  const nombre = document.getElementById(`name-${id}`)?.dataset.nombre || `Terminal ${id}`;
  const max = terminalMaximizadaId === id;
  const otras = [...terminales.keys()].filter((k) => String(k) !== String(id));
  window.ui.menu(anchor, [
    { group: nombre },
    { label: max ? _sbT('Restaurar tamaño') : _sbT('Maximizar'), icon: max ? 'minimize' : 'maximize', onSelect: () => toggleMaximizarTerminal(id) },
    { label: _sbT('Copiar ruta del proyecto'), icon: 'copy', onSelect: async () => {
      const p = _sbProyectos.find((x) => String(x.id) === String(projectId));
      try { await navigator.clipboard.writeText(p?.ruta || ''); toast(_sbT('Ruta copiada al portapapeles'), 'success'); }
      catch { toast(p?.ruta || '', 'info'); }
    } },
    { label: _sbT('Reconectar'), icon: 'refresh', onSelect: () => window.sanearTerminales?.() },
    { label: _sbT('Nueva terminal'), icon: 'plus', kbd: 'Ctrl \\', onSelect: () => _abrirQuickPicker() },
    '-',
    { label: _sbT('Cerrar las demás'), icon: 'x', disabled: !otras.length, onSelect: async () => {
      if (!(await confirmar(_sbT('Se cierran {n} terminales y sus agentes.').replace('{n}', otras.length),
        { titulo: _sbT('¿Cerrar las demás terminales?'), confirmText: _sbT('Cerrar'), peligro: true }))) return;
      otras.forEach((k) => eliminarTerminal(k));
    } },
    { label: _sbT('Cerrar terminal'), icon: 'x', danger: true, onSelect: () => document.querySelector(`#terminal-card-${id} .t-btn-close`)?.click() },
  ], { lado: 'bottom', alinear: 'end', teclado });
}

// (El modal de Historial de terminal —abrirHistorialTerminal, capturaba el pane
//  vía GET /api/terminals/{id}/history y lo mostraba en un textarea seleccionable—
//  se removió el 2026-07-05. Junto con él ya se había ido el overlay de
//  conversación de claude (abrirConversacionSeleccionable, 2026-07-03).)

// Maximización de una terminal: oculta las demás y la card elegida ocupa todo el grid.
// Estado a nivel módulo: solo una terminal puede estar maximizada a la vez.
let terminalMaximizadaId = null;

// ─── «Disposición» (top bar ▦): layout picker, re-tile, focus, light terminal ──
// Re-tile = the REAL reset (audit 2026-07-02): besides re-laying out, it heals
// every live terminal (term.reset() + refresh → the backend re-captures the pane
// and re-seeds screen + scrollback). The delay lets the re-tile resizes settle.
function _redistribuir() {
  window.TerminalLayout?.reset();
  setTimeout(() => window.sanearTerminales?.(), 200);
}
window.JarvisDisposicion = { redistribuir: _redistribuir };

const _TERM_CLARA_LS = 'jarvis.terminal.clara';
function _terminalClara() { return document.documentElement.getAttribute('data-terminal') === 'clara'; }
function _ponerTerminalClara(on) {
  if (on) document.documentElement.setAttribute('data-terminal', 'clara');
  else document.documentElement.removeAttribute('data-terminal');
  try { localStorage.setItem(_TERM_CLARA_LS, on ? '1' : '0'); } catch { /* sin storage */ }
  // terminal.js re-reads --ob-term-* on theme-changed
  window.dispatchEvent(new CustomEvent('theme-changed', { detail: window.JarvisThemes?.actual?.() || {} }));
}

function _menuDisposicion(anchor, teclado) {
  if (!window.ui?.menu) return;
  const activa = _idCardActiva();
  const claro = window.JarvisThemes?.modoEfectivo?.() === 'light';
  window.ui.menu(anchor, [
    { label: _sbT('Elegir disposición…'), icon: 'list-checks', disabled: !terminales.size,
      onSelect: () => window.TerminalLayout?.abrirDisposicion?.(anchor) },
    { label: _sbT('Redistribuir terminales'), icon: 'refresh', disabled: !terminales.size, onSelect: _redistribuir },
    { label: terminalMaximizadaId != null ? _sbT('Restaurar tamaño') : _sbT('Maximizar la terminal activa'),
      icon: terminalMaximizadaId != null ? 'minimize' : 'maximize', disabled: activa == null && terminalMaximizadaId == null,
      onSelect: () => toggleMaximizarTerminal(terminalMaximizadaId != null ? terminalMaximizadaId : activa) },
    '-',
    { label: _sbT('Terminal clara'), checked: _terminalClara(), disabled: !claro,
      hint: claro ? '' : _sbT('en modo claro'),
      tip: _sbT('Para CLIs con tema claro. Con tema oscuro, el texto blanco no se vería.'),
      onSelect: () => _ponerTerminalClara(!_terminalClara()) },
  ], { lado: 'bottom', alinear: 'end', teclado });
}

function toggleMaximizarTerminal(id) {
  const card = document.getElementById(`terminal-card-${id}`);
  if (!card) return;

  if (terminalMaximizadaId === id) {
    window.TerminalLayout?.restore(id);
    terminalMaximizadaId = null;
    // Salir de pantalla completa: el dock vuelve a su ancho normal de antes.
    window.JarvisDock?.exitAgentFullscreen?.();
  } else {
    window.TerminalLayout?.maximize(id);
    terminalMaximizadaId = id;
    // Pantalla completa de este agente: el dock toma el ancho que dejaste la
    // última vez para ÉL (si lo ensanchaste ahí), o queda como estaba.
    window.JarvisDock?.enterAgentFullscreen?.(id);
    // Si ESTE agente tiene un localhost vivo (dev server o demo/mockup), salta
    // al Web Preview con esa URL — contraparte del "panel cerrado se queda
    // cerrado" ante dev_server_detectado (pedido 2026-07-11). Al restaurar la
    // card, exitAgentFullscreen devuelve el dock a como estaba.
    _saltarLocalhostDeTerminal(id, () => terminalMaximizadaId === id);
  }

  _sincronizarBotonesMax();
  // El fit lo hace el motor (maximize/restore → _refit forzado e inmediato).
  // No agregamos otro setTimeout acá: evitar fits compitiendo = sin glitch.
}

// El preview SIGUE al agente: si ESA terminal tiene un localhost vivo (el más
// reciente que levantó — dev server o demo/mockup), abrir el Web Preview sobre
// esa URL. Lo llaman maximizar la card Y seleccionarla en la vista global con
// el panel abierto. La fuente es el endpoint POR TERMINAL (busca en el
// snapshot vivo y, si no está — reinicio del server o URL que scrolleó —, en
// el scrollback completo del pane con chequeo de liveness). revealTab abre el
// dock SIN crear override por-agente ni tocar la base (salto programático, no
// gesto del usuario); abrirLink reusa la pestaña de esa dirección y la
// RECARGA (pedido 2026-07-11: redirigir + refresh para ver los cambios del
// agente). `vigente` deja al llamador invalidar el salto si su condición
// caducó durante el fetch.
async function _saltarLocalhostDeTerminal(id, vigente) {
  try {
    const r = await fetch(`/api/orchestrator/preview/${projectId}/terminal/${id}/localhost`);
    if (!r.ok) return;
    const s = await r.json();
    if (!s?.url || (vigente && !vigente())) return;
    window.JarvisDock?.revealTab?.('preview');
    const pane = document.getElementById('jw-pane-preview');
    window.WebPreview?.init?.(pane);
    window.WebPreview?.abrirLink?.(s.url);
  } catch { /* server reiniciando: la selección/maximizar sigue sin el salto */ }
}

// Selección de terminal en la vista global (mosaico): con el panel ABIERTO, el
// preview sigue al agente seleccionado — clickear la terminal de un agente que
// tiene localhost vivo lo muestra en el panel (pedido 2026-07-11). Con el
// panel CERRADO no se abre nada (regla "cerrado se queda cerrado"); en
// pantalla completa el salto ya lo hace toggleMaximizarTerminal. Listener en
// document: corre DESPUÉS del click-handler de terminal.js (que marca la card
// `.activa`), así la selección ya está aplicada al decidir.
document.addEventListener('click', (e) => {
  if (e.target.closest?.('.t-btn, button, a')) return;  // botones de la card no son "selección"
  const card = e.target.closest?.('.terminal-card');
  if (!card || !card.classList.contains('activa')) return;
  if (terminalMaximizadaId != null) return;
  if (!window.JarvisDock?.isOpen?.()) return;
  const id = parseInt(card.id.replace('terminal-card-', ''), 10);
  if (!Number.isFinite(id)) return;
  _saltarLocalhostDeTerminal(id, () =>
    terminalMaximizadaId == null
    && window.JarvisDock?.isOpen?.()
    && document.querySelector('.terminal-card.activa')?.id === `terminal-card-${id}`);
});

// Sincroniza tooltip/aria/clase de todos los botones de maximizar con
// terminalMaximizadaId. Se llama desde toggle y también al eliminar/desconectar
// terminales, para que un botón no quede con aria-label='Restaurar tamaño'
// sobre una card que ya no está maximizada.
function _sincronizarBotonesMax() {
  document.querySelectorAll('.t-btn-max').forEach(btn => {
    const btnId = parseInt(btn.dataset.id, 10);
    const activa = btnId === terminalMaximizadaId;
    btn.classList.toggle('activa', activa);
    btn.setAttribute('aria-pressed', String(activa));
    btn.setAttribute('data-tip', activa ? 'Restaurar tamaño' : 'Maximizar');
    btn.setAttribute('aria-label', activa ? 'Restaurar tamaño' : 'Maximizar');
  });
}

// ─── Gestión de terminales ────────────────────────────────────────

// Mata tmux completamente (los archivos del proyecto en main se mantienen)
// Pip de estado de la card de terminal (CSS en base.css: .t-status-*).
// Estados: 'idle' | 'thinking' (violeta respira) | 'watching' (verde) | 'error' (rojo)
// Nombre visible de una terminal (para notificaciones del SO).
function _nombreTerm(id) {
  return document.getElementById(`name-${id}`)?.textContent?.trim() || `Terminal ${id}`;
}

function setTerminalStatus(terminalId, estado) {
  window.AgentSemaphore?.set?.(terminalId, estado);   // semáforo de la barra
  const wrap = document.getElementById(`status-${terminalId}`);
  if (!wrap) return;
  wrap.classList.remove('t-status-idle', 't-status-thinking', 't-status-watching', 't-status-error');
  wrap.classList.add(`t-status-${estado}`);
  wrap.setAttribute('aria-label', estado);
}
window.setTerminalStatus = setTerminalStatus;

async function eliminarTerminal(id) {
  if (terminalMaximizadaId === id) { terminalMaximizadaId = null; _sincronizarBotonesMax(); }
  // Olvidar el ancho de dock recordado para este agente (y salir de su contexto
  // de pantalla completa si estaba activo).
  window.JarvisDock?.forgetAgentFullscreen?.(id);
  window.TerminalAura?.apagar?.(id);
  window.AgentSemaphore?.quitar?.(id);
  desconectarTerminal(id);
  try { await fetch(`/api/terminals/${id}`, { method: 'DELETE' }); }
  catch (err) { console.error('Error eliminando terminal:', err); }
  document.getElementById(`terminal-card-${id}`)?.remove();
  window.TerminalLayout?.remove(id);
  actualizarVista();
}

// Desconecta todos los WS sin matar tmux — para cambio de proyecto
function desconectarTodasLasTerminales() {
  terminalMaximizadaId = null;
  // Salir del contexto de pantalla completa (sin olvidar los anchos: las
  // terminales siguen vivas al cambiar de proyecto y podés volver a maximizarlas).
  window.JarvisDock?.exitAgentFullscreen?.();
  _sincronizarBotonesMax();  // botones que quedaran 'activa' antes del remove
  [...terminales.keys()].forEach(id => {
    desconectarTerminal(id);
    document.getElementById(`terminal-card-${id}`)?.remove();
  });
  actualizarVista();
}

// Elimina todas las terminales (kill tmux) — para "cerrar todo" del orquestador
function cerrarTodasLasTerminales() {
  [...terminales.keys()].forEach(id => eliminarTerminal(id));
}

// ─── Live levels: titles, working state, rings, counts — ONE poll ──────
// Claude Code (y toda CLI que publique OSC title) escribe en el título del
// pane de tmux un resumen corto de su tarea actual; agent_watch sabe quién
// trabaja; core/atencion quién te necesita. TODO eso llega en la respuesta de
// GET /api/agentes, que la barra lateral pollea cada 4 s (y al instante tras
// cada evento WS de agente) y publica como `jw-agentes-vivos`. Antes el shell
// polleaba además /terminal-titles y /projects/working cada 3 s cada uno para
// la MISMA respuesta (40 pedidos/min con la pestaña quieta).
// Mientras hay título, .t-name lo muestra tal cual; cuando la CLI no publica
// nada (shell pelado) vuelve el nombre de la DB. SOLO lectura; el hover
// (title) muestra el texto completo. El título va TAL CUAL lo escribe el
// agente (no se manda a traducir).
// Working state per card = the poll OR the WS edge (agente_trabajando not yet
// closed by agente_termino/espera): agent_watch keeps a terminal working while
// it CONFIRMS the end, but its phase already reads idle — the edge bridges
// that window; an edge the poll contradicts > 20 s is dropped (lost events).
const _trabWs = new Map();            // tid(String) → {noDesde} (WS agente_trabajando)
const _TRAB_GRACIA_MS = 20000;
function _aplicarNivelesVivos(agentes) {
  if (document.hidden) return;
  const P = window.JarvisSidebarPure;
  if (!P?.nivelesVivos) return;
  const v = P.nivelesVivos(agentes, projectId);
  // 1 · titles of the open project's cards
  if (projectId) {
    for (const [tid, titulo] of Object.entries(v.titulos)) {
      const el = document.getElementById(`name-${tid}`);
      if (!el || document.activeElement === el) continue;  // no pisar edición en curso
      if (titulo) {
        if (el.textContent !== titulo) el.textContent = titulo;
        el.title = titulo;                 // hover = título vivo completo
        el.classList.add('t-name-live');
      } else if (el.classList.contains('t-name-live')) {
        // El agente dejó de publicar título → restaurar el nombre real de la DB.
        el.classList.remove('t-name-live');
        el.textContent = el.dataset.nombre || el.textContent;
        el.title = el.textContent;         // hover = nombre completo
      }
    }
    // 2 · working state of the cards (level, self-healing after a reload)
    const on = P.fusionarTrabajo(_trabWs, v.trabajando, Date.now(), _TRAB_GRACIA_MS);
    for (const tid of terminales.keys()) {
      document.getElementById(`terminal-card-${tid}`)?.classList.toggle('t-trabajando', on.has(String(tid)));
    }
  }
  // 3 · project rings (the 60 s fold-back grace lives in _sbAplicarTrabajo)
  for (const p of _sbProyectos) _sbAplicarTrabajo(p.id, v.proyectos.has(String(p.id)));
  // 4 · attention of every project
  _sbAtencionRaw = v.atencion; _sbAplicarAtencion();
  // 5 · terminal count of the OTHER projects (the open one: terminales.size)
  for (const p of _sbProyectos) {
    if (String(p.id) === String(projectId)) continue;
    p.terminales_activas = v.counts[String(p.id)] || 0;
  }
  // Persistir qué fichas están grandes AHORA (señal + gracias en curso): el
  // próximo page load (reload / update del server) arranca de acá, no de cero.
  // Recién DESPUÉS del overlay del primer fetch — si no, un tick temprano con la
  // señal fría pisaría la memoria de la página anterior antes de usarla.
  if (cargarSidebar._overlayHecho) {
    const grandes = new Set([...v.proyectos]);
    for (const k of _sbRepliegueTimers.keys()) grandes.add(k);
    _sbPersistirFichas(grandes);
  }
  window.JarvisSidebar?.pintarTerminales?.();   // the nested rows show the same live titles
}
window.addEventListener('jw-agentes-vivos', (e) => _aplicarNivelesVivos(e.detail?.agentes || []));
// A WS agent event → the ONE poll right away (debounced), not three fetches.
function _pingTitulos() { _pingSidebar(); }
function _pingAnillos() { _pingSidebar(); }
let _sidebarDeb = 0;
function _pingSidebar() { clearTimeout(_sidebarDeb); _sidebarDeb = setTimeout(() => window.JarvisSidebar?.refrescar?.(), 300); }

// ─── Nuevo proyecto · Nueva terminal ──────────────────────────────────
// «Nuevo proyecto» (Ctrl+T, el + de Proyectos, la bienvenida) = buscar la
// carpeta en tu PC o pegar el link de GitHub (sections/proyecto-nuevo/). Al
// terminar entra al proyecto y abre «Nueva terminal» para poner las terminales.
// «Nueva terminal» (Ctrl+\, la franja, el estado vacío) = elegir qué terminal
// crear en el proyecto actual (sections/terminals/quick-picker.js).
function abrirLauncher() {
  window.JarvisProyectoNuevo?.abrir?.();
}
window.abrirLauncher = abrirLauncher;

// Estado de instalación de los CLIs AL ARRANCAR: queda en window.JarvisClisEstado
// (+ localStorage) para que «Nueva terminal» pinte «Falta instalar» al instante.
function _cargarEstadoClis() {
  if (!window.JarvisClisEstado) {
    try {
      const prev = JSON.parse(localStorage.getItem('jarvis_clis_estado') || 'null');
      if (prev && Array.isArray(prev.clis)) window.JarvisClisEstado = prev;
    } catch { /* localStorage roto: seguimos por red */ }
  }
  fetch('/api/clis')
    .then(r => (r.ok ? r.json() : null))
    .then(d => {
      if (!d) return;
      // publica en la cache compartida + localStorage + evento `clis-estado`
      if (window.JarvisCliInstalar?.aplicarEstado) window.JarvisCliInstalar.aplicarEstado(d);
      else { window.JarvisClisEstado = d; try { localStorage.setItem('jarvis_clis_estado', JSON.stringify(d)); } catch { /* cuota */ } }
    })
    .catch(() => {});
}

function _quickCrearTerminal(counts) {
  const lote = window.JarvisLauncherState.loteDesdeContadores(counts || {}, terminales.size);
  if (!lote.length) return;
  _crearTerminalesEnLote(lote, null)
    .catch(err => toast(_sbT('No se pudo crear la terminal: {m}').replace('{m}', _sbT(err.message)), 'error'));
}

function _abrirQuickPicker() {
  if (!projectId) { abrirLauncher(); return; }
  const max = window.JarvisLauncherState?.MAX_TERMINALES ?? 12;
  // El tope de aquí es solo UX; el backend reimpone MAX_TERMINALES en el batch.
  if (terminales.size >= max) { toast(_sbT('Máximo {n} terminales').replace('{n}', max), 'warning'); return; }
  window.QuickPicker?.abrir({
    proyecto: document.getElementById('project-title')?.textContent || '',
    onPick: _quickCrearTerminal,
  });
}
window.JarvisNuevoAgente = _abrirQuickPicker;

// Ctrl+\ (configurable, shell/controles.js), en capture phase.
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
  if (window.JarvisControls.capturando() || _hayDialogo()) return;   // capturing the chord / a modal dialog owns the keys
  if (!window.JarvisControls.esAtajo('quick-terminal', e)) return;
  // Guard puro (testeado en Node): bloquea en campos de texto reales pero NO en
  // el textarea oculto de xterm — con foco en una terminal el atajo corre igual.
  if (window.QuickPicker?.focoBloqueaAtajo(document.activeElement)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  _abrirQuickPicker();
}, true);

// Crea el lote en el proyecto ACTUAL y agrega las cards.
async function _crearTerminalesEnLote(lote, carpeta) {
  const res = await fetch(`/api/projects/${projectId}/terminals/batch`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ terminales: lote, carpeta: carpeta || null, comando: null }),
  });
  if (!res.ok) { const e = await res.json(); throw new Error(e.detail || `HTTP ${res.status}`); }
  const creadas = await res.json();
  for (const t of creadas) agregarTarjetaTerminal(t);
  actualizarVista();
  window.JarvisSidebar?.refrescar?.();
}

// ─── Franja de proyectos: ocultar/mostrar (Ctrl+B) ───────────────
const _STRIP_KEY = 'jarvis.strip.hidden';   // valores: '1' (oculta) / '0' (visible)

function _aplicarEstadoStrip(oculta) {
  // FLIP de las cards: el ancho del grid cambia de un saque (regla xterm: jamás
  // animar width — reflow continuo del mosaico), pero la POSICIÓN de cada card
  // desliza por transform (compositor puro, xterm ni se entera). El contenido
  // re-wrapea UNA vez (el fit de siempre); el movimiento deja de ser teleport.
  const cards = [...document.querySelectorAll('.terminal-card')].filter(el => el.offsetParent !== null);
  const antes = new Map(cards.map(el => [el, el.getBoundingClientRect()]));
  // Fuente de verdad única: body.jw-rail. El CSS colapsa la franja a 58px
  // (cuadraditos) y corre el margin del .jw-main. NO es display:none: el
  // riel sigue mostrando los proyectos como tiles (como el mockup).
  document.body.classList.toggle('jw-rail', oculta);
  // Ancho instantáneo → UN solo relayout del mosaico, sin animación de width
  // (evita el reflow continuo de xterm que causaba lag/parpadeos).
  window.TerminalLayout?.relayoutAll?.();   // render() sincrónico: px nuevos ya puestos
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for (const el of cards) {
      const a = antes.get(el), b = el.getBoundingClientRect();
      const dx = a.left - b.left, dy = a.top - b.top;
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) continue;
      el.getAnimations().filter(x => x.id === 'jw-rail-flip').forEach(x => x.cancel());
      const an = el.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
        { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' });
      an.id = 'jw-rail-flip';
    }
  }
}

// B10: at phone width (< JarvisStrip.ANCHO_ANGOSTO CSS px) the sidebar folds
// to the rail on its own; Ctrl+B there expands it for the moment without
// touching the saved preference (which rules again on a wide window).
let _expandidaAngosto = false;
const _anchoCss = () => window.innerWidth / (window.JarvisEscala?.zoom?.() || 1);
const _stripGuardada = () => { try { return localStorage.getItem(_STRIP_KEY) === '1'; } catch { return false; } };
const _esAngosto = () => _anchoCss() < (window.JarvisStrip?.ANCHO_ANGOSTO || 720);
function _railAhora() {
  return window.JarvisStrip?.railEfectivo
    ? window.JarvisStrip.railEfectivo(_stripGuardada(), _anchoCss(), _expandidaAngosto)
    : _stripGuardada();
}

function toggleStrip(action = 'toggle') {
  if (_esAngosto()) {               // narrow: a temporary expand/fold, not saved
    _expandidaAngosto = !window.JarvisStrip.nextStripHidden(!_expandidaAngosto, action);
    _aplicarEstadoStrip(_railAhora());
    return;
  }
  // try/catch: localStorage puede lanzar en modo privado/cookies bloqueadas
  // (mismo patrón defensivo que los bindings PTT).
  const oculta = window.JarvisStrip.nextStripHidden(_stripGuardada(), action);
  try { localStorage.setItem(_STRIP_KEY, oculta ? '1' : '0'); } catch {}
  _aplicarEstadoStrip(oculta);
}
window.toggleStrip = toggleStrip;
let _railRaf = 0;
window.addEventListener('resize', () => {
  cancelAnimationFrame(_railRaf);
  _railRaf = requestAnimationFrame(() => {
    if (!_esAngosto()) _expandidaAngosto = false;
    const rail = _railAhora();
    if (rail !== document.body.classList.contains('jw-rail')) _aplicarEstadoStrip(rail);
  });
});

// La puerta del header togglea el modo riel (franja ⇄ 58px de íconos).
document.getElementById('jw-strip-hide')?.addEventListener('click', () => toggleStrip('toggle'));

// (The rail's own floating tooltip (.jw-railtip) is gone: shared/tip.js shows the
// project row's title — upgraded to data-tip — on the right while in rail mode.)

// Restaurar estado persistido al cargar.
window.addEventListener('DOMContentLoaded', () => {
  _aplicarEstadoStrip(_railAhora());
});

// Ctrl+B / ⌘B → toggle de la franja (no interferir si se escribe en input).
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
  if (!(e.key === 'b' || e.key === 'B' || e.code === 'KeyB')) return;
  if (_hayDialogo()) return;
  // TEXTAREA incluye el xterm-helper-textarea: con foco en una terminal el
  // atajo NO togglea (el usuario puede estar en nano/htop usando Ctrl+B).
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  e.preventDefault();
  toggleStrip('toggle');
});

// ─── Helpers ──────────────────────────────────────────────────────

// Escapa & < > " ' — también COMILLAS: esc() se usa dentro de atributos
// (data-path="…", title="…") y un nombre de archivo con `"` no debe poder
// abrir un atributo nuevo (XSS). El truco textContent→innerHTML NO escapa comillas.
function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ═══════════════════════════════════════════════════════════════════
//  PANEL ÚNICO (DOCK) — reemplaza los paneles toggleables viejos
// ═══════════════════════════════════════════════════════════════════

// onTabShown: lo invoca JarvisDock cuando una pestaña se vuelve visible.
// Hace el init/refit lazy de cada sección.
function _onDockTabShown(tab) {
  switch (tab) {
    case 'jarvis': {
      // Mostrar el chat NO debe arrastrarlo al fondo si el usuario venía leyendo
      // más arriba (bug: al volver de "ver los agentes runeando" / cambiar de
      // pestaña del dock, el chat saltaba todo abajo). Solo auto-bajamos si YA
      // estaba pegado al fondo (_userScrolled=false); si scrolleó arriba,
      // respetamos su posición. El contenedor real es panel.$messages.
      const p = window.jarvisPanel;
      if (p?.$messages && !p._userScrolled) p.$messages.scrollTop = p.$messages.scrollHeight;
      break;
    }
    case 'review':
      window.JarvisReview?.mostrarEnPane?.();   // Task 26 lo define
      break;
    case 'files':
      window.JarvisArchivos?.mostrarEnPane?.();
      break;
    case 'preview': {
      // Lazy-init: monta el browser embebido la primera vez (idempotente),
      // luego autollena con el localhost del proyecto si lo hay.
      const panePreview = document.getElementById('jw-pane-preview');
      window.WebPreview?.init?.(panePreview);
      window.WebPreview?.detectar?.(projectId);  // Fase 3
      break;
    }
  }
}
window._onDockTabShown = _onDockTabShown;

// ═══════════════════════════════════════════════════════════════════
//  ORQUESTADOR — Nueva conversación
// ═══════════════════════════════════════════════════════════════════
// (El historial de threads guardados, su modal y el export a .md se
// eliminaron en 2026-12: «Nueva conversación» / /clear solo limpia el chat.)

// Bridge del header del panel orquestador
window._orchOnHeaderAction = async (action) => {
  if (action === 'new-thread') nuevaConversacion();
};

function nuevaConversacion() {
  window.jarvisPanel?.clearMessages?.();
  chatSesiones[projectId] = [];
  _guardarChat(projectId);
  agregarMensajeChat('jarvis', '¿Qué hacemos, señor?');
}

// El viejo "preview badge/pill" de la barra (● preview · :PUERTO) se eliminó:
// los localhost vivos se ven y se cierran desde el menú #jw-localhosts-btn
// (sections/preview/dev-servers.js). El endpoint GET /preview/{id} sigue vivo
// porque lo usa el Web Preview para autodetectar (WebPreview.detectar).


// Bridge para xterm.js (terminal.js lo enchufa en attachCustomKeyEventHandler):
// true = la tecla es de Jarvis, no va al PTY.
window._jarvisHandleControlKey = function (e) {
  if (window.JarvisControls.capturando()) return false;
  // ⌘⇧P dentro de una terminal: «Ir a archivo» (como fuera de ella). ⌘P a secas
  // sigue llegando al shell (en bash/zsh es «comando anterior»).
  if (e.type === 'keydown' && (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey &&
      (e.key === 'p' || e.key === 'P' || e.code === 'KeyP')) {
    _abrirIrAArchivo();
    return true;
  }
  // ⌘K palette · ⌘. code ⇄ agents · ⌘, settings: the document listener already
  // acted (capture phase); here we only keep the key away from the PTY.
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey &&
      (e.code === 'KeyK' || e.code === 'Period' || e.code === 'Comma')) return true;
  // La tecla de voz: ya la atendió shell/voz.js (también en capture).
  return window.JarvisControls.esAtajo('mic-ptt', e);
};
