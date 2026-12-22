// JARVIS — the shell of /workspace: starts the page and moves between projects without
// reloading. It is the only file that knows every section; each has its own global.
// Title bar: barra.js · list: sections/sidebar/ · live messages: eventos.js · states of the
// terminals: estados.js · shortcuts: teclas.js.

let projectId = new URLSearchParams(location.search).get('id');
let _enPantalla = null;      // the one whose terminals are attached: projectId runs ahead during a change
const _t = (s) => window.JarvisI18n?.t?.(s) ?? s;

// Texts born on the server follow the language of the page (core/idioma_ui): told at the
// start only if it has another one, and on every change. Settings waits for the answer.
function _contarIdioma(e) {
  const lang = window.JarvisI18n?.lang?.() === 'en' ? 'en' : 'es';
  if (!e && document.querySelector('meta[name="jw-idioma"]')?.content === lang) return;
  window._idiomaReportado = fetch('/api/system/idioma', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang }), keepalive: true,
  }).catch(() => {});
}
_contarIdioma();
window.addEventListener('jarvis:lang', _contarIdioma);
// Reloaded by an update: its overlay stays until the terminals are back (updater.js).
try { if (sessionStorage.getItem('jw_up_reanudar')) window.JarvisCargar('novedades').catch(() => {}); } catch { /* no storage */ }
window.JarvisCliInstalar?.init?.({ proyectoId: () => projectId });

// ?launcher=nuevo without ?id: the first visit, no project yet. ?agente=<id>: an agent, with
// the last project underneath.
const _primeraVez = !projectId && new URLSearchParams(location.search).get('launcher') === 'nuevo';
const _agenteInicial = window.JarvisShellPure.leerUrl(location.search).agente;
if (!projectId && _agenteInicial) {
  try { projectId = localStorage.getItem(window.JarvisShellPure.K_PROYECTO) || null; } catch { /* no storage */ }
}
if (!projectId && !_primeraVez && !_agenteInicial) location.href = '/';

// ─── What dictation needs from the screen (voz.js) ───────────────
window.JarvisVozHost = {
  proyecto: () => projectId,
  terminales: () => [...terminales.keys()],
  activa: () => window.FocoHover.idDeCard(document.querySelector('.terminal-card.activa')),
  nombre: (id) => window.JarvisTarjetas?.nombre?.(id) || `Terminal ${id}`,
  // Writes at the prompt of a terminal, without Enter. '' = done, or why not.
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
    caja: () => window.JarvisChat.caja(),
    visible: () => window.JarvisDock?.activeTab?.() === 'jarvis',
    abrir: () => window.JarvisDock?.open?.('jarvis'),
    enviar: (texto) => window.JarvisChat.enviar(texto),
  },
  agente: {
    caja: () => (window.JarvisShell?.modo?.() === 'agente' ? window.JarvisAgentes?.caja?.() || null : null),
    nombre: () => document.getElementById('jw-donde-n')?.textContent || _t('El agente'),
  },
};

// ─── Start ───────────────────────────────────────────────────────
if (_primeraVez) {
  window.addEventListener('DOMContentLoaded', () => {
    document.body.classList.add('jw-sin-proyecto');
    document.getElementById('terminals-empty')?.classList.add('oculto');
    document.getElementById('jw-welcome')?.classList.remove('oculto');
    const b = document.getElementById('jw-welcome-cta');
    b?.addEventListener('click', () => window.JarvisProyectoNuevo.abrir());
    b?.focus();
    window.JarvisLista.cargar();
    window.JarvisEstados.iniciar();
  });
} else {
  inicializar();
}

