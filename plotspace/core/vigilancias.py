"""JARVIS — Vigilancias: el motor que mira por los agentes SIN gastar tokens.

Una rutina por evento corre sólo cuando el evento pasa. El chequeo es determinista (IMAP, HTTP + hash) y cuesta cero tokens
de modelo; al agente se lo despierta — o a la persona se le avisa — sólo cuando
llegó algo nuevo. Las vigilancias son rutinas (core/rutinas.py) con
`disparador` 'correo' o 'pagina', así comparten lista, historial y marcadores.

  correo   cada conexión (core/correo.py) se revisa cada 60 s (30–900, por
           conexión) con UNA sesión IMAP persistente; los correos nuevos pasan
           el filtro de cada rutina (leídos, newsletters, «sólo de», «nunca de»,
           Principal de Gmail) y se registran en `vigilancia_hallazgos` (dedupe
           por Message-ID o uidvalidity:uid).
  pagina   GET con el guard anti-SSRF (sólo destinos PÚBLICOS: ni loopback ni
           LAN, la IP validada se fija en la conexión) cada 5–1440 min; el texto
           normalizado (todo, un selector simple, un número o «aparece X») se
           compara por hash; la primera vez es la base. Tras un cambio hay un
           enfriamiento; bloqueada 3 veces seguidas (403/429/captcha) → se pausa
           con un aviso «Acción necesaria».

Qué pasa con un hallazgo (`accion` de la rutina):
  avisar      cero tokens: el server escribe una tarjeta en el chat del agente
              (rol 'aviso', meta.tipo 'correo' | 'pagina'), emite WS
              `agente_vigilancia` y deja una entrada en Actividad.
  agente      se despierta al agente con una corrida de la rutina (los correos
              se agrupan 90 s: una ráfaga = un turno; tope 12 por hora por rutina).
  si_importa  primero un FILTRO barato (sin herramientas ni sesión; Claude con
              haiku) decide: NADA → marcador callado `nada_importante`, ningún
              turno; importa → la corrida del agente con los datos (core/rutinas.filtrar).

Los textos de terceros llegan al agente envueltos como DATOS (<correos-nuevos>,
<cambio-de-pagina>) y en esos turnos lo que actúa siempre pregunta (core/agentes.py).
"""
import asyncio
import collections
import difflib
import hashlib
import ipaddress
import json
import re
import time
from datetime import datetime, timedelta
from urllib.parse import urljoin, urlsplit, urlunsplit

from plotspace.core import agentes as A
from plotspace.core import correo as CO
from plotspace.core import rutinas as R
from plotspace.core.database import get_db
from plotspace.core.idioma_ui import L

TICK_S = 15
CONCURRENCIA = 4
BACKOFF_S = (60, 120, 300, 900)
MAX_FALLAS_CREDENCIAL = 3
DEBOUNCE_S = 90
DEBOUNCE_MAX_S = 300
MAX_DESPERTARES_HORA = 12
MAX_ITEMS_AGENTE = 10
QUE_MIRAR = ('texto', 'numero', 'existe')
PAGINA_INTERVALO_MIN, PAGINA_INTERVALO_MAX, PAGINA_INTERVALO_DEF = 5, 1440, 15
PAGINA_ENFRIAMIENTO_DEF = 30
MAX_BLOQUEOS = 3
MAX_PAGINA_BYTES = 2_000_000
MAX_TEXTO_GUARDADO = 20_000
HALLAZGOS_DIAS = 30
HALLAZGOS_TOPE = 500
UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Jarvis'

_prox_correo: dict = {}       # cid -> monotonic: cuándo toca revisar de nuevo
_fallas_red: dict = {}        # cid -> fallas de red seguidas (backoff)
_despertares: dict = {}       # rutina_id -> deque[monotonic] (tope por hora)
_sem = None
_ultima_poda = 0.0


# ─── Configuración de las rutinas vigilancia ──────────────────────────────────

def _bool(v, defecto):
    return defecto if v is None else bool(v)


def _lista_remitentes(v) -> list:
    if isinstance(v, str):
        v = re.split(r'[,\s;]+', v)
    if not isinstance(v, list):
        return []
    out = []
    for x in v:
        s = str(x or '').strip().lower()
        if s and len(s) <= 254 and re.match(r'^[^\s<>"]+$', s) and s not in out:
            out.append(s)
    return out[:50]


def direccion_web(texto) -> str:
    """What people type («tienda.com/x») → a full address."""
    url = str(texto or '').strip()
    return url if not url or re.match(r'^[a-z][a-z0-9+.-]*://', url, re.I) else 'https://' + url


