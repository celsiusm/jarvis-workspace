"""Detección automática de dev servers levantados por agentes en sus terminales.

Poller background (patrón STATE.md): cada 2s captura el pane tmux de cada
terminal activa y busca URLs locales impresas por dev servers (Vite, Next,
uvicorn, Metro, etc.). Antes de anunciar verifica con un socket que el puerto
realmente responde — una URL mencionada en texto no dispara nada.

Rastrea VARIOS dev servers por proyecto (un agente puede levantar 3 localhost,
o varios agentes uno cada uno): cada puerto vivo es UNA entrada, con la terminal
dueña del proceso (no la que solo mencionó la URL).

Eventos WS por el broadcaster del proyecto:
  - dev_server_detectado {url, terminal_id, terminal_nombre}  (uno por URL nueva)
  - dev_server_caido     {url}                                (uno por URL muerta)

Lo consume core/servicios.py (el chip y el popover de «Servicios», GET
/api/projects/{id}/servicios) y su watcher corre al final de cada ciclo.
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

# Puerto del propio Jarvis: las URLs a este puerto en los panes suelen ser
# referencias al dashboard (curl a la API, instrucciones de tareas), no un dev
# server del proyecto — y además uvicorn ya lo ocupa, nada más puede bindearlo.
# En modo app el shell lo elige dinámico vía JARVIS_PORT (default histórico 3000).
# Se resuelve como uvicorn (core/escucha): con `uvicorn --port 5831` y sin
# JARVIS_PORT, el viejo env-o-3000 dejaba al propio Jarvis anunciado como dev
# server del proyecto que es su repo (Servicios y la allowlist de loopback del
# navegador).
from plotspace.core.escucha import puerto_actual as _puerto_actual
PUERTO_JARVIS = _puerto_actual()

INTERVALO_S = 2

_ANSI_RE = re.compile(r'\x1b\[[0-9;]*[mGKHFJA-Z]')

# http://localhost:5173, http://127.0.0.1:8000/docs, http://0.0.0.0:4321 …
# El puerto es OBLIGATORIO (los dev servers siempre lo imprimen) — sin él
# cualquier "http://localhost" suelto en un texto sería falso positivo.
_URL_LOCAL_RE = re.compile(
    r'https?://(?:localhost|127\.0\.0\.1|0\.0\.0\.0):\d{2,5}(?:/[^\s\'"<>)\]]*)?',
    re.IGNORECASE,
)

# Los CLIs de IA (gemini/codex) levantan un server EFÍMERO de loopback para el
# callback de su login OAuth (gemini .../oauth2callback, codex :1455/auth/callback).
# NO son dev servers: anunciarlos (a) rompía el login —el TCP-check de liveness le
# pega un request y el `finally{server.close()}` de gemini cerraba el server antes
# del callback real → "connection refused"— y (b) abría un localhost inútil en el
# Web Preview. Los excluimos por path (fuente texto) y por proceso dueño (fuente puerto).
_OAUTH_CALLBACK_PATH_RE = re.compile(
    r'(oauth2?[._-]?callback|auth/callback|/authcode|/callback(?:[/?#]|$))', re.IGNORECASE)
# Marcadores en la cmdline del proceso dueño de un puerto = un CLI de IA (logueándose
# o con su server interno tipo IDE). Substrings de PATH DE PAQUETE / instalación,
# PRECISOS: el match es sobre el proceso DUEÑO del puerto (NO sobre el nombre/cwd del
# proyecto), así que un proyecto llamado 'codex-app'/'opencode-y'/'claude-x' NO cae.
# NO usar tokens pelados ('claude'/'opencode'/'qwen') — darían falso positivo cuando
# el dev server real corre dentro de un proyecto con ese nombre.
_CLI_LOGIN_MARKERS = ('gemini-cli', '@google/gemini', 'gemini.js', '@openai/codex',
                      'opencode-ai', '@anthropic-ai/claude-code')
# claude NATIVO corre como binario con cmdline PELADA 'claude' (un solo token, sin
# path ni subcomando): el único discriminador robusto es el exe, que apunta a su dir
# de instalación. Su login bindea un puerto loopback EFÍMERO aleatorio (no fijo) y su
# IDE-server otro — ambos son del CLI, nunca dev servers del proyecto.
_CLI_LOGIN_EXE_MARKERS = ('/share/claude/',)

# Contexto de login en la LÍNEA del pane que contiene la URL. Sirve para la URL
# PELADA (sin /oauth2callback en el path) que algunos CLIs imprimen — p.ej. codex:
# "Starting local login server on http://localhost:1455." Un dev server nunca
# imprime estas palabras en la misma línea que su URL, así que el riesgo de
# excluir un dev server real es nulo (el chequeo es por LÍNEA, no por todo el pane).
_LOGIN_CONTEXT_RE = re.compile(
    r'login server|sign[ -]?in|device code|authoriz|oauth|to authenticate',
    re.IGNORECASE,
)


# ─── Lógica pura (testeable sin tmux ni red) ──────────────────────────────────

def normalizar_url_local(url: str) -> Optional[str]:
    """Canonicaliza una URL local: los alias de loopback (0.0.0.0, 127.0.0.1,
    [::1]) → 'localhost', para que el MISMO server no aparezca dos veces (una
    por alias) en el menú de localhost ni como dos pestañas del Web Preview —
    un pane que imprime 'http://127.0.0.1:5173' y la fuente de puertos LISTEN
    (que ya arma 'http://localhost:5173') se de-dupean así por puerto. Más la
    limpieza de puntuación final pegada ('…:8000.' al cierre de una oración)."""
    if not url:
        return None
    url = url.strip().rstrip('.,;:!')
    # Solo el PRIMER '//' (la autoridad host:puerto) — count=1 no toca un path
    # que casualmente contenga la misma IP (http://localhost:3000/x/127.0.0.1).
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
    """El puerto de Jarvis nunca es un dev server del proyecto. Compartido por
    las dos fuentes de detección (texto del pane y escaneo de puertos). (Metro,
    :8081, ya no se excluye en proyectos Expo: Mobile Preview se eliminó y su
    web/Metro tiene que poder abrirse en el Web Preview.)"""
    return port == PUERTO_JARVIS


def es_callback_oauth(url: str) -> bool:
    """¿La URL es el callback efímero del login OAuth de un CLI (gemini/codex)?
    Esos no son dev servers del proyecto: no hay que anunciarlos ni abrirlos en
    el preview (y pegarles un TCP-check rompía el login). Match por path."""
    try:
        path = urlparse(url).path or ''
    except ValueError:
        return False
    return bool(_OAUTH_CALLBACK_PATH_RE.search(path))


def _linea_de_login(texto: str, ini: int, fin: int) -> bool:
    """¿La URL (en [ini,fin)) está en una LÍNEA de login de un CLI? Caza la URL
    PELADA sin path — p.ej. codex 'Starting local login server on
    http://localhost:1455'. Solo mira la línea del match, no todo el pane."""
    nl_ant = texto.rfind('\n', 0, ini)
    nl_post = texto.find('\n', fin)
    linea = texto[(nl_ant + 1 if nl_ant >= 0 else 0):(nl_post if nl_post >= 0 else len(texto))]
    return bool(_LOGIN_CONTEXT_RE.search(linea))