async function inicializar() {
  const grid = document.getElementById('terminals-grid');
  try {
    // Before cargarProyecto(): it creates the cards, and they are born with their place.
    window.TerminalLayout?.setRefitCallback(window.refitTerminal);
    window.TerminalLayout?.setContainer(grid);
    window.TerminalLayout?.init(projectId, grid);
    window.TerminalLayout?.enableInteractions();
    window.JarvisVista?.init?.(projectId);

    window.JarvisShell.conectar({
      proyecto: () => projectId,
      irAProyecto: (id, o = {}) => cambiarProyecto(id, o.push !== false),
      // Back from an agent: the terminals were not displayed, so they have to be measured.
      refit: () => {
        window.TerminalLayout?.relayoutAll?.();
        setTimeout(() => { terminales.forEach((_, id) => refitTerminal?.(id, true)); window.JarvisTarjetas?.enfocar?.(); }, 150);
      },
    });
    if (!projectId) {
      const r = await fetch('/api/projects').catch(() => null);
      projectId = window.JarvisShellPure.proyectoInicial(r?.ok ? await r.json() : [], null);
      if (!projectId) { location.href = '/'; return; }
    }

    projectId = _enPantalla = String(projectId);
    // The browser tab knows the project before the panel restores its open tab.
    window.WebPreview?.onProjectChanged?.(projectId);
    window.JarvisDock?.init({ onTabShown: _alMostrarPestana, onResized: () => terminales.forEach((_, id) => refitTerminal?.(id)) });
    window.JarvisDock?.setProject(projectId);

    window.JarvisEstados.iniciar();
    await Promise.all([cargarProyecto(), window.JarvisLista.cargar()]);

    window.JarvisMemory?.init(projectId);
    window.JarvisPublicar?.onProjectChanged?.(projectId);
    window.JarvisReview?.init(projectId);
    window.JarvisSettings?.init(projectId);
    // The tab the panel restored was shown before its section knew the project.
    if (window.JarvisDock?.isOpen?.()) _alMostrarPestana(window.JarvisDock.activeTab());
    window.JarvisShell.montar();
    if (_agenteInicial) window.JarvisShell.abrirAgente(_agenteInicial, { push: false });

    // The plain URL, so a reload comes back here and not to «Abrir proyecto».
    const q = new URLSearchParams(location.search);
    if (q.has('agentes') || q.has('launcher')) history.replaceState({ projectId }, '', window.JarvisShell.url('proyecto', projectId));
    if (q.get('launcher') === 'nuevo') setTimeout(() => window.JarvisProyectoNuevo.abrir(), 150);

    window.JarvisEventos.conectar(projectId);
    window.QuickPicker?.init({ onPick: abrirTerminal });
    window.JarvisServicios?.init?.();
    window.JarvisServicios?.cargar?.(projectId);

    if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
    window.JarvisChat.restaurar();
    if (window.JarvisShell.modo() !== 'agente') window.JarvisTarjetas?.enfocar?.();

    // With the terminals on screen and the page quiet: what isn't needed to start.
    (window.requestIdleCallback || ((f) => setTimeout(f, 500)))(() => {
      for (const g of ['agentes', 'voz', 'novedades']) window.JarvisCargar(g).catch(() => {});
      _leerClis();
      window.JarvisCargar.precargar();
    }, { timeout: 2500 });
  } catch (err) {
    console.error('Could not start the workspace:', err);
    toast('No se pudo cargar el proyecto.', 'error');
    // `/` opens the last project: if it is this one it would come back here for ever.
    const qa = new URLSearchParams(location.search).has('qa') ? '&qa=1' : '';
    location.href = `/?evitar=${encodeURIComponent(projectId || '')}${qa}`;
  }
}

