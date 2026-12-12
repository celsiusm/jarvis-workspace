"""JARVIS — «Esta computadora»: la máquina detrás de los Agentes (fase A).

Como las *parts* de OpenBot (desktop · browser · agents, cada una con su
switch): acá son cuatro partes que la persona prende o apaga en ⚙ →
Computadora, persistidas en data/agentes-computadora.json («Tu pantalla» viene
apagada; las demás, prendidas):

  navegador    el Chromium propio de cada agente (navegador_*)
  pantalla     la computadora de la persona (pantalla_*; además el agente
               necesita «Puede usar tu computadora» encendido)
  escritorio   un escritorio virtual propio por agente (Xvfb; escritorio_*)
  terminales   pasarle tareas a terminales de Jarvis (terminal_tarea …)

Apagada = ningún agente recibe esas herramientas (`agentes_herramientas.catalogo`
filtra, como `withoutParts`). `diagnostico()` dice qué falta instalar en esta
máquina para cada parte (xdotool, ImageMagick, Xvfb, powershell.exe, Chromium,
tmux) con el comando exacto.

También vive acá lo que la computadora le cuenta al chat del agente:
  · las tarjetas «Acción necesaria» (un diálogo de la página, un captcha, un
    muro de login, una pestaña caída) — `on_aviso`, enganchado a
    `agentes_pc.computadoras.on_aviso`;
  · los RECIBOS de cada turno (idea #8): antes/después de cada acción sobre el
    navegador, el escritorio virtual o la pantalla, en data/agentes/<id>/recibos;
  · el freno de pánico de la pantalla de la persona (`parar_pantalla`).
"""
import asyncio
import base64
import getpass
import json
import os
import platform
import re
import shutil
import socket
import time
from typing import Optional

from plotspace.core.datadir import ruta_data

PARTES = ('navegador', 'pantalla', 'escritorio', 'terminales')
# «Tu pantalla» (mouse y teclado de la persona) es opt-in: la parte más riesgosa y
# la de soporte más angosto (WSL o X11). Lo que la persona ya eligió — la clave
# está en el archivo — se respeta; las demás partes arrancan prendidas.
_DEFECTO = {'navegador': True, 'pantalla': False, 'escritorio': True, 'terminales': True}
_cache: Optional[dict] = None

APT_ESCRITORIO = 'sudo apt install xvfb openbox x11-utils xdotool imagemagick'
APT_PANTALLA_X11 = 'sudo apt install xdotool imagemagick libnotify-bin'
INSTALAR_CHROMIUM = 'python -m playwright install chromium'
APT_TMUX = 'sudo apt install tmux'

RECIBOS_MAX_TURNOS = 20       # por agente: los más viejos se borran
RECIBOS_MAX_ACCIONES = 80     # por turno


def _L(es: str, en: str) -> str:
    try:
        from plotspace.core.idioma_ui import L
        return L(es, en)
    except Exception:
        return es


# ─── Partes (switches) ────────────────────────────────────────────────────────

def _archivo() -> str:
    return ruta_data('agentes-computadora.json')


def partes() -> dict:
    """{navegador, pantalla, escritorio, terminales} → bool."""
    global _cache
    if _cache is None:
        d = dict(_DEFECTO)
        try:
            with open(_archivo(), encoding='utf-8') as f:
                guardado = json.load(f)
            if isinstance(guardado, dict):
                d.update({k: bool(guardado[k]) for k in PARTES if k in guardado})
        except (OSError, ValueError):
            pass
        _cache = d
    return dict(_cache)


def parte_activa(nombre: str) -> bool:
    return bool(partes().get(nombre, False))


def guardar_partes(cambios: dict) -> dict:
    global _cache
    d = partes()
    for k in PARTES:
        if isinstance(cambios, dict) and k in cambios:
            d[k] = bool(cambios[k])
    os.makedirs(os.path.dirname(_archivo()), exist_ok=True)
    tmp = _archivo() + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(d, f)
    os.replace(tmp, _archivo())
    _cache = d
    return dict(d)


def olvidar_cache():
    global _cache
    _cache = None


# ─── Diagnóstico (capa pura + impura) ─────────────────────────────────────────

