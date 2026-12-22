"""JARVIS — Browser server-side (Chromium headless + screencast CDP).

POR QUÉ EXISTE
==============
Un `<iframe>` sólo muestra lo que se deja embeber (`X-Frame-Options`/`CSP
frame-ancestors` dejan en blanco a casi todo lo de afuera). Este módulo es el
motor ÚNICO del panel «Navegador»: un Chromium real del lado del server, del que
se transmite el video por screencast CDP y al que se le reenvía el input. Adentro
entra cualquier sitio, y Jarvis puede sacarle una captura con los errores de su
consola para dársela a un agente (`Sesion.foto`).

SEGURIDAD
=========
Todo lo que navega el usuario pasa por el guard anti-SSRF (`core/ssrf.py`): el
server no puede quedar apuntando a loopback/metadata. Ver `_guard`.

CONCURRENCIA
============
Playwright async corre sobre el MISMO event loop de uvicorn (que es asyncio
puro: el repo no usa uvloop). Un Chromium se comparte entre sesiones; cada WS
abre un contexto aislado (cookies/storage propios).
"""
import asyncio
import base64
import os
import shlex
import socket
import sys
from collections import deque
from typing import Optional
from urllib.parse import urlsplit

from plotspace.core import ssrf

# Un Chromium por proceso; cada pestaña es un contexto. El tope evita que N
# pestañas se coman la RAM (cada contexto ronda las decenas de MB). El front abre
# hasta 5 (MAX_TABS): queda lugar para otra ventana de Jarvis.
MAX_SESIONES = 8
# Tamaño de un frame del screencast (JPEG). 70 es el balance calidad/peso.
CALIDAD_JPEG = 70
# Ancho/alto del stream: no manda más píxeles de los que se muestran.
MIN_ANCHO = 240
MIN_ALTO = 160
MAX_ANCHO = 1600
MAX_ALTO = 1100
MAX_ERRORES = 12   # errores de consola que se recuerdan por página


def _args_chromium():
    """Flags de headless en contenedor/WSL: sin sandbox, sin GPU, sin /dev/shm.
    `--disable-blink-features=AutomationControlled` evita el fingerprint obvio
    que activa los muros anti-bot de X/Google."""
    return ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
            '--hide-scrollbars',
            '--disable-blink-features=AutomationControlled']


# Playwright usa por defecto el `headless_shell`, que los muros anti-bot
# detectan: X/Twitter devuelve un documento VACÍO y el panel queda en blanco.
# `channel='chromium'` usa el Chromium full en el headless NUEVO: no lo detectan
# y NO abre ventana (headed sobre WSLg sí mostraba la ventana en Windows).
_CHANNEL = 'chromium'


# UA de desktop real: el "HeadlessChrome" del default dispara muros anti-bot
# en X, Google, YouTube… El motor tiene que parecer un browser normal.
_UA = ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
       '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36')


def comando_instalar_chromium(sin_paquete: bool = False) -> str:
    """The command that installs the Web Preview's Chromium — the same one
    ⚙ → Computadora knows (core/agentes_computadora.INSTALAR_CHROMIUM), with
    THIS server's interpreter so it lands in the right venv."""
    try:
        from plotspace.core.agentes_computadora import INSTALAR_CHROMIUM as base
    except Exception:
        base = 'python -m playwright install chromium'
    py = shlex.quote(sys.executable or 'python')
    cmd = py + base[len('python'):] if base.startswith('python ') else base
    if sin_paquete:
        cmd = f'{py} -m pip install playwright && {cmd}'
    return cmd


def _es_falta_de_chromium(err) -> bool:
    t = str(err or '')
    return "Executable doesn't exist" in t or 'playwright install' in t


def _msg_sin_chromium(sin_paquete: bool = False) -> str:
    from plotspace.core.idioma_ui import L
    cmd = comando_instalar_chromium(sin_paquete)
    return L(f'Falta el navegador del Web Preview (Chromium). Instalalo con: {cmd}',
             f"The Web Preview's browser (Chromium) isn't installed. Install it with: {cmd}")


class BrowserError(Exception):
    """No se pudo abrir/navegar la sesión de browser. `codigo` le dice al front
    qué explicar (ver `codigo_de_error`)."""

    def __init__(self, mensaje: str, codigo: str = 'otro'):
        super().__init__(mensaje)
        self.codigo = codigo


