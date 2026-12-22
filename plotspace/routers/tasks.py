"""Every terminal of every project, for the list on the left and the terminals' headers.

  GET  /api/agentes                  one row per live terminal: name, title, task and how it is
                                     (`marca`, `porque`, `cerrada`, `pregunta`: core/estado_terminal.py)
  POST /api/agentes/{id}/responder   answers the question on its screen, typing in the terminal
  POST /api/agentes/{id}/visto       the person looked at it: «finished» stops being news
  GET  /api/actividad                what finished in every project (core/actividad.py)
"""
import asyncio
import re
from typing import Optional

from fastapi import APIRouter, Body, HTTPException

from plotspace.core import actividad as _actividad
from plotspace.core import bandeja, estado_terminal
from plotspace.core.database import get_db
from plotspace.core.idioma_ui import L

router = APIRouter(prefix="/api", tags=["tasks"])

_TOPE_TAREA = 600
_TOPE_ARCHIVOS = 8


# ─── Pure logic ───────────────────────────────────────────────────────────────

# What Jarvis writes to a terminal is the task plus the protocol: people care about the task.
_CORTES_TAREA = re.compile(
    r'(\n\s*\n\s*(antes de empezar|cuando termines|al terminar|when you finish|'
    r'before starting|protocolo|cierre de tarea|task closure)|'
    r'\bcuando termines\b|\bTASK_DONE\b)', re.I)


def limpiar_tarea(texto) -> str:
    t = (texto or '').strip()
    if not t:
        return ''
    m = _CORTES_TAREA.search(t)
    if m and m.start() > 0:
        t = t[:m.start()].rstrip(' \n.,;:-')
    if len(t) > _TOPE_TAREA:
        t = t[:_TOPE_TAREA - 1].rstrip() + '…'
    return t


def _num(v):
    try:
        return None if v is None else max(0, int(v))
    except (TypeError, ValueError):
        return None


def armar_agente(row: dict, info: dict, titulo: Optional[str], estado: Optional[dict] = None) -> dict:
    """The public row of a terminal. Pure. `estado` = estado_terminal.de(id)."""
    info, estado = info or {}, estado or estado_terminal.NADA
    # The task: what whoever launched it wrote down, or the last one Jarvis sent.
    tarea = None
    if row.get('tarea'):
        tarea = {'texto': limpiar_tarea(row['tarea']), 'hace_s': None}
    elif isinstance(info.get('tarea'), dict) and info['tarea'].get('texto'):
        tarea = {'texto': limpiar_tarea(info['tarea']['texto']), 'hace_s': _num(info['tarea'].get('hace_s'))}
    if tarea and not tarea['texto']:
        tarea = None
    ev = info.get('ultimo_evento')
    fondo = bool(row.get('segundo_plano'))
    return {
        'id': row['id'],
        'project_id': row.get('project_id'),
        'proyecto': row.get('proyecto_nombre') or '',
        'nombre': row.get('nombre') or f"T{row['id']}",
        'tipo_ia': (row.get('tipo_ia') or 'manual').strip().lower(),
        'marca': estado['marca'],
        'porque': estado['porque'],
        'cerrada': estado['cerrada'],
        'pregunta': estado['pregunta'],
        'titulo': titulo or None,
        'tarea': tarea,
        'segundo_plano': fondo,                          # hidden: not in the grid
        'servicio': fondo and bool(row.get('comando')),  # a command run by «Ejecutar», not a terminal of the list
        'origen': 'jarvis' if (row.get('origen') or '').strip().lower() == 'jarvis' else 'usuario',
        'orquestacion': (row.get('orquestacion') or '').strip() or None,
        'orquestacion_ts': row.get('orquestacion_ts') or None,
        'creado': row.get('fecha_creacion'),
        'archivos': [{'path': f.get('path'), 'writes': f.get('writes', 0)}
                     for f in (info.get('archivos') or [])[:_TOPE_ARCHIVOS] if f.get('path')],
        'ultimo_evento': {'event': ev.get('event'), 'motivo': ev.get('motivo') or '',
                          'hace_s': _num(ev.get('hace_s'))} if ev else None,
        'dev_servers': list(info.get('dev_servers') or []),
        **_nombres_viejos(estado, info),
    }


def _nombres_viejos(estado: dict, info: dict) -> dict:
    """The names of before `marca`, for the parts of the page that still read them."""
    m = estado['marca']
    return {
        'estado': {'espera': 'esperando', 'trabajando': 'trabajando', 'fin': 'termino'}.get(m)
                  or ('caido' if estado['cerrada'] else 'quieto'),
        'fase': info.get('fase') or '',
        'atencion': {'motivo': 'espera' if m == 'espera' else 'error', 'detalle': estado['porque'],
                     'ts': None} if m in ('espera', 'error') else None,
    }


