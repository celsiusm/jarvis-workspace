"""B4: a fresh native install without Playwright's Chromium showed a raw
Playwright ASCII box in a truncated red line. Now the launch failure becomes a
SinChromium error whose message names the exact install command (the same one
⚙ → Computadora knows), which the Web Preview renders as a friendly panel."""
import asyncio
import sys

import pytest

from plotspace.core import remote_browser as rb

_CAJA = ("BrowserType.launch: Executable doesn't exist at /root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome\n"
         "╔════════════════════════════════════════════════╗\n"
         "║ Looks like Playwright was just installed or updated. ║\n"
         "║ Please run the following command to download new browsers: ║\n"
         "║     playwright install                                     ║\n"
         "╚════════════════════════════════════════════════╝")


class _ChromiumRoto:
    async def launch(self, **kw):
        raise Exception(_CAJA)


class _PW:
    chromium = _ChromiumRoto()


def test_comando_usa_el_python_del_server():
    cmd = rb.comando_instalar_chromium()
    assert 'playwright install chromium' in cmd
    assert sys.executable in cmd


def test_sin_paquete_suma_el_pip():
    cmd = rb.comando_instalar_chromium(sin_paquete=True)
    assert 'pip install playwright' in cmd and 'playwright install chromium' in cmd


def test_launch_sin_chromium_da_un_error_que_se_puede_leer(monkeypatch):
    monkeypatch.delenv('JARVIS_CHROMIUM', raising=False)
    pool = rb._Pool()
    pool._pw = _PW()
    with pytest.raises(rb.SinChromium) as e:
        asyncio.run(pool.browser())
    msg = str(e.value)
    assert 'playwright install chromium' in msg
    assert '╔' not in msg, 'no raw Playwright box'
    assert isinstance(e.value, rb.BrowserError)


def test_otro_error_de_launch_no_se_disfraza(monkeypatch):
    class _Otro:
        async def launch(self, **kw):
            raise Exception('no space left on device')

    class _PW2:
        chromium = _Otro()
    monkeypatch.delenv('JARVIS_CHROMIUM', raising=False)
    pool = rb._Pool()
    pool._pw = _PW2()
    with pytest.raises(Exception) as e:
        asyncio.run(pool.browser())
    assert not isinstance(e.value, rb.SinChromium)
