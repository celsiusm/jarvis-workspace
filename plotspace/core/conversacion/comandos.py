"""What «/» offers in the Chat of a terminal: the CLI's own commands worth knowing, then the ones of the project and
of the person (`.claude/commands`, `.claude/skills`, `~/.codex/prompts`).

`argumento` = it needs something after it, so choosing it doesn't run it. `terminal` = it opens a screen of the CLI that
can't be shown as a conversation: the Chat runs it and goes to the terminal. A command that isn't here still works when
the person writes it. Blocking (small files): call it from a thread."""
import os
import re

from plotspace.core.idioma_ui import L

_NOMBRE = re.compile(r'^[A-Za-z0-9][\w:.-]{0,80}$')
_MAX_ARCHIVOS = 300
_MAX_CABEZA = 4096


def _c(nombre, es, en, argumento=False, terminal=False):
    return {'nombre': nombre, 'detalle': L(es, en), 'argumento': argumento, 'terminal': terminal}


def _claude() -> list:
    return [
        _c('/compact', 'Resume la conversación para hacer lugar', 'Sum up the conversation to make room'),
        _c('/clear', 'Empieza de cero; la anterior queda guardada', 'Start from scratch; the previous one is kept'),
        _c('/model', 'Cambia el modelo', 'Change the model', argumento=True),
        _c('/effort', 'Cuánto piensa', 'How much it thinks', argumento=True),
        _c('/plan', 'Primero propone, después cambia', 'Propose first, change later'),
        _c('/btw', 'Pregunta algo al margen, sin frenar el trabajo', 'Ask something on the side, without stopping the work', argumento=True),
        _c('/goal', 'Una meta que revisa antes de parar', 'A goal it checks before stopping', argumento=True),
        _c('/code-review', 'Busca errores en los cambios', 'Look for bugs in the changes'),
        _c('/simplify', 'Ordena el código cambiado sin alterar lo que hace', 'Tidy the changed code without altering what it does'),
        _c('/verify', 'Prueba el cambio y cuenta si anda', 'Try the change and report if it works'),
        _c('/security-review', 'Revisa la seguridad de los cambios', 'Check the security of the changes'),
        _c('/init', 'Escribe las instrucciones del proyecto (CLAUDE.md)', "Write the project's instructions (CLAUDE.md)"),
        _c('/deep-research', 'Investiga en internet y arma un informe', 'Research the web and write a report', argumento=True),
        _c('/loop', 'Repite un pedido cada tanto', 'Repeat a prompt every so often', argumento=True),
        _c('/branch', 'Prueba otro camino sin perder este', 'Try another path without losing this one'),
        _c('/rename', 'Le pone nombre a la conversación', 'Name the conversation', argumento=True),
        _c('/add-dir', 'Suma otra carpeta de trabajo', 'Add another working folder', argumento=True),
        _c('/recap', 'Resume en una línea lo que va', 'Sum up in one line where things stand'),
        _c('/fast', 'Modo rápido', 'Fast mode'),
        _c('/context', 'Qué ocupa la memoria de la conversación', "What fills the conversation's memory", terminal=True),
        _c('/usage', 'Cuánto usaste', 'How much you used', terminal=True),
        _c('/rewind', 'Vuelve a un punto anterior', 'Go back to an earlier point', terminal=True),
        _c('/resume', 'Abre otra conversación', 'Open another conversation', terminal=True),
        _c('/permissions', 'Qué puede hacer sin preguntar', 'What it may do without asking', terminal=True),
        _c('/memory', 'Edita lo que recuerda', 'Edit what it remembers', terminal=True),
        _c('/mcp', 'Servidores MCP', 'MCP servers', terminal=True),
        _c('/hooks', 'Hooks configurados', 'Configured hooks', terminal=True),
        _c('/tasks', 'Lo que corre de fondo', 'What runs in the background', terminal=True),
        _c('/config', 'Ajustes de Claude Code', "Claude Code's settings", terminal=True),
        _c('/status', 'Versión, cuenta y modelo', 'Version, account and model', terminal=True),
        _c('/login', 'Entra con tu cuenta', 'Sign in with your account', terminal=True),
        _c('/help', 'Todos los comandos', 'All the commands', terminal=True),
    ]


