# plotspace/tests/test_review_by_agent.py
"""Review de diffs POR-AGENTE (plotspace/routers/review.py).

Dos capas:
  - lógica PURA de atribución archivo→agente (sin git ni DB ni snapshot real)
  - los dos endpoints HTTP vía TestClient sobre un repo git temporal.
La fuente de atribución (snapshot de agent_live) se inyecta por el seam
`review._duenos_para` (monkeypatch), así el test del endpoint no necesita tmux.
"""
import os
import subprocess
import sys
import tempfile

# Imports absolutos 'plotspace.*' al correr el test como script suelto.
_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.tests._harness import fresh_db, make_client_and_project
from plotspace.routers import review


# ─── lógica pura: atribuir_cambios ────────────────────────────────────────────

def test_atribuir_agrupa_por_dueno():
    cambios = [
        {'path': 'a.py', 'status': 'M', 'diff': 'd1'},
        {'path': 'b.py', 'status': 'M', 'diff': 'd2'},
        {'path': 'c.py', 'status': '??', 'diff': 'd3'},
    ]
    duenos = [
        {'terminal_id': 1, 'nombre': 'Backend', 'archivos': ['a.py']},
        {'terminal_id': 2, 'nombre': 'Frontend', 'archivos': ['b.py']},
    ]
    out = review.atribuir_cambios(cambios, duenos)
    assert [a['terminal_id'] for a in out['agentes']] == [1, 2]
    assert out['agentes'][0]['nombre'] == 'Backend'
    assert out['agentes'][0]['archivos'] == [{'path': 'a.py', 'status': 'M', 'diff': 'd1'}]
    assert out['agentes'][1]['archivos'] == [{'path': 'b.py', 'status': 'M', 'diff': 'd2'}]
    # c.py no tiene dueño → sin_atribuir (preserva el dict completo)
    assert out['sin_atribuir'] == [{'path': 'c.py', 'status': '??', 'diff': 'd3'}]
    print('  atribuir agrupa por dueño OK')


def test_atribuir_omite_agentes_sin_cambios():
    # El agente 2 es dueño de cosas pero NINGUNA cambió → no aparece.
    cambios = [{'path': 'a.py', 'status': 'M'}]
    duenos = [
        {'terminal_id': 1, 'nombre': 'A', 'archivos': ['a.py']},
        {'terminal_id': 2, 'nombre': 'B', 'archivos': ['x.py', 'y.py']},
    ]
    out = review.atribuir_cambios(cambios, duenos)
    assert [a['terminal_id'] for a in out['agentes']] == [1]
    assert out['sin_atribuir'] == []
    print('  omite agentes sin cambios reales OK')


def test_atribuir_normaliza_prefijo_punto_barra():
    # git puede dar 'a.py' y agent_live './a.py' (o viceversa): mismo archivo.
    cambios = [{'path': 'a.py', 'status': 'M'}]
    duenos = [{'terminal_id': 7, 'nombre': 'X', 'archivos': ['./a.py']}]
    out = review.atribuir_cambios(cambios, duenos)
    assert len(out['agentes']) == 1
    assert out['agentes'][0]['terminal_id'] == 7
    assert out['sin_atribuir'] == []
    print('  normaliza ./ OK')


def test_atribuir_sin_duenos_todo_sin_atribuir():
    cambios = [{'path': 'a.py', 'status': 'M'}, {'path': 'b.py', 'status': 'A'}]
    out = review.atribuir_cambios(cambios, [])
    assert out['agentes'] == []
    assert out['sin_atribuir'] == cambios
    print('  sin dueños → todo sin_atribuir OK')


def test_atribuir_varios_archivos_mismo_dueno_orden():
    cambios = [
        {'path': 'a.py', 'status': 'M'},
        {'path': 'z.py', 'status': 'A'},
        {'path': 'm.py', 'status': 'M'},
    ]
    duenos = [{'terminal_id': 3, 'nombre': 'Solo', 'archivos': ['m.py', 'a.py', 'z.py']}]
    out = review.atribuir_cambios(cambios, duenos)
    assert len(out['agentes']) == 1
    # preserva el orden de los CAMBIOS, no el del dueño
    assert [f['path'] for f in out['agentes'][0]['archivos']] == ['a.py', 'z.py', 'm.py']
    print('  orden por aparición de cambios OK')


