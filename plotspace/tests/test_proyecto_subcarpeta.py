"""A project that is a folder of a bigger repository (packages/web of a monorepo), a
linked worktree and a submodule: Jarvis uses the repository that is there, and
«Cambios», «Publicar» and Files speak about the project's folder only."""
import os
import subprocess

import pytest

from plotspace.core import git_estado, gitutil, wip_snapshots
from plotspace.core import git_repo as G
from plotspace.core import protocolo_proyecto as pp
from plotspace.core import provenance
from plotspace.core import publicar as P
from plotspace.routers import projects_files, terminals
from plotspace.tests._publicar import Mundo, git
from plotspace.tests.test_publicar_flujo import Api


@pytest.fixture
def mono(tmp_path, monkeypatch):
    """repo tienda: web/{a.js,b c.txt} (the project) + api/x.py + app.js at the root."""
    provenance.reset()
    m = Mundo(tmp_path, monkeypatch)
    for rel, txt in (('web/a.js', 'uno\ndos\ntres\n'), ('web/b c.txt', 'b\n'), ('api/x.py', 'x = 1\n')):
        m.escribir(rel, txt)
    m.git('add', '.')
    m.git('commit', '-qm', 'feat: web y api')
    m.git('push', '-q')
    m.raiz, m.d = m.d, os.path.join(m.d, 'web')
    gitutil.olvidar_ubicacion()
    return m


def _en(d, rel, txt):
    os.makedirs(os.path.dirname(os.path.join(d, rel)), exist_ok=True)
    with open(os.path.join(d, rel), 'w', encoding='utf-8', newline='') as f:
        f.write(txt)


# ─── Which repository is the project's ───────────────────────────────────────

def test_ubicar(mono, tmp_path):
    assert gitutil.ubicar(mono.raiz) == (mono.raiz, '')
    assert gitutil.ubicar(mono.d) == (os.path.realpath(mono.raiz), 'web/')
    assert gitutil.ubicar(str(tmp_path / 'gh')) is None
    _en(mono.raiz, '.gitignore', 'tmp/\n')
    os.makedirs(os.path.join(mono.raiz, 'tmp', 'prueba'))
    assert gitutil.ubicar(os.path.join(mono.raiz, 'tmp', 'prueba')) is None, 'a folder the repo ignores is not its'


def test_el_repo_del_home_no_es_el_de_los_proyectos(tmp_path, monkeypatch):
    """Some people version their settings with a repository in their home."""
    monkeypatch.setenv('HOME', str(tmp_path))
    git(str(tmp_path), 'init', '-q')
    (tmp_path / 'proyectos' / 'app').mkdir(parents=True)
    assert gitutil.ubicar(str(tmp_path / 'proyectos' / 'app')) is None


