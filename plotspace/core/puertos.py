# JARVIS — Puertos: matar el server de un puerto con guardas («Detener» de un
# server que Jarvis no lanzó, core/servicios.py). La REGLA de puertos para los agentes (3000 es de Jarvis, chequear
# antes de servir) va en el bloque único de core/protocolo_proyecto.py.

import os
import re
import signal
import subprocess

# Puerto de Jarvis Workspace: jamás se mata (rompería el dashboard que orquesta).
PUERTO_JARVIS = 3000


# ─── Matar el server de un puerto ─────────────────────────────────────────────
# Guard duro: NUNCA el 3000 (Jarvis) ni el propio PID.

def parse_pids_puerto(salida_ss: str, port) -> set:
    """PIDs que ESCUCHAN en `port`, parseados de la salida de `ss -tlnp`. Puro
    (testeable sin red). Usa word-boundary para que :5050 no matchee :50500."""
    try:
        port = int(port)
    except (TypeError, ValueError):
        return set()
    pat = re.compile(r':%d\b' % port)
    pids = set()
    for linea in (salida_ss or '').splitlines():
        if not pat.search(linea):
            continue
        pids.update(int(m) for m in re.findall(r'pid=(\d+)', linea))
    return pids


def pids_en_puerto(port) -> set:
    """PIDs escuchando en `port`.

    Vía psutil (multiplataforma: el mismo código sirve en Linux, macOS y
    Windows, donde `ss` directamente no existe). `ss -tlnp` queda de respaldo
    para el caso de que psutil no esté instalado o el kernel no deje leer las
    conexiones — no vale la pena romper «Detener» por eso."""
    try:
        port = int(port)
    except (TypeError, ValueError):
        return set()
    try:
        import psutil
        pids = set()
        for c in psutil.net_connections(kind='inet'):
            if c.status == psutil.CONN_LISTEN and c.laddr and c.laddr.port == port and c.pid:
                pids.add(c.pid)
        return pids
    except Exception:
        pass
    try:
        r = subprocess.run(['ss', '-tlnp'], capture_output=True, text=True, timeout=4)
        return parse_pids_puerto(r.stdout, port)
    except Exception:
        return set()


def quien_usa(port) -> str:
    """The program listening on `port` («node», «python3»), '' when it can't be told."""
    try:
        import psutil
        return next((psutil.Process(pid).name() for pid in pids_en_puerto(port)), '')
    except Exception:
        return ''


def matar_puerto(port) -> dict:
    """Termina (SIGTERM) el/los proceso(s) que escuchan en `port`.
    NUNCA mata el 3000 (Jarvis) ni el propio proceso. Devuelve
    {'ok': bool, 'pids': [...], 'motivo': str}."""
    try:
        port = int(port)
    except (TypeError, ValueError):
        return {'ok': False, 'pids': [], 'motivo': 'puerto inválido'}
    if port == PUERTO_JARVIS:
        return {'ok': False, 'pids': [], 'motivo': 'es el puerto de Jarvis (3000), no se mata'}
    pids = pids_en_puerto(port)
    if not pids:
        return {'ok': False, 'pids': [], 'motivo': 'no hay ningún proceso escuchando ahí'}
    muertos = []
    yo = os.getpid()
    for pid in pids:
        if pid == yo:
            continue   # jamás el propio uvicorn de Jarvis
        try:
            os.kill(pid, signal.SIGTERM)
            muertos.append(pid)
        except Exception:
            pass
    return {'ok': bool(muertos), 'pids': muertos,
            'motivo': '' if muertos else 'no pude terminar el proceso'}
