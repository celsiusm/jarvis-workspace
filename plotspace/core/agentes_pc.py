"""JARVIS — el navegador de cada Agente (la parte precisa de su computadora).

Cada agente tiene un Chromium con PERFIL PERSISTENTE en data/agentes/<id>/navegador:
lo que inicia sesión queda iniciado. Donde hay escritorio (core/agentes_escritorio)
es una ventana de verdad ADENTRO de ese escritorio, así la persona y el agente ven
la misma pantalla; donde no se puede (macOS, falta Xvfb) corre sin ventana y la
vista en vivo es el screencast de la página.

El agente lo maneja con `navegador_abrir/ver/click/escribir/tecla/scroll/atras/
pestanas/dialogo`: `ver` devuelve una captura (≤1024 px) + la lista numerada de
elementos (≤60) y ≤2000 caracteres de texto; cada ACCIÓN devuelve dónde quedó y ≤30
elementos renumerados (`texto_estado`), así no hace falta un `ver` por clic.

Nunca abre en blanco: arranca en su página de inicio (core/agentes_paginas) o con las
pestañas que tenía cuando se durmió (`pestanas.json`). Detecta lo que NECESITA a la
persona (un diálogo de la página, un captcha, un muro de login, una pestaña caída) y
lo avisa (`computadoras.avisar` → tarjeta «Acción necesaria»). Quién maneja — el
agente o la persona — es de toda la computadora: core/agentes_vista.Control.
"""
import asyncio
import base64
import json
import os
import re
import shutil
import time
from typing import Optional
from urllib.parse import urlparse

from plotspace.core import agentes_paginas as PAG
from plotspace.core import agentes_vista as VI
from plotspace.core import ssrf
from plotspace.core.datadir import ruta_data

ANCHO, ALTO = 1280, 800
MAX_NAVEGADORES = 4
OCIOSO_S = 15 * 60            # se cierra el navegador tras 15 min sin uso ni espectadores
CALIDAD = 70
DIALOGO_VENCE_S = 10 * 60     # un diálogo de página que nadie responde se cancela solo
PAGINA_TIMEOUT_S = 20         # una página que no responde en esto queda «detenida»

# Lo que el agente lee de la página, con DIETA (cada token de un `ver` se re-lee en
# todo el resto del turno): ≤MAX_ELEMENTOS elementos visibles — primero los campos,
# después botones y lo que tiene nombre, al final lo que no — en el orden de la
# página, y ≤MAX_TEXTO_VER caracteres de texto. `total` = cuántos había visibles.
_SNAPSHOT_JS = r"""
(o) => {
  const vis = (el) => {
    const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none'
      && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  };
  document.querySelectorAll('[data-jarvis-ref]').forEach((e) => e.removeAttribute('data-jarvis-ref'));
  const sel = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],'
    + '[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=option],[role=combobox],'
    + '[role=textbox],[role=searchbox],[contenteditable=""],[contenteditable=true],[onclick]';
  const ROL = { a: 'enlace', button: 'botón', select: 'lista', textarea: 'campo', summary: 'desplegable' };
  const cands = [];
  for (const el of document.querySelectorAll(sel)) {
    if (cands.length >= 500) break;
    if (!vis(el)) continue;
    const tag = el.tagName.toLowerCase();
    let rol = el.getAttribute('role') || ROL[tag] || tag;
    if (tag === 'input') rol = { checkbox: 'casilla', radio: 'opción', submit: 'botón', button: 'botón' }[el.type] || 'campo';
    const nombre = (el.getAttribute('aria-label') || el.innerText || el.placeholder || el.title
      || el.getAttribute('alt') || el.name || '').trim().replace(/\s+/g, ' ').slice(0, o.nombre);
    const valor = (tag === 'input' || tag === 'textarea') && el.type !== 'password' ? String(el.value || '').slice(0, 40) : '';
    const campo = rol === 'campo' || tag === 'select' || tag === 'textarea' || el.isContentEditable
      || /^(textbox|searchbox|combobox)$/.test(el.getAttribute('role') || '');
    const prio = campo ? 0 : !nombre ? 3 : tag === 'a' ? 2 : 1;
    cands.push({ el, rol, nombre, valor, prio, i: cands.length });
  }
  const elegidos = cands.slice().sort((a, b) => a.prio - b.prio || a.i - b.i).slice(0, o.max).sort((a, b) => a.i - b.i);
  const out = elegidos.map((c, k) => {
    c.el.setAttribute('data-jarvis-ref', String(k + 1));
    return { ref: k + 1, rol: c.rol, nombre: c.nombre, valor: c.valor };
  });
  const texto = o.texto ? (document.body ? document.body.innerText : '').replace(/\n{3,}/g, '\n\n').slice(0, o.texto) : '';
  const password = !!document.querySelector('input[type=password]');
  return { titulo: document.title, url: location.href, elementos: out, total: cands.length, texto, password };
}
"""
MAX_ELEMENTOS = 60            # en un navegador_ver
MAX_TEXTO_VER = 2000          # caracteres del texto visible en un navegador_ver
MAX_ELEMENTOS_ACCION = 30     # en el estado que devuelve una acción (click, escribir, …)
MAX_ANCHO_VER = 1024          # la captura de navegador_ver (JPEG): ≤ este ancho
CALIDAD_VER = 55
_OPC_VER = {'max': MAX_ELEMENTOS, 'texto': MAX_TEXTO_VER, 'nombre': 80}
_OPC_ACCION = {'max': MAX_ELEMENTOS_ACCION, 'texto': 0, 'nombre': 60}

# Lo mínimo para saber si la página necesita a la persona (al cargar).
_NECESIDAD_JS = r"""
() => ({ texto: (document.body ? document.body.innerText : '').slice(0, 2000),
         password: !!document.querySelector('input[type=password]') })
"""

# Referencias FUERTES a las tareas sueltas (el loop sólo guarda débiles: una
# tarea sin dueño puede desaparecer antes de terminar).
_tareas: set = set()


def _fondo(coro) -> asyncio.Task:
    t = asyncio.get_running_loop().create_task(coro)
    _tareas.add(t)
    t.add_done_callback(_tareas.discard)
    return t


# ─── Puras ────────────────────────────────────────────────────────────────────


def _lineas_elementos(snap: dict) -> list:
    out = []
    for e in snap.get('elementos') or []:
        nombre = f' «{e["nombre"]}»' if e.get('nombre') else ''
        valor = f' = "{e["valor"]}"' if e.get('valor') else ''
        out.append(f'[{e["ref"]}] {e.get("rol") or "?"}{nombre}{valor}')
    return out


def _cuantos(snap: dict) -> str:
    n, total = len(snap.get('elementos') or []), int(snap.get('total') or 0)
    return f' ({n} de {total} visibles; scrolleá o mirá con navegador_ver para ver más)' if total > n else ''


