"""core/publicar.py on real repos: side branches without touching the shared
working tree, bringing changes in without losing anyone's work, versions."""
import os
import subprocess

import pytest

from plotspace.core import git_estado, provenance
from plotspace.core import git_repo as G
from plotspace.core import publicar as P
from plotspace.core.publicar import Traba
from plotspace.tests._publicar import Mundo


@pytest.fixture
def m(tmp_path, monkeypatch):
    return Mundo(tmp_path, monkeypatch)


def _traba(fn, *a, **kw):
    with pytest.raises(Traba) as e:
        fn(*a, **kw)
    return e.value


# ─── A branch from the base, by plumbing ─────────────────────────────────────

def test_rama_desde_main_no_toca_nada_de_lo_compartido(m):
    m.escribir('app.js', 'uno\ndos\ntres\ncarrito\n')            # chosen
    m.escribir('index.html', '<h1>otro agente, a medias</h1>\n')  # someone else's, dirty
    m.escribir('carrito/nuevo.js', 'export {}\n')                 # untracked, in a new folder
    m.escribir('correr.sh', '#!/bin/sh\n')
    os.chmod(os.path.join(m.d, 'correr.sh'), 0o755)
    os.unlink(os.path.join(m.d, 'viejo.txt'))                     # deleted
    m.escribir('stageado.txt', 'de otro\n')
    m.git('add', 'stageado.txt')                                  # someone else's, staged
    antes = m.foto()
    r = P.crear_rama(m.d, 1, 'agrega-carrito', ['app.js', 'carrito/nuevo.js', 'correr.sh', 'viejo.txt'], 'feat: agrega carrito')
    assert m.foto() == antes, 'working tree, index and HEAD must be byte-identical'
    assert m.git('show', '--name-status', '--format=%s', r['commit']).split('\n')[2:-1] == [
        'M\tapp.js', 'A\tcarrito/nuevo.js', 'A\tcorrer.sh', 'D\tviejo.txt']
    assert m.git('ls-tree', r['commit'], 'correr.sh').startswith('100755')
    assert m.git('rev-parse', r['commit'] + '^') == m.git('rev-parse', 'main')
    assert not [f for f in os.listdir(os.path.join(m.d, '.git')) if f.startswith('jarvis-publicar')]


def test_rama_con_carpeta_nueva_entera_y_nombre_con_corchetes(m):
    m.escribir('app/[id]/page.tsx', 'a\n')
    m.escribir('app/i/page.tsx', 'b\n')
    r = P.crear_rama(m.d, 1, 'x', ['app/[id]/page.tsx'], 'feat: x')
    assert m.git('show', '--name-only', '--format=', r['commit']).split() == ['app/[id]/page.tsx']
    r = P.crear_rama(m.d, 1, 'y', ['app/'], 'feat: y')
    assert len(m.git('show', '--name-only', '--format=', r['commit']).split()) == 2


def test_rama_por_hunk_deja_afuera_al_agente_excluido(m):
    provenance.reset()
    texto = "def sumar():\n    return 'original de sumar'\n\n\ndef restar():\n    return 'original de restar'\n"
    m.escribir('calc.js', texto)
    m.git('add', 'calc.js')
    m.git('commit', '-q', '-m', 'feat: calc')
    m.escribir('calc.js', texto.replace('original de sumar', 'cambio del uno').replace('original de restar', 'cambio del dos'))
    for tid, nombre, a, b in ((1, 'Uno', "return 'original de sumar'", "return 'cambio del uno'"),
                              (2, 'Dos', "return 'original de restar'", "return 'cambio del dos'")):
        provenance.registrar(7, tid, nombre, 'calc.js', 'write', antes=a, despues=b)
    antes = m.foto()
    r = P.crear_rama(m.d, 7, 'del-uno', ['calc.js'], 'feat: uno', excluir=[2])
    assert m.foto() == antes
    contenido = m.git('show', f"{r['commit']}:calc.js")
    assert 'cambio del uno' in contenido and 'cambio del dos' not in contenido
    entero = P.crear_rama(m.d, 7, 'los-dos', ['calc.js'], 'feat: los dos')
    assert 'cambio del dos' in m.git('show', f"{entero['commit']}:calc.js")
    provenance.reset()


