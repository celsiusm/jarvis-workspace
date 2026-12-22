"""JARVIS — las herramientas que Jarvis le da a cada Agente (vía su puente MCP).

  permiso             el CLI la llama ANTES de cada acción (--permission-prompt-tool):
                      decide sola o muestra la tarjeta «Permitir / Denegar» en el chat
  navegador_*         su navegador, con precisión (core/agentes_pc.NavegadorAgente)
  escritorio_*        la pantalla entera de su computadora (core/agentes_escritorio)
  pull_requests       los pull requests de sus proyectos (core/agentes_pr, sólo lectura)
  proyectos_ver · terminal_tarea · terminal_estado
                      pasarle tareas a terminales de Jarvis (core/agentes_delegar)
  recordar / olvidar  su memoria (se le inyecta en cada turno)
  pedir_a_agente      le pide algo a otro agente y espera su respuesta

`catalogo(agente)` arma la lista que ve el CLI — sólo con las PARTES de «Esta
máquina» que están prendidas (core/agentes_computadora); `llamar(motor,
agente, …)` ejecuta y devuelve un resultado MCP ({content: [...], isError}).
"""
import json
import secrets

from plotspace.core import agentes_computadora as C
from plotspace.core import agentes_delegar as DEL
from plotspace.core import agentes_escritorio as ESC
from plotspace.core import agentes_flujo as F
from plotspace.core import rutinas_herramientas as RH      # rutina_* · correo_* (core/rutinas_herramientas.py)
from plotspace.core import agentes_pr as PR
from plotspace.core import agentes_vista as VI
from plotspace.core.agentes_pc import computadoras

_MOTIVO = {'type': 'string', 'description': 'Por qué lo hacés, en una línea (se muestra si hay que pedir permiso).'}


def _t(nombre, descripcion, props=None, req=None):
    return {'name': nombre, 'description': descripcion,
            'inputSchema': {'type': 'object', 'properties': props or {}, 'required': req or []}}