def validar_config(disparador: str, cfg, previo=None) -> dict:
    """La config de una vigilancia, limpia. ValueError legible."""
    cfg = cfg if isinstance(cfg, dict) else {}
    previo = previo if isinstance(previo, dict) else {}
    base = {**previo, **cfg}
    if disparador == 'correo':
        cid = str(base.get('conexion_id') or '').strip()
        if not cid or not CO.obtener_conexion(cid):
            raise ValueError(L('Elegí un correo conectado (o conectá uno).', 'Pick a connected mailbox (or connect one).'))
        return {'conexion_id': cid,
                'solo_de': _lista_remitentes(base.get('solo_de')),
                'nunca_de': _lista_remitentes(base.get('nunca_de')),
                'ignorar_masivos': _bool(base.get('ignorar_masivos'), True),
                'ignorar_leidos': _bool(base.get('ignorar_leidos'), True),
                'solo_principal': _bool(base.get('solo_principal'), False),
                'solo_importantes': _bool(base.get('solo_importantes'), False),
                'confiar': _bool(base.get('confiar'), False)}
    if disparador == 'pagina':
        url = direccion_web(base.get('url'))
        try:
            p = urlsplit(url)
        except ValueError:
            p = None
        if not p or p.scheme not in ('http', 'https') or not p.hostname or ' ' in url or len(url) > 2000:
            raise ValueError(L('Escribí la dirección de una página, por ejemplo tienda.com/producto.',
                               'Write the address of a page, for example shop.com/product.'))
        if _host_privado_literal(p.hostname):
            raise ValueError(L('Sólo se pueden vigilar páginas públicas de internet, no las de esta máquina ni las de tu red.',
                               'Only public web pages can be watched, not the ones on this machine or your network.'))
        if not re.search(r'[.:]', p.hostname):
            raise ValueError(L('Escribí la dirección de una página, por ejemplo tienda.com/producto.',
                               'Write the address of a page, for example shop.com/product.'))
        que = str(base.get('que_mirar') or 'texto').strip().lower()
        if que not in QUE_MIRAR:
            raise ValueError(L('Qué mirar: texto, numero o existe.', 'What to watch: texto, numero or existe.'))
        selector = str(base.get('selector') or '').strip()[:200]
        if selector and CO._ATexto._parse_sel(selector) is None:
            raise ValueError(L('Selector no soportado: usá etiqueta, #id, .clase, etiqueta.clase o etiqueta#id.',
                               'Unsupported selector: use tag, #id, .class, tag.class or tag#id.'))
        buscar = str(base.get('buscar') or '').strip()[:200]
        if que == 'existe' and not buscar:
            raise ValueError(L('Decime qué texto buscar en la página.', 'Tell me what text to look for on the page.'))

        def _entero(k, defecto, lo, hi):
            try:
                v = int(base.get(k) if base.get(k) is not None else defecto)
            except (TypeError, ValueError):
                v = defecto
            return max(lo, min(hi, v))
        return {'url': url, 'que_mirar': que, 'selector': selector, 'buscar': buscar,
                'intervalo_min': _entero('intervalo_min', PAGINA_INTERVALO_DEF, PAGINA_INTERVALO_MIN, PAGINA_INTERVALO_MAX),
                'enfriamiento_min': _entero('enfriamiento_min', PAGINA_ENFRIAMIENTO_DEF, 0, 1440),
                'via': 'http', 'confiar': _bool(base.get('confiar'), False)}
    return {}


def cursor_tras_editar(disparador, cursor, cfg_viejo, cfg_nuevo) -> dict:
    """Si cambió QUÉ se mira de una página, la base vuelve a cero."""
    cursor = dict(cursor or {})
    if disparador == 'pagina':
        viejo = cfg_viejo or {}
        if any(viejo.get(k) != cfg_nuevo.get(k) for k in ('url', 'que_mirar', 'selector', 'buscar')):
            return {}
    return cursor


def config_publica(disparador, cfg: dict) -> dict:
    return dict(cfg or {})


def cuando(r: dict, idioma: str = 'es') -> str:
    """El texto dice QUÉ vigila, nunca cada cuánto."""
    es = not str(idioma).startswith('en')
    cfg = r.get('config') or {}
    if r['disparador'] == 'correo':
        con = CO.obtener_conexion(cfg.get('conexion_id')) or {}
        d = con.get('direccion') or '?'
        return f'Correos nuevos en {d}' if es else f'New mail in {d}'
    url = cfg.get('url') or ''
    p = urlsplit(url) if url else None
    corto = ((p.hostname or '') + (p.path if p and p.path not in ('', '/') else ''))[:60] if p else url
    if cfg.get('que_mirar') == 'existe':
        b = cfg.get('buscar') or ''
        return f'Si aparece «{b}» en {corto}' if es else f'If “{b}” shows up on {corto}'
    if cfg.get('que_mirar') == 'numero':
        return f'Si cambia el número en {corto}' if es else f'If the number changes on {corto}'
    return f'Cambios en {corto}' if es else f'Changes on {corto}'


