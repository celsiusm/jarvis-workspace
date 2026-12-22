"""«Nueva terminal» with a task, renaming, and what a full grid means."""
import asyncio

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.core.database import get_db
from plotspace.routers import terminals as rt


@pytest.fixture
def ctx(tmp_path, monkeypatch):
    conn = get_db()
    pid = conn.execute("INSERT INTO projects (nombre, ruta, fecha_creacion, ultimo_acceso) VALUES ('p', ?, '', '')",
                       (str(tmp_path),)).lastrowid
    conn.commit()
    conn.close()
    creadas, entregas = [], []

    async def _preparar(ruta, project_id=None):
        return ruta

    async def _crear(tid, cwd, comando_cli=None, es_reanudacion=False):
        creadas.append((tid, comando_cli))

    async def _entregar(project_id, tid, nombre, tarea, adjuntos=()):
        entregas.append(('agente', nombre, tarea))

    async def _shell(tid, texto):
        entregas.append(('shell', tid, texto))
    monkeypatch.setattr(rt, '_preparar_proyecto', _preparar)
    monkeypatch.setattr(rt, '_crear_sesion_tmux', _crear)
    monkeypatch.setattr(rt, '_entregar_tarea', _entregar)
    monkeypatch.setattr(rt, '_escribir_en_shell', _shell)
    app = FastAPI()
    app.include_router(rt.router)
    with TestClient(app) as c:
        yield c, pid, creadas, entregas


def _lote(c, pid, *items):
    return c.post(f'/api/projects/{pid}/terminals/batch', json={'terminales': list(items)})


def test_a_terminal_born_with_a_task(ctx):
    c, pid, creadas, entregas = ctx
    r = _lote(c, pid, {'nombre': 'Carrito', 'tipo_ia': 'claude', 'tarea': ' agregá un carrito '},
              {'nombre': 'Shell', 'tipo_ia': 'manual', 'tarea': 'npm test'},
              {'nombre': 'Claude Code', 'tipo_ia': 'claude'})
    assert r.status_code == 201, r.text
    a, b, d = r.json()
    assert a['tarea'] == 'agregá un carrito' and b['tarea'] is None and not a['segundo_plano']
    # with a task the CLI IS the pane's program (never pasted into a shell on its way up)
    assert creadas[0] == (a['id'], f"claude --session-id {a['session_uuid']}")
    assert creadas[1] == (b['id'], None) and creadas[2] == (d['id'], None)
    assert entregas == [('agente', 'Carrito', 'agregá un carrito'), ('shell', b['id'], 'npm test')]


def test_background_ones_dont_take_a_slot(ctx):
    c, pid, *_ = ctx
    assert _lote(c, pid, *[{'tipo_ia': 'manual'}] * rt.MAX_TERMINALES).status_code == 201
    assert _lote(c, pid, {'tipo_ia': 'manual'}).status_code == 400
    conn = get_db()
    conn.execute('UPDATE terminals SET segundo_plano = 1 WHERE id = (SELECT MIN(id) FROM terminals)')
    conn.commit()
    conn.close()
    assert _lote(c, pid, {'tipo_ia': 'manual'}).status_code == 201
    assert sum(t['segundo_plano'] for t in c.get(f'/api/projects/{pid}/terminals').json()) == 1


def test_rename_keeps_names_unique_and_mailbox_safe(ctx):
    c, pid, *_ = ctx
    a, b = _lote(c, pid, {'nombre': 'Claude Code'}, {'nombre': 'Claude Code'}).json()
    assert b['nombre'] == 'Claude Code #2'
    r = c.patch(f"/api/terminals/{b['id']}", json={'nombre': '  Frontend:\n @web  '})
    assert r.status_code == 200 and r.json()['nombre'] == 'Frontend web'
    assert c.patch(f"/api/terminals/{a['id']}", json={'nombre': 'frontend WEB'}).status_code == 409
    assert c.patch(f"/api/terminals/{a['id']}", json={'nombre': ' @: '}).status_code == 400
    assert c.patch('/api/terminals/9999', json={'nombre': 'x'}).status_code == 404
    # its own name in another case is not a clash
    assert c.patch(f"/api/terminals/{b['id']}", json={'nombre': 'frontend web'}).status_code == 200


@pytest.mark.parametrize('listo,caido,estados,pegadas', [
    ([True], False, ['entregada'], 1),
    ([False, True], False, ['esperando', 'entregada'], 1),      # its setup screen first, then the task
    ([False, False], False, ['esperando', 'no_entregada'], 0),
    ([False], True, ['no_entregada'], 0),                       # the CLI died: never pasted into bash
])
def test_delivery(monkeypatch, listo, caido, estados, pegadas):
    from plotspace.core.conversacion import envio
    from plotspace.core.events import broadcaster
    from plotspace.routers import orchestrator as orq
    avisos, envios, cola = [], [], list(listo)

    async def _listo(tid, timeout=0):
        return cola.pop(0)

    async def _pant(tid):
        return {'tipo': 'setup', 'pregunta': 'Choose a theme'}

    async def _enviar(tid, texto, adjuntos=()):
        envios.append(texto)
        return True

    async def _caido(tid):
        return caido

    async def _bc(pid, msg):
        avisos.append(msg)
    monkeypatch.setattr(orq, '_esperar_agente_listo', _listo)
    monkeypatch.setattr(envio, 'pantalla_que_bloquea', _pant)
    monkeypatch.setattr(envio, 'send_to_agent', _enviar)
    monkeypatch.setattr(rt, '_cli_caido', _caido)
    monkeypatch.setattr(broadcaster, 'broadcast', _bc)
    asyncio.run(rt._entregar_tarea(1, 5, 'Carrito', 'hacelo'))
    assert [a['estado'] for a in avisos] == estados
    assert len(envios) == pegadas
    if estados[-1] == 'no_entregada':
        assert avisos[-1]['tarea'] == 'hacelo' and avisos[-1]['motivo']      # the text isn't lost
