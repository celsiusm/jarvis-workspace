// JARVIS — the shell of /workspace: starts the page and moves between projects without
// reloading. It is the only file that knows every section; each has its own global.
// Title bar: barra.js · list: sections/sidebar/ · live messages: eventos.js · states of the
// terminals: estados.js · shortcuts: teclas.js.

let projectId = new URLSearchParams(location.search).get('id');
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
    estado: (s) => { if (!window.JarvisChat.ocupado()) window.JarvisChat.estado(s); },   // an answer on its way rules
    abrir: () => window.JarvisDock?.open?.('jarvis'),
    enviar: (texto) => window.JarvisChat.enviar(texto),
    mandar: () => { if (!window.JarvisChat.ocupado()) window.JarvisChat.mandar(); },
  },
  agente: {
    caja: () => (window.JarvisShell?.modo?.() === 'agente' ? document.getElementById('agv-ta') || window.JarvisAgentes?.caja?.() || null : null),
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
const _AVISAR = ['JarvisSlideEditor', 'TerminalLayout', 'JarvisVista', 'JarvisMemory', 'JarvisPublicar', 'JarvisReview',
  'JarvisSettings', 'JarvisSidebar', 'JarvisArchivos', 'WebPreview', 'JarvisDock'];

/** `empujar` = a new entry in the browser's history. Resolves to false if the person chose to stay. */
async function cambiarProyecto(id, empujar = true) {
  if (_cambiando) { _despues = [id, empujar]; return true; }
  if (String(id) === String(projectId)) return true;
  _cambiando = true;
  try {
    // An open file with changes: leaving would lose them.
    if ((await window.JarvisSlideEditor?.confirmarDescarteSiSucio?.()) === false) { _despues = null; return false; }
    projectId = String(id);
    window.JarvisSidebar?.pintarTerminales?.();
    window.JarvisBarra?.pintar?.();
    // The click is answered in this frame; the heavy part (terminals) comes after it.
    await new Promise((r) => { requestAnimationFrame(() => setTimeout(r, 0)); setTimeout(r, 80); });
    if (_despues) return true;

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
  await window.JarvisShell.abrirProyecto(pid ?? projectId);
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
 *  reanudar (a past conversation) · adjuntos (paths) · propia (the caller keeps the text if
 *  it fails). Resolves to true if it was opened. */
async function abrirTerminal(tipo, tarea, op = {}) {
  if (!projectId) { window.JarvisProyectoNuevo.abrir(); return false; }
  if (_lleno()) return false;
  try {
    if (window.JarvisShell.modo() === 'agente') await window.JarvisShell.abrirProyecto();
    const nueva = { nombre: await window.QuickPicker.nombreInicial(tipo, tarea), tipo_ia: tipo, tarea: tarea || null };
    if (op.reanudar) nueva.reanudar = op.reanudar;
    if (op.adjuntos?.length) nueva.adjuntos = op.adjuntos;
    const res = await fetch(`/api/projects/${projectId}/terminals/batch`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ terminales: [nueva] }),
    });
    const d = await res.json();
    if (!res.ok) throw new Error(typeof d.detail === 'string' ? d.detail : `HTTP ${res.status}`);
    if (op.vista) for (const x of d) try { localStorage.setItem(`jarvis.terminal.vista.${x.id}`, op.vista); } catch { /* the default view */ }
    d.forEach(agregarTarjetaTerminal);
    actualizarVista();
    window.JarvisEstados.pedir();
    window.JarvisIrATerminal(projectId, d[0].id);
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
  else if (tab === 'jarvis') {
    const p = window.jarvisPanel;          // at the end, unless the person was reading further up
    if (p?.$messages && !p._userScrolled) p.$messages.scrollTop = p.$messages.scrollHeight;
  }
}

// ─── Files of the project (leaves for sections/files/) ───────────
const _sbT = _t;
const _sbTreeCache = {};
function setSidebarView(v) { if (v === 'editor') window.JarvisArchivos?.mostrar?.(); }
// "Editor" tiene que MOSTRAR el editor del workspace actual, siempre. toggle()
// sin pestañas abiertas era un no-op (el deslizante solo abría al clickear un
// archivo del árbol) → acá: abierto = cerrar (toggle de siempre); con pestañas
// previas = reabrirlas; sin nada = abrir el primer archivo con sentido del
// proyecto (README/CLAUDE/package.json…, si no el primero del árbol).
// «Ir a archivo» (Ctrl+Shift+P): buscar en el árbol del proyecto y abrir en el editor.
function _abrirIrAArchivo() { window.JarvisPaleta?.abrir?.('/'); }

async function _abrirEditorWorkspace() {
  try { await window.JarvisCargar('archivos'); } catch { return; }
  const ed = window.JarvisSlideEditor;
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


// (El estado de los paneles vive en window.JarvisDock. El editor de código es el
// deslizante — window.JarvisSlideEditor.)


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
      _sbAbrirArchivo(id, name, { linea: 1 });   // in the editor, ready to type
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
    _sbAvisarSubida(subidos, rechazados);
    _sbRefrescarArbol(id);
    // abrir en el editor SOLO si fue un archivo único (con una carpeta sería ruido)
    if (subidos === 1 && primero) _sbAbrirArchivo(id, primero);
  } catch (_) { window.toast?.(_sbT('No se pudo subir'), 'error'); }
}

