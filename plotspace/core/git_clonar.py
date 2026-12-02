"""Clonar un repo git (GitHub, GitLab o cualquier host) como proyecto nuevo.

Alimenta `POST /api/projects/clonar` («Nuevo proyecto» desde un link). Acá vive
la parte que NO necesita el server, para poder testearla sola:

- `repo_de_url(url)`   → nombre de carpeta del repo (o None si el link no sirve).
- `url_clonable(url)`  → lo que se le pasa a `git clone` (o None si se rechaza).
- `clonar(url, destino)` → corre `git clone` y clasifica el fallo en un código
  (`motivo`) que la UI traduce a una razón precisa.
- `origin_de(ruta)` + `misma_repo(a, b)` → ¿una carpeta que ya existe es un
  clon de ESE repo? (se registra sin volver a clonar).

Seguridad: solo se aceptan `https://host/...` y `usuario@host:ruta` (SSH). Nada
de `file://`, rutas locales, `ext::` ni argumentos que empiecen con '-'; además
`git clone --` y `GIT_ALLOW_PROTOCOL` cierran la puerta por segunda vez. El link
con credenciales (`https://user:token@...`) se rechaza: el token quedaría
escrito en `.git/config` del proyecto.
"""
import os
import re
import shutil
import subprocess
import time

# Tope de un clon. Un repo grande por una conexión lenta tarda; colgado, no:
# `http.lowSpeedLimit/Time` hace que git aborte solo una transferencia trabada
# mucho antes de llegar acá.
TIMEOUT_CLONE_S = 300

# Hosts conocidos: `www.` se descarta (www.github.com redirige) y se aceptan
# sin esquema (`github.com/owner/repo`).
_HOSTS_DOS_NIVELES = {'github.com', 'bitbucket.org', 'codeberg.org'}   # siempre owner/repo
_HOSTS_CONOCIDOS = _HOSTS_DOS_NIVELES | {'gitlab.com'}

# Segmentos que marcan "de acá en adelante es navegación, no el repo" en un link
# copiado del navegador (GitLab usa `/-/tree/...`, Gitea `/src/branch/...`).
# Solo cuentan a partir del 3er segmento: los dos primeros siempre son del repo.
_MARCAS_NAVEGACION = {
    '-', 'tree', 'blob', 'src', 'raw', 'commit', 'commits', 'pull', 'pulls',
    'issues', 'merge_requests', 'releases', 'tags', 'branches', 'wiki',
    'actions', 'compare',
}

_RE_HOST = re.compile(r'^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$')
_RE_SSH = re.compile(r'^([A-Za-z0-9_][A-Za-z0-9._-]*)@([^:/@]+):(.+)$')
_RE_SEGMENTO = re.compile(r'^[A-Za-z0-9_.-]+$')
# Nombre de carpeta seguro: sin barras, sin '..', sin empezar por '.' o '-'.
_RE_NOMBRE = re.compile(r'^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$')

# Esquemas que se toleran SOLO al comparar un origin ya existente (no para clonar).
_ESQUEMAS_LAXOS = ('http://', 'ssh://', 'git+ssh://', 'git://')


def _solo_puntos(seg: str) -> bool:
    return set(seg) <= {'.'}


