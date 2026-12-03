"""Autoría de los cambios SIN commitear — para que Review agrupe por agente
aunque haya pasado un rato o el server se haya reiniciado.

La propiedad viva de agent_live (`_duenos`) es COORDINACIÓN: vence a los 10 min
sin tocar el archivo (para no bloquear a nadie de más) y muere con el proceso.
Review la usaba como única fuente de atribución, así que tras un reinicio — o
diez minutos después de que un agente terminara — todos sus cambios caían en
«sin atribuir» y el agente perdía su grupo (y el commit por agente).

Este libro guarda, por (proyecto, archivo), el dueño que escribió el cambio:
el mismo que decide agent_live (primer escritor mientras su propiedad está
vigente). Vive en `data/review-autoria.json` (escritura atómica, debounced
desde el poller de agent_live) y se poda solo:
  · Review descarta lo que ya no aparece como cambiado (commiteado/revertido);
  · más viejo que EDAD_MAX_S, fuera;
  · tope de MAX_ENTRADAS (sobreviven las más nuevas).
Nunca rompe nada: leer/guardar fallido = libro vacío / se reintenta.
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
    """Misma clave que review._norm_path ('./a.py' y 'a.py' son el mismo)."""
    p = (path or '').strip().replace('\\', '/')
    return p[2:] if p.startswith('./') else p


def _asegurar_cargado():
    if not _estado['cargado']:
        cargar()


def registrar(pid: int, path: str, tid: int, nombre: str, ts: float = None) -> None:
    """El dueño (tid) de `path` en el proyecto `pid` escribió. Barato (memoria);
    el disco lo toca `guardar()` desde el poller."""
    if pid is None or tid is None or not path:
        return
    _asegurar_cargado()
    clave = (int(pid), _norm(path))
    nuevo = {'tid': int(tid), 'nombre': nombre or '', 'ts': time.time() if ts is None else ts}
    with _lock:
        previo = _libro.get(clave)
        # Mismo dueño dentro del mismo minuto: no ensuciar (cada Edit de un
        # agente pasaría por acá y reescribiría el archivo cada 2 s).
        if previo and previo['tid'] == nuevo['tid'] and previo['nombre'] == nuevo['nombre'] \
                and nuevo['ts'] - previo['ts'] < 60:
            return
        _libro[clave] = nuevo
        _estado['sucio'] = True


def autores(pid: int) -> dict:
    """{path: {'tid', 'nombre', 'ts'}} del proyecto."""
    _asegurar_cargado()
    with _lock:
        return {path: dict(v) for (p, path), v in _libro.items() if p == int(pid)}


def podar_proyecto(pid: int, cambiados) -> int:
    """Deja SOLO las entradas del proyecto cuyo archivo sigue cambiado en el
    working tree (o cae dentro de una carpeta untracked que git lista como
    `dir/`). Devuelve cuántas sacó. El caller garantiza que `cambiados` viene
    de un git que respondió bien — con un git caído se borraría todo."""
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
    """Vuelca el libro si cambió (atómico: .tmp + replace). True si escribió."""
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
        _estado['sucio'] = True          # se reintenta en el próximo tick
        print(f'[autoria] no pude guardar {ruta}: {e}')
        return False


def cargar(ruta: str = None) -> int:
    """Repuebla el libro desde disco (lo de memoria gana: es más nuevo)."""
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
    """Solo para tests."""
    with _lock:
        _libro.clear()
    _estado.update({'cargado': False, 'sucio': False})
