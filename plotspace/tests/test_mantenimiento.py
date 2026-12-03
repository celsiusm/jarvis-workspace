"""
Test: el janitor de plotspace/core/mantenimiento.py (logs viejos, clientes
tmux huérfanos, backups de la DB).
"""
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from plotspace.core import mantenimiento
from plotspace.core.mantenimiento import logs_a_purgar, _tid_de_log

# Estos tests verifican el argv EXACTO de tmux: desde F5·2 el default es el
# termhost, así que hay que pedir ese motor explícitamente (ver conftest).
pytestmark = pytest.mark.usefixtures('motor_tmux')


# ─── Janitor de logs (.workspace/logs crecía sin techo: 790MB medidos) ────────

def test_tid_de_log_parsea_id():
    assert _tid_de_log('terminal_405_Claude_Code__2.log') == 405
    assert _tid_de_log('terminal_405_Claude.log.1') == 405   # el .1 rotado también
    assert _tid_de_log('otra_cosa.txt') is None


def test_logs_purga_terminales_inactivas():
    ahora = 1000.0
    archivos = [
        {'path': 'terminal_1_X.log',   'mtime': 999.0, 'tid': 1},  # activa+reciente → queda
        {'path': 'terminal_2_Y.log',   'mtime': 999.0, 'tid': 2},  # inactiva → borrar
        {'path': 'terminal_2_Y.log.1', 'mtime': 999.0, 'tid': 2},  # inactiva (.1) → borrar
    ]
    borrar = logs_a_purgar(archivos, {1}, ahora, max_edad_s=10 * 86400)
    assert set(borrar) == {'terminal_2_Y.log', 'terminal_2_Y.log.1'}


def test_logs_purga_viejas_aunque_la_terminal_siga_activa():
    ahora = 30 * 86400
    archivos = [{'path': 'terminal_1_X.log', 'mtime': 0.0, 'tid': 1}]  # activa pero 30d sin tocar
    assert logs_a_purgar(archivos, {1}, ahora, max_edad_s=7 * 86400) == ['terminal_1_X.log']


def test_logs_activa_y_reciente_no_se_toca():
    ahora = 1000.0
    archivos = [{'path': 'terminal_1_X.log', 'mtime': 999.0, 'tid': 1}]
    assert logs_a_purgar(archivos, {1}, ahora, max_edad_s=7 * 86400) == []


def test_logs_archivo_sin_tid_solo_se_borra_si_viejo():
    ahora = 30 * 86400
    archivos = [
        {'path': 'raro.log',     'mtime': ahora - 100, 'tid': None},  # sin tid, reciente → queda
        {'path': 'viejo.log',    'mtime': 0.0,         'tid': None},  # sin tid, viejo → borrar
    ]
    assert logs_a_purgar(archivos, set(), ahora, max_edad_s=7 * 86400) == ['viejo.log']


# ── Janitor de huérfanos (post-mortem segfault tmux 2026-07-02) ──────────────

def test_parsear_etime_formatos():
    assert mantenimiento.parsear_etime('05:33') == 5 * 60 + 33
    assert mantenimiento.parsear_etime('21:08:56') == 21 * 3600 + 8 * 60 + 56
    assert mantenimiento.parsear_etime('1-12:10:58') == 86400 + 12 * 3600 + 10 * 60 + 58
    assert mantenimiento.parsear_etime('') == 0
    assert mantenimiento.parsear_etime('  00:07  ') == 7


def test_clientes_attach_muertos_solo_firma_exacta_y_sesion_inexistente():
    procesos = [
        (100, 'tmux attach-session -d -t jarvis_838'),   # sesión muerta → matar
        (101, 'tmux attach-session -d -t jarvis_929'),   # sesión viva → NO
        (102, 'tmux -C attach-session -t jarvis_838'),   # control-mode: otra firma → NO
        (103, 'vim tmux attach-session -d -t jarvis_9 x'),  # args con cola → NO (firma anclada)
        (104, 'grep tmux'),                               # cualquier otra cosa → NO
    ]
    assert mantenimiento.clientes_attach_muertos(procesos, ['jarvis_929']) == [100]
    # Sin sesiones vivas (server tmux muerto): TODOS los attach nuestros son basura.
    assert mantenimiento.clientes_attach_muertos(procesos, []) == [100, 101]


def test_huerfanos_pesados_detecta_la_firma_del_desastre_jest():
    jest = {'pid': 565514, 'ppid': 1, 'etime_s': 21 * 3600, 'cpu': 8.0,
            'args': 'node /home/user/proyectos/Derlis-APP/node_modules/.bin/jest src'}
    joven = dict(jest, pid=2, etime_s=120)                    # recién nacido → NO
    liviano = dict(jest, pid=3, cpu=0.5)                      # sin CPU → NO
    con_padre = dict(jest, pid=4, ppid=878)                   # hijo de uvicorn → NO
    ajeno = dict(jest, pid=5, args='node /usr/lib/algo.js')   # fuera de proyectos → NO
    out = mantenimiento.huerfanos_pesados([jest, joven, liviano, con_padre, ajeno])
    assert [p['pid'] for p in out] == [565514]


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
