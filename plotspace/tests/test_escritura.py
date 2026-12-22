"""core/escritura.py: a file is either the old one or the new one, never half."""
import os
import stat

import pytest

from plotspace.core import escritura as E


def _archivos(d):
    return [n for n in os.listdir(d) if not n.startswith('jarvis-test')]


def test_reemplaza_y_conserva_permisos(tmp_path):
    f = tmp_path / 'run.sh'
    f.write_bytes(b'viejo')
    os.chmod(f, 0o750)
    E.escribir_atomico(str(f), b'nuevo')
    assert f.read_bytes() == b'nuevo' and stat.S_IMODE(f.stat().st_mode) == 0o750
    assert _archivos(tmp_path) == ['run.sh']            # no leftovers


def test_archivo_nuevo_con_los_permisos_de_siempre(tmp_path):
    vieja = os.umask(0o022)
    try:
        E.escribir_atomico(str(tmp_path / 'a' / 'b.txt'), b'x')
        E.escribir_atomico(str(tmp_path / 'secreto'), b'x', modo=0o600)
    finally:
        os.umask(vieja)
    assert stat.S_IMODE((tmp_path / 'a' / 'b.txt').stat().st_mode) == 0o644
    assert stat.S_IMODE((tmp_path / 'secreto').stat().st_mode) == 0o600


def test_un_corte_a_la_mitad_deja_el_viejo(tmp_path, monkeypatch):
    f = tmp_path / 'settings.json'
    f.write_bytes(b'{"mio": 1}')
    monkeypatch.setattr(E.os, 'replace', lambda *a: (_ for _ in ()).throw(OSError(28, 'disco lleno')))
    with pytest.raises(OSError):
        E.escribir_atomico(str(f), b'{')
    assert f.read_bytes() == b'{"mio": 1}' and _archivos(tmp_path) == ['settings.json']


def test_un_enlace_sigue_siendo_enlace(tmp_path):
    # ~/.claude/settings.json is often a link into a dotfiles repo.
    real = tmp_path / 'dotfiles.json'
    real.write_bytes(b'1')
    enlace = tmp_path / 'settings.json'
    enlace.symlink_to(real)
    E.escribir_atomico(str(enlace), b'2')
    assert enlace.is_symlink() and real.read_bytes() == b'2'


def test_un_enlace_duro_no_se_separa(tmp_path):
    a, b = tmp_path / 'a', tmp_path / 'b'
    a.write_bytes(b'1')
    os.link(a, b)
    E.escribir_atomico(str(a), b'2')
    assert b.read_bytes() == b'2'


def test_archivo_de_otra_persona_sigue_siendo_suyo(tmp_path, monkeypatch):
    f = tmp_path / 'a'
    f.write_bytes(b'uno')
    monkeypatch.setattr(E.os, 'chown', lambda *a: (_ for _ in ()).throw(PermissionError(1, 'no')))
    inodo = f.stat().st_ino
    E.escribir_atomico(str(f), b'2')
    assert f.read_bytes() == b'2' and f.stat().st_ino == inodo and _archivos(tmp_path) == ['a']


def test_carpeta_donde_no_se_puede_crear_nada(tmp_path, monkeypatch):
    # The file can be written although its folder can't.
    f = tmp_path / 'a'
    f.write_bytes(b'uno')
    monkeypatch.setattr(E.os, 'open', lambda *a: (_ for _ in ()).throw(PermissionError(13, 'no')))
    E.escribir_atomico(str(f), b'2')
    assert f.read_bytes() == b'2'