class SinChromium(BrowserError):
    """Playwright or its Chromium is missing: the message carries the command."""

    def __init__(self, sin_paquete: bool = False):
        super().__init__(_msg_sin_chromium(sin_paquete), 'sin_chromium')
        self.comando = comando_instalar_chromium(sin_paquete)


_CODIGOS = (('ERR_CONNECTION_REFUSED', 'nadie'), ('ERR_NAME_NOT_RESOLVED', 'no_existe'),
            ('ERR_INTERNET_DISCONNECTED', 'sin_red'), ('ERR_PROXY', 'sin_red'), ('ERR_TUNNEL', 'sin_red'),
            ('ERR_CERT', 'certificado'), ('ERR_SSL', 'certificado'), ('ERR_TIMED_OUT', 'tiempo'),
            ('ERR_CONNECTION', 'cortada'), ('ERR_EMPTY_RESPONSE', 'cortada'), ('Timeout', 'tiempo'))


def codigo_de_error(e) -> Optional[str]:
    """El porqué de una navegación fallida en una palabra que el front sabe
    explicar: nadie · ajeno · no_existe · sin_red · certificado · tiempo ·
    cortada · no_permitida · sin_chromium · otro. None = no fue un error (la
    persona navegó a otro lado antes de que terminara). PURA."""
    if isinstance(e, BrowserError):
        return e.codigo
    t = str(e or '')
    if 'ERR_ABORTED' in t or 'interrupted by another navigation' in t:
        return None
    return next((c for marca, c in _CODIGOS if marca in t), 'otro')


class _Pool:
    """Chromium compartido, arrancado perezosamente y protegido por lock."""

    def __init__(self):
        self._lock = asyncio.Lock()
        self._pw = None
        self._browser = None
        self.vivas = 0

    async def playwright(self):
        """El driver de Playwright compartido (lo usan también los navegadores
        persistentes de los Agentes, `core/agentes_pc.py`)."""
        async with self._lock:
            if self._pw is None:
                from playwright.async_api import async_playwright
                self._pw = await async_playwright().start()
            return self._pw

    async def browser(self):
        async with self._lock:
            if self._browser is None or not self._browser.is_connected():
                if self._pw is None:
                    try:
                        from playwright.async_api import async_playwright
                    except ImportError:
                        raise SinChromium(sin_paquete=True)
                    self._pw = await async_playwright().start()
                exe = os.environ.get('JARVIS_CHROMIUM')   # un Chromium propio, igual que los Agentes
                if exe:
                    self._browser = await self._pw.chromium.launch(
                        headless=True, executable_path=exe, args=_args_chromium())
                    return self._browser
                try:
                    self._browser = await self._pw.chromium.launch(
                        headless=True, channel=_CHANNEL, args=_args_chromium())
                except Exception:
                    # Sin el build `chromium` full: default (peor fingerprint,
                    # pero el motor no se cae). Without ANY Chromium (a fresh
                    # native install), say how to install it instead of
                    # Playwright's raw ASCII box.
                    try:
                        self._browser = await self._pw.chromium.launch(
                            headless=True, args=_args_chromium())
                    except Exception as e:
                        if _es_falta_de_chromium(e):
                            raise SinChromium() from None
                        raise
            return self._browser

    async def cerrar_todo(self):
        async with self._lock:
            try:
                if self._browser:
                    await self._browser.close()
            except Exception:
                pass
            try:
                if self._pw:
                    await self._pw.stop()
            except Exception:
                pass
            self._browser = None
            self._pw = None


_pool = _Pool()


_LOOPBACK = ('localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]')


def _puertos_loopback() -> set:
    """Puertos de loopback que el browser puede abrir: los dev servers que Jarvis
    detectó. `JARVIS_BROWSER_LOOPBACK=all` abre cualquier puerto (salvo el de Jarvis)."""
    try:
        from plotspace.core import dev_detect
        if os.environ.get('JARVIS_BROWSER_LOOPBACK', '').strip().lower() == 'all':
            return set(range(1, 65536)) - {dev_detect.PUERTO_JARVIS}
        return dev_detect.puertos_vivos()
    except Exception:
        return set()


def _alguien_escucha(url: str) -> bool:
    """¿Hay algo atendiendo en ese host:puerto de loopback? (sync, 0,4 s)"""
    try:
        p = urlsplit(url)
        with socket.create_connection(('127.0.0.1', p.port or (443 if p.scheme == 'https' else 80)), 0.4):
            return True
    except (OSError, ValueError):
        return False


