"""Discarding changes per file, with a copy saved first (routers/review.py), on
real temporary repos."""
import os
import subprocess
import sys
import tempfile

_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.tests._harness import fresh_db, make_client_and_project
from plotspace.routers import review


def _git(cwd, *args):
    return subprocess.run(['git', *args], cwd=cwd, check=True, text=True,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE).stdout


def _escribir(d, rel, texto):
    full = os.path.join(d, rel)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, 'w', encoding='utf-8') as f:
        f.write(texto)


def _leer(d, rel):
    with open(os.path.join(d, rel), encoding='utf-8') as f:
        return f.read()


def _client_repo():
    fresh_db()
    d = tempfile.mkdtemp()
    _git(d, 'init', '-q', '-b', 'main')
    _git(d, 'config', 'user.email', 'test@jarvis.local')
    _git(d, 'config', 'user.name', 'Test')
    _escribir(d, 'a.txt', 'uno\n')
    _escribir(d, 'b.txt', 'dos\n')
    _git(d, 'add', 'a.txt', 'b.txt')
    _git(d, 'commit', '-q', '-m', 'init')
    app = FastAPI()
    app.include_router(review.router)
    _, pid = make_client_and_project(d)
    return TestClient(app), pid, d, None


def _porcelain(d):
    return _git(d, 'status', '--porcelain')


# ─── POST /review/revert ──────────────────────────────────────────────────────

def test_revert_solo_los_archivos_indicados():
    client, pid, d, _ = _client_repo()
    _escribir(d, 'a.txt', 'uno cambiado\n')
    _escribir(d, 'b.txt', 'dos cambiado\n')
    r = client.post(f"/api/projects/{pid}/review/revert", json={'archivos': ['a.txt']})
    assert r.status_code == 200, r.text
    assert r.json()['ok'] is True, r.json()
    assert _leer(d, 'a.txt') == 'uno\n'
    # b.txt (trabajo de otro) queda intacto
    assert _leer(d, 'b.txt') == 'dos cambiado\n'
    print('  revert acotado a los archivos indicados OK')


def test_revert_staged_y_borrado():
    client, pid, d, _ = _client_repo()
    _escribir(d, 'a.txt', 'staged\n')
    _git(d, 'add', 'a.txt')
    os.remove(os.path.join(d, 'b.txt'))
    r = client.post(f"/api/projects/{pid}/review/revert",
                    json={'archivos': ['a.txt', 'b.txt']})
    assert r.json()['ok'] is True, r.json()
    assert _leer(d, 'a.txt') == 'uno\n' and _leer(d, 'b.txt') == 'dos\n'
    assert _porcelain(d) == ''
    print('  revert de staged + archivo borrado OK')


def test_revert_untracked_y_nuevo_en_indice():
    client, pid, d, _ = _client_repo()
    _escribir(d, 'nuevo.txt', 'x\n')
    _escribir(d, 'dir/f.txt', 'y\n')
    _escribir(d, 'agregado.txt', 'z\n')
    _git(d, 'add', 'agregado.txt')
    _escribir(d, 'queda.txt', 'otro agente\n')
    r = client.post(f"/api/projects/{pid}/review/revert",
                    json={'archivos': ['nuevo.txt', 'dir/', 'agregado.txt']})
    data = r.json()
    assert data['ok'] is True, data
    assert not os.path.exists(os.path.join(d, 'nuevo.txt'))
    assert not os.path.exists(os.path.join(d, 'dir'))
    assert not os.path.exists(os.path.join(d, 'agregado.txt'))
    assert _porcelain(d) == '?? queda.txt\n'
    print('  revert de untracked + agregado al índice OK')


def test_revert_rename_porcelain():
    client, pid, d, _ = _client_repo()
    _git(d, 'mv', 'a.txt', 'c.txt')
    r = client.post(f"/api/projects/{pid}/review/revert",
                    json={'archivos': ['a.txt -> c.txt']})
    assert r.json()['ok'] is True, r.json()
    assert _leer(d, 'a.txt') == 'uno\n'
    assert not os.path.exists(os.path.join(d, 'c.txt'))
    assert _porcelain(d) == ''
    print('  revert de rename (viejo -> nuevo) OK')


def test_revert_traversal_y_vacio_400():
    client, pid, d, _ = _client_repo()
    r = client.post(f"/api/projects/{pid}/review/revert", json={'archivos': ['../x']})
    assert r.status_code == 400
    r = client.post(f"/api/projects/{pid}/review/revert", json={'archivos': []})
    assert r.status_code == 400
    print('  revert rechaza traversal y lista vacía OK')


def test_revert_archivo_sin_cambios_ok_false():
    client, pid, d, _ = _client_repo()
    r = client.post(f"/api/projects/{pid}/review/revert", json={'archivos': ['nada.txt']})
    assert r.status_code == 200
    assert r.json()['ok'] is False
    print('  revert de un path inexistente ok:false OK')


# ─── A copy first; undoing brings it back, with its author ───────────────────

def _post(client, pid, ruta, **cuerpo):
    return client.post(f"/api/projects/{pid}/review/{ruta}", json=cuerpo)


