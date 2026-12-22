"""«Qué puede tocar» an agent — the one setting that decides where its commands,
its file edits and the programs of its computer reach.

  computadora  only its own folder (~/Jarvis/agentes/<name>) — default for new agents
  proyectos    its own folder + the projects the person ticked
  maquina      everything the person can touch (what agents created before had)

How it is enforced, by who runs:
  · Claude Code: its native sandbox (`ajustes_claude` → `--settings`): the OS limits
    every command (bubblewrap on Linux/WSL2, Seatbelt on macOS), the file tools
    refuse paths outside, and nothing can leave the sandbox. Checked with the real
    CLI (2.1.354): without bubblewrap it silently runs commands UNSANDBOXED — that is
    why `estado()` checks for real and, when it can't, every command asks first.
  · The programs of its desktop (browser, terminal): `envolver()`, our own bubblewrap
    with a whitelist (system folders read-only + its own), no person's home, a clean
    environment and the network behind the filtering proxy (`core/agentes_red.py`).
  · OpenCode has no sandbox: `fuera_de_lugar()` checks the paths it names (its
    permission plugin and `Motor.permiso`). Weaker, and the UI says so.
"""
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import time
from typing import Optional

from plotspace.core.datadir import ruta_data

MODOS = ('computadora', 'proyectos', 'maquina')
MODO_NUEVOS = 'computadora'
# Package names that are not the same everywhere (the rest are).
_NOMBRES = {'dnf': {'xvfb': 'xorg-x11-server-Xvfb'}, 'pacman': {'xvfb': 'xorg-server-xvfb'}}


def comando_instalar(*paquetes, which=shutil.which) -> str:
    """The one command that installs these system packages on THIS distribution."""
    for gestor, orden in (('apt', 'sudo apt install'), ('dnf', 'sudo dnf install'), ('pacman', 'sudo pacman -S')):
        if which(gestor):
            return ' '.join([orden] + [_NOMBRES.get(gestor, {}).get(p, p) for p in paquetes])
    return ' '.join(['sudo apt install'] + list(paquetes))
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# What a program needs from the system. Everything else (home folders, other disks,
# /mnt with Windows' drives, sockets in /run) simply isn't there.
_SISTEMA = ('/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32', '/etc', '/opt', '/nix', '/sys',
            '/run/systemd/resolve', '/run/resolvconf', '/var/cache/fontconfig', '/var/lib/ca-certificates')
_PUERTO_PUENTE = 3128


# ─── What it may touch (pure) ─────────────────────────────────────────────────

def modo_de(agente: dict) -> str:
    m = (agente or {}).get('toca')
    return m if m in MODOS else 'maquina'


def aislado(agente: dict) -> bool:
    return modo_de(agente) != 'maquina'


def raices(agente: dict) -> Optional[list]:
    """The folders it may write (None = no limit). `carpeta_propia` and
    `rutas_proyectos` come resolved in `agentes.obtener`."""
    if not aislado(agente):
        return None
    out = [agente.get('carpeta_propia') or agente.get('carpeta') or agente.get('directorio') or '']
    if modo_de(agente) == 'proyectos':
        out += list(agente.get('rutas_proyectos') or [])
    return [r for i, r in enumerate(out) if r and r not in out[:i]]


def dentro(ruta: str, donde: list, base: str = '') -> bool:
    """Is `ruta` (relative to `base`) inside one of those folders? Follows symlinks:
    a link planted inside that points outside doesn't count as inside."""
    r = os.path.expanduser(str(ruta or ''))
    r = os.path.realpath(r if os.path.isabs(r) else os.path.join(base or '/', r))
    for d in donde or []:
        d = os.path.realpath(d)
        if r == d or r.startswith(d.rstrip('/') + '/'):
            return True
    return False


_RE_RUTA = re.compile(r'''(?:^|[\s=:'"(<>|;&])((?:~|\.\.|/)[^\s'"|;&<>()]*)''')


def fuera_de_lugar(nombre: str, entrada: dict, donde: Optional[list], base: str = '') -> str:
    """The first path outside `donde` that a tool names ('' = none). For a command
    it only reads the paths written in it: good against slips, not a sandbox."""
    if donde is None:
        return ''
    e = entrada if isinstance(entrada, dict) else {}
    if nombre == 'Bash':
        for r in _RE_RUTA.findall(str(e.get('command') or '')):
            if r.startswith(('/dev/', '/usr/', '/bin/', '/tmp/', '/etc/', '/opt/')) or r in ('/', '/tmp', '/dev/null'):
                continue
            if not dentro(r, donde, base):
                return r
        return ''
    for k in ('file_path', 'notebook_path', 'path'):
        if e.get(k) and not dentro(e[k], donde, base):
            return str(e[k])
    return ''


def ajustes_claude(agente: dict, puerto_red: int = 0) -> Optional[dict]:
    """The `--settings` of an isolated turn (None for «Toda mi máquina»). `ask: Bash`
    keeps Jarvis as the only one who decides: without it the person's own allow
    rules could skip the card on a machine where the sandbox can't run."""
    if not aislado(agente):
        return None
    red = {'allowedDomains': ['*'], 'deniedDomains': ['localhost', '*.localhost', '127.0.0.1', '0.0.0.0', '[::1]']}
    if puerto_red:
        red.update(httpProxyPort=int(puerto_red), socksProxyPort=int(puerto_red))
    return {
        'sandbox': {'enabled': True, 'autoAllowBashIfSandboxed': False, 'allowUnsandboxedCommands': False,
                    'network': red},
        'permissions': {'defaultMode': 'default', 'ask': ['Bash'],
                        'blockReadsOutsideWorkingDirectories': True, 'blockWritesOutsideWorkingDirectories': True},
    }