def test_abrir_no_crea_repos_ni_commits_donde_ya_hay(mono, tmp_path):
    wt = str(tmp_path / 'wt')
    git(mono.raiz, 'worktree', 'add', '-q', '-b', 'rama', wt)
    git(mono.raiz, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', mono.origin, 'sub')
    sub = os.path.join(mono.raiz, 'sub')
    git(mono.raiz, 'commit', '-qm', 'sub')
    antes = {d: git(d, 'log', '--oneline', '--all') for d in (mono.raiz, sub)}
    for d in (mono.d, wt, sub):
        terminals._preparar_proyecto_sync(d)
        terminals._preparar_proyecto_sync(d)
        nuevos = [l[3:] for l in git(d, 'status', '--porcelain', '-uall', '--', '.').splitlines()]
        assert [os.path.basename(n) for n in nuevos] == ['AGENTS.md'], (d, nuevos)
    assert not os.path.exists(os.path.join(mono.d, '.git'))
    assert {d: git(d, 'log', '--oneline', '--all') for d in antes} == antes


def test_carpeta_sin_repo_git_init_y_ningun_commit(tmp_path, monkeypatch):
    monkeypatch.setenv('HOME', str(tmp_path))
    d = tmp_path / 'nuevo'
    terminals._preparar_proyecto_sync(str(d))
    assert (d / '.git').is_dir() and not G.sha(str(d), 'HEAD')
    assert G.rama_actual(str(d)) == 'main'


def test_lo_que_jarvis_genera_no_aparece_en_el_repo_de_arriba(mono):
    terminals._preparar_proyecto_sync(mono.d)
    assert '/web/.jarvis/jv\n' in open(os.path.join(mono.raiz, '.git', 'info', 'exclude')).read()
    assert git(mono.raiz, 'status', '--porcelain', '-uall').split() == ['??', 'web/AGENTS.md']
    assert pp.exclusiones('app/[id]/')[0] == '/app/\\[id\\]/.jarvis/LIVE.md'


# ─── Cambios ─────────────────────────────────────────────────────────────────

def test_cambios_y_archivos_solo_lo_del_proyecto(mono):
    a = Api(mono)
    _en(mono.raiz, 'api/x.py', 'x = 2\n')
    _en(mono.d, 'a.js', 'uno\nDOS\ntres\n')
    _en(mono.d, 'nueva/ñandú.txt', 'x\n')
    git(mono.raiz, 'mv', 'web/b c.txt', 'web/b d.txt')
    git(mono.raiz, 'mv', 'viejo.txt', 'web/viejo.txt')
    git_estado.invalidar()
    r = a.get('/review')
    filas = {f['path']: (f['estado'], f.get('origen'), f['mas'], f['menos']) for g in r['grupos'] for f in g['archivos']}
    assert filas == {'a.js': ('M', None, 1, 1), 'nueva/ñandú.txt': ('A', None, 1, 0),
                     'b d.txt': ('R', 'b c.txt', 0, 0), 'viejo.txt': ('A', None, 1, 0)}
    assert (r['git'], r['rama'], a.estado()['n']) == (True, 'main', 4)
    d = a.get('/review/diff?path=a.js')['diff']
    assert '+++ b/a.js' in d and '+DOS' in d
    assert '+x' in a.get('/review/diff?path=nueva/ñandú.txt')['diff']
    arbol = projects_files._git_status_map(mono.d)
    assert arbol['git'] and arbol['files']['a.js'] == 'M' and 'api/x.py' not in arbol['files']


def test_un_proyecto_entero_nuevo_en_ese_repo(mono):
    d = os.path.join(mono.raiz, 'apps', 'otra')
    _en(d, 'src/i.js', 'x')
    _en(d, 'README.md', 'x')
    assert sorted(f['path'] for f in git_estado.cambios(d)[1]) == ['README.md', 'src/i.js']


def test_descartar_y_deshacer(mono):
    a = Api(mono)
    _en(mono.raiz, 'api/x.py', 'x = 2\n')
    _en(mono.d, 'a.js', 'cambio\n')
    _en(mono.d, 'nuevo.txt', 'n\n')
    git_estado.invalidar()
    r = a.post('/review/revert', archivos=['a.js', 'nuevo.txt'])
    assert r['ok'], r
    assert mono.leer('a.js') == 'uno\ndos\ntres\n' and not os.path.exists(os.path.join(mono.d, 'nuevo.txt'))
    assert a.post('/review/deshacer', id=r['descarte']['id'])['ok']
    assert mono.leer('a.js') == 'cambio\n' and mono.leer('nuevo.txt') == 'n\n'
    assert git(mono.raiz, 'status', '--porcelain', '--', 'api').strip() == 'M api/x.py'


def test_descartar_en_un_worktree_y_sin_ninguna_version(mono, tmp_path):
    wt = str(tmp_path / 'wt')
    git(mono.raiz, 'worktree', 'add', '-q', '-b', 'rama', wt)
    _en(wt, 'app.js', 'cambio\n')
    assert wip_snapshots.snapshot_wip(wt), wip_snapshots.ultimo_fallo()
    nuevo = str(tmp_path / 'nuevo')
    os.makedirs(nuevo)
    G.iniciar(nuevo)
    _en(nuevo, 'a.txt', 'a')
    ref = wip_snapshots.snapshot_wip(nuevo)
    assert ref and git(nuevo, 'show', f'{ref}:a.txt') == 'a'


# ─── Publicar ────────────────────────────────────────────────────────────────

def test_guardar_solo_lo_del_proyecto(mono):
    a = Api(mono)
    _en(mono.raiz, 'api/x.py', 'x = 2\n')
    git(mono.raiz, 'add', 'api/x.py')                      # staged by somebody else
    _en(mono.d, 'a.js', 'cambio\n')
    _en(mono.d, 'nueva/n.txt', 'n\n')
    os.unlink(os.path.join(mono.d, 'b c.txt'))
    t = a.publicar(destino='commit', archivos=['a.js', 'nueva/n.txt', 'b c.txt'], mensaje='feat: web')
    assert t['estado'] == 'listo', t
    assert git(mono.raiz, 'show', '--name-only', '--no-renames', '--format=%B', 'HEAD').split('\n')[3:-1] == \
        ['web/a.js', 'web/b c.txt', 'web/nueva/n.txt']
    assert a.estado()['n'] == 0 and git(mono.raiz, 'status', '--porcelain').strip() == 'M  api/x.py'


def test_por_lineas_cuando_otro_agente_toco_el_mismo_archivo(mono):
    lineas = [f'linea numero {i}' for i in range(12)]
    mono.escribir('w.txt', '\n'.join(lineas) + '\n')
    git(mono.raiz, 'add', '.')
    git(mono.raiz, 'commit', '-qm', 'w')
    lineas[1], lineas[9] = 'cambio que es del uno', 'cambio que es del dos'
    mono.escribir('w.txt', '\n'.join(lineas) + '\n')
    provenance.registrar(1, 1, 'Uno', 'w.txt', 'write', antes='linea numero 1', despues='cambio que es del uno')
    provenance.registrar(1, 2, 'Dos', 'w.txt', 'write', antes='linea numero 9', despues='cambio que es del dos')
    git_estado.invalidar()
    d = P.commitear(mono.d, 1, ['w.txt'], 'feat: uno', [2])
    assert d['por_hunk'] == ['w.txt']
    assert 'del uno' in git(mono.raiz, 'show', 'HEAD:web/w.txt') and 'del dos' not in git(mono.raiz, 'show', 'HEAD:web/w.txt')


def test_pull_request_y_lo_que_ya_esta_en_el(mono):
    a = Api(mono)
    _en(mono.raiz, 'api/x.py', 'x = 2\n')
    _en(mono.d, 'a.js', 'cambio\n')
    t = a.publicar(destino='pr', archivos=['a.js'], mensaje='feat: web nueva')
    assert t['estado'] == 'listo', t
    rama = t['resultado']['rama']
    assert mono.en_origin(rama, 'web/a.js') == 'cambio\n' and mono.en_origin(rama, 'api/x.py') == 'x = 1\n'
    e = a.estado()
    assert e['n'] == 0, 'a.js already is in the pull request'
    assert a.get('/publicar/preparar')['prs'][0]['archivos'] == ['a.js']
    _en(mono.d, 'a.js', 'otro cambio\n')
    t = a.publicar(destino='pr', archivos=['a.js'], mensaje='fix: web', sumar=rama)
    assert t['estado'] == 'listo' and mono.en_origin(rama, 'web/a.js') == 'otro cambio\n', t


def test_una_clave_se_nombra_desde_el_proyecto(mono):
    a = Api(mono)
    _en(mono.d, 'src/conf.js', "k = '" + 'sk-ant-' + 'a1b2c3d4e5' * 4 + "'\n")
    t = a.publicar(destino='commit', archivos=['src/conf.js'], mensaje='feat: x')
    assert t['error']['codigo'] == 'clave' and t['error']['archivos'] == ['src/conf.js']


def test_traer_cuida_los_cambios_de_todo_el_repositorio(mono):
    """Getting changes moves the whole repository: an unsaved file of another folder
    stops it too, named so it can be found from here."""
    a = Api(mono)
    mono.commit_en_origin({'api/x.py': 'x = 9\n', 'web/a.js': 'de github\n'})
    _en(mono.raiz, 'api/x.py', 'x = 2\n')
    r = a.post('/publicar/traer')
    assert r['error']['codigo'] == 'pisaria' and r['error']['archivos'] == ['../api/x.py'], r
    git(mono.raiz, 'checkout', 'api/x.py')
    git_estado.invalidar()
    assert a.post('/publicar/traer')['ok'] and mono.leer('a.js') == 'de github\n'


def test_lo_que_es_de_todo_el_repositorio_se_niega_con_una_frase(mono):
    a = Api(mono)
    for r in (a.get('/publicar/version'), a.post('/publicar/version', version='v1.0.0')):
        assert r['error']['codigo'] == 'anidado' and 'tienda' in r['error']['texto'], r
        assert os.path.realpath(mono.raiz) in r['error']['hacer']
    assert git(mono.raiz, 'tag') == ''
    git(mono.raiz, 'remote', 'remove', 'origin')
    _en(mono.d, 'a.js', 'x\n')
    r = a.publicar(destino='subir', archivos=['a.js'], mensaje='x', repo={'nombre': 'web', 'privado': True})
    assert r['error']['codigo'] == 'anidado' and not mono.llamadas('repo create')
    assert a.post('/publicar/remoto', url='https://github.com/acme/web')['error']['codigo'] == 'anidado'


# ─── What older versions left: a repository inside the person's ──────────────

@pytest.fixture
def con_repo_de_mas(mono, tmp_path, monkeypatch):
    """What opening `web/` did before: `git init` and an empty commit there."""
    from plotspace.core import papelera
    monkeypatch.setattr(papelera, 'ruta_data', lambda *p: str(tmp_path.joinpath('data', *p)))
    git(mono.d, 'init', '-q')
    git(mono.d, '-c', 'user.email=jarvis@local', '-c', 'user.name=JARVIS', 'commit', '-q', '--allow-empty', '-m', 'init: JARVIS workspace')
    wip_snapshots.snapshot_wip(mono.d)
    gitutil.olvidar_ubicacion()
    return mono


def test_el_repo_que_dejo_una_version_vieja_adentro_del_de_la_persona_se_va(con_repo_de_mas):
    m = con_repo_de_mas
    assert gitutil.ubicar(m.d) == (m.d, '')
    _en(m.d, 'a.js', 'uno\ndos\ncambio\n')
    terminals._preparar_proyecto_sync(m.d)
    assert not os.path.exists(os.path.join(m.d, '.git')) and gitutil.ubicar(m.d) == (os.path.realpath(m.raiz), 'web/')
    assert open(os.path.join(m.d, 'a.js')).read() == 'uno\ndos\ncambio\n'
    assert [f['path'] for f in P.cambios(m.d)[1]] == ['a.js']


@pytest.mark.parametrize('suyo', ['commit', 'rama', 'remoto', 'otra carpeta'])
def test_un_repo_adentro_de_otro_que_tiene_algo_de_la_persona_no_se_toca(con_repo_de_mas, suyo):
    m = con_repo_de_mas
    d = m.d
    if suyo == 'commit':
        git(d, 'add', 'a.js')
        git(d, 'commit', '-qm', 'mio')
    elif suyo == 'rama':
        git(d, 'branch', 'mia')
    elif suyo == 'remoto':
        git(d, 'remote', 'add', 'origin', 'https://example.com/x.git')
    else:                                                 # a folder the bigger repository doesn't follow
        d = os.path.join(m.raiz, 'nueva')
        os.makedirs(d)
        os.rename(os.path.join(m.d, '.git'), os.path.join(d, '.git'))
    terminals._preparar_proyecto_sync(d)
    assert os.path.isdir(os.path.join(d, '.git'))
