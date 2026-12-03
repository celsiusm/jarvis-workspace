"""Commit por hunk con dos agentes en líneas PEGADAS.

git funde en UN hunk -U0 los cambios de líneas contiguas: con dos agentes
editando líneas vecinas, ninguno podía commitear lo suyo (hallazgo del tester
«ajustes»). Un hunk -U0 es un reemplazo de bloque (viejas → nuevas); si la
provenance prueba que es «lo mío y después lo del otro» con UN SOLO punto de
corte, se parte y lo mío se stagea solo (scripts/hunks_propios.partir_hunk_mixto).

Los tests aplican el parche filtrado con `git apply --cached --unidiff-zero`
en un repo REAL y miran el índice: tiene que quedar EXACTAMENTE la base con mi
cambio, nada del otro."""
import os
import subprocess
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'scripts'))

from hunks_propios import filtrar_parche, partir_hunk_mixto   # noqa: E402

BASE = ('def a():\n'
        '    primera_linea_de_la_base = 1\n'
        '    segunda_linea_de_la_base = 2\n'
        '    tercera_linea_de_la_base = 3\n'
        '    return primera_linea_de_la_base\n')


def _repo(tmp_path):
    def git(*a, entrada=None):
        return subprocess.run(['git', *a], cwd=tmp_path, capture_output=True, text=True,
                              input=entrada, timeout=20)
    git('init', '-q')
    git('config', 'user.email', 't@t')
    git('config', 'user.name', 'T')
    (tmp_path / 'f.py').write_text(BASE, encoding='utf-8')
    git('add', 'f.py')
    git('commit', '-qm', 'base')
    return git


def _stagear(git, tmp_path, final, mios, ajenos):
    """Escribe `final` en disco, filtra MI parte y la aplica al índice.
    Devuelve el contenido del índice (o None si no hubo parche)."""
    (tmp_path / 'f.py').write_text(final, encoding='utf-8')
    diff = git('diff', '-U0', '--', 'f.py').stdout
    parche = filtrar_parche(diff, mios, ajenos)
    if parche is None:
        return None
    r = git('apply', '--cached', '--unidiff-zero', '-', entrada=parche)
    assert r.returncode == 0, (r.stderr, parche)
    return git('show', ':f.py').stdout


def test_reemplazos_en_lineas_pegadas_se_parten(tmp_path):
    git = _repo(tmp_path)
    # Agente A cambia la 2ª línea; agente B la 3ª (pegadas → UN hunk).
    a_antes, a_despues = '    primera_linea_de_la_base = 1', '    primera_linea_de_la_base = 100'
    b_antes, b_despues = '    segunda_linea_de_la_base = 2', '    segunda_linea_de_la_base = 200'
    final = BASE.replace(a_antes, a_despues).replace(b_antes, b_despues)
    diff_previo = (tmp_path / 'f.py').write_text(final) and git('diff', '-U0').stdout
    assert diff_previo.count('\n@@ ') + diff_previo.startswith('@@') == 1   # un solo hunk

    # Commit de A: solo lo de A al índice.
    idx = _stagear(git, tmp_path, final, [a_antes, a_despues], [b_antes, b_despues])
    assert idx == BASE.replace(a_antes, a_despues)
    git('reset', '-q')
    # Commit de B (el orden inverso: lo mío es la parte de ABAJO).
    idx = _stagear(git, tmp_path, final, [b_antes, b_despues], [a_antes, a_despues])
    assert idx == BASE.replace(b_antes, b_despues)


def test_insercion_pegada_a_la_del_otro(tmp_path):
    git = _repo(tmp_path)
    mio = '    insertado_por_el_agente_a = "hola"\n'
    suyo = '    insertado_por_el_agente_b = "chau"\n'
    ancla = '    primera_linea_de_la_base = 1\n'
    final = BASE.replace(ancla, ancla + mio + suyo)
    idx = _stagear(git, tmp_path, final, [mio], [suyo])
    assert idx == BASE.replace(ancla, ancla + mio)


