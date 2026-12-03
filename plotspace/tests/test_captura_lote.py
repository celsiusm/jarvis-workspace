"""Capturas EN LOTE: las pantallas que los pollers piden a la vez salen en UN
proceso tmux (core/pane_capture._Lote + TmuxBackend.capturar_varios).

Medido: cada cliente tmux cuesta ~2,7 ms de CPU en conectarse; con 6 agentes
trabajando, agent_watch gastaba ~18 ms de CPU por segundo en 6 capturas
sueltas, y en lote ~3 ms. El texto de cada pane tiene que ser IDÉNTICO al de
la captura suelta: agent_watch compara hashes entre ticks y un byte de
diferencia sería un "trabajando" falso."""
import asyncio
import os
import shutil
import subprocess
import tempfile

import pytest

from plotspace.core import pane_capture as pc
from plotspace.core import terminal_backend as tb


# ── el coalescedor (motor falso) ─────────────────────────────────────────────

class _MotorFalso:
    def __init__(self, faltan=()):
        self.lotes = []
        self.sueltas = []
        self.faltan = set(faltan)

    def capturar_varios(self, tids, lineas=None, unir=False):
        self.lotes.append(list(tids))
        self.unir_lote = unir
        return {t: f'pane {t}\n' for t in tids if t not in self.faltan}

    async def capturar_async(self, tid, lineas=None, unir=False):
        self.sueltas.append(tid)
        self.unir_suelta = unir
        return f'suelta {tid}\n'


def _con_motor(monkeypatch, motor):
    monkeypatch.setattr(pc, 'motor_terminales', lambda: motor)
    monkeypatch.setattr(pc, '_lote', pc._Lote())


def test_pedidas_a_la_vez_salen_en_un_lote(monkeypatch):
    motor = _MotorFalso()
    _con_motor(monkeypatch, motor)

    async def main():
        return await asyncio.gather(*[pc._capturar_directo(t) for t in (1, 2, 3, 4)])
    assert asyncio.run(main()) == ['pane 1\n', 'pane 2\n', 'pane 3\n', 'pane 4\n']
    assert motor.lotes == [[1, 2, 3, 4]] and motor.sueltas == []


def test_una_sola_pedida_va_suelta(monkeypatch):
    motor = _MotorFalso()
    _con_motor(monkeypatch, motor)
    assert asyncio.run(pc._capturar_directo(7)) == 'suelta 7\n'
    assert motor.lotes == [] and motor.sueltas == [7]


def test_la_que_el_lote_no_leyo_se_captura_sola(monkeypatch):
    motor = _MotorFalso(faltan={2})
    _con_motor(monkeypatch, motor)

    async def main():
        return await asyncio.gather(*[pc._capturar_directo(t) for t in (1, 2, 3)])
    assert asyncio.run(main()) == ['pane 1\n', 'suelta 2\n', 'pane 3\n']
    assert motor.sueltas == [2]


def test_motor_sin_lote_captura_como_antes(monkeypatch):
    class SinLote(_MotorFalso):
        def capturar_varios(self, tids, lineas=None, unir=False):
            return {}
    motor = SinLote()
    _con_motor(monkeypatch, motor)

    async def main():
        return await asyncio.gather(*[pc._capturar_directo(t) for t in (1, 2)])
    assert asyncio.run(main()) == ['suelta 1\n', 'suelta 2\n']


def test_lote_que_explota_no_cuelga_a_nadie(monkeypatch):
    class Roto(_MotorFalso):
        def capturar_varios(self, tids, lineas=None, unir=False):
            raise RuntimeError('tmux roto')

        async def capturar_async(self, tid, lineas=None, unir=False):
            raise RuntimeError('tmux roto')
    _con_motor(monkeypatch, Roto())

    async def main():
        return await asyncio.wait_for(
            asyncio.gather(*[pc._capturar_directo(t) for t in (1, 2)]), 2)
    assert asyncio.run(main()) == ['', '']