def _codex() -> list:
    return [
        _c('/compact', 'Resume la conversación para hacer lugar', 'Sum up the conversation to make room'),
        _c('/model', 'Cambia el modelo y cuánto piensa', 'Change the model and how much it thinks'),
        _c('/permissions', 'Qué puede hacer sin preguntar', 'What it may do without asking'),
        _c('/plan', 'Primero propone, después cambia', 'Propose first, change later'),
        _c('/review', 'Busca errores en los cambios', 'Look for bugs in the changes'),
        _c('/init', 'Escribe las instrucciones del proyecto (AGENTS.md)', "Write the project's instructions (AGENTS.md)"),
        _c('/rename', 'Le pone nombre a la conversación', 'Name the conversation', argumento=True),
        _c('/new', 'Empieza de cero', 'Start from scratch', terminal=True),
        _c('/resume', 'Abre otra conversación', 'Open another conversation', terminal=True),
        _c('/fork', 'Prueba otro camino sin perder este', 'Try another path without losing this one', terminal=True),
        _c('/diff', 'Lo que cambió', 'What changed', terminal=True),
        _c('/status', 'Cuenta, modelo y uso', 'Account, model and usage', terminal=True),
        _c('/mcp', 'Servidores MCP', 'MCP servers', terminal=True),
    ]


# ─── The project's and the person's own ──────────────────────────────────────

def _cabeza(ruta: str) -> dict:
    """{key: value} of a file's frontmatter (only the simple `key: value` lines), plus `_primera`: its first line."""
    try:
        with open(ruta, encoding='utf-8', errors='replace') as f:
            lineas = f.read(_MAX_CABEZA).splitlines()
    except OSError:
        return {}
    datos, cuerpo = {}, lineas
    if lineas and lineas[0].strip() == '---':
        fin = next((i for i, l in enumerate(lineas[1:], 1) if l.strip() == '---'), None)
        if fin:
            for l in lineas[1:fin]:
                m = re.match(r'^([\w-]+):\s*(\S.*)$', l)
                if m:
                    datos[m.group(1).lower()] = m.group(2).strip().strip('"\'')
            cuerpo = lineas[fin + 1:]
    datos['_primera'] = next((l.strip('# ').strip() for l in cuerpo if l.strip()), '')
    return datos


def _propio(nombre: str, d: dict):
    if not _NOMBRE.match(nombre) or d.get('user-invocable', '').lower() == 'false':
        return None
    det = d.get('description') or d.get('_primera') or ''
    if det in ('|', '>', '|-', '>-'):           # a block of text: not worth a YAML parser
        det = ''
    return {'nombre': '/' + nombre, 'detalle': det[:140], 'argumento': bool(d.get('argument-hint')), 'terminal': False}


def _archivos_md(base: str, prefijo: str = '') -> list:
    """commands/review.md → /review · commands/api/new.md → /api:new"""
    out = []
    for raiz, dirs, archivos in os.walk(base):
        dirs[:] = sorted(d for d in dirs if not d.startswith('.'))
        for a in sorted(archivos):
            if a.endswith('.md'):
                r = os.path.relpath(os.path.join(raiz, a), base)[:-3]
                out.append(_propio(prefijo + r.replace(os.sep, ':'), _cabeza(os.path.join(raiz, a))))
                if len(out) >= _MAX_ARCHIVOS:
                    return out
    return out


def _skills(base: str) -> list:
    try:
        nombres = sorted(os.listdir(base))[:_MAX_ARCHIVOS]
    except OSError:
        return []
    out = []
    for n in nombres:
        ruta = os.path.join(base, n, 'SKILL.md')
        if os.path.isfile(ruta):
            d = _cabeza(ruta)
            out.append(_propio(d.get('name') or n, d))
    return out


def listar(cli: str, raiz_proyecto: str, home: str = None) -> list:
    """[{nombre, detalle, argumento, terminal}] for that CLI. The project's own win over the person's, and both over a
    built-in with the same name."""
    home = home or os.path.expanduser('~')
    if cli == 'claude':
        base, propios = _claude(), []
        for d in (raiz_proyecto, home):
            propios += _archivos_md(os.path.join(d, '.claude', 'commands')) + _skills(os.path.join(d, '.claude', 'skills'))
    elif cli == 'codex':
        base = _codex()
        propios = _archivos_md(os.path.join(os.environ.get('CODEX_HOME') or os.path.join(home, '.codex'), 'prompts'), 'prompts:')
    else:
        return []
    por = {}
    for x in propios:
        if x:
            por.setdefault(x['nombre'], x)
    return [x for x in base if x['nombre'] not in por] + sorted(por.values(), key=lambda x: x['nombre'].lower())
