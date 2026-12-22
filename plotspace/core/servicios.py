"""Services: run the project (dev servers, workers…) without giving it a card.

A service is a normal Jarvis terminal row (tmux session `jarvis_<id>`) with
`segundo_plano = 1` and a `comando`: it is not in the grid, it doesn't take one
of the 12 slots, it survives a server restart like any other session, and its
log is just its pane. What this module adds is the part tmux doesn't know:

  · the exit code — the pane runs a small script (`guion`) that writes it to
    `<data>/servicios/<id>.fin` and then leaves a shell open;
  · one readable state per service (`derivar_estado`) and, when it crashed, the
    line that says why (`linea_de_error`);
  · the servers agents start inside VISIBLE terminals (core/dev_detect), merged
    in the same list without repeating a port.

`revisar()` runs after each dev_detect tick and broadcasts `servicios_cambio`
only when some state changed: the browser never polls.
"""
import asyncio
import os
import re
import shlex
import signal
import time
from datetime import datetime
from typing import Optional

from plotspace.core import dev_detect, servicios_detectar
from plotspace.core.database import get_db
from plotspace.core.datadir import ruta_data
from plotspace.core.idioma_ui import L
from plotspace.core.terminal_backend import EspecSesion, backend

MAX_SEGUNDO_PLANO = 12          # background terminals per project
MAX_COMANDO = 1000
ARRANQUE_S = 25                 # no port after this long = it just runs (a worker, a watcher)
LINEAS_REGISTRO = 400
_DETENIDO_A_MANO = (130, 143)   # Ctrl+C / SIGTERM: stopped, not crashed
_SHELLS = {'bash', 'sh', 'zsh', 'fish', 'dash', 'ash', ''}
# Sockets of the tooling, not something to open: Node inspector, Vite HMR, livereload.
_PUERTOS_AUXILIARES = {9229, 9230, 24678, 35729}


class ErrorServicio(Exception):
    """A request that can't be done; the text is for the person."""

    def __init__(self, mensaje: str, codigo: int = 400):
        super().__init__(mensaje)
        self.codigo = codigo


# ─── Pure ────────────────────────────────────────────────────────────────────

_ANSI_RE = re.compile(r'\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-_]')
_ERROR_RE = re.compile(r'error|exception|cannot|can\'t|not found|no such|denied|refused|failed|fatal|'
                       r'panic|unable|invalid|EADDRINUSE|address already in use|traceback|killed', re.I)
_RUIDO_RE = re.compile(r'^(npm (error|ERR!)\s*(A complete log|code|errno|path|command|$)|'
                       r'\s*at .+[:(]\d+|Node\.js v\d|\^+$|[─═\-=*\s]+$)', re.I)
MARCA_FIN = '— '


def derivar_estado(sesion: bool, codigo: Optional[int], desde: Optional[float],
                   comando_vivo: str, puertos: list, ahora: float) -> str:
    """'corriendo' | 'arrancando' | 'caido' | 'terminado'. PURE.

    An open port wins over everything (someone may have restarted it by hand in
    its own pane). `desde` None = the pane wasn't started by `guion` (a terminal
    sent to the background): then the foreground command tells."""
    if puertos:
        return 'corriendo'
    if not sesion:
        return 'terminado'
    if codigo is not None:
        return 'terminado' if codigo == 0 or codigo in _DETENIDO_A_MANO else 'caido'
    if desde is None:
        return 'terminado' if (comando_vivo or '').lstrip('-').lower() in _SHELLS else 'corriendo'
    return 'arrancando' if ahora - desde < ARRANQUE_S else 'corriendo'


def lineas_limpias(texto: str) -> list:
    return [l.rstrip() for l in _ANSI_RE.sub('', texto or '').splitlines()]


def linea_de_error(texto: str, tope: int = 200) -> str:
    """The line of the log that explains the crash: the last one that names an
    error, else the last one with something to say. PURE."""
    lineas = []
    for l in lineas_limpias(texto):
        if l.startswith(MARCA_FIN):
            break                              # what the shell printed after the exit doesn't count
        if l.strip():
            lineas.append(l.strip())
    utiles = [l for l in lineas if not _RUIDO_RE.match(l)]
    for l in reversed(utiles[-40:]):
        if _ERROR_RE.search(l):
            return l[:tope]
    return (utiles[-1] if utiles else '')[:tope]


