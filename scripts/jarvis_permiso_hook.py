#!/usr/bin/env python3
"""PermissionRequest hook: lets the person answer from the Chat of this terminal.

Claude Code runs it NEXT TO its own dialog and takes whichever answers first, so this one never decides anything by
itself: it asks Jarvis in short waits and, if there is no Jarvis, no open Chat or any error, leaves without printing
(= no opinion). The installed command only starts Python while a Chat of this terminal is open
(plotspace/core/hooks_cli.py)."""
import json
import os
import sys
import time

ESPERA_S = 2
CAMPOS = ("session_id", "tool_name", "tool_input", "permission_suggestions")


def veredicto(payload, tid, post, get, vive=lambda: True):
    """What to print, or None. `post(path, body)` / `get(path)` raise when Jarvis doesn't answer."""
    r = post("/api/swarm/permiso", {"terminal_id": int(tid), **{k: payload.get(k) for k in CAMPOS}})
    pid = (r or {}).get("id")
    if not pid:
        return None
    while vive():
        r = get(f"/api/swarm/permiso/{pid}?espera={ESPERA_S}")
        if not (r or {}).get("sigue"):
            return (r or {}).get("salida") or None
    return None


def main() -> None:
    tid = (os.environ.get("JARVIS_TERMINAL_ID") or "").strip()
    if not tid.isdigit():
        return
    payload = json.load(sys.stdin)
    from jarvis_ops_hook import _http_crudo, _http_get    # same folder
    puerto, padre = os.environ.get("JARVIS_PORT", "3000"), os.getppid()

    def get(ruta):
        t = time.monotonic()
        r = _http_get(puerto, ruta, ESPERA_S + 3)
        if (r or {}).get("sigue") and time.monotonic() - t < 0.2:
            time.sleep(0.5)                               # never a busy loop
        return r

    salida = veredicto(payload, tid, lambda ruta, c: _http_crudo(puerto, ruta, c, 1.5), get,
                       vive=lambda: os.getppid() == padre)
    if salida:
        json.dump(salida, sys.stdout)
        sys.stdout.write("\n")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        pass