def extraer_urls_locales(texto: str) -> list:
    """URLs de dev servers locales presentes en el texto de un pane, limpias
    de ANSI, normalizadas y deduplicadas — ordenadas de la MÁS RECIENTE
    (última aparición) a la más vieja. No toca la red. Excluye el puerto de
    Jarvis."""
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


# ─── Fuente 2: puertos TCP en LISTEN (ground-truth del SO) ───────────────────
# Muchos dev servers NO imprimen su URL en un pane rastreado: se levantan
# detached/background (huérfanos bajo /init, subprocesos del propio Jarvis, el
# Bash de un agente). El raspado de texto del pane no los ve nunca. Esta fuente
# los detecta por el puerto real en LISTEN y los atribuye a un proyecto por
# ancestría de proceso (→ terminal) o, en su defecto, por el cwd del proceso.

_PID_RE = re.compile(r'pid=(\d+)')


def parsear_ss_listen(texto: str) -> list:
    """Parsea la salida de `ss -tlnpH` → [{'port': int, 'pid': int|None}].

    Formato de cada línea (sin header, -H):
      LISTEN 0 5  0.0.0.0:5050  0.0.0.0:*  users:(("python3",pid=3412044,fd=3))
    La 4ª columna es la dirección local (host:puerto); el pid sale del bloque
    users:((...)). Las líneas sin proceso (resolvers DNS del sistema) quedan con
    pid=None y el caller las descarta (no se pueden atribuir a un proyecto)."""
    out = []
    for linea in (texto or '').splitlines():
        campos = linea.split()
        if len(campos) < 4:
            continue
        local = campos[3]
        # host:puerto → el puerto es lo que sigue al último ':'. IPv6: [::]:5050.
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
    """Mapea el cwd de un proceso al proyecto cuyo `ruta` lo contiene (match de
    prefijo más largo, así un proyecto anidado le gana al padre). `proyectos` =
    [{'id': int, 'ruta': str}]. Devuelve el id o None."""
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