def guion(comando: str, archivo_fin: str, shell_final: str = 'bash -l') -> str:
    """The script a service pane runs: the command, then its exit code to disk
    and on screen, then a shell (the log stays readable and usable). `eval` so a
    typo in a hand-written command fails like any command instead of killing the
    pane. PURE."""
    marca = L('El proceso terminó (código %s)', 'The process ended (code %s)')
    return '\n'.join([
        'set -m',
        f'eval {shlex.quote(comando)}',
        '__jv=$?',
        f'printf "%s" "$__jv" > {shlex.quote(archivo_fin)}',
        f'printf {shlex.quote(chr(92) + "n" + MARCA_FIN + marca + chr(92) + "n")} "$__jv"',
        f'exec {shell_final}',
    ])


def comando_pane(comando: str, archivo_fin: str, shell: Optional[str] = None) -> str:
    """What tmux runs. An INTERACTIVE login shell on purpose: that's where the
    person's node/pnpm/pyenv live, and without job control a Ctrl+C would take
    the whole script down with the command. The script itself always runs in
    bash; with zsh/fish as the person's shell, theirs only sets the scene. PURE."""
    shell = shell or os.environ.get('SHELL') or 'bash'
    nombre = os.path.basename(shell)
    if nombre in ('zsh', 'fish'):
        final = f'{shell} -l'
        dentro = f'exec bash --norc -ic {shlex.quote(guion(comando, archivo_fin, final))}'
        return f'exec {shlex.quote(shell)} -lic {shlex.quote(dentro)}'
    return f'exec bash -lic {shlex.quote(guion(comando, archivo_fin))}'


def validar_comando(comando) -> str:
    c = str(comando or '').strip()
    if not c or len(c) > MAX_COMANDO or any(ord(x) < 32 for x in c):
        raise ErrorServicio(L('Escribí un comando de una sola línea', 'Type a one-line command'))
    return c


def validar_carpeta(raiz: str, carpeta) -> tuple:
    """(relative, absolute) of a folder INSIDE the project."""
    rel = str(carpeta or '').strip().strip('/')
    base = os.path.realpath(raiz)
    destino = os.path.realpath(os.path.join(base, rel)) if rel else base
    if destino != base and not destino.startswith(base + os.sep):
        raise ErrorServicio(L('Esa carpeta está fuera del proyecto', 'That folder is outside the project'))
    if not os.path.isdir(destino):
        raise ErrorServicio(L('Esa carpeta no existe', "That folder doesn't exist"), 404)
    return ('' if destino == base else os.path.relpath(destino, base)), destino


def etiqueta(cmd: dict) -> str:
    """What a person calls it: «Servidor de desarrollo», «web · Servidor…». Pure
    but for the UI language."""
    por_clave = {
        'dev': L('Servidor de desarrollo', 'Dev server'), 'start': L('Iniciar la app', 'Start the app'),
        'estatica': L('Página web', 'Web page'),
        'django': L('Servidor Django', 'Django server'), 'flask': L('Servidor Flask', 'Flask server'),
        'asgi': L('Servidor {n}', '{n} server').replace('{n}', cmd.get('nombre') or 'ASGI'),
        'streamlit': L('App de Streamlit', 'Streamlit app'), 'compose': 'Docker Compose',
        'cargo': L('Programa en Rust', 'Rust program'), 'go': L('Programa en Go', 'Go program'),
    }
    base = por_clave.get(cmd.get('clave') or '') or cmd.get('nombre') or cmd.get('comando') or ''
    carpeta = cmd.get('carpeta') or ''
    return f'{os.path.basename(carpeta)} · {base}' if carpeta else base


def _url_principal(urls: list) -> Optional[str]:
    """Which of a service's addresses to open. A log line with a path
    (`/app/`) beats a bare port; tooling ports never win."""
    utiles = [u for u in urls if dev_detect.puerto_de(u) not in _PUERTOS_AUXILIARES] or urls
    return utiles[0] if utiles else None


# ─── State files ─────────────────────────────────────────────────────────────

