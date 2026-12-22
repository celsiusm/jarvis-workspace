# plotspace/tests/test_codex_watch.py
"""Follows the rollouts of Codex and knows which terminal each one belongs to."""
import json

import pytest

from plotspace.core import codex_watch as cw
from plotspace.core.conversacion import vinculo


# ─── asignar_rollouts: rollout ↔ terminal por cwd + cercanía temporal ─────────

def test_un_rollout_un_terminal_mismo_cwd():
    asign = cw.asignar_rollouts(
        [{'path': 'r1', 'cwd': '/proj/a', 'ts': 100}],
        [{'tid': 5, 'cwd': '/proj/a', 'creada_ts': 98}])
    assert asign == {'r1': 5}


def test_sin_cwd_en_comun_no_asigna():
    asign = cw.asignar_rollouts(
        [{'path': 'r1', 'cwd': '/proj/a', 'ts': 100}],
        [{'tid': 5, 'cwd': '/otro', 'creada_ts': 100}])
    assert asign == {}


def test_dos_codex_mismo_proyecto_desempata_por_hora():
    """Dos Codex en el mismo cwd: cada rollout va al terminal creado más cerca
    en el tiempo (el rollout arranca ~cuando se creó la terminal)."""
    rollouts = [{'path': 'rA', 'cwd': '/p', 'ts': 100},
                {'path': 'rB', 'cwd': '/p', 'ts': 200}]
    terminales = [{'tid': 1, 'cwd': '/p', 'creada_ts': 205},
                  {'tid': 2, 'cwd': '/p', 'creada_ts': 102}]
    asign = cw.asignar_rollouts(rollouts, terminales)
    assert asign == {'rA': 2, 'rB': 1}      # rA↔#2 (100~102), rB↔#1 (200~205)


def test_un_terminal_no_toma_dos_rollouts():
    """Un rollout viejo de una sesión previa (mismo cwd) NO se le asigna al
    terminal si ya tomó el suyo (el más cercano). El viejo queda sin asignar."""
    rollouts = [{'path': 'viejo', 'cwd': '/p', 'ts': 10},
                {'path': 'actual', 'cwd': '/p', 'ts': 200}]
    terminales = [{'tid': 9, 'cwd': '/p', 'creada_ts': 198}]
    asign = cw.asignar_rollouts(rollouts, terminales)
    assert asign == {'actual': 9}           # 'viejo' queda afuera


# ─── ops_nuevas_de_rollout: lectura incremental por offset ────────────────────

_META = ('{"type":"session_meta","payload":{"id":"u","cwd":"/p"}}\n')
_PATCH = ('{"type":"event_msg","payload":{"type":"patch_apply_end","success":true,'
          '"changes":{"/p/x.py":{"type":"update","unified_diff":"@@ -1 +1 @@\\n-a\\n+b"}}}}\n')


def test_ops_nuevas_desde_cero(tmp_path):
    f = tmp_path / 'rollout.jsonl'
    f.write_text(_META + _PATCH, encoding='utf-8')
    ops, off = cw.ops_nuevas_de_rollout(str(f), 0)
    assert len(ops) == 1
    ruta, antes, despues, sobre = ops[0]
    assert ruta == '/p/x.py' and antes == 'a' and despues == 'b'
    assert off == len((_META + _PATCH).encode('utf-8'))


def test_ops_nuevas_solo_lo_agregado(tmp_path):
    f = tmp_path / 'rollout.jsonl'
    f.write_text(_META, encoding='utf-8')
    _, off = cw.ops_nuevas_de_rollout(str(f), 0)          # baseline: solo meta, 0 ops
    with open(f, 'a', encoding='utf-8') as fp:
        fp.write(_PATCH)
    ops, off2 = cw.ops_nuevas_de_rollout(str(f), off)
    assert len(ops) == 1 and off2 > off                   # solo el patch nuevo


