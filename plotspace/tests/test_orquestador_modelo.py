"""
Test: modelo del orquestador configurable.

`ORQUESTADOR_MODEL` (env var) es la fuente única del modelo; sin override es
'sonnet' (el alias del CLI).
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from plotspace.routers.orchestrator import ORQUESTADOR_MODEL


def test_default_es_sonnet():
    if not os.environ.get('ORQUESTADOR_MODEL'):
        assert ORQUESTADOR_MODEL == 'sonnet'