# ─── Estado del poller ─────────────────────────────────────────────────────────

# project_id → dict {url: {'terminal_id', 'terminal_nombre'}}, una entrada por
# PUERTO vivo. El orden del dict = orden de detección.
_detectados: dict = {}

# project_id → set de URLs que la persona cerró: no volver a anunciarlas
# mientras el server siga vivo. Se limpia cuando el puerto muere, así un server
# NUEVO en el mismo puerto sí re-anuncia.
_descartadas: dict = {}

# ── Persistencia del estado (sobrevive reinicios del server) ───────────────────
# El estado detectados/descartadas era SOLO memoria: cada update in-app (re-exec)
# lo perdía y la atribución server→terminal quedaba vacía. El re-scan del pane
# recupera lo que sigue en el scrollback, pero un agente TUI (claude fullscreen,
# alt-screen) NO retiene la URL en el history de tmux → irrecuperable. Por eso
# el estado va a disco (best-effort) y se recarga al boot; el ciclo de liveness
# purga en segundos lo que ya murió (chequeo TCP).
_PERSIST_PATH = ruta_data('dev_servers.json')
_persist_cargado = False
_persist_ultimo = None   # último JSON escrito — evita reescrituras por tick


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
        pass   # disco lleno/permiso: la detección sigue, solo sin memoria post-reinicio


def _cargar_estado() -> None:
    global _persist_cargado
    _persist_cargado = True
    try:
        with open(_PERSIST_PATH, encoding='utf-8') as f:
            data = json.load(f)
    except (OSError, ValueError):
        return   # sin archivo (primer boot) o corrupto: arrancar vacío
    try:
        for pid, urls in (data.get('detectados') or {}).items():
            if isinstance(urls, dict):
                # (entries on Jarvis' own port = the retired «demos»)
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
    """Puertos de los dev servers detectados (de TODOS los proyectos). El browser
    server-side solo deja abrir loopback en estos (ver core/ssrf.py)."""
    _asegurar_cargado()
    puertos = set()
    for urls in _detectados.values():
        for url in urls:
            p = puerto_de(url)
            if p and not puerto_excluido(p):
                puertos.add(p)
    return puertos


def detectados() -> dict:
    """{project_id: {url: {terminal_id, terminal_nombre}}} de los servers vivos."""
    _asegurar_cargado()
    return _detectados


def servers_detectados(project_id: int) -> list:
    """Detalle de cada server vivo: [{url, terminal_id, terminal_nombre}], en
    orden de detección."""
    return [
        {'url': url, 'terminal_id': info.get('terminal_id'),
         'terminal_nombre': info.get('terminal_nombre')}
        for url, info in detectados().get(project_id, {}).items()
    ]


