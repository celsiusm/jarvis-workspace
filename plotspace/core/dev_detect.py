"""Dev servers of each project, found by themselves.

Every 2 s, two sources: the local addresses printed on the terminals' screens (Vite, Next,
uvicorn…) and the ports the system says are listening. An address counts only if its port
answers. Each live port is ONE entry, with the terminal whose process owns it (not one that
only mentions it), and a project can have several.

WS events of the project: `dev_server_detectado` {url, terminal_id, terminal_nombre} and
`dev_server_caido` {url}. Used by core/servicios.py, whose watcher runs at the end of each round.
"""

import asyncio
import json
import os
import re
import subprocess
import time
from typing import Optional
from urllib.parse import urlparse

from plotspace.core.database import get_db
from plotspace.core.datadir import ruta_data
from plotspace.core.events import broadcaster
from plotspace.core import pane_capture
from plotspace.core.terminal_backend import backend

# Jarvis' own port: on a screen it is somebody talking about Jarvis, not a server of the project.
from plotspace.core.escucha import puerto_actual as _puerto_actual
PUERTO_JARVIS = _puerto_actual()

INTERVALO_S = 2

_ANSI_RE = re.compile(r'\x1b\[[0-9;]*[mGKHFJA-Z]')

# The port is required: servers always print it, and a bare «http://localhost» is just text.
_URL_LOCAL_RE = re.compile(
    r'https?://(?:localhost|127\.0\.0\.1|0\.0\.0\.0):\d{2,5}(?:/[^\s\'"<>)\]]*)?',
    re.IGNORECASE,
)

# While an AI CLI logs in it opens a server for the callback. It isn't the project's, and testing it
# breaks the login: out by path here, and by owner below.
_OAUTH_CALLBACK_PATH_RE = re.compile(
    r'(oauth2?[._-]?callback|auth/callback|/authcode|/callback(?:[/?#]|$))', re.IGNORECASE)
# How those CLIs look in the command of the process that owns a port. Parts of their package's path,
# never bare names: a server inside a project called «codex-app» would match.
_CLI_LOGIN_MARKERS = ('gemini-cli', '@google/gemini', 'gemini.js', '@openai/codex',
                      'opencode-ai', '@anthropic-ai/claude-code')
# The native binary of Claude Code runs as plain «claude»: only the path of its executable tells.
_CLI_LOGIN_EXE_MARKERS = ('/share/claude/',)

# Words of a line about logging in: no server prints them next to its address.
_LOGIN_CONTEXT_RE = re.compile(
    r'login server|sign[ -]?in|device code|authoriz|oauth|to authenticate',
    re.IGNORECASE,
)


# ─── Pure ────────────────────────────────────────────────────────────────────

def normalizar_url_local(url: str) -> Optional[str]:
    """One spelling per server: the loopback aliases become `localhost`, so the same port isn't
    listed once per alias, and the punctuation of the sentence it was in goes."""
    if not url:
        return None
    url = url.strip().rstrip('.,;:!')
    # only the first «//»: a path may contain the same address
    url = url.replace('//0.0.0.0', '//localhost', 1)
    url = url.replace('//127.0.0.1', '//localhost', 1)
    url = url.replace('//[::1]', '//localhost', 1)
    return url or None


def puerto_de(url: str) -> Optional[int]:
    try:
        return urlparse(url).port
    except ValueError:
        return None


def puerto_excluido(port: Optional[int]) -> bool:
    """Jarvis' own port is never a server of the project."""
    return port == PUERTO_JARVIS


def es_callback_oauth(url: str) -> bool:
    """Is it the callback a CLI opens while it logs in? By path. It isn't the project's, and a
    connection test closes it before the real answer arrives."""
    try:
        path = urlparse(url).path or ''
    except ValueError:
        return False
    return bool(_OAUTH_CALLBACK_PATH_RE.search(path))