def _archivo(tid: int, ext: str) -> str:
    return os.path.join(ruta_data('servicios'), f'{int(tid)}.{ext}')


def _codigo_de(tid: int) -> Optional[int]:
    try:
        with open(_archivo(tid, 'fin'), encoding='utf-8') as f:
            return int(f.read().strip() or 0)
    except (OSError, ValueError):
        return None


def _desde_de(tid: int) -> Optional[float]:
    try:
        return os.stat(_archivo(tid, 'run')).st_mtime
    except OSError:
        return None


def olvidar_archivos(tid: int) -> None:
    for ext in ('run', 'fin'):
        try:
            os.remove(_archivo(tid, ext))
        except OSError:
            pass


# ─── Rows ────────────────────────────────────────────────────────────────────

def _proyecto(project_id: int) -> dict:
    conn = get_db()
    try:
        row = conn.execute('SELECT id, nombre, ruta FROM projects WHERE id = ?', (project_id,)).fetchone()
    finally:
        conn.close()
    if not row:
        raise ErrorServicio(L('Proyecto no encontrado', 'Project not found'), 404)
    return dict(row)


def filas_fondo(project_id: Optional[int] = None) -> list:
    """Active background terminals (of one project or of all)."""
    sql = ('SELECT t.id, t.project_id, t.nombre, t.tipo_ia, t.comando, t.carpeta, p.ruta '
           'FROM terminals t JOIN projects p ON p.id = t.project_id '
           'WHERE t.activa = 1 AND t.segundo_plano = 1')
    conn = get_db()
    try:
        if project_id is None:
            rows = conn.execute(sql + ' ORDER BY t.id').fetchall()
        else:
            rows = conn.execute(sql + ' AND t.project_id = ? ORDER BY t.id', (project_id,)).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def _nombres(project_id: int) -> dict:
    conn = get_db()
    try:
        return {r['id']: r['nombre'] for r in conn.execute(
            'SELECT id, nombre FROM terminals WHERE project_id = ? AND activa = 1', (project_id,))}
    finally:
        conn.close()


def fila(terminal_id: int) -> dict:
    conn = get_db()
    try:
        row = conn.execute(
            'SELECT t.*, p.ruta FROM terminals t JOIN projects p ON p.id = t.project_id '
            'WHERE t.id = ? AND t.activa = 1', (terminal_id,)).fetchone()
    finally:
        conn.close()
    if not row:
        raise ErrorServicio(L('Ese servicio ya no existe', 'That service no longer exists'), 404)
    return dict(row)


def usados(project_id: int, tope: int = 5) -> list:
    """Commands this project has run before, most recent first: the closed rows
    ARE the memory (no extra table)."""
    conn = get_db()
    try:
        rows = conn.execute(
            "SELECT comando, COALESCE(carpeta, '') AS carpeta, MAX(id) AS ultimo FROM terminals "
            "WHERE project_id = ? AND COALESCE(comando, '') <> '' GROUP BY comando, COALESCE(carpeta, '') "
            "ORDER BY ultimo DESC LIMIT ?", (project_id, tope)).fetchall()
        return [{'comando': r['comando'], 'carpeta': r['carpeta']} for r in rows]
    finally:
        conn.close()


def olvidar_comando(project_id: int, comando: str, carpeta: str = '') -> None:
    conn = get_db()
    try:
        conn.execute("UPDATE terminals SET comando = NULL WHERE project_id = ? AND comando = ? "
                     "AND COALESCE(carpeta, '') = ? AND activa = 0", (project_id, comando, carpeta or ''))
        conn.commit()
    finally:
        conn.close()


# ─── Reading the state ───────────────────────────────────────────────────────

def _estados(rows: list, detectados: dict) -> dict:
    """tid → {estado, codigo, desde, urls} for background rows (sync: tmux + disk)."""
    motor = backend()
    vivos = motor.comandos_vivos()
    ahora = time.time()
    out = {}
    for r in rows:
        tid = r['id']
        cmd = (vivos or {}).get(motor.nombre_sesion(tid))
        sesion = cmd is not None if vivos is not None else True      # tmux didn't answer: assume alive
        urls = [u for u, info in detectados.get(r['project_id'], {}).items()
                if info.get('terminal_id') == tid]
        codigo, desde = _codigo_de(tid), _desde_de(tid)
        out[tid] = {'estado': derivar_estado(sesion, codigo, desde, '?' if vivos is None else cmd or '',
                                              urls, ahora),
                    'codigo': codigo, 'desde': desde, 'urls': urls}
    return out