def _chromium_encontrado(entorno: dict, existe, which) -> Optional[str]:
    exe = (entorno.get('JARVIS_CHROMIUM') or '').strip()
    if exe and existe(exe):
        return exe
    for base in (entorno.get('PLAYWRIGHT_BROWSERS_PATH'), '/opt/pw-browsers',
                 os.path.join(entorno.get('HOME') or os.path.expanduser('~'), '.cache', 'ms-playwright')):
        if base and existe(base):
            try:
                if any(n.startswith('chromium') for n in os.listdir(base)):
                    return base
            except OSError:
                pass
    for b in ('chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable'):
        if which(b):
            return which(b)
    return None


def diagnostico_de(which, entorno: dict, wsl: bool, existe=os.path.exists, activas: dict = None) -> dict:
    """Qué tiene y qué le falta a esta máquina para cada parte. PURA salvo por
    los callables (`which`, `existe`) que el test reemplaza.
    → {checks: [{id, nombre, ok, ruta, para}], partes: [{id, nombre, descripcion,
       activa, disponible, faltan: [{id, nombre}], instalar, backend?, nota?}]}"""
    activas = activas if activas is not None else dict(_DEFECTO)
    w = {b: which(b) for b in ('xdotool', 'import', 'Xvfb', 'openbox', 'notify-send',
                               'powershell.exe', 'tmux')}
    chromium = _chromium_encontrado(entorno, existe, which)
    display = (entorno.get('DISPLAY') or '').strip()
    pantalla_off = entorno.get('JARVIS_AGENTES_PANTALLA') == 'off'

    def chk(id_, nombre, ok, ruta, para):
        return {'id': id_, 'nombre': nombre, 'ok': bool(ok), 'ruta': ruta or None, 'para': para}

    checks = [
        chk('chromium', 'Chromium', chromium, chromium, ['navegador']),
        chk('xdotool', 'xdotool', w['xdotool'], w['xdotool'], ['pantalla', 'escritorio']),
        chk('imagemagick', 'ImageMagick (import)', w['import'], w['import'], ['pantalla', 'escritorio']),
        chk('xvfb', 'Xvfb', w['Xvfb'], w['Xvfb'], ['escritorio']),
        chk('openbox', 'openbox', w['openbox'], w['openbox'], ['escritorio']),
        chk('notify_send', 'notify-send', w['notify-send'], w['notify-send'], ['pantalla']),
        chk('powershell', 'powershell.exe', w['powershell.exe'], w['powershell.exe'], ['pantalla']),
        chk('display', 'DISPLAY', display, display, ['pantalla']),
        chk('tmux', 'tmux', w['tmux'], w['tmux'], ['terminales']),
    ]

    def falta(id_, nombre):
        return {'id': id_, 'nombre': nombre}

    # Navegador
    nav = {'id': 'navegador', 'faltan': [] if chromium else [falta('chromium', 'Chromium')],
           'instalar': None if chromium else INSTALAR_CHROMIUM}
    # Pantalla de la persona: WSL (powershell.exe) o X11 (DISPLAY + xdotool + import)
    if pantalla_off:
        pan = {'id': 'pantalla', 'backend': None, 'faltan': [], 'instalar': None,
               'nota': _L('Apagada con JARVIS_AGENTES_PANTALLA=off.', 'Turned off with JARVIS_AGENTES_PANTALLA=off.')}
    elif wsl:
        ok = bool(w['powershell.exe'])
        pan = {'id': 'pantalla', 'backend': 'wsl' if ok else None,
               'faltan': [] if ok else [falta('powershell', 'powershell.exe')],
               'instalar': None,
               'nota': None if ok else _L('Encendé la interoperabilidad de WSL (powershell.exe tiene que estar en el PATH).',
                                          'Turn on WSL interop (powershell.exe must be on the PATH).')}
    else:
        f = []
        if not display:
            f.append(falta('display', 'DISPLAY'))
        if not w['xdotool']:
            f.append(falta('xdotool', 'xdotool'))
        if not w['import']:
            f.append(falta('imagemagick', 'ImageMagick (import)'))
        nota = None
        if not display:
            nota = _L('No hay una sesión gráfica X11 (DISPLAY vacío): Wayland y los servidores sin pantalla no se pueden manejar.',
                      'There is no X11 graphical session (DISPLAY is empty): Wayland and headless servers cannot be driven.')
        pan = {'id': 'pantalla', 'backend': None if f else 'x11', 'faltan': f,
               'instalar': APT_PANTALLA_X11 if any(x['id'] != 'display' for x in f) else None, 'nota': nota}
    # Escritorio virtual propio
    f = [falta(i, n) for i, n, b in (('xvfb', 'Xvfb', 'Xvfb'), ('xdotool', 'xdotool', 'xdotool'),
                                     ('imagemagick', 'ImageMagick (import)', 'import')) if not w[b]]
    esc = {'id': 'escritorio', 'faltan': f, 'instalar': APT_ESCRITORIO if f else None,
           'nota': None if (f or w['openbox']) else _L(
               'Sin openbox las ventanas no tienen marco (funciona igual).',
               'Without openbox windows have no frame (it still works).')}
    # Terminales de Jarvis
    ter = {'id': 'terminales', 'faltan': [] if w['tmux'] else [falta('tmux', 'tmux')],
           'instalar': None if w['tmux'] else APT_TMUX}

    textos = {
        'navegador': (_L('Navegador propio de cada agente', "Each agent's own browser"),
                      _L('Un Chromium con su perfil (sus sesiones quedan iniciadas). Lo mirás en vivo y podés tomar el control.',
                         'A Chromium with its own profile (its sign-ins persist). Watch it live and take control.')),
        'pantalla': (_L('Tu pantalla', 'Your screen'),
                     _L('Que un agente use tu mouse y teclado. Viene apagada: prendela sólo si lo necesitás. '
                        'Además, cada agente necesita «Puede usar tu computadora».',
                        'Let an agent use your mouse and keyboard. Off by default: turn it on only if you need it. '
                        'Each agent also needs «Can use your computer».')),
        'escritorio': (_L('Escritorio virtual', 'Virtual desktop'),
                       _L('Una pantalla aparte para cada agente: abre programas con ventanas sin tocar la tuya.',
                          'A separate screen for each agent: it opens windowed apps without touching yours.')),
        'terminales': (_L('Terminales de Jarvis', 'Jarvis terminals'),
                       _L('Que un agente le pase tareas de código a una terminal (Claude Code, Codex…) en tus proyectos.',
                          'Let an agent hand coding tasks to a terminal (Claude Code, Codex…) in your projects.')),
    }
    salida = []
    for p in (nav, pan, esc, ter):
        nombre, desc = textos[p['id']]
        disponible = not p['faltan'] and not (p['id'] == 'pantalla' and (pantalla_off or not p.get('backend')))
        salida.append({**p, 'nombre': nombre, 'descripcion': desc,
                       'activa': bool(activas.get(p['id'], True)), 'disponible': disponible})
    return {'checks': checks, 'partes': salida}


