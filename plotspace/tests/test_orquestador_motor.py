"""
Test: el prompt del orquestador para su único motor, la suscripción (claude -p
headless con la cuenta OAuth activa). El system prompt del CLI pide salida JSON
directa (sin la tool `responder`) y suma las instrucciones de exploración de
solo lectura.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from plotspace.routers.orchestrator import (
    SYSTEM_PROMPT,
    _system_prompt_cli,
)


def test_prompt_cli_sin_tool_responder():
    s = _system_prompt_cli()
    assert 'tool `responder`' not in s
    assert 'JSON' in s
    # el resto del prompt (mapa, enviar_prompt, tope real) sigue intacto
    assert '[Mapa del proyecto]' in s
    assert 'enviar_prompt' in s
    assert '__MAX_TERMINALES__' not in s


def test_prompt_cli_instruye_exploracion_solo_lectura():
    s = _system_prompt_cli()
    assert '## Read-only tools' in s
    assert 'Read' in s and 'Grep' in s
    # y el prompt base NO la trae (va solo en el bloque del CLI)
    assert '## Read-only tools' not in SYSTEM_PROMPT
