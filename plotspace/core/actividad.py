"""What the agents finished, in every project: the history half of «Bandeja».

`GET /api/actividad` feeds the inbox below its «Para vos» part (what still needs
you comes live from `GET /api/agentes`). One entry per turn that ended:

  · a broadcaster listener (`broadcaster.escuchar`) maps WS events to entries:
      agente_termino, task_event TASK_DONE → 'termino'
      task_event TASK_ERROR/TASK_BLOCKED   → 'error' / 'bloqueado'
      cuenta_rotada → 'cuenta' · limite_sin_cuenta → 'limite'
  · routines and watchers of the persistent agents call `registrar` themselves
    ('rutina' · 'correo' · 'pagina', with `agente_id`).

One closing = one entry: the Stop hook, the sentinel and the quiet-pane heuristic
close the same turn, so an «it finished» within DEDUP_CIERRE_S of another closing
of the same terminal is dropped — but if it knows WHY, the entry keeps that text.
Questions are not history (they are answered in place) and commits belong to git.

Persisted in data/actividad.jsonl (the last TOPE), loaded on first use. Entry:
{ts (epoch s), tipo, project_id, terminal_id, agente_id?, nombre, proyecto,
texto (what the agent said when closing, or ''), titulo, tarea (what it was
doing: the UI picks one, shared/nombre-terminal.js)}.
"""
import asyncio
import json
import os
import threading
import time

from plotspace.core.database import get_db
from plotspace.core.datadir import ruta_data
from plotspace.core.idioma_ui import L

TOPE = 400                 # entries kept (the newest)
DEDUP_CIERRE_S = 90
ECO_S = 30                 # the slowest detector closes the same turn within this
N_MAX = TOPE
_TOPE_TEXTO = 300
_TOPE_TAREA = 140

_EVENTOS = {'agente_termino', 'task_event', 'cuenta_rotada', 'limite_sin_cuenta'}
_TIPO_POR_TASK = {'TASK_DONE': 'termino', 'TASK_ERROR': 'error', 'TASK_BLOCKED': 'bloqueado'}
_CIERRES = {'termino', 'error', 'bloqueado'}
# What older versions stored: kinds that are no longer history, and the filler
# they wrote when the agent hadn't said anything.
_TIPOS_VIEJOS = {'pregunta', 'commit'}
_RELLENOS = {'Terminó su turno', 'Finished its turn', 'Terminó la tarea', 'Finished the task',
             'La tarea falló', 'The task failed', 'Se bloqueó', 'Got blocked'}

_items: list = []          # oldest first (cheap append); reversed when read
_cargado = False
_lock = threading.Lock()
_listener_registrado = False


def _ruta() -> str:
    return ruta_data('actividad.jsonl')


def reset() -> None:
    """Forget what is in memory (tests). The next use reloads the file."""
    global _cargado
    with _lock:
        _items.clear()
        _cargado = False


def _int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


# ─── Pure logic ───────────────────────────────────────────────────────────────

def tipo_de_evento(data: dict):
    """The kind of entry a broadcaster event produces, or None."""
    tipo = data.get('type')
    if tipo not in _EVENTOS:
        return None
    if tipo == 'task_event':
        return _TIPO_POR_TASK.get(data.get('event'))
    return {'agente_termino': 'termino', 'cuenta_rotada': 'cuenta', 'limite_sin_cuenta': 'limite'}[tipo]


def _texto(tipo: str, data: dict) -> str:
    """What the event itself says ('' when it says nothing: the UI has the words
    for «terminó»; a filler here read «terminó: Terminó su turno»)."""
    if tipo in _CIERRES:
        return str(data.get('motivo') or '').strip()
    if tipo == 'cuenta':
        return L('pasó de la cuenta {de} a {a}', 'switched from account {de} to {a}').format(
            de=data.get('de_label') or '—', a=data.get('a_label') or '—')
    return ''


def entrada_desde_evento(data: dict, ctx: dict = None, ahora: float = None):
    """Broadcaster event → entry (before dedupe), or None. `ctx` = {'project_id',
    'nombre', 'proyecto', 'titulo', 'tarea'} of the terminal."""
    tipo = tipo_de_evento(data or {})
    tid = _int((data or {}).get('terminal_id'))
    if tipo is None or tid is None:
        return None
    ctx = ctx or {}
    return {
        'ts': time.time() if ahora is None else ahora,
        'tipo': tipo,
        'project_id': ctx.get('project_id'),
        'terminal_id': tid,
        'nombre': data.get('terminal_nombre') or ctx.get('nombre') or f'T{tid}',
        'proyecto': ctx.get('proyecto') or '',
        'texto': _texto(tipo, data)[:_TOPE_TEXTO],
        'titulo': ctx.get('titulo') or '',
        'tarea': ctx.get('tarea') or '',
    }


def cierre_previo(entrada: dict, items: list = None):
    """The entry this «it finished» repeats: the last closing of the same terminal,
    if it is fresh. None when the entry is news (an error after a closing is)."""
    if entrada.get('tipo') != 'termino' or entrada.get('terminal_id') is None:
        return None
    for e in reversed(_items if items is None else items):
        if e.get('terminal_id') == entrada['terminal_id'] and e.get('tipo') in _CIERRES:
            return e if (entrada.get('ts') or 0) - e['ts'] < DEDUP_CIERRE_S else None
    return None


def primera_linea(texto) -> str:
    """The first line of a task that says something, short enough for a row."""
    linea = next((l.strip() for l in str(texto or '').splitlines() if l.strip()), '')
    return linea if len(linea) <= _TOPE_TAREA else linea[:_TOPE_TAREA - 1].rstrip() + '…'


