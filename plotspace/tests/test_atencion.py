"""What stopped a terminal and its screen doesn't say (core/atencion.py)."""
import asyncio

import pytest

from plotspace.core import atencion
from plotspace.core.events import EventBroadcaster


@pytest.fixture(autouse=True)
def limpio():
    atencion.reset()
    yield
    atencion.reset()


def test_which_events_are_a_reason_and_which_end_it():
    assert atencion.clasificar({'type': 'limite_sin_cuenta', 'terminal_id': '3'}) == (3, 'limite')
    assert atencion.clasificar({'type': 'task_event', 'event': 'TASK_BLOCKED', 'terminal_id': 3}) == (3, 'bloqueado')
    assert atencion.clasificar({'type': 'task_event', 'event': 'TASK_ERROR', 'terminal_id': 3}) == (3, 'error')
    for x in ({'type': 'task_event', 'event': 'TASK_DONE'}, {'type': 'agente_trabajando'}, {'type': 'agente_termino'}):
        assert atencion.clasificar(dict(x, terminal_id=3)) == (3, None)
    for x in ({'type': 'live_update'}, {'type': 'agente_espera', 'terminal_id': 3}, {'type': 'agente_termino', 'terminal_id': 'x'},
              {'type': 'task_event', 'event': 'TASK_START', 'terminal_id': 3}):
        assert atencion.clasificar(x) == (None, None)


def test_the_reason_stays_until_it_works_again():
    atencion.aplicar({'type': 'task_event', 'event': 'TASK_ERROR', 'terminal_id': 3, 'motivo': 'los tests no corren'})
    assert atencion.de(3) == {'motivo': 'error', 'detalle': 'los tests no corren'}
    atencion.aplicar({'type': 'agente_espera', 'terminal_id': 3})
    assert atencion.de(3), 'a question on screen says nothing about it'
    atencion.aplicar({'type': 'agente_trabajando', 'terminal_id': 3})
    assert atencion.de(3) is None
    atencion.aplicar({'type': 'limite_sin_cuenta', 'terminal_id': 4})
    atencion.olvidar_terminal(4)
    assert atencion.de(4) is None


def test_it_hears_the_events_of_every_project(monkeypatch):
    bc = EventBroadcaster()
    bc.escuchar(atencion._on_evento)
    asyncio.run(bc.broadcast(9, {'type': 'task_event', 'event': 'TASK_BLOCKED', 'terminal_id': 5, 'motivo': 'falta la clave'}))
    assert atencion.de(5)['detalle'] == 'falta la clave'
