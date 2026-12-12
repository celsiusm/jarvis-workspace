# El puerto REAL de Jarvis (JARVIS_PORT) es el que dev_detect excluye de la
# detección de dev servers.

import importlib
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..')))


def test_puerto_jarvis_sigue_env_en_dev_detect():
    """dev_detect excluye al puerto REAL de Jarvis (no al 3000 fijo) de la
    detección de dev servers y los demos /static."""
    import plotspace.core.dev_detect as dd
    previo = os.environ.get('JARVIS_PORT')
    try:
        os.environ['JARVIS_PORT'] = '5432'
        assert importlib.reload(dd).PUERTO_JARVIS == 5432
        os.environ.pop('JARVIS_PORT', None)
        assert importlib.reload(dd).PUERTO_JARVIS == 3000
    finally:
        if previo is None:
            os.environ.pop('JARVIS_PORT', None)
        else:
            os.environ['JARVIS_PORT'] = previo
        importlib.reload(dd)
