"""«Nuevo proyecto» desde un link git: `POST /api/projects/clonar` + core/git_clonar.

Cubre el parseo del link (qué se acepta y qué NO: rutas locales, file://, ext::,
credenciales, '..'), la clasificación del fallo de `git clone` en un motivo, la
limpieza de la carpeta a medio crear, y el endpoint de punta a punta: 201 +
registrado, segunda vez devuelve el MISMO proyecto (sin duplicar), carpeta
ajena → 409, link inválido → 400, fallo → status + `X-Jarvis-Motivo`.

La red nunca se toca: un clon real de un repo local lo rechaza la propia
validación del link, así que el endpoint se prueba con `git_clonar.clonar`
reemplazado por uno que crea la carpeta con `git init` + origin. La DB la aísla
conftest (`_db_aislada`); el HOME se repunta a tmp para que `~/projects` caiga
en una carpeta del test.
"""
import os
import shutil
import subprocess
import sys

import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..')))

from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.core import git_clonar
from plotspace.core.database import get_db
from plotspace.routers import projects

_HAY_GIT = shutil.which('git') is not None
requiere_git = pytest.mark.skipif(not _HAY_GIT, reason='git no instalado')


# ── repo_de_url / url_clonable ────────────────────────────────────────────────

@pytest.mark.parametrize('url,repo,clonable', [
    ('https://github.com/owner/repo', 'repo', 'https://github.com/owner/repo'),
    ('https://github.com/owner/repo.git', 'repo', 'https://github.com/owner/repo.git'),
    ('https://github.com/owner/repo/', 'repo', 'https://github.com/owner/repo'),
    ('  https://github.com/owner/repo  ', 'repo', 'https://github.com/owner/repo'),
    ('https://www.github.com/owner/repo', 'repo', 'https://github.com/owner/repo'),
    # Link copiado navegando: la cola /tree/... /blob/... no es el repo.
    ('https://github.com/a/b/tree/main/src', 'b', 'https://github.com/a/b'),
    ('https://github.com/a/b/blob/main/README.md#L10', 'b', 'https://github.com/a/b'),
    ('https://github.com/a/b?tab=readme-ov-file', 'b', 'https://github.com/a/b'),
    ('github.com/owner/repo', 'repo', 'https://github.com/owner/repo'),
    ('git@github.com:owner/api.clima.git', 'api.clima', 'git@github.com:owner/api.clima.git'),
    ('https://gitlab.com/grupo/proyecto', 'proyecto', 'https://gitlab.com/grupo/proyecto'),
    ('https://gitlab.com/grupo/sub/proyecto/-/tree/main', 'proyecto', 'https://gitlab.com/grupo/sub/proyecto'),
    ('gitlab.com/grupo/proyecto', 'proyecto', 'https://gitlab.com/grupo/proyecto'),
    ('https://codeberg.org/o/r/src/branch/main', 'r', 'https://codeberg.org/o/r'),
    ('https://git.empresa.com:8443/equipo/app.git', 'app', 'https://git.empresa.com:8443/equipo/app.git'),
])
def test_link_valido(url, repo, clonable):
    assert git_clonar.repo_de_url(url) == repo
    assert git_clonar.url_clonable(url) == clonable


@pytest.mark.parametrize('url', [
    None, '', '   ', 'hola', 'github', 'repo.git',
    'https://github.com/usuario',            # perfil, no repo
    'https://github.com/',
    'https://github.com/../x', 'https://github.com/a/..', 'https://github.com/a/.git',
    '/home/user/repo', '~/repo/x', './a/b', '../a/b', 'C:\\repos\\x',
    'file:///tmp/a/b', 'ext::sh -c touch% /tmp/pwned', 'ssh://git@github.com/a/b',
    'http://github.com/a/b',                 # solo https
    'https://user:token@github.com/a/b',     # el token quedaría en .git/config
    'https://github.com/a b/c', 'https://github.com/a/b c',
    '-uhttps://github.com/a/b', '--upload-pack=x',
    'git@-oProxyCommand=x:a/b', 'git@github.com:/a/b',
    'mi.app/src/x',                          # ruta relativa con punto: no es un host git
    'https://github.com/a/b%20c',
])
def test_link_invalido(url):
    assert git_clonar.repo_de_url(url) is None
    assert git_clonar.url_clonable(url) is None


