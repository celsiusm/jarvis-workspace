"""Sacar un proyecto del workspace NO borra su carpeta salvo pedido explícito.

El default de DELETE /api/projects/{id} era borrar la carpeta del disco: la UI
siempre manda keep_folder=true, pero cualquier otro llamador de la API (un
agente, un script) que olvidara el parámetro se llevaba el código. Ahora el
default conserva; `keep_folder=false` explícito es la única vía destructiva.
"""
import os
import sys
import tempfile
from datetime import datetime

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..')))

from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.core.database import get_db
from plotspace.routers import projects
from plotspace.tests._harness import fresh_db


def _proyecto(ruta):
    now = datetime.now().isoformat()
    conn = get_db()
    cur = conn.cursor()
    cur.execute("INSERT INTO projects (nombre, ruta, fecha_creacion, ultimo_acceso) VALUES (?,?,?,?)",
                (os.path.basename(ruta), ruta, now, now))
    pid = cur.lastrowid
    conn.commit()
    conn.close()
    return pid


def _cliente():
    app = FastAPI()
    app.include_router(projects.router)
    return TestClient(app)


def test_sin_parametro_la_carpeta_queda():
    fresh_db()
    d = tempfile.mkdtemp(prefix='jv-borrar-')
    open(os.path.join(d, 'codigo.py'), 'w').write('x = 1\n')
    pid = _proyecto(d)
    r = _cliente().delete(f'/api/projects/{pid}')
    assert r.status_code == 200
    assert os.path.isfile(os.path.join(d, 'codigo.py'))


def test_keep_folder_false_explicito_la_borra():
    fresh_db()
    d = tempfile.mkdtemp(prefix='jv-borrar-')
    pid = _proyecto(d)
    r = _cliente().delete(f'/api/projects/{pid}?keep_folder=false')
    assert r.status_code == 200
    assert not os.path.exists(d)


if __name__ == '__main__':
    test_sin_parametro_la_carpeta_queda()
    test_keep_folder_false_explicito_la_borra()
    print('ok')