def test_reemplazo_desigual_y_borrado_pegado(tmp_path):
    git = _repo(tmp_path)
    # A reemplaza la 2ª línea por DOS; B borra la 3ª.
    a_antes = '    primera_linea_de_la_base = 1'
    a_despues = '    primera_linea_de_la_base = 1  # revisada\n    extra_del_agente_a = True'
    b_antes = '    segunda_linea_de_la_base = 2'
    final = BASE.replace(a_antes, a_despues).replace(b_antes + '\n', '')
    idx = _stagear(git, tmp_path, final, [a_antes, a_despues], [b_antes])
    assert idx == BASE.replace(a_antes, a_despues)
    git('reset', '-q')
    idx = _stagear(git, tmp_path, final, [b_antes], [a_antes, a_despues])
    assert idx == BASE.replace(b_antes + '\n', '')


def test_linea_trivial_en_el_borde_no_se_parte(tmp_path):
    # Un '}' (o una línea en blanco) entre lo mío y lo del otro podría ser de
    # cualquiera de los dos: dos cortes válidos → no se parte.
    git = _repo(tmp_path)
    ancla = '    primera_linea_de_la_base = 1\n'
    mio = '    bloque_del_agente_a = {\n'
    suyo = '    bloque_del_agente_b = []\n'
    final = BASE.replace(ancla, ancla + mio + '}\n' + suyo)
    assert _stagear(git, tmp_path, final, [mio], [suyo]) is None


def test_linea_sin_dueno_no_se_parte(tmp_path):
    # Lo mío + lo del otro + una línea significativa que no escribió nadie
    # conocido (un humano, un tercer agente sin hook), todo pegado: ante la
    # duda, no se parte.
    git = _repo(tmp_path)
    a_antes, a_despues = '    primera_linea_de_la_base = 1', '    primera_linea_de_la_base = 100'
    b_antes, b_despues = '    segunda_linea_de_la_base = 2', '    segunda_linea_de_la_base = 200'
    final = (BASE.replace(a_antes, a_despues).replace(b_antes, b_despues)
             .replace('    tercera_linea_de_la_base = 3', '    cambio_de_un_desconocido = 3'))
    assert _stagear(git, tmp_path, final, [a_antes, a_despues], [b_antes, b_despues]) is None


def test_mi_agregado_pegado_al_borrado_del_otro_no_viaja_entero(tmp_path):
    # Bug previo de hunk_es_mio: miraba solo las líneas AGREGADAS buscando
    # evidencia ajena; un hunk «mi agregado + su borrado» se tomaba ENTERO y el
    # borrado del otro salía commiteado a mi nombre.
    git = _repo(tmp_path)
    ancla = '    primera_linea_de_la_base = 1\n'
    mio = '    agregado_del_agente_a = 1\n'
    borrado_b = '    segunda_linea_de_la_base = 2\n'
    final = BASE.replace(ancla + borrado_b, ancla + mio)
    # Ahora no se toma entero. Y tampoco se parte: «insertar lo mío» puede ir
    # antes o después de la línea que el otro borró (dos cortes válidos, dos
    # índices distintos) → ante la duda, nada.
    assert _stagear(git, tmp_path, final, [mio], [borrado_b]) is None
    assert 'segunda_linea_de_la_base' in git('show', ':f.py').stdout


def test_hunk_raro_no_se_toca():
    assert partir_hunk_mixto('@@ -1,2 +1,2 @@\n contexto\n-x_largo_1\n+y_largo_1\n',
                             ['x_largo_1', 'y_largo_1'], []) is None
    assert partir_hunk_mixto('no es un hunk', ['a'], ['b']) is None
    assert partir_hunk_mixto('@@ -1 +1 @@\n-viejo_largo\n+nuevo_largo\n\\ No newline at end of file\n',
                             ['viejo_largo'], ['nuevo_largo']) is None


if __name__ == '__main__':
    raise SystemExit(pytest.main([__file__, '-q']))
