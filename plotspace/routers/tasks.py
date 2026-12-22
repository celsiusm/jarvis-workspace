"""Every terminal of every project, for the list on the left and the terminals' headers.

  GET  /api/agentes                  one row per live terminal: name, title, task and how it is
                                     (`marca`, `porque`, `cerrada`, `pregunta`: core/estado_terminal.py)
  POST /api/agentes/{id}/responder   answers the question on its screen, typing in the terminal
  POST /api/agentes/{id}/visto       the person looked at it: «finished» stops being news
"""
import asyncio
import os
import re
from typing import Optional

from fastapi import APIRouter, Body, HTTPException

from plotspace.core import estado_terminal
from plotspace.core.conversacion import caja
from plotspace.core.database import get_db
from plotspace.core.idioma_ui import L
from plotspace.core.orq_contexto import ultimo_envio

router = APIRouter(prefix="/api", tags=["tasks"])

_TOPE_TAREA = 600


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


def _sin_carpeta(titulo, ruta) -> str:
    """Codex titles its window «conversation | folder», and with the folder alone until it has one."""
    carpeta = os.path.basename((ruta or '').rstrip('/'))
    t = (titulo or '').removesuffix(f' | {carpeta}')
    return '' if t == carpeta else t


def armar_agente(row: dict, enviada: Optional[str], titulo: Optional[str], estado: Optional[dict] = None) -> dict:
    """The public row of a terminal. Pure. Its task is what whoever launched it wrote down, or the
    last one Jarvis sent (`enviada`); `estado` = estado_terminal.de(id)."""
    estado = estado or estado_terminal.NADA
    tarea = limpiar_tarea(row.get('tarea') or enviada)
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
        # `firma`: whoever answers says which question it was reading (POST …/responder).
        'pregunta': {**estado['pregunta'], 'firma': caja.firma(estado['pregunta'])} if estado['pregunta'] else None,
        'titulo': _sin_carpeta(titulo, row.get('ruta')) or None,
        'tarea': {'texto': tarea} if tarea else None,
        'segundo_plano': fondo,                          # hidden: not in the grid
        'servicio': fondo and bool(row.get('comando')),  # a command run by «Ejecutar», not a terminal of the list
    }


# ─── Sources ──────────────────────────────────────────────────────────────────

def _titulos() -> dict:
    try:
        from plotspace.routers.terminals import _titulos_vivos_tmux
        return _titulos_vivos_tmux() or {}
    except Exception:
        return {}


def _terminales_todas() -> list:
    """Live terminals of every project, in the order of the list."""
    conn = get_db()
    try:
        filas = conn.execute(
            "SELECT t.*, p.nombre AS proyecto_nombre, p.ruta AS ruta FROM terminals t "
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
    terminales, titulos = await asyncio.gather(asyncio.to_thread(_terminales_todas), asyncio.to_thread(_titulos))
    return {'agentes': [armar_agente(t, (ultimo_envio(t['id']) or (0, ''))[1], titulos.get(t['id']), estado_terminal.de(t['id']))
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


@router.post("/agentes/{terminal_id}/responder")
async def responder_agente(terminal_id: int, body: dict = Body(default=None)):
    """Answers the question a terminal has on screen: {tecla?: one of its options, texto?: free answer, firma?: the
    `pregunta.firma` the person was reading}. 409 = that question is no longer there."""
    from plotspace.core.conversacion import envio
    body = body if isinstance(body, dict) else {}
    if not await asyncio.to_thread(_terminal_activa, terminal_id):
        raise HTTPException(404, L('Terminal no encontrada', 'Terminal not found'))
    if not await asyncio.to_thread(envio.backend().existe, terminal_id):
        raise HTTPException(404, L('La sesión de la terminal no está viva', "The terminal's session is not alive"))
    firma = body.get('firma')
    r = await envio.responder(terminal_id, body.get('tecla'), body.get('texto'), firma=firma if isinstance(firma, str) else None)
    if r['estado'] == 'invalida':
        raise HTTPException(400, L('Respuesta vacía o tecla no válida', 'Empty answer or invalid key'))
    if r['estado'] == 'cambio':
        raise HTTPException(409, L('Esa pregunta ya no está abierta', 'That question is no longer open'))
    if not r['ok']:
        raise HTTPException(409, r['motivo'])
    return {'ok': True}