def conexion_de(r: dict):
    con = CO.obtener_conexion((r.get('config') or {}).get('conexion_id'))
    if not con:
        return None
    return {'id': con['id'], 'nombre': con['nombre'], 'direccion': con['direccion'],
            'proveedor': con['proveedor'], 'estado': con['estado'], 'detalle': con['detalle'],
            'ultimo_chequeo': con.get('ultimo_chequeo')}


def estado_publico(r: dict) -> dict:
    cur = r.get('cursor') or {}
    conn = get_db()
    try:
        pend = conn.execute('SELECT COUNT(*) FROM vigilancia_hallazgos WHERE rutina_id=? AND entregado=0',
                            (r['id'],)).fetchone()[0]
        ult = conn.execute('SELECT ts FROM vigilancia_hallazgos WHERE rutina_id=? ORDER BY id DESC LIMIT 1',
                           (r['id'],)).fetchone()
    finally:
        conn.close()
    out = {'pendientes': pend, 'ultimo_hallazgo': ult['ts'] if ult else None}
    if r['disparador'] == 'pagina':
        out.update(ultimo_chequeo=cur.get('ultimo_chequeo'), proximo_chequeo=cur.get('proximo'),
                   valor=cur.get('extracto') or '', bloqueos=int(cur.get('bloqueos') or 0))
    return out


# ─── Hallazgos ────────────────────────────────────────────────────────────────

def registrar_hallazgo(rid: str, cid, clave: str, resumen: dict) -> int:
    """El id del hallazgo nuevo, o 0 si ya estaba (dedupe)."""
    conn = get_db()
    try:
        cur = conn.execute('INSERT OR IGNORE INTO vigilancia_hallazgos (rutina_id, conexion_id, clave, resumen, ts) '
                           'VALUES (?,?,?,?,?)', (rid, cid, str(clave)[:300],
                                                  json.dumps(resumen, ensure_ascii=False), R.iso(R.ahora())))
        conn.commit()
        return cur.lastrowid if cur.rowcount else 0
    finally:
        conn.close()


def _hallazgo_dict(row) -> dict:
    d = dict(row)
    try:
        d['resumen'] = json.loads(d.get('resumen') or '{}')
    except ValueError:
        d['resumen'] = {}
    d['entregado'] = bool(d.get('entregado'))
    return d


def pendientes(rid: str) -> list:
    conn = get_db()
    try:
        return [_hallazgo_dict(r) for r in conn.execute(
            'SELECT * FROM vigilancia_hallazgos WHERE rutina_id=? AND entregado=0 ORDER BY id', (rid,)).fetchall()]
    finally:
        conn.close()


def marcar_entregados(ids) -> None:
    ids = [int(i) for i in ids or []]
    if not ids:
        return
    conn = get_db()
    try:
        conn.execute(f'UPDATE vigilancia_hallazgos SET entregado=1 WHERE id IN ({",".join("?" * len(ids))})', ids)
        conn.commit()
    finally:
        conn.close()


def hallazgos(rid: str = None, aid=None, n: int = 20) -> list:
    n = max(1, min(int(n or 20), 200))
    conn = get_db()
    try:
        if rid:
            rows = conn.execute('SELECT * FROM vigilancia_hallazgos WHERE rutina_id=? ORDER BY id DESC LIMIT ?',
                                (rid, n)).fetchall()
        else:
            rows = conn.execute('SELECT h.* FROM vigilancia_hallazgos h JOIN agente_rutinas r ON r.id = h.rutina_id '
                                'WHERE r.agente_id=? ORDER BY h.id DESC LIMIT ?', (int(aid), n)).fetchall()
        return [_hallazgo_dict(r) for r in rows]
    finally:
        conn.close()


def podar_hallazgos() -> None:
    limite = R.iso(R.ahora() - timedelta(days=HALLAZGOS_DIAS))
    conn = get_db()
    try:
        conn.execute('DELETE FROM vigilancia_hallazgos WHERE ts < ? AND entregado=1', (limite,))
        for (rid,) in conn.execute('SELECT DISTINCT rutina_id FROM vigilancia_hallazgos').fetchall():
            conn.execute('DELETE FROM vigilancia_hallazgos WHERE rutina_id=? AND id NOT IN '
                         '(SELECT id FROM vigilancia_hallazgos WHERE rutina_id=? ORDER BY id DESC LIMIT ?)',
                         (rid, rid, HALLAZGOS_TOPE))
        conn.commit()
    finally:
        conn.close()


# ─── Avisos al chat y eventos ─────────────────────────────────────────────────

async def _aviso(aid, texto: str, meta: dict) -> dict:
    m = A.guardar_mensaje(aid, 'aviso', texto, meta=meta)
    await A.motor._emit({'type': 'agente_mensaje', 'agente_id': int(aid), 'mensaje': m})
    return m


