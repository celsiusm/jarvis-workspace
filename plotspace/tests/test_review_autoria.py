"""Review agrupa por agente aunque la propiedad viva se haya perdido.

Hallazgo del tester «ajustes» (reproducido en el sandbox «backend»): la
atribución de Review salía SOLO de la propiedad viva de agent_live, que vence a
los 10 min y muere con el proceso. Tras reiniciar el server (o un rato después
de que el agente terminara) todos los cambios caían en «sin atribuir» y cada
agente perdía su grupo — y con él el commit por agente.

core/autoria guarda la autoría de los cambios sin commitear en data/ y Review
la suma a la propiedad viva."""
import asyncio
import os
import subprocess
import time
from datetime import datetime

import pytest

from plotspace.core import agent_live, autoria, provenance
from plotspace.core.database import get_db
from plotspace.routers import review


# ── puro ─────────────────────────────────────────────────────────────────────

def test_sumar_autoria_vivos_primero_y_recupera_grupos():
    vivos = [{'terminal_id': 1, 'nombre': 'A', 'archivos': ['a.py']}]
    autores = {'a.py': {'tid': 2, 'nombre': 'B', 'ts': 1},      # el vivo gana
               './b.py': {'tid': 1, 'nombre': 'A', 'ts': 2},    # al grupo existente
               'c.py': {'tid': 3, 'nombre': 'C (cerrada)', 'ts': 3}}
    out = review.sumar_autoria(vivos, autores)
    assert out == [{'terminal_id': 1, 'nombre': 'A', 'archivos': ['a.py', './b.py']},
                   {'terminal_id': 3, 'nombre': 'C (cerrada)', 'archivos': ['c.py']}]
    res = review.atribuir_cambios([{'path': 'a.py'}, {'path': 'b.py'}, {'path': 'c.py'},
                                   {'path': 'd.py'}], out)
    assert [(g['nombre'], [f['path'] for f in g['archivos']]) for g in res['agentes']] == \
        [('A', ['a.py', 'b.py']), ('C (cerrada)', ['c.py'])]
    assert [f['path'] for f in res['sin_atribuir']] == ['d.py']


# ── el libro ─────────────────────────────────────────────────────────────────

def test_libro_sobrevive_a_un_reinicio_y_se_acota(tmp_path):
    ruta = str(tmp_path / 'autoria.json')
    autoria.registrar(7, './src/a.py', 1, 'alpha-0')
    autoria.registrar(7, 'src/b.py', 2, 'alpha-1')
    autoria.registrar(8, 'x.py', 3, 'beta-0', ts=time.time() - autoria.EDAD_MAX_S - 10)  # vencida
    assert autoria.guardar(ruta) is True
    assert autoria.guardar(ruta) is False                    # sin cambios no reescribe
    autoria.reset()                                          # "reinicio": memoria vacía
    assert autoria.cargar(ruta) == 2
    assert autoria.autores(7) == {'src/a.py': {'tid': 1, 'nombre': 'alpha-0', 'ts': pytest.approx(time.time(), abs=5)},
                                  'src/b.py': {'tid': 2, 'nombre': 'alpha-1', 'ts': pytest.approx(time.time(), abs=5)}}
    assert autoria.autores(8) == {}


def test_tope_de_entradas(monkeypatch, tmp_path):
    monkeypatch.setattr(autoria, 'MAX_ENTRADAS', 3)
    for i in range(5):
        autoria.registrar(1, f'f{i}.py', 1, 'a', ts=time.time() - 100 + i)
    autoria.guardar(str(tmp_path / 'a.json'))
    assert sorted(autoria.autores(1)) == ['f2.py', 'f3.py', 'f4.py']   # las más nuevas


def test_podar_deja_solo_lo_que_sigue_cambiado():
    autoria.registrar(1, 'commiteado.py', 1, 'a')
    autoria.registrar(1, 'sigue.py', 1, 'a')
    autoria.registrar(1, 'nueva/carpeta/x.py', 2, 'b')   # git la lista como 'nueva/'
    autoria.registrar(2, 'otro-proyecto.py', 3, 'c')
    assert autoria.podar_proyecto(1, {'sigue.py', 'nueva/'}) == 1
    assert sorted(autoria.autores(1)) == ['nueva/carpeta/x.py', 'sigue.py']
    assert list(autoria.autores(2)) == ['otro-proyecto.py']


