"""ONE short-TTL cache of `git status` per repo (core/git_estado.py).

Three pollers asked git the same question with no cache: the «Archivos» tree
(every 4 s while visible), the sidebar's «Revisar cambios» badge (every 10 s)
and Review. Now one
`git status --porcelain -z` per repo serves all of them for ~2 s, and anything
that writes the tree through Review/«Archivos» drops the entry at once.
"""
import os
import subprocess
import time

from plotspace.core import git_estado as G


def _repo(tmp_path):
    r = tmp_path / 'repo'
    r.mkdir()
    subprocess.run(['git', 'init', '-q', str(r)], check=True)
    (r / 'a.txt').write_text('1')
    subprocess.run(['git', '-C', str(r), 'add', '.'], check=True)
    subprocess.run(['git', '-C', str(r), '-c', 'user.name=t', '-c', 'user.email=t@t',
                    'commit', '-qm', 'init'], check=True)
    return str(r)


def test_entradas_parsea_z_con_renames_y_espacios():
    raw = 'M  a.txt\0R  nuevo nombre.py\0viejo.py\0?? dir con espacios/\0 D borrado.md\0'
    assert G.entradas(raw) == [
        ('M ', 'a.txt', None),
        ('R ', 'nuevo nombre.py', 'viejo.py'),
        ('??', 'dir con espacios/', None),
        (' D', 'borrado.md', None),
    ]


def test_porcelain_v1_reconstruye_lineas_sin_comillas():
    raw = 'M  a.txt\0R  nuevo.py\0viejo.py\0?? con espacio.txt\0'
    assert G.texto_v1(raw) == 'M  a.txt\nR  viejo.py -> nuevo.py\n?? con espacio.txt\n'
    assert G.texto_v1('') == ''


def test_status_cacheado_dentro_del_ttl(tmp_path, monkeypatch):
    repo = _repo(tmp_path)
    G.invalidar()
    corridas = []
    real = G._correr_status

    def _contar(cwd):
        corridas.append(cwd)
        return real(cwd)
    monkeypatch.setattr(G, '_correr_status', _contar)
    rc, raw = G.status_z(repo)
    assert rc == 0 and raw == ''
    G.status_z(repo)
    G.porcelain_v1(repo)
    assert len(corridas) == 1, 'tree, badge and Review share one git run'
    # past the TTL → a fresh run
    monkeypatch.setattr(G, 'TTL_S', 0.0)
    G.status_z(repo)
    assert len(corridas) == 2


def test_cambios_aparecen_al_vencer_o_invalidar(tmp_path):
    repo = _repo(tmp_path)
    G.invalidar()
    assert G.porcelain_v1(repo) == (0, '')
    with open(os.path.join(repo, 'b b.txt'), 'w') as f:
        f.write('x')
    G.invalidar(repo)
    assert G.porcelain_v1(repo) == (0, '?? b b.txt\n')


def test_no_repo_devuelve_rc_distinto_de_cero(tmp_path):
    G.invalidar()
    rc, raw = G.status_z(str(tmp_path))
    assert rc != 0 and raw == ''


def test_invalidar_si_escribe_solo_con_comandos_que_escriben(tmp_path):
    repo = _repo(tmp_path)
    G.invalidar()
    G.status_z(repo)
    assert G._hay_cache(repo)
    for leer in (('status', '--porcelain'), ('-c', 'core.quotepath=false', 'diff', 'HEAD'),
                 ('rev-parse', '--git-dir'), ('log', '-1'), ('ls-tree', 'HEAD')):
        G.invalidar_si_escribe(repo, leer)
        assert G._hay_cache(repo), leer
    for escribir in (('commit', '-m', 'x'), ('restore', '--', 'a'), ('clean', '-f'),
                     ('-c', 'x=y', 'add', '--', 'a'), ('apply', '--cached', 'p')):
        G.status_z(repo)
        G.invalidar_si_escribe(repo, escribir)
        assert not G._hay_cache(repo), escribir


def test_un_commit_por_fuera_cambia_la_firma(tmp_path):
    """A commit from a terminal (not through Review) moves the index/HEAD:
    the next read is fresh even inside the TTL."""
    repo = _repo(tmp_path)
    G.invalidar()
    with open(os.path.join(repo, 'c.txt'), 'w') as f:
        f.write('x')
    G.invalidar(repo)
    assert G.porcelain_v1(repo)[1] == '?? c.txt\n'
    time.sleep(0.02)
    subprocess.run(['git', '-C', repo, 'add', 'c.txt'], check=True)
    subprocess.run(['git', '-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t',
                    'commit', '-qm', 'c'], check=True)
    assert G.porcelain_v1(repo) == (0, '')


def test_cambios_lista_archivos_y_no_carpetas(tmp_path):
    repo = _repo(tmp_path)
    for rel in ('web/[id]/p.js', 'web/x.css', 'node_modules/a/i.js', 'node_modules/b/i.js'):
        f = os.path.join(repo, rel)
        os.makedirs(os.path.dirname(f), exist_ok=True)
        open(f, 'w').write('x')
    subprocess.run(['git', 'init', '-q', os.path.join(repo, 'otro-repo')], check=True)
    open(os.path.join(repo, 'otro-repo', 'y'), 'w').write('y')
    os.unlink(os.path.join(repo, 'a.txt'))
    G.invalidar()
    rc, filas = G.cambios(repo)
    assert rc == 0 and [(f['path'], f['estado'], f['clase']) for f in filas] == [
        ('a.txt', 'D', 'real'), ('node_modules/', 'A', 'artefacto'), ('web/[id]/p.js', 'A', 'real'), ('web/x.css', 'A', 'real')]


def test_huella_se_mueve_cuando_se_edita_de_nuevo_un_archivo_ya_cambiado(tmp_path):
    repo = _repo(tmp_path)
    open(os.path.join(repo, 'a.txt'), 'w').write('22')
    G.invalidar()
    filas = G.cambios(repo)[1]
    h = G.huella(repo, filas)
    assert G.huella(repo, filas) == h
    open(os.path.join(repo, 'a.txt'), 'w').write('333')
    G.invalidar()
    assert G.cambios(repo)[1] == filas and G.huella(repo, filas) != h
