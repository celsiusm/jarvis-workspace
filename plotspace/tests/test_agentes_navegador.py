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
from plotspace.core import agentes_vista as VI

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
    # Acá se prueba el navegador solo (sin ventana); adentro del escritorio: test_agentes_escritorio.
    from plotspace.core.agentes_escritorio import Escritorios
    monkeypatch.setattr(Escritorios, 'disponible', staticmethod(lambda: False))
    # Cada test corre en su propio event loop: el driver de Playwright de otro test no sirve.
    from plotspace.core import remote_browser as rb
    monkeypatch.setattr(rb, '_pool', rb._Pool())
    yield f'http://127.0.0.1:{puerto}/'
    httpd.shutdown()


def _ancho_jpeg(img: bytes) -> int:
    i = 2
    while i < len(img) - 9:
        if img[i] == 0xFF and img[i + 1] in (0xC0, 0xC2):
            return img[i + 7] * 256 + img[i + 8]
        i += 2 + img[i + 2] * 256 + img[i + 3]
    return 0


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
            # abrir ya cuenta la página (sin captura): no hace falta un `ver` antes de actuar
            assert '[1] campo «Tu nombre»' in r and '[2] botón «Saludar»' in r
            img, texto = await nav.ver()
            assert len(img) > 1000 and 'Página: Prueba' in texto
            assert '[1] campo «Tu nombre»' in texto and '[2] botón «Saludar»' in texto
            import base64
            assert _ancho_jpeg(base64.b64decode(img)) == PC.MAX_ANCHO_VER          # ≤1024 px de ancho
            assert 'Captura de 1024×640' in texto
            r = await nav.escribir('Ana', ref=1)
            assert '«Tu nombre» = "Ana"' in r
            r = await nav.click(ref=2)
            assert await nav.page.text_content('#r') == 'Saludos, Ana'
            assert r.startswith('Clic hecho. Ahora:') and '[2] botón «Saludar»' in r
            with pytest.raises(RuntimeError):
                await nav.click(ref=99)
            # Las coordenadas son las de la captura (achicada): se re-escalan al clic.
            await nav.page.evaluate("document.getElementById('r').textContent = 'sin saludo'")
            caja = await nav.page.locator('button').bounding_box()
            await nav.click(x=(caja['x'] + 10) * 0.8, y=(caja['y'] + 10) * 0.8)
            assert await nav.page.text_content('#r') == 'Saludos, Ana'

            e = VI.Espectador()
            await nav.mirar(e)
            vistos = set()
            while 'cuadro' not in vistos:
                item = await asyncio.wait_for(e.cola.get(), 5)
                vistos.add('cuadro' if isinstance(item, bytes) else item['t'])
                if isinstance(item, bytes):
                    assert item[:2] == b'J1' and item[16:18] == b'\xff\xd8'       # cabecera + JPEG
                elif item['t'] == 'pestanas':
                    assert item['pestanas'][0]['activa'] and item['pestanas'][0]['titulo'] == 'Prueba'
            assert {'control', 'nav', 'estado', 'pestanas'} <= vistos
            await nav.dejar_de_mirar(e)

            # Se duerme y vuelve donde estaba; lo que se visitó queda en su página de inicio.
            await nav.cerrar()
            await nav.asegurar()
            await nav.page.wait_for_url(servidor)
            await nav.abrir(PC.PAG.INICIO)
            assert '«127.0.0.1»' not in await nav.page.title() and 'Prueba' in await nav.page.inner_text('ul')
            with pytest.raises(RuntimeError):
                await nav.abrir('file:///etc/passwd')
        finally:
            await nav.cerrar()
    asyncio.run(correr())


@pytest.fixture()
def proxy_de_la_maquina(monkeypatch):
    """The machine goes out through a proxy: notes the first line of each connection and refuses it."""
    pedidos, s = [], socket.socket()
    s.bind(('127.0.0.1', 0))
    s.listen(32)

    def atender():
        while True:
            try:
                c, _ = s.accept()
            except OSError:
                return
            with c:
                c.settimeout(2)
                try:
                    pedidos.append(c.recv(4096).split(b'\r\n')[0].decode('latin-1'))
                    c.sendall(b'HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n')
                except OSError:
                    pass
    threading.Thread(target=atender, daemon=True).start()
    for k in ('no_proxy', 'NO_PROXY'):
        monkeypatch.delenv(k, raising=False)
    for k in ('http_proxy', 'https_proxy', 'HTTP_PROXY', 'HTTPS_PROXY'):
        monkeypatch.setenv(k, f'http://127.0.0.1:{s.getsockname()[1]}')
    yield pedidos
    s.close()


def abrir_las_paginas_propias(pedidos, aid=11):
    """Opens, reloads and leaves Jarvis' own pages; returns what reached the proxy."""
    async def correr():
        nav = PC.NavegadorAgente(aid)
        try:
            try:
                await nav.asegurar()
            except Exception as e:
                pytest.skip(f'Chromium no disponible: {e}')
            await nav.page.wait_for_url(PC.PAG.INICIO)
            await nav.page.wait_for_selector('input')          # it works with nothing outside answering
            await nav.page.reload()
            await nav.ver_archivos()
            otra = await nav.ctx.new_page()
            await otra.goto(PC.PAG.INICIO)
            await asyncio.sleep(1.5)                           # favicons and preconnections come late
            await nav.cerrar()
            await nav.asegurar()                               # wakes up with its tabs
            await asyncio.sleep(1.5)
        finally:
            await nav.cerrar()
    asyncio.run(correr())
    return pedidos


def test_las_paginas_propias_nunca_salen_de_la_maquina(servidor, proxy_de_la_maquina):
    pedidos = abrir_las_paginas_propias(proxy_de_la_maquina)
    assert not [p for p in pedidos if '.jarvis' in p], pedidos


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


