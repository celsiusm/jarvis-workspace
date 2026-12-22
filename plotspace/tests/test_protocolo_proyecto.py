"""The only text Jarvis writes in a project's instructions (core/protocolo_proyecto.py
+ protocolos/jarvis.md): where it goes, that it never hides the project's own rules, and
that nothing else in those files changes, line endings included."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest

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
    with open(os.path.join(d, nombre), encoding='utf-8', newline='') as f:
        return f.read()


def _hay(d):
    return sorted(n for n in ('AGENTS.md', 'CLAUDE.md') if os.path.lexists(os.path.join(d, n)))


# ─── El texto ────────────────────────────────────────────────────────────────

def test_el_bloque_es_corto_y_trae_lo_esencial():
    b = pp.bloque()
    assert b.startswith(pp.MARKER_START) and b.endswith(pp.MARKER_END)
    assert len(b) <= 1250, 'it is loaded in EVERY session: about 330 tokens at most'
    assert '$JARVIS_TERMINAL_ID' in b, 'a teammate without Jarvis must be able to skip it'
    assert '$JARVIS_PORT' in b and '3000' not in b
    assert '.jarvis/memory/' in b and 'INDEX.md' in b and '`# Title`' in b
    for cmd in ('jv status', 'jv claim', 'jv ask', 'jv msg', 'jv commit'):
        assert cmd in b, cmd
    for afuera in ('.jarvis/signals', 'jv done', 'ss -tlnp', 'estado: vigente'):
        assert afuera not in b, afuera


def test_solo_un_agente_no_lee_nada_falso():
    """The block can't know how many agents are open: what is about the others comes
    after «if there are others», and committing is only on request."""
    antes, despues = pp.bloque().split('If there are others')
    assert 'Commit and push only when asked' in antes
    assert 'same files' in despues and 'Stay on this branch' in despues
    assert 'other agents' not in antes.lower()


# ─── Where it goes ───────────────────────────────────────────────────────────

REGLAS = '# App\n\nUse tabs.\n'


@pytest.mark.parametrize('hay, quedan, con', [
    ({}, ['AGENTS.md'], ['AGENTS.md']),
    ({'CLAUDE.md': REGLAS}, ['CLAUDE.md'], ['CLAUDE.md']),
    ({'AGENTS.md': REGLAS}, ['AGENTS.md'], ['AGENTS.md']),
    ({'AGENTS.md': REGLAS, 'CLAUDE.md': '@AGENTS.md\n'}, ['AGENTS.md', 'CLAUDE.md'], ['AGENTS.md']),
    ({'AGENTS.md': REGLAS, 'CLAUDE.md': REGLAS}, ['AGENTS.md', 'CLAUDE.md'], ['AGENTS.md', 'CLAUDE.md']),
])
def test_va_en_el_archivo_que_ya_hay_y_no_crea_ninguno_que_lo_tape(tmp_path, hay, quedan, con):
    """OpenCode and Pi read only the first name they find: an AGENTS.md next to a
    CLAUDE.md would hide the project's rules from them."""
    for n, txt in hay.items():
        (tmp_path / n).write_text(txt, encoding='utf-8')
    pp.asegurar(str(tmp_path))
    assert _hay(tmp_path) == quedan
    assert [n for n in quedan if pp.MARKER_START in _leer(tmp_path, n)] == con
    for n, txt in hay.items():
        assert _leer(tmp_path, n).startswith(txt)
    assert pp.asegurar(str(tmp_path)) == [], 'the second pass changes nothing'


def test_en_una_carpeta_de_un_repo_no_tapa_las_reglas_de_arriba(tmp_path):
    _git(tmp_path, 'init', '-q')
    web = tmp_path / 'packages' / 'web'
    web.mkdir(parents=True)
    (tmp_path / 'CLAUDE.md').write_text(REGLAS, encoding='utf-8')
    assert pp.asegurar(str(web)) == [] and _hay(web) == []
    assert _leer(tmp_path, 'CLAUDE.md') == REGLAS, 'outside the project nothing is written'
    (tmp_path / 'AGENTS.md').write_text(REGLAS, encoding='utf-8')
    assert pp.asegurar(str(web)) == ['AGENTS.md']