def _analizar(url, estricto: bool = True):
    """Desarma un link git en `{forma, usuario, host, puerto, segmentos, nombre}`
    o None si no es un repo clonable. `estricto=False` (comparar el origin de una
    carpeta) tolera http/ssh:///git:// y credenciales en el link."""
    if not isinstance(url, str):
        return None
    s = url.strip()
    if not s or len(s) > 2048 or s.startswith('-'):
        return None
    # Espacios, barras invertidas (rutas Windows) y la sintaxis `transporte::` de git.
    if any(c.isspace() for c in s) or '\\' in s or '\x00' in s or '::' in s:
        return None

    m = _RE_SSH.match(s) if '://' not in s else None
    if m:
        # SSH estilo scp: git@github.com:owner/repo.git
        usuario, host, ruta = m.group(1), m.group(2).lower(), m.group(3)
        if not _RE_HOST.match(host):
            return None
        segmentos = ruta.rstrip('/').split('/')
        forma, puerto = 'ssh', None
    else:
        bajo = s.lower()
        if bajo.startswith('https://'):
            resto, con_esquema = s[len('https://'):], True
        elif not estricto and bajo.startswith(_ESQUEMAS_LAXOS):
            resto, con_esquema = s.split('://', 1)[1], True
        elif '://' in s:
            return None                           # file://, ftp://, http:// al clonar…
        else:
            resto, con_esquema = s, False         # sin esquema: github.com/owner/repo
        netloc, barra, ruta = resto.partition('/')
        if not barra:
            return None
        ruta = re.split(r'[?#]', ruta, maxsplit=1)[0]     # ?tab=readme / #L10
        if '@' in netloc:
            if estricto:
                return None                       # credenciales en el link: no
            netloc = netloc.rsplit('@', 1)[1]
        host, _, puerto = netloc.partition(':')
        host = host.lower()
        if puerto and not (puerto.isdigit() and len(puerto) <= 5):
            return None
        if not _RE_HOST.match(host):
            return None
        if host.startswith('www.') and host[4:] in _HOSTS_CONOCIDOS:
            host = host[4:]
        # Sin esquema, solo hosts que son claramente de git: así una ruta relativa
        # con punto (`mi.app/src/x`) no se confunde con un link.
        if not con_esquema and host not in _HOSTS_CONOCIDOS and 'git' not in host.split('.')[0]:
            return None
        segmentos = ruta.rstrip('/').split('/')
        forma, usuario = 'https', None
        # Link copiado navegando: recortar /tree/main/src, /-/blob/…, etc.
        if host in _HOSTS_DOS_NIVELES:
            segmentos = segmentos[:2]
        else:
            for i, seg in enumerate(segmentos):
                if i >= 2 and seg.lower() in _MARCAS_NAVEGACION:
                    segmentos = segmentos[:i]
                    break

    if len(segmentos) < 2:
        return None                               # github.com/usuario: no hay repo
    for seg in segmentos:
        if not seg or not _RE_SEGMENTO.match(seg) or _solo_puntos(seg):
            return None                           # '', '..', espacios, %20, ~…
    nombre = segmentos[-1]
    if nombre.lower().endswith('.git'):
        nombre = nombre[:-4]
    if not _RE_NOMBRE.match(nombre) or _solo_puntos(nombre):
        return None
    return {
        'forma': forma, 'usuario': usuario, 'host': host, 'puerto': puerto or None,
        'segmentos': segmentos, 'nombre': nombre,
    }


def repo_de_url(url) -> str | None:
    """Nombre del repo (= carpeta del proyecto) de un link git, o None si el link
    no es un repo clonable. `https://github.com/a/b/tree/main/src` → `b`,
    `git@github.com:owner/api.clima.git` → `api.clima`."""
    a = _analizar(url)
    return a['nombre'] if a else None


def url_clonable(url) -> str | None:
    """Lo que se le pasa a `git clone`: https sin la cola de navegación (y sin
    `www.` en hosts conocidos), o la forma SSH tal cual. None si se rechaza."""
    a = _analizar(url)
    if not a:
        return None
    ruta = '/'.join(a['segmentos'])
    if a['forma'] == 'ssh':
        return f"{a['usuario']}@{a['host']}:{ruta}"
    puerto = f":{a['puerto']}" if a['puerto'] else ''
    return f"https://{a['host']}{puerto}/{ruta}"


def _clave_repo(url):
    a = _analizar(url, estricto=False)
    if not a:
        return None
    # Host sin puerto (https:443 y ssh:22 son el mismo repo) y ruta sin `.git`,
    # en minúsculas: GitHub/GitLab no distinguen mayúsculas en owner/repo.
    ruta = [s.lower() for s in a['segmentos'][:-1]] + [a['nombre'].lower()]
    return a['host'], tuple(ruta)


def misma_repo(url_a, url_b) -> bool:
    """¿Los dos links apuntan al MISMO repo? https ⇄ ssh, con/sin `.git`, `www.`
    o credenciales cuentan como el mismo."""
    a, b = _clave_repo(url_a), _clave_repo(url_b)
    return a is not None and a == b


def _env_git() -> dict:
    """Entorno de git que NUNCA se queda esperando a una persona: sin prompt de
    usuario/clave en la terminal, sin askpass (ni GUI de Git Credential Manager),
    ssh en modo batch. Los credential helpers del usuario (gh, store) siguen
    valiendo: así un repo privado al que ya tenés acceso clona igual."""
    env = dict(os.environ)
    env['GIT_TERMINAL_PROMPT'] = '0'
    # Vacío (no ausente): git lo toma como "askpass definido pero nulo" y saltea
    # también core.askPass y SSH_ASKPASS.
    env['GIT_ASKPASS'] = ''
    env.pop('SSH_ASKPASS', None)
    env['SSH_ASKPASS_REQUIRE'] = 'never'
    env['GCM_INTERACTIVE'] = 'never'
    env.setdefault('GIT_SSH_COMMAND', 'ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new')
    env['GIT_ALLOW_PROTOCOL'] = 'https:ssh'
    # Mensajes de git en inglés: la clasificación lee su stderr.
    env['LC_ALL'] = 'C'
    env['LANGUAGE'] = 'C'
    return env