# ─── Sources (each one degrades to nothing) ───────────────────────────────────

def _infos(project_id: int, terminales: list) -> dict:
    try:
        from plotspace.core import orq_contexto
        return orq_contexto.infos_terminales(project_id, terminales) or {}
    except Exception as e:
        print(f'[tasks] infos_terminales falló: {e}')
        return {}


def _titulos() -> dict:
    try:
        from plotspace.routers.terminals import _titulos_vivos_tmux
        return _titulos_vivos_tmux() or {}
    except Exception:
        return {}


PAUSA_ENTRE_TECLAS_S = 0.15     # between a text and its Enter, or the CLI takes the Enter as part of a paste


def _terminales_todas() -> list:
    """Live terminals of every project, in the order of the list."""
    conn = get_db()
    try:
        filas = conn.execute(
            "SELECT t.*, p.nombre AS proyecto_nombre FROM terminals t "
            "JOIN projects p ON p.id = t.project_id WHERE t.activa = 1 "
            "ORDER BY CASE p.seccion WHEN 'pinned' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, "
            "p.orden, p.id, t.id").fetchall()
        return [dict(f) for f in filas]
    finally:
        conn.close()


@router.get("/agentes")
async def agentes_todos():
    """{agentes: [armar_agente…]}. How each one is was already decided by the poller of
    core/agent_watch.py: this reads no screen."""
    terminales = await asyncio.to_thread(_terminales_todas)
    if not terminales:
        return {'agentes': []}
    por_proyecto: dict = {}
    for t in terminales:
        por_proyecto.setdefault(t['project_id'], []).append(t)
    *por_pid, titulos = await asyncio.gather(
        *[asyncio.to_thread(_infos, pid, ts) for pid, ts in por_proyecto.items()],
        asyncio.to_thread(_titulos))
    infos = {tid: i for r in por_pid for tid, i in (r or {}).items()}
    return {'agentes': [armar_agente(t, infos.get(t['id']), titulos.get(t['id']), estado_terminal.de(t['id']))
                        for t in terminales]}


@router.post("/agentes/{terminal_id}/visto")
async def visto(terminal_id: int):
    return {'ok': True, 'era': await estado_terminal.visto(terminal_id)}


def _terminal_activa(terminal_id: int):
    conn = get_db()
    try:
        row = conn.execute('SELECT id, project_id FROM terminals WHERE id = ? AND activa = 1',
                           (terminal_id,)).fetchone()
    finally:
        conn.close()
    return dict(row) if row else None


async def _ejecutar_plan(motor, terminal_id: int, plan: list) -> None:
    for i, (clase, valor) in enumerate(plan):
        if i and PAUSA_ENTRE_TECLAS_S:
            await asyncio.sleep(PAUSA_ENTRE_TECLAS_S)
        if clase == 'texto':
            await asyncio.to_thread(motor.enviar_texto, terminal_id, valor)
        else:
            await asyncio.to_thread(motor.enviar_tecla, terminal_id, valor)


@router.post("/agentes/{terminal_id}/responder")
async def responder_agente(terminal_id: int, body: dict = Body(default=None)):
    """Contesta la pregunta en pantalla de un agente: {tecla?: '1'-'9'|'y'|'n',
    texto?: str}. El dígito va solo (el menú elige sin Enter); y/n y el texto
    libre llevan Enter. → {ok: true}"""
    body = body if isinstance(body, dict) else {}
    if not await asyncio.to_thread(_terminal_activa, terminal_id):
        raise HTTPException(status_code=404, detail=L('Terminal no encontrada', 'Terminal not found'))
    plan = bandeja.plan_respuesta(body.get('tecla'), body.get('texto'))
    if plan is None:
        raise HTTPException(status_code=400,
                            detail=L('Respuesta vacía o tecla no válida', 'Empty answer or invalid key'))
    from plotspace.core.terminal_backend import backend
    motor = backend()
    if not await asyncio.to_thread(motor.existe, terminal_id):
        raise HTTPException(status_code=404,
                            detail=L('La sesión de la terminal no está viva',
                                     "The terminal's session is not alive"))
    await _ejecutar_plan(motor, terminal_id, plan)
    return {'ok': True}


@router.get("/actividad")
async def actividad_global(n: int = 100):
    """What the agents finished in every project, newest first (core/actividad.py)."""
    items = await asyncio.to_thread(_actividad.linea_de_tiempo, n)
    return {'items': items}