def _publica(e: dict):
    """Entry as served, or None if it is one of the retired kinds."""
    if e.get('tipo') in _TIPOS_VIEJOS:
        return None
    e = dict(e)
    t = str(e.get('texto') or '')
    if t in _RELLENOS:
        t = ''
    elif e.get('tipo') in _CIERRES:
        for pre in ('Error: ', 'Bloqueado: ', 'Blocked: '):
            t = t[len(pre):] if t.startswith(pre) else t
    e['texto'] = t
    return e


# ─── Persistence (data/actividad.jsonl) ───────────────────────────────────────

def _asegurar_cargado() -> None:
    """Load the file once (with _lock held)."""
    global _cargado
    if _cargado:
        return
    _cargado = True
    try:
        with open(_ruta(), encoding='utf-8') as f:
            filas = f.readlines()
    except OSError:
        return
    leidas = []
    for linea in filas:
        try:
            e = json.loads(linea)
        except ValueError:
            continue                  # a broken line doesn't drop the whole history
        if isinstance(e, dict) and e.get('tipo') and isinstance(e.get('ts'), (int, float)):
            e = _publica(e)
            if e:
                leidas.append(e)
    leidas.sort(key=lambda e: e['ts'])
    _items[:0] = leidas[-TOPE:]
    del _items[:-TOPE]


def _escribir(nueva: dict = None) -> None:
    """Append one entry, or rewrite the whole file (nueva=None)."""
    ruta = _ruta()
    try:
        os.makedirs(os.path.dirname(ruta), exist_ok=True)
        if nueva is None:
            tmp = ruta + '.tmp'
            with open(tmp, 'w', encoding='utf-8') as f:
                for e in _items:
                    f.write(json.dumps(e, ensure_ascii=False) + '\n')
            os.replace(tmp, ruta)
        else:
            with open(ruta, 'a', encoding='utf-8') as f:
                f.write(json.dumps(nueva, ensure_ascii=False) + '\n')
    except OSError as e:
        print(f'[actividad] no pude guardar: {e}')


def registrar(entrada: dict) -> bool:
    """Add an entry (unless it repeats the last closing) and persist it.
    SYNCHRONOUS (disk): from async code, in to_thread. True if it was added."""
    if not entrada or not entrada.get('tipo'):
        return False
    with _lock:
        _asegurar_cargado()
        previo = cierre_previo(entrada)
        if previo is not None:
            otro_turno = entrada['ts'] - previo['ts'] > ECO_S
            if otro_turno:
                previo['ts'] = entrada['ts']           # a quick second turn: same row, now
            if entrada.get('texto') and not previo.get('texto'):
                previo['texto'] = entrada['texto']     # the late one knows why
            elif not otro_turno:
                return False
            _escribir()
            return False
        _items.append(entrada)
        recortar = len(_items) > TOPE
        if recortar:
            del _items[:-TOPE]
        _escribir(None if recortar else entrada)
    return True


# ─── API ──────────────────────────────────────────────────────────────────────

def linea_de_tiempo(n: int = 100) -> list:
    """The last `n` entries, newest first. SYNCHRONOUS (disk on first use)."""
    try:
        n = max(1, min(int(n), N_MAX))
    except (TypeError, ValueError):
        n = 100
    with _lock:
        _asegurar_cargado()
        todo = [dict(e) for e in _items]
    todo.sort(key=lambda e: e.get('ts') or 0, reverse=True)
    return todo[:n]


# ─── Broadcaster listener ─────────────────────────────────────────────────────

def _contexto_terminal(tid: int) -> dict:
    """Name, project and what the terminal was doing (its live title and the task
    it was given)."""
    conn = get_db()
    try:
        row = conn.execute(
            'SELECT t.*, p.nombre AS proyecto FROM terminals t '
            'LEFT JOIN projects p ON p.id = t.project_id WHERE t.id = ?', (tid,)).fetchone()
    finally:
        conn.close()
    if not row:
        return {}
    keys = set(row.keys())
    ctx = {'nombre': row['nombre'], 'project_id': row['project_id'], 'proyecto': row['proyecto']}
    tarea = row['tarea'] if 'tarea' in keys else None
    try:
        from plotspace.core.orq_contexto import ultimo_envio
        env = ultimo_envio(tid)
        tarea = (env[1] if env else None) or tarea
    except Exception:
        pass
    ctx['tarea'] = primera_linea(tarea)
    try:
        from plotspace.routers.terminals import _titulos_vivos_tmux
        ctx['titulo'] = (_titulos_vivos_tmux() or {}).get(tid) or ''
    except Exception:
        ctx['titulo'] = ''
    return ctx


async def _on_evento(data: dict):
    if tipo_de_evento(data) is None or _int(data.get('terminal_id')) is None:
        return
    try:
        ctx = await asyncio.to_thread(_contexto_terminal, _int(data['terminal_id']))
    except Exception:
        ctx = {}
    entrada = entrada_desde_evento(data, ctx)
    if entrada:
        await asyncio.to_thread(registrar, entrada)


def registrar_listener() -> None:
    global _listener_registrado
    if _listener_registrado:
        return
    try:
        from plotspace.core.events import broadcaster
        broadcaster.escuchar(_on_evento)
        _listener_registrado = True
    except Exception as e:           # nunca romper el arranque por esto
        print(f'[actividad] no se pudo registrar el listener: {e}')
