"""Files API: saving never loses what somebody else wrote, nor changes the bytes the
person did not touch; the tree never leaves the project."""
import os
import stat
import time

import pytest

from plotspace.core import idioma_ui
from plotspace.tests._harness import make_client_and_project
import plotspace.routers.projects_files as pf


@pytest.fixture
def p(tmp_path):
    d = tmp_path / 'proyecto'
    d.mkdir()
    client, pid = make_client_and_project(str(d))

    class P:
        dir = d
        base = f'/api/projects/{pid}/files'

        def leer(self, path, **q):
            return client.get(f'{self.base}/read', params={'path': path, **q})

        def guardar(self, path, content, **k):
            return client.post(f'{self.base}/save', json={'path': path, 'content': content, **k})

        def arbol(self):
            return client.get(f'{self.base}/tree').json()['children']
        cli = client
    return P()


# ─── Somebody else changed the file ─────────────────────────────────────────

def test_guardar_sobre_lo_que_se_leyo(p):
    (p.dir / 'a.txt').write_text('uno\n')
    v = p.leer('a.txt').json()['version']
    r = p.guardar('a.txt', 'dos\n', version=v)
    assert r.status_code == 200 and (p.dir / 'a.txt').read_text() == 'dos\n'
    d = r.json()
    assert d['ok'] is True and d['version'] != v and d['size'] == 4
    # The answer's version is good for the next save, without reading again.
    assert p.guardar('a.txt', 'tres\n', version=d['version']).status_code == 200
    assert p.leer('a.txt').json()['version'] == p.guardar('a.txt', 'tres\n').json()['version']


def test_si_cambio_en_disco_no_se_pisa(p):
    (p.dir / 'a.txt').write_text('uno\n')
    v = p.leer('a.txt').json()['version']
    (p.dir / 'a.txt').write_text('uno\nlo del agente\n')
    r = p.guardar('a.txt', 'uno\nlo mío\n', version=v)
    assert r.status_code == 409
    d = r.json()
    assert d['codigo'] == 'cambio' and 'cambió' in d['detail']
    assert d['actual']['content'] == 'uno\nlo del agente\n' and d['actual']['version'] != v
    assert (p.dir / 'a.txt').read_text() == 'uno\nlo del agente\n'
    # «Save anyway»: with the version of what the person has just been shown.
    assert p.guardar('a.txt', 'uno\nlo mío\n', version=d['actual']['version']).status_code == 200
    assert (p.dir / 'a.txt').read_text() == 'uno\nlo mío\n'


def test_tocarlo_sin_cambiarlo_no_es_un_conflicto(p):
    (p.dir / 'a.txt').write_text('uno\n')
    v = p.leer('a.txt').json()['version']
    os.utime(p.dir / 'a.txt', (1, 1))
    assert p.guardar('a.txt', 'dos\n', version=v).status_code == 200


def test_si_lo_borraron_se_avisa(p):
    (p.dir / 'a.txt').write_text('uno\n')
    v = p.leer('a.txt').json()['version']
    (p.dir / 'a.txt').unlink()
    r = p.guardar('a.txt', 'dos\n', version=v)
    assert r.status_code == 409 and r.json()['codigo'] == 'borrado' and r.json()['actual'] is None
    assert not (p.dir / 'a.txt').exists()
    assert p.guardar('a.txt', 'dos\n', crear=True).status_code == 200


def test_sin_version_guarda_como_antes(p):
    (p.dir / 'a.txt').write_text('uno\n')
    assert p.guardar('a.txt', 'dos\n').status_code == 200
    assert p.guardar('sub/nuevo.txt', 'x').status_code == 200
    assert (p.dir / 'sub' / 'nuevo.txt').read_text() == 'x'


def test_releer_solo_si_cambio(p):
    (p.dir / 'a.txt').write_text('uno\n')
    v = p.leer('a.txt').json()['version']
    r = p.leer('a.txt', version=v).json()
    assert r['igual'] is True and 'content' not in r and r['version'] == v
    (p.dir / 'a.txt').write_text('dos\n')
    r = p.leer('a.txt', version=v).json()
    assert r['content'] == 'dos\n' and not r.get('igual')


