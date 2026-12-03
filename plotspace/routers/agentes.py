"""JARVIS — API de los Agentes persistentes (`/api/bots`, `/ws/bots/{id}/pantalla`).

La sección «Agentes» (frontend/sections/agentes/) habla sólo con este router:
  · CRUD del agente (identidad, instrucciones, modelo, carpeta, permisos)
  · la conversación: enviar, parar, cola (quitar · enviar ya), aprobar
  · la computadora: estado, tomar/devolver el control, vista en vivo por WS,
    captura de la pantalla de la persona
  · el puente MCP de cada agente (`/mcp/herramientas`, `/mcp/llamar`), con
    token propio por agente — es lo único que el CLI headless puede tocar.
El motor (colas, turnos, aprobaciones) vive en core/agentes.py.
"""
import asyncio

from fastapi import APIRouter, Body, HTTPException, Request, WebSocket, WebSocketDisconnect

from plotspace.core import agentes as A
from plotspace.core import agentes_herramientas as H
from plotspace.core import agentes_motores as M
from plotspace.core import auth as jarvis_auth
from plotspace.core import proveedores as PV
from plotspace.core.agentes_escritorio import escritorios
from plotspace.core.agentes_pc import backend_pantalla, computadoras
from plotspace.core.events import broadcaster

router = APIRouter(tags=['agentes'])
motor = A.motor
motor.emitir = broadcaster.broadcast_global



def _agente(aid) -> dict:
    a = A.obtener(aid)
    if not a:
        raise HTTPException(404, 'No existe ese agente.')
    return a


def _vivo(a: dict) -> dict:
    aid = a['id']
    a['estado_vivo'] = motor.estado(aid)
    a['en_cola'] = motor.en_cola(aid)
    a['pendientes'] = len(motor.pendientes(aid))
    nav = computadoras.navs.get(aid)
    a['navegador'] = {'abierto': bool(nav and nav.abierto), 'control': nav.control if nav else 'agente'}
    esc = escritorios.items.get(aid)
    a['escritorio'] = {'activo': bool(esc and esc.activo), 'control': esc.control if esc else 'agente'}
    a['pantalla_en_uso'] = (computadoras.pantalla.en_uso_por() or {}).get('id') == aid
    a['espera_control'] = motor.control_esperado(aid)
    return a


@router.get('/api/bots/opciones')
async def opciones():
    return {'colores': list(A.COLORES), 'formas': list(A.FORMAS), 'modelos': M.MODELOS_CLAUDE,
            'clis': list(A.CLIS),
            'motores': [{'id': c, 'nombre': M.NOMBRES[c], 'instalado': M.instalado(c)} for c in M.MOTORES],
            'pantalla': backend_pantalla(), 'carpeta_base': A.CARPETA_BASE,
            'categorias': list(A.F.CATEGORIAS), 'permisos_defecto': A.F.PERMISOS_DEFECTO}


@router.get('/api/bots/modelos')
async def modelos(cli: str = 'claude', refrescar: bool = False):
    """Los modelos del motor: Claude (fijos) u OpenCode (`opencode models`, los
    gratis primero — DeepSeek Flash Free, etc.)."""
    if cli not in M.MOTORES:
        raise HTTPException(400, 'Motor desconocido.')
    return await asyncio.to_thread(M.modelos, cli, refrescar)


@router.get('/api/bots/modelos/todos')
async def modelos_todos(refrescar: bool = False):
    """Lo que la persona puede elegir, agrupado por compañía (suscripción de Claude +
    todo lo que OpenCode ve con lo conectado), cada grupo con su motor."""
    return await asyncio.to_thread(M.modelos_agrupados, refrescar)


# ─── Compañías de modelos (⚙ → Modelos) ───────────────────────────────────────

@router.get('/api/bots/proveedores')
async def proveedores(detectar: bool = False):
    out = {'proveedores': await asyncio.to_thread(PV.estado),
           'opencode': M.instalado('opencode'), 'claude': M.instalado('claude')}
    if detectar:
        out['locales'] = await asyncio.to_thread(PV.detectar_locales)
    return out


@router.post('/api/bots/proveedores', status_code=201)
async def proveedor_propio(datos: dict = Body(...)):
    """Un servicio compatible con OpenAI que no está en la lista."""
    pid = PV.slug_propio(datos.get('nombre'))
    try:
        return await asyncio.to_thread(PV.guardar, pid, datos)
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.put('/api/bots/proveedores/{pid}')
async def proveedor_guardar(pid: str, datos: dict = Body(...)):
    try:
        return await asyncio.to_thread(PV.guardar, pid, datos)
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.delete('/api/bots/proveedores/{pid}')
async def proveedor_borrar(pid: str):
    if not await asyncio.to_thread(PV.borrar, pid):
        raise HTTPException(404, 'Esa compañía no estaba conectada desde Jarvis.')
    return {'ok': True}