def test_libro_ilegible_no_rompe(tmp_path):
    ruta = tmp_path / 'roto.json'
    ruta.write_text('{no es json')
    assert autoria.cargar(str(ruta)) == 0
    assert autoria.autores(1) == {}


# ── de punta a punta: hook → Review → "reinicio" → Review ───────────────────

def _git(d, *a):
    env = dict(os.environ, GIT_AUTHOR_NAME='t', GIT_AUTHOR_EMAIL='t@t',
               GIT_COMMITTER_NAME='t', GIT_COMMITTER_EMAIL='t@t')
    return subprocess.run(['git', *a], cwd=d, env=env, capture_output=True, text=True, check=True)


@pytest.fixture
def proyecto(tmp_path):
    d = tmp_path / 'proy'
    (d / 'src').mkdir(parents=True)
    for n in ('a', 'b', 'c'):
        (d / 'src' / f'{n}.py').write_text(f'print("{n}")\n')
    _git(d, 'init', '-q')
    _git(d, 'add', '.')
    _git(d, 'commit', '-qm', 'init')
    ahora = datetime.now().isoformat()
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute('INSERT INTO projects (nombre, ruta, fecha_creacion, ultimo_acceso) VALUES (?,?,?,?)',
                    ('proy', str(d), ahora, ahora))
        pid = cur.lastrowid
        tids = []
        for nombre in ('alpha-0', 'alpha-1'):
            cur.execute('INSERT INTO terminals (project_id, nombre, tipo_ia, activa, fecha_creacion) '
                        'VALUES (?,?,?,1,?)', (pid, nombre, 'claude', ahora))
            tids.append(cur.lastrowid)
        conn.commit()
    finally:
        conn.close()
    agent_live._duenos.clear()
    agent_live._archivos.clear()
    provenance.reset()
    yield str(d), pid, tids
    agent_live._duenos.clear()
    agent_live._archivos.clear()
    provenance.reset()


def _grupos(pid):
    grupos = review.ver_cambios(pid)['grupos']
    return ({g['nombre']: sorted(f['path'] for f in g['archivos']) for g in grupos if g.get('terminal_id')},
            sorted(f['path'] for g in grupos if g['id'] == 'otros' for f in g['archivos']))


def test_review_agrupa_por_agente_tras_reiniciar(proyecto):
    d, pid, (t1, t2) = proyecto
    for tid, rel in ((t1, 'src/a.py'), (t2, 'src/b.py'), (t2, 'src/c.py')):
        p = os.path.join(d, rel)
        with open(p, 'a') as f:
            f.write('# cambio\n')
        asyncio.run(agent_live.registrar_op_externa(tid, 'write', p, publicar=False))
    antes = _grupos(pid)
    assert antes == ({'alpha-0': ['src/a.py'], 'alpha-1': ['src/b.py', 'src/c.py']}, [])

    # Reinicio del server: la memoria de agent_live se va; el libro se guardó
    # (lo hace el poller / el shutdown) y se relee al primer uso.
    autoria.guardar()
    agent_live._duenos.clear()
    agent_live._archivos.clear()
    autoria.reset()
    assert _grupos(pid) == antes

    # Commiteado → su autoría se poda sola; lo demás sigue agrupado.
    _git(d, 'commit', '-qm', 'solo a', '--', 'src/a.py')
    assert _grupos(pid) == ({'alpha-1': ['src/b.py', 'src/c.py']}, [])
    assert 'src/a.py' not in autoria.autores(pid)


def test_propiedad_vencida_no_pierde_el_grupo(proyecto, monkeypatch):
    # Sin reinicio: a los 10 min sin tocar el archivo la propiedad viva vence
    # (dueno_vigente) y antes eso solo ya mandaba el cambio a «sin atribuir».
    d, pid, (t1, _t2) = proyecto
    p = os.path.join(d, 'src/a.py')
    with open(p, 'a') as f:
        f.write('# cambio\n')
    asyncio.run(agent_live.registrar_op_externa(t1, 'write', p, publicar=False))
    for v in agent_live._duenos.values():
        v['ultima'] -= agent_live.PROPIEDAD_TTL_S + 1
    assert _grupos(pid) == ({'alpha-0': ['src/a.py']}, [])


if __name__ == '__main__':
    raise SystemExit(pytest.main([__file__, '-q']))
