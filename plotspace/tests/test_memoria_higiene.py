"""
Test: higiene del sistema de memoria compartida (.jarvis/memory/).

El router de memoria no tenía NINGÚN test. Esta suite cubre la capa Higiene:
  - _parsear: comillas YAML fuera del título + campos actualizado/estado
  - INDEX.md enriquecido (tags · fecha) con marca [OUTDATED]/[REMOVED]
  - _regenerar_index compara antes de escribir (cero churn de mtime/git)
  - PUT bumpea `actualizado:` en el frontmatter
"""
import os
import sys
import tempfile
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from plotspace.tests._harness import fresh_db
from plotspace.core.database import get_db
from plotspace.routers import memory as mem


def _crear_memoria(d, slug, titulo='Título', tags='a, b', creado='2026-07-01',
                   extra_front='', cuerpo='Cuerpo de la memoria.'):
    mdir = os.path.join(d, '.jarvis', 'memory')
    os.makedirs(mdir, exist_ok=True)
    with open(os.path.join(mdir, slug + '.md'), 'w', encoding='utf-8') as f:
        f.write(f"---\ntitulo: {titulo}\ntags: [{tags}]\ncreado: {creado}\n"
                f"autor: test\n{extra_front}---\n\n{cuerpo}\n")


# ─── _parsear: comillas + campos nuevos ──────────────────────────────────────

def test_parsear_stripea_comillas_del_titulo():
    p = mem._parsear('x', '---\ntitulo: "Con comillas YAML"\n---\ncuerpo')
    assert p['titulo'] == 'Con comillas YAML'
    p2 = mem._parsear('x', "---\ntitulo: 'Simples'\n---\ncuerpo")
    assert p2['titulo'] == 'Simples'


def test_parsear_lee_actualizado_y_estado():
    src = ('---\ntitulo: T\ntags: [a]\ncreado: 2026-06-01\n'
           'actualizado: 2026-07-09\nestado: obsoleta\n---\ncuerpo')
    p = mem._parsear('x', src)
    assert p['actualizado'] == '2026-07-09'
    assert p['estado'] == 'obsoleta'


def test_parsear_defaults_vigente_sin_actualizado():
    p = mem._parsear('x', '---\ntitulo: T\n---\ncuerpo')
    assert p['estado'] == 'vigente'
    assert p['actualizado'] == ''


# ─── INDEX enriquecido ───────────────────────────────────────────────────────

def test_index_enriquecido_con_tags_y_fecha():
    with tempfile.TemporaryDirectory() as d:
        _crear_memoria(d, 'mi-memoria', titulo='Gotcha del preview',
                       tags='preview, xterm', creado='2026-07-01')
        mem._regenerar_index(d)
        idx = open(os.path.join(d, '.jarvis', 'memory', 'INDEX.md')).read()
        linea = next(l for l in idx.splitlines() if 'mi-memoria' in l)
        assert '[[mi-memoria]]' in linea
        assert 'Gotcha del preview' in linea
        assert '#preview' in linea and '#xterm' in linea
        assert '2026-07-01' in linea


def test_index_marca_obsoletas_y_prefiere_actualizado():
    with tempfile.TemporaryDirectory() as d:
        _crear_memoria(d, 'vieja', titulo='Ya no aplica',
                       extra_front='estado: obsoleta\nactualizado: 2026-07-08\n')
        mem._regenerar_index(d)
        idx = open(os.path.join(d, '.jarvis', 'memory', 'INDEX.md')).read()
        linea = next(l for l in idx.splitlines() if 'vieja' in l)
        assert '[OUTDATED]' in linea
        assert '2026-07-08' in linea      # gana actualizado sobre creado


def test_regenerar_no_escribe_si_no_cambio():
    with tempfile.TemporaryDirectory() as d:
        _crear_memoria(d, 'estable')
        mem._regenerar_index(d)
        path = os.path.join(d, '.jarvis', 'memory', 'INDEX.md')
        os.utime(path, (100.0, 100.0))    # mtime viejo reconocible
        mem._regenerar_index(d)           # sin cambios → NO debe reescribir
        assert os.path.getmtime(path) == 100.0, "regeneró sin cambios (churn de mtime/git)"


# ─── _bumpear_actualizado (puro) + PUT ───────────────────────────────────────

