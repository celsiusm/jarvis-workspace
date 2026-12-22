"""
Test: memoria_lint — lo que Jarvis lee de las notas sin gastar un token: el janitor
(INDEX, auto-archivo opt-in) y las notas parecidas al escribir una nueva.
"""
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from plotspace.tests._harness import fresh_db
from plotspace.core.database import get_db


def _mem(d, slug, cuerpo, front=''):
    mdir = os.path.join(d, '.jarvis', 'memory')
    os.makedirs(mdir, exist_ok=True)
    with open(os.path.join(mdir, slug + '.md'), 'w', encoding='utf-8') as f:
        f.write(f"---\ntitulo: {slug}\n{front}---\n\n{cuerpo}\n")


# ─── janitor: regenera INDEX de todos los proyectos con memoria ──────────────

def test_mantener_memorias_regenera_index():
    from plotspace.core.mantenimiento import mantener_memorias

    fresh_db()
    with tempfile.TemporaryDirectory() as d:
        conn = get_db()
        try:
            conn.execute("INSERT INTO projects (id, nombre, ruta, fecha_creacion, ultimo_acceso) "
                         "VALUES (1, 'p', ?, '2026-07-10', '2026-07-10')", (d,))
            conn.commit()
        finally:
            conn.close()
        _mem(d, 'nueva-memoria', 'cuerpo')
        # sin INDEX todavía: el janitor lo crea derivado de los archivos
        r = mantener_memorias()
        assert r['proyectos'] >= 1
        idx = open(os.path.join(d, '.jarvis', 'memory', 'INDEX.md')).read()
        assert '[[nueva-memoria]]' in idx


def test_el_janitor_no_archiva_solo_por_default(monkeypatch):
    """MEMORIA_AUTOARCHIVO arranca APAGADO: el janitor no reescribe por su
    cuenta archivos en el repo de la gente. Con =on vuelve a archivar."""
    from plotspace.core.mantenimiento import mantener_memorias
    monkeypatch.delenv('MEMORIA_AUTOARCHIVO', raising=False)
    fresh_db()
    with tempfile.TemporaryDirectory() as d:
        conn = get_db()
        try:
            conn.execute("INSERT INTO projects (id, nombre, ruta, fecha_creacion, ultimo_acceso) "
                         "VALUES (1, 'p', ?, '2026-07-10', '2026-07-10')", (d,))
            conn.commit()
        finally:
            conn.close()
        _mem(d, 'anciana', 'cuerpo', front='creado: 2020-01-01\ntags: [a]\nestado: vigente\n')
        archivo = os.path.join(d, '.jarvis', 'memory', 'anciana.md')
        antes = open(archivo).read()
        mantener_memorias()
        assert open(archivo).read() == antes
        monkeypatch.setenv('MEMORIA_AUTOARCHIVO', 'on')
        mantener_memorias()
        assert 'estado: archivo' in open(archivo).read()


# ─── similares(): la señal de reconciliación para crear_memoria ──────────────

def test_similares_encuentra_memoria_del_mismo_tema():
    from plotspace.core.memoria_lint import similares
    with tempfile.TemporaryDirectory() as d:
        _mem(d, 'flow-control-watermark',
             'El flow-control de websockets usa watermark adaptativo por '
             'visibilidad para no floodear xterm bajo flood de output',
             front='tags: [t]\nestado: vigente\n')
        _mem(d, 'radio-cola', 'La radio persiste la cola de youtube',
             front='tags: [radio]\nestado: vigente\n')
        s = similares(d, 'descubrí que el watermark del flow-control de los '
                         'websockets se adapta por visibilidad de xterm')
        assert s and s[0] == 'flow-control-watermark'
        assert 'radio-cola' not in s


def test_similares_texto_nuevo_devuelve_vacio():
    from plotspace.core.memoria_lint import similares
    with tempfile.TemporaryDirectory() as d:
        _mem(d, 'flow-control', 'watermark adaptativo por visibilidad',
             front='tags: [t]\nestado: vigente\n')
        assert similares(d, 'el updater versiona con canary y os.execv') == []


# ─── auto-archivo: la salud EJECUTA lo reversible ────────────────────────────

def test_auto_archivar_solo_viejas_sin_uso():
    from plotspace.core.memoria_lint import auto_archivar
    with tempfile.TemporaryDirectory() as d:
        _mem(d, 'anciana-olvidada', 'cuerpo', front='creado: 2026-01-01\ntags: [a]\nestado: vigente\n')
        _mem(d, 'anciana-usada', 'cuerpo', front='creado: 2026-01-01\ntags: [a]\nestado: vigente\n')
        _mem(d, 'fresca', 'cuerpo', front='creado: 2026-07-01\ntags: [a]\nestado: vigente\n')
        _mem(d, 'lapida-vieja', 'cuerpo', front='creado: 2026-01-01\ntags: [a]\nestado: lapida\n')
        r = auto_archivar(d, hoy='2026-07-19', usados={'anciana-usada'}, dias_extra=30)
        assert r == ['anciana-olvidada']
        src = open(os.path.join(d, '.jarvis', 'memory', 'anciana-olvidada.md')).read()
        assert 'estado: archivo' in src and 'archivado-auto: 2026-07-19' in src
        # las demás intactas
        assert 'estado: vigente' in open(os.path.join(d, '.jarvis', 'memory', 'fresca.md')).read()
        assert 'estado: lapida' in open(os.path.join(d, '.jarvis', 'memory', 'lapida-vieja.md')).read()


def test_auto_archivar_respeta_la_gracia():
    from plotspace.core.memoria_lint import auto_archivar
    with tempfile.TemporaryDirectory() as d:
        # 70 días: pasada la cuarentena (60) pero DENTRO de la gracia (60+30)
        _mem(d, 'en-gracia', 'cuerpo', front='creado: 2026-05-10\ntags: [a]\nestado: vigente\n')
        assert auto_archivar(d, hoy='2026-07-19', dias_extra=30) == []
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
