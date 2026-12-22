# plotspace/tests/test_review_artefactos.py
"""Review: los archivos nuevos traen su conteo de líneas y cada archivo viene
clasificado (real / artefacto / scratch) para que el panel separe lo que
generan las herramientas de los cambios de verdad."""
import os
import subprocess

import pytest

from plotspace.core import mailbox
from plotspace.routers import review


def _repo(tmp_path):
    def git(*a):
        subprocess.run(['git', *a], cwd=tmp_path, check=True, capture_output=True)
    git('init', '-q')
    (tmp_path / 'app.py').write_text('print(1)\n')
    git('add', '.')
    git('-c', 'user.email=a@b', '-c', 'user.name=t', 'commit', '-qm', 'init')
    return tmp_path


@pytest.fixture
def repo(tmp_path, monkeypatch):
    r = _repo(tmp_path)
    monkeypatch.setattr(review, '_ruta_proyecto', lambda pid: str(r))
    monkeypatch.setattr(review, '_duenos_para', lambda pid: [])
    return r


def test_untracked_trae_lineas_nuevas(repo):
    (repo / 'nuevo.py').write_text('a\nb\nc\n')
    (repo / 'app.py').write_text('print(1)\nprint(2)\n')
    data = review.ver_cambios(1)
    assert [(a['path'], a['mas'], a['menos']) for a in data['grupos'][0]['archivos']] == [('app.py', 1, 0), ('nuevo.py', 3, 0)]
    assert (data['n'], data['mas'], data['menos']) == (2, 4, 0)


def test_lo_generado_va_en_su_grupo_y_no_cuenta(repo):
    (repo / 'app.py').write_text('print(2)\n')
    (repo / '.workspace').mkdir()
    (repo / '.workspace' / 'STATE.md').write_text('x\n')
    data = review.ver_cambios(1)
    assert [(g['id'], [f['path'] for f in g['archivos']]) for g in data['grupos']] == [
        ('otros', ['app.py']), ('gen', ['.workspace/'])]
    assert data['n'] == 1


def test_binarios_y_archivos_con_claves_en_la_lista(repo):
    (repo / 'foto.png').write_bytes(b'\x89PNG\0\0datos')
    (repo / '.env').write_text('CLAVE=1\n')
    filas = {f['path']: f for f in review.ver_cambios(1)['grupos'][0]['archivos']}
    assert filas['foto.png']['mas'] is None and filas['.env']['secreto'] is True
    assert review.ver_diff(1, 'foto.png')['binario'] is True
    assert review.ver_diff(1, '.env') == {'path': '.env', 'diff': '', 'protegido': True}


def test_workspace_va_al_exclude_de_git_no_al_gitignore(tmp_path):
    """.workspace/ (snapshots de las shells) no aparece como cambio en Review,
    pero sin tocar el .gitignore de la persona: va al .git/info/exclude."""
    import subprocess
    from plotspace.core import protocolo_proyecto
    subprocess.run(['git', 'init', '-q'], cwd=tmp_path, check=True)
    mailbox.asegurar_mailbox(str(tmp_path))
    protocolo_proyecto.asegurar_exclusiones(str(tmp_path))
    assert not (tmp_path / '.gitignore').exists()
    excl = (tmp_path / '.git' / 'info' / 'exclude').read_text().splitlines()
    assert '/.workspace/' in excl
    protocolo_proyecto.asegurar_exclusiones(str(tmp_path))   # idempotente
    assert (tmp_path / '.git' / 'info' / 'exclude').read_text().splitlines().count('/.workspace/') == 1
