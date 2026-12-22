"""The Chat view of a terminal (core/conversacion): what an open Chat receives, what the person does in it, and what
the CLI's hooks bring. The CLI stays in its tmux: nothing here starts, restarts or replaces it."""
import asyncio
import re
from typing import Optional

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field

from plotspace.core import auth as jarvis_auth
from plotspace.core.conversacion import comandos, envio, lectores, pendientes, sala, seguidor, sesiones, vinculo
from plotspace.core.idioma_ui import L

router = APIRouter()

_MODELO = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._\[\]-]{0,80}$')
_ESFUERZOS = ('low', 'medium', 'high', 'xhigh', 'max', 'auto')
_MODOS = ('default', 'acceptEdits', 'plan', 'auto')


# ─── What an open Chat receives ──────────────────────────────────────────────

@router.websocket('/ws/conversacion/{terminal_id}')
async def ws_conversacion(ws: WebSocket, terminal_id: int):
    ok, codigo = jarvis_auth.ws_permitido(ws)
    if not ok:
        await ws.close(code=codigo)
        return
    await ws.accept()
    par = await sala.abrir(terminal_id)
    if not par:
        await ws.close(code=4404, reason='terminal')
        return
    s, cliente = par

    async def enviar():
        while True:
            await ws.send_json(await cliente.cola.get())

    t = asyncio.create_task(enviar())
    try:
        while True:                          # nothing to receive: this only notices that the page left
            await ws.receive_text()
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        t.cancel()
        await s.salir(cliente)


async def _terminal(terminal_id: int) -> dict:
    f = await asyncio.to_thread(vinculo.ficha, terminal_id)
    if not f:
        raise HTTPException(404, L('Esa terminal no está abierta', "That terminal isn't open"))
    return f


async def _transcripcion(terminal_id: int):
    f = await _terminal(terminal_id)
    s = sala.de(terminal_id)
    ruta = s.ruta if s and s.ruta else await asyncio.to_thread(vinculo.ruta_de, f['cli'], f['sesion'])
    if not ruta or f['cli'] not in lectores.LECTORES:
        raise HTTPException(404, L('Todavía no hay conversación', 'There is no conversation yet'))
    return f['cli'], ruta


@router.get('/api/terminals/{terminal_id}/conversacion')
async def pagina_anterior(terminal_id: int, antes: int):
    """The turns before `antes` (a value this API gave): {items, antes}."""
    cli, ruta = await _transcripcion(terminal_id)
    return await asyncio.to_thread(seguidor.pagina, ruta, cli, antes)


@router.get('/api/terminals/{terminal_id}/conversacion/paso')
async def paso_entero(terminal_id: int, ref: str):
    """The whole diff or output of a step: `ref` is the item's, joined with a comma."""
    m = re.fullmatch(r'(\d{1,15}),(\d{1,9})', ref)
    if not m:
        raise HTTPException(400)
    pos, largo = int(m[1]), int(m[2])
    cli, ruta = await _transcripcion(terminal_id)
    fila = await asyncio.to_thread(seguidor.fila_en, ruta, pos, largo)
    if fila is None:
        raise HTTPException(404, L('Ese paso ya no está', 'That step is gone'))
    return lectores.detalle(cli, fila)


@router.get('/api/terminals/{terminal_id}/conversacion/comandos')
async def lista_de_comandos(terminal_id: int):
    """The «/» commands of that CLI: its own, the project's and the person's."""
    f = await _terminal(terminal_id)
    return {'comandos': await asyncio.to_thread(comandos.listar, f['cli'], f['ruta_proyecto'])}


@router.get('/api/projects/{project_id}/sesiones')
async def conversaciones_anteriores(project_id: int):
    """What the person already talked about in this folder with Claude Code or Codex, to pick one up in a new terminal
    (`reanudar` when creating it): [{id, cli, titulo, ts, abierta?}], newest first."""
    def leer():
        from plotspace.core.database import get_db
        conn = get_db()
        try:
            f = conn.execute('SELECT ruta FROM projects WHERE id = ?', (project_id,)).fetchone()
        finally:
            conn.close()
        return sesiones.listar(f['ruta']) if f else None
    lista = await asyncio.to_thread(leer)
    if lista is None:
        raise HTTPException(404, L('Proyecto no encontrado', 'Project not found'))
    return lista


# ─── What the person does ────────────────────────────────────────────────────

class Mensaje(BaseModel):
    texto: str = Field('', max_length=400_000)
    comando: bool = False
    adjuntos: list = []


@router.post('/api/terminals/{terminal_id}/conversacion/mensaje')
async def mandar_mensaje(terminal_id: int, m: Mensaje):
    """{ok, estado, motivo, pantalla?}: see envio.enviar."""
    f = await _terminal(terminal_id)
    if m.comando and m.texto.strip()[:1] not in (('/', '!') if f['cli'] == 'claude' else ('/',)):
        raise HTTPException(400, L('Un comando empieza con /', 'A command starts with /'))
    r = await envio.enviar(terminal_id, m.texto, comando=m.comando, adjuntos=m.adjuntos)
    sala.despertar(terminal_id)
    return r


