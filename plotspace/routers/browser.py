"""WebSocket `/ws/browser/{sid}`: one page of «Navegador», run by core/remote_browser.py.
The client sends {t: nav|back|fwd|reload|resize|pausa|foto|mouse|wheel|key|texto} and
gets {t: frame|nav|consola|ventana|foto|err}."""
import asyncio

from fastapi import APIRouter, WebSocket

from plotspace.core import auth as jarvis_auth
from plotspace.core import remote_browser as rb

router = APIRouter(tags=['browser'])


@router.websocket('/ws/browser/{sid}')
async def ws_browser(websocket: WebSocket, sid: str):
    # The http middleware doesn't run for websockets.
    ok, codigo = jarvis_auth.ws_permitido(websocket)   # token (when it listens on the network) + Origin
    if not ok:
        await websocket.close(code=codigo)
        return
    await websocket.accept()

    ancho = websocket.query_params.get('w')
    alto = websocket.query_params.get('h')
    try:
        ses = await rb.Sesion.crear(
            int(ancho) if ancho and ancho.isdigit() else 1280,
            int(alto) if alto and alto.isdigit() else 800)
    except Exception as e:
        await websocket.send_json({'t': 'err', 'codigo': rb.codigo_de_error(e) or 'otro',
                                   'msg': str(e)[:300], 'comando': getattr(e, 'comando', '')})
        await websocket.close()
        return

    async def leer_cliente():
        # A slow page can't hold back the mouse and the keyboard: navigating runs aside.
        fondo = set()
        try:
            async for msg in websocket.iter_json():
                if not isinstance(msg, dict):
                    continue
                if msg.get('t') in ('nav', 'reload', 'back', 'fwd', 'foto'):
                    t = asyncio.create_task(ses.input(msg))
                    fondo.add(t)
                    t.add_done_callback(fondo.discard)
                else:
                    await ses.input(msg)
        except Exception:
            pass
        finally:
            ses._push(None)      # the client left: wakes `siguiente()`

    tarea = asyncio.create_task(leer_cliente())
    try:
        await ses.iniciar_screencast()
        while True:
            item = await ses.siguiente()
            if item is None:
                break
            await websocket.send_json(item)
    except Exception:
        pass
    finally:
        tarea.cancel()
        try:
            await asyncio.wait_for(ses.cerrar(), timeout=10)
        except Exception:
            pass