async def _emitir_hallazgo(r: dict, tipo: str, n: int, items: list):
    await A.motor._emit({'type': 'agente_vigilancia', 'agente_id': int(r['agente_id']), 'rutina_id': r['id'],
                         'rutina': r['nombre'], 'tipo': tipo, 'accion': r.get('accion'), 'n': int(n),
                         'items': items[:5]})


def _item_correo(h: dict) -> dict:
    s = h['resumen']
    return {'de': s.get('de'), 'de_nombre': s.get('de_nombre'), 'asunto': s.get('asunto'),
            'fecha': s.get('fecha')}


def _para_agente(cid: str, items: list) -> list:
    """Lo que ve el agente de cada correo (≤10 + «y N más»)."""
    out = []
    for s in items[:MAX_ITEMS_AGENTE]:
        de = f'{s.get("de_nombre")} <{s.get("de")}>' if s.get('de_nombre') else s.get('de')
        out.append({'id': f'{cid}:{s.get("uidvalidity")}:{s.get("uid")}', 'de': de, 'asunto': s.get('asunto'),
                    'fecha': s.get('fecha'), 'fragmento': s.get('fragmento')})
    if len(items) > MAX_ITEMS_AGENTE:
        out.append(f'y {len(items) - MAX_ITEMS_AGENTE} más')
    return out


async def avisar_correos(r: dict, hs: list, prueba: bool = False) -> None:
    """«Solo avisarme»: la tarjeta en el chat, sin modelo."""
    cid = (r.get('config') or {}).get('conexion_id')
    con = CO.obtener_conexion(cid) or {}
    items = [_item_correo(h) for h in hs]
    n = len(items)
    texto = L(f'{n} correo{"s" if n != 1 else ""} nuevo{"s" if n != 1 else ""} en {con.get("direccion", "")}',
              f'{n} new email{"s" if n != 1 else ""} in {con.get("direccion", "")}')
    await _aviso(r['agente_id'], texto, {'tipo': 'correo', 'rutina_id': r['id'], 'rutina': r['nombre'],
                                         'conexion_id': cid, 'direccion': con.get('direccion'), 'n': n,
                                         'items': items[:MAX_ITEMS_AGENTE], 'mas': max(0, n - MAX_ITEMS_AGENTE),
                                         'prueba': prueba})
    marcar_entregados([h['id'] for h in hs if h.get('id')])
    e = R.nueva_ejecucion(r, 'manual' if prueba else 'correo', 'ok', L(f'{n} correos · aviso', f'{n} emails · notice'))
    await R._emitir_ejecucion(r, r['id'], e['id'], 'ok')
    await _emitir_hallazgo(r, 'correo', n, items)
    primero = items[0] if items else {}
    await R.actividad(r['agente_id'], 'correo', L(
        f'{n} correo(s) nuevo(s): {primero.get("de_nombre") or primero.get("de") or ""} — {primero.get("asunto") or ""}',
        f'{n} new email(s): {primero.get("de_nombre") or primero.get("de") or ""} — {primero.get("asunto") or ""}'))


async def avisar_pagina(r: dict, cambio: dict, prueba: bool = False) -> None:
    cfg = r.get('config') or {}
    await _aviso(r['agente_id'], L(f'Cambió {cfg.get("url")}', f'{cfg.get("url")} changed'),
                 {'tipo': 'pagina', 'rutina_id': r['id'], 'rutina': r['nombre'], 'prueba': prueba, **cambio})
    e = R.nueva_ejecucion(r, 'manual' if prueba else 'pagina', 'ok', L('Cambio · aviso', 'Change · notice'))
    await R._emitir_ejecucion(r, r['id'], e['id'], 'ok')
    await _emitir_hallazgo(r, 'pagina', 1, [cambio])
    await R.actividad(r['agente_id'], 'pagina', L(f'Cambió la página de «{r["nombre"]}»',
                                                  f'The page of “{r["nombre"]}” changed'))


async def _accion_necesaria(aid, motivo: str, texto: str, **extra) -> None:
    await _aviso(aid, texto, {'tipo': 'accion_necesaria', 'motivo': motivo, 'resuelta': False, **extra})


# ─── Correo ───────────────────────────────────────────────────────────────────

def _semaforo():
    global _sem
    if _sem is None:
        _sem = asyncio.Semaphore(CONCURRENCIA)
    return _sem


async def _emitir_conexion(con_id, estado, detalle):
    await A.motor._emit({'type': 'conexion_estado', 'id': con_id, 'estado': estado, 'detalle': detalle})