def test_misma_repo():
    assert git_clonar.misma_repo('git@github.com:A/B.git', 'https://www.github.com/a/b')
    assert git_clonar.misma_repo('https://u:t@github.com/a/b.git', 'https://github.com/a/b')
    assert git_clonar.misma_repo('ssh://git@github.com:22/a/b', 'https://github.com/a/b')
    assert not git_clonar.misma_repo('https://github.com/a/c', 'https://github.com/a/b')
    assert not git_clonar.misma_repo('https://gitlab.com/a/b', 'https://github.com/a/b')
    assert not git_clonar.misma_repo('/home/user/b', 'https://github.com/a/b')
    assert not git_clonar.misma_repo(None, 'https://github.com/a/b')


# ── clonar: clasificación, entorno, limpieza ──────────────────────────────────

@pytest.mark.parametrize('stderr,motivo', [
    ("remote: Repository not found.\nfatal: repository 'https://github.com/a/b/' not found",
     'privado_o_no_existe'),
    ("fatal: Authentication failed for 'https://github.com/a/b/'", 'privado_o_no_existe'),
    ("fatal: could not read Username for 'https://github.com': terminal prompts disabled",
     'privado_o_no_existe'),
    ("git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.",
     'privado_o_no_existe'),
    # Un 403 también dice "unable to access": acceso gana a red.
    ("fatal: unable to access 'https://x.com/a/b/': The requested URL returned error: 403",
     'privado_o_no_existe'),
    ("fatal: unable to access 'https://github.com/a/b/': Could not resolve host: github.com", 'red'),
    ("ssh: connect to host github.com port 22: Connection timed out\nfatal: Could not read from remote repository.",
     'red'),
    ("ssh: Could not resolve hostname github.com: Temporary failure in name resolution", 'red'),
    ("fatal: unable to access 'https://github.com/a/b/': Failed to connect to github.com port 443", 'red'),
    ("fatal: write error: No space left on device", 'error'),
    ('', 'error'),
])
def test_clasificar_error(stderr, motivo):
    assert git_clonar.clasificar_error(stderr) == motivo


def _run_falso(monkeypatch, *, returncode=0, stderr='', crea=True, excepcion=None):
    """Reemplaza subprocess.run (el de git_clonar) por uno que registra la
    llamada, opcionalmente crea la carpeta destino (como haría git a medio
    clonar) y devuelve el resultado pedido o lanza `excepcion`."""
    llamadas = []

    def falso(cmd, **kw):
        llamadas.append((cmd, kw))
        if crea:
            destino = cmd[-1]
            os.makedirs(destino, exist_ok=True)
            with open(os.path.join(destino, 'basura.pack'), 'w') as f:
                f.write('a medio bajar')
        if excepcion is not None:
            raise excepcion
        return subprocess.CompletedProcess(cmd, returncode, stdout='', stderr=stderr)

    monkeypatch.setattr(git_clonar.subprocess, 'run', falso)
    return llamadas


def test_clonar_comando_y_entorno_sin_prompts(monkeypatch, tmp_path):
    destino = str(tmp_path / 'repo')
    llamadas = _run_falso(monkeypatch)
    ok, motivo, _ = git_clonar.clonar('https://github.com/a/repo/tree/main', destino, timeout=7)
    assert (ok, motivo) == (True, None)
    cmd, kw = llamadas[0]
    # `--` antes de la URL (nada se interpreta como opción) y la URL normalizada.
    assert cmd[0] == 'git' and 'clone' in cmd
    assert cmd[-3:] == ['--', 'https://github.com/a/repo', destino]
    env = kw['env']
    assert env['GIT_TERMINAL_PROMPT'] == '0'
    assert env['GIT_ASKPASS'] == ''
    assert 'SSH_ASKPASS' not in env
    assert env['GIT_ALLOW_PROTOCOL'] == 'https:ssh'
    assert env['LC_ALL'] == 'C'
    assert kw['timeout'] == 7
    assert kw['stdin'] == subprocess.DEVNULL
    assert kw['start_new_session'] is True
    assert os.path.isdir(destino)                   # éxito: la carpeta queda


def test_clonar_fallido_borra_la_carpeta_a_medio_crear(monkeypatch, tmp_path):
    destino = str(tmp_path / 'repo')
    _run_falso(monkeypatch, returncode=128,
               stderr="remote: Repository not found.\nfatal: repository 'https://github.com/a/repo/' not found")
    ok, motivo, detalle = git_clonar.clonar('https://github.com/a/repo', destino)
    assert (ok, motivo) == (False, 'privado_o_no_existe')
    assert 'not found' in detalle
    assert not os.path.exists(destino)