def terminales_con_server() -> set:
    """Terminales a las que se les atribuyó un dev server VIVO: su pantalla
    muestra el log de pedidos del server, que no es trabajo (agent_watch, B11)."""
    return {info.get('terminal_id') for urls in detectados().values()
            for info in urls.values() if info.get('terminal_id')}


def descartar(project_id: int, url: str) -> Optional[str]:
    """La persona cerró ese server: dejar de anunciar esa URL aunque el proceso
    tarde en morir. Devuelve la URL descartada o None si no estaba."""
    urls = detectados().get(project_id)
    if not urls or url not in urls:
        return None
    urls.pop(url, None)
    if not urls:
        _detectados.pop(project_id, None)
    _descartadas.setdefault(project_id, set()).add(url)
    _persistir_estado()
    return url


# ─── Helpers async ─────────────────────────────────────────────────────────────

async def _puerto_vivo(url: str, timeout: float = 0.6) -> bool:
    """TCP connect al host:puerto de la URL. asyncio nativo — no bloquea."""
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
    """Pane tmux vía la captura COMPARTIDA con cache: una sola captura por terminal por tick sirve
    a los tres pollers (antes cada uno forkeaba su propio capture-pane). Es el mismo bloque que el
    viejo `-S -120`; las URLs se TCP-chequean antes de anunciar, así que ver un poco más de scrollback
    es inocuo."""
    return await pane_capture.capturar(terminal_id)


# ─── Helpers de la fuente 2 (puertos LISTEN) — syscalls, no event loop ──────────

_RUTAS_PROC_TCP = ('/proc/net/tcp', '/proc/net/tcp6')


def _listen_proc() -> Optional[dict]:
    """{puerto: inode} de los sockets en LISTEN según /proc/net/tcp[6] — ≈1 ms,
    sin recorrer procesos. None si no hay /proc (macOS/Windows). La columna
    `st` == '0A' es LISTEN; la dirección local viene como HEX `IP:PUERTO`; el
    inode (col. 9) identifica AL listener: cambia si otro proceso toma el puerto."""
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
    """{puerto: firma} de los TCP en LISTEN (IPv4+IPv6). Corre en CADA tick del
    poller, así que tiene que ser barato. Linux: /proc/net/tcp (firma = inode del
    socket). Sin /proc: psutil (firma = pid) — `net_connections` recorre los fds
    de TODOS los procesos (~8 ms con 80 procesos, mucho más en una máquina de
    desarrollo), por eso queda de respaldo."""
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


# Puertos en LISTEN ya examinados que NO son de ningún proyecto (sshd, una base de
# datos local, el callback de un login, un listener de otro usuario cuyo dueño no
# se ve): antes eran "candidatos nuevos" en CADA tick y disparaban el escaneo de
# procesos cada 2 s para siempre. Se re-examinan si el listener cambia (otra
# firma) o pasados RECHAZO_TTL_S (un proyecto agregado después lo reclama).
RECHAZO_TTL_S = 60.0
_rechazados: dict = {}   # puerto → (firma, monotonic)


def candidatos_nuevos(firmas: dict, conocidos: set, ahora: float) -> set:
    """Puertos a examinar este tick: en LISTEN, no rastreados ni descartados, y
    sin un rechazo vigente para ESE listener. Purga los rechazos vencidos."""
    for port in list(_rechazados):
        firma, ts = _rechazados[port]
        if firmas.get(port, object()) != firma or ahora - ts > RECHAZO_TTL_S:
            _rechazados.pop(port, None)
    return {p for p in firmas if p != PUERTO_JARVIS} - conocidos - set(_rechazados)


def rechazar(port: int, firma, ahora: float) -> None:
    _rechazados[port] = (firma, ahora)


