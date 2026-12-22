"""Picking up an earlier conversation: which ones are offered, and which one a new terminal opens."""
import json
import os

import pytest

from plotspace.core import cli_accounts, liveness
from plotspace.core.conversacion import sesiones, vinculo
from plotspace.core.database import get_db
from plotspace.routers import terminals as rt

A, B, C, D = (f'{x * 8}-0000-4000-8000-000000000000' for x in 'abcd')


def _claude(texto, **extra):
    return {'type': 'user', 'uuid': 'u1', 'entrypoint': 'cli', 'timestamp': '2026-01-01T00:00:00Z', 'message': {'role': 'user', 'content': texto}, **extra}


@pytest.fixture
def casa(tmp_path, monkeypatch):
    monkeypatch.setenv('HOME', str(tmp_path))
    monkeypatch.setattr(cli_accounts, 'codex_home_activo', lambda: None)
    monkeypatch.setattr(sesiones, '_leidas', {})
    monkeypatch.setattr(liveness, 'panes_ahora', lambda **k: {})
    proyecto = tmp_path / 'mi.tienda'
    proyecto.mkdir()
    conn = get_db()
    conn.execute("INSERT INTO projects (id, nombre, ruta, fecha_creacion, ultimo_acceso) VALUES (1, 'p', ?, '', '')", (str(proyecto),))
    conn.commit()
    conn.close()

    class Casa:
        ruta = str(proyecto)

        def claude(self, i, filas, ts, carpeta=None):
            import re
            d = tmp_path / '.claude' / 'projects' / re.sub(r'[^A-Za-z0-9]', '-', carpeta or self.ruta)
            d.mkdir(parents=True, exist_ok=True)
            self._escribir(d / f'{i}.jsonl', filas, ts)

        def codex(self, i, texto, ts, cwd=None, source='cli'):
            d = tmp_path / '.codex' / 'sessions' / '2026' / '01' / '01'
            d.mkdir(parents=True, exist_ok=True)
            self._escribir(d / f'rollout-2026-01-01T00-00-00-{i}.jsonl', [
                {'type': 'session_meta', 'payload': {'id': i, 'cwd': cwd or self.ruta, 'source': source}},
                {'type': 'event_msg', 'payload': {'type': 'item_completed', 'item': {'type': 'UserMessage', 'id': 'm', 'content': [{'type': 'text', 'text': texto}]}}}], ts)

        def _escribir(self, r, filas, ts):
            r.write_text(''.join(json.dumps(f) + '\n' for f in filas), encoding='utf-8')
            os.utime(r, (ts, ts))
    return Casa()


def test_las_de_la_carpeta_la_mas_nueva_primero(casa):
    casa.claude(A, [_claude('agregá un\n  carrito')], 100)
    casa.codex(B, 'arreglá el login', 200)
    casa.claude(C, [_claude('otra carpeta')], 300, carpeta='/otra')
    casa.codex(D, 'otra carpeta', 300, cwd='/otra')
    assert sesiones.listar(casa.ruta) == [
        {'id': B, 'cli': 'codex', 'titulo': 'arreglá el login', 'ts': '1970-01-01T00:03:20+00:00'},
        {'id': A, 'cli': 'claude', 'titulo': 'agregá un carrito', 'ts': '1970-01-01T00:01:40+00:00'}]


def test_las_que_no_son_de_la_persona_o_estan_vacias_no_salen(casa):
    casa.claude(A, [_claude('de un script', entrypoint='sdk-cli')], 100)
    casa.claude(B, [{'type': 'mode', 'mode': 'default'}], 100)
    casa.codex(C, 'codex exec', 100, source='exec')
    casa.codex(D, 'un sub-agente', 100, source={'subagent': 'review'})
    assert sesiones.listar(casa.ruta) == []


def test_el_titulo_puesto_a_mano_gana(casa):
    casa.claude(A, [_claude('hola'), {'type': 'ai-title', 'aiTitle': 'Saludo'}, {'type': 'custom-title', 'customTitle': 'Carrito'}], 100)
    casa.claude(B, [_claude('hola'), {'type': 'ai-title', 'aiTitle': 'Saludo'}], 90)
    casa.codex(C, 'hola', 80)
    indice = os.path.join(os.environ['HOME'], '.codex', 'session_index.jsonl')
    with open(indice, 'w', encoding='utf-8') as f:
        f.write(''.join(json.dumps({'id': C, 'thread_name': n}) + '\n' for n in ('viejo', 'Pagos')))
    assert [s['titulo'] for s in sesiones.listar(casa.ruta)] == ['Carrito', 'Saludo', 'Pagos']


def test_la_que_esta_abierta_lo_dice_y_no_se_abre_dos_veces(casa):
    casa.claude(A, [_claude('hola')], 100)
    assert sesiones.se_puede_seguir(casa.ruta, 'claude', A) == ''
    conn = get_db()
    tid = conn.execute("INSERT INTO terminals (project_id, nombre, tipo_ia, activa, fecha_creacion, session_uuid) VALUES (1, 'A', 'claude', 1, '', ?)", (A,)).lastrowid
    conn.commit()
    conn.close()
    assert sesiones.listar(casa.ruta)[0]['abierta'] == tid
    assert sesiones.se_puede_seguir(casa.ruta, 'claude', A) == 'abierta'


