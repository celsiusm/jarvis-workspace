"""JARVIS — API de «La computadora de los agentes» (⚙ → Agentes) y de lo que la
computadora de cada uno le cuenta a la UI.

  /api/computadora                 GET qué puede dar esta máquina (escritorio, aislamiento) y las partes
                                   PUT {computadora, terminales}: bool
  /api/bots/{id}/navegador/dialogo POST {accion: aceptar|cancelar, texto?}: la persona responde
  /api/bots/{id}/navegador/pestana POST {n}: la persona cambia la pestaña del agente
  /api/bots/{id}/recibos           GET: los recibos (turnos con acciones) del agente
  /api/bots/{id}/recibos/{turno}   GET (?imagenes=1 = exportable con las capturas adentro)
  /api/bots/{id}/recibos/{turno}/img/{archivo}  la captura (jpeg)
  /api/bots/{id}/delegaciones      GET: las terminales a las que les pasó tareas

La vista en vivo y el control están en routers/agentes.py.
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


# ─── El navegador del agente, desde la UI ─────────────────────────────────────

@router.post('/api/bots/{aid}/navegador/dialogo')
async def navegador_dialogo(aid: int, datos: dict = Body(...)):
    _agente(aid)
    nav = computadoras.navs.get(aid)
    if not nav or not nav.dialogo:
        raise HTTPException(404, L('No hay ningún diálogo abierto.', 'There is no open dialog.'))
    texto = datos.get('texto')
    r = await nav.responder_dialogo(str(datos.get('accion') or 'cancelar'), None if texto is None else str(texto))
    return {'ok': True, 'texto': r}


@router.post('/api/bots/{aid}/navegador/pestana')
async def navegador_pestana(aid: int, datos: dict = Body(...)):
    _agente(aid)
    nav = computadoras.navs.get(aid)
    if not nav or not nav.abierto:
        raise HTTPException(409, L('El navegador del agente está cerrado.', "The agent's browser is closed."))
    try:
        await nav.usar_pestana(int(datos.get('n')))
    except (TypeError, ValueError, RuntimeError) as ex:
        raise HTTPException(400, str(ex)[:300])
    return {'pestanas': await nav.pestanas()}


# ─── Recibos y delegaciones ───────────────────────────────────────────────────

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
