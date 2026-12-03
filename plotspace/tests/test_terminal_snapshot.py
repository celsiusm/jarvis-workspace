"""Snapshot de shells (core/terminal_snapshot): un shell QUIETO desde su último
snapshot no se vuelve a capturar, y una carpeta de proyecto borrada en disco no
se resucita.

Medido en un sandbox con 12 shells ociosos: el poller hacía 12 `capture-pane`
de 800 líneas + 12 escrituras a disco cada 20 s (0,6 forks/s) sin que nada
cambiara. Ahora, con la foto de actividad del motor, cero."""
import os

from plotspace.core import terminal_snapshot as ts


class _MotorFalso:
    def __init__(self, actividad):
        self.actividad = actividad          # {sesión: epoch de la última salida}
        self.capturas = []

    def nombre_sesion(self, tid):
        return f'jarvis_{tid}'

    def actividad_panes(self, max_edad=0.0):
        return self.actividad

    def capturar(self, tid, lineas=None, con_escapes=False):
        self.capturas.append(tid)
        return f'$ echo hola {tid}\nhola {tid}\n'


def _preparar(monkeypatch, tmp_path, actividad, tids=(1, 2)):
    motor = _MotorFalso(actividad)
    monkeypatch.setattr(ts, 'backend', lambda: motor)
    monkeypatch.setattr(ts, '_shells_activos', lambda: [(t, str(tmp_path)) for t in tids])
    monkeypatch.setattr(ts, '_ultimo_snap', {})
    return motor


def test_hace_falta_snapshot_puro():
    # Nunca guardado / archivo borrado / actividad desconocida → capturar.
    assert ts.hace_falta_snapshot(100, None, True)
    assert ts.hace_falta_snapshot(100, 200.0, False)
    assert ts.hace_falta_snapshot(None, 200.0, True)
    # Salida en el MISMO segundo del snapshot o después → capturar (nunca una de menos).
    assert ts.hace_falta_snapshot(200, 200.5, True)
    assert ts.hace_falta_snapshot(300, 200.5, True)
    # Quieto desde antes del snapshot → no.
    assert not ts.hace_falta_snapshot(199, 200.5, True)


def test_shell_quieto_no_se_recaptura(monkeypatch, tmp_path):
    motor = _preparar(monkeypatch, tmp_path, {'jarvis_1': 1000, 'jarvis_2': 1000})
    assert ts._ronda_snapshots() == 2            # primera vez: los dos
    assert sorted(motor.capturas) == [1, 2]
    motor.capturas.clear()
    assert ts._ronda_snapshots() == 0            # nadie tuvo salida: cero forks
    assert motor.capturas == []
    # La 2 escribe algo → solo ella se recaptura.
    motor.actividad['jarvis_2'] = int(ts._ultimo_snap[2]) + 5
    assert ts._ronda_snapshots() == 1
    assert motor.capturas == [2]


def test_sin_foto_de_actividad_captura_como_antes(monkeypatch, tmp_path):
    motor = _preparar(monkeypatch, tmp_path, None)
    ts._ronda_snapshots()
    motor.capturas.clear()
    ts._ronda_snapshots()
    assert sorted(motor.capturas) == [1, 2]


def test_snapshot_borrado_se_reescribe(monkeypatch, tmp_path):
    motor = _preparar(monkeypatch, tmp_path, {'jarvis_1': 1000}, tids=(1,))
    ts._ronda_snapshots()
    os.remove(ts.ruta_snapshot(str(tmp_path), 1))
    motor.capturas.clear()
    assert ts._ronda_snapshots() == 1
    assert motor.capturas == [1]


def test_terminal_cerrada_sale_del_registro(monkeypatch, tmp_path):
    _preparar(monkeypatch, tmp_path, {'jarvis_1': 1000, 'jarvis_2': 1000})
    ts._ronda_snapshots()
    monkeypatch.setattr(ts, '_shells_activos', lambda: [(1, str(tmp_path))])
    ts._ronda_snapshots()
    assert set(ts._ultimo_snap) == {1}


def test_proyecto_borrado_en_disco_no_se_resucita(monkeypatch, tmp_path):
    borrado = os.path.join(str(tmp_path), 'proyecto-borrado')
    motor = _MotorFalso({'jarvis_7': 1000})
    monkeypatch.setattr(ts, 'backend', lambda: motor)
    assert ts._snapshot_uno(7, borrado) is False
    assert not os.path.exists(borrado)
    assert motor.capturas == []


if __name__ == '__main__':
    import pytest
    raise SystemExit(pytest.main([__file__, '-q']))
