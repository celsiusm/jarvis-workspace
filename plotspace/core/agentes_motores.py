"""JARVIS — Agentes: los MOTORES que pueden mover a un agente.

Un agente no está atado a Claude: cada uno elige su motor y su modelo.
  · claude    `claude -p --resume … --output-format stream-json` (la suscripción de Claude)
  · opencode  `opencode run --format json --session … -m <proveedor/modelo>` — cualquier
              modelo de OpenCode: los GRATIS de OpenCode Zen (DeepSeek Flash, …), OpenRouter,
              DeepSeek, Gemini, modelos locales (Ollama/LM Studio) y lo que la persona
              tenga configurado.

Así un agente con un modelo barato/gratis puede ORQUESTAR a otros más fuertes
(`pedir_a_agente`), y cada uno corre con lo que mejor le sirve.

Lo de OpenCode está verificado contra el CLI 1.19 (su código embebido):
  · `run --format json` escribe una línea por evento: {type, timestamp, sessionID, part}
    — `text` (part.text, bloque completo), `tool_use` (part.tool, part.callID,
    part.state = {status: completed|error, input, output|error, time}), `step_start`,
    `step_finish`, `reasoning` y `error` (error.data.message). No hay evento final:
    el turno termina cuando termina el proceso.
  · el mensaje entra por stdin; la config va inline en OPENCODE_CONFIG_CONTENT
    (mcp local = {type: local, command: [...], environment}, plugin = [file://…],
    instructions = [archivos], permission).
  · en `run`, un permiso «ask» se RECHAZA solo salvo con `--auto`: por eso se lanza
    con `--auto` y el que decide es el plugin de Jarvis (`agentes_opencode_plugin.js`,
    `tool.execute.before` → la misma tarjeta «Permitir / Denegar» que los de Claude).

Capa pura (sin E/S): argv, env, config, normalizar herramientas y `LectorOpenCode`.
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
# El modelo de OpenCode es «proveedor/modelo» (o vacío = el predeterminado de OpenCode).
_RE_MODELO = re.compile(r'[A-Za-z0-9._\-\[\]:@+]{1,80}(?:/[A-Za-z0-9._\-\[\]:@+/]{1,120})?')


def binario(cli: str) -> str:
    """El ejecutable de cada motor (los tests/QA lo cambian por uno falso)."""
    if cli == 'opencode':
        return os.environ.get('JARVIS_AGENTES_OPENCODE') or 'opencode'
    return os.environ.get('JARVIS_AGENTES_CLAUDE') or 'claude'


def instalado(cli: str) -> bool:
    return bool(shutil.which(binario(cli)))


_ayudas: dict = {}              # (ruta, mtime) -> texto de `--help`


def soporta(binario_: str, opcion: str) -> bool:
    """¿El CLI instalado entiende `opcion`? Lee su `--help` una vez por versión
    (ruta + mtime del ejecutable): un CLI viejo se NIEGA a arrancar con una opción
    que no conoce, así que lo nuevo se pasa sólo si está."""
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
    """OpenCode marca sus modelos gratis con «free» en el id (…-flash-free, …:free)."""
    m = str(modelo or '').lower()
    return bool(re.search(r'(^|[-:/_.])free($|[-:/_.])', m))


def nombre_modelo(modelo: str) -> str:
    """'opencode/deepseek-v4.1-flash-free' → 'deepseek-v4.1-flash-free' (para la UI)."""
    m = str(modelo or '')
    return m.split('/', 1)[1] if '/' in m else m


def modelos_de_texto(salida: str) -> list:
    """Salida de `opencode models` (un «proveedor/modelo» por línea) → lista para la UI,
    los gratis primero."""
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
    """El entorno con el que OpenCode lista (y corre): el de Jarvis sin la API paga de
    Anthropic, más las claves y los proveedores locales que la persona conectó."""
    env = dict(os.environ if base is None else base)
    for k in PV._ENV_IGNORADAS:
        env.pop(k, None)
    env.update(PV.env_turno())
    prov = PV.config_turno()
    if prov:
        env['OPENCODE_CONFIG_CONTENT'] = json.dumps({'provider': prov}, ensure_ascii=False)
    env['OPENCODE_DISABLE_AUTOUPDATE'] = '1'
    return env


# `opencode models` tarda unos segundos y la PRIMERA vez en una máquina instala las
# dependencias de sus plugins (más de un minuto): corre en un hilo propio con tope
# largo — cortarlo a los 40 s la dejaba fría para siempre — y quien pide la lista
# espera sólo ESPERA_LISTADO_S; si no llegó, recibe error 'cargando' y vuelve a pedir.
VALE_LISTADO_S = 600            # una lista buena vale 10 min (o hasta que cambie la conexión)
VALE_ERROR_S = 60               # un error se reintenta al minuto, no a los 10
ESPERA_LISTADO_S = 8.0
TOPE_LISTADO_S = 240
_listando: dict = {}            # cli -> threading.Thread que está listando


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
    """{'modelos': [...], 'error': str|None}. OpenCode consulta su catálogo con las
    compañías conectadas (puede tardar): se cachea 10 min (un error, 1 min) o hasta
    que cambie la conexión. Si la lista no llega en `esperar` s, error 'cargando'
    (el listado sigue en su hilo y la próxima llamada la encuentra)."""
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
        pedido = 0                     # este hilo es nuevo: su resultado sirve aunque `refrescar`
    hilo.join(ESPERA_LISTADO_S if esperar is None else esperar)
    c = _cache_modelos.get(cli)
    if c and c[2] == huella and c[0] >= pedido:
        return c[1]
    return {'modelos': [], 'error': 'cargando'}


def _orden_proveedor(pid: str) -> tuple:
    ids = [p['id'] for p in PV.CATALOGO]
    return (ids.index(pid) if pid in ids else len(ids), pid)


def modelos_agrupados(refrescar: bool = False) -> dict:
    """Los modelos que la persona PUEDE usar, por compañía: su suscripción de Claude
    (motor Claude Code) y todo lo que OpenCode ve con lo conectado (los gratis primero).
    Cada grupo dice con qué motor corre (`cli`)."""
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
        # lo que no está en el catálogo ni lo conectó Jarvis lo trae la config/entorno de OpenCode
        via = 'gratis' if pid == 'opencode' else (cat.get('tipo') or ('compatible' if pid in guardado else 'opencode'))
        grupos.append({'id': pid, 'nombre': nombres.get(pid) or (guardado.get(pid) or {}).get('nombre') or pid,
                       'via': via, 'cli': 'opencode', 'modelos': lista})
    return {'grupos': grupos, 'error': oc.get('error'), 'opencode': instalado('opencode')}


# ─── OpenCode: herramientas → los nombres de siempre ──────────────────────────
# El chat, las categorías de permiso y los pasos hablan en «nombres de Claude»
# (Bash, Edit, Read, mcp__jarvis__…): así se traduce lo de OpenCode.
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
    """OpenCode NO usa el cwd del proceso para su carpeta de trabajo (hereda PWD):
    sin `--dir` corría los comandos en la carpeta desde la que se lanzó Jarvis."""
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
    """La config inline del turno: el puente MCP de Jarvis, el plugin de permisos,
    las instrucciones del agente y los proveedores locales/compatibles conectados.
    OpenCode ya no pregunta nada por su cuenta (el plugin lo hace con las tarjetas de Jarvis).
    `donde` = las carpetas de un agente encerrado: con `external_directory` OpenCode niega
    las rutas de afuera que nombran sus herramientas (verificado con 1.19.6). No es un
    sandbox: por eso sus comandos además preguntan (agentes.Motor.permiso)."""
    cfg = {
        '$schema': 'https://opencode.ai/config.json',
        'mcp': {'jarvis': {'type': 'local', 'command': list(mcp_cmd), 'environment': dict(mcp_env), 'enabled': True}},
        'plugin': [f'file://{plugin}'],
        'instructions': [instrucciones],
        'permission': {'edit': 'allow', 'bash': 'allow', 'webfetch': 'allow'},
        # El permiso lo pide el plugin directo por HTTP (/mcp/llamar): como herramienta del
        # modelo sólo servía para que inventara tarjetas de aprobación sueltas.
        'tools': {'jarvis_permiso': False},
    }
    if donde is not None:
        cfg['permission']['external_directory'] = {'*': 'deny', **{f'{d.rstrip("/")}/*': 'allow' for d in donde}}
    if proveedores:
        cfg['provider'] = dict(proveedores)
    return cfg


# ─── Consulta breve (el filtro «solo si importa») ─────────────────────────────
# Una pregunta de una línea, SIN herramientas, sin MCP, sin sesión que retomar ni
# los plugins/CLAUDE.md de la persona: decidir si un correo o un cambio de página
# importa no necesita un turno entero del agente. Claude va con un modelo chico.
MODELO_TRIAJE_CLAUDE = 'haiku'


def argv_breve_claude(binario_: str, sistema: str, modelo: str = MODELO_TRIAJE_CLAUDE) -> list:
    """La misma receta verificada del chat de Jarvis (core/orq_cli): --safe-mode
    (sin plugins, MCPs, hooks ni CLAUDE.md) y --tools '' (ninguna herramienta)."""
    return [binario_, '-p', '--model', modelo, '--safe-mode', '--verbose', '--output-format', 'stream-json',
            '--system-prompt', sistema, '--tools', '']


def argv_breve_opencode(agente: dict, binario_: str = 'opencode', directorio: str = '') -> list:
    """Con el modelo del agente, sin `--session` ni `--auto` (no hay nada que aprobar)."""
    argv = [binario_, 'run', '--format', 'json']
    if directorio:
        argv += ['--dir', directorio]
    if agente.get('modelo'):
        argv += ['-m', agente['modelo']]
    return argv


def config_breve_opencode(instrucciones: str, proveedores: dict = None) -> dict:
    """Sin el MCP de Jarvis ni el plugin y con TODAS las herramientas apagadas."""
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
    env.update(PV.env_turno())                # las claves que la persona conectó (Anthropic, OpenAI…)
    env['OPENCODE_CONFIG_CONTENT'] = json.dumps(config, ensure_ascii=False)
    env['OPENCODE_DISABLE_AUTOUPDATE'] = '1'
    return env


# ─── Lector de `opencode run --format json` ──────────────────────────────────

class LectorOpenCode:
    """Convierte las líneas de OpenCode en los eventos del chat de siempre
    (los mismos que `agentes_flujo.eventos` saca de Claude). Lleva estado: la
    sesión se anuncia una vez, el texto se acumula y, como OpenCode no manda un
    «resultado», `cerrar()` arma el fin con el código de salida."""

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
    """El de Claude es sin estado (su stream ya trae el `result`)."""

    def eventos(self, linea: str) -> list:
        return list(F.eventos(linea))

    def cerrar(self, codigo: int):
        return None


def lector(cli: str):
    return LectorOpenCode() if cli == 'opencode' else LectorClaude()