def test_clonar_fallido_no_borra_una_carpeta_que_ya_existia(monkeypatch, tmp_path):
    destino = tmp_path / 'repo'
    destino.mkdir()                                  # vacía, de antes del clon
    _run_falso(monkeypatch, returncode=128, stderr='fatal: unable to access: Could not resolve host: x')
    ok, motivo, _ = git_clonar.clonar('https://github.com/a/repo', str(destino))
    assert (ok, motivo) == (False, 'red')
    assert destino.is_dir()


def test_clonar_timeout_limpia(monkeypatch, tmp_path):
    destino = str(tmp_path / 'repo')
    _run_falso(monkeypatch, excepcion=subprocess.TimeoutExpired(['git'], 5, stderr=b'Receiving objects: 3%'))
    ok, motivo, detalle = git_clonar.clonar('https://github.com/a/repo', destino, timeout=5)
    assert (ok, motivo) == (False, 'timeout')
    assert 'Receiving' in detalle
    assert not os.path.exists(destino)


def test_clonar_sin_git(monkeypatch, tmp_path):
    _run_falso(monkeypatch, crea=False, excepcion=FileNotFoundError('git'))
    ok, motivo, _ = git_clonar.clonar('https://github.com/a/repo', str(tmp_path / 'repo'))
    assert (ok, motivo) == (False, 'git_no_instalado')


def test_clonar_rechaza_url_local_sin_llamar_a_git(monkeypatch, tmp_path):
    llamadas = _run_falso(monkeypatch)
    for url in (str(tmp_path / 'bare.git'), 'file://' + str(tmp_path / 'a' / 'b')):
        assert git_clonar.clonar(url, str(tmp_path / 'x')) == (False, 'url_invalida', '')
    assert llamadas == []


@requiere_git
def test_origin_de(tmp_path):
    repo = tmp_path / 'r'
    subprocess.run(['git', 'init', '-q', str(repo)], check=True)
    assert git_clonar.origin_de(str(repo)) is None                 # sin origin
    subprocess.run(['git', '-C', str(repo), 'remote', 'add', 'origin',
                    'git@github.com:a/r.git'], check=True)
    assert git_clonar.origin_de(str(repo)) == 'git@github.com:a/r.git'
    # Subcarpeta SIN .git propio: no se lee el origin del repo padre.
    (repo / 'sub').mkdir()
    assert git_clonar.origin_de(str(repo / 'sub')) is None


# ── Endpoint POST /api/projects/clonar ────────────────────────────────────────

@pytest.fixture
def entorno(tmp_path, monkeypatch):
    """HOME en tmp (→ base default = <home>/projects) + cliente con SOLO el router
    de projects. Devuelve (client, home)."""
    home = tmp_path / 'home'
    home.mkdir()
    monkeypatch.setenv('HOME', str(home))
    app = FastAPI()
    app.include_router(projects.router)
    return TestClient(app), home


def _clon_falso(monkeypatch, llamadas):
    """`git_clonar.clonar` de mentira: crea la carpeta como un clon real
    (git init + origin = la URL) sin tocar la red."""
    def falso(url, destino, timeout=git_clonar.TIMEOUT_CLONE_S):
        llamadas.append((url, destino))
        subprocess.run(['git', 'init', '-q', destino], check=True)
        subprocess.run(['git', '-C', destino, 'remote', 'add', 'origin', url], check=True)
        return True, None, ''
    monkeypatch.setattr(git_clonar, 'clonar', falso)


def _filas_proyectos():
    conn = get_db()
    try:
        return [dict(r) for r in conn.execute('SELECT id, nombre, ruta FROM projects').fetchall()]
    finally:
        conn.close()


@requiere_git
def test_clona_y_registra_201(entorno, monkeypatch):
    client, home = entorno
    llamadas = []
    _clon_falso(monkeypatch, llamadas)

    r = client.post('/api/projects/clonar', json={'url': 'https://github.com/owner/mi-app/tree/main'})
    assert r.status_code == 201, r.text
    body = r.json()
    destino = os.path.join(str(home), 'projects', 'mi-app')
    assert body['nombre'] == 'mi-app'
    assert body['ruta'] == destino
    assert body['terminales_activas'] == 0
    assert llamadas == [('https://github.com/owner/mi-app', destino)]
    assert os.path.isdir(os.path.join(destino, '.git'))
    assert [(f['nombre'], f['ruta']) for f in _filas_proyectos()] == [('mi-app', destino)]


