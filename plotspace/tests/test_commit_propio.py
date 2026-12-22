"""jv commit (scripts/commit_propio.py): which files, how each one is staged, and the
whole command on real repositories (new folders, accents, CRLF, a worktree, a project
that is a folder of a bigger repository)."""
import os
import sys

sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'scripts'))
import commit_propio as cp


LIVE = """# LIVE — qué está haciendo cada agente (auto-generado, NO editar)
Actualizado: 2026-07-19 03:00:00

## Backend (claude, terminal 100) — 🟢 trabajando
- `plotspace/core/database.py` — write ×3 (hace 1m) 🔒 dueño
- `plotspace/routers/system.py` — write ×1 (hace 5m)

## Frontend (claude, terminal 200) — ⚪ idle
- `frontend/shell/workspace.js` — write ×2 (hace 5m) 🔒 dueño

## Permisos
- ⏳ Frontend pidió PERMISO sobre `plotspace/core/database.py` (dueño: Backend) — hace 1m
"""


def test_archivos_de_mi_seccion_todos_no_solo_lockeados():
    mios = cp.archivos_de_mi_seccion(LIVE, 100)
    assert mios == ['plotspace/core/database.py', 'plotspace/routers/system.py']
    assert cp.archivos_de_mi_seccion(LIVE, 200) == ['frontend/shell/workspace.js']
    assert cp.archivos_de_mi_seccion(LIVE, 999) == []


# ─── Stage por HUNK (provenance) ──────────────────────────────────────────────
# `git add <archivo>` no es "lo mío" en este árbol: es el archivo ENTERO, con el
# trabajo sin commitear del otro adentro. Ya se llevó puesta una función ajena.
# Con la provenance real se decide por archivo cómo stagear.

def test_candidatos_cruza_sucios_con_provenance():
    assert cp.elegir_candidatos(
        dirty=['a.py', 'b.py', 'c.py'], archivos_prov=['a.py', 'c.py'],
        mios_live=[], extras=[]) == ['a.py', 'c.py']


def test_candidatos_suma_los_de_live_md():
    """LIVE.md sigue valiendo como respaldo: si el hook no vio algo pero el
    tracking sí, no se pierde."""
    assert cp.elegir_candidatos(dirty=['a.py', 'b.py'], archivos_prov=['a.py'],
                                mios_live=['b.py'], extras=[]) == ['a.py', 'b.py']


def test_candidatos_suma_extras_aunque_no_esten_sucios():
    assert 'nuevo.py' in cp.elegir_candidatos(dirty=[], archivos_prov=[],
                                              mios_live=[], extras=['nuevo.py'])


def test_candidatos_no_duplica():
    assert cp.elegir_candidatos(dirty=['a.py'], archivos_prov=['a.py'],
                                mios_live=['a.py'], extras=['a.py']) == ['a.py']


def test_candidatos_ignora_sucios_ajenos():
    assert cp.elegir_candidatos(dirty=['mio.py', 'del_otro.py'],
                                archivos_prov=['mio.py'], mios_live=[],
                                extras=[]) == ['mio.py']


def test_archivo_solo_mio_va_completo():
    assert cp.clasificar_archivos(['a.py'], untracked=set(), ajenos={},
                                  extras=set()) == {'a.py': 'archivo'}


def test_archivo_compartido_va_por_hunk():
    assert cp.clasificar_archivos(['a.py'], untracked=set(),
                                  ajenos={'a.py': ['texto del otro']},
                                  extras=set()) == {'a.py': 'hunk'}


def test_archivo_nuevo_va_completo_aunque_figure_compartido():
    """Un archivo sin trackear no tiene versión previa: el diff por hunk no
    aplica."""
    assert cp.clasificar_archivos(['n.py'], untracked={'n.py'},
                                  ajenos={'n.py': ['x']},
                                  extras=set()) == {'n.py': 'archivo'}


def test_extra_explicito_va_completo():
    """Si el agente lo pidió a mano, manda él (sabe algo que el tracking no vio)."""
    assert cp.clasificar_archivos(['a.py'], untracked=set(),
                                  ajenos={'a.py': ['otro']},
                                  extras={'a.py'}) == {'a.py': 'archivo'}


def test_varios_archivos_modos_mezclados():
    assert cp.clasificar_archivos(
        ['solo.py', 'compartido.js', 'nuevo.md'], untracked={'nuevo.md'},
        ajenos={'compartido.js': ['x']}, extras=set()) == {
            'solo.py': 'archivo', 'compartido.js': 'hunk', 'nuevo.md': 'archivo'}


def test_un_nombre_igual_en_otra_carpeta_no_es_mio():
    """My README.md is not docs/README.md: somebody else's would ride along."""
    assert cp.elegir_candidatos(dirty=['README.md', 'docs/README.md'], archivos_prov=['README.md'],
                                mios_live=[], extras=[]) == ['README.md']


# ── El lock funciona en los tres sistemas ────────────────────────────────
# `fcntl` es de Unix. Su import al tope hacía que este script —y este archivo
# de tests— ni se pudieran cargar en Windows, y eso abortaba la colección de
# la suite ENTERA. Lo cazó el CI en su primera corrida allá.

