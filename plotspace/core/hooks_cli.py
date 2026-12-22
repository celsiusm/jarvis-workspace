# plotspace/core/hooks_cli.py
"""Instalación de los hooks del CLI que alimentan la provenance del enjambre.

Gemelo de `terminals.asegurar_session_hook` (que instala el SessionStart), pero
para los dos eventos de herramientas:

  PostToolUse (Edit|Write|NotebookEdit) → registra la edición REAL en Jarvis.
  PreToolUse  (Edit|Write|NotebookEdit) → pregunta ANTES de escribir.
  PreToolUse  (Bash) → con otros agentes en el proyecto, frena el git que les
              toca los archivos a todos (stash, reset --hard, clean -f, cambiar
              de rama, rebase, add -A…). El comando se mira en el hook; al server
              se le pregunta quién más está solo si lo iba a frenar.

PreToolUse mira TODAS las escrituras, pero frena muy poco: la sobrescritura
total de un archivo que otro tocó recién, y las ediciones que borran o
renombran un símbolo de territorio ajeno. Editar otra zona del mismo archivo, o
llamar a la función de otro, pasan sin ruido — está medido que dos ediciones en
zonas distintas conviven perfecto, y frenarlas reintroduciría el 32% de tráfico
de permisos que este sistema vino a matar.

Costo: el hook agrega ~157 ms a cada escritura. Es el precio de que la colisión
no ocurra en vez de avisarla después. FUERA de Jarvis no cuesta nada: los
hooks se registran en el settings GLOBAL del usuario (~/.claude, ~/.qwen), así
que TODA sesión de Claude Code de la máquina los dispara; el comando arranca
con un test de shell puro (`[ -z "$JARVIS_TERMINAL_ID$TMUX" ]`) y sale en el
acto sin lanzar python cuando no corre en un pane de Jarvis (R3).

Reglas del instalador (aprendidas de romper cosas ajenas):
  · Idempotente: correrlo mil veces deja UNA entrada por evento.
  · Actualiza en vez de duplicar si cambió la ruta del script (repo movido).
  · No toca hooks ajenos del mismo evento (un linter del usuario sigue vivo).
  · Ante un settings.json ilegible NO escribe nada: se prefiere no instalar
    antes que borrarle la configuración al usuario.
"""
import json
import os
import re
import shlex
import tempfile
from typing import Optional

from plotspace.core.escritura import escribir_atomico

NOMBRE_SCRIPT = 'jarvis_ops_hook.py'

# Timeout corto y explícito: si Jarvis se cuelga, el agente sigue trabajando.
# (PreToolUse que expira = la herramienta procede; el CLI falla abierto.)
TIMEOUT_S = 5

# matcher None = evento que NO es de herramienta (no hay tool que matchear, y
# escribir un matcher inventado sería basura en el settings del usuario).
_EVENTOS = (
    ('PostToolUse', 'Edit|Write|NotebookEdit'),
    ('PreToolUse',  'Edit|Write|NotebookEdit|Bash'),
    ('UserPromptSubmit', None),
    # El agente terminó de responder: el hook avisa a Jarvis al instante y suena
    # la campanita (el heurístico de quietud del pane tardaba ~16 s).
    ('Stop', None),
)


def leer_settings(ruta: str) -> Optional[dict]:
    """The settings of a CLI: {} if there is no file yet, None if it can't be
    understood (a comma too many, half written by its owner). None = don't write: it
    is the person's configuration."""
    try:
        with open(ruta, encoding='utf-8') as f:
            data = json.load(f)
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def escribir_settings(ruta: str, data: dict) -> None:
    escribir_atomico(ruta, json.dumps(data, indent=2, ensure_ascii=False).encode('utf-8'))


def _es_nuestro(comando, marca: str = NOMBRE_SCRIPT) -> bool:
    return isinstance(comando, str) and marca in comando


def _sincronizar_evento(grupos: list, matcher: str, hook_cmd: str,
                        marca: str = NOMBRE_SCRIPT, timeout: int = TIMEOUT_S) -> bool:
    """Deja exactamente UNA entrada nuestra (con el comando y matcher actuales)
    en la lista de grupos de un evento. Devuelve True si hubo cambios.
    `marca` = what tells our command from the person's."""
    cambio = False
    encontrado = False
    for grupo in list(grupos):
        hooks = grupo.get('hooks') or []
        mios = [h for h in hooks if _es_nuestro(h.get('command'), marca)]
        if not mios:
            continue
        ajenos = [h for h in hooks if not _es_nuestro(h.get('command'), marca)]
        if ajenos:
            # Grupo mixto (el usuario metió el suyo al lado): sacamos el nuestro
            # de acá y lo dejamos en su propio grupo, sin tocar el ajeno.
            grupo['hooks'] = ajenos
            cambio = True
            continue
        if encontrado:
            grupos.remove(grupo)          # duplicado de una instalación previa
            cambio = True
            continue
        encontrado = True
        deseado = {'type': 'command', 'command': hook_cmd, 'timeout': timeout}
        if grupo.get('matcher') != matcher or mios[0] != deseado:
            if matcher is None:
                grupo.pop('matcher', None)
            else:
                grupo['matcher'] = matcher
            grupo['hooks'] = [deseado]
            cambio = True
    if not encontrado:
        nuevo = {'hooks': [{'type': 'command', 'command': hook_cmd,
                            'timeout': timeout}]}
        if matcher is not None:
            nuevo['matcher'] = matcher
        grupos.append(nuevo)
        cambio = True
    return cambio


