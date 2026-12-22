"""El ÚNICO bloque que Jarvis escribe en el CLAUDE.md/AGENTS.md de cada proyecto
(core/protocolo_proyecto.py + protocolos/jarvis.md).

Reemplaza a los seis bloques de antes (skills/plugins, memoria, mailbox,
puertos, LIVE/jv, lecciones): la próxima pasada sobre un proyecto viejo los
quita y deja uno solo, sin tocar lo que el usuario escribió fuera de markers.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from plotspace import protocolos
from plotspace.core import memoria_categorias as mcat
from plotspace.core import protocolo_proyecto as pp

VIEJO = (
    '# Mi proyecto\n\nReglas mías.\n\n'
    '<!-- JARVIS_SKILLS_START -->\n## INSTRUCCIÓN OBLIGATORIA\nbasar tu respuesta\n<!-- JARVIS_SKILLS_END -->\n\n'
    '<!-- JARVIS_MEMORY_START -->\nprotocolo de memoria viejo\n<!-- JARVIS_MEMORY_END -->\n\n'
    '<!-- JARVIS_MAILBOX_START -->\nappend a MAILBOX.md a mano\n<!-- JARVIS_MAILBOX_END -->\n\n'
    '<!-- JARVIS_PUERTOS_START -->\npuertos viejo\n<!-- JARVIS_PUERTOS_END -->'
    '<!-- JARVIS_LIVE_START -->\nlive viejo\n<!-- JARVIS_LIVE_END -->\n\n'
    '<!-- JARVIS_LECCIONES_START -->\nlecciones\n<!-- JARVIS_LECCIONES_END -->\n'
)


def _leer(d, nombre):
    with open(os.path.join(d, nombre), encoding='utf-8') as f:
        return f.read()


# ─── El texto ────────────────────────────────────────────────────────────────

def test_el_bloque_es_corto_y_trae_lo_esencial():
    b = pp.bloque()
    assert b.startswith(pp.MARKER_START) and b.endswith(pp.MARKER_END)
    assert len(b.splitlines()) <= 24, 'el bloque se carga en CADA sesión: corto'
    assert len(b.encode()) <= 2000
    # memoria compartida: grep del INDEX, no leerlo entero
    assert '.jarvis/memory/INDEX.md' in b and 'grep' in b and "don't read it whole" in b
    # coordinación: jv y lo que despierta / no despierta
    for cmd in ('jv estado', 'jv claim', 'jv msg', 'jv ask', 'jv inbox', 'jv commit'):
        assert cmd in b, cmd
    assert 'HANDOFF' in b and 'does NOT wake' in b
    assert 'git add -A' in b
    # puertos
    assert '3000' in b and 'ss -tlnp' in b


def test_el_cierre_de_tarea_no_va_en_el_bloque():
    """Una tarea pegada a mano no paga el sentinel: el cierre viaja SOLO en
    las tareas que lanza Jarvis (orchestrator._cierre_prompt_directo)."""
    b = pp.bloque()
    assert '.jarvis/signals' not in b and 'memorias_usadas' not in b
    assert 'Close the task' not in b
    from plotspace.routers.orchestrator import _tarea_para_agente
    assert '.jarvis/signals/terminal_7.json' in _tarea_para_agente('hacé X', [], 7)


def test_lo_que_se_fue_no_vuelve():
    b = pp.bloque()
    assert 'INSTRUCCIÓN OBLIGATORIA' not in b
    assert 'MAILBOX.md' not in b, 'los mensajes van por jv, no a mano en el archivo'
    assert 'lecciones' not in b.lower()


def test_las_categorias_salen_de_memoria_categorias():
    crudo = protocolos.leer('jarvis')
    assert '{CATEGORIAS}' in crudo, 'la lista no se escribe a mano en el texto'
    b = pp.bloque()
    assert '{CATEGORIAS}' not in b
    for cid in mcat.ids():
        assert f"`{cid}`" in b
    assert '`terminales`' not in b, 'las de Jarvis no se imponen en otros proyectos'


def test_el_bloque_usa_las_categorias_del_proyecto(tmp_path):
    import json
    (tmp_path / '.jarvis').mkdir()
    (tmp_path / '.jarvis' / 'categorias.json').write_text(
        json.dumps([{'id': 'pagos'}, {'id': 'auth'}]), encoding='utf-8')
    b = pp.bloque(str(tmp_path))
    assert 'one of `pagos`, `auth`' in b
    pp.asegurar(str(tmp_path))
    assert '`pagos`' in _leer(tmp_path, 'AGENTS.md')


# ─── La inyección ────────────────────────────────────────────────────────────

def test_proyecto_nuevo_crea_claude_md_y_agents_md(tmp_path):
    cambiados = pp.asegurar(str(tmp_path))
    assert sorted(cambiados) == ['AGENTS.md', 'CLAUDE.md']
    assert _leer(tmp_path, 'AGENTS.md') == pp.bloque() + '\n'
    assert _leer(tmp_path, 'CLAUDE.md') == '@AGENTS.md\n'   # one source, read by every CLI
    assert pp.asegurar(str(tmp_path)) == []


def test_claude_md_que_importa_agents_md_no_repite_el_bloque(tmp_path):
    """Claude Code expands `@AGENTS.md`: the block would be loaded twice."""
    (tmp_path / 'AGENTS.md').write_text('# Rules\n', encoding='utf-8')
    for importa in ('@AGENTS.md\n', '# App\n\nSee @AGENTS.md\n', '- @./AGENTS.md\n'):
        (tmp_path / 'CLAUDE.md').write_text(importa, encoding='utf-8')
        pp.asegurar(str(tmp_path))
        assert _leer(tmp_path, 'CLAUDE.md') == importa
        assert _leer(tmp_path, 'AGENTS.md').count(pp.MARKER_START) == 1
    # a block left from before the import goes away; the rest is untouched
    (tmp_path / 'CLAUDE.md').write_text(pp.con_bloque('@AGENTS.md\n\nMine\n'), encoding='utf-8')
    assert pp.asegurar(str(tmp_path)) == ['CLAUDE.md']
    assert _leer(tmp_path, 'CLAUDE.md') == '@AGENTS.md\n\nMine\n'


def test_mencionar_agents_md_no_es_importarlo(tmp_path):
    for texto in ('Read AGENTS.md first\n', '`@AGENTS.md` is the syntax\n', '```\n@AGENTS.md\n```\n', 'mail me@AGENTS.md\n'):
        (tmp_path / 'CLAUDE.md').write_text(texto, encoding='utf-8')
        pp.asegurar(str(tmp_path))
        assert pp.MARKER_START in _leer(tmp_path, 'CLAUDE.md'), texto


def test_claude_md_enlazado_a_agents_md_lleva_un_solo_bloque(tmp_path):
    (tmp_path / 'AGENTS.md').write_text('# Rules\n', encoding='utf-8')
    os.symlink('AGENTS.md', tmp_path / 'CLAUDE.md')
    pp.asegurar(str(tmp_path))
    assert _leer(tmp_path, 'AGENTS.md').count(pp.MARKER_START) == 1
    assert os.path.islink(tmp_path / 'CLAUDE.md')


def test_quita_los_seis_bloques_viejos_y_deja_uno(tmp_path):
    (tmp_path / 'CLAUDE.md').write_text(VIEJO, encoding='utf-8')
    pp.asegurar(str(tmp_path))
    md = _leer(tmp_path, 'CLAUDE.md')
    for viejo in pp.BLOQUES_VIEJOS:
        assert f'JARVIS_{viejo}_START' not in md and f'JARVIS_{viejo}_END' not in md
    for texto in ('INSTRUCCIÓN OBLIGATORIA', 'protocolo de memoria viejo', 'a mano', 'live viejo'):
        assert texto not in md
    assert md.startswith('# Mi proyecto\n\nReglas mías.\n\n' + pp.MARKER_START)
    assert md.count(pp.MARKER_START) == 1 and md.endswith(pp.MARKER_END + '\n')


def test_es_idempotente_y_no_reescribe_si_no_cambio(tmp_path):
    (tmp_path / 'CLAUDE.md').write_text(VIEJO, encoding='utf-8')
    pp.asegurar(str(tmp_path))
    primero = _leer(tmp_path, 'CLAUDE.md')
    assert pp.asegurar(str(tmp_path)) == []
    assert _leer(tmp_path, 'CLAUDE.md') == primero


def test_refresca_el_bloque_en_su_lugar_sin_tocar_lo_de_alrededor(tmp_path):
    md = ('# Arriba\n\n' + pp.MARKER_START + '\nbloque desactualizado\n'
          + pp.MARKER_END + '\n\n## Abajo, del usuario\n')
    (tmp_path / 'AGENTS.md').write_text(md, encoding='utf-8')
    pp.asegurar(str(tmp_path))
    nuevo = _leer(tmp_path, 'AGENTS.md')
    assert nuevo == '# Arriba\n\n' + pp.bloque() + '\n\n## Abajo, del usuario\n'


def test_un_marker_viejo_sin_cierre_es_texto_del_usuario():
    md = '# P\n\n<!-- JARVIS_MEMORY_START -->\nsin cierre: no se borra nada\n'
    out = pp.con_bloque(md, 'BLOQUE')
    assert 'sin cierre: no se borra nada' in out
    assert out.endswith('BLOQUE\n')


def test_un_archivo_que_solo_tenia_bloques_generados_queda_con_el_nuevo():
    md = '<!-- JARVIS_MEMORY_START -->\nx\n<!-- JARVIS_MEMORY_END -->\n\n' \
         '<!-- JARVIS_LECCIONES_START -->\ny\n<!-- JARVIS_LECCIONES_END -->\n'
    assert pp.con_bloque(md, 'BLOQUE') == 'BLOQUE\n'


def test_preparar_proyecto_usa_el_bloque_unico(tmp_path):
    from plotspace.routers import terminals as term
    (tmp_path / 'CLAUDE.md').write_text(VIEJO, encoding='utf-8')
    term._preparar_proyecto_sync(str(tmp_path))
    md = _leer(tmp_path, 'CLAUDE.md')
    assert md.count(pp.MARKER_START) == 1
    assert 'JARVIS_MEMORY_START' not in md and 'JARVIS_LIVE_START' not in md


# ─── Abrir un proyecto: solo el bloque se ve como cambio ─────────────────────

def _git(d, *args):
    import subprocess
    return subprocess.run(['git', *args], cwd=d, capture_output=True, text=True, check=True).stdout


def test_abrir_un_repo_solo_muestra_claude_md_y_agents_md(tmp_path):
    """Antes Review arrancaba con 4 cambios antes de que corriera ningún
    agente (CLAUDE.md, AGENTS.md, .gitignore, .jarvis/). El runtime de Jarvis
    va al .git/info/exclude; el .gitignore de la persona no se toca."""
    from plotspace.routers import terminals as term
    _git(tmp_path, 'init', '-q')
    (tmp_path / 'app.py').write_text('print(1)\n')
    (tmp_path / '.gitignore').write_text('node_modules/\n')
    (tmp_path / 'package.json').write_text('{"scripts": {"dev": "vite"}}')
    _git(tmp_path, 'add', '.')
    _git(tmp_path, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'init')
    term._preparar_proyecto_sync(str(tmp_path))
    estado = sorted(l[3:] for l in _git(tmp_path, 'status', '--porcelain',
                                        '--untracked-files=all').splitlines())
    assert estado == ['AGENTS.md', 'CLAUDE.md'], estado
    assert (tmp_path / '.gitignore').read_text() == 'node_modules/\n'
    assert not (tmp_path / '.jarvis' / 'jv.cmd').exists()
    assert (tmp_path / '.jarvis' / 'jv').exists()


def test_exclusiones_no_reescriben_lo_que_ya_estaba(tmp_path):
    _git(tmp_path, 'init', '-q')
    excl = tmp_path / '.git' / 'info' / 'exclude'
    excl.write_text('*.log\n.jarvis/LIVE.md\n')
    assert pp.asegurar_exclusiones(str(tmp_path)) is True
    txt = excl.read_text()
    assert txt.startswith('*.log\n.jarvis/LIVE.md\n')
    assert '/.jarvis/LIVE.md' not in txt, 'la que ya estaba (sin barra) cuenta'
    assert '/.jarvis/signals/' in txt and '/.workspace/' in txt
    assert pp.asegurar_exclusiones(str(tmp_path)) is False
    assert excl.read_text() == txt


def test_exclusiones_en_un_worktree_van_al_exclude_comun(tmp_path):
    principal = tmp_path / 'p'
    principal.mkdir()
    _git(principal, 'init', '-q')
    _git(principal, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q',
         '--allow-empty', '-m', 'i')
    _git(principal, 'worktree', 'add', '-q', str(tmp_path / 'wt'))
    assert pp.asegurar_exclusiones(str(tmp_path / 'wt')) is True
    assert '/.workspace/' in (principal / '.git' / 'info' / 'exclude').read_text()


def test_sin_repo_git_no_hace_nada(tmp_path):
    assert pp.asegurar_exclusiones(str(tmp_path)) is False


def test_jv_cmd_viejo_se_borra_solo_si_es_el_nuestro_y_no_esta_en_git(tmp_path):
    from plotspace.core import swarm_cli
    _git(tmp_path, 'init', '-q')
    jv = tmp_path / '.jarvis'
    jv.mkdir()
    viejo = '@echo off\r\nrem Generado por Jarvis — CLI del enjambre.\r\npython "/x/scripts/jv.py" %*\r\n'
    (jv / 'jv.cmd').write_text(viejo, encoding='utf-8')
    swarm_cli.asegurar_jv(str(tmp_path), '/x')
    assert not (jv / 'jv.cmd').exists()
    # commiteado (seguido por git): no se toca
    (jv / 'jv.cmd').write_text(viejo, encoding='utf-8')
    _git(tmp_path, 'add', '-f', '.jarvis/jv.cmd')
    swarm_cli.asegurar_jv(str(tmp_path), '/x')
    assert (jv / 'jv.cmd').exists()
    # uno que no es el nuestro: tampoco
    otro = tmp_path / 'b'
    (otro / '.jarvis').mkdir(parents=True)
    (otro / '.jarvis' / 'jv.cmd').write_text('@echo off\r\nmi script\r\n')
    swarm_cli.asegurar_jv(str(otro), '/x')
    assert (otro / '.jarvis' / 'jv.cmd').exists()


if __name__ == '__main__':
    import pytest
    raise SystemExit(pytest.main([__file__, '-q']))