def _linea_de_login(texto: str, ini: int, fin: int) -> bool:
    """Is the address (at [ini, fin)) on a line about logging in? For the ones without a path:
    «Starting local login server on http://localhost:1455». Only that line, not the screen."""
    nl_ant = texto.rfind('\n', 0, ini)
    nl_post = texto.find('\n', fin)
    linea = texto[(nl_ant + 1 if nl_ant >= 0 else 0):(nl_post if nl_post >= 0 else len(texto))]
    return bool(_LOGIN_CONTEXT_RE.search(linea))


def extraer_urls_locales(texto: str) -> list:
    """Addresses of local servers in the text of a screen, clean and without repeats, the most
    recent first. Doesn't touch the network."""
    limpio = _ANSI_RE.sub('', texto or '')
    urls, vistas = [], set()
    for m in reversed(list(_URL_LOCAL_RE.finditer(limpio))):
        url = normalizar_url_local(m.group(0))
        if not url or url in vistas:
            continue
        if puerto_excluido(puerto_de(url)):
            continue
        if es_callback_oauth(url):
            continue
        if _linea_de_login(limpio, m.start(), m.end()):
            continue
        vistas.add(url)
        urls.append(url)
    return urls


# ─── The ports the system says are listening ─────────────────────────────────
# Many servers never print their address on a terminal: started in the background, or by an agent's
# own shell. Found by port, and given to a project by who started them, else by their folder.

_PID_RE = re.compile(r'pid=(\d+)')


def parsear_ss_listen(texto: str) -> list:
    """`ss -tlnpH` → [{'port': int, 'pid': int|None}]. Without a pid (the system's own) it can't
    be given to a project."""
    out = []
    for linea in (texto or '').splitlines():
        campos = linea.split()
        if len(campos) < 4:
            continue
        local = campos[3]
        if ':' not in local:
            continue
        cola = local.rsplit(':', 1)[1]
        try:
            port = int(cola)
        except ValueError:
            continue
        m = _PID_RE.search(linea)
        out.append({'port': port, 'pid': int(m.group(1)) if m else None})
    return out


def proyecto_de_cwd(cwd: Optional[str], proyectos: list) -> Optional[int]:
    """Id of the project whose folder contains `cwd` (the longest wins: a project inside another
    beats its parent), or None. `proyectos` = [{'id', 'ruta'}]."""
    if not cwd:
        return None
    cwd = cwd.rstrip('/')
    mejor_id, mejor_len = None, -1
    for p in proyectos:
        ruta = (p.get('ruta') or '').rstrip('/')
        if not ruta:
            continue
        if cwd == ruta or cwd.startswith(ruta + '/'):
            if len(ruta) > mejor_len:
                mejor_id, mejor_len = p.get('id'), len(ruta)
    return mejor_id


# ─── State ───────────────────────────────────────────────────────────────────

# project_id → {url: {'terminal_id', 'terminal_nombre', 'firma'}}, one per live port, in the order found.
_detectados: dict = {}

# project_id → addresses the person closed: silent while that server lives. Gone when the port dies, so a
# new server there is announced.
_descartadas: dict = {}

# On disk, so a restart (an update) doesn't forget which terminal started what: a full-screen CLI
# doesn't keep the address in its history. What died meanwhile goes in the first round.
_PERSIST_PATH = ruta_data('dev_servers.json')
_persist_cargado = False
_persist_ultimo = None   # last thing written: nothing is written if it didn't change


def _persistir_estado() -> None:
    global _persist_ultimo
    data = json.dumps({
        'detectados': {str(pid): urls for pid, urls in _detectados.items()},
        'descartadas': {str(pid): sorted(urls) for pid, urls in _descartadas.items()},
    }, ensure_ascii=False)
    if data == _persist_ultimo:
        return
    try:
        tmp = _PERSIST_PATH + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            f.write(data)
        os.replace(tmp, _PERSIST_PATH)
        _persist_ultimo = data
    except OSError:
        pass   # still works, without memory after a restart


def _cargar_estado() -> None:
    global _persist_cargado
    _persist_cargado = True
    try:
        with open(_PERSIST_PATH, encoding='utf-8') as f:
            data = json.load(f)
    except (OSError, ValueError):
        return   # first time, or broken: start empty
    try:
        for pid, urls in (data.get('detectados') or {}).items():
            if isinstance(urls, dict):
                _detectados.setdefault(int(pid), {}).update(
                    {u: i for u, i in urls.items() if isinstance(i, dict) and not puerto_excluido(puerto_de(u))})
        for pid, urls in (data.get('descartadas') or {}).items():
            _descartadas.setdefault(int(pid), set()).update(urls)
    except (TypeError, ValueError):
        pass


