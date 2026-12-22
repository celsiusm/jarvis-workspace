"""JARVIS — API of the agents' computer (⚙ → Agentes) and of what each one tells the UI.

  /api/computadora                              GET what this machine can give, and the parts;
                                                PUT {computadora, terminales}: bool
  /api/bots/{id}/navegador/dialogo              POST {accion: aceptar|cancelar, texto?}: the person answers
  /api/bots/{id}/recibos                        GET the agent's receipts (turns with actions)
  /api/bots/{id}/recibos/{turno}                GET (?imagenes=1 = to export, with the captures inside)
  /api/bots/{id}/recibos/{turno}/img/{archivo}  the capture (jpeg)
  /api/bots/{id}/delegaciones                   GET the terminals it handed tasks to

The live view and the control are in routers/agentes.py.
"""
import asyncio

from fastapi import APIRouter, Body, HTTPException
from fastapi.responses import FileResponse

from plotspace.core import agentes as A
from plotspace.core import agentes_computadora as C
from plotspace.core import agentes_delegar as DEL
from plotspace.core.agentes_pc import computadoras
from plotspace.core.events import broadcaster
from plotspace.core.idioma_ui import L

router = APIRouter(tags=['agentes'])
C.registrar()


def _agente(aid) -> dict:
    a = A.obtener(aid)
    if not a:
        raise HTTPException(404, L('No existe ese agente.', 'No such agent.'))
    return a


@router.get('/api/computadora')
async def computadora(refrescar: bool = False):
    return await asyncio.to_thread(C.estado, refrescar)


@router.put('/api/computadora')
async def computadora_partes(datos: dict = Body(...)):
    partes = C.guardar_partes(datos)
    if not partes['computadora']:
        await computadoras.cerrar_todo()
    await broadcaster.broadcast_global({'type': 'computadora_partes', 'partes': partes})
    return await asyncio.to_thread(C.estado)


# ─── The agent's browser, from the UI ─────────────────────────────────────────

@router.post('/api/bots/{aid}/navegador/dialogo')
async def navegador_dialogo(aid: int, datos: dict = Body(...)):
    _agente(aid)
    nav = computadoras.navs.get(aid)
    if not nav or not nav.dialogo:
        raise HTTPException(404, L('No hay ningún diálogo abierto.', 'There is no open dialog.'))
    texto = datos.get('texto')
    r = await nav.responder_dialogo(str(datos.get('accion') or 'cancelar'), None if texto is None else str(texto))
    return {'ok': True, 'texto': r}


# ─── Receipts and delegated tasks ─────────────────────────────────────────────

@router.get('/api/bots/{aid}/recibos')
async def recibos(aid: int):
    _agente(aid)
    return {'recibos': C.listar_recibos(aid)}


@router.get('/api/bots/{aid}/recibos/{turno}')
async def recibo(aid: int, turno: int, imagenes: bool = False):
    _agente(aid)
    r = C.recibo(aid, turno, imagenes)
    if not r:
        raise HTTPException(404, L('No hay recibo de ese turno.', 'There is no receipt for that turn.'))
    return r


@router.get('/api/bots/{aid}/recibos/{turno}/img/{archivo}')
async def recibo_imagen(aid: int, turno: int, archivo: str):
    ruta = C.ruta_imagen(aid, turno, archivo)
    if not ruta:
        raise HTTPException(404, L('No existe esa captura.', 'No such capture.'))
    return FileResponse(ruta, media_type='image/jpeg', headers={'Cache-Control': 'private, max-age=86400'})


@router.get('/api/bots/{aid}/delegaciones')
async def delegaciones(aid: int):
    _agente(aid)
    return {'delegaciones': DEL.delegaciones(aid)}