def texto_snapshot(snap: dict) -> str:
    """La página como la lee el agente: título, url, elementos numerados, texto."""
    lineas = [f'Página: {snap.get("titulo") or "(sin título)"} — {snap.get("url") or ""}', '']
    els = _lineas_elementos(snap)
    if els:
        lineas.append('Elementos con los que podés interactuar (usá el número en navegador_click / '
                      f'navegador_escribir){_cuantos(snap)}:')
        lineas += els
    else:
        lineas.append('No hay elementos interactivos visibles.')
    texto = (snap.get('texto') or '').strip()
    if texto:
        lineas += ['', 'Texto visible:', texto]
    return '\n'.join(lineas)


def texto_estado(snap: dict, hecho: str) -> str:
    """Lo que devuelve una ACCIÓN (abrir, click, escribir, tecla, scroll, atrás): qué
    pasó + dónde quedó + los elementos (pocos, sin texto ni captura). Así el agente
    no necesita un navegador_ver después de cada acción; los números válidos son
    siempre los de la ÚLTIMA lista."""
    lineas = [f'{hecho} Ahora: {snap.get("url") or ""} — «{snap.get("titulo") or "(sin título)"}».']
    els = _lineas_elementos(snap)
    if els:
        lineas.append(f'Elementos (los números valen para la próxima acción){_cuantos(snap)}:')
        lineas += els
    else:
        lineas.append('No hay elementos interactivos visibles.')
    return '\n'.join(lineas)


def escala_ver(ancho: float) -> float:
    """La escala de la captura de navegador_ver para que no pase de MAX_ANCHO_VER."""
    return round(min(1.0, MAX_ANCHO_VER / max(1.0, float(ancho or 1))), 4)


def sitio_de(url: str) -> str:
    try:
        h = (urlparse(url).hostname or '').lower()
    except ValueError:
        return ''
    return h[4:] if h.startswith('www.') else h


_TECLAS_PW = {'enter': 'Enter', 'return': 'Enter', 'tab': 'Tab', 'esc': 'Escape', 'escape': 'Escape',
              'backspace': 'Backspace', 'delete': 'Delete', 'supr': 'Delete', 'space': 'Space',
              'up': 'ArrowUp', 'down': 'ArrowDown', 'left': 'ArrowLeft', 'right': 'ArrowRight',
              'arriba': 'ArrowUp', 'abajo': 'ArrowDown', 'izquierda': 'ArrowLeft', 'derecha': 'ArrowRight',
              'home': 'Home', 'end': 'End', 'pageup': 'PageUp', 'pagedown': 'PageDown',
              'ctrl': 'Control', 'control': 'Control', 'shift': 'Shift', 'alt': 'Alt',
              'cmd': 'Meta', 'meta': 'Meta', 'win': 'Meta', 'super': 'Meta'}


def tecla_playwright(combo: str) -> str:
    """'ctrl+a' → 'Control+a'; 'enter' → 'Enter'; 'f5' → 'F5'."""
    partes = [p.strip() for p in str(combo or '').split('+') if p.strip()]
    out = []
    for p in partes:
        lp = p.lower()
        if lp in _TECLAS_PW:
            out.append(_TECLAS_PW[lp])
        elif re.fullmatch(r'f\d{1,2}', lp):
            out.append(lp.upper())
        else:
            out.append(p if len(p) == 1 else p[:1].upper() + p[1:])
    return '+'.join(out)


# ─── «Necesita a la persona» (heurísticas puras) ─────────────────────────────
# Lo que frena en silencio una tarea en el navegador: un captcha / «¿sos
# humano?», o un muro de login (el agente no tiene tus contraseñas). Se mira
# la url, el título y el comienzo del texto visible.
_VERIF_URL = ('captcha', '/sorry/index', 'challenges.cloudflare.com', '/cdn-cgi/challenge-platform',
              '__cf_chl', 'hcaptcha.com', 'arkoselabs', 'funcaptcha', 'perimeterx',
              '/checkpoint/challenge', 'captcha-delivery.com')
_VERIF_TITULO = ('just a moment', 'attention required', 'are you a robot', 'are you human',
                 'are you a human', 'verify you are human', 'verifying you are human',
                 'human verification', 'security check', 'captcha', 'robot check', 'un momento',
                 'sos humano', 'eres humano', 'comprobación de seguridad', 'verificación de seguridad',
                 'no soy un robot', "i'm not a robot")
_VERIF_TEXTO = ('verify you are human', "i'm not a robot", 'no soy un robot', 'unusual traffic',
                'tráfico inusual', 'checking your browser', 'checking if the site connection is secure',
                'press & hold', 'press and hold', 'complete the security check',
                'verificá que sos humano', 'verifica que eres humano', 'please complete the captcha')
_LOGIN_URL = ('/login', '/signin', '/sign-in', '/sign_in', '/log-in', '/sessions/new', '/session/new',
              '/accounts/login', '/auth/login', '/oauth', '/sso/', '/ingresar', '/iniciar-sesion')
_LOGIN_HOSTS = ('accounts.google.com', 'login.microsoftonline.com', 'login.live.com',
                'appleid.apple.com', 'id.atlassian.com', 'auth0.com', 'okta.com')
_LOGIN_TITULO = ('sign in', 'log in', 'login', 'iniciar sesión', 'inicia sesión', 'iniciá sesión',
                 'ingresá', 'ingresar', 'acceder', 'entrar a', 'anmelden', 'connexion')


def detectar_necesidad(url: str, titulo: str = '', texto: str = '', password: bool = False):
    """None, o {tipo: 'verificacion'|'login', motivo} si la página parece
    necesitar a la persona. PURA. Un muro de login necesita un campo de
    contraseña visible, o ser un proveedor de identidad conocido (el primer
    paso de Google pide sólo el mail)."""
    u = str(url or '').lower()
    t = str(titulo or '').strip().lower()
    x = str(texto or '')[:2000].lower()
    if not u.startswith(('http://', 'https://')):
        return None
    if any(p in u for p in _VERIF_URL) or any(p in t for p in _VERIF_TITULO) \
            or any(p in x for p in _VERIF_TEXTO):
        return {'tipo': 'verificacion', 'motivo': 'La página pide verificar que sos una persona.'}
    host = sitio_de(u)
    proveedor = any(host == h or host.endswith('.' + h) for h in _LOGIN_HOSTS)
    ruta = u.split('://', 1)[-1]
    ruta = ruta[ruta.find('/'):] if '/' in ruta else '/'
    parece_login = any(p in ruta for p in _LOGIN_URL) or any(p in t for p in _LOGIN_TITULO)
    if (parece_login and password) or proveedor:
        return {'tipo': 'login', 'motivo': f'Hay que iniciar sesión en {host}.'}
    return None


