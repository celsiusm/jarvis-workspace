"""A task is never pasted into the bare shell a crashed CLI leaves behind: every
line would run as a command (found with a CI log quoted in the task)."""
import asyncio

import pytest

from plotspace.core import liveness
from plotspace.core.database import get_db
from plotspace.routers import orchestrator as orq


@pytest.fixture
def tid():
    conn = get_db()
    conn.execute("INSERT INTO projects (id, nombre, ruta, fecha_creacion, ultimo_acceso) VALUES (1,'p','/tmp','','')")
    cur = conn.execute("INSERT INTO terminals (project_id, nombre, tipo_ia, activa, fecha_creacion) VALUES (1,'A','claude',1,'')")
    conn.commit()
    conn.close()
    return cur.lastrowid


def _enviar(monkeypatch, tid, panes):
    pegado = []
    monkeypatch.setattr(liveness, 'panes_ahora', lambda *a, **k: panes)
    monkeypatch.setattr(orq, '_pantalla_que_bloquea', lambda *a, **k: asyncio.sleep(0))
    monkeypatch.setattr(orq, 'comandos_pegar_tarea', lambda s, m: pegado.append(m) or [['true']])

    class Motor:
        def existe(self, t): return True
        def enviar_tecla(self, t, k): pass
    monkeypatch.setattr(orq, 'backend', lambda: Motor())
    ok = asyncio.run(orq.send_to_agent(tid, 'rm -rf x', registrar=False))
    return ok, pegado


def test_no_pega_en_el_shell_que_dejo_un_cli_caido(tid, monkeypatch):
    ok, pegado = _enviar(monkeypatch, tid, {tid: 'bash'})
    assert ok is False and pegado == [] and orq._motivos_no_entrega.pop(tid)


@pytest.mark.parametrize('panes', [None, {}, 'vivo'])
def test_con_el_cli_vivo_o_sin_dato_se_entrega(tid, monkeypatch, panes):
    ok, pegado = _enviar(monkeypatch, tid, {tid: 'claude'} if panes == 'vivo' else panes)
    assert ok is True and pegado == ['rm -rf x']
