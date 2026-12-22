"""Files dropped or pasted on a terminal (POST /api/terminals/{id}/upload-media)."""
import io
import os

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.core import subidas
from plotspace.routers import terminals
from plotspace.tests._harness import fresh_db


@pytest.fixture
def subir():
    fresh_db()
    app = FastAPI()
    app.include_router(terminals.router)
    client = TestClient(app)
    return lambda datos, nombre, mime, tid=1: client.post(f'/api/terminals/{tid}/upload-media', files={'archivo': (nombre, io.BytesIO(datos), mime)})


@pytest.mark.parametrize('nombre,mime,queda', [('demo clip.mp4', 'video/mp4', 'demo_clip.mp4'), ('foto.png', 'image/png', 'foto.png'),
                                               ('informe año.pdf', 'application/pdf', 'informe_a_o.pdf')])
def test_any_file_lands_on_disk_as_it_came(subir, nombre, mime, queda):
    datos = os.urandom(3 * 1024 * 1024 + 7)
    r = subir(datos, nombre, mime, tid=7)
    assert r.status_code == 200, r.text
    ruta = r.json()['path']
    assert '_t7_' in os.path.basename(ruta) and ruta.endswith(queda)
    with open(ruta, 'rb') as f:
        assert f.read() == datos
    assert os.stat(ruta).st_mode & 0o077 == 0, 'only the person can read it'
    os.remove(ruta)


def test_too_large_says_so_and_leaves_nothing(subir, monkeypatch):
    monkeypatch.setattr(terminals, 'MAX_UPLOAD_BYTES', 1024)
    r = subir(b'v' * 5000, 'grande.mp4', 'video/mp4')
    assert r.status_code == 413 and 'MB' in r.json()['detail']
    assert os.listdir(subidas.carpeta()) == []


def test_the_name_never_leaves_the_folder(subir):
    ruta = subir(b'x', '../../etc/passwd', 'text/plain').json()['path']
    assert os.path.dirname(ruta) == subidas.carpeta()
    os.remove(ruta)
