"""The settings files of the CLIs belong to the person: Jarvis adds its hooks to them
and never leaves one empty, half written or without what it had."""
import json
import os

import pytest

from plotspace.core import cli_adapters, escritura, hooks_cli
from plotspace.routers import terminals

INSTALADORES = {
    'provenance': lambda p: hooks_cli.asegurar_hooks_provenance(p, 'python3 /r/scripts/jarvis_ops_hook.py'),
    'session': lambda p: terminals.asegurar_session_hook(p, 'python3 /r/scripts/jarvis_claude_hook.py'),
    'chat': lambda p: hooks_cli.asegurar_hooks_chat(p, '/r', (9, 0, 0)),
    'antigravity': lambda p: cli_adapters.asegurar_antigravity_hook('/r', p),
    'qwen': lambda p: cli_adapters.asegurar_qwen_hook('/r', p),
}


@pytest.mark.parametrize('nombre', INSTALADORES)
def test_un_archivo_ilegible_no_se_toca(tmp_path, nombre):
    # A trailing comma, a comment, or another program writing it right now.
    for contenido in ('{"model": "opus", "permissions": {"allow": ["Bash(ls)"]},}', '', '[1]'):
        p = tmp_path / 'settings.json'
        p.write_text(contenido)
        assert INSTALADORES[nombre](str(p)) is False
        assert p.read_text() == contenido


@pytest.mark.parametrize('nombre', INSTALADORES)
def test_un_corte_a_la_mitad_deja_el_de_antes(tmp_path, monkeypatch, nombre):
    p = tmp_path / 'settings.json'
    p.write_text('{"model": "opus"}')
    monkeypatch.setattr(escritura.os, 'replace', lambda *a: (_ for _ in ()).throw(OSError(28, 'no space left')))
    assert INSTALADORES[nombre](str(p)) is False
    assert json.loads(p.read_text()) == {'model': 'opus'}


@pytest.mark.parametrize('nombre', INSTALADORES)
def test_permisos_y_enlace_a_dotfiles_se_conservan(tmp_path, nombre):
    real = tmp_path / 'dotfiles.json'
    real.write_text('{"model": "opus"}')
    os.chmod(real, 0o600)
    p = tmp_path / 'settings.json'
    p.symlink_to(real)
    assert INSTALADORES[nombre](str(p)) is True
    assert p.is_symlink() and real.stat().st_mode & 0o777 == 0o600
    d = json.loads(real.read_text())
    assert d.pop('model') == 'opus' and d
