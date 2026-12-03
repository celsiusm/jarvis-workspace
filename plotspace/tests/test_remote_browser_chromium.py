"""Web Preview: el Chromium del servidor honra JARVIS_CHROMIUM como los navegadores
de los Agentes. Sin esto, con un Playwright cuya versión no coincide con los
browsers instalados (o un Chromium propio), el Preview mostraba «couldn't open
the browser: … Executable doesn't exist …» mientras los Agentes andaban."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from plotspace.core import remote_browser as rb


class _Chromium:
    def __init__(self):
        self.llamadas = []

    async def launch(self, **kw):
        self.llamadas.append(kw)
        return _Browser()


class _Browser:
    def is_connected(self):
        return True


class _PW:
    def __init__(self):
        self.chromium = _Chromium()


def _pool_con(pw):
    pool = rb._Pool()
    pool._pw = pw
    return pool


def test_preview_usa_jarvis_chromium_si_esta(monkeypatch):
    monkeypatch.setenv('JARVIS_CHROMIUM', '/opt/mi/chrome')
    pw = _PW()
    asyncio.run(_pool_con(pw).browser())
    assert pw.chromium.llamadas[0]['executable_path'] == '/opt/mi/chrome'
    assert 'channel' not in pw.chromium.llamadas[0]


def test_preview_sin_jarvis_chromium_usa_el_canal(monkeypatch):
    monkeypatch.delenv('JARVIS_CHROMIUM', raising=False)
    pw = _PW()
    asyncio.run(_pool_con(pw).browser())
    assert pw.chromium.llamadas[0].get('channel') == rb._CHANNEL
    assert 'executable_path' not in pw.chromium.llamadas[0]