def test_ops_nuevas_no_consume_linea_a_medias(tmp_path):
    f = tmp_path / 'rollout.jsonl'
    f.write_bytes(_META.encode('utf-8') + _PATCH.rstrip('\n').encode('utf-8'))  # sin \n final
    ops, off = cw.ops_nuevas_de_rollout(str(f), 0)
    assert len(ops) == 0                                  # el patch a medias no se consume
    assert off == len(_META.encode('utf-8'))              # el offset queda antes del patch


def test_ops_nuevas_archivo_inexistente_no_rompe(tmp_path):
    ops, off = cw.ops_nuevas_de_rollout(str(tmp_path / 'no-existe.jsonl'), 0)
    assert ops == [] and off == 0


# ─── Whose rollout: the process says it; folder + time only where it can't ────

@pytest.fixture
def casa(tmp_path, monkeypatch):
    cw.reset()
    dia = tmp_path / 'sessions' / '2026' / '01' / '02'
    dia.mkdir(parents=True)

    def rollout(uid, inicio='2099-01-01T00:00:00Z', cuerpo=_PATCH):
        r = dia / f'rollout-2026-01-02T00-00-00-{uid}.jsonl'
        r.write_text(json.dumps({'type': 'session_meta', 'payload': {'id': uid, 'cwd': '/p', 'timestamp': inicio}}) + '\n' + cuerpo, encoding='utf-8')
        return str(r)
    monkeypatch.setattr(vinculo, 'homes_codex', lambda: [str(tmp_path)])
    rollout.guardadas = []
    monkeypatch.setattr(vinculo, 'guardar', lambda tid, s: rollout.guardadas.append((tid, s)))
    yield rollout
    cw.reset()


def test_el_proceso_dice_de_quien_es_y_la_carpeta_solo_completa(casa, monkeypatch):
    a, b, c = casa('a' * 8), casa('b' * 8), casa('c' * 8)
    monkeypatch.setattr(vinculo, 'rollouts_abiertos', lambda tid: [('a' * 8, a), ('b' * 8, b)] if tid == 1 else [])
    asign = cw._asignar([{'tid': 1, 'cwd': '/p', 'creada_ts': 0}, {'tid': 2, 'cwd': '/p', 'creada_ts': 0}])
    assert asign == {a: (1, True), b: (1, True), c: (2, False)}      # `b`: a sub-agent of the same process
    assert casa.guardadas == [(1, 'a' * 8)]


def test_una_sesion_nueva_se_cuenta_entera_y_una_vieja_o_dudosa_no(casa):
    nueva, vieja = casa('a' * 8), casa('b' * 8, inicio='2020-01-01T00:00:00Z')
    assert cw._desde(nueva, True) == 0
    assert cw._desde(vieja, True) > 0 and cw._desde(nueva, False) > 0


# ─── One Codex per terminal, only in the versions that know the option ────────

def _codex(tmp_path, salida, codigo=0):
    b = tmp_path / 'codex'
    b.write_text(f'#!/bin/sh\necho "{salida}"\nexit {codigo}\n')
    b.chmod(0o755)
    return str(tmp_path)


def test_cada_terminal_con_su_codex(tmp_path, monkeypatch):
    monkeypatch.setattr(cw, '_conocidos', {})
    d = _codex(tmp_path, 'daemon_auto_start   stable   true')
    assert cw.con_opciones('codex', path=d) == 'codex --disable daemon_auto_start'
    assert cw.con_opciones('set -m; codex resume --last', path=d) == 'set -m; codex --disable daemon_auto_start resume --last'
    assert cw.con_opciones('claude --resume codex', path=d) == 'claude --resume codex' and cw.con_opciones(None) is None


@pytest.mark.parametrize('salida,codigo', [('shell_tool stable true', 0), ('daemon_auto_start', 2)])
def test_a_una_version_que_no_la_conoce_no_se_le_pasa(tmp_path, monkeypatch, salida, codigo):
    monkeypatch.setattr(cw, '_conocidos', {})
    assert cw.con_opciones('codex', path=_codex(tmp_path, salida, codigo)) == 'codex'
    assert cw.con_opciones('codex', path=str(tmp_path / 'nada')) == 'codex'


if __name__ == '__main__':
    import sys
    import pytest
    sys.exit(pytest.main([__file__, '-q']))