@requiere_git
def test_segunda_vez_devuelve_el_mismo_proyecto(entorno, monkeypatch):
    client, _ = entorno
    llamadas = []
    _clon_falso(monkeypatch, llamadas)

    r1 = client.post('/api/projects/clonar', json={'url': 'https://github.com/owner/mi-app'})
    assert r1.status_code == 201, r1.text
    # Mismo repo en otra forma (ssh + .git): mismo destino, mismo proyecto.
    for url in ('https://github.com/owner/mi-app', 'git@github.com:owner/mi-app.git'):
        r = client.post('/api/projects/clonar', json={'url': url})
        assert r.status_code == 200, r.text
        assert r.json()['id'] == r1.json()['id']
    assert len(llamadas) == 1                        # git clone corrió una sola vez
    assert len(_filas_proyectos()) == 1              # sin duplicados


@requiere_git
def test_carpeta_que_ya_es_clon_del_repo_se_registra_sin_clonar(entorno, monkeypatch):
    client, home = entorno
    llamadas = []
    _clon_falso(monkeypatch, llamadas)
    destino = home / 'projects' / 'mi-app'
    subprocess.run(['git', 'init', '-q', str(destino)], check=True)
    subprocess.run(['git', '-C', str(destino), 'remote', 'add', 'origin',
                    'git@github.com:owner/mi-app.git'], check=True)

    r = client.post('/api/projects/clonar', json={'url': 'https://github.com/owner/mi-app'})
    assert r.status_code == 201, r.text
    assert r.json()['ruta'] == str(destino)
    assert llamadas == []
    assert len(_filas_proyectos()) == 1


@requiere_git
def test_carpeta_clon_de_otro_repo_409(entorno, monkeypatch):
    client, home = entorno
    llamadas = []
    _clon_falso(monkeypatch, llamadas)
    destino = home / 'projects' / 'mi-app'
    subprocess.run(['git', 'init', '-q', str(destino)], check=True)
    subprocess.run(['git', '-C', str(destino), 'remote', 'add', 'origin',
                    'https://github.com/otro/mi-app'], check=True)

    r = client.post('/api/projects/clonar', json={'url': 'https://github.com/owner/mi-app'})
    assert r.status_code == 409
    assert r.headers['x-jarvis-motivo'] == 'ya_existe'
    assert llamadas == [] and _filas_proyectos() == []


def test_carpeta_existente_que_no_es_repo_409(entorno, monkeypatch):
    client, home = entorno
    llamadas = []
    _clon_falso(monkeypatch, llamadas)
    destino = home / 'projects' / 'mi-app'
    destino.mkdir(parents=True)
    (destino / 'notas.txt').write_text('mío, no tocar')

    r = client.post('/api/projects/clonar', json={'url': 'https://github.com/owner/mi-app'})
    assert r.status_code == 409
    assert r.headers['x-jarvis-motivo'] == 'ya_existe'
    assert 'mi-app' in r.json()['detail']
    assert llamadas == [] and _filas_proyectos() == []
    assert (destino / 'notas.txt').read_text() == 'mío, no tocar'


@pytest.mark.parametrize('url', ['', 'hola', 'https://github.com/usuario',
                                 'file:///etc/a/b', '/home/user/repo', 'https://github.com/../x'])
def test_url_invalida_400(entorno, monkeypatch, url):
    client, home = entorno
    llamadas = []
    _clon_falso(monkeypatch, llamadas)
    r = client.post('/api/projects/clonar', json={'url': url})
    assert r.status_code == 400
    assert r.headers['x-jarvis-motivo'] == 'url_invalida'
    assert r.json()['detail']
    assert llamadas == []
    assert not (home / 'projects').exists()          # ni la base se creó


def test_url_invalida_mensaje_en_ingles(entorno, monkeypatch):
    from plotspace.core import idioma_ui
    monkeypatch.setattr(idioma_ui, '_actual', 'en')
    client, _ = entorno
    r = client.post('/api/projects/clonar', json={'url': 'hola'})
    assert r.status_code == 400
    assert "doesn't look like a git repository" in r.json()['detail']


