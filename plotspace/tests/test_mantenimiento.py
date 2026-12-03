"""
Test: el janitor de plotspace/core/mantenimiento.py (logs viejos, clientes
tmux huérfanos, backups de la DB).
"""
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from plotspace.core import mantenimiento

# Estos tests verifican el argv EXACTO de tmux: desde F5·2 el default es el
# termhost, así que hay que pedir ese motor explícitamente (ver conftest).
pytestmark = pytest.mark.usefixtures('motor_tmux')


# ─── Logs por-terminal legado (Jarvis ya no los escribe; se borran al boot) ──

def test_borrar_logs_legado_solo_los_de_jarvis(tmp_path):
    logs = tmp_path / 'p1' / '.workspace' / 'logs'
    logs.mkdir(parents=True)
    for n in ('terminal_405_Claude_Code__2.log', 'terminal_405_Claude.log.1',
              'terminal_7_X.log'):
        (logs / n).write_text('x')
    (logs / 'notas-mias.txt').write_text('no tocar')
    assert mantenimiento.borrar_logs_legado([str(tmp_path / 'p1')]) == 3
    assert sorted(os.listdir(logs)) == ['notas-mias.txt'], 'lo ajeno queda'


def test_borrar_logs_legado_quita_la_carpeta_vacia_y_tolera_rutas_raras(tmp_path):
    logs = tmp_path / 'p1' / '.workspace' / 'logs'
    logs.mkdir(parents=True)
    (logs / 'terminal_1_A.log').write_text('x')
    n = mantenimiento.borrar_logs_legado([str(tmp_path / 'p1'), '', None,
                                          str(tmp_path / 'no-existe')])
    assert n == 1
    assert not logs.exists() and (tmp_path / 'p1' / '.workspace').exists()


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