# ─── duenos_desde_snapshot: snapshot de agent_live → mapeo dueño ──────────────

def test_duenos_desde_snapshot_solo_archivos_con_dueno():
    snap = {
        'agentes': [
            {'terminal_id': 1, 'nombre': 'Backend', 'archivos': [
                {'path': 'a.py', 'dueno': True},
                {'path': 'leido.py', 'dueno': False},   # solo leído, no es dueño
            ]},
            {'terminal_id': 2, 'nombre': 'Frontend', 'archivos': [
                {'path': 'b.css', 'dueno': True},
            ]},
        ],
    }
    duenos = review.duenos_desde_snapshot(snap)
    assert duenos == [
        {'terminal_id': 1, 'nombre': 'Backend', 'archivos': ['a.py']},
        {'terminal_id': 2, 'nombre': 'Frontend', 'archivos': ['b.css']},
    ]
    print('  duenos_desde_snapshot filtra dueno=True OK')


# ─── helpers de repo git temporal ─────────────────────────────────────────────

def _git(cwd, *args):
    subprocess.run(['git', *args], cwd=cwd, check=True,
                   stdout=subprocess.PIPE, stderr=subprocess.PIPE)


def _init_repo(d):
    _git(d, 'init', '-q')
    _git(d, 'config', 'user.email', 'test@jarvis.local')
    _git(d, 'config', 'user.name', 'Test')
    with open(os.path.join(d, 'a.txt'), 'w', encoding='utf-8') as f:
        f.write('uno\n')
    with open(os.path.join(d, 'b.txt'), 'w', encoding='utf-8') as f:
        f.write('dos\n')
    _git(d, 'add', 'a.txt', 'b.txt')
    _git(d, 'commit', '-q', '-m', 'init')


def _client_repo():
    fresh_db()
    d = tempfile.mkdtemp()
    _init_repo(d)
    app = FastAPI()
    app.include_router(review.router)
    # reusar el harness para insertar el proyecto + obtener pid
    _, pid = make_client_and_project(d)
    return TestClient(app), pid, d


# ─── GET /review ─────────────────────────────────────────────────────

def test_by_agent_agrupa_y_deja_sin_atribuir():
    client, pid, d = _client_repo()
    # a.txt modificado (dueño Backend), b.txt modificado (sin dueño), u.txt untracked
    with open(os.path.join(d, 'a.txt'), 'w', encoding='utf-8') as f:
        f.write('uno cambiado\n')
    with open(os.path.join(d, 'b.txt'), 'w', encoding='utf-8') as f:
        f.write('dos cambiado\n')
    with open(os.path.join(d, 'u.txt'), 'w', encoding='utf-8') as f:
        f.write('nuevo\n')

    orig = review._duenos_para
    review._duenos_para = lambda project_id: [
        {'terminal_id': 11, 'nombre': 'Backend', 'archivos': ['a.txt']},
    ]
    try:
        r = client.get(f"/api/projects/{pid}/review")
    finally:
        review._duenos_para = orig

    assert r.status_code == 200, r.text
    ag, sin = r.json()['grupos']
    assert ag['terminal_id'] == 11 and ag['nombre'] == 'Backend'
    assert [(f['path'], f['estado']) for f in ag['archivos']] == [('a.txt', 'M')]
    # b.txt (M, sin dueño) y u.txt (nuevo) en el grupo sin autor
    assert sin['id'] == 'otros' and [(f['path'], f['estado']) for f in sin['archivos']] == [('b.txt', 'M'), ('u.txt', 'A')]
    d = client.get(f"/api/projects/{pid}/review/diff?path=a.txt").json()
    assert '-uno\n+uno cambiado' in d['diff'] and d['binario'] is False
    assert '+nuevo' in client.get(f"/api/projects/{pid}/review/diff?path=u.txt").json()['diff']