def test_descartar_y_deshacer_tambien_despues_de_recargar(monkeypatch):
    client, pid, d, _ = _client_repo()
    from plotspace.core import autoria
    autoria.reset()
    monkeypatch.setattr(review, '_duenos_para', lambda p: [{'terminal_id': 7, 'nombre': 'Tests', 'archivos': ['a.txt', 'dir/f.txt']}])
    _escribir(d, 'a.txt', 'uno cambiado\n')
    _escribir(d, 'nuevo ñ.txt', 'recién creado\n')
    _escribir(d, 'dir/f.txt', 'en carpeta nueva\n')
    _escribir(d, 'b.txt', 'cambio de otro agente\n')        # not discarded
    r = _post(client, pid, 'revert', archivos=['a.txt', 'nuevo ñ.txt', 'dir/']).json()
    assert r['ok'], r
    assert _leer(d, 'a.txt') == 'uno\n' and not os.path.exists(os.path.join(d, 'nuevo ñ.txt')) and not os.path.exists(os.path.join(d, 'dir'))
    # the list says so again after a reload: nothing is kept in the page
    linea = client.get(f"/api/projects/{pid}/review").json()['descarte']
    assert linea == r['descarte'] and linea['n'] == 3 and linea['archivo'] == 'a.txt'
    r2 = _post(client, pid, 'deshacer', id=linea['id']).json()
    assert r2['ok'], r2
    assert _leer(d, 'a.txt') == 'uno cambiado\n' and _leer(d, 'nuevo ñ.txt') == 'recién creado\n' and _leer(d, 'dir/f.txt') == 'en carpeta nueva\n'
    assert _leer(d, 'b.txt') == 'cambio de otro agente\n'
    assert {p: a['tid'] for p, a in autoria.autores(pid).items()} == {'a.txt': 7, 'dir/f.txt': 7}
    assert client.get(f"/api/projects/{pid}/review").json()['descarte'] is None


def test_deshacer_un_borrado_y_un_renombre():
    client, pid, d, _ = _client_repo()
    os.remove(os.path.join(d, 'a.txt'))
    _git(d, 'mv', 'b.txt', 'c.txt')
    antes = sorted(os.listdir(d))
    r = _post(client, pid, 'revert', archivos=['a.txt', 'b.txt -> c.txt']).json()
    assert r['ok'] and _porcelain(d) == '', r
    assert _post(client, pid, 'deshacer', id=r['descarte']['id']).json()['ok']
    assert sorted(os.listdir(d)) == antes and _leer(d, 'c.txt') == 'dos\n'


def test_deshacer_no_pisa_lo_que_alguien_escribio_despues():
    client, pid, d, _ = _client_repo()
    _escribir(d, 'a.txt', 'lo descartado\n')
    ident = _post(client, pid, 'revert', archivos=['a.txt']).json()['descarte']['id']
    _escribir(d, 'a.txt', 'lo nuevo\n')
    r = _post(client, pid, 'deshacer', id=ident).json()
    assert r == {'ok': False, 'pisaria': ['a.txt']} and _leer(d, 'a.txt') == 'lo nuevo\n'
    assert _post(client, pid, 'deshacer', id=ident, igual=True).json()['ok'] and _leer(d, 'a.txt') == 'lo descartado\n'
    refs = _git(d, 'for-each-ref', '--format=%(refname)', 'refs/jarvis/wip').split()
    assert _git(d, 'show', f'{refs[-1]}:a.txt') == 'lo nuevo\n', 'what was there is kept too'


def test_cada_descarte_se_deshace_por_separado_y_se_puede_dejar_de_ofrecer():
    client, pid, d, _ = _client_repo()
    from plotspace.core import descartes
    for i, f in enumerate(('a.txt', 'b.txt')):
        _escribir(d, f, f'cambio {i}\n')
        assert _post(client, pid, 'revert', archivos=[f]).json()['ok']
    todos = descartes._todos(d)
    assert len(todos) == 2 and {x['archivos'][0] for x in todos} == {'a.txt', 'b.txt'}
    assert _post(client, pid, 'olvidar', id=todos[0]['id']).json()['ok']
    assert client.get(f"/api/projects/{pid}/review").json()['descarte']['id'] == todos[1]['id']
    assert todos[0]['id'] in _git(d, 'for-each-ref', 'refs/jarvis/wip'), 'the copy is not thrown away'
    assert descartes.ultimo(d, pid + 1) is None, 'another project of the same repository has its own'


def test_deshacer_solo_acepta_ids_de_un_descarte():
    client, pid, d, _ = _client_repo()
    for ident in ('', 'HEAD', '../../heads/main', '--help', '20260101-000000-abcd'):
        assert _post(client, pid, 'deshacer', id=ident).status_code == 404, ident


def test_revert_sin_copia_no_descarta(monkeypatch):
    client, pid, d, _ = _client_repo()
    _escribir(d, 'a.txt', 'uno cambiado\n')
    from plotspace.core import wip_snapshots

    def falla(*a):
        raise wip_snapshots.SinCopia('disco lleno')
    monkeypatch.setattr(wip_snapshots, 'sacar_foto', falla)
    data = _post(client, pid, 'revert', archivos=['a.txt']).json()
    assert data['ok'] is False and 'copia' in data['error'].lower(), data
    assert _leer(d, 'a.txt') == 'uno cambiado\n'


