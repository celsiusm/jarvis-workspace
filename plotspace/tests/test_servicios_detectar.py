"""«Ejecutar»: which commands a project offers and in which order (disk only)."""
import json
import os

import pytest

from plotspace.core import servicios_detectar as d


@pytest.fixture
def proy(tmp_path):
    d._cache.clear()

    def escribir(**archivos):
        for rel, texto in archivos.items():
            f = tmp_path / rel.replace('__', '/').replace('·', '.')
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text(texto if isinstance(texto, str) else json.dumps(texto))
        d._cache.clear()
        return [(c['carpeta'], c['comando']) for c in d.detectar(str(tmp_path))]
    escribir.raiz = tmp_path
    return escribir


def test_package_scripts_only_what_runs_dev_first(proy):
    pkg = {'scripts': {'build': 'vite build', 'test': 'vitest', 'lint': 'eslint', 'start': 'node .',
                       'dev': 'vite', 'storybook': 'sb dev', 'test:dev': 'x', 'db:start': 'x', 'predev': 'x'}}
    assert proy(**{'package·json': pkg}) == [('', 'npm run dev'), ('', 'npm start'), ('', 'npm run storybook')]


@pytest.mark.parametrize('lock,esperado', [
    ('pnpm-lock.yaml', 'pnpm dev'), ('yarn.lock', 'yarn dev'), ('bun.lock', 'bun run dev'),
    ('package-lock.json', 'npm run dev')])
def test_the_lockfile_decides_the_package_manager(proy, lock, esperado):
    (proy.raiz / lock).write_text('')
    assert proy(**{'package·json': {'scripts': {'dev': 'vite'}}}) == [('', esperado)]


def test_first_run_installs_when_there_are_deps_and_no_node_modules(proy):
    pkg = {'scripts': {'dev': 'vite'}, 'devDependencies': {'vite': '5'}}
    assert proy(**{'package·json': pkg}) == [('', 'npm install && npm run dev')]
    (proy.raiz / 'node_modules').mkdir()
    assert proy() == [('', 'npm run dev')]


def test_monorepo_root_first_then_folders_with_the_roots_lockfile(proy):
    (proy.raiz / 'pnpm-lock.yaml').write_text('')
    (proy.raiz / 'node_modules' / 'vite').mkdir(parents=True)
    (proy.raiz / 'node_modules' / 'vite' / 'package.json').write_text('{"scripts":{"dev":"no"}}')
    got = proy(**{'package·json': {'scripts': {'dev': 'turbo dev'}},
                  'apps__web__package·json': {'scripts': {'dev': 'next dev'}},
                  'api__main·py': 'from fastapi import FastAPI\napp = FastAPI()\n'})
    assert got == [('', 'pnpm dev'), ('apps/web', 'pnpm dev'), ('api', 'python3 -m uvicorn main:app --reload')]


def test_python_frameworks_and_the_projects_own_interpreter(proy):
    assert proy(**{'app·py': 'app = Flask(__name__)\n'}) == [('', 'python3 -m flask --app app run --debug')]
    (proy.raiz / 'app.py').unlink()
    (proy.raiz / '.venv' / 'bin').mkdir(parents=True)
    (proy.raiz / '.venv' / 'bin' / 'python').write_text('')
    assert proy(**{'app__main·py': 'api: FastAPI = FastAPI(\n  title="x")\n', 'requirements·txt': 'fastapi'}) \
        == [('', '.venv/bin/python -m uvicorn app.main:api --reload')]
    # an api/ folder without its own venv uses the project's
    assert ('api', '../.venv/bin/python -m uvicorn main:app --reload') in proy(
        **{'api__main·py': 'app = FastAPI()\n'})
    assert proy(**{'manage·py': ''})[0] == ('', '.venv/bin/python manage.py runserver')


def test_make_procfile_compose_cargo_go(proy):
    got = proy(**{'Makefile': 'VAR := 1\n.PHONY: dev\nbuild:\n\tx\ndev: deps\n\ty\n',
                  'Procfile': 'web: gunicorn app:app -b 0.0.0.0:$PORT\nrelease: migrate\n',
                  'compose·yml': 'services: {}', 'Cargo·toml': '', 'src__main·rs': 'fn main(){}',
                  'go·mod': 'module x', 'cmd__api__main·go': 'package main'})
    assert got == [('', 'export PORT=5000 && gunicorn app:app -b 0.0.0.0:$PORT'), ('', 'make dev'),
                   ('', 'docker compose up'), ('', 'cargo run'), ('', 'go run ./cmd/api')]


def test_a_static_page_only_when_there_is_nothing_else(proy):
    assert [c['clave'] for c in d.detectar(str(proy.raiz))] == []
    proy(**{'index·html': '<h1>hola</h1>'})
    assert [c['clave'] for c in d.detectar(str(proy.raiz))] == ['estatica']
    proy(**{'web__package·json': {'scripts': {'dev': 'vite'}}})
    assert [c['clave'] for c in d.detectar(str(proy.raiz))] == ['dev']


def test_broken_or_hostile_files_are_ignored(proy):
    assert proy(**{'package·json': '{no json'}) == []
    assert proy(**{'package·json': {'scripts': ['dev']}}) == []
    # a script name is quoted, never interpolated raw
    assert proy(**{'package·json': {'scripts': {'dev $(rm x)': 'x', 'dev': {'a': 1}}}}) == [('', "npm run 'dev $(rm x)'")]
    assert d.detectar('/no/existe') == []


def test_cached_until_a_file_changes(proy, monkeypatch):
    proy(**{'package·json': {'scripts': {'dev': 'x'}}})
    monkeypatch.setattr(d, 'TTL_S', 0)
    d.detectar(str(proy.raiz))
    leidos = []
    monkeypatch.setattr(d, 'comandos_de_carpeta', lambda *a: leidos.append(a) or [])
    assert d.detectar(str(proy.raiz)) and not leidos
    os.utime(proy.raiz / 'package.json', (1, 1))
    d.detectar(str(proy.raiz))
    assert leidos


def test_free_port_skips_the_taken_one():
    import socket
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        p = s.getsockname()[1]
        assert d.puerto_libre(p) != p
