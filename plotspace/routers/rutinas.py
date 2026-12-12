"""JARVIS — API de las Rutinas y Vigilancias de los Agentes.

  /api/bots/{aid}/rutinas          lista · crear (horario, una_vez, webhook, correo, pagina)
  /api/bots/{aid}/vigilancias      las rutinas correo/página del agente + sus últimos hallazgos
  /api/rutinas/{rid}               ver · editar (el disparador no cambia) · borrar
  /api/rutinas/{rid}/ejecuciones   «Ejecutar ahora» / Probar (202) · las últimas 20
  /api/rutinas/{rid}/webhook       URL nueva (el token se ve UNA vez)
  /api/rutinas/{rid}/hallazgos     lo último que encontró una vigilancia
  /api/rutinas/proximas            «Próximas» de todos los agentes (Grok Upcoming)
  /api/rutinas/vista-previa        un cron o una fecha → palabras + las próximas 5
  /api/rutinas/zona                la zona horaria de la persona (la manda el navegador)
  /api/correo/proveedores          Gmail, iCloud, … con la ayuda de cada uno
  /api/correo/conexiones[/{cid}]   bandejas IMAP: crear (con contraseña de aplicación,
                                   que nunca vuelve), editar, borrar, probar
  POST /hooks/{token}              el disparador webhook (sin sesión: el token ES el secreto)

El motor vive en core/rutinas.py, core/vigilancias.py y core/correo.py.
"""
import asyncio

from fastapi import APIRouter, Body, HTTPException, Request
from fastapi.responses import JSONResponse

from plotspace.core import agentes as A
from plotspace.core import correo as CO
from plotspace.core import cron as C
from plotspace.core import rutinas as R
from plotspace.core import vigilancias as V
from plotspace.core.idioma_ui import L

router = APIRouter(tags=['rutinas'])

MAX_WEBHOOK_BYTES = 100 * 1024


def _agente(aid: int) -> dict:
    a = A.obtener(aid)
    if not a:
        raise HTTPException(404, L('No existe ese agente.', 'No such agent.'))
    return a


def _rutina(rid: str) -> dict:
    r = R.obtener(rid)
    if not r:
        raise HTTPException(404, L('No existe esa rutina.', 'No such routine.'))
    return r


def _url_hook(request: Request, token: str) -> str:
    return str(request.base_url).rstrip('/') + '/hooks/' + token


def _con_url(request: Request, r: dict, token) -> dict:
    d = R.dto(r)
    if token:
        d['webhook_url'] = _url_hook(request, token)     # sólo en esta respuesta
    return d


# ─── Rutinas de un agente ─────────────────────────────────────────────────────

@router.get('/api/bots/{aid}/rutinas')
async def listar(aid: int):
    _agente(aid)
    return {'rutinas': [R.dto(r) for r in R.listar(aid)], 'zona': R.zona_persona(),
            'limite': R.MAX_RUTINAS}


@router.post('/api/bots/{aid}/rutinas', status_code=201)
async def crear(aid: int, request: Request, datos: dict = Body(...)):
    _agente(aid)
    try:
        r, token = R.crear(aid, datos, creada_por='persona')
    except LookupError as e:
        raise HTTPException(404, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))
    await R.emitir_cambio(aid)
    return _con_url(request, r, token)


@router.get('/api/bots/{aid}/vigilancias')
async def vigilancias(aid: int, n: int = 20):
    """Las rutinas que vigilan (correo / página) y sus últimos hallazgos."""
    _agente(aid)
    return {'vigilancias': [R.dto(r) for r in R.listar(aid, disparadores=R.VIGILANCIAS)],
            'hallazgos': V.hallazgos(aid=aid, n=n)}


@router.post('/api/bots/{aid}/vigilancias', status_code=201)
async def crear_vigilancia(aid: int, request: Request, datos: dict = Body(...)):
    if str(datos.get('disparador') or '') not in R.VIGILANCIAS:
        raise HTTPException(400, L('Una vigilancia es de correo o de página.', 'A watch is for mail or a page.'))
    return await crear(aid, request, datos)


# ─── Una rutina ───────────────────────────────────────────────────────────────
# (Las rutas fijas van ANTES de /api/rutinas/{rid}.)

@router.get('/api/rutinas/proximas')
async def proximas(n: int = 20):
    return {'proximas': R.proximas(n)}


@router.get('/api/rutinas/zona')
async def ver_zona():
    return {'zona': R.zona_persona(), 'sistema': R.zona_sistema()}


