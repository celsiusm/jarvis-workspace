"""Snapshot del scrollback de las terminales SHELL, para persistir su historial
visual tras un corte de luz / reboot.

Un CLI (claude/codex/qwen/…) reanuda su CONVERSACIÓN por su cuenta (ver
terminals._comando_lanzamiento). Un shell no tiene "conversación", así que acá
guardamos su pantalla+scrollback a disco cada pocos segundos; cuando reconciliar
recrea la sesión tras un reboot, se re-imprime ese snapshot → el usuario ve su
historial de comandos donde lo dejó, en vez de un shell en blanco.

Límite HONESTO: es persistencia VISUAL. Los procesos que corrían murieron con el
corte y NO reviven; lo que vuelve es el texto (comandos + salida). El cwd y el
`.bash_history` los persiste bash solo. Ver [[persistencia-resume-terminales]].
"""
import asyncio
import os
import shlex
import subprocess
import time

from plotspace.core.database import get_db
from plotspace.core.terminal_backend import backend

SNAP_LINEAS = 800     # líneas de scrollback que guardamos por shell
INTERVALO_S = 20      # cada cuánto refrescamos el snapshot


def ruta_snapshot(project_path: str, terminal_id: int) -> str:
    d = os.path.join(project_path, '.workspace', 'snapshots')
    os.makedirs(d, exist_ok=True)
    return os.path.join(d, f'terminal_{terminal_id}.snap')


def comando_restore_shell(project_path: str, terminal_id: int):
    """Comando para _crear_sesion_tmux que re-imprime el snapshot del shell (si
    existe). None si no hay snapshot → shell pelado. _crear_sesion_tmux_sync le
    agrega `; exec bash -l`, así que tras re-imprimir queda un shell usable."""
    try:
        snap = ruta_snapshot(project_path, terminal_id)
    except Exception:
        return None
    if not os.path.exists(snap):
        return None
    q = shlex.quote(snap)
    from plotspace.core.idioma_ui import L
    marca = L('— sesión anterior restaurada (los procesos no siguen vivos) —',
              '— previous session restored (its processes are no longer running) —')
    return f"cat {q} 2>/dev/null; echo {shlex.quote(marca)}"


def _shells_activos():
    """(id, ruta_proyecto) de las terminales SHELL (tipo_ia='manual') activas."""
    conn = get_db()
    try:
        rows = conn.execute(
            "SELECT t.id, p.ruta FROM terminals t JOIN projects p ON t.project_id = p.id "
            "WHERE t.activa = 1 AND t.tipo_ia = 'manual'"
        ).fetchall()
    finally:
        conn.close()
    return [(r['id'], r['ruta']) for r in rows]


def _snapshot_uno(terminal_id: int, project_path: str) -> bool:
    """Captura y escribe el snapshot. True si quedó escrito."""
    # Carpeta del proyecto borrada en disco: NO resucitarla. ruta_snapshot hace
    # makedirs, así que sin esto un proyecto borrado reaparecía vacío (con solo
    # .workspace/snapshots adentro) a los 20 s.
    if not os.path.isdir(project_path or ''):
        return False
    try:
        cap = backend().capturar(terminal_id, lineas=SNAP_LINEAS,
                                 con_escapes=True) or ''
    except Exception:
        return False
    if not cap.strip():
        return False                 # pane vacío → no pisar un snapshot bueno con nada
    cap = cap.rstrip('\n') + '\n'    # sin la cola de líneas en blanco del capture
    try:
        with open(ruta_snapshot(project_path, terminal_id), 'w',
                  encoding='utf-8', errors='replace') as f:
            f.write(cap)
    except Exception:
        return False
    return True


# terminal_id → time.time() de ANTES del último snapshot escrito. Con la foto de
# actividad del motor (la misma `list-panes` que usa pane_capture) un shell
# QUIETO desde su último snapshot no se vuelve a capturar: antes eran N capturas
# de 800 líneas + N escrituras a disco cada 20 s aunque nadie tocara nada.
_ultimo_snap: dict = {}


def hace_falta_snapshot(actividad, wall_ultimo, existe: bool) -> bool:
    """¿Re-capturar este shell? Pura. Sí si nunca se guardó (o el archivo ya no
    está), si el motor no sabe su actividad (None → como antes) o si tuvo salida
    desde el último snapshot."""
    if wall_ultimo is None or not existe:
        return True
    from plotspace.core.pane_capture import quieta_desde
    return not quieta_desde(actividad, wall_ultimo)


def _ronda_snapshots():
    """Una pasada del poller (en un thread): solo los shells que cambiaron."""
    shells = _shells_activos()
    vivos = {tid for tid, _ in shells}
    for tid in list(_ultimo_snap):
        if tid not in vivos:
            _ultimo_snap.pop(tid, None)
    if not shells:
        return 0
    motor = backend()
    try:
        foto = motor.actividad_panes(1.0) or {}
    except Exception:
        foto = {}
    escritos = 0
    for tid, ruta in shells:
        try:
            existe = os.path.exists(os.path.join(ruta, '.workspace', 'snapshots',
                                                 f'terminal_{tid}.snap'))
        except Exception:
            existe = False
        if not hace_falta_snapshot(foto.get(motor.nombre_sesion(tid)),
                                   _ultimo_snap.get(tid), existe):
            continue
        wall = time.time()           # ANTES de capturar: lo que salga durante cuenta
        if _snapshot_uno(tid, ruta):
            _ultimo_snap[tid] = wall
            escritos += 1
    return escritos


async def poller_snapshots():
    """Cada INTERVALO_S guarda el scrollback de cada shell activo que tuvo
    salida (todo en un thread para no tocar el event loop). Nunca crashea el
    server."""
    while True:
        try:
            await asyncio.to_thread(_ronda_snapshots)
        except Exception as e:
            print(f'[snapshot] error en el poller: {e}')
        await asyncio.sleep(INTERVALO_S)
