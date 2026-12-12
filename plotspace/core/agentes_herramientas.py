"""JARVIS — las herramientas que Jarvis le da a cada Agente (vía su puente MCP).

  permiso             el CLI la llama ANTES de cada acción (--permission-prompt-tool):
                      decide sola o muestra la tarjeta «Permitir / Denegar» en el chat
  navegador_*         su navegador propio (core/agentes_pc.NavegadorAgente)
  pantalla_*          la computadora de la persona (sólo si está encendida y hay backend)
  escritorio_*        su escritorio virtual propio (core/agentes_escritorio, Xvfb)
  proyectos_ver · terminal_tarea · terminal_estado
                      pasarle tareas a terminales de Jarvis (core/agentes_delegar)
  recordar / olvidar  su memoria (se le inyecta en cada turno)
  pedir_a_agente      le pide algo a otro agente y espera su respuesta

`catalogo(agente)` arma la lista que ve el CLI — sólo con las PARTES de «Esta
computadora» que están prendidas (core/agentes_computadora); `llamar(motor,
agente, …)` ejecuta y devuelve un resultado MCP ({content: [...], isError}).
"""
import json
import secrets

from plotspace.core import agentes_computadora as C
from plotspace.core import agentes_delegar as DEL
from plotspace.core import agentes_escritorio as ESC
from plotspace.core import agentes_flujo as F
from plotspace.core import rutinas_herramientas as RH      # rutina_* · correo_* (core/rutinas_herramientas.py)
from plotspace.core import agentes_pc as PC
from plotspace.core.agentes_pc import backend_pantalla, computadoras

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
    tools = list(PROPIAS) + RH.catalogo(agente)
    if C.parte_activa('navegador'):
        tools += NAVEGADOR
    if agente.get('computadora') and C.parte_activa('pantalla') and backend_pantalla():
        tools += PANTALLA
    if C.disponible('escritorio'):
        tools += ESC.HERRAMIENTAS
    if C.disponible('terminales'):
        tools += DEL.HERRAMIENTAS
    return tools


def _parte_de(nombre: str):
    if nombre.startswith('navegador_'):
        return 'navegador'
    if nombre.startswith('pantalla_'):
        return 'pantalla'
    if nombre in ESC.NOMBRES:
        return 'escritorio'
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
                F.categoria(F.PREFIJO_MCP + nombre) in (*F.CATEGORIAS, F.AUTOMATIZACION):
            d = await motor.permiso(aid, {'tool_name': F.PREFIJO_MCP + nombre, 'input': args})
            if d.get('behavior') != 'allow':
                return _texto(d.get('message') or 'La persona no lo permitió.', True)

        if nombre in RH.NOMBRES:
            return await RH.llamar(motor, agente, nombre, args)

        parte = _parte_de(nombre)
        if parte and not C.parte_activa(parte):
            return _texto('La persona apagó esa parte de la computadora (⚙ → Computadora).', True)

        if nombre.startswith('navegador_'):
            nav = computadoras.nav(aid)
            if nombre in _ACTUAN and nav.persona_tiene_control():
                # Como OpenBot: la acción ESPERA a que la persona devuelva el control.
                await motor.espera_control(aid, 'navegador', True)
                try:
                    r = await nav.esperar_control()
                finally:
                    await motor.espera_control(aid, 'navegador', False, quien=nav.control)
                if r['sigue']:
                    return _texto(f'La persona tiene el control de tu navegador y no te lo devolvió en '
                                  f'{int(PC.ESPERA_CONTROL_S)} s. No actúes: probá más tarde o preguntale.', True)
                if r['cambio']:
                    return _texto(f'La persona usó tu navegador mientras lo tenía: ahora está en {r["url"]} — '
                                  f'«{r["titulo"]}». No hice nada: mirá con navegador_ver y seguí desde ahí.')
            if not nav.abierto:
                await computadoras.reservar(aid)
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
                await nav.asegurar()
                return _texto(_texto_pestanas(await nav.pestanas()))
            if nombre in _ACTUAN:
                return _texto(await C.con_recibo(aid, nombre, args, 'navegador', nav.captura,
                                                 lambda: _accion_nav(nav, nombre, args)))

        if nombre.startswith('pantalla_'):
            if not agente.get('computadora'):
                return _texto('Este agente no tiene permiso para usar la computadora de la persona.', True)
            p = computadoras.pantalla
            if p.parada(aid):
                return _texto('La persona paró el uso de su pantalla en esta tarea. No la vuelvas a usar: '
                              'contale qué estabas haciendo y seguí sin ella.', True)
            if nombre == 'pantalla_ver':
                img, w, h = await p.capturar()
                return _imagen(img, f'Captura de {w}×{h}. Usá estas coordenadas.')
            await p.adquirir(aid, agente.get('nombre') or '')     # mouse y teclado: un agente a la vez

            async def despues():
                img, _, _ = await p.capturar()
                return img
            antes = p.ultima
            tipo = nombre.split('_', 1)[1]
            return _texto(await C.con_recibo(aid, nombre, args, 'pantalla',
                                             _primero_antes(antes, despues), lambda: p.accion(tipo, args)))

        if nombre in ESC.NOMBRES:
            return await ESC.llamar(agente, nombre, args)
        if nombre in DEL.NOMBRES:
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


def categoria_publica(nombre: str) -> str:
    return F.categoria(nombre)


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


def _primero_antes(antes, despues):
    """Captura para el recibo de la pantalla de la persona: la PRIMERA vez
    (antes) reusa la última que miró el agente — capturar su escritorio cuesta
    ~1 s en WSL —; la segunda (después) captura de verdad."""
    estado = {'n': 0}

    async def cap():
        estado['n'] += 1
        if estado['n'] == 1:
            return antes
        return await despues()
    return cap