def test_bumpear_actualizado_inserta_y_reemplaza():
    hoy = '2026-07-10'
    sin = '---\ntitulo: T\ncreado: 2026-06-01\n---\n\ncuerpo\n'
    out = mem._bumpear_actualizado(sin, hoy)
    assert 'actualizado: 2026-07-10' in out
    assert out.index('creado:') < out.index('actualizado:')

    con = '---\ntitulo: T\nactualizado: 2026-01-01\n---\ncuerpo\n'
    out2 = mem._bumpear_actualizado(con, hoy)
    assert 'actualizado: 2026-07-10' in out2
    assert 'actualizado: 2026-01-01' not in out2


def test_bumpear_sin_frontmatter_no_toca():
    txt = 'solo cuerpo sin frontmatter\n'
    assert mem._bumpear_actualizado(txt, '2026-07-10') == txt


def test_put_bumpea_actualizado_en_disco():
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    fresh_db()
    with tempfile.TemporaryDirectory() as d:
        conn = get_db()
        try:
            conn.execute("INSERT INTO projects (id, nombre, ruta, fecha_creacion, ultimo_acceso) "
                         "VALUES (1, 'p', ?, '2026-07-10', '2026-07-10')", (d,))
            conn.commit()
        finally:
            conn.close()
        _crear_memoria(d, 'para-editar')

        app = FastAPI()
        app.include_router(mem.router)
        client = TestClient(app)
        r = client.put('/api/projects/1/memory/para-editar', json={
            'contenido': '---\ntitulo: Editada\ncreado: 2026-07-01\n---\n\nNuevo cuerpo.\n'})
        assert r.status_code == 200

        src = open(os.path.join(d, '.jarvis', 'memory', 'para-editar.md')).read()
        hoy = datetime.now().strftime('%Y-%m-%d')
        assert f'actualizado: {hoy}' in src


# ─── Categorías: parser + INDEX agrupado ─────────────────────────────────────

def test_resumen_del_frontmatter_y_sigue_al_texto():
    from plotspace.routers.memory import _parsear, _renovar_resumen
    nota = '---\ntitulo: Puertos\nresumen: {r}\n---\n\n{c}\n'
    assert _parsear('a', nota.format(r='El 3000 no', c='otra cosa'))['resumen'] == 'El 3000 no'
    assert _parsear('a', '---\ntitulo: Puertos\n---\n\n# T\n\nprimera línea\n')['resumen'] == 'primera línea'
    viejo = nota.format(r='uno', c='uno')
    # el resumen era la primera línea: sigue a la primera línea nueva…
    assert 'resumen: dos\n' in _renovar_resumen(viejo, nota.format(r='uno', c='dos'))
    # …uno escrito a mano no se toca, y una nota sin frontmatter tampoco
    a_mano = nota.format(r='a mano', c='dos')
    assert _renovar_resumen(nota.format(r='a mano', c='uno'), a_mano) == a_mano
    assert _renovar_resumen('uno', 'dos') == 'dos'


def test_parser_lee_categoria_explicita():
    p = mem._parsear('x', '---\ntitulo: T\ncategoria: backend\n---\ncuerpo')
    assert p['categoria'] == 'backend'


def test_parser_autoclasifica_si_falta_categoria():
    p = mem._parsear('docker-compose-arranque', '---\ntitulo: T\ntags: [deploy]\n---\ncuerpo')
    assert p['categoria'] == 'infra'
    # y marca que fue inferida (no explícita) para que el lint la pueda señalar
    assert p['categoria_explicita'] is False


def test_index_agrupado_por_categoria():
    with tempfile.TemporaryDirectory() as d:
        _crear_memoria(d, 'mem-term', titulo='Cosa de backend',
                       extra_front='categoria: backend\n')
        _crear_memoria(d, 'mem-voz', titulo='Cosa de datos',
                       extra_front='categoria: datos\n')
        mem._regenerar_index(d)
        idx = open(os.path.join(d, '.jarvis', 'memory', 'INDEX.md')).read()
        # encabezados de categoría presentes
        assert mem.mcat.nombre('backend') in idx
        assert mem.mcat.nombre('datos') in idx
        # cada memoria bajo su encabezado (backend aparece antes que datos en el orden)
        assert idx.index('mem-term') < idx.index('mem-voz')
        # el encabezado de backend viene antes que su memoria
        assert idx.index(mem.mcat.nombre('backend')) < idx.index('mem-term')


