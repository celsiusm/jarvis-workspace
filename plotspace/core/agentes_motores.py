"""JARVIS — Agents: the ENGINES an agent can run on.

Each agent chooses its engine and its model:
  · claude    `claude -p --resume … --output-format stream-json` (the Claude subscription)
  · opencode  `opencode run --format json --session … -m <proveedor/modelo>`: any OpenCode model — the free
    ones of OpenCode Zen, OpenRouter, DeepSeek, Gemini, local ones (Ollama, LM Studio) and what the person has
    set up.

So an agent with a cheap model can lead stronger ones (`pedir_a_agente`).

Checked against OpenCode 1.19:
  · `run --format json` writes one line per event: {type, timestamp, sessionID, part}: `text` (part.text, a
    whole block), `tool_use` (part.tool, part.callID, part.state = {status: completed|error, input,
    output|error, time}), `step_start`, `step_finish`, `reasoning` and `error` (error.data.message). There is no
    final event: the turn ends when the process ends.
  · the message goes in by stdin; the config, inline in OPENCODE_CONFIG_CONTENT (mcp local = {type: local,
    command: [...], environment}, plugin = [file://…], instructions = [files], permission).
  · in `run`, an «ask» permission is REJECTED on its own unless `--auto`: so it runs with `--auto` and Jarvis'
    plugin decides (`agentes_opencode_plugin.js`, `tool.execute.before` → the same question in the chat as
    Claude's).

Pure layer (no I/O): argv, env, config, tool names and `LectorOpenCode`.
"""
import json
import os
import re
import shutil
import subprocess
import time

from plotspace.core import agentes_flujo as F
from plotspace.core import proveedores as PV

MOTORES = ('claude', 'opencode')
NOMBRES = {'claude': 'Claude Code', 'opencode': 'OpenCode'}
MODELOS_CLAUDE = [
    {'id': 'opus', 'nombre': 'Opus', 'nota': 'El más capaz'},
    {'id': 'sonnet', 'nombre': 'Sonnet', 'nota': 'Rápido y capaz'},
    {'id': 'haiku', 'nombre': 'Haiku', 'nota': 'El más rápido'},
]
# OpenCode's model is «proveedor/modelo» (or empty = its default).
_RE_MODELO = re.compile(r'[A-Za-z0-9._\-\[\]:@+]{1,80}(?:/[A-Za-z0-9._\-\[\]:@+/]{1,120})?')


def binario(cli: str) -> str:
    """Each engine's executable (tests and QA swap it for a fake one)."""
    if cli == 'opencode':
        return os.environ.get('JARVIS_AGENTES_OPENCODE') or 'opencode'
    return os.environ.get('JARVIS_AGENTES_CLAUDE') or 'claude'


def instalado(cli: str) -> bool:
    return bool(shutil.which(binario(cli)))


_ayudas: dict = {}              # (ruta, mtime) -> texto de `--help`


def soporta(binario_: str, opcion: str) -> bool:
    """Does the installed CLI know `opcion`? Reads its `--help` once per version (path + mtime): an old CLI
    REFUSES to start with an option it doesn't know, so new ones are passed only if they exist."""
    ruta = shutil.which(binario_)
    if not ruta:
        return False
    try:
        clave = (ruta, os.path.getmtime(ruta))
    except OSError:
        return False
    if clave not in _ayudas:
        try:
            p = subprocess.run([ruta, '--help'], stdin=subprocess.DEVNULL, capture_output=True,
                               text=True, timeout=20)
            _ayudas[clave] = (p.stdout or '') + '\n' + (p.stderr or '')
        except (OSError, subprocess.SubprocessError):
            _ayudas[clave] = ''
    return re.search(r'(^|\s)' + re.escape(opcion) + r'(?=[\s=,]|$)', _ayudas[clave], re.M) is not None


def modelo_valido(cli: str, modelo: str) -> bool:
    if cli == 'opencode' and modelo == '':
        return True
    return bool(_RE_MODELO.fullmatch(modelo or ''))


def modelo_por_defecto(cli: str) -> str:
    return 'sonnet' if cli == 'claude' else ''


def es_gratis(modelo: str) -> bool:
    """OpenCode marks its free models with «free» in the id (…-flash-free, …:free)."""
    m = str(modelo or '').lower()
    return bool(re.search(r'(^|[-:/_.])free($|[-:/_.])', m))


def nombre_modelo(modelo: str) -> str:
    """'opencode/deepseek-v4.1-flash-free' → 'deepseek-v4.1-flash-free' (for the UI)."""
    m = str(modelo or '')
    return m.split('/', 1)[1] if '/' in m else m