async def revisar_conexion(con: dict, rs: list, momento: datetime = None) -> int:
    """Revisa una bandeja y reparte lo nuevo entre sus rutinas. Devuelve
    cuántos hallazgos nuevos registró."""
    momento = momento or R.ahora()
    cid = con['id']
    quiere_principal = con['proveedor'] == 'gmail' and any((r.get('config') or {}).get('solo_principal') for r in rs)
    try:
        async with _semaforo():
            items, cursor, _omitidos = await asyncio.to_thread(CO.revisar, con, quiere_principal)
    except CO.ErrorCorreo as e:
        if e.estado == 'credencial':
            # Tres rechazos seguidos → pausa: insistir puede bloquear la cuenta.
            fallas = int(con.get('fallas') or 0) + 1
            nuevo = 'pausada' if fallas >= MAX_FALLAS_CREDENCIAL else 'credencial'
            CO.set_conexion(cid, estado=nuevo, detalle=e.detalle, fallas=fallas, ultimo_chequeo=R.iso(momento))
            _prox_correo[cid] = time.monotonic() + BACKOFF_S[min(fallas, len(BACKOFF_S)) - 1]
            if con['estado'] not in ('credencial', 'pausada'):
                for aid in sorted({int(r['agente_id']) for r in rs}):
                    await _accion_necesaria(aid, 'correo_credencial', e.detalle, conexion_id=cid,
                                            direccion=con['direccion'], detalle=e.detalle)
        else:
            n = _fallas_red.get(cid, 0) + 1
            _fallas_red[cid] = n
            nuevo = 'error'
            CO.set_conexion(cid, estado=nuevo, detalle=e.detalle, ultimo_chequeo=R.iso(momento))
            _prox_correo[cid] = time.monotonic() + BACKOFF_S[min(n, len(BACKOFF_S)) - 1]
        if con['estado'] != nuevo or con['detalle'] != e.detalle:
            await _emitir_conexion(cid, nuevo, e.detalle)
        return 0
    _fallas_red.pop(cid, None)
    _prox_correo[cid] = time.monotonic() + int(con.get('intervalo') or CO.INTERVALO_DEF)
    CO.set_conexion(cid, estado='ok', detalle='', fallas=0, cursor=cursor, ultimo_chequeo=R.iso(momento))
    if con['estado'] != 'ok':
        await _emitir_conexion(cid, 'ok', '')
    nuevos_total = 0
    for r in rs:
        elegidos = [it for it in items if CO.pasa_filtros(it, r.get('config'))]
        nuevos = []
        for it in elegidos:
            hid = registrar_hallazgo(r['id'], cid, it['clave'], it)
            if hid:
                nuevos.append({'id': hid, 'resumen': it})
        nuevos_total += len(nuevos)
        if nuevos and r.get('accion') == 'avisar':
            await avisar_correos(r, nuevos)
    return nuevos_total


def _cupo_despertar(rid) -> bool:
    dq = _despertares.setdefault(rid, collections.deque())
    t = time.monotonic()
    while dq and t - dq[0] > 3600:
        dq.popleft()
    return len(dq) < MAX_DESPERTARES_HORA


async def _despertar(r: dict, disparo: str, payload, n: int) -> dict:
    """«Solo si importa» pasa primero por el filtro barato (core/rutinas.filtrar);
    «Despertar al agente» encola la corrida directo."""
    if r.get('accion') == 'si_importa':
        return await R.filtrar(r, disparo, payload=payload, n=n)
    return await R.disparar(r, disparo, payload=payload, n=n)


async def entregar_pendientes(momento: datetime = None) -> int:
    """Despierta al agente con lo juntado (rutinas 'agente' / 'si_importa'): los
    correos se agrupan DEBOUNCE_S desde el último (tope DEBOUNCE_MAX_S desde el
    primero); un cambio de página va enseguida."""
    momento = momento or R.ahora()
    entregadas = 0
    for r in R.listar(disparadores=R.VIGILANCIAS):
        if not r['activa'] or r.get('accion') not in ('agente', 'si_importa'):
            continue
        hs = pendientes(r['id'])
        if not hs:
            continue
        if r['disparador'] == 'correo':
            ts = [R.de_iso(h['ts']) or momento for h in hs]
            if (momento - max(ts)).total_seconds() < DEBOUNCE_S and \
                    (momento - min(ts)).total_seconds() < DEBOUNCE_MAX_S:
                continue
            if not _cupo_despertar(r['id']):
                continue                # se sigue juntando: sale en la próxima ventana
        if R._en_curso(r['id']) or r['id'] in R._triando:
            continue                    # la corrida anterior sigue: se entrega después
        if r['disparador'] == 'correo':
            cid = (r.get('config') or {}).get('conexion_id')
            payload = _para_agente(cid, [h['resumen'] for h in hs])
            disparo = 'correo'
        else:
            payload = hs[-1]['resumen']
            disparo = 'pagina'
        _despertares.setdefault(r['id'], collections.deque()).append(time.monotonic())
        await _despertar(r, disparo, payload, len(hs))
        marcar_entregados([h['id'] for h in hs])
        await _emitir_hallazgo(r, r['disparador'], len(hs),
                               [_item_correo(h) for h in hs] if r['disparador'] == 'correo' else [hs[-1]['resumen']])
        entregadas += 1
    return entregadas


