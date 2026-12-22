"""Files the person drops on a terminal or on Jarvis' chat (screenshots, videos). The
CLI reads them by path, so they live on disk for a few days, where only the person can
see them: `data/subidas/`, 0700."""
import os
import re
import secrets
import tempfile
import time

from plotspace.core.datadir import ruta_data

DIAS = 7                          # a conversation may go back to yesterday's screenshot
TOPE_BYTES = 2 * 1024 ** 3        # and a few videos must not fill the disk


def carpeta() -> str:
    d = ruta_data('subidas')
    os.makedirs(d, mode=0o700, exist_ok=True)
    os.chmod(d, 0o700)
    return d


def abrir(nombre: str):
    """A new empty file, open to write bytes; its path is `.name`. The name keeps its
    ending and only has characters that can be pasted in a terminal."""
    limpio = re.sub(r'[^a-zA-Z0-9._-]', '_', nombre or '')[-60:].lstrip('.-') or 'archivo'
    ruta = os.path.join(carpeta(), f'{time.strftime("%H%M%S")}{secrets.token_hex(3)}_{limpio}')
    return open(ruta, 'xb', opener=lambda r, modo: os.open(r, modo, 0o600))


def _archivos(d: str, prefijo: str = '') -> list:
    """[(mtime, bytes, path)] of the files of `d`, oldest first."""
    out = []
    try:
        with os.scandir(d) as it:
            for e in it:
                try:
                    if e.name.startswith(prefijo) and e.is_file(follow_symlinks=False):
                        st = e.stat(follow_symlinks=False)
                        out.append((st.st_mtime, st.st_size, e.path))
                except OSError:
                    pass
    except OSError:
        pass
    return sorted(out)


def _borrar(ruta: str) -> int:
    try:
        os.remove(ruta)
        return 1
    except OSError:
        return 0


def limpiar() -> int:
    """Deletes what is old and, if it still takes too much, the oldest. Returns how many."""
    ahora, n = time.time(), 0
    todos = _archivos(carpeta())
    total = sum(b for _, b, _ in todos)
    for cuando, bytes_, ruta in todos:
        if cuando < ahora - DIAS * 86400 or total > TOPE_BYTES:
            n += _borrar(ruta)
            total -= bytes_
    # Earlier versions left them in the system's temporary folder, readable by anyone.
    tmp = tempfile.gettempdir()
    vieja = os.path.join(tmp, 'jarvis_uploads')
    for cuando, _, ruta in _archivos(vieja) + _archivos(tmp, 'jarvis-orq-img-'):
        if cuando < ahora - 86400:
            n += _borrar(ruta)
    try:
        os.rmdir(vieja)
    except OSError:
        pass
    return n