def test_el_lock_serializa_de_verdad(tmp_path):
    """Es lo que impide que dos agentes que commitean a la vez se lleven los
    archivos del otro: el índice de git es compartido."""
    ruta = tmp_path / 'lock'
    with open(ruta, 'w') as a:
        cp._tomar_lock(a)
        # El MISMO proceso con OTRO descriptor no debe poder tomarlo.
        with open(ruta, 'w') as b:
            try:
                cp._tomar_lock(b, espera=0.3)
                tomado = True
            except RuntimeError:
                tomado = False
    assert tomado is False, 'el lock no serializa: dos agentes commitearían a la vez'


def test_el_lock_se_libera_al_cerrar(tmp_path):
    ruta = tmp_path / 'lock2'
    with open(ruta, 'w') as a:
        cp._tomar_lock(a)
    # Cerrado el archivo, el siguiente lo toma sin esperar.
    with open(ruta, 'w') as b:
        cp._tomar_lock(b, espera=0.3)


def test_esperar_de_mas_avisa_en_vez_de_colgarse(tmp_path):
    """Un agente colgado no puede dejar a los demás esperando para siempre sin
    decir por qué."""
    import pytest
    ruta = tmp_path / 'lock3'
    with open(ruta, 'w') as a:
        cp._tomar_lock(a)
        with open(ruta, 'w') as b:
            with pytest.raises(RuntimeError, match='another agent'):
                cp._tomar_lock(b, espera=0.2)


# ─── El comando entero, en repos de verdad ───────────────────────────────────

import subprocess  # noqa: E402

import pytest  # noqa: E402


def _git(d, *args):
    return subprocess.run(['git', '-C', str(d), '-c', 'core.quotepath=false', *args], check=True,
                          capture_output=True, text=True).stdout


@pytest.fixture
def repo(tmp_path, monkeypatch):
    for k, v in (('GIT_CONFIG_GLOBAL', str(tmp_path / 'gitconfig')), ('GIT_CONFIG_NOSYSTEM', '1'),
                 ('JARVIS_TERMINAL_ID', '7')):
        monkeypatch.setenv(k, v)
    d = tmp_path / 'repo'
    d.mkdir()
    _git(d, 'init', '-q', '-b', 'main')
    _git(d, 'config', '--global', 'user.name', 'Persona')
    _git(d, 'config', '--global', 'user.email', 'persona@test')
    (d / 'base.txt').write_text('uno\ndos\n')
    _git(d, 'add', '.')
    _git(d, 'commit', '-qm', 'base')
    return d


def _correr(monkeypatch, proyecto, *args, mios=None, ajenos=None, archivos=(), cwd=None):
    monkeypatch.setenv('JARVIS_JV', str(proyecto / '.jarvis' / 'jv'))
    monkeypatch.chdir(cwd or proyecto)
    monkeypatch.setattr(cp, '_fragmentos_de_jarvis', lambda tid: {
        'mios': mios or {}, 'ajenos': ajenos or {}, 'archivos': list(archivos)})
    monkeypatch.setattr(sys, 'argv', ['jv commit', '-m', 'feat: algo', *args])
    return cp.main()


def _ultimo(d):
    return sorted(_git(d, 'show', '--name-only', '--format=', '-z', 'HEAD').strip('\0\n').split('\0'))


def test_carpeta_nueva_con_acentos_y_espacios_y_sin_firma(repo, monkeypatch):
    (repo / 'src nuevo').mkdir()
    (repo / 'src nuevo' / 'diseño uno.txt').write_text('mío\n')
    (repo / 'src nuevo' / 'ajeno.txt').write_text('de otro\n')
    assert _correr(monkeypatch, repo, archivos=['src nuevo/diseño uno.txt']) == 0
    assert _ultimo(repo) == ['src nuevo/diseño uno.txt']
    assert _git(repo, 'log', '-1', '--format=%B%an').strip() == 'feat: algo\nPersona'
    assert _git(repo, 'status', '--porcelain').strip() == '?? "src nuevo/ajeno.txt"'


def test_archivo_compartido_solo_mis_lineas_tambien_con_crlf(repo, monkeypatch):
    lineas = [f'linea numero {i}' for i in range(12)]
    (repo / 'w.txt').write_bytes('\r\n'.join(lineas + ['']).encode())
    _git(repo, 'add', '.')
    _git(repo, 'commit', '-qm', 'w')
    con = list(lineas)
    con[1], con[9] = 'cambio que es mio', 'cambio que es de otro'
    (repo / 'w.txt').write_bytes('\r\n'.join(con + ['']).encode())
    assert _correr(monkeypatch, repo, archivos=['w.txt'], mios={'w.txt': ['cambio que es mio']},
                   ajenos={'w.txt': ['cambio que es de otro']}) == 0
    guardado = subprocess.run(['git', '-C', str(repo), 'show', 'HEAD:w.txt'], capture_output=True).stdout
    assert b'cambio que es mio\r\n' in guardado and b'de otro' not in guardado
    assert b'cambio que es de otro' in (repo / 'w.txt').read_bytes()