def test_index_con_las_categorias_del_proyecto():
    """El INDEX agrupa con la lista del PROYECTO (.jarvis/categorias.json)."""
    import json
    with tempfile.TemporaryDirectory() as d:
        _crear_memoria(d, 'mem-tmux', titulo='Cosa de tmux', extra_front='categoria: terminales\n')
        with open(os.path.join(d, '.jarvis', 'categorias.json'), 'w') as f:
            json.dump([{'id': 'terminales', 'nombre': 'Terminals & tmux', 'keywords': ['tmux']}], f)
        mem._regenerar_index(d)
        idx = open(os.path.join(d, '.jarvis', 'memory', 'INDEX.md')).read()
        assert '## Terminals & tmux (1)' in idx


def test_asegurar_memoria_no_siembra_la_memoria_global_y_el_index_no_miente(tmp_path):
    """Las notas del dueño (en castellano, de WSL) ya no se escriben en los
    proyectos de nadie; y el INDEX se rehace en el momento: decía «vacía
    todavía» con el scan ya escrito hasta que pasaba el janitor (B8)."""
    (tmp_path / 'package.json').write_text('{"scripts": {"dev": "vite"}, '
                                           '"devDependencies": {"vite": "5"}}')
    mem.asegurar_memoria_proyecto(str(tmp_path))
    mdir = tmp_path / '.jarvis' / 'memory'
    notas = sorted(p.name for p in mdir.iterdir())
    assert notas == ['INDEX.md', 'stack-y-comandos.md'], notas
    idx = (mdir / 'INDEX.md').read_text()
    assert 'stack-y-comandos' in idx and 'No notes yet' not in idx


# ─── Una nota de un agente: `# Título`, una frase, detalle ───────────────────

def test_una_nota_sin_frontmatter_vale(tmp_path):
    """What the block asks for. The title comes from `# Title`, not from the file name."""
    from plotspace.core import memoria_recall
    mdir = tmp_path / '.jarvis' / 'memory'
    mdir.mkdir(parents=True)
    (mdir / 'pagos-webhook.md').write_text(
        '# The payments webhook retries\n\nIt calls twice: use the event id.\n\nDetails.\n', encoding='utf-8')
    n = mem._listar(str(tmp_path))[0]
    assert (n['titulo'], n['resumen'], n['estado']) == \
        ('The payments webhook retries', 'It calls twice: use the event id.', 'vigente')
    mem._regenerar_index(str(tmp_path))
    idx = (mdir / 'INDEX.md').read_text(encoding='utf-8')
    assert idx.startswith('# Project notes\n') and '[[pagos-webhook]] — The payments webhook retries' in idx
    r = memoria_recall.indexar(str(tmp_path))[0]
    assert (r['titulo'], r['resumen']) == ('The payments webhook retries', 'It calls twice: use the event id.')


# ─── Estado `archivo`: fuera del INDEX y del recall, sin borrar ──────────────

def test_archivadas_fuera_del_index_con_conteo():
    with tempfile.TemporaryDirectory() as d:
        _crear_memoria(d, 'viva', titulo='Viva')
        _crear_memoria(d, 'cronica-vieja', titulo='Crónica',
                       extra_front='estado: archivo\n')
        mem._regenerar_index(d)
        idx = open(os.path.join(d, '.jarvis', 'memory', 'INDEX.md')).read()
        assert '[[viva]]' in idx
        assert '[[cronica-vieja]]' not in idx, "las archivadas no ensucian el INDEX"
        assert '1 archived' in idx            # el conteo queda visible al pie


def test_archivadas_fuera_del_recall():
    from plotspace.core.memoria_recall import relevantes
    with tempfile.TemporaryDirectory() as d:
        mdir = os.path.join(d, '.jarvis', 'memory')
        os.makedirs(mdir)
        with open(os.path.join(mdir, 'archivada.md'), 'w') as f:
            f.write('---\ntitulo: A\ntags: [x]\nestado: archivo\n---\n\n'
                    'Cita `plotspace/main.py` con fuerza.\n')
        assert relevantes(d, ['plotspace/main.py'], 'tocar main') == []


def test_asegurar_memoria_no_toca_claude_md_ni_agents_md():
    """La memoria se prepara (carpeta + INDEX); las instrucciones a los agentes
    van en el bloque único de core/protocolo_proyecto.py."""
    with tempfile.TemporaryDirectory() as d:
        with open(os.path.join(d, 'CLAUDE.md'), 'w') as f:
            f.write('# Mi proyecto\n')
        mem.asegurar_memoria_proyecto(d)
        assert open(os.path.join(d, 'CLAUDE.md')).read() == '# Mi proyecto\n'
        assert not os.path.exists(os.path.join(d, 'AGENTS.md'))
        assert os.path.isfile(os.path.join(d, '.jarvis', 'memory', 'INDEX.md'))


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