def procesos_con_perfil(perfil: str, procesos) -> list:
    """PIDs cuyo argv usa EXACTAMENTE ese --user-data-dir (puro: `procesos` es
    [(pid, [argv…])]). Sólo Chromium de un agente de Jarvis: el perfil vive en
    data/agentes/<id>/navegador, nadie más lo usa."""
    flag = f'--user-data-dir={os.path.realpath(perfil)}'
    alt = f'--user-data-dir={perfil}'
    return [pid for pid, argv in procesos if any(a in (flag, alt) for a in argv)]


def _procesos() -> list:
    out = []
    if os.path.isdir('/proc'):
        for d in os.listdir('/proc'):
            if not d.isdigit():
                continue
            try:
                with open(f'/proc/{d}/cmdline', 'rb') as f:
                    out.append((int(d), [a.decode('utf-8', 'replace') for a in f.read().split(b'\0') if a]))
            except OSError:
                continue
        return out
    try:
        import psutil
        for p in psutil.process_iter(['pid', 'cmdline']):
            out.append((p.info['pid'], p.info['cmdline'] or []))
    except Exception:
        pass
    return out


def limpiar_perfil(perfil: str):
    """Sin candados viejos, con el perfil «cerrado bien» (nada de «Restaurar
    páginas») y sin el cartel que ofrece traducir cada página."""
    for n in ('SingletonLock', 'SingletonCookie', 'SingletonSocket'):
        try:
            os.unlink(os.path.join(perfil, n))
        except OSError:
            pass
    prefs = os.path.join(perfil, 'Default', 'Preferences')
    try:
        try:
            with open(prefs, encoding='utf-8') as f:
                d = json.load(f)
        except FileNotFoundError:               # first launch: Chromium fills in the rest
            os.makedirs(os.path.dirname(prefs), exist_ok=True)
            d = {}
        d.setdefault('profile', {}).update(exit_type='Normal', exited_cleanly=True)
        d['translate'] = {'enabled': False}
        with open(prefs, 'w', encoding='utf-8') as f:
            json.dump(d, f)
    except (OSError, ValueError, AttributeError):
        pass


def args_ventana(idioma: str) -> list:
    """Chromium con ventana, adentro del escritorio del agente (ya aislado por
    bubblewrap cuando se puede: ahí su propio sandbox no arranca). `--test-type`
    saca la barra «marca de línea de comandos no admitida»."""
    return ['--no-sandbox', '--test-type', '--disable-gpu', '--disable-dev-shm-usage', '--start-maximized',
            f'--window-size={ANCHO},{ALTO}', '--window-position=0,0', f'--lang={idioma}', '--no-default-browser-check',
            '--hide-crash-restore-bubble', '--disable-session-crashed-bubble', '--force-device-scale-factor=1',
            '--disable-blink-features=AutomationControlled',
            '--host-resolver-rules=MAP *.jarvis ~NOTFOUND']      # our own pages never ask the network for their name


def matar_huerfanos(perfil: str) -> int:
    """Mata los Chromium que retienen ese perfil (huérfanos de un Jarvis
    anterior). Devuelve cuántos mató."""
    import signal
    n = 0
    for pid in procesos_con_perfil(perfil, _procesos()):
        if pid == os.getpid():
            continue
        try:
            os.kill(pid, signal.SIGKILL)
            n += 1
        except OSError:
            pass
    return n


# ─── Navegador (impuro) ───────────────────────────────────────────────────────

