"""
memoria_categorias — las categorías de la memoria compartida de un proyecto.

Cada memoria pertenece a UNA categoría: así el INDEX se agrupa por tema, el
recall gana una señal y la salud se reporta por cuadro. El campo `categoria:`
del frontmatter es la fuente de verdad; si falta (o no es una de la lista del
proyecto), `clasificar()` la infiere por tags/slug (determinista, cero API) y
lo que no matchea queda 'sin-clasificar' para que el lint lo marque.

DE QUIÉN SON LAS CATEGORÍAS
---------------------------
De cada PROYECTO. Por defecto, un juego chico y genérico
(`plotspace/protocolos/categorias.json`: arquitectura, backend, frontend,
datos, infra, entorno, producto, decisiones). Un proyecto lo reemplaza con su
propio `.jarvis/categorias.json` (mismo formato: [{id, nombre, keywords}]) —
este repo lo hace con las suyas (terminales, voz, cuentas…). Antes las de
Jarvis se imponían en los proyectos de cualquiera.

Módulo compartido: lo usan el router (parser + INDEX), el recall (señal), el
lint (salud) y el protocolo (la lista del bloque). Stdlib pura.
"""
import json
import os

OVERRIDE = os.path.join('.jarvis', 'categorias.json')
SIN_CLASIFICAR = 'sin-clasificar'

_DEFAULT_RUTA = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                             'protocolos', 'categorias.json')


def _normalizar(datos) -> list:
    """La lista validada [{id, nombre, keywords:set}], o [] si el formato no
    sirve. Un id tiene que ser un slug corto; uno repetido se ignora."""
    if not isinstance(datos, list):
        return []
    out, vistos = [], set()
    for c in datos:
        if not isinstance(c, dict):
            continue
        cid = str(c.get('id') or '').strip().lower()
        if not cid or cid == SIN_CLASIFICAR or cid in vistos or len(cid) > 40 \
                or not all(ch.isalnum() or ch == '-' for ch in cid):
            continue
        vistos.add(cid)
        kws = c.get('keywords') if isinstance(c.get('keywords'), list) else []
        out.append({'id': cid,
                    'nombre': str(c.get('nombre') or cid).strip()[:60] or cid,
                    'keywords': {str(k).strip().lower() for k in kws if str(k).strip()}
                    | {cid}})
    return out


def _leer(ruta: str) -> list:
    try:
        with open(ruta, encoding='utf-8') as f:
            return _normalizar(json.load(f))
    except (OSError, ValueError):
        return []


_DEFAULT = _leer(_DEFAULT_RUTA)
_cache: dict = {}            # ruta del override → (mtime, lista)


def categorias(project_path: str = None) -> list:
    """Las categorías del proyecto: su `.jarvis/categorias.json` si existe y es
    válido, si no las genéricas. Cacheado por mtime del override."""
    if not project_path:
        return _DEFAULT
    ruta = os.path.join(project_path, OVERRIDE)
    try:
        mtime = os.path.getmtime(ruta)
    except OSError:
        return _DEFAULT
    previo = _cache.get(ruta)
    if previo and previo[0] == mtime:
        return previo[1]
    lista = _leer(ruta) or _DEFAULT
    _cache[ruta] = (mtime, lista)
    return lista


def ids(project_path: str = None) -> list:
    """Los ids en el orden del proyecto (el del INDEX)."""
    return [c['id'] for c in categorias(project_path)]


def nombre(cid: str, project_path: str = None) -> str:
    if cid == SIN_CLASIFICAR:
        return 'Sin clasificar'
    return next((c['nombre'] for c in categorias(project_path) if c['id'] == cid), cid)


def es_valida(cid: str, project_path: str = None) -> bool:
    return cid == SIN_CLASIFICAR or any(c['id'] == cid for c in categorias(project_path))


def clasificar(tags, slug: str, project_path: str = None) -> str:
    """Infiere la categoría por tags + tokens del slug (fallback determinista
    cuando el frontmatter no trae una `categoria:` del proyecto).
    'sin-clasificar' si no matchea ninguna — el lint lo marca."""
    toks = {str(t).strip().lower() for t in (tags or []) if str(t).strip()}
    toks |= {p for p in (slug or '').lower().split('-') if p}
    mejor, score = SIN_CLASIFICAR, 0
    for c in categorias(project_path):
        s = len(toks & c['keywords'])
        if s > score:
            mejor, score = c['id'], s
    return mejor


# Compatibilidad: las genéricas (las que ve un proyecto sin override).
CATEGORIAS = _DEFAULT
ORDEN = [c['id'] for c in _DEFAULT]
NOMBRE = {c['id']: c['nombre'] for c in _DEFAULT}
NOMBRE[SIN_CLASIFICAR] = 'Sin clasificar'
