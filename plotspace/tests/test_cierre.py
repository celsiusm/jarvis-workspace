# plotspace/tests/test_cierre.py
"""Closing a terminal with undo, `exit`, and opening its CLI again."""
import asyncio

import pytest

from plotspace.core import agent_watch, cierre, terminal_backend
from plotspace.core.database import get_db
from plotspace.routers import terminals


class Motor:
    """tmux as far as this module sees it: which sessions live and what runs in them."""
    def __init__(self):
        self.vivas, self.teclas = {}, []

    def nombre_sesion(self, tid):
        return f'jarvis_{tid}'

    def comandos_vivos(self, max_edad=0.0):
        return dict(self.vivas) if self.vivas else None      # no session left = no tmux server

    def servidor(self):
        return '1'

    def existe(self, tid):
        return self.nombre_sesion(tid) in self.vivas

    async def matar(self, tid):
        self.vivas.pop(self.nombre_sesion(tid), None)
        return True

    def enviar_texto(self, tid, texto):
        self.teclas.append(texto)

    def enviar_tecla(self, tid, tecla):
        self.teclas.append(tecla)


@pytest.fixture
def mundo(monkeypatch):
    m = Motor()
    terminal_backend.set_backend(m)
    oido, creadas = [], []

    async def broadcast(pid, data):
        oido.append(data)

    async def crear(tid, ruta, comando_cli=None, es_reanudacion=False):
        if not m.existe(tid):
            creadas.append((tid, es_reanudacion))
            m.vivas[m.nombre_sesion(tid)] = 'claude'
    monkeypatch.setattr(cierre.broadcaster, 'broadcast', broadcast)
    monkeypatch.setattr(terminals, '_crear_sesion_tmux', crear)
    monkeypatch.setattr(terminals, 'motor_terminales', lambda: m)
    monkeypatch.setattr(cierre, 'GRACIA_S', 0.05)
    conn = get_db()
    pid = conn.execute("INSERT INTO projects (nombre, ruta, fecha_creacion, ultimo_acceso) VALUES ('cafe','/tmp','x','x')").lastrowid

    def nueva(nombre='Tests', tipo='claude', fg='claude'):
        c = get_db()
        tid = c.execute("INSERT INTO terminals (project_id, nombre, tipo_ia, activa, fecha_creacion) "
                        "VALUES (?, ?, ?, 1, 'x')", (pid, nombre, tipo)).lastrowid
        c.commit(); c.close()
        m.vivas[m.nombre_sesion(tid)] = fg
        return tid
    conn.commit(); conn.close()
    m.oido, m.creadas, m.nueva, m.pid = oido, creadas, nueva, pid
    yield m
    terminal_backend.set_backend(None)
    cierre._en_gracia.clear()


def activa(tid):
    conn = get_db()
    try:
        return conn.execute('SELECT activa, nombre FROM terminals WHERE id = ?', (tid,)).fetchone()
    finally:
        conn.close()


def test_closing_is_instant_and_the_session_dies_later(mundo):
    tid, otra = mundo.nueva(), mundo.nueva('Otra')

    async def corre():
        assert await cierre.cerrar(tid) is True
        assert activa(tid)['activa'] == 0 and mundo.existe(tid) and cierre.en_gracia() == {tid}
        assert mundo.oido == [{'type': 'terminal_cerrada', 'terminal_id': tid, 'project_id': mundo.pid}]
        assert await cierre.cerrar(tid) is False, 'the second click closes nothing'
        await asyncio.sleep(0.15)
        assert not mundo.existe(tid) and cierre.en_gracia() == set() and mundo.existe(otra)
    asyncio.run(corre())


def test_undo_in_time_keeps_the_very_same_session(mundo):
    tid = mundo.nueva()

    async def corre():
        await cierre.cerrar(tid)
        fila = await cierre.deshacer(tid)
        await asyncio.sleep(0.15)
        assert fila['id'] == tid and mundo.existe(tid) and mundo.creadas == []
        assert mundo.oido[-1]['type'] == 'terminal_creada' and activa(tid)['activa'] == 1
    asyncio.run(corre())