# ─── Creating ───────────────────────────────────────────────────────────────

def test_crear_no_vacia_lo_que_ya_existe(p):
    (p.dir / 'zz').mkdir()
    (p.dir / 'zz' / 'otro.txt').write_text('contenido')
    r = p.guardar('zz/otro.txt', '', crear=True)
    assert r.status_code == 409 and r.json()['codigo'] == 'existe' and r.json()['detail'] == 'Ya existe'
    assert (p.dir / 'zz' / 'otro.txt').read_text() == 'contenido'
    assert p.guardar('zz', '', crear=True).json()['codigo'] == 'existe'      # a folder
    assert p.guardar('nueva/a.txt', '', crear=True).status_code == 200
    assert (p.dir / 'nueva' / 'a.txt').read_bytes() == b''


def test_crear_dentro_de_un_archivo(p):
    (p.dir / 'a.txt').write_text('x')
    r = p.guardar('a.txt/b.txt', '', crear=True)
    assert r.status_code == 400 and 'a.txt' in r.json()['detail']


# ─── The bytes nobody touched ───────────────────────────────────────────────

def test_crlf_bom_y_codificacion_se_conservan(p):
    f = p.dir / 'a.txt'
    f.write_bytes('\ufeffaño\r\ndos\r\n'.encode())
    d = p.leer('a.txt').json()
    assert d['content'] == 'año\ndos\n' and d['encoding'] == 'utf-8-bom' and d['eol'] == 'crlf'
    p.guardar('a.txt', 'año\nDOS\n', version=d['version'])
    assert f.read_bytes() == '\ufeffaño\r\nDOS\r\n'.encode()
    f.write_bytes(b'a\xf1o\r\n')                      # and an old client, without version
    d = p.leer('a.txt').json()
    assert d['content'] == 'año\n' and d['encoding'] == 'windows-1252' and d['solo_lectura'] is False
    p.guardar('a.txt', 'año nuevo\n')
    assert f.read_bytes() == b'a\xf1o nuevo\r\n'


def test_un_caracter_que_no_entra_en_su_codificacion(p):
    (p.dir / 'a.txt').write_bytes(b'a\xf1o\n')
    r = p.guardar('a.txt', 'año →\n')
    assert r.status_code == 422 and r.json()['codigo'] == 'caracter'
    assert '→' in r.json()['detail'] and 'windows-1252' in r.json()['detail']
    assert (p.dir / 'a.txt').read_bytes() == b'a\xf1o\n'


def test_permisos_y_enlaces_se_conservan(p):
    (p.dir / 'run.sh').write_text('echo 1\n')
    os.chmod(p.dir / 'run.sh', 0o755)
    (p.dir / 'atajo.sh').symlink_to('run.sh')
    assert p.guardar('atajo.sh', 'echo 2\n').status_code == 200
    assert (p.dir / 'atajo.sh').is_symlink() and (p.dir / 'run.sh').read_text() == 'echo 2\n'
    assert stat.S_IMODE((p.dir / 'run.sh').stat().st_mode) == 0o755
    assert sorted(os.listdir(p.dir)) == ['atajo.sh', 'run.sh']


# ─── What can only be read ──────────────────────────────────────────────────

def test_lo_que_no_es_texto_dice_por_que(p):
    (p.dir / 'x.bin').write_bytes(b'MZ' + b'a' * 2000 + b'\x00\x01')
    d = p.leer('x.bin').json()
    assert d['binary'] is True and d['solo_lectura'] is True and d['razon'] == 'binario' and d['motivo']
    r = p.guardar('x.bin', 'hola')
    assert r.status_code == 409 and r.json()['codigo'] == 'solo_lectura'
    assert (p.dir / 'x.bin').read_bytes().startswith(b'MZ')


def test_guardar_sobre_una_carpeta_o_un_tubo_no_se_cuelga(p):
    (p.dir / 'sub').mkdir()
    os.mkfifo(p.dir / 'tubo')
    for path in ('sub', 'tubo'):
        assert p.guardar(path, 'x').json()['codigo'] == 'solo_lectura'