class NavegadorAgente:
    def __init__(self, aid: int):
        self.aid = int(aid)
        self.vista, self.ctl = VI.de(aid)
        self.ctx = None
        self.page = None
        self.cdp = None
        self.escritorio = None              # el EscritorioAgente donde vive (None = sin ventana)
        self.lock = asyncio.Lock()
        self.ultimo_uso = time.time()
        self._screencast = False
        self._cuadro: Optional[bytes] = None    # el último del screencast (sin ventana)
        self.dialogo: Optional[dict] = None  # diálogo de página abierto (alert/confirm/prompt)
        self.caida = False                  # la pestaña se colgó o crasheó
        self.necesita: Optional[dict] = None  # {tipo: verificacion|login, motivo} de la página actual
        self._enganchadas: set = set()      # id() de las páginas con sus eventos ya puestos
        self._elementos: dict = {}          # número → «botón «Enviar»», de la última lista
        self._escala = escala_ver(ANCHO)    # la de la última captura de navegador_ver (x, y del modelo)
        self._guardar_t: Optional[asyncio.TimerHandle] = None
        self._quien: dict = {'nombre': '', 'raices': []}

    # Quién maneja y quién mira son de toda la computadora (agentes_vista).
    @property
    def control(self) -> str:
        return self.ctl.quien

    @property
    def esperando_control(self) -> bool:
        return self.ctl.esperando

    @property
    def espectadores(self) -> set:
        return self.vista.espectadores

    @property
    def dir_perfil(self) -> str:
        return ruta_data('agentes', str(self.aid), 'navegador')

    @property
    def _archivo_pestanas(self) -> str:
        return ruta_data('agentes', str(self.aid), 'pestanas.json')

    @property
    def abierto(self) -> bool:
        return self.ctx is not None and self.page is not None and not self.page.is_closed()

    async def asegurar(self):
        self.ultimo_uso = time.time()
        if self.abierto and not self.caida:
            return
        async with self.lock:            # dos llamadas a la vez no abren dos Chromium
            if self.abierto and not self.caida:
                return
            if self.ctx is not None:
                # El Chromium sigue vivo: se cerró la pestaña del agente o se colgó.
                # Se sigue en otra (o en una nueva) — relanzar chocaría con su propio perfil.
                try:
                    await self._recuperar_pestana()
                    return
                except Exception:
                    await self._cerrar_ctx()
            await computadoras.reservar(self.aid)
            # Un Chromium HUÉRFANO de un Jarvis anterior (re-exec de «Actualizar», un kill)
            # sigue con el perfil tomado, y su candado nombra un pid que ya no dice nada.
            await asyncio.to_thread(matar_huerfanos, self.dir_perfil)
            await asyncio.to_thread(limpiar_perfil, self.dir_perfil)
            await self._lanzar()

    async def _recuperar_pestana(self):
        vieja = self.page
        vivas = [p for p in self.ctx.pages if not p.is_closed() and p is not vieja]
        if self.caida or not vivas:
            nueva = await self.ctx.new_page()
            await self._ir_inicio(nueva)
        else:
            nueva = vivas[-1]
        self.caida = False
        await self._adoptar(nueva)
        if vieja is not None and not vieja.is_closed():
            try:
                await asyncio.wait_for(vieja.close(), 5)
            except Exception:
                pass
        computadoras.avisar(self.aid, 'navegador', 'detenida', None)

    async def _lanzar(self):
        from plotspace.core import agentes as A
        from plotspace.core import remote_browser as rb
        from plotspace.core.agentes_aislado import raices
        from plotspace.core.agentes_escritorio import escritorios
        from plotspace.core.idioma_ui import actual
        os.makedirs(self.dir_perfil, exist_ok=True)
        agente = await asyncio.to_thread(A.obtener, self.aid) or {}
        propia = agente.get('carpeta_propia') or agente.get('directorio') or ''
        self._quien = {'nombre': agente.get('nombre') or '',
                       'raices': raices(agente) or [r for r in dict.fromkeys((propia, agente.get('directorio') or '')) if r]}
        self.escritorio = await escritorios.para_navegador(self.aid)
        pw = await rb._pool.playwright()
        idioma = 'en-US' if actual() == 'en' else 'es-AR'
        exe = os.environ.get('JARVIS_CHROMIUM') or None      # un Chromium propio (otra versión de Playwright)
        if self.escritorio:
            exe = await asyncio.to_thread(self.escritorio.lanzador_navegador, exe or pw.chromium.executable_path, self.dir_perfil)
            self.ctx = await pw.chromium.launch_persistent_context(
                self.dir_perfil, executable_path=exe, headless=False, no_viewport=True, locale=idioma,
                env=self.escritorio.env(LANGUAGE=idioma[:2]), args=args_ventana(idioma),
                ignore_default_args=['--enable-automation'], downloads_path=self.escritorio.dir_bajadas)
        else:
            opciones = dict(headless=True, args=rb._args_chromium(), viewport={'width': ANCHO, 'height': ALTO},
                            user_agent=rb._UA, locale=idioma, device_scale_factor=1)
            if exe:
                self.ctx = await pw.chromium.launch_persistent_context(self.dir_perfil, executable_path=exe, **opciones)
            else:
                try:
                    self.ctx = await pw.chromium.launch_persistent_context(self.dir_perfil, channel=rb._CHANNEL, **opciones)
                except Exception:
                    self.ctx = await pw.chromium.launch_persistent_context(self.dir_perfil, **opciones)
        self._enganchadas = set()
        self.caida, self.dialogo, self.necesita = False, None, None
        ctx = self.ctx
        await ctx.route('**/*', self._guardia)
        guardadas = self._leer_pestanas()
        page = ctx.pages[0] if ctx.pages else await ctx.new_page()
        await self._adoptar(page)
        urls = guardadas['pestanas'] or [PAG.INICIO]
        activa = min(guardadas['activa'], len(urls) - 1)
        for i, url in enumerate(urls):
            p = page if i == 0 else await ctx.new_page()
            _fondo(self._seguro(p.goto(url, wait_until='commit', timeout=15000)))
            if i == activa and p is not page:
                await self._adoptar(p)
        if len(urls) > 1:
            await self._seguro(self.page.bring_to_front())
        ctx.on('page', lambda p: _fondo(self._adoptar(p)))
        ctx.on('close', lambda *_a: self._al_cerrarse(ctx))

    def _al_cerrarse(self, ctx):
        """La persona cerró la ventana (o murió): la próxima acción la abre de nuevo."""
        if self.ctx is ctx:
            self.ctx = self.page = self.cdp = None
            self._screencast = False

    async def _guardia(self, route):
        """Las dos páginas de Jarvis salen de memoria; todo lo demás pasa por el
        guard anti-SSRF del browser remoto."""
        from plotspace.core import remote_browser as rb
        req = route.request
        if not PAG.es_propia(req.url):
            await rb._guard(route)
            return
        try:
            pagina = req.frame.page.url if req.resource_type != 'document' else ''
        except Exception:
            pagina = ''
        try:
            if not PAG.pedido_valido(req.url, req.resource_type, pagina):
                await route.abort()
                return
            r = await asyncio.to_thread(PAG.respuesta, req.url, self._quien['nombre'],
                                        self._leer_pestanas()['recientes'], self._quien['raices'])
            await route.fulfill(**r)
        except Exception:
            await self._seguro(route.abort())

    # ── pestañas que sobreviven a dormirse ──
    def _leer_pestanas(self) -> dict:
        try:
            with open(self._archivo_pestanas, encoding='utf-8') as f:
                d = json.load(f)
        except (OSError, ValueError):
            d = {}
        d = d if isinstance(d, dict) else {}
        return {'pestanas': [u for u in d.get('pestanas') or [] if isinstance(u, str)][:12],
                'activa': int(d.get('activa') or 0),
                'recientes': [r for r in d.get('recientes') or [] if isinstance(r, dict) and r.get('url')][:12]}

    def _guardar_pronto(self):
        if self._guardar_t:
            self._guardar_t.cancel()
        self._guardar_t = asyncio.get_running_loop().call_later(0.8, lambda: _fondo(self.guardar_pestanas()))

    async def guardar_pestanas(self):
        if not self.abierto:
            return
        ps = await self.pestanas()
        if self.espectadores:
            self._push({'t': 'pestanas', 'pestanas': ps})
        d = self._leer_pestanas()
        utiles = [p for p in ps if p['url'].startswith(('http://', 'https://'))]
        vistas = [{'url': p['url'], 'titulo': p['titulo'][:120]} for p in sorted(utiles, key=lambda p: not p['activa'])
                  if not PAG.es_propia(p['url'])]
        nuevas = {r['url'] for r in vistas}
        d['recientes'] = (vistas + [r for r in d['recientes'] if r['url'] not in nuevas])[:12]
        d['pestanas'] = [p['url'] for p in utiles]
        d['activa'] = next((i for i, p in enumerate(utiles) if p['activa']), 0)
        try:
            tmp = self._archivo_pestanas + '.tmp'
            with open(tmp, 'w', encoding='utf-8') as f:
                json.dump(d, f, ensure_ascii=False)
            os.replace(tmp, self._archivo_pestanas)
        except OSError:
            pass

    async def _ir_inicio(self, page):
        await self._seguro(page.goto(PAG.INICIO, wait_until='commit', timeout=8000))

    async def ver_archivos(self):
        """«Archivos»: la pestaña de sus carpetas (una sola, se reusa)."""
        for p in self.ctx.pages:
            if p.url.startswith(PAG.ARCHIVOS):
                await self._adoptar(p)
                await self._seguro(p.goto(PAG.ARCHIVOS, wait_until='commit', timeout=8000))
                break
        else:
            p = self.page if self.page.url in (PAG.INICIO, 'about:blank') else await self.ctx.new_page()
            await self._seguro(p.goto(PAG.ARCHIVOS, wait_until='commit', timeout=8000))
            await self._adoptar(p)
        await self._seguro(self.page.bring_to_front())

    async def _bajada(self, d):
        """Lo que se descarga queda en «Descargas», en la carpeta del agente."""
        try:
            base = os.path.join(self._quien['raices'][0], 'Descargas')
            os.makedirs(base, exist_ok=True)
            nombre = os.path.basename(d.suggested_filename or 'archivo') or 'archivo'
            raiz, ext = os.path.splitext(nombre)
            destino, n = os.path.join(base, nombre), 1
            while os.path.exists(destino):
                n += 1
                destino = os.path.join(base, f'{raiz} ({n}){ext}')
            await d.save_as(destino)
            self._push({'t': 'bajada', 'nombre': os.path.basename(destino)})
        except Exception as e:
            print(f'[agentes] descarga: {e}')

    async def _adoptar(self, page):
        """El agente sigue a la página más nueva (un link que abre pestaña)."""
        if page is self.page and self.cdp is not None:
            return
        vieja_cdp, era_cast = self.cdp, self._screencast
        self.page = page
        if vieja_cdp is not None and era_cast:
            await self._seguro(vieja_cdp.send('Page.stopScreencast'))
        try:
            self.cdp = await self.ctx.new_cdp_session(page)
        except Exception:
            self.cdp = None
        if id(page) not in self._enganchadas:
            self._enganchadas.add(id(page))
            page.on('framenavigated', lambda fr, pg=page: _fondo(self._nav(fr, pg)))
            page.on('dialog', lambda d, pg=page: self._on_dialogo(d, pg))
            page.on('crash', lambda *_a, pg=page: self._on_caida(pg))
            page.on('load', lambda *_a, pg=page: _fondo(self._revisar_pagina(pg)))
            page.on('download', lambda d: _fondo(self._bajada(d)))
        self._screencast = False
        self.necesita = None
        self._guardar_pronto()
        if self.espectadores:
            await self._iniciar_screencast()
            self._push({'t': 'pestanas', 'pestanas': await self.pestanas()})

    async def _nav(self, frame, page=None):
        try:
            if frame != (page or self.page).main_frame:
                return
            self._guardar_pronto()
            if page is None or page is self.page:
                self._push({'t': 'nav', 'url': self.page.url, 'titulo': await self.page.title()})
        except Exception:
            pass

    async def seguir_visible(self):
        """La persona cambió de pestaña en la ventana: el agente sigue en la que quedó
        a la vista (el título de la ventana dice cuál es)."""
        if not self.escritorio or not self.abierto or len(self.ctx.pages) < 2:
            return
        titulo = await asyncio.to_thread(self.escritorio.titulo_navegador)
        for p in reversed(self.ctx.pages):
            try:
                t = await asyncio.wait_for(p.title(), 2)
            except Exception:
                continue
            if t and titulo.startswith(t):
                if p is not self.page:
                    await self._adoptar(p)
                return

    # ── lo que necesita a la persona ──
    def _on_dialogo(self, d, page):
        if getattr(d, 'type', '') == 'beforeunload':     # «¿salir de la página?»: sí
            _fondo(self._seguro(d.accept()))
            return
        if page is not self.page:                         # otra pestaña: no frena al agente
            _fondo(self._seguro(d.dismiss()))
            return
        self.dialogo = {'tipo': getattr(d, 'type', 'alert'), 'mensaje': str(getattr(d, 'message', '') or '')[:500],
                        'defecto': str(getattr(d, 'default_value', '') or '')[:200], 'ts': time.time(), 'obj': d}
        self._push({'t': 'dialogo', 'dialogo': self.dialogo_publico()})
        computadoras.avisar(self.aid, 'navegador', 'dialogo', {
            'tipo': 'dialogo', 'motivo': f'{self.dialogo["tipo"]}: {self.dialogo["mensaje"]}',
            'url': self._url(), 'sitio': self.sitio(), 'dialogo': self.dialogo_publico()})
        _fondo(self._vencer_dialogo(d))

    @staticmethod
    async def _seguro(coro):
        try:
            await coro
        except Exception:
            pass

    async def _vencer_dialogo(self, d):
        await asyncio.sleep(DIALOGO_VENCE_S)
        if self.dialogo and self.dialogo.get('obj') is d:
            try:
                await self.responder_dialogo('cancelar')
            except Exception:
                pass

    def dialogo_publico(self) -> Optional[dict]:
        d = self.dialogo
        return {k: d[k] for k in ('tipo', 'mensaje', 'defecto')} if d else None

    async def responder_dialogo(self, accion: str, texto: str = None) -> str:
        d = self.dialogo
        if not d:
            raise RuntimeError('No hay ningún diálogo abierto en la página.')
        self.dialogo = None
        aceptar = str(accion or '').lower() in ('aceptar', 'accept', 'ok', 'si', 'sí')
        try:
            if aceptar:
                if d['tipo'] == 'prompt':
                    await d['obj'].accept(d['defecto'] if texto is None else str(texto))
                else:
                    await d['obj'].accept()
            else:
                await d['obj'].dismiss()
        finally:
            self._push({'t': 'dialogo', 'dialogo': None})
            computadoras.avisar(self.aid, 'navegador', 'dialogo', None)
        await asyncio.sleep(0.3)
        return f'Diálogo {"aceptado" if aceptar else "cancelado"}. Ahora: {self._url()}.'

    def _on_caida(self, page):
        if page is not self.page:
            return
        self.caida = True
        self._push({'t': 'necesita', 'necesita': {'tipo': 'detenida'}})
        computadoras.avisar(self.aid, 'navegador', 'detenida', {
            'tipo': 'detenida', 'motivo': 'La pestaña del navegador se cayó.', 'url': self._url(),
            'sitio': self.sitio()})

    async def _revisar_pagina(self, page=None):
        """Al cargar: ¿la página necesita a la persona? (captcha, login)."""
        if page is not None and page is not self.page:
            return
        if self.page is None or self.dialogo or self.caida:
            return
        try:
            info = await asyncio.wait_for(self.page.evaluate(_NECESIDAD_JS), 5)
            titulo = await asyncio.wait_for(self.page.title(), 5)
        except Exception:
            return
        self._marcar_necesidad(self.page.url, titulo, info.get('texto') or '', bool(info.get('password')))

    def _marcar_necesidad(self, url, titulo, texto, password):
        nec = detectar_necesidad(url, titulo, texto, password)
        previa = self.necesita
        if nec is None and previa is None:
            return
        if nec and previa and nec['tipo'] == previa['tipo'] and previa.get('url') == url:
            return
        self.necesita = dict(nec, url=url) if nec else None
        self._push({'t': 'necesita', 'necesita': self.necesita})
        computadoras.avisar(self.aid, 'navegador', 'pagina',
                            dict(nec, url=url, titulo=titulo, sitio=sitio_de(url)) if nec else None)

    def _url(self) -> str:
        try:
            return self.page.url if self.page is not None else ''
        except Exception:
            return ''

    # ── pestañas ──
    async def pestanas(self) -> list:
        if not self.abierto:
            return []
        out = []
        for i, p in enumerate(self.ctx.pages):
            try:
                titulo = await asyncio.wait_for(p.title(), 2)
            except Exception:
                titulo = ''
            activa = p is self.page
            nec = None
            if activa:
                nec = 'dialogo' if self.dialogo else 'detenida' if self.caida else (self.necesita or {}).get('tipo')
            out.append({'n': i, 'url': p.url, 'titulo': titulo, 'activa': activa, 'necesita': nec})
        return out

    async def usar_pestana(self, n: int) -> str:
        await self.asegurar()
        pages = self.ctx.pages
        n = int(n)
        if not 0 <= n < len(pages):
            raise RuntimeError(f'No hay pestaña {n}: hay {len(pages)}.')
        await self._adoptar(pages[n])
        try:
            await pages[n].bring_to_front()
        except Exception:
            pass
        return f'Ahora usás la pestaña {n}: {self.page.url} — «{await self.page.title()}».'

    async def cerrar_pestana(self, n: int) -> str:
        await self.asegurar()
        pages = self.ctx.pages
        n = int(n)
        if not 0 <= n < len(pages):
            raise RuntimeError(f'No hay pestaña {n}: hay {len(pages)}.')
        if len(pages) == 1:
            raise RuntimeError('Es tu única pestaña: abrí otra página en vez de cerrarla.')
        era_activa = pages[n] is self.page
        await pages[n].close()
        if era_activa:
            await self._adoptar([p for p in self.ctx.pages if not p.is_closed()][-1])
        return f'Cerré la pestaña {n}. Ahora: {self.page.url}.'

    async def cerrar(self):
        """Se duerme: las pestañas quedan anotadas y vuelven al despertar."""
        if self._guardar_t:
            self._guardar_t.cancel()
            self._guardar_t = None
        if self.abierto:
            try:
                await asyncio.wait_for(self.guardar_pestanas(), 5)
            except Exception:
                pass
        await self._cerrar_ctx()

    async def _cerrar_ctx(self):
        ctx, self.ctx, self.page, self.cdp = self.ctx, None, None, None
        self._screencast = False
        self._cuadro = None
        self._enganchadas = set()
        self.dialogo, self.caida, self.necesita = None, False, None
        if ctx:
            try:
                await asyncio.wait_for(ctx.close(), timeout=10)
            except Exception:
                await asyncio.to_thread(matar_huerfanos, self.dir_perfil)

    # ── vista en vivo ──
    def _push(self, item: dict):
        self.vista.push(item)

    async def contar_estado(self, e=None):
        """Dónde está y qué necesita, para quien recién abre la vista (`e`) o para todos."""
        poner = e.poner if e else self._push
        try:
            poner({'t': 'nav', 'url': self.page.url, 'titulo': await asyncio.wait_for(self.page.title(), 3)})
            poner({'t': 'pestanas', 'pestanas': await self.pestanas()})
            if self.dialogo:
                poner({'t': 'dialogo', 'dialogo': self.dialogo_publico()})
            if self.necesita or self.caida:
                poner({'t': 'necesita', 'necesita': {'tipo': 'detenida'} if self.caida else self.necesita})
        except Exception:
            pass

    async def _iniciar_screencast(self):
        """Sólo sin escritorio: con escritorio la vista es la pantalla entera."""
        if self._screencast or not self.cdp or self.escritorio:
            return
        cdp = self.cdp

        def on_frame(params):
            _fondo(self._seguro(cdp.send('Page.screencastFrameAck', {'sessionId': params['sessionId']})))
            if cdp is self.cdp:              # frames de una pestaña que ya no es la activa: no
                self._cuadro = base64.b64decode(params.get('data', ''))
                for e in list(self.espectadores):
                    e.nuevo = True
                self._despachar()

        cdp.on('Page.screencastFrame', on_frame)
        try:
            await cdp.send('Page.startScreencast', {'format': 'jpeg', 'quality': CALIDAD,
                                                    'maxWidth': ANCHO, 'maxHeight': ALTO})
            self._screencast = True
        except Exception:
            pass

    def _despachar(self):
        if not self._cuadro:
            return
        datos = VI.cabecera(0, 0, ANCHO, ALTO, ANCHO, ALTO) + self._cuadro
        for e in list(self.espectadores):
            if e.nuevo and e.listo:
                e.nuevo = False
                e.cuadro(datos)

    async def mirar(self, e):
        """Una vista en vivo sin escritorio (`e` = agentes_vista.Espectador)."""
        self.espectadores.add(e)
        await self.asegurar()
        e.poner({'t': 'estado', 'modo': 'navegador', 'ancho': ANCHO, 'alto': ALTO})
        e.poner(self.ctl.publico())
        await self.contar_estado(e)
        await self._iniciar_screencast()
        if not self.dialogo:
            try:                     # un cuadro de arranque aunque la página esté quieta
                self._cuadro = await asyncio.wait_for(self.page.screenshot(type='jpeg', quality=CALIDAD), 10)
                e.nuevo = True
                self._despachar()
            except Exception:
                pass

    async def dejar_de_mirar(self, e):
        self.espectadores.discard(e)
        if not self.espectadores and self._screencast and self.cdp:
            await self._seguro(self.cdp.send('Page.stopScreencast'))
            self._screencast = False

    def recibido(self, _e):
        self._despachar()

    # ── control ──
    def tomar(self):
        self.ctl.tomar()

    async def devolver(self):
        await self.seguir_visible()
        self.ctl.devolver()

    async def input_persona(self, msg: dict):
        """Mouse/teclado de la persona sobre la página (sin escritorio, con el control tomado)."""
        if self.control != 'persona' or not self.cdp:
            return
        self.ctl.ts = self.ultimo_uso = time.time()
        from plotspace.core import remote_browser as rb
        t = msg.get('t')
        if t in ('wheel', 'nav', 'back', 'reload', 'texto', 'pegar', 'key') or (t == 'mouse' and msg.get('a') == 'down'):
            self.ctl.acciones += 1
        try:
            if t == 'mouse':
                tipo = {'move': 'mouseMoved', 'down': 'mousePressed', 'up': 'mouseReleased'}.get(msg.get('a'))
                if tipo:
                    ev = {'type': tipo, 'x': msg.get('x', 0), 'y': msg.get('y', 0), 'modifiers': int(msg.get('mods') or 0)}
                    if tipo != 'mouseMoved' or msg.get('b'):
                        ev.update(button=msg.get('b') or 'left', clickCount=max(1, min(3, int(msg.get('n') or 1))))
                    await self.cdp.send('Input.dispatchMouseEvent', ev)
            elif t == 'wheel':
                await self.cdp.send('Input.dispatchMouseEvent', {
                    'type': 'mouseWheel', 'x': msg.get('x', 0), 'y': msg.get('y', 0),
                    'deltaX': msg.get('dx', 0), 'deltaY': msg.get('dy', 0)})
            elif t in ('texto', 'pegar'):
                await self.cdp.send('Input.insertText', {'text': str(msg.get('x') or '')[:200_000]})
            elif t == 'key':
                for tipo in ('keyDown', 'keyUp'):
                    ev = rb._evento_tecla(tipo, msg.get('key'), msg.get('code'), int(msg.get('mods') or 0))
                    if ev.get('text') and int(msg.get('mods') or 0) & 6:
                        ev.pop('text'), ev.pop('unmodifiedText', None)      # ctrl+a es un atajo, no una «a»
                    if ev['type'] == 'keyDown' and msg.get('key') == 'Enter':
                        ev['text'] = '\r'
                    await self.cdp.send('Input.dispatchKeyEvent', ev)
            elif t == 'copiar':
                self._push({'t': 'portapapeles', 'texto': await self.page.evaluate('() => String(getSelection())')})
            elif t in ('back', 'reload'):
                await (self.page.go_back if t == 'back' else self.page.reload)(timeout=15000)
        except Exception as e:
            self._push({'t': 'err', 'msg': str(e)[:200]})

    # ── acciones del agente ──
    def texto_dialogo(self) -> str:
        d = self.dialogo or {}
        return (f'La página abrió un diálogo ({d.get("tipo")}: «{d.get("mensaje")}»). Respondelo con '
                'navegador_dialogo (aceptar o cancelar) antes de seguir.')

    async def _accion(self, coro):
        """Corre una acción de Playwright; si la página abre un diálogo en el
        medio (la acción queda colgada hasta que alguien lo responda), vuelve
        enseguida con None: el que llama le cuenta al agente del diálogo."""
        tarea = asyncio.ensure_future(coro)
        while not tarea.done():
            if self.dialogo:
                tarea.add_done_callback(lambda t: t.cancelled() or t.exception())
                return None
            await asyncio.wait({tarea}, timeout=0.1)
        return tarea.result()

    async def abrir(self, url: str) -> str:
        from plotspace.core import remote_browser as rb
        url = str(url or '').strip()
        if url and '://' not in url:
            url = PAG.destino_busqueda(url) if ' ' not in url else url
        if not PAG.es_propia(url):
            ok, motivo = await asyncio.to_thread(ssrf.url_destino_segura, url, rb._puertos_loopback())
            if not ok:
                raise RuntimeError(f'URL no permitida: {motivo}')
        await self.asegurar()
        if await self._accion(self.page.goto(url, wait_until='domcontentloaded', timeout=30000)) is None \
                and self.dialogo:
            return self.texto_dialogo()
        await self._calma()
        return await self._estado('Abrí la página.')

    async def _calma(self):
        try:
            await self.page.wait_for_load_state('domcontentloaded', timeout=5000)
        except Exception:
            pass
        await asyncio.sleep(0.35)

    def _nota_necesidad(self) -> str:
        n = self.necesita
        if not n:
            return ''
        if n['tipo'] == 'verificacion':
            return ('\n⚠ Esta página parece una verificación «¿sos humano?» (captcha). No intentes '
                    'resolverla: ya le avisé a la persona en el chat para que tome el control. Esperá o '
                    'seguí con otra cosa.')
        return ('\n⚠ Esta página pide iniciar sesión y vos no tenés las credenciales: ya le avisé a la '
                'persona en el chat para que tome el control e inicie sesión. No inventes datos.')

    async def _estado(self, hecho: str) -> str:
        """El estado corto tras una acción (texto_estado): url, título y ≤30
        elementos renumerados. Si la página no contesta, sólo lo hecho."""
        if self.dialogo:
            return self.texto_dialogo()
        try:
            snap = await asyncio.wait_for(self.page.evaluate(_SNAPSHOT_JS, _OPC_ACCION), 8)
        except Exception:
            if self.dialogo:
                return self.texto_dialogo()
            return f'{hecho} Ahora: {self._url()}. Mirá con navegador_ver.'
        self._anotar(snap)
        return texto_estado(snap, hecho) + self._nota_necesidad()

    def _anotar(self, snap: dict):
        self._elementos = {e['ref']: f'«{e["nombre"]}»' if e.get('nombre') else e.get('rol') or ''
                           for e in snap.get('elementos') or []}

    def elemento(self, ref) -> str:
        """Cómo se llama lo que el agente quiere tocar (para la tarjeta de permiso)."""
        try:
            return self._elementos.get(int(ref), '')
        except (TypeError, ValueError):
            return ''

    async def _captura_ver(self) -> tuple:
        """(jpeg base64, ancho, alto) de lo visible, achicado a ≤MAX_ANCHO_VER de ancho
        (CDP con `clip.scale`; el clip va en coordenadas del documento). Las x, y
        que mande el modelo se re-escalan con `self._escala` en click."""
        cdp = await self.page.context.new_cdp_session(self.page)
        try:
            vv = (await cdp.send('Page.getLayoutMetrics'))['cssVisualViewport']
            w, h = float(vv['clientWidth']), float(vv['clientHeight'])
            esc = escala_ver(w)
            r = await cdp.send('Page.captureScreenshot', {
                'format': 'jpeg', 'quality': CALIDAD_VER,
                'clip': {'x': vv['pageX'], 'y': vv['pageY'], 'width': w, 'height': h, 'scale': esc}})
        finally:
            try:
                await cdp.detach()
            except Exception:
                pass
        self._escala = esc
        return r['data'], round(w * esc), round(h * esc)

    async def ver(self) -> tuple:
        """(jpeg_b64 | None, texto). Con un diálogo abierto no se puede mirar
        la página: devuelve sólo el texto del diálogo."""
        await self.asegurar()
        if self.dialogo:
            return None, self.texto_dialogo()
        try:
            snap = await asyncio.wait_for(self.page.evaluate(_SNAPSHOT_JS, _OPC_VER), PAGINA_TIMEOUT_S)
            img, w, h = await asyncio.wait_for(self._captura_ver(), PAGINA_TIMEOUT_S)
        except asyncio.TimeoutError:
            if self.dialogo:
                return None, self.texto_dialogo()
            self._on_caida(self.page)
            raise RuntimeError('La página no responde: la marqué como detenida (la próxima acción abre '
                               'una pestaña nueva) y le avisé a la persona.')
        self._anotar(snap)
        self._marcar_necesidad(snap.get('url') or self._url(), snap.get('titulo') or '',
                               snap.get('texto') or '', bool(snap.get('password')))
        return img, (texto_snapshot(snap) + f'\n\nCaptura de {w}×{h}: las x, y de navegador_click son las de '
                     'esta captura.' + self._nota_necesidad())

    async def captura(self) -> Optional[bytes]:
        """Una captura rápida para los recibos (None si no se puede ahora)."""
        if not self.abierto or self.dialogo or self.caida:
            return None
        try:
            return await asyncio.wait_for(self.page.screenshot(type='jpeg', quality=50), 5)
        except Exception:
            return None

    def _ref(self, ref):
        return self.page.locator(f'[data-jarvis-ref="{int(ref)}"]').first

    async def _apuntar(self, loc):
        """El puntero del escritorio va al elemento: quien mira ve qué está por tocar."""
        if not self.escritorio:
            return
        try:
            await loc.scroll_into_view_if_needed(timeout=2000)
            c = await loc.bounding_box(timeout=2000)
            v = await self.page.evaluate('() => [screenX + (outerWidth - innerWidth) / 2, screenY + outerHeight - innerHeight]')
            if c:
                self.escritorio.apuntar(v[0] + c['x'] + c['width'] / 2, v[1] + c['y'] + c['height'] / 2)
        except Exception:
            pass

    async def click(self, ref=None, x=None, y=None, doble=False) -> str:
        await self.asegurar()
        if ref not in (None, ''):
            loc = self._ref(ref)
            if await loc.count() == 0:
                raise RuntimeError(f'El elemento [{ref}] ya no está: mirá de nuevo con navegador_ver.')
            await self._apuntar(loc)
            hecho = await self._accion((loc.dblclick if doble else loc.click)(timeout=8000))
        elif x is not None and y is not None:
            k = self._escala or 1.0                 # de la captura (achicada) a la página
            hecho = await self._accion(self.page.mouse.click(float(x) / k, float(y) / k,
                                                              click_count=2 if doble else 1))
        else:
            raise RuntimeError('Falta el número del elemento (ref) o las coordenadas x, y.')
        if hecho is None and self.dialogo:
            return self.texto_dialogo()
        await self._calma()
        return await self._estado('Clic hecho.')

    async def escribir(self, texto: str, ref=None, enter=False) -> str:
        await self.asegurar()
        texto = str(texto or '')
        if ref not in (None, ''):
            loc = self._ref(ref)
            if await loc.count() == 0:
                raise RuntimeError(f'El elemento [{ref}] ya no está: mirá de nuevo con navegador_ver.')
            await self._apuntar(loc)
            try:
                await loc.fill(texto, timeout=8000)
            except Exception:
                await loc.click(timeout=8000)
                await self.page.keyboard.type(texto, delay=15)
        else:
            await self.page.keyboard.type(texto, delay=15)
        if enter and await self._accion(self.page.keyboard.press('Enter')) is None and self.dialogo:
            return self.texto_dialogo()
        await self._calma()
        return await self._estado(f'Escribí {len(texto)} caracteres{" y apreté Enter" if enter else ""}.')

    async def tecla(self, combo: str) -> str:
        await self.asegurar()
        if await self._accion(self.page.keyboard.press(tecla_playwright(combo))) is None and self.dialogo:
            return self.texto_dialogo()
        await self._calma()
        return await self._estado(f'Apreté {combo}.')

    async def scroll(self, direccion: str = 'abajo', cantidad: int = 1) -> str:
        await self.asegurar()
        self.vista.toque()
        dy = 600 * max(1, min(int(cantidad or 1), 10)) * (-1 if direccion == 'arriba' else 1)
        await self.page.mouse.move(ANCHO / 2, 360)
        await self.page.mouse.wheel(0, dy)
        await asyncio.sleep(0.3)
        return await self._estado('Scroll hecho.')

    async def atras(self) -> str:
        await self.asegurar()
        if await self._accion(self.page.go_back(wait_until='domcontentloaded', timeout=15000)) is None \
                and self.dialogo:
            return self.texto_dialogo()
        return await self._estado('Volví atrás.')

    def sitio(self) -> str:
        try:
            return sitio_de(self.page.url) if self.abierto else ''
        except Exception:
            return ''


