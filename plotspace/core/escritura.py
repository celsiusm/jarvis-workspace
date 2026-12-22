"""Writing a file somebody else may be reading, or that must survive a kill half way."""
import os
import secrets
import stat


def _escribir_encima(ruta: str, datos: bytes) -> None:
    with open(ruta, 'r+b') as f:
        f.write(datos)
        f.truncate()


def escribir_atomico(ruta: str, datos: bytes, modo: int = None) -> None:
    """`ruta` ends up with `datos` or stays as it was: a temporary file next to it,
    then `os.replace`. Keeps permissions and owner, and writes through a link instead
    of replacing it. Where replacing would do harm (a hard link, somebody else's file) or is
    impossible (a folder we can't write in) it writes over the file. `modo` = permissions of a file
    that doesn't exist yet."""
    ruta = os.path.realpath(ruta)
    try:
        antes = os.stat(ruta)
    except FileNotFoundError:
        antes = None
        os.makedirs(os.path.dirname(ruta), exist_ok=True)
    if antes and antes.st_nlink > 1:
        return _escribir_encima(ruta, datos)
    tmp = os.path.join(os.path.dirname(ruta), f'.{os.path.basename(ruta)[:40]}.{secrets.token_hex(6)}.tmp')
    try:
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600 if antes else modo or 0o666)
    except PermissionError:
        if not antes:
            raise
        return _escribir_encima(ruta, datos)
    try:
        with os.fdopen(fd, 'wb') as f:
            f.write(datos)
            f.flush()
            os.fsync(f.fileno())
        if antes:
            if hasattr(os, 'chown'):
                os.chown(tmp, antes.st_uid, antes.st_gid)
            os.chmod(tmp, stat.S_IMODE(antes.st_mode))
        os.replace(tmp, ruta)
    except BaseException as e:
        try:
            os.remove(tmp)
        except OSError:
            pass
        if antes and isinstance(e, PermissionError):    # somebody else's file that we may write
            return _escribir_encima(ruta, datos)
        raise