def _scheme_permitido(url: str) -> bool:
    s = url.split(':', 1)[0].lower() if ':' in url else ''
    return s in ('http', 'https', 'data', 'blob', 'about')


async def _guard(route):
    """Guard anti-SSRF por request. El documento (navegación top-level) se valida
    con DNS; los subrecursos se validan barato (IP literal interna / loopback),
    para no resolver DNS por cada imagen. `data:`/`blob:` pasan."""
    req = route.request
    url = req.url
    if not _scheme_permitido(url):
        await route.abort()
        return
    try:
        if req.resource_type == 'document':
            ok, _motivo = await asyncio.to_thread(
                ssrf.url_destino_segura, url, _puertos_loopback())
            if not ok:
                await route.abort()
                return
        else:
            host = ''
            try:
                host = (urlsplit(url).hostname or '').lower()
            except ValueError:
                pass
            if host in _LOOPBACK:
                # Un dev server carga sus propios assets/API en loopback; una página
                # PÚBLICA, en cambio, no puede tocar tu localhost (exfiltración).
                try:
                    pagina = req.frame.page.url
                except Exception:
                    pagina = ''
                if not (ssrf.es_loopback_permitido(pagina, _puertos_loopback())
                        and ssrf.es_loopback_permitido(url, _puertos_loopback())):
                    await route.abort()
                    return
    except Exception:
        pass
    try:
        await route.continue_()
    except Exception:
        pass


# ── Mapeo de teclas para Input.dispatchKeyEvent ──────────────────────────────
_VK = {
    'Enter': 13, 'Backspace': 8, 'Tab': 9, 'Escape': 27, ' ': 32,
    'ArrowLeft': 37, 'ArrowUp': 38, 'ArrowRight': 39, 'ArrowDown': 40,
    'Delete': 46, 'Home': 36, 'End': 35, 'PageUp': 33, 'PageDown': 34,
}


def _evento_tecla(tipo: str, key: str, code: Optional[str], mods: int = 0) -> dict:
    """Traduce una tecla del browser a un Input.dispatchKeyEvent de CDP."""
    ev = {'type': tipo, 'key': key or '', 'modifiers': mods}
    if code:
        ev['code'] = code
    vk = _VK.get(key)
    if vk is None and key and len(key) == 1:
        vk = ord(key.upper())
    if vk is not None:
        ev['windowsVirtualKeyCode'] = vk
        ev['nativeVirtualKeyCode'] = vk
    if tipo == 'keyDown' and key and len(key) == 1:
        ev['text'] = key
        ev['unmodifiedText'] = key
    return ev


