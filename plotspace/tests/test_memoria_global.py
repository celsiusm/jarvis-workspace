"""
Test: semilla global cross-proyecto.

Cada proyecto nuevo del workspace arranca con .jarvis/memory/ VACÍA — enjambre
amnésico que va a re-tropezar con WSL, el puerto 3000 y el índice git
compartido. La semilla global inyecta esas lecciones de entorno (que valen
para CUALQUIER repo) al crear el proyecto, y una lección local se puede
PROMOVER a global para que los futuros proyectos la hereden.
"""
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from plotspace.core import memoria_global as mg


# ─── La semilla existe y es sana ─────────────────────────────────────────────

def test_semilla_tiene_lecciones_de_entorno():
    slugs = {m['slug'] for m in mg.SEMILLA}
    # las universales del enjambre en este entorno
    assert any('puerto' in s for s in slugs)
    assert any('git' in s for s in slugs)
    for m in mg.SEMILLA:
        assert m['slug'] and m['titulo'] and m['categoria'] and m['cuerpo']


def test_render_produce_frontmatter_valido():
    md = mg._render(mg.SEMILLA[0])
    assert md.startswith('---\n')
    assert 'estado: vigente' in md
    assert 'tags:' in md and 'categoria:' in md
    assert 'semilla-global' in md      # marca de procedencia


def test_render_fecha_dinamica():
    # la fecha era un literal '2026-07-10': una semilla nunca usada envejecía
    # hacia la cuarentena contra una fecha congelada
    from datetime import date
    md = mg._render(mg.SEMILLA[0])
    assert f'creado: {date.today().isoformat()}' in md
    md2 = mg._render(mg.SEMILLA[0], hoy='2026-01-05')
    assert 'creado: 2026-01-05' in md2


# ─── Sembrado idempotente, sin pisar ─────────────────────────────────────────

def test_sembrar_crea_las_memorias_en_proyecto_nuevo():
    with tempfile.TemporaryDirectory() as d:
        mdir = os.path.join(d, '.jarvis', 'memory')
        os.makedirs(mdir)
        n = mg.sembrar(d)
        assert n == len(mg.SEMILLA)
        for m in mg.SEMILLA:
            assert os.path.exists(os.path.join(mdir, m['slug'] + '.md'))


def test_sembrar_no_pisa_lo_existente():
    with tempfile.TemporaryDirectory() as d:
        mdir = os.path.join(d, '.jarvis', 'memory')
        os.makedirs(mdir)
        # un slug de la semilla ya existe con contenido propio del proyecto
        slug = mg.SEMILLA[0]['slug']
        propio = os.path.join(mdir, slug + '.md')
        with open(propio, 'w') as f:
            f.write('---\ntitulo: Mía\n---\n\nno tocar esto\n')
        mg.sembrar(d)
        assert open(propio).read() == '---\ntitulo: Mía\n---\n\nno tocar esto\n'


def test_sembrar_es_idempotente():
    with tempfile.TemporaryDirectory() as d:
        os.makedirs(os.path.join(d, '.jarvis', 'memory'))
        mg.sembrar(d)
        n2 = mg.sembrar(d)            # segunda vez: nada nuevo que crear
        assert n2 == 0


def test_sembrar_copia_lo_ya_promovido_del_store():
    """Promover se eliminó, pero lo que ya estaba en el store global se sigue
    sembrando (sin pisar)."""
    with tempfile.TemporaryDirectory() as d, tempfile.TemporaryDirectory() as store:
        os.makedirs(os.path.join(d, '.jarvis', 'memory'))
        with open(os.path.join(store, 'leccion-x.md'), 'w', encoding='utf-8') as f:
            f.write('---\ntitulo: X\n---\ncuerpo\n')
        mg.sembrar(d, store_dir=store)
        assert os.path.exists(os.path.join(d, '.jarvis', 'memory', 'leccion-x.md'))
        assert not hasattr(mg, 'promover') and not hasattr(mg, 'sugerir_promociones')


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