def test_rama_sin_archivos_lleva_los_commits_locales(m):
    m.escribir('app.js', 'local\n')
    m.git('commit', '-qam', 'feat: local')
    r = P.crear_rama(m.d, 1, 'lo-mio', [], 'feat: local')
    assert r['commit'] == m.git('rev-parse', 'HEAD').strip()


def test_nombres_de_rama_hostiles(m):
    m.escribir('app.js', 'x\n')
    for n in ('--force', '-x', 'a b', 'a..b', 'HEAD', '../x', 'x.lock', ''):
        assert _traba(P.crear_rama, m.d, 1, n, ['app.js'], 'x').codigo == 'rama', n
    assert _traba(P.crear_rama, m.d, 1, 'main', ['app.js'], 'x').codigo == 'rama'


def test_rutas_que_vienen_del_navegador(m):
    for r in ('../afuera.txt', '/../x', '.git/config', 'a\0b', ''):
        assert _traba(P.rels_validos, m.d, [r]).codigo == 'ruta', r
    assert P.rels_validos(m.d, ['./app.js', 'viejo.txt -> index.html']) == ['app.js', 'viejo.txt', 'index.html']


# ─── Adding to a branch that already has a PR ────────────────────────────────

def _con_pr(m):
    m.escribir('app.js', 'uno\ndos\ntres\ncarrito\n')
    P.crear_rama(m.d, 1, 'agrega-carrito', ['app.js'], 'feat: agrega carrito')
    P.empujar(m.d, 'origin', 'refs/heads/agrega-carrito:refs/heads/agrega-carrito')


def test_sumar_a_la_rama_del_pr(m):
    _con_pr(m)
    m.escribir('app.js', 'uno\ndos\ntres\ncarrito arreglado\n')
    antes = m.foto()
    r = P.sumar_a_rama(m.d, 1, 'agrega-carrito', 'origin', ['app.js'], 'fix: arregla el carrito')
    assert m.foto() == antes
    assert m.git('show', f"{r['commit']}:app.js").endswith('carrito arreglado\n')
    assert m.git('log', '--format=%s', 'main..agrega-carrito').split('\n')[:2] == ['fix: arregla el carrito', 'feat: agrega carrito']
    P.empujar(m.d, 'origin', 'refs/heads/agrega-carrito:refs/heads/agrega-carrito')
    assert _traba(P.sumar_a_rama, m.d, 1, 'agrega-carrito', 'origin', ['app.js'], 'x').codigo == 'nada'


def test_sumar_cuando_el_agente_commiteo_el_arreglo_en_main(m):
    """The files of the PR are still dirty on main and the agent committed its fix
    there: that commit holds a newer version of the same lines."""
    _con_pr(m)
    m.escribir('app.js', 'uno\ndos\ntres\ncarrito con el arreglo\n')
    m.git('commit', '-qam', 'fix: el agente lo arregló')
    r = P.sumar_a_rama(m.d, 1, 'agrega-carrito', 'origin', [], 'fix: arreglo')
    assert m.git('show', f"{r['commit']}:app.js").endswith('carrito con el arreglo\n')
    assert G.es_ancestro(m.d, 'HEAD', r['commit']), 'after the merge, main can fast-forward'


def test_sumar_respeta_lo_que_alguien_subio_al_pr_desde_github(m):
    _con_pr(m)
    m.commit_en_origin({'index.html': '<h1>arreglo de la revisión</h1>\n'}, rama='agrega-carrito')
    assert P.bajar(m.d, 'origin') == ''
    m.escribir('app.js', 'uno\ndos\ntres\ncarrito v2\n')
    r = P.sumar_a_rama(m.d, 1, 'agrega-carrito', 'origin', ['app.js'], 'fix: v2')
    assert 'revisión' in m.git('show', f"{r['commit']}:index.html")
    assert 'carrito v2' in m.git('show', f"{r['commit']}:app.js")
    P.empujar(m.d, 'origin', 'refs/heads/agrega-carrito:refs/heads/agrega-carrito')
    # …and the same line changed on both sides stops, with nothing moved.
    m.commit_en_origin({'app.js': 'uno\ndos\ntres\notra cosa\n'}, rama='agrega-carrito')
    P.bajar(m.d, 'origin')
    m.escribir('app.js', 'uno\ndos\ntres\ncarrito v3\n')
    punta = m.git('rev-parse', 'agrega-carrito')
    t = _traba(P.sumar_a_rama, m.d, 1, 'agrega-carrito', 'origin', ['app.js'], 'fix: v3')
    assert t.codigo == 'conflicto' and t.archivos == ['app.js']
    assert m.git('rev-parse', 'agrega-carrito') == punta