class Computadoras:
    """Los navegadores de todos los agentes (el escritorio de cada uno: agentes_escritorio)."""

    def __init__(self):
        self.navs: dict = {}
        self._janitor = None
        # async (aid, fuente, grupo, necesidad|None): lo pone agentes_computadora
        # (tarjeta «Acción necesaria» en el chat; None = ya se resolvió).
        self.on_aviso = None

    def avisar(self, aid, fuente: str, grupo: str, necesidad: Optional[dict]):
        cb = self.on_aviso
        if not cb:
            return
        try:
            _fondo(cb(int(aid), fuente, grupo, necesidad))
        except RuntimeError:
            pass

    def nav(self, aid) -> NavegadorAgente:
        aid = int(aid)
        if aid not in self.navs:
            self.navs[aid] = NavegadorAgente(aid)
        n = self.navs[aid]
        n.ultimo_uso = time.time()
        if self._janitor is None or self._janitor.done():
            try:
                self._janitor = asyncio.get_running_loop().create_task(self._limpiar())
            except RuntimeError:
                pass
        return n

    async def dormir(self, aid):
        """Apaga la computadora de un agente; al usarla de nuevo vuelve con sus pestañas."""
        from plotspace.core.agentes_escritorio import escritorios
        n = self.navs.get(int(aid))
        if n:
            await n.cerrar()
        e = escritorios.items.get(int(aid))
        if e and e.activo:
            await e.detener()

    def en_uso(self, aid) -> bool:
        """¿Hay alguien mirando o un turno en curso? (no se duerme)."""
        from plotspace.core import agentes as A
        return bool(VI.de(aid)[0].espectadores) or A.motor.trabajando(aid)

    async def reservar(self, aid):
        """Antes de prender una computadora: si hay demasiadas, duerme la más ociosa."""
        abiertos = [n for n in self.navs.values() if n.abierto and n.aid != int(aid)]
        if len(abiertos) >= MAX_NAVEGADORES:
            libres = sorted((n for n in abiertos if not self.en_uso(n.aid)), key=lambda n: n.ultimo_uso)
            if libres:
                await self.dormir(libres[0].aid)

    async def _limpiar(self):
        from plotspace.core.agentes_escritorio import escritorios
        while True:
            vivas = {n.aid: n.ultimo_uso for n in self.navs.values() if n.abierto}
            for e in list(escritorios.items.values()):
                if e.activo:
                    vivas[e.aid] = max(vivas.get(e.aid, 0), e.ultimo_uso)
            if not vivas:
                return
            await asyncio.sleep(60)
            for aid, uso in vivas.items():
                if time.time() - uso > OCIOSO_S and not self.en_uso(aid):
                    n, e = self.navs.get(aid), escritorios.items.get(aid)
                    if max(n.ultimo_uso if n else 0, e.ultimo_uso if e else 0) == uso:
                        await self.dormir(aid)

    async def cerrar_todo(self):
        from plotspace.core.agentes_escritorio import escritorios
        await asyncio.gather(*(self.dormir(aid) for aid in {*self.navs, *escritorios.items}), return_exceptions=True)

    async def olvidar(self, aid):
        from plotspace.core.agentes_escritorio import escritorios
        aid = int(aid)
        await self.dormir(aid)
        self.navs.pop(aid, None)
        escritorios.items.pop(aid, None)
        VI.olvidar(aid)
        await asyncio.to_thread(shutil.rmtree, ruta_data('agentes', str(aid)), True)


computadoras = Computadoras()
