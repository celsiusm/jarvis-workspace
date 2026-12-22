"""Permissions, questions and plans that a CLI's hook brings here while a Chat is open.

The hook asks for the verdict in short waits, so nothing is held across a restart: Jarvis gone = the hook leaves
without an opinion. The terminal shows its own dialog all along and whoever answers first wins, so an entry is also
closed when the conversation says that the tool already went on."""
import asyncio
import json
import secrets
import time

ABANDONO_S = 8                 # the hook asks every couple of seconds; silence = its CLI is gone
TOPE_ENTRADA = 200_000

_vivos: dict = {}              # id → Pendiente
_n = 0


class Pendiente:
    def __init__(self, terminal_id: int, sesion, herramienta: str, entrada: dict, sugerencias):
        global _n
        _n += 1
        self.id = f'p{_n}-{secrets.token_urlsafe(9)}'
        self.terminal_id, self.sesion = terminal_id, sesion
        self.herramienta, self.entrada = herramienta, entrada
        self.sugerencias = [s for s in sugerencias if isinstance(s, dict)] if isinstance(sugerencias, list) else []
        self.paso_id = None
        self.creado = self.visto = time.monotonic()
        self.salida = None                 # what the hook prints; {} = no opinion
        self.listo = asyncio.Event()


def registrar(terminal_id: int, payload: dict):
    """A new entry from a PermissionRequest hook, or None if the payload makes no sense."""
    h, e = payload.get('tool_name'), payload.get('tool_input')
    if not isinstance(h, str) or not h or not isinstance(e, dict) or len(json.dumps(e)) > TOPE_ENTRADA:
        return None
    p = Pendiente(terminal_id, payload.get('session_id'), h[:200], e, payload.get('permission_suggestions'))
    _vivos[p.id] = p
    return p


async def esperar(pid: str, segundos: float):
    """→ None (unknown: the hook leaves) · {'sigue': True} · {'salida': {...}}."""
    p = _vivos.get(pid)
    if not p:
        return None
    p.visto = time.monotonic()
    try:
        await asyncio.wait_for(p.listo.wait(), min(max(segundos, 0), 5))
    except asyncio.TimeoutError:
        p.visto = time.monotonic()
        return {'sigue': True}
    _vivos.pop(pid, None)
    return {'salida': p.salida or {}}


def cerrar(p, salida=None) -> None:
    if p.salida is None:
        p.salida = salida or {}
        p.listo.set()


def de(terminal_id: int) -> list:
    """The open ones of a terminal, oldest first. The ones whose hook died are dropped."""
    ahora = time.monotonic()
    for p in list(_vivos.values()):
        if ahora - p.visto > ABANDONO_S:
            cerrar(p)
            _vivos.pop(p.id, None)
    return [p for p in _vivos.values() if p.terminal_id == terminal_id and p.salida is None]


def buscar(terminal_id: int, pid: str):
    p = _vivos.get(pid)
    return p if p and p.terminal_id == terminal_id and p.salida is None else None


def soltar(terminal_id: int) -> int:
    """No opinion for any of them: the person answers in the terminal."""
    ps = de(terminal_id)
    for p in ps:
        cerrar(p)
    return len(ps)


# ─── Pure: match with the conversation, build the verdict ────────────────────

def misma_llamada(p, crudo) -> bool:
    """Is `crudo` = (tool name, input) of the transcript the call this request is about? The hook sends no call id,
    and the two copies of the input can differ in defaults."""
    if not crudo or crudo[0] != p.herramienta:
        return False
    a, b = p.entrada, crudo[1]
    comunes = set(a) & set(b)
    return a == b or bool(comunes) and all(a[k] == b[k] for k in comunes)


MODOS_PLAN = ('acceptEdits', 'default', 'auto')


def veredicto(p, decision: str, mensaje=None, respuestas=None, modo=None, detener: bool = False):
    """The JSON the hook prints, or None if the answer doesn't fit the request."""
    if decision == 'negar':
        texto = mensaje.strip()[:4000] if isinstance(mensaje, str) else ''
        d = {'behavior': 'deny', 'message': texto or 'The person said no to this.'}
        if detener:
            d['interrupt'] = True
    elif decision in ('permitir', 'siempre'):
        d = {'behavior': 'allow'}
        if p.herramienta == 'AskUserQuestion':
            r = _respuestas(p.entrada, respuestas)
            if not r:
                return None
            d['updatedInput'] = {**p.entrada, 'answers': r}
        elif p.herramienta == 'ExitPlanMode':          # without its input back, Claude Code ignores the yes
            d['updatedInput'] = dict(p.entrada)
            if modo in MODOS_PLAN:
                d['updatedPermissions'] = [{'type': 'setMode', 'mode': modo, 'destination': 'session'}]
        elif decision == 'siempre':
            if not p.sugerencias:
                return None
            d['updatedPermissions'] = p.sugerencias
    else:
        return None
    return {'hookSpecificOutput': {'hookEventName': 'PermissionRequest', 'decision': d}}


def _respuestas(entrada: dict, respuestas):
    """{question text: answer}, only for questions that were asked; all of them must have one."""
    if not isinstance(respuestas, dict):
        return None
    out = {}
    for q in entrada.get('questions') or []:
        t = q.get('question')
        v = respuestas.get(t)
        if isinstance(v, list):
            v = ', '.join(str(x) for x in v)
        if not isinstance(v, str) or not v.strip():
            return None
        out[t] = v.strip()[:4000]
    return out or None


def ficha(p) -> dict:
    """What the Chat shows."""
    e, h = p.entrada, p.herramienta
    clase = {'AskUserQuestion': 'pregunta', 'ExitPlanMode': 'plan'}.get(h, 'permiso')
    f = {'id': p.id, 'via': 'hook', 'clase': clase, 'paso_id': p.paso_id, 'herramienta': h}
    if clase == 'pregunta':
        f['preguntas'] = e.get('questions') or []
    elif clase == 'plan':
        f['md'] = str(e.get('plan') or '')
    else:
        f['detalle'] = str(e.get('command') or e.get('file_path') or e.get('notebook_path') or e.get('url')
                           or e.get('query') or e.get('description') or json.dumps(e, ensure_ascii=False))[:2000]
        f['que'] = str(e.get('description') or '')[:200]
        f['siempre'] = regla(p.sugerencias)
        if h in ('Edit', 'Write'):
            f['cambio'] = {'antes': str(e.get('old_string') or '')[:4000],
                           'despues': str((e.get('new_string') if h == 'Edit' else e.get('content')) or '')[:4000]}
    return f


def regla(sugerencias):
    """What «siempre» would allow, to say it on the button: {'modo'} or {'reglas': ['Bash(npm test:*)']}. None = the
    CLI offers no «always» here."""
    for s in sugerencias or []:
        if s.get('type') == 'setMode' and s.get('mode'):
            return {'modo': s['mode']}
        if s.get('type') == 'addRules':
            r = [str(r.get('toolName') or '') + (f"({r['ruleContent']})" if r.get('ruleContent') else '')
                 for r in s.get('rules') or [] if isinstance(r, dict)]
            if r:
                return {'reglas': r}
    return None