# Orden importa: un 403 por https también dice "unable to access" (red), así que
# lo de acceso/inexistente se mira PRIMERO.
_SENALES_PRIVADO = (
    'repository not found', 'authentication failed', 'could not read username',
    'could not read password', 'permission denied (publickey', 'access denied',
    'returned error: 401', 'returned error: 403', 'returned error: 404',
    'does not appear to be a git repository', 'project you were looking for could not be found',
)
_SENALES_RED = (
    'could not resolve host', 'connection timed out', 'unable to access',
    'failed to connect', 'connection refused', 'network is unreachable',
    'operation too slow', 'rpc failed', 'early eof', 'connection reset',
    'temporary failure in name resolution',
)


def clasificar_error(stderr: str) -> str:
    """Código del fallo de `git clone` según su stderr: `privado_o_no_existe` ·
    `red` · `error`."""
    texto = (stderr or '').lower()
    if any(s in texto for s in _SENALES_PRIVADO):
        return 'privado_o_no_existe'
    if any(s in texto for s in _SENALES_RED):
        return 'red'
    return 'error'


def _texto(x) -> str:
    if x is None:
        return ''
    if isinstance(x, bytes):
        return x.decode('utf-8', errors='replace')
    return str(x)


def _limpiar_parcial(destino: str, existia: bool) -> None:
    """Borra lo que dejó un clon fallido, SOLO si la carpeta la creó el clon.
    Tras un timeout los hijos de git (index-pack) pueden seguir escribiendo un
    instante: se reintenta un par de veces."""
    if existia:
        return
    for _ in range(3):
        if not os.path.lexists(destino):
            return
        shutil.rmtree(destino, ignore_errors=True)
        if not os.path.lexists(destino):
            return
        time.sleep(0.3)


def clonar(url: str, destino: str, timeout: float = TIMEOUT_CLONE_S):
    """`git clone -- <url> <destino>` → `(ok, motivo, detalle)`.

    `motivo` (None si ok): `privado_o_no_existe` · `red` · `timeout` ·
    `git_no_instalado` · `url_invalida` · `error`. `detalle` = stderr de git
    (recortado) para el log. Síncrono y bloqueante: el router lo corre en un
    thread. Si falla, borra la carpeta a medio crear (solo si no existía antes)."""
    u = url_clonable(url)
    if not u:
        return False, 'url_invalida', ''
    existia = os.path.lexists(destino)
    cmd = [
        'git', '-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=60',
        'clone', '--', u, destino,
    ]
    try:
        r = subprocess.run(
            cmd, capture_output=True, text=True, errors='replace', timeout=timeout,
            env=_env_git(), stdin=subprocess.DEVNULL,
            # Sesión propia = sin terminal de control: ssh no puede abrir /dev/tty
            # para preguntar nada aunque el server corra en una terminal.
            start_new_session=True,
        )
    except FileNotFoundError:
        return False, 'git_no_instalado', ''
    except subprocess.TimeoutExpired as e:
        _limpiar_parcial(destino, existia)
        return False, 'timeout', _texto(e.stderr)[-2000:]
    except OSError as e:
        _limpiar_parcial(destino, existia)
        return False, 'error', str(e)
    if r.returncode == 0:
        return True, None, ''
    detalle = _texto(r.stderr).strip()
    # "already exists": la carpeta apareció entre el chequeo y el clon (otro
    # proceso) — no es nuestra, no se toca.
    if 'already exists' not in detalle.lower():
        _limpiar_parcial(destino, existia)
    return False, clasificar_error(detalle), detalle[-2000:]


def origin_de(ruta: str) -> str | None:
    """URL del remote `origin` del repo en `ruta`, o None (no es repo, sin origin,
    git ausente). Solo mira `ruta` si tiene su PROPIO `.git`: si no, git subiría
    al repo padre y devolvería el origin de otro."""
    if not os.path.exists(os.path.join(ruta, '.git')):
        return None
    try:
        r = subprocess.run(
            ['git', '-C', ruta, 'config', '--get', 'remote.origin.url'],
            capture_output=True, text=True, errors='replace', timeout=5,
            stdin=subprocess.DEVNULL,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if r.returncode != 0:
        return None
    return r.stdout.strip() or None
