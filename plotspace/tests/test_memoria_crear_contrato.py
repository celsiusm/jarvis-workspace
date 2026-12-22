# plotspace/tests/test_memoria_crear_contrato.py
"""POST /memory (crear desde la UI) escribe un frontmatter completo: categoria,
resumen, actualizado, estado. Y un título/tag con saltos de línea NO inyecta
claves al frontmatter."""
import os
import re
import sys
import tempfile

_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.tests._harness import fresh_db, make_client_and_project
from plotspace.routers import memory

_FRONT_RE = re.compile(r'^---\s*\n(.*?)\n---\s*\n?', re.DOTALL)


def _cliente():
    fresh_db()
    d = tempfile.mkdtemp()
    _, pid = make_client_and_project(d)
    app = FastAPI()
    app.include_router(memory.router)
    return TestClient(app), pid, d


def _leer(d, slug):
    with open(os.path.join(d, '.jarvis', 'memory', slug + '.md'), encoding='utf-8') as f:
        return f.read()


def test_memoria_creada_tiene_todos_los_campos():
    client, pid, d = _cliente()
    r = client.post(f"/api/projects/{pid}/memory", json={
        'titulo': 'Xterm pierde el foco al maximizar',
        'contenido': '\n\n  El canvas se re-crea y hay que refitear.\nDetalle extra.\n',
        'tags': ['frontend', 'css'],
    })
    assert r.status_code == 201, r.text
    slug = r.json()['slug']
    src = _leer(d, slug)
    front = _FRONT_RE.match(src).group(1)
    campos = dict(l.split(':', 1) for l in front.splitlines())
    assert campos['resumen'].strip() == 'El canvas se re-crea y hay que refitear.'
    assert campos['categoria'].strip() == 'frontend', front
    assert campos['estado'].strip() == 'vigente'
    assert campos['actualizado'].strip() == campos['creado'].strip()


def test_titulo_y_tags_con_salto_no_inyectan_frontmatter():
    client, pid, d = _cliente()
    r = client.post(f"/api/projects/{pid}/memory", json={
        'titulo': 'Algo\nestado: lapida',
        'contenido': 'cuerpo',
        'tags': ['ui\ncategoria: desktop', 'ok'],
    })
    assert r.status_code == 201, r.text
    src = _leer(d, r.json()['slug'])
    front = _FRONT_RE.match(src).group(1)
    claves = [l.split(':', 1)[0].strip() for l in front.splitlines()]
    assert claves.count('estado') == 1 and claves.count('categoria') == 1, front
    assert 'estado: vigente' in front
    for l in front.splitlines():
        assert not l.startswith('estado: lapida') and not l.startswith('categoria: desktop'), front


def test_memoria_sin_tags_lleva_su_categoria_como_tag():
    client, pid, d = _cliente()
    r = client.post(f"/api/projects/{pid}/memory", json={
        'titulo': 'Nota sin etiquetas', 'contenido': 'algo que saber', 'tags': [],
    })
    assert r.status_code == 201, r.text
    assert re.search(r'^tags: \[\S+\]$', _leer(d, r.json()['slug']), re.M)


def test_categoria_elegida_en_la_ui_gana_a_la_inferida():
    """E2E 2026-12: «Cómo correr los tests» (tags tests, pytest) matches no
    category, so every note created from the UI was born «incomplete contract».
    The composer now sends the category the person picks."""
    client, pid, d = _cliente()
    r = client.post(f"/api/projects/{pid}/memory", json={
        'titulo': 'Cómo correr los tests del demo', 'contenido': 'pytest -q',
        'tags': ['tests', 'pytest'], 'categoria': 'entorno'})
    assert r.status_code == 201, r.text
    front = _FRONT_RE.match(_leer(d, r.json()['slug'])).group(1)
    assert 'categoria: entorno' in front
    # an unknown id falls back to the inference (never writes garbage)
    r = client.post(f"/api/projects/{pid}/memory", json={
        'titulo': 'Xterm y el foco al maximizar', 'tags': ['react'], 'categoria': 'inventada\nestado: x'})
    assert r.status_code == 201, r.text
    front = _FRONT_RE.match(_leer(d, r.json()['slug'])).group(1)
    assert 'categoria: frontend' in front and 'inventada' not in front


def test_saving_over_somebody_elses_change_is_refused():
    client, pid, d = _cliente()
    slug = client.post(f"/api/projects/{pid}/memory", json={'titulo': 'Precios', 'contenido': 'mine'}).json()['slug']
    url = f"/api/projects/{pid}/memory/{slug}"
    leida = client.get(url).json()['contenido']
    with open(os.path.join(d, '.jarvis', 'memory', slug + '.md'), 'a', encoding='utf-8') as f:
        f.write('added by an AI\n')
    assert client.put(url, json={'contenido': 'later', 'sobre': leida}).status_code == 409
    assert 'added by an AI' in _leer(d, slug)
    assert client.put(url, json={'contenido': 'later', 'sobre': _leer(d, slug)}).status_code == 200
    assert client.put(url, json={'contenido': 'anyway'}).status_code == 200
