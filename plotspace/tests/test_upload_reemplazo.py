"""Uploading over a file that exists keeps the old one: the person can bring it back."""
import os
import tempfile

import pytest

from plotspace.core import papelera
from plotspace.tests._harness import fresh_db, make_client_and_project


@pytest.fixture
def proyecto(monkeypatch, tmp_path):
    fresh_db()
    monkeypatch.setattr(papelera, 'ruta_data', lambda *p: str(tmp_path.joinpath(*p)))
    d = tempfile.mkdtemp()
    client, pid = make_client_and_project(d)
    return client, pid, d


def _subir(client, pid, nombre, contenido):
    r = client.post(f'/api/projects/{pid}/files/upload', files=[('files', (nombre, contenido, 'text/plain'))])
    assert r.status_code == 200, r.text
    return r.json()


def _leer(d, nombre):
    with open(os.path.join(d, nombre), 'rb') as f:
        return f.read()


def test_the_replaced_file_comes_back(proyecto):
    client, pid, d = proyecto
    with open(os.path.join(d, 'app.js'), 'w') as f:
        f.write('mine')
    r = _subir(client, pid, 'app.js', b'new')
    assert r['subidos'] == ['app.js'] and _leer(d, 'app.js') == b'new'
    [x] = r['reemplazados']
    assert x['archivo'] == 'app.js'
    os.remove(os.path.join(d, 'app.js'))
    papelera.restaurar(x['deshacer'], os.path.join(d, 'app.js'))
    assert _leer(d, 'app.js') == b'mine'


def test_a_new_or_identical_file_replaces_nothing(proyecto):
    client, pid, d = proyecto
    assert _subir(client, pid, 'a.txt', b'same')['reemplazados'] == []
    r = _subir(client, pid, 'a.txt', b'same')
    assert r['subidos'] == ['a.txt'] and r['reemplazados'] == []


def test_a_folder_with_that_name_stays(proyecto):
    client, pid, d = proyecto
    os.mkdir(os.path.join(d, 'src'))
    r = _subir(client, pid, 'src', b'x')
    assert r['subidos'] == [] and os.path.isdir(os.path.join(d, 'src'))
    assert '/' not in r['rechazados'][0]['motivo']


def test_never_more_than_the_bin_can_keep(proyecto, monkeypatch):
    client, pid, d = proyecto
    monkeypatch.setattr(papelera, 'MAX', 2)
    for n in ('a', 'b', 'c'):
        with open(os.path.join(d, n), 'w') as f:
            f.write('old ' + n)
    r = client.post(f'/api/projects/{pid}/files/upload', files=[('files', (n, b'new', 'text/plain')) for n in ('a', 'b', 'c')]).json()
    assert len(r['reemplazados']) == 1 and [x['archivo'] for x in r['rechazados']] == ['b', 'c']
    assert _leer(d, 'c') == b'old c'
