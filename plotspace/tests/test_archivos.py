"""routers/archivos.py: pictures, search in the content, move, delete with undo."""
import os
import subprocess

import pytest

from plotspace.core import papelera
from plotspace.tests._harness import fresh_db, make_client_and_project


@pytest.fixture
def P(tmp_path, monkeypatch):
    monkeypatch.setattr(papelera, 'ruta_data', lambda *p: str(tmp_path.joinpath('datos', *p)))
    d = tmp_path / 'proy'
    d.mkdir()
    fresh_db()
    cliente, pid = make_client_and_project(str(d))

    class X:
        carpeta, papelera_dir = d, tmp_path / 'datos' / 'papelera'

        @staticmethod
        def pedir(metodo, ruta, **kw):
            return cliente.request(metodo, f'/api/projects/{pid}/files{ruta}', **kw)

        @staticmethod
        def poner(rel, texto='x'):
            f = d / rel
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_bytes(texto if isinstance(texto, bytes) else texto.encode())
            return f
    return X


# ── delete and undo ──

def test_borrar_un_archivo_y_deshacer(P):
    f = P.poner('src/app.js', 'hola')
    r = P.pedir('DELETE', '', params={'path': 'src/app.js'})
    assert r.status_code == 200 and not f.exists()
    r2 = P.pedir('POST', '/restaurar', json={'id': r.json()['deshacer']})
    assert r2.status_code == 200 and r2.json()['path'] == 'src/app.js'
    assert f.read_text() == 'hola' and not list(P.papelera_dir.iterdir())


def test_borrar_una_carpeta_entera_y_deshacer_aunque_ya_no_este_su_madre(P):
    P.poner('a/b/uno.txt', '1'), P.poner('a/b/c/dos.txt', '2')
    ident = P.pedir('DELETE', '', params={'path': 'a/b'}).json()['deshacer']
    os.rmdir(P.carpeta / 'a')
    assert P.pedir('POST', '/restaurar', json={'id': ident}).status_code == 200
    assert (P.carpeta / 'a/b/c/dos.txt').read_text() == '2'


def test_deshacer_no_pisa_lo_que_hay_ahora(P):
    f = P.poner('x.txt', 'viejo')
    ident = P.pedir('DELETE', '', params={'path': 'x.txt'}).json()['deshacer']
    f.write_text('nuevo')
    assert P.pedir('POST', '/restaurar', json={'id': ident}).status_code == 409
    assert f.read_text() == 'nuevo' and papelera.ver(ident)


@pytest.mark.parametrize('path,codigo', [
    ('', 400), ('.', 400), ('/', 400), ('../', 400), ('../../etc', 400),
    ('no-existe', 404), ('.git', 403), ('config', 403), ('config/.env', 403)])
def test_lo_que_no_se_borra(P, path, codigo):
    P.poner('.git/HEAD'), P.poner('config/.env', 'CLAVE=1'), P.poner('config/a.py')
    assert P.pedir('DELETE', '', params={'path': path}).status_code == codigo
    assert (P.carpeta / 'config/.env').exists() and (P.carpeta / '.git/HEAD').exists()


@pytest.mark.parametrize('ident', ['', '../../x', '1234567890-zzzzzzzz', '1234567890-aabbccdd'])
def test_un_id_inventado_no_restaura_nada(P, ident):
    assert P.pedir('POST', '/restaurar', json={'id': ident}).status_code == 404


def test_la_copia_de_otro_proyecto_no_se_restaura_aca(P):
    ident = papelera.tirar(9999, str(P.poner('z.txt').parent), 'z.txt')
    assert P.pedir('POST', '/restaurar', json={'id': ident}).status_code == 404


def test_la_papelera_se_vacia_sola(P, monkeypatch):
    monkeypatch.setattr(papelera, 'MAX', 2)
    ids = []
    for i in range(4):
        P.poner(f'{i}.txt')
        monkeypatch.setattr(papelera.time, 'time', lambda i=i: 1_800_000_000 + i)
        ids.append(papelera.tirar(1, str(P.carpeta), f'{i}.txt'))
    assert [bool(papelera.ver(i)) for i in ids] == [False, False, True, True]
    papelera.vaciar_viejos(1_800_000_000 + 8 * 86400)
    assert not any(papelera.ver(i) for i in ids)


# ── move ──

def test_renombrar_y_mover(P):
    P.poner('a.txt', 'hola')
    assert P.pedir('POST', '/mover', json={'de': 'a.txt', 'a': 'docs/b.txt'}).json()['path'] == 'docs/b.txt'
    assert (P.carpeta / 'docs/b.txt').read_text() == 'hola' and not (P.carpeta / 'a.txt').exists()


@pytest.mark.parametrize('de,a,codigo', [
    ('a.txt', 'b.txt', 409), ('dir', 'dir/adentro', 400), ('a.txt', '../fuera.txt', 400), ('a.txt', '.env', 403),
    ('a.txt', '.git/hooks/pre-commit', 403), ('.git', 'x', 403), ('a.txt', 'b.txt/c.txt', 400), ('nada', 'x', 404), ('a.txt', '', 400)])