def _ss_listeners() -> list:
    """[{'port', 'pid'}] de los sockets en LISTEN, con el pid del proceso dueño.
    Solo se llama cuando hay puertos candidatos nuevos (raro), así que su costo
    es marginal. psutil primero (multiplataforma); `ss -tlnpH` de respaldo."""
    try:
        import psutil
        vistos = set()
        salida = []
        for c in psutil.net_connections(kind='inet'):
            if c.status != psutil.CONN_LISTEN or not c.laddr or not c.pid:
                continue
            clave = (c.laddr.port, c.pid)
            if clave in vistos:      # IPv4 e IPv6 del mismo server son una sola cosa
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
    """Directorio de trabajo del proceso — así se atribuye un puerto a un
    proyecto. psutil primero (multiplataforma); /proc de respaldo en Linux."""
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
    """¿La cmdline o el exe corresponden a un CLI de IA? PURA (strings) → testeable
    sin /proc. El match es sobre el proceso DUEÑO del puerto, NUNCA sobre el nombre
    /cwd del proyecto: un dev server real en un proyecto claude-x/opencode-y/codex-app
    NO cae (su cmdline/exe no contiene los paths de paquete/instalación del CLI)."""
    cmd = (cmd or '').lower()
    exe = (exe or '').lower()
    # Los markers de paquete pueden caer en la cmdline (node CLIs: 'node /x/@openai/codex')
    # o en el exe (opencode: cmdline 'opencode auth login' pero exe '.../opencode-ai/...').
    if any(m in cmd or m in exe for m in _CLI_LOGIN_MARKERS):
        return True
    if any(m in exe for m in _CLI_LOGIN_EXE_MARKERS):
        return True
    # antigravity CLI (agy): binario nativo con cmdline PELADA 'agy'. Al arrancar
    # bindea 2 puertos loopback EFÍMEROS para su IPC interno (TUI ↔ backend del
    # agente), NO dev servers del proyecto. Discriminador robusto = el BASENAME del
    # exe es 'agy' (un dev server real nunca lo tiene, aunque el proyecto se llame
    # 'agy'; su exe sería node/python/…). Substring de exe no sirve: '/agy' cae en
    # '/home/user/agy-proj/...'. Por eso basename exacto, no `in`.
    if os.path.basename(exe.rstrip('/')) == 'agy':
        return True
    # codex (binario rust), durante `codex login`: el subcomando queda en la cmdline.
    return 'codex' in cmd and 'login' in cmd


def _proceso_es_login_cli(pid: Optional[int]) -> bool:
    """¿El proceso dueño del puerto es un CLI de IA (gemini/codex/claude/opencode)?
    Esos no levantan dev servers del proyecto: el localhost que bindean es el callback
    de su login OAuth o su server interno (p.ej. el IDE-server de claude) → no
    anunciarlo (rompía el login y amontonaba localhost inútiles en el preview). Lee
    la cmdline Y el ejecutable (claude nativo tiene cmdline pelada → exe).
    psutil primero (multiplataforma), /proc de respaldo.
    Falla-abierto: sin datos legibles → False (comportamiento previo)."""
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
    """ppid leyendo /proc/<pid>/stat. El comm va entre paréntesis y puede tener
    espacios → tomamos lo que sigue al ÚLTIMO ')'; ppid es el 2º campo de ahí."""
    try:
        with open(f'/proc/{pid}/stat') as f:
            data = f.read()
        cola = data[data.rindex(')') + 1:].split()
        return int(cola[1])  # state, ppid, ...
    except (OSError, ValueError, IndexError):
        return None


def _ancestros(pid: int) -> list:
    """[pid, ppid, abuelo, …] hasta init. Sirve para ver si un server desciende
    del shell de algún pane tmux (pane_pid)."""
    out, vistos, cur = [], set(), pid
    for _ in range(40):
        if not cur or cur in vistos or cur <= 1:
            break
        vistos.add(cur)
        out.append(cur)
        cur = _ppid_de(cur)
    return out