def _asegurar_cargado() -> None:
    if not _persist_cargado:
        _cargar_estado()


def puertos_vivos() -> set:
    """Ports of the live servers of every project: the only loopback the browser tab may open
    (core/ssrf.py)."""
    _asegurar_cargado()
    puertos = set()
    for urls in _detectados.values():
        for url in urls:
            p = puerto_de(url)
            if p and not puerto_excluido(p):
                puertos.add(p)
    return puertos


def detectados() -> dict:
    """{project_id: {url: {terminal_id, terminal_nombre}}} of the live servers."""
    _asegurar_cargado()
    return _detectados


def servers_detectados(project_id: int) -> list:
    """[{url, terminal_id, terminal_nombre}] of a project, in the order they were found."""
    return [
        {'url': url, 'terminal_id': info.get('terminal_id'),
         'terminal_nombre': info.get('terminal_nombre')}
        for url, info in detectados().get(project_id, {}).items()
    ]


def terminales_con_server() -> set:
    """Terminals that own a live server: their screen shows its log, which isn't work
    (agent_watch)."""
    return {info.get('terminal_id') for urls in detectados().values()
            for info in urls.values() if info.get('terminal_id')}


def descartar(project_id: int, url: str) -> Optional[str]:
    """The person closed that server: don't announce it again while its process takes to die.
    Returns the address, or None if it wasn't there."""
    urls = detectados().get(project_id)
    if not urls or url not in urls:
        return None
    urls.pop(url, None)
    if not urls:
        _detectados.pop(project_id, None)
    _descartadas.setdefault(project_id, set()).add(url)
    _persistir_estado()
    return url


# ─── Looking ─────────────────────────────────────────────────────────────────

async def _puerto_vivo(url: str, timeout: float = 0.6) -> bool:
    """Does something answer there?"""
    try:
        p = urlparse(url)
        host = p.hostname or 'localhost'
        port = p.port or (443 if p.scheme == 'https' else 80)
        _, writer = await asyncio.wait_for(asyncio.open_connection(host, port), timeout)
        writer.close()
        try:
            await writer.wait_closed()
        except Exception:
            pass
        return True
    except Exception:
        return False


async def _capture_pane(terminal_id: int) -> str:
    """The screen, through the capture the pollers share."""
    return await pane_capture.capturar(terminal_id)


_RUTAS_PROC_TCP = ('/proc/net/tcp', '/proc/net/tcp6')


def _listen_proc() -> Optional[dict]:
    """{port: inode} listening, from /proc/net/tcp[6]: about 1 ms, without walking processes.
    None without /proc (macOS). `st` 0A = LISTEN; the inode (column 9) tells THIS listener: it
    changes if another process takes the port."""
    hubo, salida = False, {}
    for path in _RUTAS_PROC_TCP:
        try:
            f = open(path)
        except OSError:
            continue
        hubo = True
        with f:
            next(f, None)  # header
            for linea in f:
                campos = linea.split()
                if len(campos) > 9 and campos[3] == '0A':
                    try:
                        salida.setdefault(int(campos[1].rsplit(':', 1)[1], 16), campos[9])
                    except (ValueError, IndexError):
                        pass
    return salida if hubo else None


def _listen_firmas() -> dict:
    """{port: signature} listening. Runs every round, so it has to be cheap: /proc, else psutil
    (which walks the files of every process)."""
    proc = _listen_proc()
    if proc is not None:
        return proc
    try:
        import psutil
        salida = {}
        for c in psutil.net_connections(kind='inet'):
            if c.status == psutil.CONN_LISTEN and c.laddr:
                salida.setdefault(c.laddr.port, c.pid)
        return salida
    except Exception:
        return {}


# Listening ports that are nobody's here (sshd, a local database): not looked at again until the
# listener changes or RECHAZO_TTL_S pass (a project added later may claim it).
RECHAZO_TTL_S = 60.0
_rechazados: dict = {}   # port → (signature, monotonic)