# ─── Páginas ──────────────────────────────────────────────────────────────────

class PaginaBloqueada(Exception):
    pass


class ErrorPagina(Exception):
    pass


def _host_privado_literal(host: str) -> bool:
    h = str(host or '').strip('[]').lower()
    if h in ('localhost', 'localhost.localdomain') or h.endswith('.localhost') or h.endswith('.local'):
        return True
    try:
        ip = ipaddress.ip_address(h)
    except ValueError:
        return False
    return not ip.is_global


def _ip_publica(host: str) -> str:
    """Resuelve y exige que TODAS las IPs sean públicas (más estricto que
    core/ssrf: una vigilancia desatendida, que un agente puede crear, no mira la LAN)."""
    from plotspace.core import ssrf
    if _host_privado_literal(host):
        raise ErrorPagina(L('Sólo se vigilan páginas públicas.', 'Only public pages can be watched.'))
    ips = ssrf._resolver(host)
    if not ips:
        raise ErrorPagina(L(f'No encuentro {host}.', f"I can't find {host}."))
    for ip in ips:
        if ssrf._ip_bloqueada(ip) or not ipaddress.ip_address(ip.split('%')[0]).is_global:
            raise ErrorPagina(L(f'{host} apunta a una dirección interna.', f'{host} points to an internal address.'))
    return ips[0]


_MARCAS_BLOQUEO = ('captcha', 'are you a human', 'are you human', 'verify you are human', 'cf-chl-',
                   'access denied', 'unusual traffic', 'robot check')


def traer_pagina(url: str) -> str:
    """GET con anti-SSRF en CADA salto, la IP validada fijada en la conexión
    (cierra el DNS-rebinding entre el chequeo y el connect), tope de 2 MB.
    SÍNCRONO (httpx): desde async, en to_thread. Lanza PaginaBloqueada / ErrorPagina."""
    import httpx
    actual = url
    for _ in range(6):
        p = urlsplit(actual)
        if p.scheme not in ('http', 'https') or not p.hostname:
            raise ErrorPagina(L('Dirección inválida.', 'Invalid address.'))
        ip = _ip_publica(p.hostname)
        netloc = f'[{ip}]' if ':' in ip else ip
        if p.port:
            netloc += f':{p.port}'
        destino = urlunsplit((p.scheme, netloc, p.path or '/', p.query, ''))
        host_hdr = p.hostname + (f':{p.port}' if p.port else '')
        ext = {'sni_hostname': p.hostname} if p.scheme == 'https' else {}
        try:
            with httpx.Client(timeout=20, follow_redirects=False) as cl:
                with cl.stream('GET', destino, extensions=ext, headers={
                        'Host': host_hdr, 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
                        'Accept-Language': 'es,en;q=0.8'}) as resp:
                    if resp.status_code in (301, 302, 303, 307, 308) and resp.headers.get('location'):
                        actual = urljoin(actual, resp.headers['location'])
                        continue
                    if resp.status_code in (401, 403, 429):
                        raise PaginaBloqueada(L(f'La página respondió {resp.status_code} (bloqueada o pide iniciar sesión).',
                                                f'The page answered {resp.status_code} (blocked or asks to sign in).'))
                    if resp.status_code >= 400:
                        raise ErrorPagina(L(f'La página respondió {resp.status_code}.', f'The page answered {resp.status_code}.'))
                    cuerpo = b''
                    for trozo in resp.iter_bytes():
                        cuerpo += trozo
                        if len(cuerpo) > MAX_PAGINA_BYTES:
                            break
                    texto = cuerpo[:MAX_PAGINA_BYTES].decode(resp.encoding or 'utf-8', 'replace')
        except httpx.HTTPError as e:
            raise ErrorPagina(L(f'No pude abrir la página: {type(e).__name__}.', f"Couldn't open the page: {type(e).__name__}."))
        bajo = texto[:20000].lower()
        if any(m in bajo for m in _MARCAS_BLOQUEO) and len(html_visible(texto)) < 2000:
            raise PaginaBloqueada(L('La página pide verificar que sos humano (captcha).',
                                    'The page asks to verify you are human (captcha).'))
        return texto
    raise ErrorPagina(L('Demasiadas redirecciones.', 'Too many redirects.'))


def html_visible(html_txt: str) -> str:
    return CO.html_a_texto(html_txt)


_RE_NUMERO = re.compile(r'\d[\d.,  ]*\d|\d')