def modelos_de_texto(salida: str) -> list:
    """Output of `opencode models` (one «proveedor/modelo» per line) → list for the UI, the free ones first."""
    vistos, out = set(), []
    for linea in (salida or '').splitlines():
        m = linea.strip()
        if not m or ' ' in m or '/' not in m or m in vistos or not _RE_MODELO.fullmatch(m):
            continue
        vistos.add(m)
        out.append({'id': m, 'nombre': nombre_modelo(m), 'proveedor': m.split('/', 1)[0], 'gratis': es_gratis(m)})
    return sorted(out, key=lambda x: (not x['gratis'], x['proveedor'] != 'opencode', x['id']))


_cache_modelos: dict = {}
PV.al_cambiar(_cache_modelos.clear)


def env_listado(base=None) -> dict:
    """The environment OpenCode lists (and runs) with: Jarvis' without the paid Anthropic API, plus the keys
    and local providers the person connected."""
    env = dict(os.environ if base is None else base)
    for k in PV._ENV_IGNORADAS:
        env.pop(k, None)
    env.update(PV.env_turno())
    prov = PV.config_turno()
    if prov:
        env['OPENCODE_CONFIG_CONTENT'] = json.dumps({'provider': prov}, ensure_ascii=False)
    env['OPENCODE_DISABLE_AUTOUPDATE'] = '1'
    return env


# `opencode models` takes seconds, and the FIRST time on a machine it installs its plugins' dependencies (more
# than a minute): it runs in its own thread with a long limit (cutting it short left it cold forever), and
# whoever asks waits only ESPERA_LISTADO_S; if it didn't arrive they get the error 'cargando' and ask again.
VALE_LISTADO_S = 600  # a good list lasts 10 min (or until the connection changes)
VALE_ERROR_S = 60  # an error is retried after a minute, not 10
ESPERA_LISTADO_S = 8.0
TOPE_LISTADO_S = 240
_listando: dict = {}  # cli -> threading.Thread that is listing


def _listar(cli: str, huella: str) -> None:
    try:
        p = subprocess.run([binario(cli), 'models'], capture_output=True, text=True,
                           timeout=TOPE_LISTADO_S, env=env_listado())
        lista = modelos_de_texto(p.stdout)
        r = {'modelos': lista, 'error': None if lista else ((p.stderr or p.stdout or '').strip()[:200] or 'sin modelos')}
    except subprocess.TimeoutExpired:
        r = {'modelos': [], 'error': 'timeout'}
    except OSError as e:
        r = {'modelos': [], 'error': str(e)[:200]}
    _cache_modelos[cli] = (time.time(), r, huella)


def modelos(cli: str, refrescar: bool = False, esperar: float = None) -> dict:
    """{'modelos': [...], 'error': str|None}. OpenCode checks its catalogue with the connected companies (it
    can take a while): cached 10 min (an error, 1 min) or until the connection changes. If the list doesn't
    arrive in `esperar` s, error 'cargando' (it goes on in its thread and the next call finds it)."""
    import threading
    if cli == 'claude':
        return {'modelos': [dict(m, gratis=False) for m in MODELOS_CLAUDE], 'error': None}
    huella = PV.huella()
    c = _cache_modelos.get(cli)
    if c and not refrescar and c[2] == huella and \
            time.time() - c[0] < (VALE_ERROR_S if c[1].get('error') else VALE_LISTADO_S):
        return c[1]
    if not instalado(cli):
        r = {'modelos': [], 'error': 'no_instalado'}
        _cache_modelos[cli] = (time.time(), r, huella)
        return r
    pedido = time.time()
    hilo = _listando.get(cli)
    if not hilo or not hilo.is_alive():
        hilo = threading.Thread(target=_listar, args=(cli, huella), name=f'modelos-{cli}', daemon=True)
        _listando[cli] = hilo
        hilo.start()
        pedido = 0  # this thread is new: its result is good even with `refrescar`
    hilo.join(ESPERA_LISTADO_S if esperar is None else esperar)
    c = _cache_modelos.get(cli)
    if c and c[2] == huella and c[0] >= pedido:
        return c[1]
    return {'modelos': [], 'error': 'cargando'}


def _orden_proveedor(pid: str) -> tuple:
    ids = [p['id'] for p in PV.CATALOGO]
    return (ids.index(pid) if pid in ids else len(ids), pid)


