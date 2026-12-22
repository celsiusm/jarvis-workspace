"""core/subidas.py: what the person drops on a terminal or a chat (screenshots, clips)
is theirs: nobody else on the machine reads it, and it doesn't stay forever."""
import os
import stat
import tempfile
import time

import pytest

from plotspace.core import subidas


@pytest.fixture(autouse=True)
def lugar(tmp_path, monkeypatch):
    monkeypatch.setattr(subidas, 'ruta_data', lambda *p: str(tmp_path / 'data' / os.path.join(*p)))
    monkeypatch.setattr(tempfile, 'tempdir', str(tmp_path / 'tmp'))
    (tmp_path / 'tmp').mkdir()
    return tmp_path


def test_solo_lo_ve_la_persona(lugar):
    vieja = os.umask(0o022)
    try:
        with subidas.abrir('t7_captura de pantalla.png') as f:
            f.write(b'png')
    finally:
        os.umask(vieja)
    assert f.name.startswith(str(lugar / 'data' / 'subidas') + os.sep)
    assert f.name.endswith('_t7_captura_de_pantalla.png')      # safe to paste in a terminal
    assert stat.S_IMODE(os.stat(os.path.dirname(f.name)).st_mode) == 0o700
    assert stat.S_IMODE(os.stat(f.name).st_mode) == 0o600


def test_una_carpeta_que_ya_estaba_abierta_se_cierra(lugar):
    os.makedirs(lugar / 'data' / 'subidas', mode=0o755)
    assert stat.S_IMODE(os.stat(subidas.carpeta()).st_mode) == 0o700


def test_dos_con_el_mismo_nombre_no_se_pisan():
    with subidas.abrir('a.png') as a, subidas.abrir('a.png') as b:
        assert a.name != b.name


def test_un_nombre_raro_no_sale_de_la_carpeta():
    for nombre in ('../../x.png', '/etc/passwd', '', '..', 'a' * 300 + '.png'):
        with subidas.abrir(nombre) as f:
            assert os.path.dirname(f.name) == subidas.carpeta() and len(os.path.basename(f.name)) < 120
    assert f.name.endswith('.png')


def _hace(ruta, dias):
    t = time.time() - dias * 86400
    os.utime(ruta, (t, t))


def test_lo_viejo_se_borra(lugar):
    with subidas.abrir('viejo.png') as v, subidas.abrir('nuevo.png') as n:
        pass
    _hace(v.name, subidas.DIAS + 1)
    assert subidas.limpiar() == 1
    assert os.listdir(subidas.carpeta()) == [os.path.basename(n.name)]


def test_si_ocupan_demasiado_se_van_los_mas_viejos(monkeypatch):
    monkeypatch.setattr(subidas, 'TOPE_BYTES', 25)
    rutas = []
    for i in range(4):
        with subidas.abrir(f'{i}.mp4') as f:
            f.write(b'x' * 10)
        _hace(f.name, 3 - i / 2)
        rutas.append(f.name)
    subidas.limpiar()
    assert [os.path.exists(r) for r in rutas] == [False, False, True, True]


def test_lo_que_quedo_en_el_temporal_del_sistema_tambien_se_va(lugar):
    tmp = lugar / 'tmp'
    (tmp / 'jarvis_uploads').mkdir()
    for r in (tmp / 'jarvis_uploads' / 't1_a.png', tmp / 'jarvis-orq-img-abc.png'):
        r.write_bytes(b'x')
        _hace(r, 2)
    (tmp / 'ajeno.png').write_bytes(b'x')
    _hace(tmp / 'ajeno.png', 90)
    subidas.limpiar()
    assert os.listdir(tmp) == ['ajeno.png']


def test_limpiar_sin_nada():
    assert subidas.limpiar() == 0