class Sesion:
    """Una pestaña del navegador: su propio contexto de Chromium, page y canal de
    screencast. Lo que le manda al cliente sale por `siguiente()`."""

    def __init__(self, contexto, page, cdp, ancho, alto):
        self.ctx = contexto
        self.page = page
        self.cdp = cdp
        self.ancho = ancho
        self.alto = alto
        self.errores = deque(maxlen=MAX_ERRORES)   # consola de la página actual
        self._cola: asyncio.Queue = asyncio.Queue()
        self._frame = None               # solo el ÚLTIMO: un cliente lento no acumula latencia
        self._cerrada = False
        self._screencast_on = False
        self._pausada = False
        self._navegando = False

    # ── Ciclo de vida ───────────────────────────────────────────────
    @classmethod
    async def crear(cls, ancho: int = 1280, alto: int = 800):
        if _pool.vivas >= MAX_SESIONES:
            raise BrowserError('demasiadas pestañas del browser abiertas', 'lleno')
        ancho = max(MIN_ANCHO, min(int(ancho or 1280), MAX_ANCHO))
        alto = max(MIN_ALTO, min(int(alto or 800), MAX_ALTO))
        b = await _pool.browser()
        ctx = await b.new_context(viewport={'width': ancho, 'height': alto},
                                  device_scale_factor=1, user_agent=_UA,
                                  locale='es-AR')
        await ctx.route('**/*', _guard)
        page = await ctx.new_page()
        cdp = await ctx.new_cdp_session(page)
        s = cls(ctx, page, cdp, ancho, alto)
        page.on('framenavigated', s._on_nav)
        page.on('console', lambda m: m.type == 'error' and s._anotar_error(m.text))
        page.on('pageerror', lambda e: s._anotar_error(str(e)))
        page.on('requestfailed', s._on_pedido_fallido)
        cdp.on('Page.screencastFrame', s._on_frame)
        ctx.on('page', lambda p: asyncio.create_task(s._ventana_nueva(p)))
        _pool.vivas += 1
        return s

    async def cerrar(self):
        if self._cerrada:
            return
        self._cerrada = True
        self._push(None)
        # Liberar el cupo ANTES de cerrar los recursos: `ctx.close()` puede
        # tardar segundos y, si esperamos, abrir/cerrar pestañas rápido agota
        # el tope aunque las sesiones ya estén muertas.
        _pool.vivas = max(0, _pool.vivas - 1)
        try:
            await asyncio.wait_for(self.cdp.send('Page.stopScreencast'), timeout=3)
        except Exception:
            pass
        try:
            await asyncio.wait_for(self.ctx.close(), timeout=8)
        except Exception:
            pass

    # ── Navegación ──────────────────────────────────────────────────
    async def navegar(self, url: str):
        ok, motivo = await asyncio.to_thread(
            ssrf.url_destino_segura, url, _puertos_loopback())
        if not ok:
            codigo = 'no_existe' if 'no resuelve' in str(motivo) else 'no_permitida'
            if (urlsplit(url).hostname or '').lower() in _LOOPBACK:
                # Solo se abre el localhost de tus proyectos: distinguir «no hay
                # nada» (lo normal) de «hay algo, pero no es tuyo».
                codigo = 'ajeno' if await asyncio.to_thread(_alguien_escucha, url) else 'nadie'
            raise BrowserError(f'URL no permitida: {motivo}', codigo)
        self._navegando = True
        try:
            await self.page.goto(url, wait_until='domcontentloaded', timeout=30000)
        finally:
            self._navegando = False
        await self._emitir_nav()

    def _on_nav(self, frame):
        # Sólo la navegación del frame principal; se emite async (handler sync).
        try:
            if frame == self.page.main_frame:
                self.errores.clear()
                self._push({'t': 'consola', 'n': 0})
                asyncio.create_task(self._emitir_nav())
        except Exception:
            pass

    async def _emitir_nav(self):
        try:
            url = self.page.url
            titulo = await self.page.title()
            h = await self.cdp.send('Page.getNavigationHistory')
        except Exception:
            return
        # la about:blank con la que nace la sesión no es un lugar al que volver
        i, visitas = h.get('currentIndex', 0), h.get('entries', [])
        if not url.startswith('chrome-error:'):      # la página de error de Chromium no es un lugar
            self._push({'t': 'nav', 'url': url, 'titulo': titulo, 'adelante': i < len(visitas) - 1,
                        'atras': any(v.get('url') != 'about:blank' for v in visitas[:i])})

    async def _ventana_nueva(self, p):
        """Un link con target=_blank: su dirección se abre como pestaña del panel
        (la ventana remota no la vería nadie)."""
        try:
            await p.wait_for_url(lambda u: u != 'about:blank', timeout=5000, wait_until='commit')
            self._push({'t': 'ventana', 'url': p.url})
        except Exception:
            pass
        try:
            await p.close()
        except Exception:
            pass

    def _on_pedido_fallido(self, req):
        """Un link de la página que lleva a un server caído (el `goto` propio ya
        informa el suyo) y los recursos que no cargan."""
        try:
            causa = req.failure or ''
            if req.is_navigation_request() and req.frame == self.page.main_frame:
                if not self._navegando:
                    self._informar(Exception(causa), req.url)
            elif 'ERR_ABORTED' not in causa and 'ERR_FAILED' not in causa:
                self._anotar_error(f'{req.method} {req.url} — {causa}')
        except Exception:
            pass

    def _anotar_error(self, texto: str):
        t = ' '.join(str(texto or '').split())[:300]
        if t and t not in self.errores:
            self.errores.append(t)
            self._push({'t': 'consola', 'n': len(self.errores)})

    def _informar(self, e, url: str = ''):
        codigo = codigo_de_error(e)
        if codigo:
            self._push({'t': 'err', 'codigo': codigo, 'url': url, 'msg': str(e).splitlines()[0][:200] if str(e) else ''})

    # ── Captura para un agente ──────────────────────────────────────
    async def foto(self) -> dict:
        """La página como se ve, con su dirección y los errores de su consola."""
        png = await self.page.screenshot(type='png', timeout=10000)
        return {'t': 'foto', 'data': base64.b64encode(png).decode(), 'url': self.page.url,
                'titulo': await self.page.title(), 'ancho': self.ancho, 'alto': self.alto,
                'errores': list(self.errores)}

    # ── Screencast ──────────────────────────────────────────────────
    def _on_frame(self, params):
        try:
            asyncio.create_task(self._acusar(params['sessionId']))
        except Exception:
            pass
        if self._frame is None:
            self._cola.put_nowait(_HAY_FRAME)
        self._frame = params.get('data', '')

    async def _acusar(self, sid):
        try:
            await self.cdp.send('Page.screencastFrameAck', {'sessionId': sid})
        except Exception:
            pass

    async def iniciar_screencast(self):
        if self._screencast_on or self._pausada:
            return
        self._screencast_on = True
        await self.cdp.send('Page.startScreencast', {
            'format': 'jpeg', 'quality': CALIDAD_JPEG,
            'maxWidth': self.ancho, 'maxHeight': self.alto,
        })

    async def _parar_screencast(self):
        if self._screencast_on:
            self._screencast_on = False
            await self.cdp.send('Page.stopScreencast')

    async def pausar(self, si: bool):
        """Una pestaña que no se ve no transmite."""
        self._pausada = bool(si)
        if self._pausada:
            await self._parar_screencast()
        else:
            await self.iniciar_screencast()

    async def redimensionar(self, w: int, h: int):
        w = max(MIN_ANCHO, min(int(w or self.ancho), MAX_ANCHO))
        h = max(MIN_ALTO, min(int(h or self.alto), MAX_ALTO))
        if (w, h) == (self.ancho, self.alto):
            return
        self.ancho, self.alto = w, h
        await self.page.set_viewport_size({'width': w, 'height': h})
        await self._parar_screencast()
        await self.iniciar_screencast()

    # ── Input ───────────────────────────────────────────────────────
    async def input(self, msg: dict):
        t = msg.get('t')
        try:
            if t == 'nav':
                await self.navegar(msg['url'])
            elif t == 'back':
                await self.page.go_back(wait_until='domcontentloaded', timeout=15000)
            elif t == 'fwd':
                await self.page.go_forward(wait_until='domcontentloaded', timeout=15000)
            elif t == 'reload':
                await self.page.reload(wait_until='domcontentloaded', timeout=15000)
            elif t == 'resize':
                await self.redimensionar(msg.get('w'), msg.get('h'))
            elif t == 'pausa':
                await self.pausar(msg.get('v'))
            elif t == 'foto':
                self._push(await self.foto())
            elif t == 'mouse':
                await self._mouse(msg)
            elif t == 'wheel':
                await self.cdp.send('Input.dispatchMouseEvent', {
                    'type': 'mouseWheel', 'x': msg.get('x', 0), 'y': msg.get('y', 0),
                    'deltaX': msg.get('dx', 0), 'deltaY': msg.get('dy', 0)})
            elif t == 'key':
                await self.cdp.send('Input.dispatchKeyEvent',
                                    _evento_tecla(msg.get('a') == 'up' and 'keyUp' or 'keyDown',
                                                  msg.get('key'), msg.get('code'),
                                                  int(msg.get('mods') or 0)))
            elif t == 'texto':           # pegado, y lo que un teclado compone (á, ñ, emoji)
                await self.cdp.send('Input.insertText', {'text': str(msg.get('v') or '')[:20000]})
        except Exception as e:  # una acción que falla no debe tumbar el WS
            if t == 'foto':
                self._push({'t': 'foto', 'data': ''})
            else:
                self._informar(e, str(msg.get('url') or ''))

    async def _mouse(self, msg: dict):
        a = msg.get('a')
        tipo = {'move': 'mouseMoved', 'down': 'mousePressed', 'up': 'mouseReleased'}.get(a)
        if not tipo:
            return
        ev = {'type': tipo, 'x': msg.get('x', 0), 'y': msg.get('y', 0),
              'button': msg.get('b') or 'left',
              'clickCount': 0 if a == 'move' else max(1, min(3, int(msg.get('n') or 1)))}
        if a == 'move':
            ev.pop('button')
        await self.cdp.send('Input.dispatchMouseEvent', ev)

    # ── Hacia el cliente ────────────────────────────────────────────
    def _push(self, item: Optional[dict]):
        self._cola.put_nowait(item)

    async def siguiente(self) -> Optional[dict]:
        """El próximo mensaje para el cliente; None = se terminó."""
        item = await self._cola.get()
        if item is _HAY_FRAME:
            data, self._frame = self._frame, None
            return {'t': 'frame', 'data': data or ''}
        return item


_HAY_FRAME = object()