@router.put('/api/rutinas/zona')
async def fijar_zona(datos: dict = Body(...)):
    try:
        return {'zona': R.fijar_zona(str(datos.get('zona') or ''))}
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.post('/api/rutinas/vista-previa')
async def vista_previa(datos: dict = Body(...)):
    """Para el editor: «Próximas: mar 08:00 · mié 08:00 …» mientras se escribe."""
    zona = str(datos.get('zona') or '') or R.zona_persona()
    if not C.zona_valida(zona):
        return {'valido': False, 'error': L('Zona horaria desconocida.', 'Unknown time zone.')}
    try:
        if datos.get('en'):
            t = C.instante_una_vez(datos.get('en'), zona)
            ts = [t] if t > R.ahora() else []
            return {'valido': bool(ts), 'error': '' if ts else L('Esa hora ya pasó.', 'That time has already passed.'),
                    'cuando_i18n': {'es': C.describir_una_vez(t, zona, 'es'), 'en': C.describir_una_vez(t, zona, 'en')},
                    'proximas': [R.iso(x) for x in ts],
                    'proximas_texto': {'es': [C.fecha_corta(x, zona, 'es') for x in ts],
                                       'en': [C.fecha_corta(x, zona, 'en') for x in ts]}}
        c = C.parsear(datos.get('cron'))
        demasiado = R.motivo_frecuencia(c)
        if demasiado:
            return {'valido': False, 'error': demasiado}
        ts = C.proximas(c, zona, R.ahora(), 5)
    except C.CronInvalido as e:
        return {'valido': False, 'error': L(e.es, e.en)}
    except ValueError:
        return {'valido': False, 'error': L('No entiendo la fecha: usá AAAA-MM-DDTHH:MM.',
                                            "I can't read that date: use YYYY-MM-DDTHH:MM.")}
    return {'valido': bool(ts), 'error': '' if ts else L('Ese horario nunca corre.', 'That schedule never runs.'),
            'cuando_i18n': {'es': C.describir(c.original, 'es'), 'en': C.describir(c.original, 'en')},
            'proximas': [R.iso(x) for x in ts],
            'proximas_texto': {'es': [C.fecha_corta(x, zona, 'es') for x in ts],
                               'en': [C.fecha_corta(x, zona, 'en') for x in ts]}}


@router.get('/api/rutinas/{rid}')
async def ver(rid: str):
    return R.dto(_rutina(rid))


@router.patch('/api/rutinas/{rid}')
async def editar(rid: str, datos: dict = Body(...)):
    r = _rutina(rid)
    try:
        r = R.actualizar(rid, datos)
    except LookupError as e:
        raise HTTPException(404, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))
    await R.emitir_cambio(r['agente_id'])
    return R.dto(r)


@router.post('/api/rutinas/{rid}/silenciar')
async def silenciar(rid: str, datos: dict = Body(default={})):
    """«Silenciar 1 h»: pausa la vigilancia y el server la reanuda sola al vencer."""
    r = _rutina(rid)
    try:
        r = R.silenciar(rid, (datos or {}).get('minutos', 60))
    except LookupError as e:
        raise HTTPException(404, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))
    await R.emitir_cambio(r['agente_id'])
    return R.dto(r)


@router.delete('/api/rutinas/{rid}')
async def borrar(rid: str):
    r = _rutina(rid)
    R.borrar(rid)
    await R.emitir_cambio(r['agente_id'])
    return {'ok': True}


@router.post('/api/rutinas/{rid}/ejecuciones', status_code=202)
async def ejecutar_ahora(rid: str):
    """«Ejecutar ahora» / «Probar» (Grok Test): hace el trabajo de verdad, aunque
    la rutina esté pausada. Una vigilancia revisa YA y, si no hay nada nuevo,
    trabaja con lo último que hay."""
    r = _rutina(rid)
    if r['disparador'] in R.VIGILANCIAS:
        try:
            res = await V.probar_rutina(r)
        except LookupError as e:
            raise HTTPException(409, str(e))
        return {'resultado': res, 'ejecucion': res.get('ejecucion')}
    payload = '(prueba manual desde Jarvis: no hay cuerpo)' if r['disparador'] == 'webhook' else None
    e = await R.disparar(r, 'manual', payload=payload)
    return {'ejecucion': e}


@router.get('/api/rutinas/{rid}/ejecuciones')
async def ejecuciones(rid: str, n: int = R.MAX_EJECUCIONES):
    _rutina(rid)
    return {'ejecuciones': R.ejecuciones(rid, n)}


@router.post('/api/rutinas/{rid}/webhook')
async def regenerar_webhook(rid: str, request: Request):
    r = _rutina(rid)
    try:
        token = R.regenerar_webhook(rid)
    except LookupError as e:
        raise HTTPException(400, str(e))
    await R.emitir_cambio(r['agente_id'])
    return {'webhook_url': _url_hook(request, token), 'pista': token[-4:]}


@router.get('/api/rutinas/{rid}/hallazgos')
async def hallazgos(rid: str, n: int = 20):
    _rutina(rid)
    return {'hallazgos': V.hallazgos(rid=rid, n=n)}


# ─── Correo: proveedores y conexiones ─────────────────────────────────────────

@router.get('/api/correo/proveedores')
async def proveedores():
    return {'proveedores': CO.proveedores_publicos(),
            'privacidad': {'es': 'Jarvis revisa tu bandeja desde esta computadora. No marca nada como leído ni '
                                 'borra nada. Al agente le llegan sólo remitente, asunto y las primeras líneas, '
                                 'y sólo cuando hay algo nuevo.',
                           'en': 'Jarvis checks your inbox from this computer. It never marks anything as read '
                                 'or deletes anything. The agent only gets the sender, subject and first lines, '
                                 'and only when something new arrives.'}}