def es_wsl() -> bool:
    from plotspace.core.agentes_pc import es_wsl as _w
    return _w()


def diagnostico() -> dict:
    return diagnostico_de(shutil.which, dict(os.environ), es_wsl(), activas=partes())


def host() -> dict:
    distro = ''
    try:
        with open('/etc/os-release', encoding='utf-8') as f:
            for linea in f:
                if linea.startswith('PRETTY_NAME='):
                    distro = linea.split('=', 1)[1].strip().strip('"')
    except OSError:
        pass
    try:
        usuario = getpass.getuser()
    except Exception:
        usuario = ''
    return {'nombre': socket.gethostname(), 'so': platform.system(), 'version': platform.release(),
            'distro': distro, 'wsl': es_wsl(), 'usuario': usuario, 'arquitectura': platform.machine()}


def estado() -> dict:
    """GET /api/computadora: la máquina y sus partes (con lo que falta)."""
    d = diagnostico()
    return {'host': host(), 'partes': d['partes']}


def disponible(parte: str) -> bool:
    """¿La parte está prendida Y se puede usar en esta máquina?"""
    if not parte_activa(parte):
        return False
    if parte == 'pantalla':
        from plotspace.core.agentes_pc import backend_pantalla
        return bool(backend_pantalla())
    if parte == 'escritorio':
        from plotspace.core.agentes_escritorio import faltantes
        return not faltantes()
    if parte == 'terminales':
        return bool(shutil.which('tmux'))
    return True


# ─── Mensajes del chat (marcadores y tarjetas) ────────────────────────────────

