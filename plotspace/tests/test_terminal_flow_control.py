"""
Tests: flow control de punta a punta del stream PTY→WS→xterm.

Séptima capa del bug [[tmux-size-clamping]]: xterm.js 5.3 DESCARTA datos
(throw "write data discarded, use flow control to avoid losing data") cuando
su cola interna de write pasa 50MB (5e7). Esa cola se drena en slices de 12ms
encadenados con setTimeout(0), que Chrome estrangula en pestañas ocultas
(1 tick/seg al ocultarse; 1 tick/MINUTO tras 5 min — intensive throttling).
Los ws.onmessage NO se estrangulan: con agentes trabajando, los datos entran
a velocidad completa y solo se encolan → la cola cruza 50MB → se pierden
chunks arbitrarios (secuencias ANSI cortadas al medio) → el parser de xterm
queda desincronizado del modelo de tmux → letras rotas / contenido
multiplicado PERMANENTE (tmux manda diffs: nunca repinta lo que el browser
perdió) hasta el F5. Síntoma del usuario: "se rompe todo, se multiplica,
obligado a F5, casi siempre cuando un agente está por terminar" (= cuando
vuelve a la pestaña tras el aviso sonoro, después de tenerla tapada).

Invariantes que fijan el fix:
1. _FlujoWS: pendiente >= high frena; un ack que baja a <= low reanuda;
   sobre-ack (UTF-16 units del browser >= codepoints de Python) clampa en 0.
2. fc inactivo (cliente legacy sin &fc=1 en la URL del WS): jamás frena.
3. ws_terminal acepta el query param fc (wiring FastAPI).
(Los end-to-end sobre el PTY del motor classic se fueron con él, 2026-12; el
motor control-mode tiene los suyos.)
"""
import os
import sys

import pytest
import asyncio
import inspect

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import plotspace.routers.terminals as term

# Estos tests verifican el argv EXACTO de tmux: desde F5·2 el default es el
# termhost, así que hay que pedir ese motor explícitamente (ver conftest).
pytestmark = pytest.mark.usefixtures('motor_tmux')



# ─── 1/2: la clase _FlujoWS ───────────────────────────────────────────────────

def test_flujo_frena_en_high_y_reanuda_en_low():
    async def go():
        f = term._FlujoWS(activo=True, high=300, low=100)
        f.enviado(200)
        assert f.pendiente == 200
        await asyncio.wait_for(f.esperar_capacidad(), 1)   # < high: no frena
        f.enviado(200)                                     # 400 >= 300: frena
        assert not f._hay_capacidad.is_set()
        f.ack(250)                                         # 150 > low: sigue frenado
        assert not f._hay_capacidad.is_set()
        f.ack(100)                                         # 50 <= low: reanuda
        assert f._hay_capacidad.is_set()
        await asyncio.wait_for(f.esperar_capacidad(), 1)
    asyncio.run(go())


def test_flujo_inactivo_nunca_frena():
    """Cliente legacy (JS viejo cacheado, sin &fc=1): comportamiento de siempre."""
    async def go():
        f = term._FlujoWS(activo=False, high=10, low=5)
        f.enviado(10_000)
        assert f.pendiente == 0                            # ni contabiliza
        await asyncio.wait_for(f.esperar_capacidad(), 1)   # jamás bloquea
    asyncio.run(go())


def test_flujo_ack_clampa_en_cero_y_descarta_basura():
    """El browser cuenta UTF-16 units (>= codepoints de Python): el sobre-ack
    clampa en 0 en vez de irse a negativo. Acks basura no rompen la cuenta."""
    f = term._FlujoWS(activo=True, high=300, low=100)
    f.enviado(50)
    f.ack(9999)
    assert f.pendiente == 0
    f.ack('no-numero')
    f.ack(-5)
    f.ack(None)
    assert f.pendiente == 0


# ─── 1.bis: watermark adaptativo por visibilidad ─────────────────────────────

def test_flujo_visible_amplia_el_watermark():
    """Pestaña visible: el browser parsea a full y ackea rápido → watermark
    AMPLIO (el eco del tipeo no queda atrapado detrás del flood). Oculta:
    watermark ajustado (rAF frenado → proteger la cola de 50MB de xterm)."""
    f = term._FlujoWS(activo=True, visible=False)
    assert f.high == term.FC_HIGH and f.low == term.FC_LOW            # oculta: ajustado
    f.set_visible(True)
    assert f.high == term.FC_HIGH_VISIBLE and f.low == term.FC_LOW_VISIBLE  # visible: amplio
    assert term.FC_HIGH_VISIBLE > term.FC_HIGH                        # amplio es de verdad más grande


def test_flujo_default_es_visible():
    """Default VISIBLE = modo rápido: el caso común es el usuario mirando. Así el
    eco fluye aunque el frontend NO reporte visibilidad (JS viejo cacheado tras un
    update sin hard-reload). El frontend nuevo manda visible=false al ocultar."""
    f = term._FlujoWS(activo=True)
    assert f.high == term.FC_HIGH_VISIBLE and f.low == term.FC_LOW_VISIBLE


def test_flujo_set_visible_reevalua_el_gate():
    """Cambiar de visible↔oculto re-evalúa el gate con el watermark nuevo."""
    async def go():
        f = term._FlujoWS(activo=True, visible=True)   # high = FC_HIGH_VISIBLE (amplio)
        f.enviado(term.FC_HIGH + 50_000)               # supera el watermark OCULTO, no el visible
        assert f._hay_capacidad.is_set()               # visible: hay capacidad, no frena
        f.set_visible(False)                           # ahora el watermark es el ajustado
        assert not f._hay_capacidad.is_set()           # lo pendiente ya lo supera → frena
        f.set_visible(True)                            # vuelve a visible
        assert f._hay_capacidad.is_set()               # < amplio → reanuda
    asyncio.run(go())


def test_flujo_high_low_explicitos_ignoran_visibilidad():
    """high/low explícitos (tests/custom) son FIJOS: la visibilidad no los toca.
    Esto preserva el comportamiento de los tests de watermark chico."""
    f = term._FlujoWS(activo=True, high=300, low=100, visible=True)
    assert f.high == 300 and f.low == 100
    f.set_visible(False)
    assert f.high == 300 and f.low == 100


# ─── 4: wiring del endpoint ──────────────────────────────────────────────────

def test_ws_terminal_acepta_query_param_fc():
    params = inspect.signature(term.ws_terminal).parameters
    assert 'fc' in params, "ws_terminal debe aceptar el query param fc"


if __name__ == "__main__":
    test_flujo_frena_en_high_y_reanuda_en_low()
    test_flujo_inactivo_nunca_frena()
    test_flujo_ack_clampa_en_cero_y_descarta_basura()
    test_flujo_visible_amplia_el_watermark()
    test_flujo_default_es_visible()
    test_flujo_set_visible_reevalua_el_gate()
    test_flujo_high_low_explicitos_ignoran_visibilidad()
    test_ws_terminal_acepta_query_param_fc()
    print("OK")