def test_lo_que_no_se_mueve(P, de, a, codigo):
    P.poner('a.txt', 'A'), P.poner('b.txt', 'B'), P.poner('dir/x'), P.poner('.git/HEAD')
    assert P.pedir('POST', '/mover', json={'de': de, 'a': a}).status_code == codigo
    assert (P.carpeta / 'a.txt').read_text() == 'A' and (P.carpeta / 'b.txt').read_text() == 'B'


# ── pictures ──

def test_las_imagenes_salen_sin_poder_correr_nada(P):
    P.poner('logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'), P.poner('pagina.html', '<script>1</script>')
    r = P.pedir('GET', '/raw', params={'path': 'logo.svg'})
    assert r.status_code == 200 and r.headers['content-type'].startswith('image/svg+xml')
    assert r.headers['content-security-policy'].startswith('sandbox') and r.headers['x-content-type-options'] == 'nosniff'
    assert P.pedir('GET', '/raw', params={'path': 'pagina.html'}).status_code == 404
    assert P.pedir('GET', '/raw', params={'path': '../../etc/passwd'}).status_code == 400


# ── search in the content ──

@pytest.mark.parametrize('repo', [True, False])
def test_buscar_en_el_contenido(P, repo):
    if repo:
        subprocess.run(['git', 'init', '-q', str(P.carpeta)], check=True, timeout=20)
    P.poner('src/año.js', 'uno\n\tconst Carrito = 1;\n'), P.poner('.env', 'CARRITO=secreto'), P.poner('node_modules/x/i.js', 'carrito')
    P.poner('foto.bin', b'\0carrito'), P.poner('largo.txt', 'a' * 500 + ' carrito ' + 'b' * 500)
    d = P.pedir('GET', '/buscar', params={'q': 'carrito'}).json()
    assert [(r['path'], r['linea']) for r in d['resultados']] == [('largo.txt', 1), ('src/año.js', 2)]
    largo, js = d['resultados']
    assert js['texto'][js['ini']:js['ini'] + 7] == 'Carrito' and largo['texto'][largo['ini']:][:7] == 'carrito'
    assert len(largo['texto']) <= 201 and d['mas'] is False


def test_buscar_corta_en_el_limite_y_no_interpreta_la_consulta(P, monkeypatch):
    from plotspace.core import buscar_texto
    monkeypatch.setattr(buscar_texto, 'MAX_LINEAS', 3)
    P.poner('a.txt', 'hola (x)\n' * 10)
    d = P.pedir('GET', '/buscar', params={'q': '(x)'}).json()
    assert len(d['resultados']) == 3 and d['mas'] is True
    assert P.pedir('GET', '/buscar', params={'q': '--help'}).json()['resultados'] == []
    assert P.pedir('GET', '/buscar', params={'q': 'a'}).status_code == 422


# ── what the editor asks every few seconds ──

def test_disco_de_los_abiertos(P):
    f = P.poner('a.txt', 'hola')
    P.poner('.env', 'X=1')
    leido = P.pedir('GET', '/read', params={'path': 'a.txt'}).json()
    pedir = lambda: P.pedir('GET', '/git-status', params={'abierto': ['a.txt', 'nada.txt', '.env', '../x']}).json()['disco']
    assert pedir() == {'a.txt': [leido['mtime'], 4], 'nada.txt': None, '.env': None, '../x': None}
    f.write_text('hola!')
    assert pedir()['a.txt'][1] == 5
    assert 'disco' not in P.pedir('GET', '/git-status').json()


def test_lo_de_las_herramientas_va_al_final_del_arbol(P):
    for r in ('.jarvis/x', '.github/x', 'src/x', 'Docs/x', '.prettierrc', 'app.js'):
        P.poner(r)
    assert [n['name'] for n in P.pedir('GET', '/tree').json()['children']] == ['Docs', 'src', '.github', '.jarvis', 'app.js', '.prettierrc']


def test_a_path_with_a_nul_is_refused_everywhere(P):
    malo = 'a\0.png'
    pedidos = [('GET', '/raw', {'params': {'path': malo}}), ('GET', '/read', {'params': {'path': malo}}),
               ('POST', '/save', {'json': {'path': malo, 'content': 'x'}}), ('POST', '/mkdir', {'json': {'path': malo}}),
               ('POST', '/extract-zip', {'json': {'path': malo}}), ('DELETE', '', {'params': {'path': malo}}),
               ('POST', '/mover', {'json': {'de': malo, 'a': 'b'}}), ('POST', '/mover', {'json': {'de': 'b', 'a': malo}})]
    P.poner('b')
    for metodo, ruta, kw in pedidos:
        assert P.pedir(metodo, ruta, **kw).status_code == 400, (metodo, ruta)
    assert P.pedir('GET', '/git-status', params={'abierto': [malo]}).json()['disco'] == {malo: None}