def test_a_copy_that_cannot_be_kept_discards_nothing():
    """The commit is made, but its ref can't be written: a file sits where its folder goes."""
    client, pid, d, _ = _client_repo()
    _escribir(d, 'a.txt', 'uno cambiado\n')
    _escribir(d, '.git/refs/jarvis/descarte', _git(d, 'rev-parse', 'HEAD'))
    data = _post(client, pid, 'revert', archivos=['a.txt']).json()
    assert data['ok'] is False and 'copia' in data['error'].lower(), data
    assert _leer(d, 'a.txt') == 'uno cambiado\n'


def test_the_copy_does_not_share_its_index_with_the_rolling_ones(monkeypatch):
    """Sharing it, the janitor could empty the copy a discard is about to rely on."""
    client, pid, d, _ = _client_repo()
    _escribir(d, 'a.txt', 'uno cambiado\n')
    from plotspace.core import wip_snapshots
    real, indices = wip_snapshots._git, set()

    def espia(repo, *args, env=None, **kw):
        indices.add((env or {}).get('GIT_INDEX_FILE'))
        return real(repo, *args, env=env, **kw)
    monkeypatch.setattr(wip_snapshots, '_git', espia)
    assert _post(client, pid, 'revert', archivos=['a.txt']).json()['ok']
    assert wip_snapshots.snapshot_wip(d) is None                   # clean now
    assert indices - {None} and not any('jarvis-wip-index' in i for i in indices - {None})


def test_undoing_over_later_work_needs_a_copy_of_it(monkeypatch):
    client, pid, d, _ = _client_repo()
    _escribir(d, 'a.txt', 'uno cambiado\n')
    ident = _post(client, pid, 'revert', archivos=['a.txt']).json()['descarte']['id']
    _escribir(d, 'a.txt', 'otra cosa\n')
    from plotspace.core import wip_snapshots
    monkeypatch.setattr(wip_snapshots, 'snapshot_wip', lambda *a: None)
    assert _post(client, pid, 'deshacer', id=ident, igual=True).json()['ok'] is False
    assert _leer(d, 'a.txt') == 'otra cosa\n'


def test_lo_que_escribe_jarvis_no_es_un_cambio_de_nadie():
    client, pid, d, _ = _client_repo()
    from plotspace.core import protocolo_proyecto as pp
    from plotspace.core import publicar_flujo as F
    _escribir(d, 'AGENTS.md', f'{pp.MARKER_START}\nreglas\n{pp.MARKER_END}\n')
    assert (client.get(f"/api/projects/{pid}/review").json()['grupos'], F.estado(pid, d)['n']) == ([], 0)
    _escribir(d, 'AGENTS.md', f'Mis reglas\n\n{pp.MARKER_START}\nreglas\n{pp.MARKER_END}\n')
    assert F.estado(pid, d)['n'] == 1


def test_no_publicar_nunca_un_archivo_nuevo():
    client, pid, d, _ = _client_repo()
    _escribir(d, '.env', 'CLAVE=1\n')
    _escribir(d, 'app/[id].key', 'x\n')
    _escribir(d, '.gitignore', 'node_modules/')
    for p in ('.env', 'app/[id].key'):
        assert client.post(f"/api/projects/{pid}/review/ignorar", json={'path': p}).json()['ok'], p
    assert _leer(d, '.gitignore') == 'node_modules/\n/.env\n/app/\\[id\\].key\n'
    assert _porcelain(d) == '?? .gitignore\n'
    for p in ('a.txt', '../x', '', 'x\0y'):
        assert client.post(f"/api/projects/{pid}/review/ignorar", json={'path': p}).status_code == 400, p


def test_ignoring_a_file_never_leaves_the_gitignore_half_written(monkeypatch):
    client, pid, d, _ = _client_repo()
    _escribir(d, '.env', 'CLAVE=1\n')
    with open(os.path.join(d, '.gitignore'), 'wb') as f:
        f.write('# canción\nnode_modules/\n'.encode('latin-1'))       # not UTF-8, and it stays as it was
    from plotspace.core import escritura
    real = os.replace

    def lleno(*a):
        raise OSError(28, 'No space left on device')
    monkeypatch.setattr(escritura.os, 'replace', lleno)
    sin_lanzar = TestClient(client.app, raise_server_exceptions=False)
    assert sin_lanzar.post(f"/api/projects/{pid}/review/ignorar", json={'path': '.env'}).status_code == 500
    monkeypatch.setattr(escritura.os, 'replace', real)
    antes = '# canción\nnode_modules/\n'.encode('latin-1')
    with open(os.path.join(d, '.gitignore'), 'rb') as f:
        assert f.read() == antes
    assert client.post(f"/api/projects/{pid}/review/ignorar", json={'path': '.env'}).json()['ok']
    with open(os.path.join(d, '.gitignore'), 'rb') as f:
        assert f.read() == antes + b'/.env\n'