def listar(project_id: int) -> list:
    """Everything running for the project, one row each (sync: call in a thread)."""
    rows = filas_fondo(project_id)
    det = dev_detect.detectados()
    estados = _estados(rows, det)
    out, en_fondo = [], set()
    for r in rows:
        tid, e = r['id'], estados[r['id']]
        en_fondo.add(tid)
        url = _url_principal(e['urls'])
        item = {
            'id': f't{tid}', 'terminal_id': tid, 'nombre': r['nombre'], 'tipo_ia': r['tipo_ia'],
            'clase': 'servicio' if r['comando'] else 'terminal', 'segundo_plano': True,
            'comando': r['comando'] or None, 'carpeta': r['carpeta'] or '',
            'estado': e['estado'], 'codigo': e['codigo'], 'desde': e['desde'],
            'url': url, 'puerto': dev_detect.puerto_de(url) if url else None, 'error': '',
        }
        if e['estado'] == 'caido':
            item['error'] = linea_de_error(backend().capturar(tid, lineas=LINEAS_REGISTRO, unir=True) or '')
        out.append(item)
    sueltos = [(u, i) for u, i in det.get(project_id, {}).items() if i.get('terminal_id') not in en_fondo
               and dev_detect.puerto_de(u) not in _PUERTOS_AUXILIARES]
    nombres = _nombres(project_id) if sueltos else {}        # fresh: a terminal can be renamed
    for url, info in sueltos:
        puerto = dev_detect.puerto_de(url)
        tid = info.get('terminal_id') if info.get('terminal_id') in nombres else None
        out.append({
            'id': f'p{puerto}', 'terminal_id': tid, 'tipo_ia': None,
            'nombre': nombres.get(tid) or f'localhost:{puerto}', 'clase': 'puerto',
            'segundo_plano': False, 'comando': None, 'carpeta': '', 'estado': 'corriendo',
            'codigo': None, 'desde': None, 'url': url, 'puerto': puerto, 'error': '',
        })
    return out


_ESTATICA = 'python3 -m http.server '


def comandos(project_id: int, activos: Optional[list] = None) -> list:
    """What «Ejecutar» offers: detected commands + the ones the person typed
    before, the last one used first; what is already running isn't repeated."""
    proy = _proyecto(project_id)
    detectados = servicios_detectar.detectar(proy['ruta'])
    if any(c['clave'] == 'estatica' for c in detectados):
        puerto = servicios_detectar.puerto_libre(5500, {dev_detect.PUERTO_JARVIS})
        for c in detectados:
            if c['clave'] == 'estatica':
                c['comando'] = servicios_detectar.comando_estatico(puerto)
    out = [{'comando': c['comando'], 'carpeta': c['carpeta'], 'etiqueta': etiqueta(c),
            'origen': c['origen'], 'propio': False} for c in detectados]
    claves = {(c['comando'], c['carpeta']): c for c in out}
    recientes = usados(project_id)
    for u in reversed(recientes):
        c = claves.get((u['comando'], u['carpeta']))
        if c is None:
            if u['comando'].startswith(_ESTATICA) and any(d['clave'] == 'estatica' for d in detectados):
                continue                      # yesterday's free port of the same page
            c = {'comando': u['comando'], 'carpeta': u['carpeta'], 'etiqueta': u['comando'],
                 'origen': '', 'propio': True}
        else:
            out.remove(c)
        out.insert(0, c)
    def clave(c):
        fija = c['comando'].startswith(_ESTATICA)       # same page, whatever port it got
        return (_ESTATICA if fija else c['comando'], c['carpeta'])
    corriendo = {clave(s) for s in (activos or [])
                 if s['clase'] == 'servicio' and s['estado'] in ('corriendo', 'arrancando')}
    return [c for c in out if clave(c) not in corriendo]