def argv_claude(agente: dict, puerto_red: int = 0) -> list:
    """Extra argv for `claude -p`. The person's own MCP servers would run outside
    the sandbox with their access: an isolated agent only gets Jarvis' bridge."""
    aj = ajustes_claude(agente, puerto_red)
    if aj is None:
        return []
    otras = [r for r in raices(agente) if os.path.realpath(r) != os.path.realpath(agente.get('directorio') or '')]
    return ['--settings', json.dumps(aj), '--strict-mcp-config'] + (['--add-dir', *otras] if otras else [])


# ─── Can this machine isolate? ────────────────────────────────────────────────
_estado: Optional[tuple] = None


def _probar_bwrap() -> str:
    """'' when bubblewrap really works here; else why (it can be installed and still
    be forbidden: Docker's default seccomp, Ubuntu's AppArmor rule)."""
    try:
        r = subprocess.run(['bwrap', '--ro-bind', '/', '/', '--unshare-user', '--unshare-pid', '--unshare-net',
                            '--dev', '/dev', '--proc', '/proc', 'true'],
                           capture_output=True, text=True, timeout=10)
        return '' if r.returncode == 0 else ((r.stderr or 'bwrap').strip().splitlines() or ['bwrap'])[-1][:200]
    except (OSError, subprocess.SubprocessError) as e:
        return str(e)[:200]


def estado_de(plataforma: str, which, probar) -> dict:
    """{ok, faltan, instalar, motivo} (testable: the caller passes the probes)."""
    if plataforma == 'darwin':
        return {'ok': True, 'faltan': [], 'instalar': None, 'motivo': ''}
    faltan = [n for n, b in (('bubblewrap', 'bwrap'), ('socat', 'socat')) if not which(b)]
    if faltan:
        return {'ok': False, 'faltan': faltan, 'instalar': comando_instalar('bubblewrap', 'socat', which=which), 'motivo': ''}
    motivo = probar()
    return {'ok': not motivo, 'faltan': [], 'instalar': None, 'motivo': motivo}


def estado(refrescar: bool = False) -> dict:
    """Cached for a minute (installing it is noticed without restarting)."""
    global _estado
    if refrescar or _estado is None or time.monotonic() - _estado[0] > 60:
        _estado = (time.monotonic(), estado_de(sys.platform, shutil.which, _probar_bwrap))
    return dict(_estado[1])


def disponible() -> bool:
    return bool(estado()['ok'])


# ─── The programs of its desktop ──────────────────────────────────────────────
# Only what a program needs to run: no token, no key, no agent socket.
_ENV_PASA = ('PATH', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'TERM', 'FONTCONFIG_PATH', 'XDG_DATA_DIRS')


def env_limpio(casa: str, extra: dict = None, base: dict = None) -> dict:
    """The environment of the computer's programs: HOME = the agent's folder."""
    base = os.environ if base is None else base
    e = {k: base[k] for k in _ENV_PASA if base.get(k)}
    e.setdefault('PATH', '/usr/local/bin:/usr/bin:/bin')
    e.setdefault('LANG', 'C.UTF-8')
    e.update(HOME=casa, SHELL='/bin/bash')
    e.update({k: v for k, v in (extra or {}).items() if v is not None})
    return e


def envolver(argv: list, escribe: list, lee: list = (), red: str = '', oculta: list = None, existe=os.path.exists,
             islink=os.path.islink, readlink=os.readlink, uid: int = None) -> list:
    """`argv` inside bubblewrap: system folders read-only, `escribe` writable, `lee`
    read-only, nothing else. `red` = '' keeps the network (the browser: its requests go
    through Playwright's guard); a unix socket path = no network but that proxy."""
    b = ['bwrap', '--die-with-parent', '--unshare-user', '--unshare-pid', '--unshare-uts']
    if (os.geteuid() if uid is None else uid) == 0:
        b += ['--uid', '1000', '--gid', '1000']     # Jarvis as root (a container): in there, nobody is root
    if red:
        b.append('--unshare-net')
    for d in _SISTEMA:
        if islink(d):
            b += ['--symlink', readlink(d), d]
        elif existe(d):
            b += ['--ro-bind', d, d]
    b += ['--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp', '--tmpfs', '/var/tmp']
    # Jarvis itself (its .env, its database) when it lives under a system folder (/opt/jarvis).
    for d in ([REPO, ruta_data()] if oculta is None else oculta):
        if existe(d) and any(os.path.realpath(d).startswith(s + '/') for s in _SISTEMA):
            b += ['--tmpfs', os.path.realpath(d)]
    for d in lee:
        if d and existe(d):
            b += ['--ro-bind', d, d]
    for d in escribe:
        if d:
            b += ['--bind', d, d]
    if escribe:
        b += ['--chdir', escribe[0]]
    if not red:
        return b + ['--', *argv]
    b += ['--bind', red, '/tmp/red.sock']
    # The namespace has its own loopback: socat listens there and carries it to the proxy.
    orden = (f'socat TCP-LISTEN:{_PUERTO_PUENTE},bind=127.0.0.1,fork,reuseaddr UNIX-CONNECT:/tmp/red.sock '
             f'2>/dev/null & exec {shlex.join(argv)}')
    return b + ['--', 'bash', '-c', orden]


def env_red() -> dict:
    """Variables that point curl, git, pip, npm… to the bridge inside the namespace."""
    p = f'http://127.0.0.1:{_PUERTO_PUENTE}'
    return {k: p for k in ('http_proxy', 'https_proxy', 'HTTP_PROXY', 'HTTPS_PROXY')} | \
        {'all_proxy': f'socks5h://127.0.0.1:{_PUERTO_PUENTE}', 'no_proxy': 'localhost,127.0.0.1', 'NO_PROXY': 'localhost,127.0.0.1'}
