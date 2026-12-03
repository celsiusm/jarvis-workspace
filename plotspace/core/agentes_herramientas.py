"""JARVIS — las herramientas que Jarvis le da a cada Agente (vía su puente MCP).

  permiso             el CLI la llama ANTES de cada acción (--permission-prompt-tool):
                      decide sola o muestra la tarjeta «Permitir / Denegar» en el chat
  navegador_*         su navegador propio (core/agentes_pc.NavegadorAgente)
  pantalla_*          la computadora de la persona (sólo si está encendida y hay backend)
  recordar / olvidar  su memoria (se le inyecta en cada turno)
  pedir_a_agente      le pide algo a otro agente y espera su respuesta

`catalogo(agente)` arma la lista que ve el CLI; `llamar(motor, agente, …)`
ejecuta y devuelve un resultado MCP ({content: [...], isError}).
"""
import json
import secrets

from plotspace.core import agentes_flujo as F
from plotspace.core import rutinas_herramientas as RH      # rutina_* · correo_* (core/rutinas_herramientas.py)
from plotspace.core.agentes_pc import backend_pantalla, computadoras

_MOTIVO = {'type': 'string', 'description': 'Por qué lo hacés, en una línea (se muestra si hay que pedir permiso).'}


def _t(nombre, descripcion, props=None, req=None):
    return {'name': nombre, 'description': descripcion,
            'inputSchema': {'type': 'object', 'properties': props or {}, 'required': req or []}}


NAVEGADOR = [
    _t('navegador_abrir', 'Abre una dirección en TU navegador (persistente: tus sesiones iniciadas quedan).',
       {'url': {'type': 'string'}, 'motivo': _MOTIVO}, ['url']),
    _t('navegador_ver', 'Mira tu navegador: devuelve una captura y la lista numerada de elementos con los que '
       'podés interactuar. Usala antes de hacer clic o escribir.'),
    _t('navegador_click', 'Hace clic en un elemento por su número (de navegador_ver) o en coordenadas x, y de la captura.',
       {'ref': {'type': 'integer'}, 'x': {'type': 'number'}, 'y': {'type': 'number'},
        'doble': {'type': 'boolean'}, 'motivo': _MOTIVO}),
    _t('navegador_escribir', 'Escribe texto en un campo (por su número) o donde esté el foco.',
       {'texto': {'type': 'string'}, 'ref': {'type': 'integer'}, 'enter': {'type': 'boolean'},
        'motivo': _MOTIVO}, ['texto']),
    _t('navegador_tecla', 'Aprieta una tecla o combinación (enter, tab, esc, ctrl+a, …).',
       {'tecla': {'type': 'string'}, 'motivo': _MOTIVO}, ['tecla']),
    _t('navegador_scroll', 'Scrollea la página.',
       {'direccion': {'type': 'string', 'enum': ['abajo', 'arriba']}, 'cantidad': {'type': 'integer'}}),
    _t('navegador_atras', 'Vuelve a la página anterior.'),
]

PANTALLA = [
    _t('pantalla_ver', 'Captura la pantalla de la computadora de la persona (achicada). Las coordenadas de las '
       'otras herramientas son las de ESTA captura.', {'motivo': _MOTIVO}),
    _t('pantalla_click', 'Clic en la pantalla de la persona, en coordenadas de la última captura.',
       {'x': {'type': 'number'}, 'y': {'type': 'number'},
        'boton': {'type': 'string', 'enum': ['izquierdo', 'derecho', 'medio']},
        'doble': {'type': 'boolean'}, 'motivo': _MOTIVO}, ['x', 'y']),
    _t('pantalla_escribir', 'Escribe texto donde esté el foco en la computadora de la persona.',
       {'texto': {'type': 'string'}, 'motivo': _MOTIVO}, ['texto']),
    _t('pantalla_tecla', 'Aprieta una tecla o combinación en la computadora de la persona (enter, ctrl+c, alt+tab…).',
       {'tecla': {'type': 'string'}, 'motivo': _MOTIVO}, ['tecla']),
    _t('pantalla_scroll', 'Scrollea en un punto de la pantalla.',
       {'x': {'type': 'number'}, 'y': {'type': 'number'},
        'direccion': {'type': 'string', 'enum': ['abajo', 'arriba']}, 'cantidad': {'type': 'integer'},
        'motivo': _MOTIVO}, ['x', 'y']),
]

PROPIAS = [
    _t('permiso', 'Uso interno de Jarvis (permisos).', {'tool_name': {'type': 'string'}, 'input': {'type': 'object'}}),
    _t('recordar', 'Guarda un dato que la persona te pidió recordar (lo vas a ver en cada conversación).',
       {'texto': {'type': 'string'}}, ['texto']),
    _t('olvidar', 'Borra un recuerdo por su id.', {'id': {'type': 'string'}}, ['id']),
    _t('pedir_a_agente', 'Le pide algo a otro agente de Jarvis (por su nombre) y espera su respuesta.',
       {'agente': {'type': 'string'}, 'mensaje': {'type': 'string'}}, ['agente', 'mensaje']),
]