def modelos_agrupados(refrescar: bool = False) -> dict:
    """The models the person CAN use, by company: their Claude subscription (Claude Code engine) and all
    that OpenCode sees with what is connected (free ones first). Each group says which engine runs it
    (`cli`)."""
    grupos = []
    if instalado('claude'):
        grupos.append({'id': 'claude', 'nombre': 'Claude', 'via': 'suscripcion', 'cli': 'claude',
                       'modelos': [dict(m, gratis=False) for m in MODELOS_CLAUDE]})
    oc = modelos('opencode', refrescar)
    por = {}
    for m in oc.get('modelos') or []:
        por.setdefault(m['proveedor'], []).append(m)
    nombres = {p['id']: p['nombre'] for p in PV.CATALOGO}
    guardado = PV.leer()
    for pid in sorted(por, key=_orden_proveedor):
        lista = sorted(por[pid], key=lambda m: (not m['gratis'], m['id']))
        cat = PV.POR_ID.get(pid) or {}
        # what isn't in the catalogue nor connected by Jarvis comes from OpenCode's own config or
        # environment
        via = 'gratis' if pid == 'opencode' else (cat.get('tipo') or ('compatible' if pid in guardado else 'opencode'))
        grupos.append({'id': pid, 'nombre': nombres.get(pid) or (guardado.get(pid) or {}).get('nombre') or pid,
                       'via': via, 'cli': 'opencode', 'modelos': lista})
    return {'grupos': grupos, 'error': oc.get('error'), 'opencode': instalado('opencode')}


# ─── OpenCode: tools → the usual names ────────────────────────────────────────
# The chat, the permission categories and the steps speak in Claude's names (Bash, Edit, Read,
# mcp__jarvis__…): OpenCode's are translated here.
_OC_NOMBRES = {
    'bash': 'Bash', 'read': 'Read', 'write': 'Write', 'edit': 'Edit', 'patch': 'Edit',
    'multiedit': 'MultiEdit', 'apply_patch': 'Edit', 'glob': 'Glob', 'grep': 'Grep',
    'list': 'LS', 'ls': 'LS', 'webfetch': 'WebFetch', 'websearch': 'WebSearch',
    'todowrite': 'TodoWrite', 'todoread': 'TodoWrite', 'task': 'Task',
}
_OC_CLAVES = {'filePath': 'file_path', 'oldString': 'old_string', 'newString': 'new_string',
              'notebookPath': 'notebook_path'}


def herramienta_opencode(tool: str) -> str:
    t = str(tool or '')
    if t.startswith('jarvis_'):
        return F.PREFIJO_MCP + t[len('jarvis_'):]
    return _OC_NOMBRES.get(t, t)


def entrada_opencode(args) -> dict:
    a = args if isinstance(args, dict) else {}
    return {_OC_CLAVES.get(k, k): v for k, v in a.items()}


# ─── argv / env / config ──────────────────────────────────────────────────────

def argv_opencode(agente: dict, binario_: str = 'opencode', directorio: str = '') -> list:
    """OpenCode does NOT use the process' cwd as its folder (it inherits PWD): without `--dir` it ran the
    commands in the folder Jarvis was started from."""
    argv = [binario_, 'run', '--format', 'json', '--auto']
    if directorio:
        argv += ['--dir', directorio]
    if agente.get('modelo'):
        argv += ['-m', agente['modelo']]
    if agente.get('sesion'):
        argv += ['--session', agente['sesion']]
    return argv


def config_opencode(mcp_cmd: list, mcp_env: dict, plugin: str, instrucciones: str, proveedores: dict = None,
                    donde: list = None) -> dict:
    """The turn's inline config: Jarvis' MCP bridge, the permission plugin, the agent's instructions and the
    local/compatible providers that are connected. OpenCode no longer asks on its own (the plugin does, in
    the chat). `donde` = the folders of a confined agent: with `external_directory` OpenCode refuses the
    outside paths its tools name (checked with 1.19.6). It isn't a sandbox: that is why its commands ask too
    (agentes.Motor.permiso)."""
    cfg = {
        '$schema': 'https://opencode.ai/config.json',
        'mcp': {'jarvis': {'type': 'local', 'command': list(mcp_cmd), 'environment': dict(mcp_env), 'enabled': True}},
        'plugin': [f'file://{plugin}'],
        'instructions': [instrucciones],
        'permission': {'edit': 'allow', 'bash': 'allow', 'webfetch': 'allow'},
        # The plugin asks for permission straight by HTTP (/mcp/llamar): as a tool of the model it
        # only served to invent loose approvals.
        'tools': {'jarvis_permiso': False},
    }
    if donde is not None:
        cfg['permission']['external_directory'] = {'*': 'deny', **{f'{d.rstrip("/")}/*': 'allow' for d in donde}}
    if proveedores:
        cfg['provider'] = dict(proveedores)
    return cfg


# ─── A short question (the «solo si importa» filter) ──────────────────────────
# One line, WITHOUT tools, MCP, a session to resume or the person's plugins and CLAUDE.md: deciding whether a
# mail or a change of a page matters doesn't need a whole turn. Claude goes with a small model.
MODELO_TRIAJE_CLAUDE = 'haiku'


