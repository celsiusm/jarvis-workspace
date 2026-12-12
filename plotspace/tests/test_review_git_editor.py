import pytest

from plotspace.routers.review import _parse_diff_hunks


DIFF = """diff --git a/x.py b/x.py
index 1111111..2222222 100644
--- a/x.py
+++ b/x.py
@@ -1 +1,3 @@
-old
+new1
+new2
@@ -10,0 +12 @@
+added
@@ -20 +21,0 @@
-removed
"""


def test_hunks_mixtos():
    assert _parse_diff_hunks(DIFF) == [
        {'start': 1, 'end': 3, 'type': 'mod'},
        {'start': 12, 'end': 12, 'type': 'add'},
        {'start': 21, 'end': 21, 'type': 'del'},
    ]


def test_hunks_vacio():
    assert _parse_diff_hunks('') == []
    assert _parse_diff_hunks('no hay hunks acá\n') == []


def test_hunk_solo_agrega():
    d = '@@ -0,0 +1,2 @@\n+a\n+b\n'
    assert _parse_diff_hunks(d) == [{'start': 1, 'end': 2, 'type': 'add'}]


# ─── GET /projects/{id}/review/conteo (badge «Revisar cambios») ──────────────

import os
import subprocess

from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.core.database import get_db
from plotspace.routers import review


def _git_t(cwd, *args):
    env = dict(os.environ, GIT_AUTHOR_NAME='T', GIT_AUTHOR_EMAIL='t@example.com',
               GIT_COMMITTER_NAME='T', GIT_COMMITTER_EMAIL='t@example.com')
    subprocess.run(['git', '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', *args],
                   cwd=cwd, env=env, check=True, capture_output=True)


def _proyecto_en(ruta):
    conn = get_db()
    try:
        cur = conn.execute("INSERT INTO projects (nombre, ruta, fecha_creacion, ultimo_acceso) "
                           "VALUES ('demo', ?, '2026-12-01', '2026-12-01')", (str(ruta),))
        conn.commit()
        return cur.lastrowid
    finally:
        conn.close()


def _cliente_review():
    app = FastAPI()
    app.include_router(review.router)
    return TestClient(app)


def test_conteo_cuenta_archivos_cambiados(tmp_path, monkeypatch):
    monkeypatch.setenv('GIT_CEILING_DIRECTORIES', str(tmp_path))   # sin repos de más arriba
    # The status is cached ~2 s (core/git_estado, shared with «Archivos»):
    # this test edits files between two reads, so no cache here.
    from plotspace.core import git_estado
    monkeypatch.setattr(git_estado, 'TTL_S', 0.0)
    repo = tmp_path / 'repo'
    repo.mkdir()
    _git_t(repo, 'init', '-q')
    (repo / 'a.py').write_text('x = 1\n')
    _git_t(repo, 'add', 'a.py')
    _git_t(repo, 'commit', '-q', '-m', 'init')
    pid = _proyecto_en(repo)
    c = _cliente_review()

    assert c.get(f'/api/projects/{pid}/review/conteo').json() == {'git': True, 'n': 0}

    (repo / 'a.py').write_text('x = 2\n')            # modificado
    (repo / 'b.py').write_text('nuevo\n')            # untracked
    (repo / 'sub').mkdir()
    (repo / 'sub' / 'c.py').write_text('c\n')        # carpeta untracked = 1 entrada (como Review)
    r = c.get(f'/api/projects/{pid}/review/conteo')
    assert r.status_code == 200 and r.json() == {'git': True, 'n': 3}
    # Mismo número que la lista de la vista Review.
    assert r.json()['n'] == len(c.get(f'/api/projects/{pid}/review').json()['archivos'])


def test_conteo_sin_git_y_proyecto_inexistente(tmp_path, monkeypatch):
    monkeypatch.setenv('GIT_CEILING_DIRECTORIES', str(tmp_path))
    plano = tmp_path / 'plano'
    plano.mkdir()
    c = _cliente_review()
    assert c.get(f'/api/projects/{_proyecto_en(plano)}/review/conteo').json() == {'git': False, 'n': 0}
    assert c.get(f'/api/projects/{_proyecto_en(tmp_path / "no-existe")}/review/conteo').json() == \
        {'git': False, 'n': 0}
    assert c.get('/api/projects/99999/review/conteo').status_code == 404