# ─── Acting ──────────────────────────────────────────────────────────────────

_candados: dict = {}


def _candado(project_id: int) -> asyncio.Lock:
    return _candados.setdefault(project_id, asyncio.Lock())


def _levantar(tid: int, cwd: str, comando: str) -> bool:
    """Creates the tmux session of a service (sync)."""
    from plotspace.routers import terminals as rt        # lazy: router ↔ core
    olvidar_archivos(tid)
    fin = _archivo(tid, 'fin')
    os.makedirs(os.path.dirname(fin), exist_ok=True)
    with open(_archivo(tid, 'run'), 'w', encoding='utf-8') as f:
        f.write(comando)
    ok = backend().crear(EspecSesion(
        terminal_id=tid, cwd=cwd, comando=comando_pane(comando, fin),
        env=rt.entorno_sesion(tid), entorno_proceso=rt._env_terminal(),
        quitar_env=rt._VARS_FUERA_DEL_PANE))
    if not ok:
        olvidar_archivos(tid)
    return ok


def _insertar(project_id: int, nombre: str, comando: str, carpeta: str) -> int:
    from plotspace.routers.terminals import _nombres_activos, resolver_nombre_unico
    conn = get_db()
    try:
        cur = conn.cursor()
        n = cur.execute('SELECT COUNT(*) AS n FROM terminals WHERE project_id = ? AND activa = 1 '
                        'AND segundo_plano = 1', (project_id,)).fetchone()['n']
        if n >= MAX_SEGUNDO_PLANO:
            raise ErrorServicio(L(f'Ya hay {n} cosas corriendo en segundo plano: detené alguna',
                                  f'{n} things are already running in the background: stop one first'))
        unico = resolver_nombre_unico(_nombres_activos(cur, project_id), nombre)
        cur.execute(
            'INSERT INTO terminals (project_id, nombre, tipo_ia, activa, fecha_creacion, '
            "segundo_plano, comando, carpeta) VALUES (?, ?, 'manual', 1, ?, 1, ?, ?)",
            (project_id, unico, datetime.now().isoformat(), comando, carpeta))
        conn.commit()
        return cur.lastrowid
    finally:
        conn.close()


def _apagar_fila(tid: int) -> None:
    conn = get_db()
    try:
        conn.execute('UPDATE terminals SET activa = 0 WHERE id = ?', (tid,))
        conn.commit()
    finally:
        conn.close()


async def avisar(project_id: int) -> None:
    from plotspace.core.events import broadcaster
    await broadcaster.broadcast(project_id, {'type': 'servicios_cambio', 'project_id': project_id})


async def ejecutar(project_id: int, comando, carpeta='', nombre='') -> dict:
    """Starts a command in the background. The same command already running in the
    same folder is not started twice (double click, two tabs)."""
    comando = validar_comando(comando)
    proy = await asyncio.to_thread(_proyecto, project_id)
    rel, cwd = validar_carpeta(proy['ruta'], carpeta)
    async with _candado(project_id):
        for s in await asyncio.to_thread(listar, project_id):
            if s['clase'] == 'servicio' and s['comando'] == comando and s['carpeta'] == rel:
                if s['estado'] in ('corriendo', 'arrancando'):
                    return {'terminal_id': s['terminal_id'], 'ya_corria': True}
                await _quitar(s['terminal_id'])          # a crashed one is replaced, not piled up
        limpio = ' '.join(str(nombre or '').split())[:48]
        tid = await asyncio.to_thread(_insertar, project_id, limpio or comando[:48], comando, rel)
        if not await asyncio.to_thread(_levantar, tid, cwd, comando):
            await asyncio.to_thread(_apagar_fila, tid)
            raise ErrorServicio(L('No se pudo abrir la sesión de tmux', "Couldn't open the tmux session"), 500)
    await avisar(project_id)
    return {'terminal_id': tid, 'ya_corria': False}


def _descendientes(pid: Optional[int]) -> list:
    if not pid:
        return []
    try:
        import psutil
        return psutil.Process(pid).children(recursive=True)
    except Exception:
        return []