# ─── Bringing changes in ─────────────────────────────────────────────────────

def test_traer_con_archivos_sucios_iguales_y_ajenos(m):
    """The PR was merged: what arrives is exactly what is dirty here. And another
    agent's unsaved file stays as it is."""
    _con_pr(m)
    m.escribir('app.js', 'uno\ndos\ntres\ncarrito\n')
    m.escribir('index.html', '<h1>a medias</h1>\n')
    m.commit_en_origin(None, merge='agrega-carrito')
    P.bajar(m.d, 'origin')
    r = P.traer(m.d, 'origin/main')
    assert m.git('rev-parse', 'HEAD') == m.git('rev-parse', 'origin/main')
    assert m.git('status', '--porcelain') == ' M index.html\n', 'app.js is clean now, the other one untouched'
    assert m.leer('index.html') == '<h1>a medias</h1>\n' and r['traidos'] == 1


def test_traer_frena_antes_de_pisar_y_no_cambia_nada(m):
    m.commit_en_origin({'app.js': 'de afuera\n', 'nuevo.txt': 'de afuera\n', 'index.html': '<h1>igual</h1>\n'})
    P.bajar(m.d, 'origin')
    m.escribir('app.js', 'mío sin guardar\n')
    m.escribir('nuevo.txt', 'mío, sin versionar\n')
    m.escribir('index.html', '<h1>igual</h1>\n')
    antes = m.foto()
    t = _traba(P.traer, m.d, 'origin/main')
    assert t.codigo == 'pisaria' and t.archivos == ['app.js', 'nuevo.txt']
    assert m.foto() == antes


def test_traer_no_pisa_un_archivo_ignorado(m):
    m.escribir('.gitignore', 'local.cfg\n')
    m.git('add', '.gitignore')
    m.git('commit', '-qm', 'chore: ignore')
    m.git('push', '-q')
    m.escribir('local.cfg', 'mi config\n')
    otro = os.path.join(m.tmp, 'forzado')
    subprocess.run(['git', 'clone', '-q', m.origin, otro], check=True)
    open(os.path.join(otro, 'local.cfg'), 'w').write('de otro\n')
    for a in (['add', '-f', 'local.cfg'], ['commit', '-qm', 'x'], ['push', '-q']):
        subprocess.run(['git', *a], cwd=otro, check=True)
    P.bajar(m.d, 'origin')
    assert _traba(P.traer, m.d, 'origin/main').archivos == ['local.cfg']
    assert m.leer('local.cfg') == 'mi config\n'


def test_traer_archivo_que_alguien_borro_y_aca_tambien(m):
    m.commit_en_origin({'viejo.txt': None})
    P.bajar(m.d, 'origin')
    os.unlink(os.path.join(m.d, 'viejo.txt'))
    P.traer(m.d, 'origin/main')
    assert m.git('status', '--porcelain') == ''


def test_traer_un_pr_retocado_en_github_reemplaza_lo_que_ya_estaba_en_el_pr(m):
    """My dirty app.js is the PR's; on GitHub someone polished it before merging.
    My version is safe in the PR's history: take the merged one."""
    _con_pr(m)
    propia = m.git('rev-parse', 'agrega-carrito').strip()
    m.escribir('app.js', 'uno\ndos\ntres\ncarrito\n')
    m.commit_en_origin({'app.js': 'uno\ndos\ntres\ncarrito pulido\n'}, rama='agrega-carrito')
    m.commit_en_origin(None, merge='agrega-carrito')
    P.bajar(m.d, 'origin')
    assert _traba(P.traer, m.d, 'origin/main').codigo == 'pisaria'      # without knowing it's ours: stop
    P.traer(m.d, 'origin/main', [propia])
    assert m.leer('app.js').endswith('carrito pulido\n') and m.git('status', '--porcelain') == ''