def test_cancelar_a_un_esperador_no_rompe_el_lote(monkeypatch):
    motor = _MotorFalso()
    _con_motor(monkeypatch, motor)

    async def main():
        t1 = asyncio.ensure_future(pc._capturar_directo(1))
        t2 = asyncio.ensure_future(pc._capturar_directo(2))
        await asyncio.sleep(0)
        t1.cancel()
        return await t2
    assert asyncio.run(main()) == 'pane 2\n'


def test_capturar_con_cache_usa_el_lote(monkeypatch):
    # El camino real de agent_watch: capturar(ttl) en gather → un lote.
    motor = _MotorFalso()
    _con_motor(monkeypatch, motor)

    async def nada(tid):
        return None
    monkeypatch.setattr(pc, '_actividad', nada)
    monkeypatch.setattr(pc, '_cache', {})
    monkeypatch.setattr(pc, '_locks', {})

    async def main():
        return await asyncio.gather(*[pc.capturar(t, ttl=0.9) for t in (11, 12, 13)])
    assert asyncio.run(main()) == ['pane 11\n', 'pane 12\n', 'pane 13\n']
    assert motor.lotes == [[11, 12, 13]]


# ── TmuxBackend.capturar_varios contra tmux REAL (socket privado) ────────────

@pytest.fixture
def tmux_privado(monkeypatch):
    if not shutil.which('tmux'):
        pytest.skip('sin tmux en el entorno')
    d = tempfile.mkdtemp(prefix='jtl')          # corto: el socket tiene tope de 108
    monkeypatch.setenv('TMUX_TMPDIR', d)
    monkeypatch.delenv('TMUX', raising=False)
    yield d
    subprocess.run(['tmux', 'kill-server'], capture_output=True)
    shutil.rmtree(d, ignore_errors=True)


def _sesion(tid, texto):
    r = subprocess.run(['tmux', 'new-session', '-d', '-s', f'jarvis_{tid}', '-x', '80', '-y', '10',
                        f"printf '{texto}\\n'; exec cat"], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr


def test_lote_real_es_identico_a_la_captura_suelta(tmux_privado):
    _sesion(901, 'hola uno ñandú ─ ✅')
    _sesion(903, 'hola tres')
    b = tb.TmuxBackend()
    for _ in range(50):                           # que el printf llegue al pane
        if 'tres' in (b.capturar(903) or '') and 'uno' in (b.capturar(901) or ''):
            break
        asyncio.run(asyncio.sleep(0.05))
    lote = b.capturar_varios([901, 902, 903], 120)   # la 902 no existe
    suelta_1 = asyncio.run(b.capturar_async(901, 120))
    suelta_3 = asyncio.run(b.capturar_async(903, 120))
    # Con -J (líneas partidas por el ancho, unidas) el lote también coincide.
    lote_j = b.capturar_varios([901, 903], 120, unir=True)
    assert lote_j[901] == asyncio.run(b.capturar_async(901, 120, unir=True))
    assert lote[901] == suelta_1 and 'ñandú ─ ✅' in lote[901]
    assert lote[903] == suelta_3 and 'hola tres' in lote[903]
    assert lote[902] is None
    # Todas muertas / tmux sin sesiones: nada en el lote, sin excepción.
    assert b.capturar_varios([990, 991]).get(990) is None


if __name__ == '__main__':
    raise SystemExit(pytest.main([__file__, '-q']))


def test_las_capturas_de_los_pollers_unen_las_lineas_partidas(monkeypatch):
    """Bandeja, dev_detect y el contexto del orquestador leen TEXTO: el lote y la
    captura suelta piden -J (si no, «thi s edit» partido por el ancho)."""
    motor = _MotorFalso(faltan={2})
    _con_motor(monkeypatch, motor)

    async def correr():
        return await asyncio.gather(pc._capturar_directo(1), pc._capturar_directo(2))
    a, b = asyncio.run(correr())
    assert motor.unir_lote is True and motor.unir_suelta is True
    assert a == 'pane 1\n' and b == 'suelta 2\n'