def _parar_procesos(tid: int, comando: str) -> list:
    """Ctrl+C first (dev servers clean up on it), and what is still alive when
    the wait is over. Sync."""
    motor = backend()
    procs = _descendientes(motor.pid_de_terminal(tid))
    if not procs or not motor.existe(tid):
        return []
    motor.enviar_tecla(tid, 'C-c')
    # compose stops its containers on Ctrl+C and that takes a while
    limite = time.monotonic() + (12 if 'docker' in (comando or '') else 3)
    while time.monotonic() < limite:
        procs = [p for p in procs if p.is_running()]
        if not procs:
            return []
        time.sleep(0.1)
    return procs


def _rematar(procs: list) -> None:
    for sig, espera in ((signal.SIGTERM, 1.5), (signal.SIGKILL, 0.5)):
        for p in procs:
            try:
                p.send_signal(sig)
            except Exception:
                pass
        fin = time.monotonic() + espera
        while procs and time.monotonic() < fin:
            procs = [p for p in procs if p.is_running() and p.status() != 'zombie']
            time.sleep(0.05)
        if not procs:
            return


async def _parar(r: dict) -> None:
    vivos = await asyncio.to_thread(_parar_procesos, r['id'], r['comando'] or '')
    await backend().matar(r['id'])
    if vivos:
        await asyncio.to_thread(_rematar, vivos)


async def _quitar(tid: int) -> None:
    r = await asyncio.to_thread(fila, tid)
    await _parar(r)
    await asyncio.to_thread(_apagar_fila, tid)
    olvidar_archivos(tid)


def _exigir_servicio(r: dict) -> None:
    if not (r.get('segundo_plano') and r.get('comando')):
        raise ErrorServicio(L('Esa terminal no es un servicio', "That terminal isn't a service"), 409)


async def detener(tid: int) -> None:
    r = await asyncio.to_thread(fila, tid)
    _exigir_servicio(r)
    async with _candado(r['project_id']):
        await _quitar(tid)
    await avisar(r['project_id'])


async def reiniciar(tid: int) -> None:
    """Same row, same name, fresh log."""
    r = await asyncio.to_thread(fila, tid)
    _exigir_servicio(r)
    _, cwd = validar_carpeta(r['ruta'], r['carpeta'])
    async with _candado(r['project_id']):
        await _parar(r)
        if not await asyncio.to_thread(_levantar, tid, cwd, r['comando']):
            raise ErrorServicio(L('No se pudo abrir la sesión de tmux', "Couldn't open the tmux session"), 500)
    await avisar(r['project_id'])


def registro(tid: int, lineas: int = LINEAS_REGISTRO) -> str:
    """The tail of the log, with its colors and without the blank rows tmux pads
    the screen with (sync)."""
    fila(tid)
    texto = backend().capturar(tid, lineas=max(20, min(int(lineas or 0), 2000)), con_escapes=True, unir=True) or ''
    filas = [l.rstrip() for l in texto.splitlines()]
    while filas and not _ANSI_RE.sub('', filas[-1]).strip():
        filas.pop()
    while filas and not _ANSI_RE.sub('', filas[0]).strip():
        filas.pop(0)
    return '\n'.join(filas)


def _comando_en_marcha(tid: int, raiz: str) -> tuple:
    """(command, folder) running in the foreground of a shell terminal, so that a
    `npm run dev` typed by hand can be restarted once in the background."""
    try:
        import psutil
        hijos = psutil.Process(backend().pid_de_terminal(tid)).children()
        for h in hijos:
            args = h.cmdline()
            if not args or os.path.basename(args[0]).lstrip('-') in _SHELLS:
                continue
            # npm/pnpm rewrite their title: argv is one string («npm run dev»)
            cmd = (args[0] if len([a for a in args if a]) == 1 else shlex.join(args)).strip()
            rel = os.path.relpath(os.path.realpath(h.cwd()), os.path.realpath(raiz))
            if cmd and len(cmd) <= MAX_COMANDO and not rel.startswith('..'):
                return cmd, '' if rel == '.' else rel
    except Exception:
        pass
    return None, None