def test_deshace_el_archivo_de_mas_que_creaban_versiones_viejas(tmp_path):
    _git(tmp_path, 'init', '-q')
    (tmp_path / 'CLAUDE.md').write_text(pp.con_bloque(REGLAS), encoding='utf-8')
    (tmp_path / 'AGENTS.md').write_text(pp.con_bloque('', '<!-- JARVIS_START -->\nold\n<!-- JARVIS_END -->'))
    assert pp.asegurar(str(tmp_path)) == ['AGENTS.md'] and _hay(tmp_path) == ['CLAUDE.md']
    # The other way round, and one that is in git by now: that one is the person's.
    (tmp_path / 'AGENTS.md').write_text(REGLAS, encoding='utf-8')
    (tmp_path / 'CLAUDE.md').write_text(pp.con_bloque(''), encoding='utf-8')
    _git(tmp_path, 'add', 'CLAUDE.md')
    pp.asegurar(str(tmp_path))
    assert _hay(tmp_path) == ['AGENTS.md', 'CLAUDE.md']
    _git(tmp_path, 'rm', '-q', '--cached', 'CLAUDE.md')
    pp.asegurar(str(tmp_path))
    assert _hay(tmp_path) == ['AGENTS.md']


def test_un_archivo_vacio_de_la_persona_no_se_borra(tmp_path):
    _git(tmp_path, 'init', '-q')
    (tmp_path / 'AGENTS.md').write_text(REGLAS, encoding='utf-8')
    (tmp_path / 'CLAUDE.md').write_text('', encoding='utf-8')
    pp.asegurar(str(tmp_path))
    assert _hay(tmp_path) == ['AGENTS.md', 'CLAUDE.md']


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


def test_mencionar_agents_md_no_es_importarlo():
    for texto in ('Read AGENTS.md first\n', '`@AGENTS.md` is the syntax\n', '```\n@AGENTS.md\n```\n', 'mail me@AGENTS.md\n'):
        assert not pp.importa_agents(texto), texto


def test_un_archivo_enlazado_al_otro_lleva_un_solo_bloque_y_no_se_rompe(tmp_path):
    for real, enlace in (('AGENTS.md', 'CLAUDE.md'), ('CLAUDE.md', 'AGENTS.md')):
        for contenido in ('# Rules\n', pp.con_bloque('')):
            d = tmp_path / f'{real}-{len(contenido)}'
            d.mkdir()
            _git(d, 'init', '-q')
            (d / real).write_text(contenido, encoding='utf-8')
            os.symlink(real, d / enlace)
            pp.asegurar(str(d))
            assert _leer(d, real).count(pp.MARKER_START) == 1 and os.path.islink(d / enlace)
            assert pp.asegurar(str(d)) == []


# ─── What it does to the file ────────────────────────────────────────────────

def test_un_archivo_crlf_solo_suma_el_bloque(tmp_path):
    """Rewritten with other line endings, every line of the person shows as changed."""
    _git(tmp_path, 'init', '-q')
    _git(tmp_path, 'config', 'core.autocrlf', 'false')
    crlf = REGLAS.replace('\n', '\r\n') + 'una sola\n'          # and one line that wasn't
    (tmp_path / 'AGENTS.md').write_bytes(crlf.encode())
    _git(tmp_path, 'add', '.')
    pp.asegurar(str(tmp_path))
    n = len(pp.bloque().splitlines()) + 1
    assert _git(tmp_path, 'diff', '--numstat').split() == [str(n), '0', 'AGENTS.md']
    txt = _leer(tmp_path, 'AGENTS.md')
    assert '\n' not in txt[len(crlf):].replace('\r\n', '') and pp.asegurar(str(tmp_path)) == []
    # refreshing an old block in it is just as careful
    (tmp_path / 'AGENTS.md').write_bytes(('A\r\n\r\n' + pp.MARKER_START + '\r\nold\r\n' + pp.MARKER_END + '\r\nB\r\n').encode())
    pp.asegurar(str(tmp_path))
    assert _leer(tmp_path, 'AGENTS.md') == 'A\r\n\r\n' + pp.bloque().replace('\n', '\r\n') + '\r\nB\r\n'