def candidatos_nuevos(firmas: dict, conocidos: set, ahora: float) -> set:
    """Ports to look at this round: listening, not known, and not rejected for THAT listener.
    Forgets the rejections that expired."""
    for port in list(_rechazados):
        firma, ts = _rechazados[port]
        if firmas.get(port, object()) != firma or ahora - ts > RECHAZO_TTL_S:
            _rechazados.pop(port, None)
    return {p for p in firmas if p != PUERTO_JARVIS} - conocidos - set(_rechazados)


def rechazar(port: int, firma, ahora: float) -> None:
    _rechazados[port] = (firma, ahora)


def _ss_listeners() -> list:
    """[{'port', 'pid'}] listening. Only when there is a new port (rare), so its cost doesn't
    matter. psutil, else `ss`."""
    try:
        import psutil
        vistos = set()
        salida = []
        for c in psutil.net_connections(kind='inet'):
            if c.status != psutil.CONN_LISTEN or not c.laddr or not c.pid:
                continue
            clave = (c.laddr.port, c.pid)
            if clave in vistos:      # IPv4 and IPv6 of the same server
                continue
            vistos.add(clave)
            salida.append({'port': c.laddr.port, 'pid': c.pid})
        if salida:
            return salida
    except Exception:
        pass
    try:
        r = subprocess.run(['ss', '-tlnpH'], capture_output=True, text=True, timeout=3)
        return parsear_ss_listen(r.stdout)
    except Exception:
        return []


def _cwd_de_pid(pid: int) -> Optional[str]:
    """The folder a process runs in, which is how a port is given to a project."""
    try:
        import psutil
        return psutil.Process(pid).cwd()
    except Exception:
        pass
    try:
        return os.readlink(f'/proc/{pid}/cwd')
    except OSError:
        return None


def _cmdline_o_exe_es_login_cli(cmd: str, exe: str) -> bool:
    """Is it an AI CLI? PURE. About the process that OWNS the port, never the name of the
    project: a server inside a project called «codex-app» isn't one."""
    cmd = (cmd or '').lower()
    exe = (exe or '').lower()
    if any(m in cmd or m in exe for m in _CLI_LOGIN_MARKERS):
        return True
    if any(m in exe for m in _CLI_LOGIN_EXE_MARKERS):
        return True
    # Antigravity opens two ports to talk to itself. Its binary is called «agy»: the exact name, because
    # «/agy» is also part of /home/x/agy-project.
    if os.path.basename(exe.rstrip('/')) == 'agy':
        return True
    return 'codex' in cmd and 'login' in cmd


def _proceso_es_login_cli(pid: Optional[int]) -> bool:
    """Is the owner of the port an AI CLI? What it opens is the callback of its login or a server
    for itself, never the project's. When it can't be read: no."""
    if not pid:
        return False
    cmd = exe = None
    try:
        import psutil
        proc = psutil.Process(pid)
        cmd = ' '.join(proc.cmdline())
        try:
            exe = proc.exe()
        except Exception:
            exe = ''
    except Exception:
        pass
    if cmd is None:
        try:
            with open(f'/proc/{pid}/cmdline', 'rb') as f:
                cmd = f.read().replace(b'\x00', b' ').decode('utf-8', 'replace')
        except OSError:
            return False
        try:
            exe = os.readlink(f'/proc/{pid}/exe')
        except OSError:
            exe = ''
    return _cmdline_o_exe_es_login_cli(cmd, exe or '')


def _ppid_de(pid: int) -> Optional[int]:
    """Parent pid, from /proc/<pid>/stat. The name goes in parentheses and may have spaces: what
    counts comes after the last one."""
    try:
        with open(f'/proc/{pid}/stat') as f:
            data = f.read()
        cola = data[data.rindex(')') + 1:].split()
        return int(cola[1])  # state, ppid, …
    except (OSError, ValueError, IndexError):
        return None