async def pasar_a_segundo_plano(tid: int, activo: bool) -> dict:
    """Moves a terminal out of / into the grid. Its process never notices."""
    from plotspace.routers.terminals import MAX_TERMINALES
    r = await asyncio.to_thread(fila, tid)
    comando, carpeta = r['comando'], r['carpeta']
    if activo and not comando and r['tipo_ia'] == 'manual':
        comando, carpeta = await asyncio.to_thread(_comando_en_marcha, tid, r['ruta'])

    def _guardar():
        conn = get_db()
        try:
            otras = conn.execute('SELECT COUNT(*) AS n FROM terminals WHERE project_id = ? AND activa = 1 '
                                 'AND segundo_plano = ? AND id <> ?',
                                 (r['project_id'], 1 if activo else 0, tid)).fetchone()['n']
            if not activo and otras >= MAX_TERMINALES:
                raise ErrorServicio(L(f'Ya hay {otras} terminales en el mosaico: cerrá una o pasala a segundo plano',
                                      f'The grid already has {otras} terminals: close one or send it to the background'), 409)
            if activo and otras >= MAX_SEGUNDO_PLANO:
                raise ErrorServicio(L(f'Ya hay {otras} terminales en segundo plano', f'{otras} terminals are already in the background'), 409)
            conn.execute('UPDATE terminals SET segundo_plano = ?, comando = ?, carpeta = ? WHERE id = ?',
                         (1 if activo else 0, comando, carpeta, tid))
            conn.commit()
            return dict(conn.execute('SELECT * FROM terminals WHERE id = ?', (tid,)).fetchone())
        finally:
            conn.close()

    nueva = await asyncio.to_thread(_guardar)
    if not activo:
        from plotspace.core.events import broadcaster
        await broadcaster.broadcast(r['project_id'], {'type': 'terminal_creada', 'project_id': r['project_id'],
                                                      'terminal': nueva})
    await avisar(r['project_id'])
    return nueva


async def cerrar_puerto(project_id: int, puerto) -> dict:
    """Stops a server Jarvis doesn't manage: only the process of a port that was
    detected in THIS project (the request comes from the browser)."""
    from plotspace.core.puertos import matar_puerto
    urls = [u for u in dev_detect.detectados().get(project_id, {}) if dev_detect.puerto_de(u) == puerto]
    if not urls or dev_detect.puerto_excluido(puerto):
        raise ErrorServicio(L(f'El puerto {puerto} no es un servidor de este proyecto',
                              f"Port {puerto} isn't a server of this project"), 404)
    r = await asyncio.to_thread(matar_puerto, puerto)
    if not r.get('ok'):
        raise ErrorServicio(L(f'No se pudo cerrar :{puerto}: ese proceso no es tuyo',
                              f"Couldn't stop :{puerto}: that process isn't yours"), 409)
    for u in urls:
        dev_detect.descartar(project_id, u)
    await avisar(project_id)
    return r


# ─── Watcher (called by dev_detect's poller) ─────────────────────────────────

_ultimos: dict = {}            # project_id → {tid: estado}
_limpio = False


def _limpiar_huerfanos(vivos: set) -> None:
    """State files of rows that no longer exist (once per boot)."""
    try:
        for f in os.listdir(ruta_data('servicios')):
            base, _, _ext = f.partition('.')
            if base.isdigit() and int(base) not in vivos:
                os.remove(os.path.join(ruta_data('servicios'), f))
    except OSError:
        pass


async def revisar() -> None:
    """Broadcasts `servicios_cambio` for the projects whose services changed state."""
    global _limpio
    rows = await asyncio.to_thread(filas_fondo)
    if not _limpio:
        _limpio = True
        await asyncio.to_thread(_limpiar_huerfanos, {r['id'] for r in rows})
    if not rows and not _ultimos:
        return
    estados = await asyncio.to_thread(_estados, rows, dev_detect.detectados()) if rows else {}
    ahora: dict = {}
    for r in rows:
        ahora.setdefault(r['project_id'], {})[r['id']] = estados[r['id']]['estado']
    for pid in set(ahora) | set(_ultimos):
        antes, hoy = _ultimos.get(pid), ahora.get(pid)
        if antes == hoy:
            continue
        if hoy:
            _ultimos[pid] = hoy
        else:
            _ultimos.pop(pid, None)
        if antes is not None:            # the first sight after a boot isn't news
            await avisar(pid)
