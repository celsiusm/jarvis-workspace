"""
Test: categorías de la memoria compartida — las de CADA proyecto.

Cada memoria pertenece a UNA categoría. El campo `categoria:` es explícito; si
falta (o no es de la lista del proyecto), se auto-clasifica por tags/slug, y lo
que no matchea queda 'sin-clasificar' (el lint lo marca).

Antes la lista era la de Jarvis (terminales, voz, cuentas, desktop…) y se
imponía en el proyecto de cualquiera. Ahora: un juego chico y genérico por
defecto, y cada proyecto lo reemplaza con su `.jarvis/categorias.json` — como
hace este repo con las suyas.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from plotspace.core import memoria_categorias as cat

RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def _override(tmp_path, datos):
    d = tmp_path / '.jarvis'
    d.mkdir(exist_ok=True)
    (d / 'categorias.json').write_text(json.dumps(datos), encoding='utf-8')
    return str(tmp_path)


# ─── Por defecto: genéricas, ninguna de Jarvis ───────────────────────────────

def test_las_genericas_por_defecto():
    assert cat.ids() == ['arquitectura', 'backend', 'frontend', 'datos', 'infra',
                         'entorno', 'producto', 'decisiones']
    for de_jarvis in ('terminales', 'voz', 'cuentas', 'desktop', 'swarm', 'preview'):
        assert not cat.es_valida(de_jarvis), de_jarvis


def test_es_categoria_valida():
    assert cat.es_valida('backend')
    assert cat.es_valida('sin-clasificar')      # el fallback siempre vale
    assert not cat.es_valida('inventada')


def test_un_proyecto_sin_override_usa_las_genericas(tmp_path):
    assert cat.ids(str(tmp_path)) == cat.ids()
    assert cat.nombre('datos', str(tmp_path)) == 'Data'


# ─── Este repo: su override conserva sus categorías de siempre ───────────────

def test_este_repo_tiene_sus_categorias():
    ids = cat.ids(RAIZ)
    for esperada in ('terminales', 'ui', 'swarm', 'diseno', 'preview',
                     'cuentas', 'voz', 'desktop', 'entorno', 'producto'):
        assert esperada in ids
    assert cat.nombre('terminales', RAIZ) == 'Terminales & tmux'
    assert cat.clasificar(['terminales', 'tmux'], 'x', RAIZ) == 'terminales'
    assert cat.clasificar([], 'preview-pestanas', RAIZ) == 'preview'
    assert cat.clasificar(['frontend', 'css', 'ui', 'tmux'], 'x', RAIZ) == 'ui'


# ─── Override de un proyecto ─────────────────────────────────────────────────

def test_override_del_proyecto(tmp_path):
    ruta = _override(tmp_path, [{'id': 'pagos', 'nombre': 'Pagos', 'keywords': ['stripe']},
                                {'id': 'auth', 'nombre': 'Auth', 'keywords': ['jwt']}])
    assert cat.ids(ruta) == ['pagos', 'auth']
    assert cat.es_valida('pagos', ruta) and not cat.es_valida('backend', ruta)
    assert cat.clasificar(['stripe'], 'x', ruta) == 'pagos'
    assert cat.clasificar([], 'auth-tokens', ruta) == 'auth', 'el id cuenta como keyword'


def test_override_roto_o_vacio_cae_a_las_genericas(tmp_path):
    (tmp_path / '.jarvis').mkdir()
    (tmp_path / '.jarvis' / 'categorias.json').write_text('{no es json', encoding='utf-8')
    assert cat.ids(str(tmp_path)) == cat.ids()
    otro = tmp_path / 'b'
    otro.mkdir()
    assert cat.ids(_override(otro, [])) == cat.ids()
    raro = tmp_path / 'c'
    raro.mkdir()
    ruta = _override(raro, [{'id': '../x'}, {'id': 'sin-clasificar'}, 'basura',
                            {'id': 'ok', 'keywords': 'no-lista'}, {'id': 'ok'}])
    assert cat.ids(ruta) == ['ok'], 'ids inválidos, reservados o repetidos afuera'


def test_el_override_se_relee_si_cambia(tmp_path):
    ruta = _override(tmp_path, [{'id': 'uno'}])
    assert cat.ids(ruta) == ['uno']
    archivo = tmp_path / '.jarvis' / 'categorias.json'
    archivo.write_text(json.dumps([{'id': 'dos'}]), encoding='utf-8')
    os.utime(archivo, (1, os.path.getmtime(archivo) + 5))
    assert cat.ids(ruta) == ['dos']


# ─── Auto-clasificación (fallback determinista) ──────────────────────────────

def test_clasifica_por_tags_y_slug():
    assert cat.clasificar(['docker', 'deploy'], 'x') == 'infra'
    assert cat.clasificar([], 'migracion-de-schema') == 'datos'


def test_sin_match_es_sin_clasificar():
    assert cat.clasificar(['banana'], 'algo-random-xyz') == 'sin-clasificar'


if __name__ == '__main__':
    import pytest
    sys.exit(pytest.main([__file__, '-q']))