@router.post('/api/bots/proveedores/{pid}/probar')
async def proveedor_probar(pid: str, datos: dict = Body(default={})):
    datos = datos or {}
    return await asyncio.to_thread(PV.probar, pid, datos.get('clave'), datos.get('base_url'))


@router.get('/api/bots')
async def listar():
    out = []
    for a in A.listar():
        _vivo(a)
        pend = motor.pendientes(a['id'])
        a['aprobacion'] = pend[0] if pend else None
        v = motor.vivo(a['id'])
        a['paso_actual'] = (v['pasos'][-1]['titulo'] if v and v['pasos'] else None)
        out.append(a)
    return {'agentes': out}


@router.post('/api/bots', status_code=201)
async def crear(datos: dict = Body(...)):
    try:
        a = A.crear(datos)
    except ValueError as e:
        raise HTTPException(400, str(e))
    await broadcaster.broadcast_global({'type': 'agentes_lista'})
    return _vivo(a)


@router.get('/api/bots/{aid}')
async def detalle(aid: int):
    a = _vivo(_agente(aid))
    a['mensajes'] = A.mensajes(aid)
    a['turno'] = motor.vivo(aid)
    a['aprobaciones'] = motor.pendientes(aid)
    a['cola'] = motor.cola(aid)
    return a


@router.get('/api/bots/{aid}/mensajes')
async def mensajes(aid: int, antes: int = None, n: int = 80):
    _agente(aid)
    return {'mensajes': A.mensajes(aid, antes, max(1, min(n, 200)))}


@router.patch('/api/bots/{aid}')
async def editar(aid: int, datos: dict = Body(...)):
    _agente(aid)
    try:
        a = A.actualizar(aid, datos)
    except ValueError as e:
        raise HTTPException(400, str(e))
    await broadcaster.broadcast_global({'type': 'agentes_lista'})
    return _vivo(a)


@router.delete('/api/bots/{aid}')
async def borrar(aid: int):
    _agente(aid)
    await motor.parar(aid, esperar=True)
    await computadoras.olvidar(aid)
    await escritorios.olvidar(aid)
    A.borrar(aid)
    await broadcaster.broadcast_global({'type': 'agentes_lista'})
    return {'ok': True}


@router.delete('/api/bots/{aid}/chat')
async def borrar_chat(aid: int):
    """«Borrar el chat»: la conversación y la sesión del CLI empiezan de cero
    (la memoria y la identidad quedan)."""
    _agente(aid)
    await motor.parar(aid, esperar=True)      # el turno cortado guarda ANTES de borrar
    conn = A.get_db()
    try:
        conn.execute('DELETE FROM agente_mensajes WHERE agente_id=?', (aid,))
        conn.execute("UPDATE agentes SET sesion='', leido_hasta=0 WHERE id=?", (aid,))
        conn.commit()
    finally:
        conn.close()
    await broadcaster.broadcast_global({'type': 'agentes_lista'})
    return {'ok': True}


@router.post('/api/bots/{aid}/mensajes', status_code=201)
async def enviar(aid: int, datos: dict = Body(...)):
    try:
        return await motor.enviar(aid, datos.get('texto'))
    except ValueError as e:
        raise HTTPException(400, str(e))
    except LookupError as e:
        raise HTTPException(404, str(e))


@router.post('/api/bots/{aid}/parar')
async def parar(aid: int):
    _agente(aid)
    return {'ok': await motor.parar(aid, devolver=True)}


@router.post('/api/bots/{aid}/leido')
async def leido(aid: int):
    _agente(aid)
    A.marcar_leido(aid)
    return {'ok': True}


@router.delete('/api/bots/{aid}/cola/{mid}')
async def quitar_de_cola(aid: int, mid: int):
    if not await motor.quitar_de_cola(aid, mid):
        raise HTTPException(404, 'Ese mensaje ya no está en la cola.')
    return {'ok': True}


@router.post('/api/bots/{aid}/cola/{mid}/ya')
async def enviar_ya(aid: int, mid: int):
    if not await motor.enviar_ya(aid, mid):
        raise HTTPException(404, 'Ese mensaje ya no está en la cola.')
    return {'ok': True}


@router.post('/api/bots/{aid}/aprobaciones/{apid}')
async def aprobar(aid: int, apid: str, datos: dict = Body(...)):
    if not motor.responder(aid, apid, str(datos.get('decision') or ''), str(datos.get('motivo') or '')):
        raise HTTPException(404, 'Esa aprobación ya no está pendiente.')
    return {'ok': True}


@router.post('/api/bots/{aid}/memoria', status_code=201)
async def memoria_agregar(aid: int, datos: dict = Body(...)):
    _agente(aid)
    texto = str(datos.get('texto') or '').strip()[:500]
    if not texto:
        raise HTTPException(400, 'El recuerdo está vacío.')
    import secrets
    mem = A.memoria(aid) + [{'id': secrets.token_hex(3), 'texto': texto, 'ts': A.ahora_iso()}]
    A.guardar_memoria(aid, mem)
    return {'memoria': A.memoria(aid)}