def test_duenos_con_libro_cubre_la_propiedad_vencida():
    """Live ownership expires after 10 min without touching the file (it's the
    anti-collision lock), so Review lost the grouping of every agent that had
    FINISHED — exactly when you review. The provenance ledger keeps the first
    writer; only terminals still active count."""
    vivos = [{'terminal_id': 1, 'nombre': 'API', 'archivos': ['src/api.py']},
             {'terminal_id': 2, 'nombre': 'UI', 'archivos': []}]
    libro = [
        {'tid': 2, 'nombre': 'UI', 'path': 'web/index.html', 'ts': 10},
        {'tid': 3, 'nombre': 'Tests', 'path': 'web/index.html', 'ts': 20},   # second writer
        {'tid': 3, 'nombre': 'Tests', 'path': 'tests/t.py', 'ts': 21},
        {'tid': 1, 'nombre': 'API', 'path': './src/api.py', 'ts': 5},
        {'tid': 9, 'nombre': 'Muerta', 'path': 'viejo.py', 'ts': 1},        # closed terminal
        {'tid': 3, 'nombre': 'Tests', 'path': 'src/api.py', 'ts': 30},      # live owner wins
    ]
    out = review.duenos_con_libro(vivos, libro, activas={1: 'API', 2: 'UI', 3: 'Tests'})
    assert out == [
        {'terminal_id': 1, 'nombre': 'API', 'archivos': ['src/api.py']},
        {'terminal_id': 2, 'nombre': 'UI', 'archivos': ['web/index.html']},
        {'terminal_id': 3, 'nombre': 'Tests', 'archivos': ['tests/t.py']},
    ], out


def test_by_agent_archivo_en_carpeta_nueva_va_a_su_dueno():
    """E2E 2026-12: an agent that creates web/index.html in a NEW folder — git's
    porcelain lists only «web/», so the file fell into «sin atribuir» as a
    folder with no diff. The agent's own files are listed one by one."""
    client, pid, d = _client_repo()
    os.makedirs(os.path.join(d, 'web', 'css'))
    for rel, txt in (('web/index.html', '<h1>hola</h1>\n'), ('web/css/app.css', 'h1{}\n')):
        with open(os.path.join(d, rel), 'w', encoding='utf-8') as f:
            f.write(txt)
    os.makedirs(os.path.join(d, 'otra'))
    with open(os.path.join(d, 'otra', 'x.txt'), 'w', encoding='utf-8') as f:
        f.write('x\n')
    orig = review._duenos_para
    review._duenos_para = lambda project_id: [
        {'terminal_id': 5, 'nombre': 'UI', 'archivos': ['web/index.html']},
    ]
    try:
        ui, sin = client.get(f"/api/projects/{pid}/review").json()['grupos']
    finally:
        review._duenos_para = orig
    assert ui['nombre'] == 'UI' and [f['path'] for f in ui['archivos']] == ['web/index.html']
    assert [f['path'] for f in sin['archivos']] == ['otra/x.txt', 'web/css/app.css']


def test_revert_de_un_archivo_en_carpeta_nueva():
    client, pid, d = _client_repo()
    os.makedirs(os.path.join(d, 'web'))
    for rel in ('web/index.html', 'web/otro.html'):
        with open(os.path.join(d, rel), 'w', encoding='utf-8') as f:
            f.write(rel + '\n')
    r = client.post(f"/api/projects/{pid}/review/revert", json={'archivos': ['web/otro.html']})
    assert r.json().get('ok') is True, r.text
    assert not os.path.exists(os.path.join(d, 'web', 'otro.html'))
    assert os.path.exists(os.path.join(d, 'web', 'index.html'))


def test_by_agent_limpio_devuelve_vacio():
    client, pid, d = _client_repo()
    orig = review._duenos_para
    review._duenos_para = lambda project_id: []
    try:
        r = client.get(f"/api/projects/{pid}/review")
    finally:
        review._duenos_para = orig
    assert r.status_code == 200, r.text
    assert r.json()['grupos'] == [] and r.json()['n'] == 0


def test_by_agent_proyecto_inexistente_404():
    client, _, _ = _client_repo()
    r = client.get("/api/projects/99999/review")
    assert r.status_code == 404, r.text


def test_by_agent_sin_git():
    fresh_db()
    d = tempfile.mkdtemp()   # sin git init
    app = FastAPI()
    app.include_router(review.router)
    _, pid = make_client_and_project(d)
    client = TestClient(app)
    r = client.get(f"/api/projects/{pid}/review")
    assert r.json()['git'] is False, r.text
