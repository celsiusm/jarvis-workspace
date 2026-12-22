"""What stopped a terminal and its screen doesn't say: its agent closed the task as blocked or
failed, or it ran out of quota with no other account to switch to. It listens to every event
(`broadcaster.escuchar`) and keeps the last reason of each terminal until it works again;
core/estado_terminal.py turns it into the mark `error`. In memory: after a restart the agent
says it again or it is over."""
from typing import Optional

_MOTIVO = {'TASK_BLOCKED': 'bloqueado', 'TASK_ERROR': 'error'}
_RESUELVEN = {'agente_trabajando', 'agente_termino', 'cuenta_rotada'}

_pend: dict = {}      # tid → {'motivo', 'detalle'}
_escuchando = False


def reset() -> None:
    _pend.clear()


def clasificar(data: dict):
    """(tid, reason) of an event; reason None = that terminal goes on; tid None = not ours. Pure."""
    tipo, tid = data.get('type'), data.get('terminal_id')
    try:
        tid = int(tid)
    except (TypeError, ValueError):
        return None, None
    if tipo == 'limite_sin_cuenta':
        return tid, 'limite'
    if tipo == 'task_event' and (data.get('event') in _MOTIVO or data.get('event') == 'TASK_DONE'):
        return tid, _MOTIVO.get(data['event'])
    return (tid, None) if tipo in _RESUELVEN else (None, None)


def aplicar(data: dict) -> None:
    tid, motivo = clasificar(data)
    if motivo:
        _pend[tid] = {'motivo': motivo, 'detalle': str(data.get('motivo') or '')[:200]}
    elif tid is not None:
        _pend.pop(tid, None)


async def _on_evento(data: dict) -> None:
    aplicar(data)


def de(tid: int) -> Optional[dict]:
    return _pend.get(tid)


def olvidar_terminal(tid: int) -> None:
    _pend.pop(int(tid), None)


def registrar_listener() -> None:
    global _escuchando
    if not _escuchando:
        from plotspace.core.events import broadcaster
        broadcaster.escuchar(_on_evento)
        _escuchando = True