def _pane_pids_por_terminal(rows: list) -> dict:
    """{pane_pid: row} de las terminales activas (vía tmux). Un server cuyo árbol
    de ancestros incluye un pane_pid fue levantado en ESA terminal → se le
    atribuye con nombre. Solo se arma si hay candidatos nuevos."""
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
    """Atribuye un puerto a un proyecto: 1) ancestría → terminal (preciso, da
    nombre); 2) cwd → proyecto. Sin pid o sin proyecto → None (se descarta:
    resolvers DNS del sistema, listeners ajenos)."""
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


# ─── Poller ────────────────────────────────────────────────────────────────────

async def poller_dev_servers():
    """Background task: nunca crashea el servidor (patrón STATE.md)."""
    from plotspace.core import servicios       # lazy: servicios importa este módulo
    while True:
        await asyncio.sleep(INTERVALO_S)
        try:
            await _ciclo()
            await asyncio.to_thread(_persistir_estado)
            await servicios.revisar()          # servicios que arrancaron, cayeron o terminaron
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
    """Todos los proyectos (id, ruta) — para atribuir un puerto por cwd aunque el
    proyecto no tenga terminales activas ahora mismo."""
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute('SELECT id, ruta FROM projects')
        return [dict(r) for r in cursor.fetchall()]
    finally:
        conn.close()


def _puertos_ya_conocidos() -> set:
    """Puertos ya rastreados o descartados (en cualquier proyecto): no son
    candidatos nuevos del escaneo de puertos → así no reatribuimos cada tick."""
    ports = set()
    for urls in _detectados.values():
        ports.update(p for p in (puerto_de(u) for u in urls) if p)
    for urls in _descartadas.values():
        ports.update(p for p in (puerto_de(u) for u in urls) if p)
    return ports


def _puertos_del_proyecto(pid: int) -> set:
    """Puertos rastreados o cerrados a mano de UN proyecto."""
    return {puerto_de(u) for u in (*_detectados.get(pid, {}), *_descartadas.get(pid, ()))}


# (project_id, puerto) → firma del listener: una terminal de este proyecto nombra
# el server de OTRO. No se re-examina hasta que ese puerto cambie de dueño.
_ajenos: dict = {}


