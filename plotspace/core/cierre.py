"""Closing a terminal, and changing your mind.

`cerrar` takes it off every screen at once (inactive row: no poller looks at it and its place
is free) but lets its session live GRACIA_S more, so `deshacer` brings it back with nothing
lost. Later than that an AI terminal still comes back with its conversation (--resume) and a
shell with its last screen. A server that restarts in between closes it for good: the startup
reconcile kills the sessions of inactive rows.

`termino_sola` is the other way a terminal ends: `exit`. The shell is gone, so is the tile.
"""
import asyncio

from plotspace.core.database import get_db
from plotspace.core.events import broadcaster
from plotspace.core.idioma_ui import L

GRACIA_S = 15              # the page offers «Deshacer» for ~10 s: the margin is for a slow click
_en_gracia: dict = {}      # tid → the task that will kill its session


class NoSePuede(Exception):
    def __init__(self, mensaje: str, codigo: int = 409):
        super().__init__(mensaje)
        self.codigo = codigo


def en_gracia() -> set:
    """Closed terminals whose session is still alive, waiting for a «Deshacer»."""
    return set(_en_gracia)


def _fila(tid: int):
    conn = get_db()
    try:
        r = conn.execute('SELECT t.*, p.ruta AS _ruta FROM terminals t JOIN projects p ON p.id = t.project_id '
                         'WHERE t.id = ?', (tid,)).fetchone()
        return dict(r) if r else None
    finally:
        conn.close()


def _apagar(tid: int) -> bool:
    """True if it was active: two closings at once are one."""
    conn = get_db()
    try:
        n = conn.execute('UPDATE terminals SET activa = 0 WHERE id = ? AND activa = 1', (tid,)).rowcount
        conn.commit()
        return n > 0
    finally:
        conn.close()


async def _avisar(fila: dict) -> None:
    await broadcaster.broadcast(fila['project_id'], {
        'type': 'terminal_cerrada', 'terminal_id': fila['id'], 'project_id': fila['project_id']})


async def cerrar(tid: int) -> bool:
    """Closes it, undoable for a while. False = it wasn't open."""
    fila = await asyncio.to_thread(_fila, tid)
    if not fila or not await asyncio.to_thread(_apagar, tid):
        return False
    _en_gracia[tid] = asyncio.ensure_future(_matar_despues(tid))
    await _avisar(fila)
    return True


async def _matar_despues(tid: int) -> None:
    from plotspace.core import agent_watch
    from plotspace.routers.terminals import teardown_terminal
    await asyncio.sleep(GRACIA_S)
    # Out of the map first: from here on «Deshacer» opens a new session instead of keeping this one.
    if _en_gracia.pop(tid, None) is not None:
        await teardown_terminal(tid)
        agent_watch.olvidar(tid)


def _encender(tid: int) -> dict:
    from plotspace.routers.terminals import (MAX_TERMINALES, _SQL_EN_MOSAICO, _nombres_activos,
                                             resolver_nombre_unico)
    conn = get_db()
    try:
        cur = conn.cursor()
        fila = cur.execute('SELECT * FROM terminals WHERE id = ?', (tid,)).fetchone()
        if not fila:
            raise NoSePuede(L('Esa terminal ya no existe', 'That terminal no longer exists'), 404)
        if not fila['segundo_plano'] and cur.execute(_SQL_EN_MOSAICO, (fila['project_id'],)).fetchone()['cnt'] >= MAX_TERMINALES:
            raise NoSePuede(L(f'Ya hay {MAX_TERMINALES} terminales: cerrá otra para traer esta de vuelta',
                              f'There are already {MAX_TERMINALES} terminals: close another one to bring this one back'))
        # Its name may be taken by now, and a name is an address.
        nombre = resolver_nombre_unico(_nombres_activos(cur, fila['project_id'], tid), fila['nombre'])
        cur.execute('UPDATE terminals SET activa = 1, nombre = ? WHERE id = ?', (nombre, tid))
        conn.commit()
        return dict(cur.execute('SELECT * FROM terminals WHERE id = ?', (tid,)).fetchone())
    finally:
        conn.close()


async def deshacer(tid: int) -> dict:
    """The closed terminal, back. The same session if it is still there; if not, a new one
    that resumes what the CLI had."""
    previa = await asyncio.to_thread(_fila, tid)
    if previa and previa['activa']:
        return previa
    fila = await asyncio.to_thread(_encender, tid)
    tarea = _en_gracia.pop(tid, None)
    if tarea:
        tarea.cancel()
    from plotspace.routers.terminals import _crear_sesion_tmux
    await _crear_sesion_tmux(tid, previa['_ruta'], es_reanudacion=True)      # (does nothing when it is alive)
    await broadcaster.broadcast(fila['project_id'], {
        'type': 'terminal_creada', 'project_id': fila['project_id'], 'terminal': fila})
    return fila


async def termino_sola(tid: int, razon: str = '') -> bool:
    """Its session ended by itself. True = it was left with `exit`, and the terminal closes.
    False = tmux died, or it is there again: the terminal stays, to be opened again."""
    from plotspace.core.terminal_backend import backend
    if razon:                                      # «server exited unexpectedly», «lost server»
        return False
    motor = backend()
    vivas = await asyncio.to_thread(motor.comandos_vivos, 0.0)
    if vivas is None:
        # No tmux server: it leaves with its last session, but also when somebody kills it.
        if len(await asyncio.to_thread(_activas)) != 1:
            return False
    elif motor.nombre_sesion(tid) in vivas:
        return False
    fila = await asyncio.to_thread(_fila, tid)
    if not fila or not await asyncio.to_thread(_apagar, tid):
        return False
    from plotspace.core import agent_watch
    agent_watch.olvidar(tid)
    await _avisar(fila)
    return True


def _activas() -> list:
    conn = get_db()
    try:
        return [r['id'] for r in conn.execute('SELECT id FROM terminals WHERE activa = 1')]
    finally:
        conn.close()


async def reabrir(tid: int) -> None:
    """The CLI ended and left a shell: opens it again there, with its conversation."""
    from plotspace.core import agent_watch
    from plotspace.core.terminal_backend import backend
    from plotspace.routers.terminals import _launch_command_de_terminal
    fila = await asyncio.to_thread(_fila, tid)
    if not fila or not fila['activa']:
        raise NoSePuede(L('Terminal no encontrada', 'Terminal not found'), 404)
    comando = await asyncio.to_thread(_launch_command_de_terminal, tid, True)
    if (fila['tipo_ia'] or 'manual') in agent_watch.TIPOS_SHELL or not comando:
        raise NoSePuede(L('Esta terminal no tiene un programa para volver a abrir',
                          'This terminal has no program to open again'), 400)
    motor = backend()
    vivas = await asyncio.to_thread(motor.comandos_vivos, 0.0)
    programa = agent_watch.programa_de((vivas or {}).get(motor.nombre_sesion(tid)))
    if programa not in agent_watch._SHELLS:
        raise NoSePuede(L('Todavía hay un programa corriendo en esta terminal',
                          'A program is still running in this terminal'))
    await asyncio.to_thread(motor.enviar_tecla, tid, 'C-u')          # whatever was half typed in the shell
    await asyncio.to_thread(motor.enviar_texto, tid, comando)
    await asyncio.to_thread(motor.enviar_tecla, tid, 'Enter')
    agent_watch.reabriendo(tid)