/** The open project and its terminals, on screen. */
async function cargarProyecto() {
  const res = await fetch(`/api/workspace/${projectId}/state`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const estado = await res.json();
  window.JarvisShell.recordarProyecto(projectId);
  document.getElementById('jw-welcome')?.classList.add('oculto');
  await window.esperarFuenteTerminal?.();       // xterm measures its cells with the font it finds
  estado.terminals.forEach(agregarTarjetaTerminal);
  actualizarVista();
}

// ─── Going to another project ────────────────────────────────────
// One change at a time: two at once would tear down and attach terminals together. A click
// that arrives in the middle waits, and the last one wins.
let _cambiando = false, _despues = null;
const _AVISAR = ['TerminalLayout', 'JarvisVista', 'JarvisMemory', 'JarvisPublicar', 'JarvisReview',
  'JarvisSettings', 'JarvisSidebar', 'JarvisArchivos', 'WebPreview', 'JarvisDock'];

function _nombrar(id) {
  projectId = String(id);
  window.JarvisSidebar?.pintarTerminales?.();
  window.JarvisBarra?.pintar?.();
}
/** `empujar` = a new entry in the browser's history. Resolves to false if the person chose to stay. */
async function cambiarProyecto(id, empujar = true) {
  if (_cambiando) { _despues = [id, empujar]; return true; }
  if (String(id) === _enPantalla) { _nombrar(_enPantalla); return true; }
  _cambiando = true;
  try {
    // An open file with changes: leaving would lose them.
    if ((await window.JarvisEditor?.confirmarSalida?.()) === false) { _despues = null; return false; }
    _nombrar(id);
    // The click is answered in this frame; the heavy part (terminals) comes after it.
    await new Promise((r) => { requestAnimationFrame(() => setTimeout(r, 0)); setTimeout(r, 80); });
    if (_despues) return true;
    window.QuickPicker?.cerrar?.();        // «Nueva terminal» is about the project you leave; its draft stays there

    _enPantalla = projectId;
    desconectarTodasLasTerminales();       // tmux goes on
    if (empujar) history.pushState({ projectId }, '', window.JarvisShell.url('proyecto', projectId));
    window.JarvisShell.recordarProyecto(projectId);
    for (const g of _AVISAR) window[g]?.onProjectChanged?.(projectId);
    window.JarvisServicios?.cargar?.(projectId);
    window.JarvisChat.restaurar();
    window.JarvisEventos.conectar(projectId);
    try {
      await cargarProyecto();
      window.JarvisTarjetas?.enfocar?.();
    } catch (err) {
      toast(_t('No se pudo abrir el proyecto: {m}').replace('{m}', () => _t(err.message)), 'error');
    }
    return true;
  } finally {
    _cambiando = false;
    const sig = _despues; _despues = null;
    if (sig) await cambiarProyecto(...sig);
  }
}

window.addEventListener('popstate', async () => {
  const v = window.JarvisShellPure.leerUrl(location.search);
  if (v.modo === 'agente') { window.JarvisShell.abrirAgente(v.agente, { push: false }); return; }
  if (window.JarvisShell.modo() === 'agente') { await window.JarvisShell.abrirProyecto(v.proyecto || projectId, { push: false }); return; }
  if (v.proyecto && !(await cambiarProyecto(v.proyecto, false))) history.pushState({ projectId }, '', window.JarvisShell.url('proyecto', projectId));
});

/** To a project; one just added has to be in the list first. */
window.JarvisIrAProyecto = async (id) => {
  if (id == null) return;
  if (!projectId) {                        // first visit: nothing is running here yet
    const qa = new URLSearchParams(location.search).has('qa') ? '&qa=1' : '';
    location.href = `/workspace?id=${encodeURIComponent(id)}${qa}`;
    return;
  }
  if (!window.JarvisLista.por(id)) await window.JarvisLista.cargar();
  await window.JarvisShell.abrirProyecto(id);
};
/** To a terminal of any project: always ends with it on screen, whatever was in front. */
window.JarvisIrATerminal = async (pid, tid) => {
  // A notice may outlive your stay in its project: the terminal knows which one is its own.
  await window.JarvisShell.abrirProyecto(pid ?? window.JarvisEstados.fila(tid)?.project_id ?? projectId);
  window.JarvisDock?.dejarVer?.();
  const fila = window.JarvisEstados.fila(tid);
  if (fila?.servicio) { window.JarvisServicios.abrir({ registro: tid }); return; }
  if (fila?.segundo_plano) await window.JarvisTarjetas?.mostrar?.(tid);
  for (let i = 0; i < 30; i++) {           // its card arrives with the project
    if (document.getElementById(`terminal-card-${tid}`)) {
      if (window.JarvisVista?.enFoco?.()) window.JarvisVista.ver(tid); else window.JarvisTarjetas?.activar?.(tid);
      return;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
};

// ─── A new terminal ──────────────────────────────────────────────
/** Opens the CLI `tipo` in this project, with the task it is born with if there is one (the
 *  server hands it over when the CLI is ready). `op`: vista ('chat' | 'terminal') ·
 *  reanudar (a past conversation) · nombre · adjuntos (paths) · propia (the caller keeps the text if
 *  it fails). Resolves to true if it was opened. */
async function abrirTerminal(tipo, tarea, op = {}) {
  if (!projectId) { window.JarvisProyectoNuevo.abrir(); return false; }
  if (_lleno()) return false;
  try {
    if (window.JarvisShell.modo() === 'agente') await window.JarvisShell.abrirProyecto();
    const pid = projectId;
    const nueva = { nombre: op.nombre || await window.QuickPicker.nombreInicial(tipo, tarea), tipo_ia: tipo, tarea: tarea || null };
    if (op.reanudar) nueva.reanudar = op.reanudar;
    if (op.adjuntos?.length) nueva.adjuntos = op.adjuntos;
    const res = await fetch(`/api/projects/${pid}/terminals/batch`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ terminales: [nueva] }),
    }).catch(() => { throw new Error('Jarvis no responde'); });
    const d = await res.json();
    if (!res.ok) throw new Error(typeof d.detail === 'string' ? d.detail : `HTTP ${res.status}`);
    if (op.vista) for (const x of d) try { localStorage.setItem(`jarvis.terminal.vista.${x.id}`, op.vista); } catch { /* the default view */ }
    window.JarvisEstados.pedir();
    if (pid !== projectId) return true;       // you went to another project meanwhile: it is in the list, in its own
    d.forEach(agregarTarjetaTerminal);
    actualizarVista();
    window.JarvisIrATerminal(pid, d[0].id);
    return true;
  } catch (err) {
    toast(_t('No se pudo crear la terminal: {m}').replace('{m}', () => _t(err.message)), 'error', 12000,
      tarea && !op.propia ? { accion: { texto: _t('Copiar la tarea'), alHacer: () => navigator.clipboard?.writeText(tarea) } } : undefined);
    return false;
  }
}
window.JarvisCrearTerminal = abrirTerminal;

