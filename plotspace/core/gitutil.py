"""git corrido por el motor: nunca interactivo.

POR QUÉ EXISTE
==============
El motor llama a git desde pollers de fondo (`fe_watch` hace `git push` con
AUTO_PUSH, el updater compara commits, el enjambre lee historial). Ninguno de
esos caminos tiene un usuario mirando.

Ante la falta de credenciales, git NO falla: pregunta. Y en Windows el Git
Credential Manager pregunta con una VENTANA. El 2026-07-27 abrir la app plantaba
un diálogo «Connect to GitHub — Sign in» que nadie había pedido, disparado por
el auto-push contra un repo privado por HTTPS.

Además de molesto, cuelga: `subprocess.run(..., timeout=120)` con un git
esperando input son dos minutos de proceso trabado por intento.

La regla es simple: **si faltan credenciales, que falle y se loguee.** Quien
tenga que autenticarse lo hace en su terminal, a mano, una vez.
"""
import os
import subprocess
import time
from typing import Dict, Optional, Tuple

# Las tres puertas por las que git pide credenciales, todas cerradas:
#   GIT_TERMINAL_PROMPT  el prompt de texto en la terminal
#   GCM_INTERACTIVE      la GUI del Git Credential Manager (Windows)
#   *_ASKPASS            el programa gráfico al que git delega el pedido
_NO_INTERACTIVO = {
    'GIT_TERMINAL_PROMPT': '0',
    'GCM_INTERACTIVE': 'never',
    'GIT_ASKPASS': '',
    'SSH_ASKPASS': '',
}


def entorno_no_interactivo(base: Optional[Dict[str, str]] = None) -> Dict[str, str]:
    """El entorno del proceso + las guardas anti-prompt.

    Es una COPIA: mutar `os.environ` le cambiaría el entorno a todo el proceso,
    incluidas las terminales de los agentes. Y se parte del entorno real, no de
    uno vacío — sin PATH ni HOME, git no se encuentra ni a sí mismo, y las
    credenciales que SÍ están configuradas dejarían de verse.
    """
    env = dict(os.environ if base is None else base)
    env.update(_NO_INTERACTIVO)
    return env


# ─── The repository a project belongs to ─────────────────────────────────────
#
# A project is not always the root of its repository: it can be one folder of a
# monorepo. `ubicar` is the one place that decides which repository is the
# project's, so nobody runs `git init` inside someone else's.

_UBICAR_TTL_S = 10.0
_ubicados: dict = {}       # path → (monotonic, answer)


def _salida(cwd: str, *args: str) -> Tuple[int, str, str]:
    env = entorno_no_interactivo()
    env['LC_ALL'] = 'C'
    for k in ('GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX'):
        env.pop(k, None)
    try:
        r = subprocess.run(['git', '--no-optional-locks', *args], cwd=cwd, env=env, timeout=5,
                           stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        return r.returncode, r.stdout.decode('utf-8', 'surrogateescape'), r.stderr.decode('utf-8', 'replace')
    except (OSError, subprocess.TimeoutExpired) as e:
        return -1, '', str(e)


def ubicar(ruta: str) -> Optional[Tuple[str, str]]:
    """(root folder of the repository, prefix of the project inside it), or None
    when no repository holds the project.

    ('/x/app', '') = the project is the root (a clone, a linked worktree or a
    submodule: there `.git` is a file). ('/x/mono', 'packages/web/') = it is a
    folder of a bigger one. A repository above that ignores the folder, or the
    one some people keep in their home for their settings, is not the project's."""
    if not ruta:
        return None
    if os.path.exists(os.path.join(ruta, '.git')):
        return ruta, ''
    ahora = time.monotonic()
    hit = _ubicados.get(ruta)
    if hit and ahora - hit[0] < _UBICAR_TTL_S:
        return hit[1]
    res = _buscar_arriba(ruta)
    if len(_ubicados) > 500:
        _ubicados.clear()
    _ubicados[ruta] = (ahora, res)
    return res


def _buscar_arriba(ruta: str) -> Optional[Tuple[str, str]]:
    rc, out, _ = _salida(ruta, 'rev-parse', '--show-toplevel', '--show-prefix')
    raiz, _, pre = out.rstrip('\n').partition('\n')
    if rc != 0 or not raiz:
        return None
    if not pre:
        return ruta, ''
    if _salida(raiz, 'ls-tree', 'HEAD', '--', pre.rstrip('/'))[1].strip():
        return raiz, pre
    ignorada = _salida(raiz, 'check-ignore', '-q', '--', pre.rstrip('/'))[0] == 0
    if ignorada or os.path.realpath(raiz) == os.path.realpath(os.path.expanduser('~')):
        return None
    return raiz, pre


def git_ilegible(ruta: str) -> bool:
    """git can't say whether `ruta` is in a repository (another user owns it, git
    is missing or hung): not the same as «there is none»."""
    rc, _, err = _salida(ruta, 'rev-parse', '--git-dir')
    return rc != 0 and 'not a git repository' not in err


def olvidar_ubicacion(ruta: Optional[str] = None) -> None:
    if ruta is None:
        _ubicados.clear()
    else:
        _ubicados.pop(ruta, None)