def test_traer_con_versiones_de_los_dos_lados(m):
    m.escribir('app.js', 'UNO\ndos\ntres\n')
    m.git('commit', '-qam', 'feat: mío')
    m.commit_en_origin({'app.js': 'uno\ndos\nTRES\n', 'otro.txt': 'x\n'})
    P.bajar(m.d, 'origin')
    P.traer(m.d, 'origin/main')
    assert m.leer('app.js') == 'UNO\ndos\nTRES\n' and m.leer('otro.txt') == 'x\n'
    assert len(m.git('log', '-1', '--format=%P').split()) == 2 and m.git('status', '--porcelain') == ''


def test_traer_que_choca_avisa_y_no_deja_marcas(m):
    m.escribir('app.js', 'mío\n')
    m.git('commit', '-qam', 'feat: mío')
    m.commit_en_origin({'app.js': 'suyo\n'})
    P.bajar(m.d, 'origin')
    antes = m.foto()
    t = _traba(P.traer, m.d, 'origin/main')
    assert t.codigo == 'conflicto' and t.archivos == ['app.js'] and t.accion == 'agente'
    assert m.foto() == antes


def test_despues_de_mezclar_la_rama_se_vuelve_a_main_sin_perder_lo_ajeno(m):
    m.git('checkout', '-q', '-b', 'mi-rama')
    m.escribir('app.js', 'en la rama\n')
    m.git('commit', '-qam', 'feat: en la rama')
    m.git('push', '-q', '-u', 'origin', 'mi-rama')
    m.commit_en_origin(None, merge='mi-rama')
    P.bajar(m.d, 'origin')
    m.escribir('index.html', '<h1>a medias</h1>\n')
    P.traer(m.d, 'origin/main', cambiar_a='main')
    assert m.git('branch', '--show-current') == 'main\n'
    assert m.git('rev-parse', 'main') == m.git('rev-parse', 'origin/main')
    assert m.git('status', '--porcelain') == ' M index.html\n' and m.leer('app.js') == 'en la rama\n'


def test_despues_de_un_squash_los_commits_del_pr_no_se_mezclan_de_nuevo(m):
    m.git('checkout', '-q', '-b', 'mi-rama')
    m.escribir('app.js', 'en la rama\n')
    m.git('commit', '-qam', 'feat: en la rama')
    punta = m.git('rev-parse', 'HEAD').strip()
    m.commit_en_origin({'app.js': 'en la rama\n'}, 'feat: en la rama (#12)')      # squash
    P.bajar(m.d, 'origin')
    P.traer(m.d, 'origin/main', [punta], cambiar_a='main')
    assert m.git('rev-parse', 'HEAD') == m.git('rev-parse', 'origin/main')
    assert m.git('status', '--porcelain') == ''


def test_con_un_merge_a_medias_no_se_toca_nada(m):
    open(os.path.join(m.d, '.git', 'MERGE_HEAD'), 'w').write(m.git('rev-parse', 'HEAD'))
    m.escribir('app.js', 'x\n')
    assert _traba(P.commitear, m.d, 1, ['app.js'], 'x').codigo == 'en_curso'
    assert _traba(P.traer, m.d, 'origin/main').codigo == 'en_curso'


# ─── The normal commit ───────────────────────────────────────────────────────

def test_commit_de_nuevos_borrados_y_renombrados(m):
    m.escribir('nuevo/a.js', 'a\n')
    os.unlink(os.path.join(m.d, 'viejo.txt'))
    m.git('mv', 'index.html', 'inicio.html')
    m.escribir('app.js', 'de otro\n')
    git_estado.invalidar()
    P.commitear(m.d, 1, ['nuevo/a.js', 'viejo.txt', 'inicio.html'], 'feat: orden')
    assert sorted(m.git('show', '--name-status', '--no-renames', '--format=', 'HEAD').split('\n')[:-1]) == [
        'A\tinicio.html', 'A\tnuevo/a.js', 'D\tindex.html', 'D\tviejo.txt']
    assert m.git('status', '--porcelain') == ' M app.js\n'