def catalogo(agente: dict) -> list:
    tools = list(PROPIAS) + list(NAVEGADOR) + RH.catalogo(agente)
    if agente.get('computadora') and backend_pantalla():
        tools += PANTALLA
    return tools


def _texto(t: str, error: bool = False) -> dict:
    r = {'content': [{'type': 'text', 'text': t}]}
    if error:
        r['isError'] = True
    return r


def _imagen(b64: str, texto: str = '') -> dict:
    c = [{'type': 'image', 'data': b64, 'mimeType': 'image/jpeg'}]
    if texto:
        c.append({'type': 'text', 'text': texto})
    return {'content': c}


_ACTUAN = {'navegador_click', 'navegador_escribir', 'navegador_tecla', 'navegador_abrir',
           'navegador_scroll', 'navegador_atras'}


async def llamar(motor, agente: dict, nombre: str, args: dict) -> dict:
    from plotspace.core import agentes as A
    aid = int(agente['id'])
    args = args if isinstance(args, dict) else {}
    try:
        if nombre == 'permiso':
            decision = await motor.permiso(aid, args)
            return _texto(json.dumps(decision, ensure_ascii=False))

        # OpenCode no pasa las herramientas de Jarvis por el plugin de permisos:
        # las que ACTÚAN se deciden acá (para Claude ya lo hizo --permission-prompt-tool).
        if agente.get('cli') == 'opencode' and F.categoria(F.PREFIJO_MCP + nombre) in F.CATEGORIAS:
            d = await motor.permiso(aid, {'tool_name': F.PREFIJO_MCP + nombre, 'input': args})
            if d.get('behavior') != 'allow':
                return _texto(d.get('message') or 'La persona no lo permitió.', True)

        if nombre in RH.NOMBRES:
            return await RH.llamar(motor, agente, nombre, args)

        if nombre.startswith('navegador_'):
            nav = computadoras.nav(aid)
            if nombre in _ACTUAN and nav.persona_tiene_control():
                return _texto('La persona tiene el control de tu navegador. No actúes: esperá a que te lo '
                              'devuelva y después mirá de nuevo con navegador_ver.', True)
            if not nav.abierto:
                await computadoras.reservar(aid)
            if nombre == 'navegador_abrir':
                return _texto(await nav.abrir(args.get('url')))
            if nombre == 'navegador_ver':
                img, texto = await nav.ver()
                return _imagen(img, texto)
            if nombre == 'navegador_click':
                return _texto(await nav.click(args.get('ref'), args.get('x'), args.get('y'), bool(args.get('doble'))))
            if nombre == 'navegador_escribir':
                return _texto(await nav.escribir(args.get('texto'), args.get('ref'), bool(args.get('enter'))))
            if nombre == 'navegador_tecla':
                return _texto(await nav.tecla(args.get('tecla')))
            if nombre == 'navegador_scroll':
                return _texto(await nav.scroll(args.get('direccion') or 'abajo', args.get('cantidad') or 1))
            if nombre == 'navegador_atras':
                return _texto(await nav.atras())

        if nombre.startswith('pantalla_'):
            if not agente.get('computadora'):
                return _texto('Este agente no tiene permiso para usar la computadora de la persona.', True)
            p = computadoras.pantalla
            if nombre == 'pantalla_ver':
                img, w, h = await p.capturar()
                return _imagen(img, f'Captura de {w}×{h}. Usá estas coordenadas.')
            tipo = nombre.split('_', 1)[1]
            return _texto(await p.accion(tipo, args))

        if nombre == 'recordar':
            texto = str(args.get('texto') or '').strip()[:500]
            if not texto:
                return _texto('No hay nada para recordar.', True)
            mem = A.memoria(aid)
            item = {'id': secrets.token_hex(3), 'texto': texto, 'ts': A.ahora_iso()}
            A.guardar_memoria(aid, (mem + [item])[-60:])
            await motor._emit({'type': 'agente_memoria', 'agente_id': aid})
            return _texto(f'Guardado (id {item["id"]}).')
        if nombre == 'olvidar':
            mem = A.memoria(aid)
            nueva = [m for m in mem if m.get('id') != str(args.get('id'))]
            A.guardar_memoria(aid, nueva)
            await motor._emit({'type': 'agente_memoria', 'agente_id': aid})
            return _texto('Olvidado.' if len(nueva) < len(mem) else 'No encontré ese recuerdo.', len(nueva) == len(mem))

        if nombre == 'pedir_a_agente':
            texto = await motor.pedir(aid, str(args.get('agente') or ''), str(args.get('mensaje') or ''))
            return _texto(texto)
    except Exception as e:
        return _texto(f'No se pudo: {str(e)[:400]}', True)
    return _texto(f'Herramienta desconocida: {nombre}', True)


def categoria_publica(nombre: str) -> str:
    return F.categoria(nombre)