def argv_breve_claude(binario_: str, sistema: str, modelo: str = MODELO_TRIAJE_CLAUDE) -> list:
    """The same recipe as Jarvis' chat (core/orq_cli): --safe-mode (no plugins, MCPs, hooks or CLAUDE.md)
    and --tools '' (no tools)."""
    return [binario_, '-p', '--model', modelo, '--safe-mode', '--verbose', '--output-format', 'stream-json',
            '--system-prompt', sistema, '--tools', '']


def argv_breve_opencode(agente: dict, binario_: str = 'opencode', directorio: str = '') -> list:
    """With the agent's model, without `--session` or `--auto` (there is nothing to approve)."""
    argv = [binario_, 'run', '--format', 'json']
    if directorio:
        argv += ['--dir', directorio]
    if agente.get('modelo'):
        argv += ['-m', agente['modelo']]
    return argv


def config_breve_opencode(instrucciones: str, proveedores: dict = None) -> dict:
    """Without Jarvis' MCP or the plugin, and with ALL tools off."""
    cfg = {
        '$schema': 'https://opencode.ai/config.json',
        'instructions': [instrucciones],
        'tools': {'*': False},
        'permission': {'edit': 'deny', 'bash': 'deny', 'webfetch': 'deny'},
    }
    if proveedores:
        cfg['provider'] = dict(proveedores)
    return cfg


def env_opencode(base: dict, config: dict, mcp_env: dict, directorio: str = '') -> dict:
    env = dict(base)
    if directorio:
        env['PWD'] = directorio
    env.update(mcp_env)                       # el plugin lee JARVIS_URL / _AGENTE_ID / _AGENTE_TOKEN
    env.update(PV.env_turno())  # the keys the person connected (Anthropic, OpenAI…)
    env['OPENCODE_CONFIG_CONTENT'] = json.dumps(config, ensure_ascii=False)
    env['OPENCODE_DISABLE_AUTOUPDATE'] = '1'
    return env


# ─── Lector de `opencode run --format json` ──────────────────────────────────

class LectorOpenCode:
    """Turns OpenCode's lines into the chat's usual events (the same ones `agentes_flujo.eventos` gets from
    Claude). It keeps state: the session is announced once, the text piles up and, as OpenCode sends no
    «result», `cerrar()` builds the end from the exit code."""

    def __init__(self):
        self.sesion = ''
        self.textos: list = []
        self.error = ''

    def eventos(self, linea: str) -> list:
        linea = (linea or '').strip()
        if not linea or linea[0] != '{':
            return []
        try:
            d = json.loads(linea)
        except ValueError:
            return []
        out = []
        sid = d.get('sessionID') or ''
        if sid and not self.sesion:
            self.sesion = sid
            out.append({'t': 'sesion', 'id': sid})
        t = d.get('type')
        part = d.get('part') or {}
        if t == 'text':
            txt = str(part.get('text') or '').strip()
            if txt:
                self.textos.append(txt)
                out.append({'t': 'texto', 'texto': txt})
        elif t == 'tool_use':
            state = part.get('state') or {}
            nombre = herramienta_opencode(part.get('tool'))
            entrada = entrada_opencode(state.get('input'))
            p = F.paso_de(nombre, entrada)
            cid = part.get('callID') or part.get('id') or ''
            out.append({'t': 'paso', 'id': cid, 'herramienta': F.herramienta_corta(nombre),
                        'categoria': F.categoria(nombre), **p})
            ok = state.get('status') == 'completed'
            res = state.get('output') if ok else (state.get('error') or state.get('output'))
            if isinstance(res, (dict, list)):
                res = json.dumps(res, ensure_ascii=False)
            out.append({'t': 'paso_fin', 'id': cid, 'ok': ok, 'resumen': F._corto(res, 400)})
        elif t == 'error':
            err = d.get('error') or {}
            msg = ((err.get('data') or {}).get('message') if isinstance(err, dict) else None) \
                or (err.get('name') if isinstance(err, dict) else None) or str(err)
            self.error = str(msg)[:400]
        return out

    def cerrar(self, codigo: int) -> dict:
        ok = codigo == 0 and not self.error
        texto = '\n\n'.join(self.textos) if ok else (self.error or 'OpenCode terminó con error.')
        return {'t': 'fin', 'ok': ok, 'texto': texto, 'sesion': self.sesion, 'turnos': 0,
                'subtipo': 'success' if ok else 'error', 'ms': 0}


class LectorClaude:
    """Claude's has no state (its stream already brings the `result`)."""

    def eventos(self, linea: str) -> list:
        return list(F.eventos(linea))

    def cerrar(self, codigo: int):
        return None


def lector(cli: str):
    return LectorOpenCode() if cli == 'opencode' else LectorClaude()