@router.post('/api/terminals/{terminal_id}/conversacion/interrumpir')
async def interrumpir(terminal_id: int):
    await _terminal(terminal_id)
    r = await envio.interrumpir(terminal_id)
    if not r['ok']:
        raise HTTPException(409, L('Hay una pregunta abierta: contestala primero', 'There is an open question: answer it first'))
    return r


class Respuesta(BaseModel):
    pendiente_id: str = Field(max_length=80)
    decision: Optional[str] = None           # permitir | siempre | negar (a hook's request)
    mensaje: Optional[str] = Field(None, max_length=4000)
    respuestas: Optional[dict] = None        # {question: answer | [answers]}
    modo: Optional[str] = None               # with a plan: how to go on
    detener: bool = False                    # with «negar»: stop the turn too
    tecla: Optional[str] = Field(None, max_length=10)       # a question read from the screen
    texto: Optional[str] = Field(None, max_length=2000)


@router.post('/api/terminals/{terminal_id}/conversacion/responder')
async def responder(terminal_id: int, r: Respuesta):
    """Answers what `pendiente` showed. 409 = it is no longer the open one (answered in the terminal, or another
    question came up)."""
    await _terminal(terminal_id)
    cambio = HTTPException(409, L('Esa pregunta ya no está abierta', 'That question is no longer open'))
    s = sala.de(terminal_id)
    if r.decision is not None:
        p = pendientes.buscar(terminal_id, r.pendiente_id)
        if not p:
            raise cambio
        v = pendientes.veredicto(p, r.decision, r.mensaje, r.respuestas, r.modo, r.detener)
        if v is None:
            raise HTTPException(400, L('Falta contestar algo', 'Something is left to answer'))
        pendientes.cerrar(p, v)
        if s:
            s.retener()
    else:
        res = await envio.responder(terminal_id, r.tecla, r.texto, firma=r.pendiente_id)
        if res['estado'] == 'invalida':
            raise HTTPException(400, L('Respuesta vacía o tecla no válida', 'Empty answer or invalid key'))
        if res['estado'] == 'cambio':
            raise cambio
        if not res['ok']:
            raise HTTPException(409, res['motivo'])
        if s:
            s.retener()
    sala.despertar(terminal_id)
    return {'ok': True}


class Modo(BaseModel):
    modo: str


@router.post('/api/terminals/{terminal_id}/conversacion/modo')
async def poner_modo(terminal_id: int, m: Modo):
    f = await _terminal(terminal_id)
    if f['cli'] != 'claude' or m.modo not in _MODOS:
        raise HTTPException(400, L('Ese modo no se puede poner desde acá', "That mode can't be set from here"))
    return await envio.cambiar_modo(terminal_id, m.modo)


class Modelo(BaseModel):
    modelo: Optional[str] = None
    esfuerzo: Optional[str] = None


@router.post('/api/terminals/{terminal_id}/conversacion/modelo')
async def poner_modelo(terminal_id: int, m: Modelo):
    """Claude Code keeps the choice as the default of the NEXT sessions too: the Chat says so."""
    f = await _terminal(terminal_id)
    if (f['cli'] != 'claude' or not (m.modelo or m.esfuerzo) or (m.modelo and not _MODELO.match(m.modelo))
            or (m.esfuerzo and m.esfuerzo not in _ESFUERZOS)):
        raise HTTPException(400, L('Ese modelo no se puede poner desde acá', "That model can't be set from here"))
    return await envio.cambiar_modelo(terminal_id, m.modelo, m.esfuerzo)


# ─── What the hooks bring (scripts/jarvis_permiso_hook.py) ───────────────────

class Permiso(BaseModel):
    terminal_id: int
    session_id: Optional[str] = None
    tool_name: Optional[str] = None
    tool_input: Optional[dict] = None
    permission_suggestions: Optional[list] = None


@router.post('/api/swarm/permiso')
async def permiso_nuevo(p: Permiso):
    """→ {id} to wait for the verdict, or {} at once when nobody has the Chat open."""
    if not sala.mirando(p.terminal_id):
        return {}
    n = pendientes.registrar(p.terminal_id, p.model_dump())
    if not n:
        return {}
    s = sala.de(p.terminal_id)
    if n.sesion and n.sesion != s.sesion:
        s.pedir_revinculo()
    s.despierta.set()
    return {'id': n.id}


@router.get('/api/swarm/permiso/{pid}')
async def permiso_espera(pid: str, espera: float = 2.0):
    """{sigue: true} = ask again · {salida} = print it (empty = no opinion) · 404 = leave."""
    r = await pendientes.esperar(pid, espera)
    if r is None:
        raise HTTPException(404)
    return r
