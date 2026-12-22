"""
Test: higiene del system prompt del orquestador (Etapa 6 del rework).

El prompt le MENTÍA al modelo sobre el sistema real: decía que el orquestador
commitea (falso), que el tope es 7 terminales (es MAX_TERMINALES=12), ofrecía solo
algunos CLIs y obligaba a repetir el protocolo de cierre en cada tarea (duplicado con el
sentinel del engine). Estos tests fijan que el drift no vuelva.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from plotspace.routers.orchestrator import (
    MAX_TERMINALES,
    RESPONDER_SCHEMA,
    SYSTEM_PROMPT,
    _tarea_para_agente,
)


# ─── El prompt dice la verdad sobre el sistema ───────────────────────────────

def test_tope_de_terminales_es_el_real():
    assert str(MAX_TERMINALES) in SYSTEM_PROMPT
    assert 'Máximo 7 terminales' not in SYSTEM_PROMPT


def test_nadie_commitea_salvo_que_la_persona_lo_pida():
    """The flow is Changes → review → Publish: what an agent already committed is no
    longer in the list to review."""
    assert 'leave their changes uncommitted' in SYSTEM_PROMPT
    assert 'Nobody commits, pushes or merges unless the user asks' in SYSTEM_PROMPT
    assert 'commit their own work' not in SYSTEM_PROMPT


def test_puede_abrir_todos_los_clis_del_catalogo():
    from plotspace.core import clis
    from plotspace.routers.terminals import _comando_lanzamiento
    enum = RESPONDER_SCHEMA['properties']['actions']['items']['properties']['ia_type']['enum']
    assert enum == [c['id'] for c in clis.CATALOGO] + ['manual']
    for cli in enum:
        assert f'"{cli}"' in SYSTEM_PROMPT, cli
        assert cli == 'manual' or _comando_lanzamiento(cli, None, False), f'{cli} abriría una consola vacía'


# ─── Nuevas capacidades documentadas ─────────────────────────────────────────

def test_documenta_enviar_prompt_y_reuso():
    assert 'enviar_prompt' in SYSTEM_PROMPT
    assert 'terminal_id' in SYSTEM_PROMPT


def test_documenta_mapa_del_proyecto():
    assert '[Mapa del proyecto]' in SYSTEM_PROMPT


# ─── El cierre es del ENGINE, no del LLM (fuente única) ──────────────────────

def test_prompt_no_exige_cierre_literal():
    assert 'CIERRE LITERAL' not in SYSTEM_PROMPT


def test_tarea_del_agente_lleva_el_cierre_sentinel():
    tarea = _tarea_para_agente('hacer X', [], 42)
    assert tarea.startswith('hacer X')
    assert tarea.count('.jarvis/jv done') == 1


def test_tarea_del_agente_lleva_su_territorio():
    tarea = _tarea_para_agente('hacer X', ['src/a.py', 'src/b/*'], 7)
    assert 'Your files: src/a.py, src/b/*.' in tarea
    assert 'jv claim' in tarea, 'necesitar otro archivo no es motivo para abandonar la tarea'


# ─── Tamaño y forma: viaja entero en CADA mensaje del chat ───────────────────

def test_el_prompt_fijo_entra_en_8_kb():
    from plotspace.routers.orchestrator import _system_prompt_cli
    assert len(_system_prompt_cli().encode()) <= 8192


def test_sin_decoracion_y_pocos_ejemplos():
    assert '═' not in SYSTEM_PROMPT and '══' not in SYSTEM_PROMPT
    assert SYSTEM_PROMPT.count('\nUser: ') <= 3


def test_la_plantilla_de_la_tarea_es_en_ingles():
    for titulo in ('Goal:', 'You may edit:', 'Do not touch:', 'Done when:', 'Preview:'):
        assert titulo in SYSTEM_PROMPT, titulo
    for viejo in ('OBJETIVO', 'PERMITIDO', 'PROHIBIDO', 'CRITERIO DE ÉXITO'):
        assert viejo not in SYSTEM_PROMPT, viejo


def test_conserva_las_reglas():
    p = SYSTEM_PROMPT
    for regla in ('INDEPENDENT', 'EXCLUSIVE', 'Reuse before creating', 'SEQUENTIAL',
                  'es_respuesta', 'ONE concrete question', '[Idioma]', 'Port 3000',
                  'run menu', 'Never escalate without diagnosing', 'image',
                  'JARVIS from Iron Man', 'sir'):
        assert regla in p, regla


# ─── El motor de workflows ya no existe (2026-09-28) ─────────────────────────

def test_prompt_sin_workflows_ni_reviewer():
    bajo = SYSTEM_PROMPT.lower()
    for palabra in ('workflow', 'reviewer', 'depende_de', 'paso_0'):
        assert palabra not in bajo, f'el prompt todavía menciona {palabra!r}'


def test_schema_sin_workflow_y_spawn_con_tarea():
    assert 'workflow' not in RESPONDER_SCHEMA['properties']
    props = RESPONDER_SCHEMA['properties']['actions']['items']['properties']
    assert props['tarea']['type'] == 'string'
    assert props['archivos']['type'] == 'array'


def test_prompt_documenta_spawn_con_tarea():
    assert '"type":"spawn_terminal","name":"Backend"' in SYSTEM_PROMPT
    assert '"tarea":' in SYSTEM_PROMPT and '"archivos":' in SYSTEM_PROMPT


# ─── Los ejemplos no sesgan con la estructura de Jarvis ──────────────────────

def test_ejemplos_sin_estructura_de_jarvis():
    assert 'frontend/sections/' not in SYSTEM_PROMPT
