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
    assert len(b.splitlines()) <= 32, 'el bloque se carga en CADA sesión: corto'
    # memoria compartida: grep del INDEX, no leerlo entero
    assert '.jarvis/memory/INDEX.md' in b and 'grep' in b and "don't read it whole" in b
    # coordinación: jv y lo que despierta / no despierta
    for cmd in ('jv estado', 'jv claim', 'jv msg', 'jv ask', 'jv inbox', 'jv commit'):
        assert cmd in b, cmd
    assert 'HANDOFF' in b and 'does NOT wake' in b
    assert 'git add -A' in b
    # puertos
    assert '3000' in b and 'ss -tlnp' in b
    # cierre de tarea
    assert '.jarvis/signals/terminal_${TID}.json' in b and 'memorias_usadas' in b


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
    for c in mcat.CATEGORIAS:
        assert f"`{c['id']}`" in b


# ─── La inyección ────────────────────────────────────────────────────────────

def test_proyecto_nuevo_crea_claude_md_y_agents_md(tmp_path):
    cambiados = pp.asegurar(str(tmp_path))
    assert sorted(cambiados) == ['AGENTS.md', 'CLAUDE.md']
    for nombre in pp.ARCHIVOS:
        md = _leer(tmp_path, nombre)
        assert md == pp.bloque() + '\n'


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


if __name__ == '__main__':
    import pytest
    raise SystemExit(pytest.main([__file__, '-q']))
