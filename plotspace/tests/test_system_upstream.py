"""The updater for PUBLIC installs (routers/system.py).

Before: `hay_update` lit only when the local HEAD moved, nothing ever ran
`git fetch`, so a stranger who installed from the README stayed on that commit
forever; and every restart wrote VERSION into their clone (a dirty tree that
broke `git pull`).

Now:
  · revisar_upstream(): `git fetch` of the tracked upstream (timeout, never
    interactive) and how many commits it is ahead, with their subjects;
  · /version carries it as `upstream` (no network on that GET);
  · POST /api/system/upstream/aplicar: refuses on local changes or when it
    can't fast-forward (touching nothing), else `merge --ff-only` + the same
    canary; a canary failure rolls the fast-forward back;
  · VERSION is written by /restart ONLY on the owner's box (AUTO_PUSH=on).
"""
import os
import subprocess

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.routers import system


def _g(cwd, *args):
    r = subprocess.run(['git', '-C', str(cwd), '-c', 'user.name=t', '-c', 'user.email=t@t',
                        '-c', 'init.defaultBranch=main', *args],
                       capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return r.stdout


@pytest.fixture
def clon(tmp_path, monkeypatch):
    """upstream (bare) ← publicador; clone = the public install."""
    monkeypatch.setenv('GIT_CEILING_DIRECTORIES', str(tmp_path))
    bare = tmp_path / 'upstream.git'
    _g(tmp_path, 'init', '-q', '--bare', str(bare))
    pub = tmp_path / 'pub'
    _g(tmp_path, 'clone', '-q', str(bare), str(pub))
    (pub / 'VERSION').write_text('1.7.2\n')
    (pub / 'app.py').write_text('x = 1\n')
    _g(pub, 'add', '.')
    _g(pub, 'commit', '-q', '-m', 'feat: primera')
    _g(pub, 'push', '-q', 'origin', 'HEAD:main')
    inst = tmp_path / 'inst'
    _g(tmp_path, 'clone', '-q', '--depth', '1', 'file://' + str(bare), str(inst))
    monkeypatch.setattr(system, '_REPO_ROOT', str(inst))
    head = _g(inst, 'rev-parse', 'HEAD').strip()      # «booted» on the installed commit
    monkeypatch.setattr(system, '_FIRMA_BOOT', (head, 'x'))
    monkeypatch.setattr(system, '_COMMIT_BOOT', head)
    monkeypatch.setattr(system, '_FIRMA_BOOT_LISTA', True)
    monkeypatch.setattr(system, '_upstream', dict(system._UPSTREAM_VACIO))
    monkeypatch.delenv('JARVIS_UPSTREAM_CHECK', raising=False)
    return {'bare': bare, 'pub': pub, 'inst': inst}


def _publicar(c, subject='feat(ui): algo nuevo', archivo='app.py', texto='x = 2\n', version=None):
    (c['pub'] / archivo).write_text(texto)
    if version:
        (c['pub'] / 'VERSION').write_text(version + '\n')
    _g(c['pub'], 'add', '.')
    _g(c['pub'], 'commit', '-q', '-m', subject)
    _g(c['pub'], 'push', '-q', 'origin', 'HEAD:main')


def _client():
    app = FastAPI()
    app.include_router(system.router)
    return TestClient(app)


def test_al_dia_sin_commits_nuevos(clon):
    u = system.revisar_upstream()
    assert u['detras'] == 0 and u['rama'] == 'origin/main' and not u['error']


def test_detecta_commits_del_upstream_con_novedades(clon):
    _publicar(clon, 'feat(ui): la barra nueva', version='1.7.3')
    _publicar(clon, 'fix: el login', archivo='b.py', texto='y\n')
    u = system.revisar_upstream()
    assert u['detras'] == 2
    assert u['disponible'] == '1.7.3'
    textos = [it for g in u['novedades'] for it in g['items']]
    assert 'La barra nueva' in textos and 'El login' in textos


def test_version_lleva_el_upstream_sin_tocar_la_red(clon, monkeypatch):
    _publicar(clon)
    system.revisar_upstream()
    monkeypatch.setattr(system, '_git_red', lambda *a, **k: (_ for _ in ()).throw(AssertionError('red en GET')))
    system.invalidar_cache_git()
    d = _client().get('/api/system/version').json()
    assert d['upstream']['detras'] == 1
    assert d['hay_update'] is False         # local HEAD didn't move


def test_sin_red_no_explota_y_lo_dice(clon, monkeypatch):
    _g(clon['inst'], 'remote', 'set-url', 'origin', 'file:///no/existe.git')
    u = system.revisar_upstream()
    assert u['error']
    assert u['detras'] == 0


def test_check_apagado_por_env(clon, monkeypatch):
    monkeypatch.setenv('JARVIS_UPSTREAM_CHECK', 'off')
    _publicar(clon)
    u = system.revisar_upstream()
    assert u['detras'] == 0 and u['error'] == 'apagado'


def test_aplicar_hace_fast_forward_y_reinicia(clon, monkeypatch):
    _publicar(clon, version='1.7.3')
    system.revisar_upstream()
    reinicios = []
    monkeypatch.setattr(system, '_canary_import', lambda modulo='plotspace.main': (True, ''))
    monkeypatch.setattr(system, 'reiniciar_servidor', lambda: reinicios.append(1))
    r = _client().post('/api/system/upstream/aplicar')
    assert r.status_code == 200, r.text
    assert r.json()['ok'] is True and r.json()['version'] == '1.7.3'
    assert (clon['inst'] / 'app.py').read_text() == 'x = 2\n'
    assert reinicios == [1]
    assert _g(clon['inst'], 'status', '--porcelain') == ''


def test_aplicar_con_cambios_locales_no_toca_nada(clon, monkeypatch):
    _publicar(clon)
    system.revisar_upstream()
    (clon['inst'] / 'app.py').write_text('x = local\n')
    head = _g(clon['inst'], 'rev-parse', 'HEAD')
    monkeypatch.setattr(system, 'reiniciar_servidor', lambda: (_ for _ in ()).throw(AssertionError('no')))
    r = _client().post('/api/system/upstream/aplicar')
    assert r.status_code == 409
    d = r.json()
    assert d['ok'] is False and d['codigo'] == 'cambios_locales'
    assert 'app.py' in d['error']
    assert _g(clon['inst'], 'rev-parse', 'HEAD') == head
    assert (clon['inst'] / 'app.py').read_text() == 'x = local\n'


def test_aplicar_sin_fast_forward_no_toca_nada(clon, monkeypatch):
    _publicar(clon)
    (clon['inst'] / 'mio.txt').write_text('commit local\n')
    _g(clon['inst'], 'add', 'mio.txt')
    _g(clon['inst'], 'commit', '-q', '-m', 'local')
    head = _g(clon['inst'], 'rev-parse', 'HEAD')
    monkeypatch.setattr(system, 'reiniciar_servidor', lambda: (_ for _ in ()).throw(AssertionError('no')))
    r = _client().post('/api/system/upstream/aplicar')
    assert r.status_code == 409
    assert r.json()['codigo'] == 'no_ff'
    assert _g(clon['inst'], 'rev-parse', 'HEAD') == head


def test_aplicar_canary_roto_vuelve_atras(clon, monkeypatch):
    _publicar(clon)
    head = _g(clon['inst'], 'rev-parse', 'HEAD')
    monkeypatch.setattr(system, '_canary_import',
                        lambda modulo='plotspace.main': (False, 'SyntaxError: boom'))
    monkeypatch.setattr(system, 'reiniciar_servidor', lambda: (_ for _ in ()).throw(AssertionError('no')))
    r = _client().post('/api/system/upstream/aplicar')
    assert r.status_code == 409
    d = r.json()
    assert d['codigo'] == 'canary' and 'SyntaxError' in d['detalle']
    assert _g(clon['inst'], 'rev-parse', 'HEAD') == head, 'the fast-forward is rolled back'
    assert (clon['inst'] / 'app.py').read_text() == 'x = 1\n'


def test_revisar_endpoint_es_post(clon):
    c = _client()
    assert c.get('/api/system/upstream/revisar').status_code == 405
    _publicar(clon)
    assert c.post('/api/system/upstream/revisar').json()['detras'] == 1


# ─── VERSION: written only on the owner's box ────────────────────────────────

def _restart_mockeado(monkeypatch, tmp_path):
    vf = tmp_path / 'VERSION'
    vf.write_text('1.5.0\n')
    monkeypatch.setattr(system, '_canary_import', lambda modulo='plotspace.main': (True, ''))
    monkeypatch.setattr(system, '_estado_git', lambda: (True, 'x', []))
    monkeypatch.setattr(system, '_commits_con_archivos', lambda: [{'subject': 'feat: x', 'files': []}])
    monkeypatch.setattr(system, '_VERSION_BOOT', '1.5.0')
    monkeypatch.setattr(system, '_VERSION_PATH', str(vf))
    monkeypatch.setattr(system, 'reiniciar_servidor', lambda: None)
    return vf


def test_restart_en_clon_publico_no_ensucia_version(monkeypatch, tmp_path):
    monkeypatch.delenv('AUTO_PUSH', raising=False)
    vf = _restart_mockeado(monkeypatch, tmp_path)
    d = _client().post('/api/system/restart').json()
    assert d['ok'] is True and d['version'] == '1.5.0'
    assert vf.read_text() == '1.5.0\n'


def test_restart_en_la_maquina_del_duenio_bumpea(monkeypatch, tmp_path):
    monkeypatch.setenv('AUTO_PUSH', 'on')
    vf = _restart_mockeado(monkeypatch, tmp_path)
    d = _client().post('/api/system/restart').json()
    assert d['version'] == '1.5.01'
    assert vf.read_text().strip() == '1.5.01'
