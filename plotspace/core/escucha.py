"""Host y puerto en los que escucha ESTE server.

Lo usan el re-exec de "Update now" (volver con el mismo host/puerto) y el
candado de acceso (pedir token solo cuando el server escucha en la red).
Orden: JARVIS_BIND_HOST/JARVIS_PORT (los fija el CLI `jarvis`) → --host/--port
del argv de uvicorn (el ÚLTIMO, como hace uvicorn) → UVICORN_HOST/UVICORN_PORT
(uvicorn los lee si no hay flag) → JARVIS_HOST/JARVIS_PORT (`python -m
plotspace`) → 127.0.0.1:3000.

Antes se tomaba el PRIMER --host y se ignoraba UVICORN_HOST, mientras uvicorn
usa el último y sí lee la variable: `... --host 127.0.0.1 --host 0.0.0.0` (un
wrapper con default + "$@") o `UVICORN_HOST=0.0.0.0` dejaban al server
escuchando en la red con el candado creyendo que era loopback → sin token.
"""
import os
import sys


def _valores(argv, nombre) -> list:
    """Todos los valores de una opción en el argv (`--x v` y `--x=v`), en orden."""
    out = []
    for i, a in enumerate(argv):
        if a == nombre and i + 1 < len(argv):
            out.append(argv[i + 1])
        elif a.startswith(nombre + '='):
            out.append(a.split('=', 1)[1])
    return out


def _es_cli_uvicorn(argv) -> bool:
    """¿El proceso es el CLI de uvicorn (`uvicorn …` / `python -m uvicorn …`)?
    Solo ahí cuentan UVICORN_HOST/UVICORN_PORT (uvicorn.run() las ignora)."""
    cabeza = (argv[0] if argv else '') or ''
    return os.path.basename(cabeza) == 'uvicorn' or os.path.basename(os.path.dirname(cabeza)) == 'uvicorn'


def host_puerto_actuales(argv=None, env=None) -> tuple:
    argv = sys.argv if argv is None else argv
    env = os.environ if env is None else env
    uvicorn_cli = _es_cli_uvicorn(argv)

    def _env(clave):
        return (env.get(clave) or '').strip()

    hosts = _valores(argv, '--host')
    ports = _valores(argv, '--port')
    host = (_env('JARVIS_BIND_HOST') or (hosts[-1] if hosts else '')
            or (_env('UVICORN_HOST') if uvicorn_cli else '')
            or _env('JARVIS_HOST') or '127.0.0.1')
    if _env('JARVIS_BIND_HOST'):          # el CLI `jarvis` fija los dos juntos
        port = _env('JARVIS_PORT') or (ports[-1] if ports else '') or '3000'
    else:
        port = ((ports[-1] if ports else '')
                or (_env('UVICORN_PORT') if uvicorn_cli else '')
                or _env('JARVIS_PORT') or '3000')
    return host, str(port)


def hosts_posibles(argv=None, env=None) -> set:
    """TODOS los hosts en los que este server PODRÍA estar escuchando según su
    configuración (el resuelto + cada --host del argv + JARVIS_BIND_HOST +
    UVICORN_HOST). El candado de acceso pide token si CUALQUIERA es de red:
    ante una configuración ambigua, falla cerrado (a quien entra por loopback
    nunca se le pide token, así que pedirlo de más no molesta a nadie)."""
    argv = sys.argv if argv is None else argv
    env = os.environ if env is None else env
    out = {host_puerto_actuales(argv, env)[0]}
    out.update(_valores(argv, '--host'))
    for clave in ('JARVIS_BIND_HOST', 'UVICORN_HOST'):
        v = (env.get(clave) or '').strip()
        if v:
            out.add(v)
    return {h for h in out if h}


def puerto_actual(argv=None, env=None) -> int:
    """El puerto en el que escucha ESTE server (ver host_puerto_actuales). Lo
    usan las terminales (JARVIS_PORT de `jv` y de los hooks de los CLIs) y
    dev_detect (no anunciar a Jarvis como dev server de un proyecto)."""
    try:
        return int(host_puerto_actuales(argv, env)[1])
    except (TypeError, ValueError):
        return 3000
