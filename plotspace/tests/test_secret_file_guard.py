"""
Guard de secretos del API de archivos (hallazgo CRÍTICO de la auditoría).

Cuando el repo de Jarvis está registrado como proyecto navegable, su
data/jarvis_token.txt y plotspace/.env quedaban DENTRO del proyecto y el editor
los servía (read) → fuga del token de sesión y de la API key.
Estos tests reproducen el vector y exigen 403 / exclusión.

Patrón: harness con DB temporal + proyecto apuntando a un dir real.
"""
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from plotspace.tests._harness import fresh_db, make_client_and_project
import plotspace.routers.projects_files as pf


def _proyecto_con(archivos: dict):
    """Crea un dir temporal con {ruta_rel: contenido} y lo registra como proyecto."""
    fresh_db()
    d = tempfile.mkdtemp(prefix="jarvis_secguard_")
    for rel, contenido in archivos.items():
        full = os.path.join(d, rel)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, 'w', encoding='utf-8') as f:
            f.write(contenido)
    client, pid = make_client_and_project(d)
    return client, pid


def test_token_por_nombre_no_se_lee():
    client, pid = _proyecto_con({'data/jarvis_token.txt': 'SECRETO-123', 'ok.txt': 'hola'})
    assert client.get(f'/api/projects/{pid}/files/read?path=data/jarvis_token.txt').status_code == 403
    # un archivo normal sí se lee (no rompimos el editor)
    r = client.get(f'/api/projects/{pid}/files/read?path=ok.txt')
    assert r.status_code == 200 and r.json().get('content') == 'hola'


def test_env_no_se_lee_en_read():
    # El guard de .env faltaba en /read (hueco real).
    client, pid = _proyecto_con({'plotspace/.env': 'ANTHROPIC_API_KEY=sk-secreto'})
    assert client.get(f'/api/projects/{pid}/files/read?path=plotspace/.env').status_code == 403


def test_repo_de_jarvis_como_proyecto_no_filtra_token():
    # El caso EXACTO de la auditoría: proyecto cuyo dir ES el repo de Jarvis.
    fresh_db()
    raiz = pf._JARVIS_ROOT
    if not os.path.isfile(os.path.join(raiz, 'data', 'jarvis_token.txt')):
        return  # entorno sin token persistido: nada que filtrar
    client, pid = make_client_and_project(raiz)
    assert client.get(f'/api/projects/{pid}/files/read?path=data/jarvis_token.txt').status_code == 403


def test_save_no_sobreescribe_secretos():
    client, pid = _proyecto_con({'data/jarvis_token.txt': 'ORIGINAL'})
    r = client.post(f'/api/projects/{pid}/files/save',
                    json={'path': 'data/jarvis_token.txt', 'content': 'PWNED'})
    assert r.status_code == 403


def test_mkdir_no_crea_dentro_de_data_del_repo():
    raiz = pf._JARVIS_ROOT
    if not os.path.isdir(os.path.join(raiz, 'data')):
        return
    fresh_db()
    client, pid = make_client_and_project(raiz)
    r = client.post(f'/api/projects/{pid}/files/mkdir', json={'path': 'data/pwn'})
    assert r.status_code == 403


def test_delete_secreto_bloqueado():
    client, pid = _proyecto_con({'data/jarvis_token.txt': 'x'})
    r = client.request('DELETE', f'/api/projects/{pid}/files',
                       params={'path': 'data/jarvis_token.txt'})
    assert r.status_code == 403


def test_invariante_es_servible():
    # El invariante que usan TODOS los endpoints (read/save/upload/mkdir/delete):
    # bloquea data/ y plotspace/.env del repo de Jarvis por realpath; permite el
    # data/ de CUALQUIER OTRO proyecto.
    assert pf._es_servible(os.path.join(pf._JARVIS_DATA, 'x.txt')) is False
    assert pf._es_servible(os.path.join(pf._JARVIS_DATA, 'browser_profile', 'Default', 'Cookies')) is False
    assert pf._es_servible(pf._JARVIS_ENV) is False
    assert pf._es_servible('/tmp/otro_proyecto/data/x.txt') is True
    assert pf._es_servible('/tmp/otro_proyecto/src/app.py') is True


def test_env_del_repo_es_el_de_plotspace():
    # El alias backend/ se retiró: el .env vivo es plotspace/.env. Con la ruta
    # vieja, un symlink con otro nombre hacia él no lo frenaba el realpath.
    assert pf._JARVIS_ENV == os.path.join(pf._JARVIS_ROOT, 'plotspace', '.env')


def test_symlink_con_otro_nombre_a_un_env_no_se_lee():
    client, pid = _proyecto_con({'config/.env': 'GROQ_API_KEY=gsk_' + 'x' * 20, 'ok.txt': 'hola'})
    d = pf._get_project_path(pid)
    os.symlink(os.path.join(d, 'config', '.env'), os.path.join(d, 'notas.txt'))
    assert client.get(f'/api/projects/{pid}/files/read?path=notas.txt').status_code == 403
    assert client.get(f'/api/projects/{pid}/files/read?path=ok.txt').status_code == 200


def test_review_diff_no_sirve_secretos():
    # /review/diff returns content of the working tree: the same guard as /files/read.
    import subprocess
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from plotspace.routers import review
    _client, pid = _proyecto_con({'.env': 'ANTHROPIC_API_KEY=sk-ant-' + 'x' * 20, 'app.py': 'print(1)\n'})
    d = pf._get_project_path(pid)
    subprocess.run(['git', 'init', '-q'], cwd=d, check=True)
    app = FastAPI()
    app.include_router(review.router)
    client = TestClient(app)
    r = client.get(f'/api/projects/{pid}/review/diff', params={'path': '.env'})
    assert r.json()['protegido'] is True and 'sk-ant-' not in r.text
    r = client.get(f'/api/projects/{pid}/review/diff', params={'path': 'app.py'})
    assert '+print(1)' in r.json()['diff']
    assert client.get(f'/api/projects/{pid}/review/diff', params={'path': '../x'}).status_code == 400


if __name__ == '__main__':
    import traceback
    fallos = 0
    for nombre, fn in sorted(globals().items()):
        if nombre.startswith('test_') and callable(fn):
            try:
                fn(); print(f'ok  {nombre}')
            except Exception:
                fallos += 1; print(f'FAIL {nombre}'); traceback.print_exc()
    sys.exit(1 if fallos else 0)