async def _emit(data: dict):
    from plotspace.core import agentes as A
    await A.motor._emit(data)


def actualizar_meta(mid: int, cambios: dict) -> Optional[dict]:
    """Mezcla `cambios` en la meta de un mensaje; devuelve el mensaje entero."""
    from plotspace.core import agentes as A
    conn = A.get_db()
    try:
        r = conn.execute('SELECT * FROM agente_mensajes WHERE id=?', (int(mid),)).fetchone()
        if not r:
            return None
        m = A._msg_dict(r)
        meta = dict(m.get('meta') or {})
        meta.update(cambios)
        conn.execute('UPDATE agente_mensajes SET meta=? WHERE id=?',
                     (json.dumps(meta, ensure_ascii=False), int(mid)))
        conn.commit()
        m['meta'] = meta
        return m
    finally:
        conn.close()


async def mensaje_actualizado(aid: int, m: Optional[dict]):
    if m:
        await _emit({'type': 'agente_mensaje_actualizado', 'agente_id': int(aid), 'mensaje': m})


# ─── «Acción necesaria» ───────────────────────────────────────────────────────

_avisos: dict = {}       # (aid, fuente, grupo) -> {'clave', 'mensaje_id'}


def texto_necesidad(n: dict) -> str:
    tipo = n.get('tipo')
    sitio = n.get('sitio') or n.get('url') or ''
    if tipo == 'dialogo':
        return _L('La página abrió un diálogo y espera una respuesta.',
                  'The page opened a dialog and is waiting for an answer.')
    if tipo == 'verificacion':
        return _L(f'{sitio} pide verificar que sos una persona (captcha). Tomá el control y resolvelo.',
                  f'{sitio} wants to verify you are human (captcha). Take control and solve it.')
    if tipo == 'login':
        return _L(f'Hay que iniciar sesión en {sitio}. Tomá el control e iniciá sesión.',
                  f'Someone needs to sign in to {sitio}. Take control and sign in.')
    if tipo == 'detenida':
        return _L('La pestaña del navegador se cayó o no responde.',
                  "The browser tab crashed or isn't responding.")
    return _L('El agente necesita que intervengas.', 'The agent needs you to step in.')


async def on_aviso(aid: int, fuente: str, grupo: str, necesidad: Optional[dict]):
    """Lo llama la computadora (navegador/escritorio): una necesidad nueva →
    tarjeta «Acción necesaria» en el chat; None → la de ese grupo se resolvió."""
    from plotspace.core import agentes as A
    clave_slot = (int(aid), fuente, grupo)
    previo = _avisos.get(clave_slot)
    if necesidad is None:
        if previo:
            _avisos.pop(clave_slot, None)
            await _resolver(aid, previo['mensaje_id'])
        return
    clave = f'{necesidad.get("tipo")}|{necesidad.get("url") or ""}'
    if previo and previo['clave'] == clave:
        return
    if previo:
        await _resolver(aid, previo['mensaje_id'])
    if not A.obtener(aid):
        return
    meta = {'tipo': 'accion_necesaria', 'necesidad': necesidad.get('tipo'), 'fuente': fuente, 'grupo': grupo,
            'url': necesidad.get('url') or '', 'sitio': necesidad.get('sitio') or '',
            'titulo': (necesidad.get('titulo') or '')[:200], 'detalle': (necesidad.get('motivo') or '')[:500],
            'resuelta': False}
    if necesidad.get('dialogo'):
        meta['dialogo'] = necesidad['dialogo']
    m = A.guardar_mensaje(aid, 'aviso', texto_necesidad(necesidad), meta=meta)
    _avisos[clave_slot] = {'clave': clave, 'mensaje_id': m['id']}
    await _emit({'type': 'agente_mensaje', 'agente_id': int(aid), 'mensaje': m})
    await _emit({'type': 'agente_accion_necesaria', 'agente_id': int(aid), 'mensaje_id': m['id'],
                 'necesidad': meta['necesidad'], 'fuente': fuente, 'sitio': meta['sitio'],
                 'url': meta['url'], 'texto': m['texto']})


async def _resolver(aid, mid):
    m = actualizar_meta(mid, {'resuelta': True, 'resuelta_ts': _ahora()})
    await mensaje_actualizado(aid, m)
    await _emit({'type': 'agente_accion_resuelta', 'agente_id': int(aid), 'mensaje_id': int(mid)})


