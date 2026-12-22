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


# ─── Descartar guarda una copia; Deshacer la recupera ─────────────────────────
# Antes "Descartar" era irreversible y podía llevarse cambios a medio hacer de
# otro agente en el mismo archivo. Ahora saca una foto del árbol sucio a
# refs/jarvis/wip/<ts> ANTES de tocar nada, y /review/deshacer restaura desde ahí.

def test_revert_guarda_respaldo_y_deshacer_lo_recupera():
    client, pid, d, _ = _client_repo()
    _escribir(d, 'a.txt', 'uno cambiado\n')
    _escribir(d, 'nuevo.txt', 'recién creado\n')
    _escribir(d, 'dir/f.txt', 'en carpeta nueva\n')
    _escribir(d, 'b.txt', 'cambio de otro agente\n')        # no se descarta
    r = client.post(f"/api/projects/{pid}/review/revert",
                    json={'archivos': ['a.txt', 'nuevo.txt', 'dir/']})
    data = r.json()
    assert data['ok'] is True, data
    assert data['respaldo'].startswith('refs/jarvis/wip/'), data
    assert _leer(d, 'a.txt') == 'uno\n'
    assert not os.path.exists(os.path.join(d, 'nuevo.txt'))
    assert not os.path.exists(os.path.join(d, 'dir'))

    r = client.post(f"/api/projects/{pid}/review/deshacer",
                    json={'respaldo': data['respaldo'],
                          'archivos': data['revertidos'] + data['borrados']})
    d2 = r.json()
    assert d2['ok'] is True, d2
    assert _leer(d, 'a.txt') == 'uno cambiado\n'
    assert _leer(d, 'nuevo.txt') == 'recién creado\n'
    assert _leer(d, 'dir/f.txt') == 'en carpeta nueva\n'
    assert _leer(d, 'b.txt') == 'cambio de otro agente\n'


def test_deshacer_solo_acepta_respaldos_de_jarvis():
    client, pid, d, _ = _client_repo()
    for ref in ('HEAD', 'refs/heads/main', 'refs/jarvis/wip/../../heads/main', '--help'):
        r = client.post(f"/api/projects/{pid}/review/deshacer",
                        json={'respaldo': ref, 'archivos': ['a.txt']})
        assert r.status_code == 400, (ref, r.text)


def test_revert_sin_copia_no_descarta(monkeypatch):
    """Si no se pudo guardar la copia, NO se descarta nada."""
    client, pid, d, _ = _client_repo()
    _escribir(d, 'a.txt', 'uno cambiado\n')
    from plotspace.core import wip_snapshots
    monkeypatch.setattr(wip_snapshots, 'snapshot_wip', lambda repo, **k: wip_snapshots._fallar('disco lleno'))
    r = client.post(f"/api/projects/{pid}/review/revert", json={'archivos': ['a.txt']})
    data = r.json()
    assert data['ok'] is False and 'copia' in data['error'].lower(), data
    assert _leer(d, 'a.txt') == 'uno cambiado\n'


def test_no_publicar_nunca_un_archivo_nuevo():
    client, pid, d, _ = _client_repo()
    _escribir(d, '.env', 'CLAVE=1\n')
    _escribir(d, 'app/[id].key', 'x\n')
    _escribir(d, '.gitignore', 'node_modules/')
    for p in ('.env', 'app/[id].key'):
        assert client.post(f"/api/projects/{pid}/review/ignorar", json={'path': p}).json()['ok'], p
    assert _leer(d, '.gitignore') == 'node_modules/\n/.env\n/app/\\[id\\].key\n'
    assert _porcelain(d) == '?? .gitignore\n'
    for p in ('a.txt', '../x', ''):
        assert client.post(f"/api/projects/{pid}/review/ignorar", json={'path': p}).status_code == 400, p