def asegurar_hooks_provenance(settings_path: str, hook_cmd: str, eventos=None) -> bool:
    """Instala/actualiza los hooks en settings_path. True si escribió algo.

    `eventos` = tupla [(nombre_evento, matcher)]; default = _EVENTOS (Claude). Se
    parametriza para reusar el instalador con OTROS CLIs de contrato compatible
    (qwen: mismos nombres de evento, distintos nombres de tool en el matcher).

    Best-effort absoluto: cualquier error devuelve False sin tocar el archivo
    (nunca rompe el arranque del server ni la config del usuario)."""
    try:
        data = leer_settings(settings_path)
        if data is None:
            return False

        hooks = data.setdefault('hooks', {})
        if not isinstance(hooks, dict):
            return False
        cambio = False
        for evento, matcher in (eventos or _EVENTOS):
            grupos = hooks.setdefault(evento, [])
            if not isinstance(grupos, list):
                continue
            cambio |= _sincronizar_evento(grupos, matcher, hook_cmd)
        if not cambio:
            return False

        escribir_settings(settings_path, data)
        return True
    except Exception:
        return False


def comando_hook(raiz_repo: str, sistema: Optional[str] = None,
                 tolerante: bool = True) -> str:
    """Comando que se registra en el settings (ruta absoluta al script).

    `-S` (no cargar site-packages) ahorra ~27 ms por llamada, y el hook corre
    DOS veces por cada escritura de CADA agente. Es stdlib pura, así que no
    necesita site para nada — medido, no supuesto.

    El intérprete cambia por sistema: en Windows no existe `python3` (el
    lanzador oficial es `py`, y `python` es lo que instala el propio Python).
    Sin esto, el hook falla en silencio en cada escritura y el enjambre se
    queda SIN provenance justo en la plataforma nueva — nadie sabría quién
    tocó qué. La ruta va entre comillas: en Windows tiene espacios casi
    siempre (`C:\\Program Files\\...`, `C:\\Users\\Juan Pérez\\...`).

    `tolerante=False` = comando crudo, para CLIs que no documentan correr el
    hook con un shell (Antigravity); el resto usa el guard de `_tolerante`
    (sale sin python fuera de Jarvis o sin el script).
    """
    ruta = os.path.abspath(os.path.join(raiz_repo, 'scripts', NOMBRE_SCRIPT))
    if (sistema or os.name) == 'nt':
        return f'python -S "{ruta}"'
    if not tolerante:
        return 'python3 -S ' + ruta
    return _tolerante('python3 -S', ruta)


# Fuera de un pane de Jarvis no hay nada que hacer: ni JARVIS_TERMINAL_ID (lo
# pone cada pane, `-e` de la sesión tmux) ni $TMUX (el respaldo: el hook busca
# una sesión `jarvis_<id>`). Test de shell puro: sin fork de python.
GUARDIA_FUERA_DE_JARVIS = '[ -z "$JARVIS_TERMINAL_ID$TMUX" ]'


def _tolerante(interprete: str, ruta: str) -> str:
    """`[ fuera de Jarvis ] || test ! -f R || <interprete> R`.

    · Fuera de un pane de Jarvis sale con 0 sin lanzar python: el hook está en
      el settings GLOBAL y si no, cada sesión de Claude Code de la máquina
      pagaba un python3 por herramienta (R3).
    · Si el script no está, sale con 0. Sin esto, un script borrado hace que
      Python salga con código 2 ("can't open file"), y en UserPromptSubmit el
      código 2 BLOQUEA el prompt: el usuario no puede mandar ni un mensaje
      (2026-09-25, server arrancado una vez desde una copia en /tmp que
      después se borró).
    Si el script corre, su código de salida pasa intacto. Solo Unix: ahí el
    CLI corre el hook con `sh -c`."""
    q = shlex.quote(ruta)
    return f'{GUARDIA_FUERA_DE_JARVIS} || test ! -f {q} || {interprete} {q}'