@pytest.mark.parametrize('rel', ['w.txt', 'nuevo.txt'])
def test_un_archivo_compartido_que_ya_estaba_en_el_indice_no_viaja_entero(repo, monkeypatch, rel):
    """Somebody ran `git add w.txt` before: the index already had both agents' lines."""
    (repo / 'w.txt').write_text('\n'.join(f'linea numero {i}' for i in range(12)) + '\n')
    _git(repo, 'add', '.')
    _git(repo, 'commit', '-qm', 'w')
    (repo / 'mio.txt').write_text('a')
    con = [f'linea numero {i}' for i in range(12)]
    con[1], con[9] = 'cambio que es mio', 'cambio que es de otro'
    (repo / rel).write_text('\n'.join(con) + '\n')
    _git(repo, 'add', rel)
    assert _correr(monkeypatch, repo, archivos=['mio.txt', rel], mios={rel: ['cambio que es mio']},
                   ajenos={rel: ['cambio que es de otro']}) == 0
    assert _ultimo(repo) == ['mio.txt', rel]
    assert ('de otro' in _git(repo, 'show', f'HEAD:{rel}')) is (rel == 'nuevo.txt')      # a new file has no «mine»


def test_lo_que_otro_dejo_en_el_indice_no_viaja(repo, monkeypatch, capsys):
    (repo / 'mio.txt').write_text('a')
    (repo / 'su yo.txt').write_text('b')
    _git(repo, 'add', 'su yo.txt')
    assert _correr(monkeypatch, repo, archivos=['mio.txt']) == 0
    assert _ultimo(repo) == ['mio.txt']
    assert (repo / 'su yo.txt').exists()


def test_borrar_y_renombrar_van_en_el_commit(repo, monkeypatch):
    (repo / 'otro.txt').write_text('contenido largo para que git vea el renombre\n')
    _git(repo, 'add', '.')
    _git(repo, 'commit', '-qm', 'x')
    (repo / 'base.txt').unlink()
    _git(repo, 'mv', 'otro.txt', 'nuevo.txt')
    assert _correr(monkeypatch, repo, archivos=['base.txt', 'nuevo.txt']) == 0
    assert _git(repo, 'status', '--porcelain') == ''


def test_proyecto_que_es_una_carpeta_de_un_repo_mas_grande(repo, monkeypatch):
    """Jarvis names files from the project, git from the root: only what is under the
    project goes in, whatever folder the agent is in."""
    web = repo / 'packages' / 'web'
    (web / 'src').mkdir(parents=True)
    (repo / 'packages' / 'api').mkdir()
    (web / 'src' / 'a.js').write_text('mio')
    (web / 'b.js').write_text('nombrado')
    (repo / 'packages' / 'api' / 'x.py').write_text('afuera')
    assert _correr(monkeypatch, web, '../b.js', cwd=web / 'src',
                   archivos=['src/a.js', str(repo / 'packages' / 'api' / 'x.py')]) == 0
    assert _ultimo(repo) == ['packages/web/b.js', 'packages/web/src/a.js']


def test_en_un_worktree(repo, monkeypatch, tmp_path):
    wt = tmp_path / 'wt'
    _git(repo, 'worktree', 'add', '-q', '-b', 'rama', str(wt))
    (wt / 'n.txt').write_text('x')
    assert _correr(monkeypatch, wt, archivos=['n.txt']) == 0
    assert _ultimo(wt) == ['n.txt'] and _git(repo, 'log', '--oneline').count('\n') == 1


def test_nada_registrado_a_mi_nombre_dice_como_seguir(repo, monkeypatch, capsys):
    (repo / 'x.txt').write_text('x')
    assert _correr(monkeypatch, repo) == 1
    assert 'name them after the message' in capsys.readouterr().out
    assert _correr(monkeypatch, repo, 'x.txt') == 0
    assert _ultimo(repo) == ['x.txt']


def test_si_un_control_del_proyecto_dice_que_no_el_indice_queda_limpio(repo, monkeypatch):
    hook = repo / '.git' / 'hooks' / 'pre-commit'
    hook.parent.mkdir(exist_ok=True)
    hook.write_text('#!/bin/sh\nexit 1\n')
    hook.chmod(0o755)
    (repo / 'x.txt').write_text('x')
    assert _correr(monkeypatch, repo, 'x.txt') != 0
    assert _git(repo, 'diff', '--cached', '--name-only') == ''


def test_primer_commit_de_un_repo_sin_versiones(tmp_path, repo, monkeypatch):
    d = tmp_path / 'vacio'
    d.mkdir()
    _git(d, 'init', '-q', '-b', 'main')
    (d / 'a.txt').write_text('a')
    (d / 'b.txt').write_text('b')
    _git(d, 'add', 'b.txt')                       # somebody else staged it
    assert _correr(monkeypatch, d, archivos=['a.txt']) == 0
    assert _ultimo(d) == ['a.txt'] and (d / 'b.txt').exists()
