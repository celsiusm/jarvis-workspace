"""`GET /` ya no sirve una home: lleva al workspace del último proyecto abierto
(no archivado) o, sin proyectos, al arranque «Nuevo proyecto»."""
import os
import sys
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from fastapi.testclient import TestClient

from plotspace.tests._harness import fresh_db


def _main():
    import plotspace.main as main
    return main


def test_sin_proyectos_va_al_arranque_nuevo_proyecto():
    m = _main()
    assert m.destino_inicio([]) == '/workspace?launcher=nuevo'
    assert m.destino_inicio(None) == '/workspace?launcher=nuevo'


def test_elige_el_ultimo_abierto_y_saltea_archivados():
    m = _main()
    proys = [
        {'id': 1, 'seccion': 'active',   'ultimo_acceso': '2026-12-01T10:00:00'},
        {'id': 2, 'seccion': 'pinned',   'ultimo_acceso': '2026-12-02T09:00:00'},
        {'id': 3, 'seccion': 'archived', 'ultimo_acceso': '2026-12-03T09:00:00'},
    ]
    assert m.destino_inicio(proys) == '/workspace?id=2'
    # solo archivados → arranque (la barra lateral los esconde)
    assert m.destino_inicio(proys[2:]) == '/workspace?launcher=nuevo'


def test_evitar_corta_el_bucle_de_un_proyecto_roto():
    m = _main()
    proys = [{'id': 1, 'seccion': 'active', 'ultimo_acceso': '2026-12-01'},
             {'id': 2, 'seccion': 'active', 'ultimo_acceso': '2026-12-02'}]
    assert m.destino_inicio(proys, evitar='2') == '/workspace?id=1'
    assert m.destino_inicio(proys[1:], evitar=2) == '/workspace?launcher=nuevo'


def test_la_ruta_redirige():
    fresh_db()
    m = _main()
    client = TestClient(m.app)
    r = client.get('/', follow_redirects=False)
    assert r.status_code == 307
    assert r.headers['location'] == '/workspace?launcher=nuevo'

    from plotspace.core.database import get_db
    conn = get_db()
    try:
        ahora = datetime.now().isoformat()
        pid = conn.execute(
            'INSERT INTO projects (nombre, ruta, fecha_creacion, ultimo_acceso) VALUES (?, ?, ?, ?)',
            ('p', '/tmp/p', ahora, ahora)).lastrowid
        conn.commit()
    finally:
        conn.close()
    r = client.get('/', follow_redirects=False)
    assert r.headers['location'] == f'/workspace?id={pid}'
    r = client.get(f'/?evitar={pid}', follow_redirects=False)
    assert r.headers['location'] == '/workspace?launcher=nuevo'
    # el modo observador de QA sobrevive al redirect
    r = client.get('/?qa=1', follow_redirects=False)
    assert r.headers['location'] == f'/workspace?id={pid}&qa=1'
    r = client.get(f'/?evitar={pid}&qa=1', follow_redirects=False)
    assert r.headers['location'] == '/workspace?launcher=nuevo&qa=1'
    # la home vieja no existe más
    assert not os.path.exists(os.path.join(m.FRONTEND, 'index.html'))


if __name__ == '__main__':
    import pytest
    raise SystemExit(pytest.main([__file__, '-q']))