def test_con_el_control_de_la_persona_el_agente_espera(servidor, monkeypatch):
    """Con el navegador tomado, la acción del agente ESPERA (no
    se rechaza); si no se lo devuelven a tiempo, recién ahí falla."""
    nav = PC.NavegadorAgente(8)
    monkeypatch.setitem(PC.computadoras.navs, 8, nav)
    monkeypatch.setattr(VI, 'ESPERA_CONTROL_S', 0.4)
    nav.tomar()
    ag = {'id': 8}

    async def correr():
        r = await H.llamar(A.motor, ag, 'navegador_click', {'ref': 1})
        assert r['isError'] and 'tiene el control' in r['content'][0]['text']
        assert not nav.ctl.esperando
        await nav.devolver()
        assert not nav.ctl.de_la_persona()
    asyncio.run(correr())
    nav.tomar()
    nav.ctl.ts -= VI.CONTROL_VUELVE_S + 1
    assert not nav.ctl.de_la_persona()                    # vuelve sola tras 5 min quieta


def test_la_accion_espera_y_sigue_o_cuenta_lo_que_cambio(servidor, monkeypatch):
    """Devuelto sin tocar nada → la acción se hace; si la persona navegó
    mientras lo tenía → el agente se entera de dónde quedó y no actúa a ciegas."""
    monkeypatch.setattr(VI, 'ESPERA_CONTROL_S', 10)

    async def correr():
        nav = PC.NavegadorAgente(11)
        monkeypatch.setitem(PC.computadoras.navs, 11, nav)
        try:
            try:
                await nav.asegurar()
            except Exception as e:
                pytest.skip(f'Chromium no disponible: {e}')
            ag = {'id': 11}
            await nav.abrir(servidor)
            await nav.ver()                                   # numera los elementos
            nav.tomar()
            t = asyncio.create_task(H.llamar(A.motor, ag, 'navegador_escribir', {'ref': 1, 'texto': 'Leo'}))
            await asyncio.sleep(0.6)
            assert not t.done() and nav.ctl.esperando     # esperando, no rechazado
            await nav.devolver()
            r = await asyncio.wait_for(t, 10)
            assert not r.get('isError') and 'Escribí 3' in r['content'][0]['text']

            nav.tomar()
            t = asyncio.create_task(H.llamar(A.motor, ag, 'navegador_click', {'ref': 2}))
            await asyncio.sleep(0.4)
            nav.ctl.acciones += 1                              # la persona tocó algo
            await nav.page.goto(servidor + 'otra')
            await nav.devolver()
            r = await asyncio.wait_for(t, 10)
            texto = r['content'][0]['text']
            assert 'usó tu computadora' in texto and '/otra' in texto and not r.get('isError')
            assert await nav.page.text_content('#r') == 'sin saludo'    # no hizo el clic
        finally:
            await nav.cerrar()
    asyncio.run(correr())


PAGINA_DIALOGO = b"""<!doctype html><html><head><title>Confirmar</title></head><body>
<button onclick="document.getElementById('r').textContent = confirm('Borrar todo?') ? 'si' : 'no'">Borrar</button>
<p id="r">nada</p></body></html>"""


def test_dialogo_de_la_pagina_avisa_y_se_responde(servidor, monkeypatch):
    """Un confirm() frena la página: la acción vuelve enseguida contando del
    diálogo, sale la tarjeta «Acción necesaria» y navegador_dialogo lo responde."""
    avisos = []

    async def on_aviso(aid, fuente, grupo, nec):
        avisos.append((aid, fuente, grupo, nec))
    monkeypatch.setattr(PC.computadoras, 'on_aviso', on_aviso)
    monkeypatch.setattr(_H, 'do_GET', _servir(PAGINA_DIALOGO))

    async def correr():
        nav = PC.NavegadorAgente(12)
        monkeypatch.setitem(PC.computadoras.navs, 12, nav)
        try:
            try:
                await nav.asegurar()
            except Exception as e:
                pytest.skip(f'Chromium no disponible: {e}')
            ag = {'id': 12, 'computadora': False}
            await nav.abrir(servidor)
            await nav.ver()
            r = await asyncio.wait_for(H.llamar(A.motor, ag, 'navegador_click', {'ref': 1}), 10)
            assert 'diálogo' in r['content'][0]['text'] and 'Borrar todo?' in r['content'][0]['text']
            assert nav.dialogo_publico() == {'tipo': 'confirm', 'mensaje': 'Borrar todo?', 'defecto': ''}
            await asyncio.sleep(0.05)
            assert any(g == 'dialogo' and n and n['tipo'] == 'dialogo' for _, _, g, n in avisos)
            r = await H.llamar(A.motor, ag, 'navegador_ver', {})          # con diálogo: sólo texto
            assert r['content'][0]['type'] == 'text' and 'navegador_dialogo' in r['content'][0]['text']
            r = await H.llamar(A.motor, ag, 'navegador_dialogo', {'accion': 'aceptar'})
            assert 'aceptado' in r['content'][0]['text']
            await asyncio.sleep(0.3)
            assert await nav.page.text_content('#r') == 'si'
            assert avisos[-1][2] == 'dialogo' and avisos[-1][3] is None     # resuelto
            pest = await H.llamar(A.motor, ag, 'navegador_pestanas', {})
            assert '[0] Confirmar' in pest['content'][0]['text'] and '← activa' in pest['content'][0]['text']
        finally:
            await nav.cerrar()
    asyncio.run(correr())


def _servir(cuerpo):
    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.end_headers()
        self.wfile.write(cuerpo)
    return do_GET


if __name__ == '__main__':
    sys.exit(pytest.main([__file__, '-q']))