@pytest.mark.parametrize('motivo,status', [
    ('privado_o_no_existe', 404), ('red', 502), ('timeout', 504),
    ('git_no_instalado', 500), ('error', 500),
])
def test_fallo_del_clon_status_y_motivo(entorno, monkeypatch, motivo, status):
    client, _ = entorno
    monkeypatch.setattr(git_clonar, 'clonar',
                        lambda url, destino, timeout=0: (False, motivo, 'fatal: algo salió mal'))
    r = client.post('/api/projects/clonar', json={'url': 'https://github.com/owner/mi-app'})
    assert r.status_code == status
    assert r.headers['x-jarvis-motivo'] == motivo
    assert r.json()['detail']
    assert _filas_proyectos() == []


def test_fallo_real_borra_la_carpeta_parcial(entorno, monkeypatch):
    """De punta a punta con el `clonar` real: git (falso) deja basura y falla →
    404 + motivo, la carpeta del repo desaparece y la base queda."""
    client, home = entorno
    _run_falso(monkeypatch, returncode=128,
               stderr="remote: Repository not found.\nfatal: repository 'https://github.com/owner/privado/' not found")
    r = client.post('/api/projects/clonar', json={'url': 'https://github.com/owner/privado'})
    assert r.status_code == 404
    assert r.headers['x-jarvis-motivo'] == 'privado_o_no_existe'
    assert not (home / 'projects' / 'privado').exists()
    assert (home / 'projects').is_dir()
    assert _filas_proyectos() == []


@requiere_git
def test_base_propia_dentro_del_home(entorno, monkeypatch):
    client, home = entorno
    llamadas = []
    _clon_falso(monkeypatch, llamadas)
    r = client.post('/api/projects/clonar',
                    json={'url': 'git@github.com:owner/api.clima.git', 'base': '~/code/clientes'})
    assert r.status_code == 201, r.text
    destino = os.path.join(str(home), 'code', 'clientes', 'api.clima')
    assert r.json()['ruta'] == destino
    assert llamadas == [('git@github.com:owner/api.clima.git', destino)]


@pytest.mark.parametrize('base', ['/etc', '/opt/repos', '~/../otro'])
def test_base_fuera_del_home_400(entorno, monkeypatch, base):
    client, _ = entorno
    llamadas = []
    _clon_falso(monkeypatch, llamadas)
    r = client.post('/api/projects/clonar', json={'url': 'https://github.com/owner/mi-app', 'base': base})
    assert r.status_code == 400
    assert r.headers['x-jarvis-motivo'] == 'base_invalida'
    assert llamadas == []


def test_destino_dentro_de_jarvis_400(entorno, monkeypatch):
    """Clonar adentro del propio repo de Jarvis = ruta protegida, aunque el
    HOME lo contenga."""
    client, _ = entorno
    monkeypatch.setenv('HOME', os.path.dirname(projects._REPO_ROOT))
    llamadas = []
    _clon_falso(monkeypatch, llamadas)
    r = client.post('/api/projects/clonar',
                    json={'url': 'https://github.com/owner/mi-app', 'base': projects._REPO_ROOT})
    assert r.status_code == 400
    assert r.headers['x-jarvis-motivo'] == 'base_invalida'
    assert llamadas == []


# ── POST /api/projects sigue igual tras el refactor a _insertar_proyecto ─────

def test_crear_proyecto_sigue_funcionando(entorno, tmp_path):
    client, _ = entorno
    ruta = tmp_path / 'nuevo'
    r = client.post('/api/projects', json={'nombre': ' Nuevo ', 'ruta': str(ruta)})
    assert r.status_code == 201, r.text
    assert r.json()['nombre'] == 'Nuevo' and r.json()['ruta'] == str(ruta)
    assert ruta.is_dir()
    assert projects._proyecto_por_ruta(str(ruta) + '/')['id'] == r.json()['id']


@pytest.mark.parametrize('nombre,ruta', [('', '/x/y'), ('x', ''), ('x', '   '), ('x', '/etc')])
def test_crear_proyecto_rechaza(entorno, nombre, ruta):
    client, _ = entorno
    r = client.post('/api/projects', json={'nombre': nombre, 'ruta': ruta})
    assert r.status_code == 400
    assert _filas_proyectos() == []
