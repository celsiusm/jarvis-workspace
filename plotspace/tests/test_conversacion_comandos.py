"""«/» in the Chat: the CLI's commands plus the project's and the person's own."""
import os

from plotspace.core.conversacion import comandos


def _escribir(base, rel, texto):
    p = os.path.join(str(base), rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'w') as f:
        f.write(texto)


def _por_nombre(lista):
    return {x['nombre']: x for x in lista}


def test_claude_junta_los_suyos_los_del_proyecto_y_los_de_la_persona(tmp_path):
    pro, home = tmp_path / 'p', tmp_path / 'h'
    _escribir(pro, '.claude/commands/deploy.md', '---\ndescription: "Sube a producción"\nargument-hint: [entorno]\n---\nHacé…')
    _escribir(pro, '.claude/commands/api/nueva.md', '# Crea una ruta\n\nPasos…')
    _escribir(pro, '.claude/skills/revisar/SKILL.md', '---\nname: revisar\ndescription: Revisa el estilo\n---\n')
    _escribir(home, '.claude/commands/deploy.md', '---\ndescription: la mía\n---\n')
    _escribir(home, '.claude/commands/simplify.md', 'La mía simplifica')
    c = _por_nombre(comandos.listar('claude', str(pro), str(home)))
    assert c['/deploy'] == {'nombre': '/deploy', 'detalle': 'Sube a producción', 'argumento': True, 'terminal': False}
    assert c['/api:nueva']['detalle'] == 'Crea una ruta' and not c['/api:nueva']['argumento']
    assert c['/revisar']['detalle'] == 'Revisa el estilo'
    assert c['/simplify']['detalle'] == 'La mía simplifica'
    assert not c['/compact']['argumento'] and not c['/compact']['terminal']
    assert c['/model']['argumento'] and c['/config']['terminal']


def test_nombres_raros_y_skills_que_no_se_llaman_no_aparecen(tmp_path):
    _escribir(tmp_path, '.claude/commands/con espacio.md', 'x')
    _escribir(tmp_path, '.claude/commands/<b>.md', 'x')
    _escribir(tmp_path, '.claude/skills/oculta/SKILL.md', '---\nname: oculta\nuser-invocable: false\n---\n')
    _escribir(tmp_path, '.claude/skills/bloque/SKILL.md', '---\nname: bloque\ndescription: >-\n  varias\n  líneas\n---\n')
    c = _por_nombre(comandos.listar('claude', str(tmp_path), str(tmp_path / 'nadie')))
    assert '/con espacio' not in c and '/<b>' not in c and '/oculta' not in c
    assert c['/bloque']['detalle'] == ''


def test_codex_usa_sus_prompts_y_los_demas_nada(tmp_path, monkeypatch):
    monkeypatch.delenv('CODEX_HOME', raising=False)
    _escribir(tmp_path, '.codex/prompts/notas.md', 'Escribí las notas de la versión')
    c = _por_nombre(comandos.listar('codex', str(tmp_path / 'p'), str(tmp_path)))
    assert c['/prompts:notas']['detalle'] == 'Escribí las notas de la versión' and '/compact' in c
    assert comandos.listar('opencode', str(tmp_path), str(tmp_path)) == []


def test_sin_nada_propio_solo_estan_los_del_cli(tmp_path):
    lista = comandos.listar('claude', str(tmp_path), str(tmp_path))
    assert [x['nombre'] for x in lista][:2] == ['/compact', '/clear']
    assert len({x['nombre'] for x in lista}) == len(lista)