def test_texto_roto_se_ve_pero_no_se_guarda(p):
    datos = 'canción '.encode() + b'\xff\n'
    (p.dir / 'log.txt').write_bytes(datos)
    d = p.leer('log.txt').json()
    assert d['content'].startswith('canción') and d['solo_lectura'] is True and d['razon'] == 'codificacion'
    assert 'no son texto' in d['motivo']
    r = p.guardar('log.txt', d['content'], version=d['version'])
    assert r.status_code == 409 and r.json()['codigo'] == 'solo_lectura' and r.json()['detail'] == d['motivo']
    assert (p.dir / 'log.txt').read_bytes() == datos


def test_sin_permiso_de_escritura(p, monkeypatch):
    (p.dir / 'a.txt').write_text('uno\n')
    monkeypatch.setattr(pf.os, 'access', lambda *a, **k: False)     # root can write anything
    d = p.leer('a.txt').json()
    assert d['solo_lectura'] is True and d['razon'] == 'permiso'
    assert p.guardar('a.txt', 'dos\n').status_code == 409
    assert (p.dir / 'a.txt').read_text() == 'uno\n'


def test_los_motivos_salen_en_el_idioma_de_la_persona(p, monkeypatch):
    monkeypatch.setattr(idioma_ui, '_actual', 'en')
    (p.dir / 'x.bin').write_bytes(b'\x00')
    assert 'text' in p.leer('x.bin').json()['motivo']
    assert p.guardar('x.bin', '', crear=True).json()['detail'] == 'It already exists'


# ─── The tree ───────────────────────────────────────────────────────────────

def test_dos_enlaces_a_la_carpeta_de_arriba_no_cuelgan_el_arbol(p):
    (p.dir / 'src').mkdir()
    (p.dir / 'src' / 'a.py').write_text('')
    (p.dir / 'src' / 'arriba').symlink_to('..')
    (p.dir / 'src' / 'otra').symlink_to('..')
    t0 = time.monotonic()
    src = p.arbol()[0]
    assert time.monotonic() - t0 < 2
    hijos = {n['name']: n for n in src['children']}
    assert hijos['arriba']['type'] == 'dir' and hijos['arriba']['children'] == [] and hijos['arriba']['enlace'] is True
    assert 'enlace' not in hijos['a.py'] and 'enlace' not in src


def test_nada_sale_del_proyecto(p, tmp_path):
    (tmp_path / 'afuera').mkdir()
    (tmp_path / 'afuera' / 'x.txt').write_text('ajeno')
    (p.dir / 'fuera').symlink_to(tmp_path / 'afuera')
    (p.dir / 'x.txt').symlink_to(tmp_path / 'afuera' / 'x.txt')
    assert 'ajeno' not in str(p.arbol()) and all(not n.get('children') for n in p.arbol())
    for path in ('x.txt', 'fuera/x.txt', '../afuera/x.txt'):
        assert p.leer(path).status_code == 400
        assert p.guardar(path, 'pisado').status_code == 400
        assert p.guardar(path, 'pisado', crear=True).status_code == 400
    assert (tmp_path / 'afuera' / 'x.txt').read_text() == 'ajeno'


def test_los_ejemplos_de_env_son_archivos_normales(p):
    for n in ('.env.example', '.env.sample', '.env.template', '.env.local.example'):
        (p.dir / n).write_text('CLAVE=\n')
        assert p.leer(n).status_code == 200, n
        assert p.guardar(n, 'CLAVE=\nOTRA=\n').status_code == 200, n
    for n in ('.env', '.env.local', '.env.staging', '.envrc'):
        (p.dir / n).write_text('CLAVE=1\n')
        assert p.leer(n).status_code == 403, n
    (p.dir / '.env.dist').symlink_to('.env')
    assert p.leer('.env.dist').status_code == 403                    # the link's target rules
    assert [n['name'] for n in p.arbol()] == ['.env.example', '.env.local.example', '.env.sample', '.env.template']


def test_subir_un_ejemplo_de_env(p):
    r = p.cli.post(f'{p.base}/upload', files=[('files', ('.env.example', b'A=')), ('files', ('.env', b'A=1'))])
    assert r.json()['subidos'] == ['.env.example'] and len(r.json()['rechazados']) == 1