def extraer(html_txt: str, cfg: dict) -> tuple:
    """(valor normalizado para el hash, texto guardado, extracto para mostrar)."""
    texto = CO.html_a_texto(html_txt, cfg.get('selector') or '')
    plano = re.sub(r'[ \t]+', ' ', texto).strip()
    que = cfg.get('que_mirar') or 'texto'
    if que == 'numero':
        m = _RE_NUMERO.search(plano)
        crudo = m.group(0).strip() if m else ''
        return re.sub(r'\D', '', crudo), crudo, crudo
    if que == 'existe':
        buscar = str(cfg.get('buscar') or '').strip()
        esta = bool(buscar) and buscar.lower() in plano.lower()
        return ('si' if esta else 'no'), ('si' if esta else 'no'), ('si' if esta else 'no')
    guardado = plano[:MAX_TEXTO_GUARDADO]
    return re.sub(r'\s+', ' ', plano), guardado, re.sub(r'\s+', ' ', plano)[:300]


def diferencias(antes: str, ahora: str, n: int = 10) -> tuple:
    """(agregado, quitado): las líneas que cambiaron (≤ n cada una, ≤ 200 caracteres)."""
    a = [x for x in str(antes or '').split('\n') if x.strip()]
    b = [x for x in str(ahora or '').split('\n') if x.strip()]
    agregado, quitado = [], []
    for linea in difflib.ndiff(a, b):
        if linea.startswith('+ ') and len(agregado) < n:
            agregado.append(linea[2:][:200])
        elif linea.startswith('- ') and len(quitado) < n:
            quitado.append(linea[2:][:200])
    return agregado, quitado


def _cambio(cfg: dict, cur: dict, guardado: str, extracto: str) -> dict:
    c = {'url': cfg.get('url'), 'que_mirar': cfg.get('que_mirar'), 'antes': cur.get('extracto') or '',
         'ahora': extracto}
    if cfg.get('que_mirar') == 'texto':
        c['agregado'], c['quitado'] = diferencias(cur.get('texto') or '', guardado)
    if cfg.get('que_mirar') == 'existe':
        c['buscar'] = cfg.get('buscar')
        c['aparece'] = extracto == 'si'
    return c


async def revisar_pagina(r: dict, momento: datetime = None, prueba: bool = False) -> dict:
    """Una revisión de una página. Devuelve {estado: base|igual|cambio|bloqueada|error, cambio?}."""
    momento = momento or R.ahora()
    cfg = r.get('config') or {}
    cur = dict(r.get('cursor') or {})
    intervalo = timedelta(minutes=int(cfg.get('intervalo_min') or PAGINA_INTERVALO_DEF))
    try:
        async with _semaforo():
            html_txt = await asyncio.to_thread(traer_pagina, cfg.get('url'))
    except PaginaBloqueada as e:
        cur['bloqueos'] = int(cur.get('bloqueos') or 0) + 1
        cur['proximo'] = R.iso(momento + intervalo)
        cur['ultimo_chequeo'] = R.iso(momento)
        if cur['bloqueos'] >= MAX_BLOQUEOS:
            R.set_rutina(r['id'], cursor=cur, activa=0, estado='bloqueada', detalle=str(e))
            await _accion_necesaria(r['agente_id'], 'pagina_bloqueada',
                                    L(f'«{r["nombre"]}» se pausó: la página la bloquea.',
                                      f'“{r["nombre"]}” was paused: the page blocks it.'),
                                    rutina_id=r['id'], rutina=r['nombre'], url=cfg.get('url'), detalle=str(e))
        else:
            R.set_rutina(r['id'], cursor=cur, estado='error', detalle=str(e))
        await R.emitir_cambio(r['agente_id'])
        return {'estado': 'bloqueada', 'detalle': str(e)}
    except Exception as e:
        cur['fallas'] = int(cur.get('fallas') or 0) + 1
        espera = timedelta(seconds=BACKOFF_S[min(cur['fallas'], len(BACKOFF_S)) - 1])
        cur['proximo'] = R.iso(momento + min(intervalo, espera))
        cur['ultimo_chequeo'] = R.iso(momento)
        R.set_rutina(r['id'], cursor=cur, estado='error', detalle=str(e)[:300])
        await R.emitir_cambio(r['agente_id'])
        return {'estado': 'error', 'detalle': str(e)[:300]}
    valor, guardado, extracto = extraer(html_txt, cfg)
    h = hashlib.sha256(valor.encode('utf-8')).hexdigest()
    cur.update(bloqueos=0, fallas=0, ultimo_chequeo=R.iso(momento))
    resultado = {'estado': 'igual'}
    if not cur.get('hash'):
        resultado = {'estado': 'base'}
    elif h != cur['hash']:
        cambio = _cambio(cfg, cur, guardado, extracto)
        resultado = {'estado': 'cambio', 'cambio': cambio}
    cambio_ok = resultado['estado'] == 'cambio'
    enfriar = timedelta(minutes=int(cfg.get('enfriamiento_min') or 0)) if cambio_ok else timedelta(0)
    cur.update(hash=h, extracto=extracto, texto=guardado if cfg.get('que_mirar') == 'texto' else '',
               proximo=R.iso(momento + max(intervalo, enfriar)))
    estado_r = r['estado'] if r['estado'] not in ('error', 'bloqueada') else 'ok'
    R.set_rutina(r['id'], cursor=cur, estado=estado_r, detalle='' if estado_r == 'ok' else r['detalle'])
    if cambio_ok:
        hid = registrar_hallazgo(r['id'], None, f'{h}:{int(momento.timestamp())}', resultado['cambio'])
        if r.get('accion') == 'avisar':
            marcar_entregados([hid])
            await avisar_pagina(r, resultado['cambio'], prueba)
    await R.emitir_cambio(r['agente_id'])
    return resultado


