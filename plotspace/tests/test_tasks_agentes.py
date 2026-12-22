# plotspace/tests/test_tasks_agentes.py
"""GET /api/agentes: the row of each terminal (the state itself: test_estado_terminal.py)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.core.database import get_db
from plotspace.core import estado_terminal
from plotspace.routers import tasks


def test_limpiar_tarea_corta_el_protocolo():
    txt = ('Agregá tests al router de pagos\n\nAntes de empezar leé .jarvis/memory/INDEX.md. '
           'Cuando termines escribí TASK_DONE.')
    assert tasks.limpiar_tarea(txt) == 'Agregá tests al router de pagos'
    assert tasks.limpiar_tarea('') == ''
    largo = 'x' * 2000
    assert len(tasks.limpiar_tarea(largo)) == tasks._TOPE_TAREA


# ─── armar_agente / agrupar ───────────────────────────────────────────────────

def _row(tid, **kw):
    base = {'id': tid, 'nombre': f'Agente {tid}', 'tipo_ia': 'claude',
            'fecha_creacion': '2026-09-28T10:00:00', 'origen': None, 'tarea': None,
            'orquestacion': None, 'orquestacion_ts': None}
    base.update(kw)
    return base


def test_the_row_says_how_it_is_with_the_words_of_the_state():
    estado = {'marca': 'fin', 'porque': '', 'cerrada': False, 'pregunta': None}
    a = tasks.armar_agente(_row(1), {'fase': 'idle', 'ultimo_evento': {'event': 'TASK_DONE', 'motivo': 'listo', 'hace_s': 60.4}},
                           'Refactor auth', estado)
    assert (a['marca'], a['titulo'], a['origen']) == ('fin', 'Refactor auth', 'usuario')
    assert a['ultimo_evento'] == {'event': 'TASK_DONE', 'motivo': 'listo', 'hace_s': 60}
    assert tasks.armar_agente(_row(2), {}, None)['marca'] == ''


def test_a_hidden_terminal_is_not_a_service():
    a = tasks.armar_agente(_row(1, segundo_plano=1, comando=None), {}, None)
    b = tasks.armar_agente(_row(2, segundo_plano=1, comando='npm run dev'), {}, None)
    assert (a['segundo_plano'], a['servicio']) == (True, False) and (b['segundo_plano'], b['servicio']) == (True, True)


def test_armar_agente_tarea_columna_gana_a_envio():
    info = {'tarea': {'texto': 'otra', 'hace_s': 12},
            'archivos': [{'path': 'a.py', 'writes': 2, 'reads': 1}],
            'dev_servers': ['http://localhost:5173']}
    a = tasks.armar_agente(_row(5, tarea='La de la columna', origen='jarvis', orquestacion='Login'), info, None)
    assert a['tarea'] == {'texto': 'La de la columna', 'hace_s': None}
    assert a['archivos'] == [{'path': 'a.py', 'writes': 2}]
    assert a['dev_servers'] == ['http://localhost:5173']
    assert a['origen'] == 'jarvis' and a['orquestacion'] == 'Login'
    assert tasks.armar_agente(_row(6), info, None)['tarea'] == {'texto': 'otra', 'hace_s': 12}


# ─── endpoint ─────────────────────────────────────────────────────────────────

def _proyecto_con_terminales():
    conn = get_db()
    try:
        cur = conn.execute("INSERT INTO projects (nombre, ruta, fecha_creacion, ultimo_acceso) "
                           "VALUES (?, ?, ?, ?)",
                           ('demo', '/tmp', '2026-09-28', '2026-09-28'))
        pid = cur.lastrowid
        ids = []
        for nombre, tipo, activa in (('Backend', 'claude', 1), ('Front', 'codex', 1),
                                     ('Vieja', 'claude', 0)):
            c = conn.execute("INSERT INTO terminals (project_id, nombre, tipo_ia, activa, fecha_creacion) "
                             "VALUES (?, ?, ?, ?, '2026-09-28T10:00:00')", (pid, nombre, tipo, activa))
            ids.append(c.lastrowid)
        conn.commit()
        return pid, ids
    finally:
        conn.close()


def _client():
    app = FastAPI()
    app.include_router(tasks.router)
    return TestClient(app)


def test_endpoint_fuentes_caidas_degradan(monkeypatch):
    """Without orq_contexto or tmux the list still comes, with nothing to say."""
    pid, (t1, t2, _t3) = _proyecto_con_terminales()
    estado_terminal.reiniciar()
    from plotspace.core import orq_contexto

    def _boom(*a, **k):
        raise RuntimeError('sin tabla')
    monkeypatch.setattr(orq_contexto, 'infos_terminales', _boom)
    monkeypatch.setattr(tasks, '_titulos', lambda: {})
    r = _client().get('/api/agentes')
    assert r.status_code == 200
    filas = [a for a in r.json()['agentes'] if a['project_id'] == pid]
    assert [a['id'] for a in filas] == [t1, t2] and {a['marca'] for a in filas} == {''}