def test_una_recien_cerrada_sigue_abierta_mientras_su_cli_viva(casa, monkeypatch):
    casa.claude(A, [_claude('hola')], 100)
    conn = get_db()
    tid = conn.execute("INSERT INTO terminals (project_id, nombre, tipo_ia, activa, fecha_creacion, session_uuid) VALUES (1, 'A', 'claude', 0, '', ?)", (A,)).lastrowid
    conn.commit()
    conn.close()
    monkeypatch.setattr(liveness, 'panes_ahora', lambda **k: {tid: 'claude'})
    assert sesiones.se_puede_seguir(casa.ruta, 'claude', A) == 'abierta'
    monkeypatch.setattr(liveness, 'panes_ahora', lambda **k: None)
    assert sesiones.se_puede_seguir(casa.ruta, 'claude', A) == ''


@pytest.mark.parametrize('cli,sesion', [('claude', B), ('codex', A), ('opencode', A), ('claude', '../../x'), ('claude', "a'; rm -rf ~ #")])
def test_solo_se_sigue_una_que_existe_en_esta_carpeta(casa, cli, sesion):
    casa.claude(A, [_claude('hola')], 100)
    assert sesiones.se_puede_seguir(casa.ruta, cli, sesion) == 'no_existe'


# ─── The terminal that picks it up ───────────────────────────────────────────

def test_codex_vuelve_con_su_conversacion(casa):
    casa.codex(B, 'hola', 100)
    assert rt._sesion_en_disco('codex', B) and not rt._sesion_en_disco('codex', A)
    assert rt._comando_lanzamiento('codex', B, True, True) == f'codex resume {B}'
    assert rt._comando_lanzamiento('codex', B, False, True) == 'codex resume --last'      # its account changed: that home doesn't have it


@pytest.fixture
def cliente(casa, monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    creadas, entregas = [], []

    async def crear(tid, cwd, comando_cli=None, es_reanudacion=False):
        creadas.append((cwd, comando_cli))

    async def nada(*a, **k):
        return None

    async def entregar(pid, tid, nombre, tarea, adjuntos=()):
        entregas.append((tarea, list(adjuntos)))
    monkeypatch.setattr(rt, '_crear_sesion_tmux', crear)
    monkeypatch.setattr(rt, '_preparar_proyecto', nada)
    monkeypatch.setattr(rt, '_entregar_tarea', entregar)
    app = FastAPI()
    app.include_router(rt.router)
    c = TestClient(app)
    c.creadas, c.entregas = creadas, entregas
    c.pedir = lambda *items, **k: c.post('/api/projects/1/terminals/batch', json={'terminales': list(items), **k})
    return c


def test_una_terminal_nueva_sigue_la_conversacion_elegida(casa, cliente):
    casa.claude(A, [_claude('hola')], 100)
    r = cliente.pedir({'nombre': 'X', 'tipo_ia': 'claude', 'reanudar': A}, carpeta='backend')
    assert r.status_code == 201 and r.json()[0]['session_uuid'] == A
    assert cliente.creadas == [(casa.ruta, f'claude --resume {A}')] and cliente.entregas == []
    assert cliente.pedir({'nombre': 'Y', 'tipo_ia': 'claude', 'reanudar': A}).status_code == 409
    assert cliente.pedir({'nombre': 'Z', 'tipo_ia': 'claude', 'reanudar': B}).status_code == 404
    assert len(cliente.creadas) == 1


def test_los_archivos_van_con_la_tarea(casa, cliente):
    assert cliente.pedir({'nombre': 'X', 'tipo_ia': 'codex', 'tarea': 'mirá esto', 'adjuntos': ['/a.png']},
                         {'nombre': 'Y', 'tipo_ia': 'claude', 'adjuntos': ['/b.png']},
                         {'nombre': 'Z', 'tipo_ia': 'claude'}).status_code == 201
    assert cliente.entregas == [('mirá esto', ['/a.png']), ('', ['/b.png'])]
    assert [c[1] is None for c in cliente.creadas] == [False, False, True]


def test_un_claude_p_del_agente_no_es_la_conversacion_de_la_terminal(tmp_path, monkeypatch):
    """It runs in the same pane, starts later and writes the same kind of file."""
    monkeypatch.setenv('HOME', str(tmp_path))
    monkeypatch.setattr(vinculo, 'descendientes', lambda pid: [])
    d = tmp_path / '.claude' / 'sessions'
    d.mkdir(parents=True)
    for pid, sesion, entrada, desde in ((10, A, 'cli', 1), (20, B, 'sdk-cli', 2)):
        (d / f'{pid}.json').write_text(json.dumps({'pid': pid, 'sessionId': sesion, 'entrypoint': entrada, 'startedAt': desde, 'tmux': 'jarvis_4:@0.%0'}))
    assert vinculo.sesion_viva_claude(4) == (A, str(d / '10.json'))