def test_un_hook_que_dice_que_no_se_explica_y_deja_el_indice_como_estaba(m):
    hook = os.path.join(m.d, '.git', 'hooks', 'pre-commit')
    open(hook, 'w').write('#!/bin/sh\necho "faltan tests" >&2\nexit 1\n')
    os.chmod(hook, 0o755)
    m.escribir('app.js', 'x\n')
    t = _traba(P.commitear, m.d, 1, ['app.js'], 'feat: x')
    assert t.codigo == 'hook' and 'faltan tests' in t.salida
    assert m.git('status', '--porcelain') == ' M app.js\n'


def test_los_hooks_del_proyecto_siguen_usando_globs(m):
    hook = os.path.join(m.d, '.git', 'hooks', 'pre-commit')
    open(hook, 'w').write('#!/bin/sh\ntest -n "$(git diff --cached --name-only -- \'*.js\')"\n')
    os.chmod(hook, 0o755)
    m.escribir('app.js', 'x\n')
    assert P.commitear(m.d, 1, ['app.js'], 'feat: x')['commit']


def test_sin_identidad(m, monkeypatch):
    monkeypatch.setenv('GIT_CONFIG_GLOBAL', os.path.join(m.tmp, 'vacio'))
    m.git('config', 'user.useConfigOnly', 'true')
    m.escribir('app.js', 'x\n')
    assert _traba(P.crear_rama, m.d, 1, 'x', ['app.js'], 'x').codigo == 'identidad'
    assert _traba(P.fijar_identidad, m.d, 'Ana', 'no es un mail').codigo == 'identidad'
    P.fijar_identidad(m.d, 'Ana', 'ana@ejemplo.com')
    assert P.crear_rama(m.d, 1, 'x', ['app.js'], 'x')['commit']


# ─── Keys that must not leave ────────────────────────────────────────────────

def test_encuentra_claves_en_archivos_y_en_commits_por_salir(m):
    clave = 'ghp_' + 'a1B2c3D4e5' * 4
    m.escribir('config.js', f'const t = "{clave}"\n')
    m.escribir('.env', 'X=1\n')
    m.escribir('.env.example', 'X=\n')
    r = P.buscar_claves(m.d, ['config.js', '.env', '.env.example', 'app.js'])
    assert [(c['path'], c['linea']) for c in r] == [('config.js', 1), ('.env', 0)]
    assert clave not in str(r)
    m.escribir('app.js', f'uno\n{clave}\n')
    m.git('commit', '-qam', 'feat: ups')
    assert P.buscar_claves(m.d, [], 'origin')[0]['path'] == 'app.js'
    assert P.buscar_claves(m.d, []) == []


# ─── Versions, messages, names (pure) ────────────────────────────────────────

def test_version_siguiente_segun_los_commits():
    c = lambda *xs: [{'asunto': x, 'cuerpo': ''} for x in xs]
    assert P.nivel(c('fix: a', 'chore: b')) == 'patch'
    assert P.nivel(c('fix: a', 'feat(ui): b')) == 'minor'
    assert P.nivel(c('feat!: a')) == 'major'
    assert P.nivel([{'asunto': 'fix: a', 'cuerpo': 'x\n\nBREAKING CHANGE: y'}]) == 'major'
    assert (P.siguiente('v1.2.3', 'minor'), P.siguiente('1.2.3', 'patch'), P.siguiente('v0.9.1', 'major')) == ('v1.3.0', '1.2.4', 'v1.0.0')


def test_notas_agrupadas_sin_ruido():
    n = P.notas([{'asunto': a, 'cuerpo': ''} for a in ('feat(tienda): agrega carrito', 'fix: total mal sumado', 'docs: readme',
                                                      'chore(release): v1.0.0', 'Merge branch x', 'fix: total mal sumado')])
    assert n == '## Nuevo\n\n- Agrega carrito\n\n## Arreglos\n\n- Total mal sumado\n\n## Otros\n\n- Readme'


