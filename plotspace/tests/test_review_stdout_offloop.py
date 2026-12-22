# plotspace/tests/test_review_stdout_offloop.py
"""Review Room: (1) los warnings de git en stderr NO se parsean como archivos
(solo stdout alimenta porcelain/numstat/name-status); (2) los endpoints corren
FUERA del event loop (def plano → threadpool); (3) el commit tiene timeout
largo (los hooks pueden tardar >15s)."""
import inspect
import os
import subprocess
import sys
import tempfile

_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.tests._harness import fresh_db, make_client_and_project
from plotspace.core import publicar as P
from plotspace.routers import publicar, review

_REAL_RUN = subprocess.run
WARN = "warning: in the working copy of 'fantasma.txt', LF will be replaced by CRLF\n"


def _git(cwd, *args):
    _REAL_RUN(['git', *args], cwd=cwd, check=True,
              stdout=subprocess.PIPE, stderr=subprocess.PIPE)


def _client_repo():
    fresh_db()
    d = tempfile.mkdtemp()
    _git(d, 'init', '-q')
    _git(d, 'config', 'user.email', 'test@jarvis.local')
    _git(d, 'config', 'user.name', 'Test')
    with open(os.path.join(d, 'a.txt'), 'w', encoding='utf-8') as f:
        f.write('uno\n')
    _git(d, 'add', 'a.txt')
    _git(d, 'commit', '-q', '-m', 'init')
    app = FastAPI()
    app.include_router(review.router)
    _, pid = make_client_and_project(d)
    return TestClient(app), pid, d


def _run_con_warning(*a, **kw):
    r = _REAL_RUN(*a, **kw)
    warn = WARN if isinstance(r.stderr, str) else WARN.encode()
    return subprocess.CompletedProcess(r.args, r.returncode, r.stdout, warn + (r.stderr or warn[:0]))


def test_warnings_de_stderr_no_son_archivos(monkeypatch):
    client, pid, d = _client_repo()
    with open(os.path.join(d, 'a.txt'), 'w', encoding='utf-8') as f:
        f.write('uno cambiado\n')
    monkeypatch.setattr(subprocess, 'run', _run_con_warning)
    monkeypatch.setattr(review, '_duenos_para', lambda pid: [])

    r = client.get(f"/api/projects/{pid}/review")
    assert r.status_code == 200, r.text
    data = r.json()
    assert [[(f['path'], f['mas']) for f in g['archivos']] for g in data['grupos']] == [[('a.txt', 1)]], data
    assert 'warning:' not in data['rama'] and 'warning:' not in data['ultimo']


def test_endpoints_de_review_no_bloquean_el_loop():
    for fn in (review.ver_cambios, review.ver_diff, review.conteo_review, review.git_diff_archivo,
               review.revertir_archivos, publicar.ver_estado, publicar.refrescar, publicar.preparar,
               publicar.publicar, publicar.traer, publicar.ver_pr, publicar.mezclar):
        assert not inspect.iscoroutinefunction(fn), fn.__name__


def _subcomando_git(cmd):
    """El subcomando de un argv de git, salteando opciones globales
    (`--no-optional-locks`, `-c clave=valor`, `-C ruta`)."""
    i = 1
    while i < len(cmd):
        a = cmd[i]
        if a in ('-c', '-C'):
            i += 2
            continue
        if a.startswith('-'):
            i += 1
            continue
        return a
    return None


def test_commit_usa_timeout_largo(monkeypatch):
    client, pid, d = _client_repo()
    with open(os.path.join(d, 'a.txt'), 'w', encoding='utf-8') as f:
        f.write('cambio\n')
    timeouts = {}

    def _run_espia(cmd, *a, **kw):
        sub = _subcomando_git(cmd)
        if sub:
            timeouts.setdefault(sub, kw.get('timeout'))
        return _REAL_RUN(cmd, *a, **kw)
    monkeypatch.setattr(subprocess, 'run', _run_espia)
    assert P.commitear(d, pid, ['a.txt'], 'feat: x')['commit']
    assert timeouts['commit'] >= 120, timeouts
