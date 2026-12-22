"""Who wrote each change that isn't saved yet, for «Cambios».

The live ownership of agent_live is coordination: it expires after 10 minutes and dies
with the process, and by then the person hasn't looked yet. This book keeps, for each
(project, file), the owner agent_live decided, in `data/review-autoria.json` (written by
its poller). It prunes itself: what is no longer changed, what is older than EDAD_MAX_S
and what exceeds MAX_ENTRADAS (the newest stay). A failed read is an empty book, a failed
write is tried again.
"""
import json
import os
import threading
import time

from plotspace.core.datadir import ruta_data

MAX_ENTRADAS = 5000
EDAD_MAX_S = 14 * 24 * 3600

_lock = threading.Lock()
_libro: dict = {}            # (pid, path) → {'tid', 'nombre', 'ts'}
_estado = {'cargado': False, 'sucio': False}


def ruta_libro() -> str:
    return ruta_data('review-autoria.json')


def _norm(path: str) -> str:
    """'./a.py' and 'a.py' are the same."""
    p = (path or '').strip().replace('\\', '/')
    return p[2:] if p.startswith('./') else p


def _asegurar_cargado():
    if not _estado['cargado']:
        cargar()


def registrar(pid: int, path: str, tid: int, nombre: str, ts: float = None) -> None:
    """`tid` wrote `path`. In memory: guardar() is the one that touches the disk."""
    if pid is None or tid is None or not path:
        return
    _asegurar_cargado()
    clave = (int(pid), _norm(path))
    nuevo = {'tid': int(tid), 'nombre': nombre or '', 'ts': time.time() if ts is None else ts}
    with _lock:
        previo = _libro.get(clave)
        # The same owner within a minute: or every edit would rewrite the file.
        if previo and previo['tid'] == nuevo['tid'] and previo['nombre'] == nuevo['nombre'] \
                and nuevo['ts'] - previo['ts'] < 60:
            return
        _libro[clave] = nuevo
        _estado['sucio'] = True


def autores(pid: int) -> dict:
    """{path: {'tid', 'nombre', 'ts'}} of a project."""
    _asegurar_cargado()
    with _lock:
        return {path: dict(v) for (p, path), v in _libro.items() if p == int(pid)}


def podar_proyecto(pid: int, cambiados) -> int:
    """Keeps only the files still changed (or inside a new folder, that git lists as
    `dir/`). → how many went. `cambiados` has to come from a git that answered well: an
    empty list erases everything."""
    _asegurar_cargado()
    vivos = {_norm(c) for c in cambiados}
    carpetas = tuple(c for c in vivos if c.endswith('/'))
    with _lock:
        fuera = [k for k in _libro
                 if k[0] == int(pid) and k[1] not in vivos
                 and not (carpetas and k[1].startswith(carpetas))]
        for k in fuera:
            _libro.pop(k, None)
        if fuera:
            _estado['sucio'] = True
    return len(fuera)


def olvidar_proyecto(pid: int) -> None:
    _asegurar_cargado()
    with _lock:
        for k in [k for k in _libro if k[0] == int(pid)]:
            _libro.pop(k, None)
            _estado['sucio'] = True


def _acotar(entradas: dict, ahora: float) -> dict:
    vivas = {k: v for k, v in entradas.items() if ahora - v.get('ts', 0) <= EDAD_MAX_S}
    if len(vivas) > MAX_ENTRADAS:
        nuevas = sorted(vivas.items(), key=lambda kv: kv[1].get('ts', 0))[-MAX_ENTRADAS:]
        vivas = dict(nuevas)
    return vivas


def guardar(ruta: str = None, forzar: bool = False) -> bool:
    """Writes the book if it changed. True if it did."""
    if not (_estado['sucio'] or forzar):
        return False
    ruta = ruta or ruta_libro()
    ahora = time.time()
    with _lock:
        datos = _acotar(_libro, ahora)
        if len(datos) != len(_libro):
            _libro.clear()
            _libro.update(datos)
        filas = [{'pid': p, 'path': path, **v} for (p, path), v in datos.items()]
        _estado['sucio'] = False
    try:
        tmp = ruta + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump({'v': 1, 'ts': ahora, 'autoria': filas}, f, ensure_ascii=False)
        os.replace(tmp, ruta)
        return True
    except Exception as e:
        _estado['sucio'] = True          # tried again on the next round
        print(f'[autoria] no pude guardar {ruta}: {e}')
        return False


def cargar(ruta: str = None) -> int:
    """From disk; what is already in memory is newer and wins."""
    ruta = ruta or ruta_libro()
    _estado['cargado'] = True
    try:
        with open(ruta, encoding='utf-8') as f:
            datos = json.load(f)
    except FileNotFoundError:
        return 0
    except Exception as e:
        print(f'[autoria] libro ilegible ({ruta}): {e}')
        return 0
    leidas = {}
    for fila in (datos or {}).get('autoria') or []:
        try:
            leidas[(int(fila['pid']), _norm(fila['path']))] = {
                'tid': int(fila['tid']), 'nombre': str(fila.get('nombre') or ''),
                'ts': float(fila.get('ts') or 0)}
        except (KeyError, TypeError, ValueError):
            continue
    leidas = _acotar(leidas, time.time())
    with _lock:
        for k, v in leidas.items():
            _libro.setdefault(k, v)
    return len(leidas)


def reset() -> None:
    """For tests."""
    with _lock:
        _libro.clear()
    _estado.update({'cargado': False, 'sucio': False})