def test_cambiar_version_conserva_el_formato_y_solo_la_propia():
    pkg = '{\n    "name": "x",\n    "config": { "version": "1.2.0" },\n    "version": "1.2.0"\n}\n'
    assert P.cambiar_version('package.json', pkg, '1.2.0', '1.3.0') == pkg[:-9] + '1.3.0"\n}\n', 'its own, not the first one'
    pkg = '{\n    "version": "1.2.0",\n    "dependencies": { "y": "1.2.0" }\n}\n'
    assert P.cambiar_version('package.json', pkg, '1.2.0', '1.3.0') == pkg.replace('"version": "1.2.0"', '"version": "1.3.0"')
    assert P.cambiar_version('package.json', pkg, '9.9.9', '1.3.0') is None
    toml = '[build-system]\nversion = "1.2.0"\n\n[project]\nname = "x"\nversion = "1.2.0"\n'
    assert P.cambiar_version('pyproject.toml', toml, '1.2.0', '1.3.0') == toml[:-7] + '1.3.0"\n'


def test_mensaje_de_archivos_y_rama():
    f = lambda p, e='M': {'path': p, 'estado': e}
    assert P.mensaje_de_archivos([f('src/app.js'), f('a.css')], True) == 'chore: actualiza app.js y a.css'
    assert P.mensaje_de_archivos([f('README.md')], False) == 'docs: update README.md'
    assert P.mensaje_de_archivos([f('tests/a.test.js', 'A')], True) == 'test: agrega a.test.js'
    assert P.slug_rama('feat(tienda): Agregá el botón «Pagar»!\n\ncuerpo') == 'agrega-boton-pagar'
    assert P.slug_rama('🎉') == 'cambios'
    assert P.slug_rama('the of') == 'the-of' and P.slug_rama('x' * 90) == 'x' * 36
    assert len(P.slug_rama('fix: ' + 'palabra ' * 20)) <= 36


def test_limpiar_mensaje_del_modelo():
    assert P.limpiar_mensaje('```\nfeat: x\n\n- a\n```') == 'feat: x\n\n- a'
    assert P.limpiar_mensaje('"fix: y"') == 'fix: y'
    assert P.limpiar_mensaje('feat: x\n\nCo-Authored-By: Alguien') == 'feat: x'
    assert P.limpiar_mensaje('') == ''


def test_prompt_del_mensaje_recorta_y_no_cita_secretos(m):
    m.escribir('app.js', 'x' * 50_000)
    m.escribir('.env', 'CLAVE=supersecreta\n')
    p = P.prompt_mensaje(m.d, ['app.js', '.env'], True)
    assert len(p) < 14_000 and 'supersecreta' not in p and '.env (+1 -0) new' in p and 'Language: Spanish' in p


def test_empezar_a_guardar_versiones(tmp_path, monkeypatch):
    m = Mundo(tmp_path, monkeypatch, con_origin=False)
    d = os.path.join(m.tmp, 'sin-git')
    os.makedirs(os.path.join(d, 'node_modules', 'x'))
    for rel in ('index.html', '.env', 'node_modules/x/i.js'):
        open(os.path.join(d, rel), 'w').write('x\n')
    r = P.empezar(d)
    assert sorted(subprocess.run(['git', 'ls-files'], cwd=d, capture_output=True, text=True).stdout.split()) == ['.gitignore', 'index.html']
    assert r['archivos'] == 2 and G.rama_actual(d) == 'main' and not P.sin_versiones(d)


@pytest.mark.parametrize('salida,codigo,accion', [
    ('! [rejected] main -> main (fetch first)\nerror: failed to push some refs', 'atras', 'traer'),
    ('remote: error: GH006: Protected branch update failed', 'protegida', 'pr'),
    ("fatal: could not read Username for 'https://github.com': terminal prompts disabled", 'credenciales', 'conectar'),
    ('git@github.com: Permission denied (publickey).', 'credenciales', 'conectar'),
    ('remote: Permission to acme/x.git denied to ana.\nfatal: ... error: 403', 'permiso', 'conectar'),
    ('fatal: unable to access: Could not resolve host: github.com', 'red', None),
    ('remote: error: GH013: ... Push cannot contain secrets', 'secreto', None),
    ("error: failed to push some refs to 'x'", 'hook', None),
    ('algo raro', 'otro', None),
])
def test_explicar(salida, codigo, accion):
    t = P.explicar(salida, 'main')
    assert (t.codigo, t.accion) == (codigo, accion)