def avisos_pendientes(aid) -> list:
    return [{'fuente': k[1], 'grupo': k[2], 'mensaje_id': v['mensaje_id']}
            for k, v in _avisos.items() if k[0] == int(aid)]


def _ahora() -> str:
    from datetime import datetime
    return datetime.now().isoformat(timespec='seconds')


# ─── Pantalla de la persona: turno, freno de pánico ───────────────────────────

async def _pantalla_cambio(dueno, nombre):
    await _emit({'type': 'pantalla_en_uso', 'agente_id': dueno, 'nombre': nombre or ''})


async def parar_pantalla(aids=None) -> list:
    """Freno de pánico (Esc Esc en el indicador o POST /api/computadora/parar):
    ningún agente que esté trabajando vuelve a tocar la pantalla de la persona
    en su tarea actual. Avisa en el chat de cada uno."""
    from plotspace.core import agentes as A
    from plotspace.core.agentes_pc import computadoras
    m = A.motor
    candidatos = set(int(a) for a in (aids or []))
    candidatos |= {aid for aid in list(m._turnos)}
    frenados = await computadoras.pantalla.parar(candidatos)
    for aid in frenados:
        ok = m._tarea_ok.get(aid)
        if ok:
            ok.discard('escritorio')
        if A.obtener(aid) and m.trabajando(aid):
            msg = A.guardar_mensaje(aid, 'aviso', _L('Paraste el uso de tu pantalla en esta tarea.',
                                                     'You stopped the use of your screen for this task.'),
                                    meta={'tipo': 'pantalla_parada'})
            await _emit({'type': 'agente_mensaje', 'agente_id': aid, 'mensaje': msg})
    await _emit({'type': 'pantalla_parada', 'agentes': frenados})
    return frenados


# ─── Recibos (idea #8) ────────────────────────────────────────────────────────

def recibos_activos() -> bool:
    return os.environ.get('JARVIS_AGENTES_RECIBOS', 'on').lower() != 'off'


def _dir_recibos(aid, turno=None) -> str:
    base = ruta_data('agentes', str(int(aid)), 'recibos')
    return base if turno is None else os.path.join(base, str(int(turno)))


def turno_actual(aid) -> Optional[int]:
    from plotspace.core import agentes as A
    t = A.motor._turnos.get(int(aid))
    return int(t['mensaje_id']) if t and t.get('mensaje_id') else None