NAVEGADOR = [
    _t('navegador_abrir', 'Abre una dirección en TU navegador (persistente: tus sesiones iniciadas quedan). '
       'Devuelve la página en texto: url, título y los elementos con su número.',
       {'url': {'type': 'string'}, 'motivo': _MOTIVO}, ['url']),
    _t('navegador_ver', 'Mira tu navegador: una captura (≤1024 px) + hasta 60 elementos numerados + el texto '
       'visible. Las acciones ya devuelven los elementos: usala cuando necesites ver la página.'),
    _t('navegador_click', 'Hace clic en un elemento por su número (de la última lista: navegador_ver o la respuesta '
       'de otra acción) o en coordenadas x, y de la última captura. Devuelve dónde quedó la página.',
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
    _t('navegador_pestanas', 'Lista tus pestañas (la activa marcada). Con `usar` cambiás a otra; con `cerrar` '
       'cerrás una.', {'usar': {'type': 'integer'}, 'cerrar': {'type': 'integer'}}),
    _t('navegador_dialogo', 'Responde el diálogo que abrió la página (alert, confirm o prompt).',
       {'accion': {'type': 'string', 'enum': ['aceptar', 'cancelar']}, 'texto': {'type': 'string'},
        'motivo': _MOTIVO}, ['accion']),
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
    tools = list(PROPIAS) + RH.catalogo(agente) + PR.catalogo(agente)
    if C.parte_activa('computadora'):
        tools += NAVEGADOR
        if ESC.escritorios.disponible():
            tools += ESC.HERRAMIENTAS
    if C.disponible('terminales'):
        tools += DEL.catalogo(agente)
    return tools


def _parte_de(nombre: str):
    if nombre.startswith('navegador_') or nombre in ESC.NOMBRES:
        return 'computadora'
    if nombre in DEL.NOMBRES:
        return 'terminales'
    return None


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
           'navegador_scroll', 'navegador_atras', 'navegador_dialogo'}


async def _esperar_control(motor, aid: int):
    """La persona tiene el control: la acción ESPERA a que lo devuelva. None = seguir."""
    ctl = VI.de(aid)[1]
    if not ctl.de_la_persona():
        return None
    await motor.espera_control(aid, 'computadora', True)
    try:
        r = await ctl.esperar()
    finally:
        await motor.espera_control(aid, 'computadora', False, quien=ctl.quien)
    if r['sigue']:
        return _texto(f'La persona tiene el control de tu computadora y no te lo devolvió en {int(VI.ESPERA_CONTROL_S)} s. '
                      'No actúes: probá más tarde o preguntale.', True)
    if r['cambio']:
        nav = computadoras.navs.get(aid)
        donde = f' Tu navegador está en {nav._url()}.' if nav and nav.abierto else ''
        return _texto(f'La persona usó tu computadora mientras la tenía.{donde} No hice nada: mirá cómo quedó '
                      '(navegador_ver o escritorio_ver) y seguí desde ahí.')
    return None


async def llamar(motor, agente: dict, nombre: str, args: dict) -> dict:
    from plotspace.core import agentes as A
    aid = int(agente['id'])
    args = args if isinstance(args, dict) else {}
    try:
        if nombre == 'permiso':
            decision = await motor.permiso(aid, args)
            return _texto(json.dumps(decision, ensure_ascii=False))

        # OpenCode no pasa las herramientas de Jarvis por el plugin de permisos:
        # las que ACTÚAN (o agrandan el trabajo automático) se deciden acá — para
        # Claude ya lo hizo --permission-prompt-tool.
        if agente.get('cli') == 'opencode' and \
                F.categoria_de(F.PREFIJO_MCP + nombre, args) in (*F.CATEGORIAS, F.AUTOMATIZACION):
            d = await motor.permiso(aid, {'tool_name': F.PREFIJO_MCP + nombre, 'input': args})
            if d.get('behavior') != 'allow':
                return _texto(d.get('message') or 'La persona no lo permitió.', True)

        if nombre in RH.NOMBRES:
            return await RH.llamar(motor, agente, nombre, args)

        parte = _parte_de(nombre)
        if parte and not C.parte_activa(parte):
            return _texto('La persona apagó eso para los agentes (⚙ → Agentes).', True)

        if nombre in _ACTUAN or (nombre in ESC.NOMBRES and nombre != 'escritorio_ver'):
            espera = await _esperar_control(motor, aid)
            if espera:
                return espera

        if nombre.startswith('navegador_'):
            nav = computadoras.nav(aid)
            await nav.asegurar()
            if nav.dialogo and nombre not in ('navegador_dialogo', 'navegador_pestanas'):
                return _texto(nav.texto_dialogo(), True)
            if nombre == 'navegador_ver':
                img, texto = await nav.ver()
                return _imagen(img, texto) if img else _texto(texto)
            if nombre == 'navegador_pestanas':
                if args.get('cerrar') is not None:
                    return _texto(await nav.cerrar_pestana(args['cerrar']))
                if args.get('usar') is not None:
                    return _texto(await nav.usar_pestana(args['usar']))
                return _texto(_texto_pestanas(await nav.pestanas()))
            if nombre in _ACTUAN:
                return _texto(await C.con_recibo(aid, nombre, args, 'navegador', nav.captura,
                                                 lambda: _accion_nav(nav, nombre, args)))

        if nombre in PR.NOMBRES:
            return _texto(await PR.llamar(agente, args))
        if nombre in ESC.NOMBRES:
            return await ESC.llamar(agente, nombre, args)
        if nombre in DEL.NOMBRES and DEL.catalogo(agente):
            return await DEL.llamar(agente, nombre, args)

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


async def _accion_nav(nav, nombre: str, args: dict) -> str:
    if nombre == 'navegador_abrir':
        return await nav.abrir(args.get('url'))
    if nombre == 'navegador_click':
        return await nav.click(args.get('ref'), args.get('x'), args.get('y'), bool(args.get('doble')))
    if nombre == 'navegador_escribir':
        return await nav.escribir(args.get('texto'), args.get('ref'), bool(args.get('enter')))
    if nombre == 'navegador_tecla':
        return await nav.tecla(args.get('tecla'))
    if nombre == 'navegador_scroll':
        return await nav.scroll(args.get('direccion') or 'abajo', args.get('cantidad') or 1)
    if nombre == 'navegador_atras':
        return await nav.atras()
    if nombre == 'navegador_dialogo':
        return await nav.responder_dialogo(args.get('accion') or 'cancelar', args.get('texto'))
    raise ValueError(f'acción desconocida: {nombre}')


def _texto_pestanas(pestanas: list) -> str:
    if not pestanas:
        return 'No hay pestañas abiertas.'
    lineas = ['Tus pestañas (usá el número en navegador_pestanas):']
    for p in pestanas:
        marca = ' ← activa' if p['activa'] else ''
        nec = f' [necesita: {p["necesita"]}]' if p.get('necesita') else ''
        lineas.append(f'[{p["n"]}] {p["titulo"] or "(sin título)"} — {p["url"]}{marca}{nec}')
    return '\n'.join(lineas)