def _ancestros(pid: int) -> list:
    """[pid, parent, grandparent…]: does a server descend from the shell of some terminal?"""
    out, vistos, cur = [], set(), pid
    for _ in range(40):
        if not cur or cur in vistos or cur <= 1:
            break
        vistos.add(cur)
        out.append(cur)
        cur = _ppid_de(cur)
    return out


def _pane_pids_por_terminal(rows: list) -> dict:
    """{pid of its shell: row} of the active terminals."""
    m = {}
    for row in rows:
        try:
            pid = backend().pid_de_terminal(row['tid'])
            if pid is not None:
                m[pid] = row
        except Exception:
            pass
    return m


def _atribuir_puerto(pid: Optional[int], pane_pids: dict, proyectos: list) -> Optional[dict]:
    """Whose is a port: of the terminal it descends from (which has a name), else of the project
    its process runs in. None: nobody's here (the system, another program)."""
    if not pid:
        return None
    for a in _ancestros(pid):
        row = pane_pids.get(a)
        if row:
            return {'project_id': row['pid'], 'terminal_id': row['tid'],
                    'terminal_nombre': row['tnombre']}
    proj = proyecto_de_cwd(_cwd_de_pid(pid), proyectos)
    if proj is not None:
        return {'project_id': proj, 'terminal_id': None, 'terminal_nombre': None}
    return None


# ─── The round ───────────────────────────────────────────────────────────────

async def poller_dev_servers():
    """Background task; an error in a round never stops it."""
    from plotspace.core import servicios       # lazy: servicios imports this module
    while True:
        await asyncio.sleep(INTERVALO_S)
        try:
            await _ciclo()
            await asyncio.to_thread(_persistir_estado)
            await servicios.revisar()          # services that came up, crashed or ended
        except Exception as e:
            print(f'[dev-detect] Error en ciclo: {e}')


def _rows_activas():
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute('''
            SELECT t.id AS tid, t.nombre AS tnombre, t.project_id AS pid, p.ruta AS ruta
            FROM terminals t JOIN projects p ON p.id = t.project_id
            WHERE t.activa = 1
        ''')
        return [dict(r) for r in cursor.fetchall()]
    finally:
        conn.close()


def _proyectos_rows():
    """Every project, also the ones without terminals: a port may be of any."""
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute('SELECT id, ruta FROM projects')
        return [dict(r) for r in cursor.fetchall()]
    finally:
        conn.close()


def _puertos_ya_conocidos() -> set:
    """Ports already followed or closed by hand, in any project."""
    ports = set()
    for urls in _detectados.values():
        ports.update(p for p in (puerto_de(u) for u in urls) if p)
    for urls in _descartadas.values():
        ports.update(p for p in (puerto_de(u) for u in urls) if p)
    return ports


def _puertos_del_proyecto(pid: int) -> set:
    """Ports followed or closed by hand, of ONE project."""
    return {puerto_de(u) for u in (*_detectados.get(pid, {}), *_descartadas.get(pid, ()))}


# (project_id, port) → listener: a terminal here names a server of ANOTHER project. Not looked at again
# until that port changes hands.
_ajenos: dict = {}


class _Duenos:
    """Whose is each port, within ONE round. Lazy: the processes are walked only when a new port
    appears."""

    def __init__(self, rows: list):
        self._rows = rows
        self._listeners = self._panes = self._proyectos = None

    async def listeners(self) -> list:
        if self._listeners is None:
            self._listeners = await asyncio.to_thread(_ss_listeners)
        return self._listeners

    async def de_pid(self, pid: Optional[int]) -> Optional[dict]:
        if self._panes is None:
            self._panes = await asyncio.to_thread(_pane_pids_por_terminal, self._rows)
            self._proyectos = await asyncio.to_thread(_proyectos_rows)
        return _atribuir_puerto(pid, self._panes, self._proyectos)

    async def de(self, port: Optional[int]) -> Optional[dict]:
        for lst in await self.listeners():
            if lst['port'] == port:
                info = await self.de_pid(lst['pid'])
                if info:
                    return info
        return None


