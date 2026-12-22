"""JARVIS — «La computadora de los agentes»: qué puede usar esta máquina y lo que
esa computadora le cuenta al chat.

Dos partes que la persona prende o apaga en ⚙ → Agentes (data/agentes-computadora.json):

  computadora  la propia de cada agente (navegador_* y escritorio_*)
  terminales   pasarle tareas a terminales de Jarvis (terminal_tarea …)

Apagada = ningún agente recibe esas herramientas (`agentes_herramientas.catalogo`).
`estado()` dice si esta máquina puede dar un escritorio (Xvfb + openbox; si no, el
navegador corre sin ventana) y si puede aislar comandos (core/agentes_aislado), con
el comando exacto para instalar lo que falte.

También vive acá:
  · las tarjetas «Acción necesaria» (un diálogo de la página, un captcha, un muro de
    login, una pestaña caída) — `on_aviso`, enganchado a `agentes_pc.computadoras`;
  · los RECIBOS de cada turno: antes/después de cada acción, en data/agentes/<id>/recibos.
"""
import asyncio
import base64
import json
import os
import re
import shutil
import time
from typing import Optional

from plotspace.core.datadir import ruta_data

PARTES = ('computadora', 'terminales')
_DEFECTO = {'computadora': True, 'terminales': True}
_cache: Optional[dict] = None

INSTALAR_CHROMIUM = 'python -m playwright install chromium'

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
    """{computadora, terminales} → bool. Un archivo de antes traía `navegador` y
    `escritorio` por separado: la computadora queda prendida si lo estaba alguno."""
    global _cache
    if _cache is None:
        d = dict(_DEFECTO)
        try:
            with open(_archivo(), encoding='utf-8') as f:
                guardado = json.load(f)
            if isinstance(guardado, dict):
                if 'computadora' not in guardado and ('navegador' in guardado or 'escritorio' in guardado):
                    guardado['computadora'] = bool(guardado.get('navegador', True) or guardado.get('escritorio', True))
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


def estado_de(plataforma: str, which, chromium: Optional[str], pillow: bool, aislamiento: dict, activas: dict) -> dict:
    """Qué puede dar esta máquina, en dos respuestas: la computadora y el aislamiento.
    PURA (el que llama trae las sondas).
    → {computadora: {modo: escritorio|navegador|no, faltan, instalar}, aislamiento: {ok, faltan,
       instalar, motivo}, terminales: {ok, instalar}, partes}"""
    from plotspace.core import agentes_escritorio as E
    from plotspace.core.agentes_aislado import comando_instalar
    faltan = E.faltantes(which, lambda: pillow, plataforma)
    if not chromium:
        comp = {'modo': 'no', 'faltan': ['Chromium'], 'instalar': INSTALAR_CHROMIUM}
    elif not faltan:
        comp = {'modo': 'escritorio', 'faltan': [], 'instalar': None}
        if not which('xterm'):
            comp.update(faltan=['xterm'], instalar=comando_instalar('xterm', which=which))
    elif faltan == ['linux']:
        comp = {'modo': 'navegador', 'faltan': [], 'instalar': None}      # macOS: no hay qué instalar
    else:
        comp = {'modo': 'navegador', 'faltan': faltan, 'instalar': E.PIP if faltan == ['Pillow'] else comando_instalar(*E.PAQUETES, which=which)}
    return {'computadora': comp, 'aislamiento': aislamiento,
            'terminales': {'ok': bool(which('tmux')), 'instalar': None if which('tmux') else comando_instalar('tmux', which=which)},
            'partes': dict(activas)}


def estado(refrescar: bool = False) -> dict:
    """GET /api/computadora."""
    import sys
    from plotspace.core import agentes_aislado as I
    from plotspace.core import agentes_escritorio as E
    return estado_de(sys.platform, shutil.which, _chromium_encontrado(dict(os.environ), os.path.exists, shutil.which),
                     E._hay_pillow(), I.estado(refrescar), partes())


def disponible(parte: str) -> bool:
    """¿La parte está prendida Y se puede usar en esta máquina?"""
    if not parte_activa(parte):
        return False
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


def avisos_abiertos(clave: str, valor=None, **campos) -> list:
    """[(agente_id, mensaje_id)] of the «Acción necesaria» cards nobody solved yet whose meta has
    `clave` (= `valor`, if given) and those fields."""
    from plotspace.core.database import get_db
    conn = get_db()
    try:
        filas = conn.execute("SELECT id, agente_id, meta FROM agente_mensajes WHERE rol='aviso' AND meta LIKE "
                             "'%\"resuelta\": false%'").fetchall()
    finally:
        conn.close()
    out = []
    for f in filas:
        try:
            meta = json.loads(f['meta'] or '{}')
        except ValueError:
            continue
        if clave in meta and (valor is None or meta[clave] == valor) and all(meta.get(k) == v for k, v in campos.items()):
            out.append((f['agente_id'], f['id']))
    return out


async def resolver_avisos(motivo: str, **campos) -> None:
    """The person did what those cards asked for (connected the mail, resumed the automation…)."""
    for aid, mid in avisos_abiertos('motivo', motivo, **campos):
        await _resolver(aid, mid)