@router.get('/api/correo/conexiones')
async def conexiones():
    return {'conexiones': [CO.dto_conexion(c) for c in CO.listar_conexiones()]}


@router.post('/api/correo/conexiones', status_code=201)
async def crear_conexion(datos: dict = Body(...)):
    probar = bool(datos.get('probar', True))
    try:
        v = CO.validar_conexion(datos)
    except ValueError as e:
        raise HTTPException(400, str(e))
    if probar:
        prueba = await asyncio.to_thread(CO.probar, {**v, 'id': 'mail_nueva'}, v['_clave'])
        if not prueba['ok']:
            return JSONResponse(status_code=400, content={'detail': prueba['detalle'], 'prueba': prueba})
    c = CO.crear_conexion(datos)
    return CO.dto_conexion(c)


@router.post('/api/correo/conexiones/probar')
async def probar_sin_guardar(datos: dict = Body(...)):
    """«Probar conexión» del asistente, antes de guardar (la contraseña no se guarda)."""
    try:
        v = CO.validar_conexion(datos)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return await asyncio.to_thread(CO.probar, {**v, 'id': 'mail_prueba'}, v['_clave'])


@router.get('/api/correo/conexiones/{cid}')
async def ver_conexion(cid: str):
    c = CO.obtener_conexion(cid)
    if not c:
        raise HTTPException(404, L('No existe esa conexión.', 'No such connection.'))
    return CO.dto_conexion(c)


@router.patch('/api/correo/conexiones/{cid}')
async def editar_conexion(cid: str, datos: dict = Body(...)):
    try:
        c = CO.actualizar_conexion(cid, datos)
    except LookupError as e:
        raise HTTPException(404, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))
    V._prox_correo.pop(cid, None)          # que se revise en el próximo tick
    await A.motor._emit({'type': 'conexion_estado', 'id': cid, 'estado': c['estado'], 'detalle': c['detalle']})
    return CO.dto_conexion(c)


@router.delete('/api/correo/conexiones/{cid}')
async def borrar_conexion(cid: str, forzar: bool = False):
    c = CO.obtener_conexion(cid)
    if not c:
        raise HTTPException(404, L('No existe esa conexión.', 'No such connection.'))
    usan = CO.rutinas_de_conexion(cid)
    if usan and not forzar:
        return JSONResponse(status_code=409, content={
            'detail': L('Hay rutinas que vigilan este correo: borralas o pasá ?forzar=1 (se pausan).',
                        'Some routines watch this mailbox: delete them or pass ?forzar=1 (they get paused).'),
            'rutinas': usan})
    for u in usan:
        R.set_rutina(u['id'], activa=0, estado='sin_conexion',
                     detalle=L('Se quitó el correo que vigilaba.', 'The mailbox it watched was removed.'))
        await R.emitir_cambio(u['agente_id'])
    CO.borrar_conexion(cid)
    return {'ok': True}


@router.post('/api/correo/conexiones/{cid}/probar')
async def probar_conexion(cid: str):
    c = CO.obtener_conexion(cid)
    if not c:
        raise HTTPException(404, L('No existe esa conexión.', 'No such connection.'))
    res = await asyncio.to_thread(CO.probar, c)
    if res['ok'] and c['estado'] != 'ok':
        # «Probar» después de arreglar la contraseña: se reanuda.
        CO.set_conexion(cid, estado='ok', detalle='', fallas=0)
        V._prox_correo.pop(cid, None)
        await A.motor._emit({'type': 'conexion_estado', 'id': cid, 'estado': 'ok', 'detalle': ''})
    return res


# ─── El disparador webhook ────────────────────────────────────────────────────
# Sin sesión ni token de acceso a propósito (core/auth.es_ruta_webhook): quien
# llama es un script, n8n o un hook de git, y el token de 256 bits en la URL ES
# la credencial. Sólo encola una corrida con el cuerpo como DATOS y no devuelve
# nada del agente. Desconocido → 404, pausada → 409, 60/min, cuerpo ≤ 100 KB.

@router.post('/hooks/{token}', status_code=202)
async def hook(token: str, request: Request):
    r = R.por_token(token)
    if not r:
        raise HTTPException(404, 'Not found')
    if not r['activa']:
        raise HTTPException(409, 'Routine paused')
    largo = request.headers.get('content-length')
    if largo and largo.isdigit() and int(largo) > MAX_WEBHOOK_BYTES:
        raise HTTPException(413, 'Body too large')
    cuerpo = b''
    async for trozo in request.stream():
        cuerpo += trozo
        if len(cuerpo) > MAX_WEBHOOK_BYTES:
            raise HTTPException(413, 'Body too large')
    if not R.cupo_webhook(r['id']):
        raise HTTPException(429, 'Too many requests')
    e = await R.disparar(r, 'webhook', payload=cuerpo.decode('utf-8', 'replace'))
    return {'queued': e['estado'] == 'en_cola', 'estado': e['estado']}