async def _anunciar(pid: int, url: str, de_quien: dict, firma, como: str) -> None:
    info = {'terminal_id': de_quien['terminal_id'], 'terminal_nombre': de_quien['terminal_nombre']}
    _detectados.setdefault(pid, {})[url] = {**info, 'firma': firma}
    await broadcaster.broadcast(pid, {'type': 'dev_server_detectado', 'url': url, **info})
    print(f'[dev-detect] {url} detectado {como} (proyecto {pid})')


async def _ciclo():
    _asegurar_cargado()
    rows = await asyncio.to_thread(_rows_activas)
    firmas = await asyncio.to_thread(_listen_firmas)
    listen_ports = set(firmas)

    # 1. The known ones: is each still there? All at once, so several dead ones don't delay the rest.
    #    A new server on a port that died is announced again.
    pares = [(pid, url) for pid in list(_detectados.keys())
             for url in list(_detectados[pid].keys())]

    async def _sigue(pid, url):
        # another process took that port: whose it is has to be found again
        info = _detectados[pid][url]
        if 'firma' in info and info['firma'] != firmas.get(puerto_de(url)):
            return False
        return await _puerto_vivo(url)

    vivos = await asyncio.gather(*[_sigue(pid, url) for pid, url in pares])
    for (pid, url), vivo in zip(pares, vivos):
        if vivo:
            continue
        if pid not in _detectados:
            continue   # emptied by another address of this same round
        _detectados[pid].pop(url, None)
        desc = _descartadas.get(pid)
        if desc:
            desc.discard(url)
        await broadcaster.broadcast(pid, {'type': 'dev_server_caido', 'url': url})
        print(f"[dev-detect] Caído {url} (proyecto {pid})")
        if not _detectados.get(pid):
            _detectados.pop(pid, None)
            _descartadas.pop(pid, None)

    # 2. Closed by hand, and its port no longer listens: a new server there is news.
    for pid in list(_descartadas.keys()):
        vivas = {u for u in _descartadas[pid] if puerto_de(u) in listen_ports}
        if vivas:
            _descartadas[pid] = vivas
        else:
            _descartadas.pop(pid, None)

    # 3. New ones on the screens (a screen may show several). The owner is the terminal whose process
    #    listens, not one that only names the address.
    duenos = _Duenos(rows)
    for row in rows:
        pid = row['pid']
        texto = await _capture_pane(row['tid'])
        if not texto:
            continue
        for url in reversed(extraer_urls_locales(texto)):   # oldest first
            port = puerto_de(url)
            if port in _puertos_del_proyecto(pid):
                continue
            if _ajenos.get((pid, port), object()) == firmas.get(port):
                continue
            if not await _puerto_vivo(url):
                continue
            info = await duenos.de(port)
            if info and info['project_id'] != pid:
                _ajenos[(pid, port)] = firmas.get(port)
                continue
            de_quien = info if info and info['terminal_id'] else {
                'terminal_id': row['tid'], 'terminal_nombre': row['tnombre']}
            await _anunciar(pid, url, de_quien, firmas.get(port), 'en una terminal')

    # 4. New ones nobody printed, by port. Almost always none, so walking the processes is rarely paid.
    #    What isn't announced this round stays rejected for that listener.
    ahora = time.monotonic()
    candidatos = candidatos_nuevos(firmas, _puertos_ya_conocidos(), ahora)
    if not candidatos:
        return
    for port in candidatos:
        rechazar(port, firmas.get(port), ahora)
    yo = os.getpid()
    for lst in await duenos.listeners():
        port = lst['port']
        if port not in candidatos:
            continue
        if lst['pid'] == yo:
            continue   # Jarvis itself, whatever its port
        if _proceso_es_login_cli(lst['pid']):
            continue   # the callback of a login
        info = await duenos.de_pid(lst['pid'])
        if not info:
            continue   # nobody's here
        pid = info['project_id']
        # the screen may have given the same port with a path
        if puerto_excluido(port) or port in _puertos_del_proyecto(pid):
            continue
        url = f'http://localhost:{port}'
        if not await _puerto_vivo(url):
            continue
        _rechazados.pop(port, None)          # announced: known from now on
        await _anunciar(pid, url, info, firmas.get(port),
                        f"por puerto LISTEN (pid {lst['pid']})")
