# plotspace/tests/test_agentes_navegador.py
"""El navegador propio de un Agente (core/agentes_pc.NavegadorAgente) contra
un Chromium real y una página servida en loopback: abrir → ver (captura +
elementos numerados) → escribir → click → la página cambió; la vista en vivo
recibe frames; con el control tomado por la persona, el agente no actúa.
Se saltea si no hay Chromium de Playwright en la máquina."""
import asyncio
import http.server
import os
import socket
import sys
import threading

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest

from plotspace.core import agentes as A
from plotspace.core import agentes_herramientas as H
from plotspace.core import agentes_pc as PC

PAGINA = b"""<!doctype html><html><head><title>Prueba</title></head><body>
<h1>Hola agente</h1>
<input id="q" placeholder="Tu nombre">
<button onclick="document.getElementById('r').textContent='Saludos, '+document.getElementById('q').value">Saludar</button>
<p id="r">sin saludo</p>
</body></html>"""


class _H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.end_headers()
        self.wfile.write(PAGINA)

    def log_message(self, *a):
        pass


@pytest.fixture()
def servidor(monkeypatch, tmp_path):
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    puerto = s.getsockname()[1]
    s.close()
    httpd = http.server.ThreadingHTTPServer(('127.0.0.1', puerto), _H)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    monkeypatch.setenv('JARVIS_BROWSER_LOOPBACK', 'all')
    if not os.environ.get('JARVIS_CHROMIUM') and os.path.exists('/opt/pw-browsers/chromium'):
        monkeypatch.setenv('JARVIS_CHROMIUM', '/opt/pw-browsers/chromium')   # la del contenedor
    monkeypatch.setattr(PC, 'ruta_data', lambda *p: str(tmp_path.joinpath(*p)))
    # Cada test corre en su propio event loop: el driver de Playwright de otro test no sirve.
    from plotspace.core import remote_browser as rb
    monkeypatch.setattr(rb, '_pool', rb._Pool())
    yield f'http://127.0.0.1:{puerto}/'
    httpd.shutdown()


def test_navegador_del_agente_de_punta_a_punta(servidor):
    async def correr():
        nav = PC.NavegadorAgente(7)
        try:
            try:
                await nav.asegurar()
            except Exception as e:  # sin Chromium instalado
                pytest.skip(f'Chromium no disponible: {e}')
            assert os.path.isdir(nav.dir_perfil)          # perfil persistente propio
            r = await nav.abrir(servidor)
            assert 'Prueba' in r and nav.sitio() == '127.0.0.1'
            img, texto = await nav.ver()
            assert len(img) > 1000 and 'Página: Prueba' in texto
            assert '[1] campo «Tu nombre»' in texto and '[2] botón «Saludar»' in texto
            await nav.escribir('Ana', ref=1)
            await nav.click(ref=2)
            assert await nav.page.text_content('#r') == 'Saludos, Ana'
            with pytest.raises(RuntimeError):
                await nav.click(ref=99)

            cola = asyncio.Queue(maxsize=8)
            await nav.mirar(cola)
            vistos = set()
            for _ in range(3):
                vistos.add((await asyncio.wait_for(cola.get(), 5))['t'])
            assert {'control', 'nav', 'frame'} <= vistos
            await nav.dejar_de_mirar(cola)
        finally:
            await nav.cerrar()
    asyncio.run(correr())


def test_perfil_tomado_por_un_chromium_huerfano(servidor):
    """Tras un re-exec el Chromium viejo queda vivo con el perfil: el nuevo lo cierra y arranca."""
    async def correr():
        viejo = PC.NavegadorAgente(9)
        try:
            await viejo.asegurar()
        except Exception as e:
            pytest.skip(f'Chromium no disponible: {e}')
        nuevo = PC.NavegadorAgente(9)          # mismo agente, mismo perfil, otro «Jarvis»
        try:
            await nuevo.asegurar()
            assert nuevo.abierto
            r = await nuevo.abrir(servidor)
            assert 'Prueba' in r
        finally:
            await nuevo.cerrar()
            try:
                await viejo.cerrar()
            except Exception:
                pass
    asyncio.run(correr())


def test_con_el_control_de_la_persona_el_agente_no_actua(servidor, monkeypatch):
    nav = PC.NavegadorAgente(8)
    monkeypatch.setitem(PC.computadoras.navs, 8, nav)
    nav.tomar()
    ag = {'id': 8, 'computadora': False}

    async def correr():
        r = await H.llamar(A.motor, ag, 'navegador_click', {'ref': 1})
        assert r['isError'] and 'tiene el control' in r['content'][0]['text']
        nav.devolver()
        assert not nav.persona_tiene_control()
    asyncio.run(correr())
    nav.control_ts = 0
    nav.tomar()
    nav.control_ts -= PC.CONTROL_VUELVE_S + 1
    assert not nav.persona_tiene_control()                # vuelve sola tras 5 min quieta


if __name__ == '__main__':
    sys.exit(pytest.main([__file__, '-q']))
