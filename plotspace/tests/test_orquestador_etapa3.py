# plotspace/tests/test_orquestador_etapa3.py
"""«The agent is ready» comes from agent_watch's state machine, never from the text of a CLI's banner."""
from plotspace.routers.orchestrator import listo_segun_fase


def test_listo_cuando_el_pane_se_asento():
    """agent_watch pasa a 'idle' cuando el CLI arrancó y quedó esperando."""
    assert listo_segun_fase({'fase': 'idle'}) is True


def test_listo_tambien_si_ya_esta_trabajando():
    """Un CLI que arranca produciendo output ya está listo para recibir."""
    assert listo_segun_fase({'fase': 'trabajando'}) is True


def test_no_listo_mientras_arranca():
    assert listo_segun_fase({'fase': 'arrancando'}) is False


def test_sin_estado_no_esta_listo():
    assert listo_segun_fase(None) is False
    assert listo_segun_fase({}) is False
