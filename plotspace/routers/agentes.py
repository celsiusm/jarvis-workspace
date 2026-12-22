"""JARVIS — API de los Agentes persistentes (`/api/bots`, `/ws/bots/{id}/pantalla`).

La sección «Agentes» (frontend/sections/agentes/) habla sólo con este router:
  · CRUD del agente (identidad, instrucciones, modelo, carpeta, permisos)
  · la conversación: enviar, parar, cola (quitar · enviar ya), aprobar
  · la computadora: estado, tomar/devolver el control, vista en vivo por WS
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
from plotspace.core import agentes_vista as VI
from plotspace.core.agentes_escritorio import escritorios
from plotspace.core.agentes_pc import computadoras
from plotspace.core.events import broadcaster
from plotspace.core.idioma_ui import L

router = APIRouter(tags=['agentes'])
motor = A.motor
motor.emitir = broadcaster.broadcast_global


def _agente(aid) -> dict:
    a = A.obtener(aid)
    if not a:
        raise HTTPException(404, L('No existe ese agente.', 'No such agent.'))
    return a


def _vivo(a: dict) -> dict:
    aid = a['id']
    a['estado_vivo'] = motor.estado(aid)
    a['en_cola'] = motor.en_cola(aid)
    a['pendientes'] = len(motor.pendientes(aid))
    nav, esc = computadoras.navs.get(aid), escritorios.items.get(aid)
    a['computadora'] = {'prendida': bool((esc and esc.activo) or (nav and nav.abierto)), 'control': VI.de(aid)[1].quien}
    a['espera_control'] = motor.control_esperado(aid)
    return a


@router.get('/api/bots/opciones')
async def opciones():
    return {'colores': list(A.COLORES), 'formas': list(A.FORMAS), 'modelos': M.MODELOS_CLAUDE,
            'clis': list(A.CLIS),
            'motores': [{'id': c, 'nombre': M.NOMBRES[c], 'instalado': M.instalado(c)} for c in M.MOTORES],
            'carpeta_base': A.CARPETA_BASE,
            'categorias': list(A.F.CATEGORIAS), 'permisos_defecto': A.F.PERMISOS_DEFECTO,
            'aislamiento': await asyncio.to_thread(A.I.estado)}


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
        raise HTTPException(404, L('Esa compañía no estaba conectada desde Jarvis.', 'That company was not connected from Jarvis.'))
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
        raise HTTPException(404, L('Ese mensaje ya no está en la cola.', 'That message is no longer in the queue.'))
    return {'ok': True}


@router.post('/api/bots/{aid}/cola/{mid}/ya')
async def enviar_ya(aid: int, mid: int):
    if not await motor.enviar_ya(aid, mid):
        raise HTTPException(404, L('Ese mensaje ya no está en la cola.', 'That message is no longer in the queue.'))
    return {'ok': True}


@router.post('/api/bots/{aid}/aprobaciones/{apid}')
async def aprobar(aid: int, apid: str, datos: dict = Body(...)):
    if not motor.responder(aid, apid, str(datos.get('decision') or ''), str(datos.get('motivo') or '')):
        raise HTTPException(404, L('Esa aprobación ya no está pendiente.', 'That approval is no longer pending.'))
    return {'ok': True}


@router.post('/api/bots/{aid}/memoria', status_code=201)
async def memoria_agregar(aid: int, datos: dict = Body(...)):
    _agente(aid)
    texto = str(datos.get('texto') or '').strip()[:500]
    if not texto:
        raise HTTPException(400, L('El recuerdo está vacío.', 'The memory is empty.'))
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
    """Si está prendida, dónde está su navegador, quién tiene el control y qué le falta
    a esta máquina (core/agentes_computadora.info_agente)."""
    from plotspace.core.agentes_computadora import info_agente
    return await info_agente(_agente(aid))


@router.post('/api/bots/{aid}/control')
async def control(aid: int, datos: dict = Body(...)):
    """Tomar/devolver el control de su computadora (una sola: navegador y programas)."""
    _agente(aid)
    return {'quien': await _control(aid, datos.get('accion') == 'tomar')}


async def _control(aid: int, tomar: bool) -> str:
    ctl = VI.de(aid)[1]
    if tomar:
        ctl.tomar()
    else:
        nav = computadoras.navs.get(aid)
        if nav:
            await nav.devolver()             # el agente sigue en la pestaña que quedó a la vista
        else:
            ctl.devolver()
    await broadcaster.broadcast_global({'type': 'agente_control', 'agente_id': aid, 'quien': ctl.quien,
                                        'esperando': ctl.esperando})
    return ctl.quien


@router.post('/api/bots/{aid}/computadora')
async def computadora_accion(aid: int, datos: dict = Body(...)):
    """{accion: 'abrir', app: navegador|terminal|archivos} · {accion: 'apagar'}."""
    _agente(aid)
    accion = str(datos.get('accion') or '')
    if accion == 'apagar':
        await computadoras.dormir(aid)
        return {'ok': True}
    if accion != 'abrir':
        raise HTTPException(400, 'accion: abrir | apagar')
    app = str(datos.get('app') or 'navegador')
    try:
        if escritorios.disponible():
            await escritorios.de(aid).abrir(app)
        else:
            nav = computadoras.nav(aid)
            await nav.asegurar()
            if app == 'archivos':
                await nav.ver_archivos()
    except (RuntimeError, ValueError) as e:
        raise HTTPException(409, str(e)[:300])
    return {'ok': True}


@router.websocket('/ws/bots/{aid}/pantalla')
async def ws_pantalla(websocket: WebSocket, aid: int):
    """La computadora del agente en vivo (la prende si dormía). Baja: estado en JSON
    (`control`, `estado`, `nav`, `pestanas`, `dialogo`, `necesita`, `portapapeles`, `err`)
    e imagen en binario (agentes_vista.cabecera + JPEG de lo que cambió). Sube: `ok` por
    cada imagen, `tomar`/`devolver` y, con el control, mouse · wheel · key · texto ·
    pegar · copiar."""
    ok, codigo = jarvis_auth.ws_permitido(websocket)
    if not ok:
        await websocket.close(code=codigo)
        return
    if not A.obtener(aid):
        await websocket.close(code=4404)
        return
    await websocket.accept()
    from plotspace.core import agentes_computadora as C
    if not C.parte_activa('computadora'):
        await websocket.send_json({'t': 'err', 'msg': L('La computadora de los agentes está apagada en ⚙ → Agentes.',
                                                        "The agents' computer is turned off in ⚙ → Agents."), 'fatal': True})
        await websocket.close()
        return
    fuente = escritorios.de(aid) if escritorios.disponible() else computadoras.nav(aid)
    e = VI.Espectador()

    async def bajar():
        while True:
            item = await e.cola.get()
            if isinstance(item, bytes):
                await websocket.send_bytes(item)
            else:
                await websocket.send_json(item)

    async def prender():
        try:
            await fuente.mirar(e)
        except Exception as ex:
            print(f'[agentes] computadora de {aid}: {ex}')
            e.poner({'t': 'err', 'msg': L(f'No pude prender su computadora: {str(ex)[:300]}',
                                          f"I couldn't turn its computer on: {str(ex)[:300]}"), 'fatal': True})

    bajada, arranque = asyncio.create_task(bajar()), asyncio.create_task(prender())
    try:
        async for msg in websocket.iter_json():
            t = msg.get('t') if isinstance(msg, dict) else None
            if t == 'ok':
                e.recibido()
                fuente.recibido(e)
            elif t in ('tomar', 'devolver'):
                await _control(aid, t == 'tomar')
            elif t:
                await fuente.input_persona(msg)
    except (WebSocketDisconnect, RuntimeError, ValueError):
        pass
    finally:
        bajada.cancel()
        await asyncio.wait({arranque}, timeout=20)
        await fuente.dejar_de_mirar(e)
        if VI.de(aid)[1].quien == 'persona' and not VI.de(aid)[0].espectadores:
            asyncio.create_task(_devolver_si_nadie(aid))


async def _devolver_si_nadie(aid: int, espera: float = 20):
    """Cerró la pestaña con el control tomado: el agente no se queda esperando. (Recargar
    la página vuelve antes y lo conserva.)"""
    await asyncio.sleep(espera)
    if not VI.de(aid)[0].espectadores and VI.de(aid)[1].quien == 'persona':
        await _control(aid, False)


# ─── Puente MCP (lo llama el CLI del agente) ──────────────────────────────────

def _token_ok(aid: int, request: Request):
    if not motor.token_valido(aid, request.headers.get('x-jarvis-agente')):
        raise HTTPException(403, L('Token de agente inválido.', 'Invalid agent token.'))


@router.get('/api/bots/{aid}/mcp/herramientas')
async def mcp_herramientas(aid: int, request: Request):
    _token_ok(aid, request)
    return {'tools': H.catalogo(_agente(aid))}


@router.post('/api/bots/{aid}/mcp/llamar')
async def mcp_llamar(aid: int, request: Request, datos: dict = Body(...)):
    _token_ok(aid, request)
    return await H.llamar(motor, _agente(aid), str(datos.get('nombre') or ''), datos.get('args') or {})


async def al_arrancar():
    """Lo que un Jarvis que murió dejó prendido (escritorios, navegadores) se apaga."""
    from plotspace.core.agentes_escritorio import limpiar_restos
    n = await asyncio.to_thread(limpiar_restos) + await asyncio.to_thread(A.cortar_turnos_huerfanos)
    from plotspace.core.agentes_computadora import cerrar_avisos_viejos
    await asyncio.to_thread(cerrar_avisos_viejos)
    if n:
        print(f'[agentes] cerré {n} procesos que habían quedado de antes')


async def cerrar_todo():
    from plotspace.core.agentes_red import red
    await motor.cerrar_todo()
    await computadoras.cerrar_todo()
    await red.cerrar_todo()