class _Duenos:
    """De quién es cada puerto, dentro de UN ciclo. Todo perezoso: el recorrido de
    procesos solo se paga cuando aparece un puerto nuevo (casi nunca)."""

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
    # DB síncrona fuera del event loop (to_thread) — ver nota en agent_watch._ciclo.
    rows = await asyncio.to_thread(_rows_activas)
    # Puertos en LISTEN del SO (barato, sin pid) — fuente 2 + limpieza de descartadas.
    firmas = await asyncio.to_thread(_listen_firmas)
    listen_ports = set(firmas)

    # 1. Liveness POR URL: cada dev server rastreado se chequea. Si su puerto
    #    murió, se limpia y se avisa (la pestaña del navegador queda — no la
    #    cerramos sola). Al morir se saca de descartadas: un server NUEVO en el
    #    mismo puerto vuelve a anunciarse.
    # Liveness EN PARALELO: antes era un await secuencial por URL → con K dev
    # servers caídos el ciclo tardaba 0.6s×K y retrasaba la detección de los
    # nuevos. gather corta el wall-clock al del puerto más lento (mismo patrón
    # que las capturas en agent_watch._ciclo). El procesamiento de los muertos
    # queda igual: un dev_server_caido por URL, en orden estable.
    pares = [(pid, url) for pid in list(_detectados.keys())
             for url in list(_detectados[pid].keys())]

    async def _sigue(pid, url):
        # Otro proceso tomó ese puerto (un reinicio, un server ajeno): la entrada
        # vieja ya no dice de quién es — se cae y se vuelve a detectar abajo.
        info = _detectados[pid][url]
        if 'firma' in info and info['firma'] != firmas.get(puerto_de(url)):
            return False
        return await _puerto_vivo(url)

    vivos = await asyncio.gather(*[_sigue(pid, url) for pid, url in pares])
    for (pid, url), vivo in zip(pares, vivos):
        if vivo:
            continue
        if pid not in _detectados:
            continue   # el pid pudo quedar limpio por una URL anterior del mismo ciclo
        _detectados[pid].pop(url, None)
        desc = _descartadas.get(pid)
        if desc:
            desc.discard(url)
        await broadcaster.broadcast(pid, {'type': 'dev_server_caido', 'url': url})
        print(f"[dev-detect] Caído {url} (proyecto {pid})")
        if not _detectados.get(pid):
            _detectados.pop(pid, None)
            _descartadas.pop(pid, None)

    # 1b. Limpieza de descartadas cuyo puerto ya NO escucha: la liveness de
    #     arriba solo recorre _detectados, así que un server descartado a mano
    #     nunca se sacaba de _descartadas y bloqueaba para siempre el re-anuncio
    #     de un server nuevo en ese mismo puerto. Acá lo resolvemos con el set de
    #     puertos vivos (barato, ya lo tenemos).
    for pid in list(_descartadas.keys()):
        vivas = {u for u in _descartadas[pid] if puerto_de(u) in listen_ports}
        if vivas:
            _descartadas[pid] = vivas
        else:
            _descartadas.pop(pid, None)

    # 2. Buscar servers NUEVOS en el texto de TODAS las terminales activas (no
    #    cortamos al primero: un pane puede imprimir varios localhost). Una
    #    entrada por puerto; la dueña es la terminal cuyo proceso lo escucha —
    #    un agente que solo NOMBRA la URL de un server ajeno no se lo queda.
    duenos = _Duenos(rows)
    for row in rows:
        pid = row['pid']
        texto = await _capture_pane(row['tid'])
        if not texto:
            continue
        for url in reversed(extraer_urls_locales(texto)):   # de la más vieja a la más nueva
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

    # 3. Dev servers que NO imprimieron su URL en un pane rastreado (se
    #    levantaron detached/background: huérfanos bajo /init, subprocesos del
    #    propio Jarvis, el Bash de un agente). Los cazamos por el PUERTO real en
    #    LISTEN — ground truth del SO — y los atribuimos a un proyecto por
    #    ancestría de proceso (→ terminal) o por cwd. Solo trabajamos los puertos
    #    candidatos NUEVOS (no rastreados ni descartados), así el costo del
    #    escaneo de pid/ancestría es marginal (casi siempre 0 candidatos).
    ahora = time.monotonic()
    candidatos = candidatos_nuevos(firmas, _puertos_ya_conocidos(), ahora)
    if not candidatos:
        return
    # Lo que este tick no termine anunciando queda RECHAZADO para ese listener
    # (ver _rechazados): sin esto los mismos puertos ajenos re-disparaban el
    # escaneo de procesos cada 2 s.
    for port in candidatos:
        rechazar(port, firmas.get(port), ahora)
    yo = os.getpid()
    for lst in await duenos.listeners():
        port = lst['port']
        if port not in candidatos:
            continue
        if lst['pid'] == yo:
            continue   # el propio Jarvis (sea cual sea su puerto) nunca es un dev server
        if _proceso_es_login_cli(lst['pid']):
            continue   # callback efímero de un login OAuth (gemini/codex), no un dev server
        info = await duenos.de_pid(lst['pid'])
        if not info:
            continue   # sin proyecto (resolver DNS, listener del sistema) → fuera
        pid = info['project_id']
        # Un puerto = una entrada (el texto pudo registrar la misma URL con path).
        if puerto_excluido(port) or port in _puertos_del_proyecto(pid):
            continue
        url = f'http://localhost:{port}'
        if not await _puerto_vivo(url):
            continue
        _rechazados.pop(port, None)          # anunciado: ahora es "conocido"
        await _anunciar(pid, url, info, firmas.get(port),
                        f"por puerto LISTEN (pid {lst['pid']})")