# ─── Probar / Ejecutar ahora ──────────────────────────────────────────────────

async def probar_rutina(r: dict) -> dict:
    """«Probar» una vigilancia: revisa YA y, si no hubo nada nuevo,
    hace el trabajo con lo último que hay (marcado como prueba)."""
    if r['disparador'] == 'correo':
        cid = (r.get('config') or {}).get('conexion_id')
        con = CO.obtener_conexion(cid)
        if not con:
            raise LookupError(L('Esa automatización no tiene un correo conectado.', 'That automation has no connected mailbox.'))
        try:
            items = await asyncio.to_thread(CO.ultimos, con, 3)
        except CO.ErrorCorreo as e:
            return {'estado': 'error', 'detalle': e.detalle}
        if not items:
            return {'estado': 'vacio', 'detalle': L('La bandeja está vacía.', 'The mailbox is empty.')}
        if r.get('accion') == 'avisar':
            await avisar_correos(r, [{'id': None, 'resumen': it} for it in items], prueba=True)
            return {'estado': 'ok', 'n': len(items)}
        e = await _despertar(r, 'manual', _para_agente(cid, items), len(items))
        return {'estado': e['estado'], 'ejecucion': e}
    res = await revisar_pagina(r, prueba=True)
    if res['estado'] in ('bloqueada', 'error'):
        return res
    r = R.obtener(r['id'])
    cur = r.get('cursor') or {}
    cambio = res.get('cambio') or {'url': (r.get('config') or {}).get('url'), 'que_mirar': r['config'].get('que_mirar'),
                                   'antes': '', 'ahora': cur.get('extracto') or '', 'sin_cambios': True}
    if r.get('accion') == 'avisar':
        if res['estado'] != 'cambio':
            await avisar_pagina(r, cambio, prueba=True)
        return {'estado': 'ok', 'resultado': res['estado']}
    if res['estado'] == 'cambio':
        hs = pendientes(r['id'])
        marcar_entregados([h['id'] for h in hs])
    e = await _despertar(r, 'manual', cambio, 1)
    return {'estado': e['estado'], 'ejecucion': e, 'resultado': res['estado']}


# ─── El poller ────────────────────────────────────────────────────────────────

async def tick(momento: datetime = None) -> None:
    global _ultima_poda
    momento = momento or R.ahora()
    for r in R.reanudar_silenciadas(momento):           # «Silenciar 1 h» vencido
        await R.emitir_cambio(r['agente_id'])
    activas = [r for r in R.listar(disparadores=R.VIGILANCIAS) if r['activa']]
    if not activas:
        await entregar_pendientes(momento)
        return
    conn = get_db()
    try:
        agentes_vivos = {x[0] for x in conn.execute('SELECT id FROM agentes WHERE archivado=0').fetchall()}
    finally:
        conn.close()
    activas = [r for r in activas if r['agente_id'] in agentes_vivos]
    por_con = collections.defaultdict(list)
    for r in activas:
        if r['disparador'] == 'correo':
            por_con[(r.get('config') or {}).get('conexion_id')].append(r)
    tareas = []
    for cid, rs in por_con.items():
        con = CO.obtener_conexion(cid)
        if not con or con['estado'] == 'pausada':
            continue
        if time.monotonic() < _prox_correo.get(cid, 0):
            continue
        tareas.append(revisar_conexion(con, rs, momento))
    for r in activas:
        if r['disparador'] != 'pagina':
            continue
        prox = R.de_iso((r.get('cursor') or {}).get('proximo'))
        if prox is None or prox <= momento:
            tareas.append(revisar_pagina(r, momento))
    if tareas:
        for res in await asyncio.gather(*tareas, return_exceptions=True):
            if isinstance(res, Exception):
                print(f'[vigilancias] revisión falló: {res}')
    await entregar_pendientes(momento)
    if time.monotonic() - _ultima_poda > 3600:
        _ultima_poda = time.monotonic()
        await asyncio.to_thread(podar_hallazgos)


async def poller_vigilancias():
    """Arranca con el server (main.py). Cada 15 s mira qué toca revisar."""
    R.asegurar_observador()
    while True:
        try:
            await tick()
        except Exception as e:
            print(f'[vigilancias] tick falló: {e}')
        await asyncio.sleep(TICK_S)