def test_undo_too_late_resumes_the_conversation(mundo):
    tid = mundo.nueva()

    async def corre():
        await cierre.cerrar(tid)
        await asyncio.sleep(0.15)
        await cierre.deshacer(tid)
        assert mundo.creadas == [(tid, True)] and activa(tid)['activa'] == 1
    asyncio.run(corre())


def test_undo_when_there_is_no_room_or_the_name_was_taken(mundo, monkeypatch):
    tid = mundo.nueva('Tests')

    async def corre():
        await cierre.cerrar(tid)
        mundo.nueva('Tests')
        monkeypatch.setattr(terminals, 'MAX_TERMINALES', 1)
        with pytest.raises(cierre.NoSePuede) as e:
            await cierre.deshacer(tid)
        assert e.value.codigo == 409 and activa(tid)['activa'] == 0 and tid in cierre.en_gracia()
        monkeypatch.setattr(terminals, 'MAX_TERMINALES', 12)
        assert (await cierre.deshacer(tid))['nombre'] != 'Tests'
        with pytest.raises(cierre.NoSePuede) as e:
            await cierre.deshacer(99999)
        assert e.value.codigo == 404
    asyncio.run(corre())


def test_exit_closes_the_terminal_but_a_dead_tmux_does_not(mundo):
    a, b = mundo.nueva('A', 'manual', 'bash'), mundo.nueva('B')

    async def corre():
        assert await cierre.termino_sola(a) is False, 'its session is there'
        mundo.vivas.pop(mundo.nombre_sesion(a))
        assert await cierre.termino_sola(a, 'server exited unexpectedly') is False
        assert await cierre.termino_sola(a) is True
        assert activa(a)['activa'] == 0 and mundo.oido[-1]['terminal_id'] == a
        c = mundo.nueva('C', 'manual', 'bash')
        mundo.vivas.clear()                                     # somebody ran `tmux kill-server`
        assert await cierre.termino_sola(b) is False and activa(b)['activa'] == 1
        await cierre.cerrar(c)
        assert await cierre.termino_sola(b) is True, 'the last session takes the tmux server with it'
    asyncio.run(corre())


def test_reopening_types_the_command_only_into_an_idle_shell(mundo, monkeypatch):
    tid = mundo.nueva(fg='claude')
    monkeypatch.setattr(terminals, '_launch_command_de_terminal', lambda t, r=False: 'claude --resume abc' if r else 'claude')

    async def corre():
        with pytest.raises(cierre.NoSePuede) as e:
            await cierre.reabrir(tid)
        assert e.value.codigo == 409 and mundo.teclas == []
        mundo.vivas[mundo.nombre_sesion(tid)] = '-bash'
        await cierre.reabrir(tid)
        assert mundo.teclas == ['C-u', 'claude --resume abc', 'Enter']
        shell = mundo.nueva('S', 'manual', 'bash')
        with pytest.raises(cierre.NoSePuede) as e:
            await cierre.reabrir(shell)
        assert e.value.codigo == 400
    asyncio.run(corre())


def test_the_poller_notices_an_exit_nobody_was_watching(mundo, monkeypatch):
    from plotspace.core import pane_capture
    from plotspace.core import liveness
    a, b = mundo.nueva('A', 'manual', 'bash'), mundo.nueva('B', 'manual', 'bash')

    async def capturar(tid, ttl=None):
        return '$ ' if mundo.existe(tid) else ''

    async def global_(data):
        pass
    monkeypatch.setattr(pane_capture, 'capturar', capturar)
    monkeypatch.setattr(cierre.broadcaster, 'broadcast_global', global_)
    monkeypatch.setattr(liveness, '_reconcile_terminado', lambda: True)
    agent_watch.reiniciar()

    async def corre():
        await agent_watch._ciclo()
        mundo.vivas.pop(mundo.nombre_sesion(a))
        await agent_watch._ciclo()
        assert activa(a)['activa'] == 1, 'one empty look may be a hiccup'
        for _ in range(3):
            await agent_watch._ciclo()
        assert activa(a)['activa'] == 0 and activa(b)['activa'] == 1
    asyncio.run(corre())
    agent_watch.reiniciar()
