"""A question to Jarvis outlives the page that asked it (core/orq_turno.py)."""
import asyncio

import pytest

from plotspace.core import orq_turno


@pytest.fixture(autouse=True)
def limpio():
    orq_turno._turnos.clear()
    yield
    orq_turno._turnos.clear()


async def _todo(t):
    return [ev['type'] if 'chunk' not in ev else ev['chunk'] async for ev in t.seguir()]


def _generar(paso):
    async def g():
        yield {'type': 'token', 'chunk': 'ho'}
        await paso.wait()
        yield {'type': 'token', 'chunk': 'la'}
        yield {'type': 'done'}
    return g


def test_recargar_la_pagina_no_pierde_la_respuesta():
    async def flujo():
        paso = asyncio.Event()
        t = orq_turno.lanzar(1, 'a', _generar(paso))
        una = t.seguir()
        assert (await una.__anext__())['chunk'] == 'ho'
        await una.aclose()                               # the page is gone
        assert orq_turno.en_curso(1) is t
        otra = asyncio.create_task(_todo(orq_turno.buscar(1, 'a')))      # and comes back
        await asyncio.sleep(0)
        paso.set()
        assert await otra == ['ho', 'la', 'done', 'fin']
        assert orq_turno.en_curso(1) is None
        assert await _todo(orq_turno.buscar(1, 'a')) == ['ho', 'la', 'done', 'fin'], 'also once it ended'
    asyncio.run(flujo())


def test_varias_paginas_a_la_vez():
    async def flujo():
        paso = asyncio.Event()
        t = orq_turno.lanzar(1, 'a', _generar(paso))
        dos = [asyncio.create_task(_todo(t)) for _ in range(2)]
        await asyncio.sleep(0.01)
        paso.set()
        assert await asyncio.gather(*dos) == [['ho', 'la', 'done', 'fin']] * 2
    asyncio.run(flujo())


def test_parar_y_romperse_se_dicen():
    async def rota():
        yield {'type': 'token', 'chunk': 'x'}
        raise RuntimeError('boom')

    async def flujo():
        t = orq_turno.lanzar(1, 'a', _generar(asyncio.Event()))
        await asyncio.sleep(0)
        assert t.cancelar() is True
        assert await _todo(t) == ['ho', 'cancelado', 'fin']
        assert t.cancelar() is False
        assert await _todo(orq_turno.lanzar(1, 'b', rota)) == ['x', 'error', 'fin']
        assert orq_turno.buscar(1, 'a') is None, 'the next question takes its place'
    asyncio.run(flujo())


def test_lo_viejo_se_olvida(monkeypatch):
    async def nada():
        return
        yield

    async def flujo():
        await _todo(orq_turno.lanzar(1, 'a', nada))
        monkeypatch.setattr(orq_turno, 'QUEDA_S', -1)
        orq_turno.lanzar(2, 'b', nada)
        assert orq_turno.buscar(1, 'a') is None
    asyncio.run(flujo())
