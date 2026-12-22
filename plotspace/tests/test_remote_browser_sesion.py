"""The browser tab's session: what it tells the panel (never losing a message to
a frame), why a page didn't open, and what goes along with a screenshot."""
import asyncio

import pytest

from plotspace.core import remote_browser as rb


class _Page:
    url = 'http://localhost:5173/'
    main_frame = object()
    ir = None

    async def title(self):
        return 'Café'

    async def goto(self, url, **k):
        if self.ir:
            raise self.ir

    async def screenshot(self, **k):
        return b'png'


class _CDP:
    def __init__(self):
        self.pedidos = []

    async def send(self, m, p=None):
        self.pedidos.append(m)


def _sesion():
    return rb.Sesion(None, _Page(), _CDP(), 800, 600)


async def _drenar(s):
    s._push(None)
    out = []
    while (m := await s.siguiente()) is not None:
        out.append(m)
    return out


@pytest.mark.parametrize('error,codigo', [
    ('Page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:5999/\nCall log:', 'nadie'),
    ('net::ERR_NAME_NOT_RESOLVED', 'no_existe'), ('net::ERR_CERT_AUTHORITY_INVALID', 'certificado'),
    ('Page.goto: Timeout 30000ms exceeded.', 'tiempo'), ('net::ERR_ABORTED', None), ('boom', 'otro')])
def test_why_it_didnt_open(error, codigo):
    assert rb.codigo_de_error(Exception(error)) == codigo


def test_loopback_nobody_vs_someone_elses(monkeypatch):
    monkeypatch.setattr(rb, '_puertos_loopback', lambda: set())
    s = _sesion()
    for escucha, codigo in ((False, 'nadie'), (True, 'ajeno')):
        monkeypatch.setattr(rb, '_alguien_escucha', lambda url, e=escucha: e)
        with pytest.raises(rb.BrowserError) as e:
            asyncio.run(s.navegar('http://localhost:5999/'))
        assert e.value.codigo == codigo


def test_a_slow_client_gets_the_last_frame_and_every_message():
    async def f():
        s = _sesion()
        for i in range(50):
            s._on_frame({'sessionId': i, 'data': f'f{i}'})
        s._informar(Exception('net::ERR_CONNECTION_REFUSED'), 'http://x')
        s._on_frame({'sessionId': 51, 'data': 'f51'})
        out = await _drenar(s)
        assert [m['t'] for m in out] == ['frame', 'err']
        assert out[0]['data'] == 'f51' and out[1]['codigo'] == 'nadie'
        s._on_frame({'sessionId': 52, 'data': 'f52'})
        assert (await _drenar(s)) == [{'t': 'frame', 'data': 'f52'}]
    asyncio.run(f())


def test_the_screenshot_carries_this_pages_errors():
    async def f():
        s = _sesion()
        s._anotar_error('ReferenceError: viejo')
        s._on_nav(s.page.main_frame)                 # another page: its errors start from zero
        for _ in range(3):
            s._anotar_error('TypeError:  carrito is\n undefined')
        await s.input({'t': 'foto'})
        out = await _drenar(s)
        foto = next(m for m in out if m['t'] == 'foto')
        assert foto['errores'] == ['TypeError: carrito is undefined']
        assert (foto['url'], foto['titulo'], foto['ancho']) == ('http://localhost:5173/', 'Café', 800)
        assert [m['n'] for m in out if m['t'] == 'consola'] == [1, 0, 1]
    asyncio.run(f())


def test_a_hidden_tab_doesnt_stream():
    async def f():
        s = _sesion()
        await s.iniciar_screencast()
        await s.input({'t': 'pausa', 'v': True})
        await s.iniciar_screencast()                 # a resize while hidden doesn't wake it up
        await s.input({'t': 'pausa', 'v': False})
        assert s.cdp.pedidos == ['Page.startScreencast', 'Page.stopScreencast', 'Page.startScreencast']
    asyncio.run(f())