def raiz_es_efimera(raiz_repo: str) -> bool:
    """True si la raíz vive bajo un directorio temporal (/tmp, /var/tmp o
    tempfile.gettempdir()). Desde ahí NO se instalan hooks en el settings del
    usuario: la copia se borra y el hook queda apuntando a la nada."""
    raiz = os.path.realpath(os.path.abspath(raiz_repo))
    bases = {'/tmp', '/var/tmp', tempfile.gettempdir()}
    for base in bases:
        base = os.path.realpath(base)
        if raiz == base or raiz.startswith(base.rstrip(os.sep) + os.sep):
            return True
    return False


# El SessionStart hook (captura el session-id vivo para --resume). Vive acá y
# no en main.py porque hasta el 2026-07-27 se armaba allá, aparte, con `python3`
# y SIN comillas: en Windows el CLI ejecuta el hook a través de un shell, y ahí
# las barras invertidas son escapes — `C:\Users\USER\…` llegaba como
# `C:UsersUSER…` y Python lo buscaba relativo al cwd. Dos formas de armar el
# mismo comando es la causa de fondo: se arregló una y la otra quedó rota.
SCRIPT_SESSION = 'jarvis_claude_hook.py'


def comando_session_hook(raiz_repo: str, sistema: Optional[str] = None) -> str:
    """Comando del SessionStart hook, con el mismo trato que el de provenance.

    Sin `-S`: este hook sí importa cosas fuera de la stdlib.
    """
    ruta = os.path.abspath(os.path.join(raiz_repo, 'scripts', SCRIPT_SESSION))
    if (sistema or os.name) == 'nt':
        return f'python "{ruta}"'
    return _tolerante('python3', ruta)


# ─── The Chat view of a terminal (core/conversacion) ─────────────────────────
# A hook name that the installed Claude Code doesn't know makes it open a «Settings
# Warning» screen at every start, so each one is installed from the version that has it,
# and taken out if the version is older.
SCRIPT_PERMISO = 'jarvis_permiso_hook.py'
# `data/vivo/<terminal>` exists only while a Chat of that terminal is open: the rest of
# the time these hooks are two shell tests.
MARCA_CHAT = '/vivo/$JARVIS_TERMINAL_ID'
_SOLO_CON_CHAT = f'[ -z "$JARVIS_TERMINAL_ID" ] || [ ! -e "$JARVIS_DATA_DIR{MARCA_CHAT}" ]'
VERSION_PERMISO = (2, 0, 45)
VERSION_TEXTO_VIVO = (2, 1, 152)
UN_DIA_S = 86_400              # the person may take a while to answer


def version_de(salida) -> Optional[tuple]:
    """(2, 1, 355) from «2.1.355 (Claude Code)». Pure."""
    m = re.search(r'\b(\d+)\.(\d+)\.(\d+)\b', salida or '')
    return tuple(int(x) for x in m.groups()) if m else None


def eventos_chat(raiz_repo: str, version: tuple) -> dict:
    """{event: (command, timeout) or None when that version doesn't have it}. Pure."""
    q = shlex.quote(os.path.abspath(os.path.join(raiz_repo, 'scripts', SCRIPT_PERMISO)))
    return {
        'PermissionRequest': (f'{_SOLO_CON_CHAT} || test ! -f {q} || python3 -S {q}', UN_DIA_S)
        if version >= VERSION_PERMISO else None,
        'MessageDisplay': (f'{_SOLO_CON_CHAT} || {{ cat; echo; }} >> "$JARVIS_DATA_DIR{MARCA_CHAT}"', TIMEOUT_S)
        if version >= VERSION_TEXTO_VIVO else None,
    }


def asegurar_hooks_chat(settings_path: str, raiz_repo: str, version: Optional[tuple]) -> bool:
    """Installs, updates or takes out the Chat's hooks. True if it wrote. Unknown version
    = nothing is touched."""
    if not version:
        return False
    try:
        data = leer_settings(settings_path)
        if data is None or not isinstance(data.setdefault('hooks', {}), dict):
            return False
        hooks, cambio = data['hooks'], False
        for evento, que in eventos_chat(raiz_repo, version).items():
            grupos = hooks.get(evento, [])
            if not isinstance(grupos, list):
                continue
            if que:
                cambio |= _sincronizar_evento(hooks.setdefault(evento, grupos), None, que[0], MARCA_CHAT, que[1])
                continue
            quedan = []
            for g in grupos:
                h = [x for x in g.get('hooks') or [] if not _es_nuestro(x.get('command'), MARCA_CHAT)]
                cambio |= len(h) != len(g.get('hooks') or [])
                if h:
                    quedan.append({**g, 'hooks': h})
            if quedan:
                hooks[evento] = quedan
            elif evento in hooks:
                hooks.pop(evento)
        if cambio:
            escribir_settings(settings_path, data)
        return cambio
    except Exception:
        return False