def cerrar_avisos_viejos() -> None:
    """At boot: what a page of its browser asked for is gone, because that browser is off."""
    for _aid, mid in avisos_abiertos('necesidad'):
        actualizar_meta(mid, {'resuelta': True})


def avisos_pendientes(aid) -> list:
    return [{'fuente': k[1], 'grupo': k[2], 'mensaje_id': v['mensaje_id']}
            for k, v in _avisos.items() if k[0] == int(aid)]


def _ahora() -> str:
    from datetime import datetime
    return datetime.now().isoformat(timespec='seconds')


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
                f.write(img)
            item[cual] = nombre
    d['acciones'].append(item)
    _escribir_recibo(carpeta, d)
    if nueva:
        _podar(aid)


async def con_recibo(aid, herramienta: str, args: dict, fuente: str, captura, accion):
    """Corre `accion()` (la herramienta) guardando una captura antes y otra
    después en el recibo del turno en curso. `captura` es async → jpeg|None.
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
    from plotspace.core import agentes_aislado as I
    from plotspace.core.agentes_escritorio import escritorios
    out = []
    if parte_activa('computadora'):
        escritorio = escritorios.disponible()
        out.append('Tenés tu PROPIA computadora' + (' (una pantalla aparte con tu navegador, una terminal y tus archivos)'
                                                    if escritorio else ', con tu navegador') +
                   ': la persona la mira en vivo y puede tomar el control; si lo tiene, tus acciones esperan. Tus '
                   'sesiones iniciadas quedan. Para la web usá navegador_*: navegador_abrir y cada acción te devuelven '
                   'dónde quedaste y los elementos con su número (valen los de la última lista); navegador_ver suma una '
                   'captura y más texto, usala sólo cuando necesites mirar.'
                   + (' Para lo que no es una página web están escritorio_ver, _abrir_app, _click, _escribir, _tecla y '
                      '_scroll, sobre esa misma pantalla.' if escritorio else ''))
    donde = I.raices(agente)
    if donde is not None:
        out.append('Sólo podés tocar ' + (' y '.join(donde)) + ': fuera de ahí no podés leer ni escribir, y no llegás '
                   'a los servicios de la máquina de la persona. Si la tarea necesita otra carpeta, pedile que te la dé '
                   'en tus ajustes («Qué puede tocar»).')
    if disponible('terminales') and I.modo_de(agente) != 'computadora':
        out.append('Podés pasarle una tarea de código a una terminal de Jarvis (Claude Code, Codex, OpenCode…) '
                   'en un proyecto de la persona con terminal_tarea (mirá sus proyectos y terminales con '
                   'proyectos_ver). Escribí la tarea autosuficiente: objetivo, archivos y criterio de éxito. '
                   'Con esperar=true te devuelvo cómo cerró; si no, consultala con terminal_estado.')
    return out


# ─── Estado de la computadora de UN agente (GET /api/bots/{id}/computadora) ──

async def info_agente(agente: dict) -> dict:
    from plotspace.core import agentes_vista as VI
    from plotspace.core.agentes_escritorio import escritorios
    from plotspace.core.agentes_pc import computadoras
    aid = int(agente['id'])
    nav, esc = computadoras.navs.get(aid), escritorios.items.get(aid)
    ctl = VI.de(aid)[1]
    info = {'abierto': False, 'url': '', 'titulo': '', 'necesita': None, 'dialogo': None}
    if nav and nav.abierto:
        try:
            info.update(abierto=True, url=nav.page.url, titulo=await asyncio.wait_for(nav.page.title(), 3),
                        dialogo=nav.dialogo_publico(), necesita=({'tipo': 'detenida'} if nav.caida else nav.necesita))
        except Exception:
            pass
    e = await asyncio.to_thread(estado)
    return {'modo': e['computadora']['modo'], 'faltan': e['computadora']['faltan'], 'instalar': e['computadora']['instalar'],
            'prendida': bool((esc and esc.activo) or info['abierto']), 'navegador': info,
            'control': ctl.quien, 'esperando_control': ctl.esperando, 'aislamiento': e['aislamiento'],
            'partes': e['partes'], 'avisos': avisos_pendientes(aid)}


# ─── Listener (eventos del broadcaster) ───────────────────────────────────────

async def _on_evento(data: dict):
    if data.get('type') == 'agente_mensaje':
        m = data.get('mensaje') or {}
        if m.get('rol') == 'agente':
            await _vincular_respuesta(int(data['agente_id']), m)


_registrado = False


def registrar():
    """Engancha la computadora al chat (una vez): avisos, recibos y el cierre de
    las delegaciones."""
    global _registrado
    if _registrado:
        return
    try:
        from plotspace.core.agentes_pc import computadoras
        from plotspace.core.events import broadcaster
        from plotspace.core import agentes_delegar
        computadoras.on_aviso = on_aviso
        broadcaster.escuchar(_on_evento)
        broadcaster.escuchar(agentes_delegar.on_evento)
        _registrado = True
    except Exception as e:      # nunca romper el import del router
        print(f'[agentes] no se pudo enganchar la computadora: {e}')