@router.delete('/api/bots/{aid}/memoria/{mid}')
async def memoria_borrar(aid: int, mid: str):
    _agente(aid)
    A.guardar_memoria(aid, [m for m in A.memoria(aid) if m.get('id') != mid])
    return {'memoria': A.memoria(aid)}


# ─── La computadora ───────────────────────────────────────────────────────────

@router.get('/api/bots/{aid}/computadora')
async def computadora(aid: int):
    """Navegador (con pestañas, diálogo y «necesita»), pantalla, escritorio
    virtual y partes (core/agentes_computadora.info_agente)."""
    from plotspace.core.agentes_computadora import info_agente
    return await info_agente(_agente(aid))


@router.post('/api/bots/{aid}/control')
async def control(aid: int, datos: dict = Body(...)):
    """Tomar/devolver el control. `fuente`: navegador (defecto) | escritorio."""
    _agente(aid)
    fuente = 'escritorio' if datos.get('fuente') == 'escritorio' else 'navegador'
    obj = escritorios.de(aid) if fuente == 'escritorio' else computadoras.nav(aid)
    if datos.get('accion') == 'tomar':
        obj.tomar()
    else:
        obj.devolver()
    await broadcaster.broadcast_global({'type': 'agente_control', 'agente_id': aid, 'quien': obj.control,
                                        'fuente': fuente})
    return {'quien': obj.control, 'fuente': fuente}


@router.get('/api/bots/{aid}/escritorio')
async def escritorio(aid: int):
    """Una captura de la pantalla de la persona (vista «Computadora» del panel)."""
    a = _agente(aid)
    if not a['computadora']:
        raise HTTPException(403, 'Este agente no usa la computadora.')
    if not backend_pantalla():
        raise HTTPException(409, 'No hay cómo capturar la pantalla en esta máquina.')
    try:
        img, w, h = await computadoras.pantalla.capturar()
    except Exception as e:
        raise HTTPException(500, str(e)[:300])
    return {'img': img, 'w': w, 'h': h}


@router.websocket('/ws/bots/{aid}/pantalla')
async def ws_pantalla(websocket: WebSocket, aid: int):
    """Vista en vivo del navegador del agente: frames + url + quién tiene el
    control. Con el control tomado, el mouse/teclado de la persona va a la página.
    `?fuente=escritorio` = su escritorio virtual (con control); `?fuente=pantalla`
    = la pantalla de la persona (sólo mirar). Cada frame lleva `fuente`."""
    ok, codigo = jarvis_auth.ws_permitido(websocket)
    if not ok:
        await websocket.close(code=codigo)
        return
    agente = A.obtener(aid)
    if not agente:
        await websocket.close(code=4404)
        return
    fuente = websocket.query_params.get('fuente') or 'navegador'
    if fuente != 'navegador':          # escritorio virtual propio / pantalla de la persona
        from plotspace.core.agentes_escritorio import servir_ws
        await servir_ws(websocket, aid, fuente, agente)
        return
    await websocket.accept()
    nav = computadoras.nav(aid)
    cola: asyncio.Queue = asyncio.Queue(maxsize=4)
    try:
        if not nav.abierto:
            await computadoras.reservar(aid)
        await nav.mirar(cola)
    except Exception as e:
        await websocket.send_json({'t': 'err', 'msg': f'no se pudo abrir el navegador: {e}'})
        await websocket.close()
        return
    fin = asyncio.Event()

    async def leer():
        try:
            async for msg in websocket.iter_json():
                if msg.get('t') == 'tomar':
                    nav.tomar()
                elif msg.get('t') == 'devolver':
                    nav.devolver()
                else:
                    await nav.input_persona(msg)
        except Exception:
            pass
        finally:
            fin.set()

    tarea = asyncio.create_task(leer())
    try:
        while not fin.is_set():
            try:
                item = await asyncio.wait_for(cola.get(), timeout=0.25)
            except asyncio.TimeoutError:
                continue
            await websocket.send_json(item)
    except (WebSocketDisconnect, RuntimeError):
        pass
    except Exception:
        pass
    finally:
        tarea.cancel()
        await nav.dejar_de_mirar(cola)


# ─── Puente MCP (lo llama el CLI del agente) ──────────────────────────────────

def _token_ok(aid: int, request: Request):
    if not motor.token_valido(aid, request.headers.get('x-jarvis-agente')):
        raise HTTPException(403, 'Token de agente inválido.')


@router.get('/api/bots/{aid}/mcp/herramientas')
async def mcp_herramientas(aid: int, request: Request):
    _token_ok(aid, request)
    return {'tools': H.catalogo(_agente(aid))}


@router.post('/api/bots/{aid}/mcp/llamar')
async def mcp_llamar(aid: int, request: Request, datos: dict = Body(...)):
    _token_ok(aid, request)
    return await H.llamar(motor, _agente(aid), str(datos.get('nombre') or ''), datos.get('args') or {})


async def cerrar_todo():
    await motor.cerrar_todo()
    await computadoras.cerrar_todo()
    await escritorios.cerrar_todo()