def test_un_archivo_que_no_es_utf8_no_se_toca(tmp_path):
    (tmp_path / 'AGENTS.md').write_bytes('Convención\n'.encode('latin-1'))
    assert pp.asegurar(str(tmp_path)) == []
    assert (tmp_path / 'AGENTS.md').read_bytes() == 'Convención\n'.encode('latin-1')


def test_es_de_jarvis(tmp_path):
    """What tells «Jarvis added its block» from «the person changed their rules»."""
    _git(tmp_path, 'init', '-q')
    (tmp_path / 'AGENTS.md').write_text(REGLAS, encoding='utf-8')
    _git(tmp_path, 'add', '.')
    _git(tmp_path, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'i')
    pp.asegurar(str(tmp_path))
    d = str(tmp_path)
    assert pp.es_de_jarvis(d, 'AGENTS.md') and not pp.es_de_jarvis(d, 'app.py')
    (tmp_path / 'AGENTS.md').write_text(pp.con_bloque(REGLAS + 'New rule.\n'), encoding='utf-8')
    assert not pp.es_de_jarvis(d, 'AGENTS.md')
    (tmp_path / 'AGENTS.md').unlink()
    assert not pp.es_de_jarvis(d, 'AGENTS.md')
    (tmp_path / 'CLAUDE.md').write_text(pp.con_bloque(''), encoding='utf-8')
    assert pp.es_de_jarvis(d, 'CLAUDE.md')
    (tmp_path / 'CLAUDE.md').write_text('', encoding='utf-8')
    assert not pp.es_de_jarvis(d, 'CLAUDE.md')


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


def test_abrir_un_repo_solo_muestra_agents_md(tmp_path):
    """El runtime de Jarvis va al .git/info/exclude; el .gitignore de la persona
    no se toca."""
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
    assert estado == ['AGENTS.md'], estado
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


def test_con_el_disco_lleno_las_instrucciones_quedan_como_estaban(tmp_path, monkeypatch):
    """Opening a project must not be able to empty somebody's CLAUDE.md."""
    from plotspace.core import escritura
    d = tmp_path / 'p'
    d.mkdir()
    (d / 'CLAUDE.md').write_text('# Mis reglas\n', encoding='utf-8')
    monkeypatch.setattr(escritura.os, 'fsync', lambda fd: (_ for _ in ()).throw(OSError(28, 'No space left on device')))
    assert pp.asegurar(str(d)) == []
    assert (d / 'CLAUDE.md').read_text(encoding='utf-8') == '# Mis reglas\n' and os.listdir(d) == ['CLAUDE.md']


def test_el_claude_md_que_creaban_versiones_viejas_no_es_un_cambio_de_la_persona(tmp_path):
    _git(tmp_path, 'init', '-q')
    (tmp_path / 'CLAUDE.md').write_text('@AGENTS.md\n', encoding='utf-8')
    (tmp_path / 'AGENTS.md').write_text(pp.con_bloque(''), encoding='utf-8')
    assert pp.es_de_jarvis(str(tmp_path), 'CLAUDE.md') is True
    (tmp_path / 'AGENTS.md').write_text(pp.con_bloque(REGLAS), encoding='utf-8')
    assert pp.es_de_jarvis(str(tmp_path), 'CLAUDE.md') is False       # it brings in the person's rules
