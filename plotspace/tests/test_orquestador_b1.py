# plotspace/tests/test_orquestador_b1.py
"""B1: el orquestador NO le pega texto a un CLI que no está en su prompt.

Repro original: HOME nuevo → Claude Code en su selector de tema → «agregá un
/health» en el chat → Jarvis: «On it, sir. Se lo mando a Claude Code #2». El
Enter del pegado eligió un tema, el trust quedó en «❯ No, exit» y la tarea se
perdió. Acá se fija, con panes REALES de Claude Code 2.1.346:
  · es_libre / el rechazo de enviar_prompt (también es_respuesta);
  · send_to_agent no pega nada y deja el porqué;
  · la entrega de una tarea lanzada avisa en el chat en vez de mentir;
  · el trust se acepta eligiendo «Yes, I trust» (el Enter a ciegas era «No, exit»);
  · agent_watch mantiene st['pantalla'] y la Bandeja ve la pregunta."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest

import plotspace.routers.orchestrator as orch
from plotspace.core import agent_watch, bandeja, idioma_ui, orq_contexto

_FIX = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'panes')


def _pane(nombre):
    with open(os.path.join(_FIX, nombre), encoding='utf-8') as f:
        return f.read()


THEME = _pane('claude_2.1.346_theme.txt')
TRUST = _pane('claude_2.1.346_trust.txt')
READY = _pane('claude_2.1.346_ready.txt')


@pytest.fixture(autouse=True)
def _ingles(monkeypatch):
    monkeypatch.setattr(idioma_ui, 'actual', lambda: 'en')


class _Motor:
    """Motor de terminales falso: una pantalla por terminal y lo que se tecleó."""

    def __init__(self, pantallas):
        self.pantallas = dict(pantallas)
        self.teclas = []

    async def capturar_async(self, tid, lineas=None, unir=False):
        return self.pantallas.get(tid, '')

    def existe(self, tid):
        return True

    def enviar_tecla(self, tid, tecla):
        self.teclas.append((tid, 'tecla', tecla))

    def enviar_texto(self, tid, texto):
        self.teclas.append((tid, 'texto', texto))


# ─── es_libre y el rechazo de enviar_prompt ──────────────────────────────────

def test_idle_en_el_selector_de_tema_no_esta_libre():
    info = {'fase': 'idle', 'pantalla': bandeja.pantalla_bloqueante(THEME)}
    assert orq_contexto.es_libre(info) is False
    m = orq_contexto.motivo_no_libre(info, 'Claude Code #2')
    assert m.startswith('Claude Code #2 is on its setup screen')


def test_idle_en_su_prompt_esta_libre():
    info = {'fase': 'idle', 'pantalla': bandeja.pantalla_bloqueante(READY)}
    assert orq_contexto.es_libre(info) is True


def test_enviar_prompt_rechaza_la_pantalla_de_configuracion_tambien_como_respuesta():
    info = {'fase': 'idle', 'pantalla': bandeja.pantalla_bloqueante(TRUST)}
    for es_respuesta in (False, True):
        m = orch._motivo_rechazo_envio(info, es_respuesta, 'Claude Code #2')
        assert 'Claude Code #2 is on its setup screen' in m
        assert 'finish it there first' in m


def test_un_menu_numerado_se_contesta_pero_no_recibe_tareas():
    pant = bandeja.pantalla_bloqueante(' Do you want to proceed?\n ❯ 1. Yes\n   2. No\n')
    info = {'fase': 'idle', 'pantalla': pant}
    assert orch._motivo_rechazo_envio(info, True) == ''
    assert 'question on screen' in orch._motivo_rechazo_envio(info, False)


def test_el_bloque_de_estado_lo_marca_para_el_orquestador():
    t = [{'id': 11, 'nombre': 'Claude Code #2', 'tipo_ia': 'claude'}]
    txt = orq_contexto.formatear_bloque_terminales(
        t, {11: {'fase': 'idle', 'pantalla': bandeja.pantalla_bloqueante(THEME)}})
    assert 'NO ESTÁ EN SU PROMPT' in txt and 'Choose the text style' in txt
    assert 'libres: ninguna' in txt


# ─── send_to_agent: nada se pega en un menú ──────────────────────────────────

def test_send_to_agent_no_pega_en_el_selector_de_tema(monkeypatch):
    motor = _Motor({5: THEME})
    monkeypatch.setattr(orch, 'backend', lambda: motor)
    monkeypatch.setattr(orch, '_nombre_terminal', lambda tid: 'Claude Code #2')
    pegados = []
    monkeypatch.setattr(orch.subprocess, 'run', lambda *a, **k: pegados.append(a))
    ok = asyncio.run(orch.send_to_agent(5, 'Add a /health endpoint'))
    assert ok is False
    assert pegados == [] and motor.teclas == []
    assert orch._motivos_no_entrega.pop(5).startswith('Claude Code #2 is on its setup screen')


def test_send_to_agent_sin_prefijo_y_registra_la_tarea(monkeypatch):
    motor = _Motor({6: READY})
    monkeypatch.setattr(orch, 'backend', lambda: motor)

    class _R:
        returncode = 0
        stderr = b''
    pegados = []
    monkeypatch.setattr(orch.subprocess, 'run', lambda argv, **k: pegados.append(argv) or _R())
    monkeypatch.setattr(orch.asyncio, 'sleep', _no_dormir)
    monkeypatch.setattr(orch, 'get_db', _db_rota)
    orq_contexto._envios.pop(6, None)
    assert asyncio.run(orch.send_to_agent(6, 'Add a /health endpoint')) is True
    texto = pegados[0][pegados[0].index('--') + 1]
    assert texto == 'Add a /health endpoint', 'sin «Lee tu CLAUDE.md primero»'
    assert orq_contexto.ultimo_envio(6)[1] == 'Add a /health endpoint'


def test_send_to_agent_registrar_false_no_pisa_la_tarea(monkeypatch):
    motor = _Motor({7: READY})
    monkeypatch.setattr(orch, 'backend', lambda: motor)

    class _R:
        returncode = 0
        stderr = b''
    monkeypatch.setattr(orch.subprocess, 'run', lambda argv, **k: _R())
    monkeypatch.setattr(orch.asyncio, 'sleep', _no_dormir)
    monkeypatch.setattr(orch, 'get_db', _db_rota)
    orq_contexto.registrar_envio(7, 'la tarea de verdad')
    assert asyncio.run(orch.send_to_agent(7, '📬 Mailbox — 1 message', registrar=False))
    assert orq_contexto.ultimo_envio(7)[1] == 'la tarea de verdad'


async def _no_dormir(*a, **k):
    return None


def _db_rota():
    raise RuntimeError('sin DB en este test')


# ─── La entrega de una tarea lanzada: el chat se entera ──────────────────────

def test_tarea_lanzada_a_un_cli_en_su_setup_avisa_y_no_miente(monkeypatch):
    motor = _Motor({9: THEME})
    monkeypatch.setattr(orch, 'backend', lambda: motor)
    monkeypatch.setattr(orch, '_nombre_terminal', lambda tid: 'Claude Code #2')
    monkeypatch.setattr(orch, 'ESPERA_PANTALLA_S', 0.01)
    esperas = []

    async def nunca_listo(tid, timeout=30.0):
        esperas.append(timeout)
        return False
    monkeypatch.setattr(orch, '_esperar_agente_listo', nunca_listo)
    chat = []

    async def avisar(pid, es, en):
        chat.append(en)
    monkeypatch.setattr(orch, '_avisar_chat', avisar)
    monkeypatch.setattr(orch, '_avisar_agentes', _no_dormir)
    enviados = []

    async def send(*a, **k):
        enviados.append(a)
        return True
    monkeypatch.setattr(orch, 'send_to_agent', send)

    ok = asyncio.run(orch._entregar_tarea_cuando_listo(1, 9, 'Claude Code #2', 'tarea'))
    assert ok is False and enviados == []
    assert esperas == [30.0, 0.01], 'espera a la persona antes de rendirse'
    assert chat[0].startswith('⚠️ Claude Code #2 is on its setup screen')
    assert 'finish it there first' in chat[0]
    assert "didn't deliver the task to Claude Code #2" in chat[1]


def test_tarea_que_llega_cuando_la_persona_termina_el_setup(monkeypatch):
    motor = _Motor({9: THEME})
    monkeypatch.setattr(orch, 'backend', lambda: motor)
    monkeypatch.setattr(orch, '_nombre_terminal', lambda tid: 'Claude Code #2')
    llamadas = []

    async def listo_a_la_segunda(tid, timeout=30.0):
        llamadas.append(timeout)
        return len(llamadas) > 1
    monkeypatch.setattr(orch, '_esperar_agente_listo', listo_a_la_segunda)
    chat = []

    async def avisar(pid, es, en):
        chat.append(en)
    monkeypatch.setattr(orch, '_avisar_chat', avisar)
    monkeypatch.setattr(orch, '_avisar_agentes', _no_dormir)
    enviados = []

    async def send(tid, texto, **k):
        enviados.append((tid, texto))
        return True
    monkeypatch.setattr(orch, 'send_to_agent', send)
    assert asyncio.run(orch._entregar_tarea_cuando_listo(1, 9, 'Claude Code #2', 'tarea')) is True
    assert enviados == [(9, 'tarea')]
    assert len(chat) == 1 and 'as soon as it reaches its prompt' in chat[0]


# ─── El trust: elegir «Yes, I trust», nunca un Enter a ciegas ────────────────

def test_plan_aceptar_trust_sin_numero_baja_una_y_enter():
    assert orch.plan_aceptar_trust(bandeja.pantalla_bloqueante(TRUST)) == [
        ('tecla', 'Down'), ('tecla', 'Enter')]


def test_plan_aceptar_trust_numerado_usa_el_digito():
    viejo = (' Do you trust the files in this folder?\n\n /home/me/p\n\n'
             ' ❯ 1. Yes, proceed\n   2. No, exit\n\n Enter to confirm · Esc to exit\n')
    assert orch.plan_aceptar_trust(bandeja.pantalla_bloqueante(viejo)) == [('texto', '1')]


@pytest.mark.parametrize('pane', [THEME, READY, ''])
def test_plan_aceptar_trust_no_toca_otras_pantallas(pane):
    assert orch.plan_aceptar_trust(bandeja.pantalla_bloqueante(pane)) is None


def test_esperar_listo_acepta_el_trust_y_espera_el_prompt(monkeypatch):
    motor = _Motor({4: TRUST})
    monkeypatch.setattr(orch, 'backend', lambda: motor)

    async def tick(segundos):
        # Después de elegir «Yes» Claude arranca y queda en su prompt.
        if motor.teclas and motor.pantallas[4] is TRUST:
            motor.pantallas[4] = READY
    monkeypatch.setattr(orch.asyncio, 'sleep', tick)
    monkeypatch.setitem(agent_watch._estados, 4, {'fase': 'idle'})
    assert asyncio.run(orch._esperar_agente_listo(4, timeout=5)) is True
    assert motor.teclas == [(4, 'tecla', 'Down'), (4, 'tecla', 'Enter')]


# ─── agent_watch: st['pantalla'] ─────────────────────────────────────────────

def test_con_pantalla_se_recalcula_solo_si_el_pane_cambio(monkeypatch):
    st = agent_watch.con_pantalla({'fase': 'idle', 'hash': 1}, {}, THEME)
    assert st['pantalla']['tipo'] == 'setup'
    llamadas = []
    monkeypatch.setattr(bandeja, 'pantalla_bloqueante', lambda t: llamadas.append(t))
    igual = agent_watch.con_pantalla({'fase': 'idle', 'hash': 1}, st, THEME)
    assert igual['pantalla'] == st['pantalla'] and llamadas == []
    agent_watch.con_pantalla({'fase': 'idle', 'hash': 2}, st, READY)
    assert llamadas == [READY]


def test_hay_pregunta_ve_las_pantallas_sin_numero():
    """La Bandeja marca «esperando» un CLI quieto en su arranque (tasks.py
    usa agent_watch.hay_pregunta) y ahora trae el texto de la pregunta."""
    assert agent_watch.hay_pregunta(THEME) is True
    assert agent_watch.hay_pregunta(TRUST) is True
    assert agent_watch.hay_pregunta(READY) is False


if __name__ == '__main__':
    sys.exit(pytest.main([__file__, '-q']))