def _leer_recibo(carpeta: str) -> Optional[dict]:
    try:
        with open(os.path.join(carpeta, 'recibo.json'), encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def _escribir_recibo(carpeta: str, d: dict):
    tmp = os.path.join(carpeta, 'recibo.json.tmp')
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(d, f, ensure_ascii=False)
    os.replace(tmp, os.path.join(carpeta, 'recibo.json'))


def _podar(aid):
    base = _dir_recibos(aid)
    try:
        turnos = sorted((int(n) for n in os.listdir(base) if n.isdigit()), reverse=True)
    except OSError:
        return
    for t in turnos[RECIBOS_MAX_TURNOS:]:
        shutil.rmtree(os.path.join(base, str(t)), ignore_errors=True)


def _args_visibles(args: dict) -> dict:
    out = {}
    for k, v in list((args or {}).items())[:8]:
        s = v if isinstance(v, (int, float, bool)) or v is None else str(v)
        if isinstance(s, str) and len(s) > 300:
            s = s[:300] + '…'
        out[k] = s
    return out


def _guardar_accion(aid, turno, herramienta, fuente, args, ok, resultado, antes, despues, inicio, fin):
    carpeta = _dir_recibos(aid, turno)
    nueva = not os.path.isdir(carpeta)
    os.makedirs(carpeta, exist_ok=True)
    d = _leer_recibo(carpeta) or {'turno': int(turno), 'agente_id': int(aid), 'inicio': _ahora(),
                                  'respuesta_id': None, 'acciones': []}
    if len(d['acciones']) >= RECIBOS_MAX_ACCIONES:
        return
    n = len(d['acciones']) + 1
    item = {'n': n, 'ts': _ahora(), 'herramienta': herramienta, 'fuente': fuente,
            'args': _args_visibles(args), 'ok': bool(ok), 'resultado': str(resultado or '')[:500],
            'ms': int((fin - inicio) * 1000), 'antes': None, 'despues': None}
    for cual, img in (('antes', antes), ('despues', despues)):
        if img:
            nombre = f'{n:03d}-{cual}.jpg'
            with open(os.path.join(carpeta, nombre), 'wb') as f:
                f.write(base64.b64decode(img))
            item[cual] = nombre
    d['acciones'].append(item)
    _escribir_recibo(carpeta, d)
    if nueva:
        _podar(aid)


async def con_recibo(aid, herramienta: str, args: dict, fuente: str, captura, accion):
    """Corre `accion()` (la herramienta) guardando una captura antes y otra
    después en el recibo del turno en curso. `captura` es async → b64|None.
    Sin turno (o con JARVIS_AGENTES_RECIBOS=off) corre la acción y listo."""
    turno = turno_actual(aid)
    if not turno or not recibos_activos():
        return await accion()

    async def cap():
        try:
            return await captura()
        except Exception:
            return None
    antes = await cap()
    inicio = time.time()
    ok, resultado = True, ''
    try:
        resultado = await accion()
        return resultado
    except Exception as e:
        ok, resultado = False, str(e)
        raise
    finally:
        despues = await cap()
        try:
            await asyncio.to_thread(_guardar_accion, aid, turno, herramienta, fuente, args, ok,
                                    resultado if isinstance(resultado, str) else json.dumps(resultado)[:500],
                                    antes, despues, inicio, time.time())
        except Exception as e:
            print(f'[agentes] recibo del turno {turno}: {e}')


def listar_recibos(aid) -> list:
    base = _dir_recibos(aid)
    try:
        turnos = sorted((int(n) for n in os.listdir(base) if n.isdigit()), reverse=True)
    except OSError:
        return []
    out = []
    for t in turnos:
        d = _leer_recibo(os.path.join(base, str(t)))
        if d:
            out.append({'turno': t, 'respuesta_id': d.get('respuesta_id'), 'inicio': d.get('inicio'),
                        'acciones': len(d.get('acciones') or [])})
    return out


_ARCHIVO_IMG = re.compile(r'^\d{3}-(antes|despues)\.jpg$')


def recibo(aid, turno, imagenes: bool = False) -> Optional[dict]:
    """El recibo de un turno. Con `imagenes` las capturas van como data: URIs
    (exportable en un solo JSON); si no, como URLs del endpoint de imágenes."""
    carpeta = _dir_recibos(aid, turno)
    d = _leer_recibo(carpeta)
    if not d:
        return None
    for a in d.get('acciones') or []:
        for cual in ('antes', 'despues'):
            nombre = a.get(cual)
            if not nombre:
                continue
            if imagenes:
                try:
                    with open(os.path.join(carpeta, nombre), 'rb') as f:
                        a[cual + '_img'] = 'data:image/jpeg;base64,' + base64.b64encode(f.read()).decode('ascii')
                except OSError:
                    a[cual + '_img'] = None
            else:
                a[cual + '_url'] = f'/api/bots/{int(aid)}/recibos/{int(turno)}/img/{nombre}'
    return d


def ruta_imagen(aid, turno, archivo: str) -> Optional[str]:
    if not _ARCHIVO_IMG.match(str(archivo or '')):
        return None
    ruta = os.path.join(_dir_recibos(aid, turno), archivo)
    return ruta if os.path.isfile(ruta) else None


async def _vincular_respuesta(aid: int, mensaje: dict):
    """El agente respondió: su mensaje apunta al recibo del turno (meta.recibo)."""
    turno = turno_actual(aid)
    if not turno:
        return
    carpeta = _dir_recibos(aid, turno)
    d = _leer_recibo(carpeta)
    if not d:
        return
    d['respuesta_id'] = mensaje.get('id')
    try:
        _escribir_recibo(carpeta, d)
    except OSError:
        return
    m = actualizar_meta(mensaje['id'], {'recibo': turno, 'recibo_acciones': len(d.get('acciones') or [])})
    await mensaje_actualizado(aid, m)
    await _emit({'type': 'agente_recibo', 'agente_id': aid, 'mensaje_id': mensaje.get('id'),
                 'turno': turno, 'acciones': len(d.get('acciones') or [])})


# ─── Lo que cada agente sabe de su computadora (system prompt) ───────────────

def parrafos_sistema(agente: dict) -> list:
    out = []
    if disponible('escritorio'):
        out.append('Tenés un ESCRITORIO VIRTUAL propio (una pantalla aparte: la persona no la usa y vos no '
                   'tocás la suya): escritorio_abrir_app abre un programa con ventanas, escritorio_ver te '
                   'muestra la pantalla y escritorio_click/escribir/tecla/scroll la manejan. Mirá antes de '
                   'cada clic.')
    if disponible('terminales'):
        out.append('Podés pasarle una tarea de código a una terminal de Jarvis (Claude Code, Codex, OpenCode…) '
                   'en un proyecto de la persona con terminal_tarea (mirá sus proyectos y terminales con '
                   'proyectos_ver). Escribí la tarea autosuficiente: objetivo, archivos y criterio de éxito. '
                   'Con esperar=true te devuelvo cómo cerró; si no, consultala con terminal_estado.')
    if agente.get('computadora') and disponible('pantalla'):
        out.append('Un permiso para usar la pantalla de la persona vale para toda la tarea. Si la persona '
                   'aprieta Esc dos veces (o «Parar»), dejá de usarla y contale qué estabas haciendo.')
    return out


# ─── Estado de la computadora de UN agente (GET /api/bots/{id}/computadora) ──

async def info_agente(agente: dict) -> dict:
    from plotspace.core.agentes_escritorio import escritorios
    from plotspace.core.agentes_pc import backend_pantalla, computadoras
    aid = int(agente['id'])
    nav = computadoras.navs.get(aid)
    info = {'abierto': False, 'url': '', 'titulo': '', 'control': 'agente', 'esperando_control': False,
            'pestanas': [], 'necesita': None, 'dialogo': None}
    if nav:
        info.update(control=nav.control, esperando_control=nav.esperando_control)
    if nav and nav.abierto:
        try:
            info.update(abierto=True, url=nav.page.url, pestanas=await nav.pestanas(),
                        dialogo=nav.dialogo_publico(),
                        necesita=({'tipo': 'detenida'} if nav.caida else nav.necesita))
            info['titulo'] = next((p['titulo'] for p in info['pestanas'] if p['activa']), '')
        except Exception:
            pass
    p = computadoras.pantalla
    return {
        'navegador': info,
        'pantalla': {'backend': backend_pantalla(), 'activa': bool(agente.get('computadora')),
                     'parte': parte_activa('pantalla'), 'en_uso_por': p.en_uso_por(),
                     'parada': p.parada(aid)},
        'escritorio': escritorios.estado(aid),
        'terminales': {'parte': parte_activa('terminales'), 'disponible': disponible('terminales')},
        'partes': partes(),
        'avisos': avisos_pendientes(aid),
        'directorio': agente.get('directorio') or '',
    }


# ─── Listener (eventos del broadcaster) ───────────────────────────────────────

async def _on_evento(data: dict):
    t = data.get('type')
    if t == 'agente_estado' and data.get('estado') == 'libre':
        from plotspace.core.agentes_pc import computadoras
        await computadoras.pantalla.fin_de_tarea(int(data['agente_id']))
    elif t == 'agente_mensaje':
        m = data.get('mensaje') or {}
        if m.get('rol') == 'agente':
            await _vincular_respuesta(int(data['agente_id']), m)


_registrado = False


def registrar():
    """Engancha la computadora al chat (una vez): avisos, turno de la pantalla,
    freno de pánico, recibos y el cierre de las delegaciones."""
    global _registrado
    if _registrado:
        return
    try:
        from plotspace.core.agentes_pc import computadoras
        from plotspace.core.events import broadcaster
        from plotspace.core import agentes_delegar
        computadoras.on_aviso = on_aviso
        computadoras.pantalla.on_cambio = _pantalla_cambio
        computadoras.pantalla.on_parar = parar_pantalla
        broadcaster.escuchar(_on_evento)
        broadcaster.escuchar(agentes_delegar.on_evento)
        _registrado = True
    except Exception as e:      # nunca romper el import del router
        print(f'[agentes] no se pudo enganchar la computadora: {e}')
