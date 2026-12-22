"""What the person deletes from «Archivos»: moved to the data directory, not removed,
so «Deshacer» brings it back whole, whether git knew it or not.

    data/papelera/<id>/meta.json   {proyecto, ruta, ts}
    data/papelera/<id>/contenido   the file or folder

Emptied by itself: DIAS days, or beyond MAX items, whenever something new comes in.
"""
import json
import os
import re
import secrets
import shutil
import time

from plotspace.core.datadir import ruta_data

DIAS = 7
MAX = 60
_ID = re.compile(r'^\d{10}-[0-9a-f]{8}$')


class Ocupado(Exception):
    """Something else is now where it was."""


def _carpeta(*partes: str) -> str:
    return ruta_data('papelera', *partes)


def tirar(proyecto: int, base: str, rel: str) -> str:
    """Moves base/rel to the bin → its id. If the move fails, the original stays."""
    ident = f'{int(time.time())}-{secrets.token_hex(4)}'
    d = _carpeta(ident)
    os.makedirs(d, mode=0o700)
    try:
        with open(os.path.join(d, 'meta.json'), 'w', encoding='utf-8') as f:
            json.dump({'proyecto': int(proyecto), 'ruta': rel, 'ts': int(time.time())}, f)
        shutil.move(os.path.join(base, rel), os.path.join(d, 'contenido'))
    except BaseException:
        if os.path.lexists(os.path.join(base, rel)):
            shutil.rmtree(d, ignore_errors=True)
        raise
    vaciar_viejos()
    return ident


def ver(ident: str) -> dict:
    """{proyecto, ruta, ts} or None."""
    if not _ID.match(ident or ''):
        return None
    try:
        with open(_carpeta(ident, 'meta.json'), encoding='utf-8') as f:
            meta = json.load(f)
    except (OSError, ValueError):
        return None
    return meta if os.path.lexists(_carpeta(ident, 'contenido')) else None


def restaurar(ident: str, destino: str) -> None:
    """Puts the item back at `destino` (absolute, already validated)."""
    if os.path.lexists(destino):
        raise Ocupado(destino)
    os.makedirs(os.path.dirname(destino), exist_ok=True)
    shutil.move(_carpeta(ident, 'contenido'), destino)
    shutil.rmtree(_carpeta(ident), ignore_errors=True)


def vaciar_viejos(ahora: float = None) -> int:
    ahora = ahora or time.time()
    try:
        ids = sorted((n for n in os.listdir(_carpeta()) if _ID.match(n)), reverse=True)
    except FileNotFoundError:
        return 0
    fuera = [n for i, n in enumerate(ids) if i >= MAX or ahora - int(n.split('-')[0]) > DIAS * 86400]
    for n in fuera:
        shutil.rmtree(_carpeta(n), ignore_errors=True)
    return len(fuera)