function _sbAvisarSubida(n, rechazados, carpeta) {
  const cuantos = (k, uno, varios) => _sbT(k === 1 ? uno : varios).replace('{n}', k);
  if (n) window.toast?.(cuantos(n, 'Se agregó 1 archivo', 'Se agregaron {n} archivos') + (carpeta ? ` · ${carpeta}/` : ''), 'ok');
  if (rechazados) window.toast?.(cuantos(rechazados, 'No se pudo agregar 1 archivo', 'No se pudieron agregar {n} archivos'), 'info');
  if (!n && !rechazados) window.toast?.(_sbT('No había archivos para agregar'), 'info');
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
    _sbAvisarSubida((d.subidos || []).length, (d.rechazados || []).length, d.carpeta);
    _sbRefrescarArbol(id);
  } catch (_) { window.toast?.(_sbT('No se pudo extraer el ZIP'), 'error'); }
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

// The zip is extracted next to it (a folder with its name) and the .zip STAYS.
async function _sbExtraerZip(id, path) {
  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(id)}/files/extract-zip`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }),
    });
    if (!res.ok) { const e = await res.json().catch(() => ({})); window.toast?.(e.detail || _sbT('No se pudo extraer el ZIP'), 'error'); return; }
    const d = await res.json();
    _sbAvisarSubida((d.subidos || []).length, (d.rechazados || []).length, d.carpeta);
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
// Eliminar archivo/carpeta CON confirmación. tipo: 'file' | 'dir'.
async function _sbEliminar(id, path, tipo, name) {
  const esDir = tipo === 'dir';
  const ok = await window.confirmar?.(
    _sbT(esDir ? 'Se borra con todo lo que tiene adentro. No se puede deshacer.' : 'No se puede deshacer.'),
    { titulo: _sbT('¿Eliminar «{n}»?').replace('{n}', name), confirmText: _sbT('Eliminar'), cancelText: _sbT('Cancelar'), peligro: true }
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
    if (String(projId) !== String(projectId)) await window.JarvisIrAProyecto(projId);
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
  subir: (tipo) => _sbElegirYSubir(tipo, projectId),   // 'files' | 'dir' | 'zip'
  eliminar: (path, tipo, nombre) => _sbEliminar(projectId, path, tipo, nombre),
  extraer: (path) => _sbExtraerZip(projectId, path),
  cablearDrop: (zona) => _sbCablearDropSubida(zona, null),
};

// Abrir `ruta` (relativa al proyecto, o absoluta dentro de él) en el editor, en
// `linea`:`col`. La usan los links `archivo:línea` de las terminales, los de
// Cambios y la paleta.
window.JarvisAbrirArchivo = (ruta, linea, col) => {
  const raiz = window.JarvisProyecto()?.ruta || '';
  const rel = window.JarvisAbrirRapido?.normalizarRuta?.(ruta, raiz);
  if (!rel) {
    toast(_sbT('Ese archivo está fuera del proyecto'), 'info');
    return false;
  }
  _sbAbrirArchivo(projectId, rel, linea ? { linea, col } : undefined);
  return true;
};


// terminal-tarjeta.js still calls it.
window.actualizarSidebarBadge = () => {};