function _lleno() {
  const max = window.JarvisLauncherState?.MAX_TERMINALES ?? 12;      // the server enforces it too
  if (terminales.size < max) return false;
  toast(_t('Máximo {n} terminales').replace('{n}', max), 'warning');
  return true;
}
/** «Nueva terminal»: asks what to do and who does it. */
window.JarvisNuevoAgente = (op = {}) => {
  if (!projectId) { window.JarvisProyectoNuevo.abrir(); return; }
  if (!_lleno()) window.QuickPicker?.abrir({ tarea: op.tarea, projectId, onPick: abrirTerminal });
};

/** Which CLIs are installed: the last answer now, the new one when it comes (`clis-estado`). */
function _leerClis() {
  if (!window.JarvisClisEstado) {
    try {
      const v = JSON.parse(localStorage.getItem('jarvis_clis_estado') || 'null');
      if (Array.isArray(v?.clis)) window.JarvisClisEstado = v;
    } catch { /* the network answers */ }
  }
  fetch('/api/clis').then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) window.JarvisCliInstalar.aplicarEstado(d); }).catch(() => {});
}

// ─── A tab of the panel was shown (its section loads the first time) ──
function _alMostrarPestana(tab) {
  if (tab === 'review') window.JarvisReview?.mostrarEnPane?.();
  else if (tab === 'files') window.JarvisArchivos?.mostrarEnPane?.();
  else if (tab === 'preview') window.WebPreview?.init?.(document.getElementById('jw-pane-preview'));
  else if (tab === 'jarvis') window.JarvisChatVista?.mostrar?.();
}
// Its section didn't arrive (the server was restarting) and the tab is pressed again: it is asked for again.
window.addEventListener('jw-panel-otra-vez', ({ detail: { tab } }) => {
  const suya = { review: 'JarvisReview', files: 'JarvisArchivos', preview: 'WebPreview', jarvis: 'JarvisChatVista' }[tab];
  if (window[suya]?.__puente) _alMostrarPestana(tab);
});
