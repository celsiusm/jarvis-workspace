"""The computer of each agent: a real virtual desktop (Xvfb + openbox, 1280×800) with
its browser, a terminal and its files, that the person watches live and can drive.

Everything an agent sees is what the person sees: the browser of `navegador_*`
(core/agentes_pc) is a window INSIDE this desktop and `escritorio_*` acts on the
same screen. It turns on when someone needs it, sleeps after 15 min idle
(`computadoras`) and wakes with its tabs.

  · Isolation (core/agentes_aislado): the programs run in bubblewrap with the
    folders the agent may touch, a clean environment (no Jarvis token, no API keys),
    HOME = its own folder and the network behind the filtering proxy. The display
    asks for a cookie: another agent's programs can't read it.
  · Live view: Xvfb keeps the screen in a file in memory (`-fbdir`). A tick copies
    it and compares it with the previous one (~1 ms): only the rectangle that changed
    is encoded, only while someone watches, up to ~12 times/s (faster right after an
    input), and once more in full quality when it settles.
  · Input goes through core/agentes_x11 (XTEST): exact accents, paste, wheel.

Run files live in a memory folder per agent (`_dir_de`), named after this Jarvis'
data folder: whatever a killed server left behind is found and cleaned at the
next start (`limpiar_restos`), never another Jarvis' desktops.
"""
import asyncio
import hashlib
import io
import mmap
import os
import secrets
import shlex
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import time
from typing import Optional

from plotspace.core import agentes_aislado as I
from plotspace.core import agentes_pc as PC
from plotspace.core import agentes_vista as VI
from plotspace.core import agentes_x11 as X
from plotspace.core.datadir import ruta_data
from plotspace.core.idioma_ui import L

ANCHO, ALTO = PC.ANCHO, PC.ALTO
FONDO = 0x2B3036                 # the desk: a quiet slate, like Jarvis' own
PAQUETES = ('xvfb', 'openbox', 'xterm')
PIP = f'{sys.executable} -m pip install pillow'
APPS = ('navegador', 'terminal', 'archivos')


# ─── Pure ─────────────────────────────────────────────────────────────────────

def _hay_pillow() -> bool:
    import importlib.util
    return importlib.util.find_spec('PIL') is not None


def faltantes(which=shutil.which, pillow=_hay_pillow, plataforma: str = None) -> list:
    """What this machine lacks to have desktops ([] = ready)."""
    if (plataforma or sys.platform) != 'linux':
        return ['linux']
    return [b for b in ('Xvfb', 'openbox') if not which(b)] + ([] if pillow() else ['Pillow'])


def argv_xvfb(n: int, carpeta: str) -> list:
    return ['Xvfb', f':{int(n)}', '-screen', '0', f'{ANCHO}x{ALTO}x24', '-nolisten', 'tcp', '-noreset',
            '-auth', os.path.join(carpeta, 'xauth'), '-fbdir', os.path.join(carpeta, 'fb')]


def argv_terminal(titulo: str, rc: str) -> list:
    """xterm with Jarvis' colors. `rc` puts our prompt back after the system bashrc."""
    return ['xterm', '-u8', '-fa', 'monospace', '-fs', '11', '-geometry', '110x32+90+90', '-bg', '#16191d', '-fg', '#d9dee4',
            '-cr', '#d9dee4', '-sl', '4000', '-bc', '-b', '8', '-T', titulo, '-class', 'Terminal',
            '-xrm', '*VT100*translations: #override Ctrl Shift<Key>V: insert-selection(CLIPBOARD) \\n'
                    ' Ctrl Shift<Key>C: copy-selection(CLIPBOARD)',
            '-e', 'bash', '--rcfile', rc, '-i']


def rc_openbox() -> str:
    """One desktop, no surprises: no menu on the desk, the browser fills the screen."""
    return '''<?xml version="1.0" encoding="UTF-8"?>
<openbox_config xmlns="http://openbox.org/3.4/rc">
  <focus><focusNew>yes</focusNew><followMouse>no</followMouse><focusLast>yes</focusLast></focus>
  <placement><policy>Smart</policy><center>yes</center></placement>
  <theme><name>Onyx</name><titleLayout>LIMC</titleLayout><keepBorder>yes</keepBorder><animateIconify>no</animateIconify>
    <font place="ActiveWindow"><name>sans</name><size>10</size><weight>bold</weight></font>
    <font place="InactiveWindow"><name>sans</name><size>10</size></font></theme>
  <desktops><number>1</number><popupTime>0</popupTime></desktops>
  <keyboard><keybind key="A-F4"><action name="Close"/></keybind><keybind key="A-Tab"><action name="NextWindow"/></keybind></keyboard>
  <mouse><dragThreshold>3</dragThreshold><doubleClickTime>400</doubleClickTime>
    <context name="Titlebar"><mousebind button="Left" action="Press"><action name="Focus"/><action name="Raise"/></mousebind>
      <mousebind button="Left" action="Drag"><action name="Move"/></mousebind>
      <mousebind button="Left" action="DoubleClick"><action name="ToggleMaximize"/></mousebind></context>
    <context name="Client"><mousebind button="Left" action="Press"><action name="Focus"/><action name="Raise"/></mousebind>
      <mousebind button="Middle" action="Press"><action name="Focus"/><action name="Raise"/></mousebind>
      <mousebind button="Right" action="Press"><action name="Focus"/><action name="Raise"/></mousebind></context>
    <context name="Bottom BRCorner"><mousebind button="Left" action="Drag"><action name="Resize"><edge>bottomright</edge></action></mousebind></context>
    <context name="BLCorner"><mousebind button="Left" action="Drag"><action name="Resize"><edge>bottomleft</edge></action></mousebind></context>
    <context name="Close"><mousebind button="Left" action="Click"><action name="Close"/></mousebind></context>
    <context name="Maximize"><mousebind button="Left" action="Click"><action name="ToggleMaximize"/></mousebind></context>
    <context name="Iconify"><mousebind button="Left" action="Click"><action name="Iconify"/></mousebind></context></mouse>
  <applications><application class="Chromium*" type="normal"><decor>no</decor><maximized>yes</maximized></application>
    <application class="chromium*" type="normal"><decor>no</decor><maximized>yes</maximized></application>
    <application class="Google-chrome*" type="normal"><decor>no</decor><maximized>yes</maximized></application></applications>
</openbox_config>'''


def app_de_clase(clase: str) -> str:
    c = str(clase or '').lower()
    return 'navegador' if 'chrom' in c else 'terminal' if c in ('terminal', 'xterm') else 'otra'


def _raiz_run() -> str:
    base = '/dev/shm' if os.access('/dev/shm', os.W_OK) else tempfile.gettempdir()
    marca = hashlib.sha1(os.path.realpath(ruta_data()).encode()).hexdigest()[:8]
    return os.path.join(base, f'jarvis-{os.getuid()}-{marca}')


def _dir_de(aid) -> str:
    return f'{_raiz_run()}-{int(aid)}'


def procesos_con(texto: str, procesos) -> list:
    """PIDs whose argv mentions `texto` (a run folder: nobody else knows it)."""
    return [pid for pid, argv in procesos if any(texto in a for a in argv)]


def limpiar_restos(aid=None) -> int:
    """Kills and deletes what a Jarvis that died left behind (all agents, or one)."""
    marca = (_dir_de(aid) + '/') if aid is not None else (_raiz_run() + '-')
    pids = [p for p in procesos_con(marca, PC._procesos()) if p != os.getpid()]
    if aid is None:
        pids += [p for p in procesos_con(f'--user-data-dir={ruta_data("agentes")}{os.sep}', PC._procesos()) if p not in pids]
    for pid in pids:
        try:
            os.kill(pid, signal.SIGTERM)        # Xvfb deletes its lock and its socket
        except OSError:
            pass
    fin = time.monotonic() + 2
    while pids and time.monotonic() < fin and any(_vivo(p) for p in pids):
        time.sleep(0.05)
    for pid in pids:
        if _vivo(pid):
            try:
                os.kill(pid, signal.SIGKILL)
            except OSError:
                pass
    base = os.path.dirname(marca)
    if aid is not None:
        shutil.rmtree(_dir_de(aid), ignore_errors=True)
    else:
        for n in os.listdir(base):
            if os.path.join(base, n).startswith(marca):
                shutil.rmtree(os.path.join(base, n), ignore_errors=True)
    return len(pids)


def cerrar_para_reexec():
    """«Actualizar» replaces this process in place (os.execv): its children would stay as
    zombies of the new server. Tabs are already on disk (saved on every navigation)."""
    import psutil
    from plotspace.core import agentes as A
    A.cortar_turnos_huerfanos(avisar=False)     # the next boot tells it in the chat
    limpiar_restos()
    hijos = [p for p in psutil.Process().children() if any('playwright' in a for a in _argv_de(p))]
    for p in hijos:
        p.terminate()
    for p in psutil.wait_procs(hijos, timeout=2)[1]:
        p.kill()
    psutil.wait_procs(hijos, timeout=1)
    for e in escritorios.items.values():
        for p in (*e.apps, e.wm, e.xvfb):
            if p is not None:
                p.poll()


def _argv_de(p) -> list:
    try:
        return p.cmdline()
    except Exception:
        return []


def _vivo(pid: int) -> bool:
    try:
        with open(f'/proc/{int(pid)}/stat') as f:
            return f.read().rsplit(')', 1)[1].split()[0] != 'Z'
    except (OSError, IndexError):
        return False


# ─── The screen ───────────────────────────────────────────────────────────────

class Pantalla:
    """Xvfb's framebuffer file (XWD format), read without asking the X server."""

    def __init__(self, archivo: str):
        import numpy as np
        self.np = np
        with open(archivo, 'rb') as f:
            self._mm = mmap.mmap(f.fileno(), 0, prot=mmap.PROT_READ)
        cab = struct.unpack('>25I', self._mm[:100])
        self.ancho, self.alto = cab[4], cab[5]
        self._vivo = np.frombuffer(self._mm, dtype=np.uint32, count=cab[12] // 4 * self.alto,
                                   offset=cab[0] + cab[19] * 12).reshape(self.alto, cab[12] // 4)[:, :self.ancho]
        self.actual = self._vivo.copy()

    def cambio(self) -> Optional[tuple]:
        """The rectangle (x0, y0, x1, y1) that changed since the last call."""
        np = self.np
        nuevo = self._vivo.copy()
        if np.array_equal(nuevo, self.actual):
            return None
        dif = nuevo != self.actual
        ys = np.flatnonzero(dif.any(axis=1))
        xs = np.flatnonzero(dif[ys[0]:ys[-1] + 1].any(axis=0))
        self.actual = nuevo
        # Aligned to the JPEG blocks: neighbouring updates join without seams.
        return (int(xs[0]) & ~15, int(ys[0]) & ~15, min(self.ancho, (int(xs[-1]) | 15) + 1),
                min(self.alto, (int(ys[-1]) | 15) + 1))

    def jpeg(self, r: tuple = None, calidad: int = 82, fino: bool = True) -> bytes:
        from PIL import Image
        x0, y0, x1, y1 = r or (0, 0, self.ancho, self.alto)
        trozo = self.actual[y0:y1, x0:x1]
        b = io.BytesIO()
        Image.frombuffer('RGB', (x1 - x0, y1 - y0), trozo.tobytes(), 'raw', 'BGRX', 0, 1).save(
            b, 'JPEG', quality=calidad, subsampling=0 if fino else 2)
        return b.getvalue()


# ─── One desktop ──────────────────────────────────────────────────────────────

class EscritorioAgente:
    def __init__(self, aid: int):
        self.aid = int(aid)
        self.vista, self.ctl = VI.de(aid)
        self.dir = _dir_de(aid)
        self.n = 0
        self.x: Optional[X.X11] = None
        self.pantalla: Optional[Pantalla] = None
        self.xvfb = None
        self.wm = None
        self.apps: list = []
        self.lock = asyncio.Lock()
        self.ultimo_uso = time.time()
        self._bucle_t = None
        self._entrada: Optional[asyncio.Queue] = None
        self._entrada_t = None
        self._rueda = [0.0, 0.0]
        self._estado: dict = {}
        self.agente: dict = {}

    @property
    def activo(self) -> bool:
        return self.xvfb is not None and self.xvfb.poll() is None and bool(self.x and self.x.vivo)

    @property
    def dir_bajadas(self) -> str:
        return os.path.join(self.dir, 'bajadas')

    @property
    def casa(self) -> str:
        return self.agente.get('carpeta_propia') or self.agente.get('directorio') or ruta_data('agentes', str(self.aid))

    def env(self, **extra) -> dict:
        return I.env_limpio(self.casa, {'DISPLAY': f':{self.n}', 'XAUTHORITY': os.path.join(self.dir, 'xauth'), **extra})

    # ── on / off ──
    async def asegurar(self):
        self.ultimo_uso = time.time()
        if self.activo:
            return
        async with self.lock:
            if self.activo:
                return
            from plotspace.core import agentes as A
            from plotspace.core import agentes_red as R
            self.agente = await asyncio.to_thread(A.obtener, self.aid) or {}
            try:
                await asyncio.to_thread(self._iniciar)
                await R.red.abrir_socket(os.path.join(self.dir, 'red.sock'))
            except Exception:
                await asyncio.to_thread(self._detener)
                raise
            PC.computadoras.nav(self.aid)           # starts the janitor
            self._estado = {}

    def _iniciar(self):
        falta = faltantes()
        if falta:
            que, como = ', '.join(falta), I.comando_instalar(*PAQUETES)
            raise RuntimeError(L(f'A esta máquina le falta {que} para la computadora de los agentes: {como}',
                                 f'This machine lacks {que} for the agents\' computer: {como}'))
        self._detener()
        limpiar_restos(self.aid)
        os.makedirs(os.path.join(self.dir, 'fb'), mode=0o700)
        os.chmod(self.dir, 0o700)
        os.makedirs(self.dir_bajadas, exist_ok=True)
        os.makedirs(self.casa, exist_ok=True)
        with open(os.path.join(self.dir, 'rc.xml'), 'w', encoding='utf-8') as f:
            f.write(rc_openbox())
        nombre = shlex.quote((self.agente.get('nombre') or 'agente').lower().split()[0])
        with open(os.path.join(self.dir, 'bashrc'), 'w', encoding='utf-8') as f:
            f.write(f'[ -f ~/.bashrc ] && . ~/.bashrc\nPS1={nombre}\':\\w\\$ \'\n')
        self.n = X.display_libre()
        for _ in range(8):
            cookie = secrets.token_bytes(16)
            with open(os.path.join(self.dir, 'xauth'), 'wb') as f:
                f.write(X.xauthority(cookie, self.n))
            self.xvfb = subprocess.Popen(argv_xvfb(self.n, self.dir), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                         stderr=subprocess.DEVNULL, start_new_session=True)
            fin = time.monotonic() + 8
            while self.xvfb.poll() is None and time.monotonic() < fin:
                try:
                    self.x = X.X11(self.n, cookie)
                    break
                except (OSError, X.ErrorX):
                    time.sleep(0.03)
            if self.x:
                break
            if self.xvfb.poll() is None:
                raise RuntimeError(L('La computadora tardó demasiado en arrancar.', 'The computer took too long to start.'))
            self.n = X.display_libre(self.n + 1)    # someone took that number first
        if not self.x:
            raise RuntimeError(L('No pude prender la computadora del agente.', "I couldn't turn on the agent's computer."))
        self.x.fondo(FONDO)
        self.wm = subprocess.Popen(['openbox', '--sm-disable', '--config-file', os.path.join(self.dir, 'rc.xml')],
                                   env=dict(self.env(), HOME=self.dir), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                   stderr=subprocess.DEVNULL, start_new_session=True)
        self.pantalla = Pantalla(os.path.join(self.dir, 'fb', 'Xvfb_screen0'))

    async def detener(self):
        from plotspace.core import agentes_red as R
        for t in (self._bucle_t, self._entrada_t):
            if t:
                t.cancel()
        self._bucle_t = self._entrada_t = None
        await R.red.cerrar_socket(os.path.join(self.dir, 'red.sock'))
        await asyncio.to_thread(self._detener)
        self.vista.push({'t': 'estado', 'modo': 'escritorio', 'activo': False})

    def _detener(self):
        if self.x:
            self.x.cerrar_conexion()
        self.x, self.pantalla = None, None
        for p in [*self.apps, self.wm, self.xvfb]:
            if p is None or p.poll() is not None:
                continue
            try:
                os.killpg(p.pid, signal.SIGTERM)
            except OSError:
                pass
        for p in [*self.apps, self.wm, self.xvfb]:
            if p is None:
                continue
            try:
                p.wait(timeout=3)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(p.pid, signal.SIGKILL)
                    p.wait(timeout=2)
                except (OSError, subprocess.TimeoutExpired):
                    pass
        self.apps, self.wm, self.xvfb = [], None, None
        if os.path.isdir(self.dir):
            limpiar_restos(self.aid)

    # ── programs ──
    @property
    def aislado(self) -> bool:
        """Its programs are confined (the setting asks for it AND this machine can)."""
        return I.aislado(self.agente) and I.disponible()

    def _confinar(self, argv: list, escribe: list = (), lee: list = (), con_red: bool = False) -> list:
        if not self.aislado:
            return argv
        red = '' if con_red else os.path.join(self.dir, 'red.sock')
        return I.envolver(argv, [*(I.raices(self.agente) or [self.casa]), *escribe],
                          [os.path.join(self.dir, 'xauth'), os.path.join(self.dir, 'bashrc'), f'/tmp/.X11-unix/X{self.n}', *lee], red)

    def lanzador_navegador(self, chromium: str, perfil: str) -> str:
        """The executable Playwright runs: a script that starts Chromium where it belongs."""
        real = os.path.realpath(chromium)
        argv = self._confinar([real], [perfil, self.dir_bajadas], [os.path.dirname(real)], con_red=True)
        ruta = os.path.join(self.dir, 'navegador.sh')
        with open(ruta, 'w', encoding='utf-8') as f:
            f.write(f'#!/bin/bash\nexec {shlex.join(argv)} "$@"\n')
        os.chmod(ruta, 0o700)
        return ruta

    def _abrir_programa(self, argv: list) -> subprocess.Popen:
        env = self.env(**(I.env_red() if self.aislado else {}))
        with open(ruta_data('agentes', str(self.aid), 'programas.log'), 'wb') as log:
            p = subprocess.Popen(self._confinar(argv), cwd=self.casa, env=env, stdin=subprocess.DEVNULL, stdout=log,
                                 stderr=subprocess.STDOUT, start_new_session=True)
        self.apps = [a for a in self.apps if a.poll() is None] + [p]
        return p

    async def abrir(self, app: str) -> str:
        """The three buttons of the bar: brings the window to the front, or opens it."""
        await self.asegurar()
        self.vista.toque()
        nav = PC.computadoras.nav(self.aid)
        if app in ('navegador', 'archivos'):
            await nav.asegurar()
            if app == 'archivos':
                await nav.ver_archivos()
            await asyncio.to_thread(self._al_frente, 'navegador')
        elif app == 'terminal':
            if not shutil.which('xterm'):
                como = I.comando_instalar('xterm')
                raise RuntimeError(L(f'Falta una terminal en esta máquina: {como}', f'This machine has no terminal program: {como}'))
            if not await asyncio.to_thread(self._al_frente, 'terminal'):
                await asyncio.to_thread(self._abrir_programa, argv_terminal('Terminal', os.path.join(self.dir, 'bashrc')))
                for _ in range(30):
                    await asyncio.sleep(0.1)
                    if await asyncio.to_thread(self._al_frente, 'terminal'):
                        break
        else:
            raise ValueError(f'app desconocida: {app}')
        self.vista.toque()
        await self.contar_estado(forzar=True)
        return app

    def _al_frente(self, app: str) -> bool:
        for v in reversed(self.x.ventanas()):
            if app_de_clase(v['clase']) == app:
                self.x.activar(v['id'])
                return True
        return False

    async def abrir_comando(self, comando: str) -> str:
        comando = str(comando or '').strip()
        if not comando:
            raise RuntimeError('Falta el comando del programa.')
        await self.asegurar()
        p = await asyncio.to_thread(self._abrir_programa, ['bash', '-c', comando])
        self.vista.toque()
        await asyncio.sleep(1.5)
        if p.poll() not in (None, 0):
            try:
                with open(ruta_data('agentes', str(self.aid), 'programas.log'), 'rb') as f:
                    cola = f.read()[-400:].decode('utf-8', 'replace').strip()
            except OSError:
                cola = ''
            raise RuntimeError(f'«{comando}» terminó con código {p.returncode}. {cola}')
        return f'Abrí «{comando}». Mirá con escritorio_ver: la ventana puede tardar unos segundos.'

    def ventanas(self) -> list:
        try:
            return self.x.ventanas() if self.activo else []
        except X.ErrorX:
            return []

    def titulo_navegador(self) -> str:
        return next((v['titulo'] for v in self.ventanas() if app_de_clase(v['clase']) == 'navegador'), '')

    def en_navegador(self) -> bool:
        """The keyboard goes to the browser (and not to a terminal)."""
        v = next((v for v in self.ventanas() if v['activa']), None)
        return bool(v) and app_de_clase(v['clase']) == 'navegador'

    # ── what the agent does ──
    def apuntar(self, x, y):
        if self.activo:
            self.x.mover(x, y)
            self.vista.toque()

    async def ver(self) -> tuple:
        """(jpeg, text) of the whole screen."""
        await self.asegurar()
        if not await asyncio.to_thread(self.ventanas):
            await PC.computadoras.nav(self.aid).asegurar()      # never an empty desk
            await asyncio.sleep(0.8)
        img = await asyncio.to_thread(self._foto)
        vs = await asyncio.to_thread(self.ventanas)
        lista = '\n'.join(f'- «{v["titulo"]}»' + (' ← al frente' if v['activa'] else '') for v in vs)
        return img, (f'Tu computadora, {ANCHO}×{ALTO}: las coordenadas de escritorio_* son las de esta captura.\n'
                     + (f'Ventanas:\n{lista}' if lista else 'No hay ventanas abiertas (escritorio_abrir_app).'))

    def _foto(self, calidad: int = 65) -> bytes:
        self.pantalla.actual = self.pantalla._vivo.copy()
        for e in list(self.vista.espectadores):
            e.nuevo = True                      # the reference moved: whoever watches starts over
        return self.pantalla.jpeg(None, calidad)

    async def captura(self) -> Optional[bytes]:
        """For the receipts (None when it is off)."""
        if not self.activo:
            return None
        try:
            return await asyncio.to_thread(self._foto, 50)
        except Exception:
            return None

    async def accion(self, tipo: str, a: dict) -> str:
        await self.asegurar()
        self.vista.toque()
        r = await asyncio.to_thread(self._accion, tipo, a or {})
        self.vista.toque()
        return r

    def _accion(self, tipo: str, a: dict) -> str:
        x, y = float(a.get('x') or 0), float(a.get('y') or 0)
        if tipo == 'click':
            boton = {'derecho': 3, 'medio': 2}.get(str(a.get('boton') or '').lower(), 1)
            self.x.click(x, y, boton, 2 if a.get('doble') else 1)
            time.sleep(0.25)
            return f'Clic en ({x:.0f}, {y:.0f}).'
        if tipo == 'escribir':
            texto = str(a.get('texto') or '')
            if len(texto) > 400:
                self.x.pegar(texto)
            else:
                self.x.escribir(texto, 0.008)
            return f'Escribí {len(texto)} caracteres.'
        if tipo == 'tecla':
            mods, k = X.combo(a.get('tecla'))
            self.x.tecla(k, mods)
            time.sleep(0.2)
            return f'Apreté {a.get("tecla")}.'
        if tipo == 'scroll':
            n = max(1, min(int(a.get('cantidad') or 3), 20))
            self.x.rueda(x, y, -n if str(a.get('direccion')) == 'arriba' else n)
            return 'Scroll hecho.'
        raise ValueError(f'acción desconocida: {tipo}')

    # ── what the person does ──
    async def input_persona(self, msg: dict):
        if self.ctl.quien != 'persona' or not self.activo:
            return
        self.ctl.ts = self.ultimo_uso = time.time()
        if msg.get('t') != 'mouse' or msg.get('a') == 'down':
            self.ctl.acciones += 1
        if self._entrada_t is None or self._entrada_t.done():
            self._entrada = asyncio.Queue()
            self._entrada_t = asyncio.create_task(self._bucle_entrada(self._entrada))
        self._entrada.put_nowait(msg)

    async def _bucle_entrada(self, cola: asyncio.Queue):
        while self.activo:
            lote = [await cola.get()]
            while not cola.empty():
                lote.append(cola.get_nowait())
            try:
                await asyncio.to_thread(self._aplicar, lote)
            except Exception as e:
                self.vista.push({'t': 'err', 'msg': str(e)[:200]})
            self.vista.toque()

    def _aplicar(self, lote: list):
        """In order, in one thread; of several mouse moves in a row only the last one."""
        x = self.x
        for i, m in enumerate(lote):
            t, a = m.get('t'), m.get('a')
            mods = [n for bit, n in ((2, 'ctrl'), (1, 'alt'), (4, 'super'), (8, 'shift')) if int(m.get('mods') or 0) & bit]
            if t == 'mouse':
                if a == 'move':
                    sig = lote[i + 1] if i + 1 < len(lote) else {}
                    if not (sig.get('t') == 'mouse' and sig.get('a') == 'move'):
                        x.mover(m.get('x') or 0, m.get('y') or 0)
                    continue
                n = {'middle': 2, 'right': 3}.get(m.get('b'), 1)
                x.mover(m.get('x') or 0, m.get('y') or 0)
                if a == 'down':
                    x._mods(mods, True)
                    x.boton(n, True)
                else:
                    x.boton(n, False)
                    x._mods(['ctrl', 'alt', 'super', 'shift'], False)
            elif t == 'wheel':
                pasos = []
                for eje, d in ((1, m.get('dy')), (0, m.get('dx'))):
                    self._rueda[eje] += float(d or 0) / 100
                    k = int(self._rueda[eje])
                    self._rueda[eje] -= k
                    pasos.append(k)
                if any(pasos):
                    x.rueda(m.get('x') or 0, m.get('y') or 0, *pasos)
            elif t == 'texto':
                x.escribir(str(m.get('x') or '')[:5000], 0)
            elif t == 'pegar':
                x.pegar(str(m.get('x') or ''))
            elif t == 'key':
                k = str(m.get('key') or '')
                x.tecla(k.lower() if len(k) == 1 and mods else k, mods)
            elif t == 'copiar':
                time.sleep(0.12)
                self._desde_hilo({'t': 'portapapeles', 'texto': x.copiado()[:200_000]})

    def _desde_hilo(self, item: dict):
        self._loop.call_soon_threadsafe(self.vista.push, item)

    # ── live view ──
    async def mirar(self, e):
        self._loop = asyncio.get_running_loop()
        await self.asegurar()
        self.vista.espectadores.add(e)
        e.poner({'t': 'estado', 'modo': 'escritorio', 'activo': True, 'ancho': ANCHO, 'alto': ALTO, **self._apps([])})
        e.poner(self.ctl.publico())
        self._estado = {}
        self.vista.despertar.set()
        if self._bucle_t is None or self._bucle_t.done():
            self._bucle_t = asyncio.create_task(self._bucle())
        nav = PC.computadoras.nav(self.aid)
        if not nav.abierto and not await asyncio.to_thread(self.ventanas):
            await nav.asegurar()                # it never shows an empty desk
        if nav.abierto:
            await nav.contar_estado(e)

    async def dejar_de_mirar(self, e):
        self.vista.espectadores.discard(e)

    def recibido(self, _e):
        self.vista.despertar.set()

    def _apps(self, ventanas: list) -> dict:
        frente = next((app_de_clase(v['clase']) for v in ventanas if v['activa']), '')
        return {'apps': [a for a in APPS if a != 'terminal' or shutil.which('xterm')], 'al_frente': frente}

    async def contar_estado(self, forzar: bool = False):
        d = self._apps(await asyncio.to_thread(self.ventanas))
        if forzar or d != self._estado:
            self._estado = d
            self.vista.push({'t': 'estado', 'modo': 'escritorio', 'activo': True, 'ancho': ANCHO, 'alto': ALTO, **d})

    async def _bucle(self):
        """Looks at the screen while someone watches. See the module docstring."""
        cambio = estado = time.monotonic()
        while self.activo and self.vista.espectadores:
            self.vista.despertar.clear()
            t0 = time.monotonic()
            try:
                r = await asyncio.to_thread(self.pantalla.cambio)
                if r:
                    cambio = t0
                await self._repartir(r, t0 - cambio > 0.35)
                if t0 - estado > 1.2:
                    estado = t0
                    await self.contar_estado()
            except asyncio.CancelledError:
                raise
            except Exception as e:
                if not self.activo:
                    break
                self.vista.push({'t': 'err', 'msg': str(e)[:200]})
                await asyncio.sleep(1)
            self.ultimo_uso = time.time()
            recien = t0 - self.vista.interaccion
            cada = 0.03 if recien < 0.35 else 0.08 if min(recien, t0 - cambio) < 1.5 else 0.25
            try:
                await asyncio.wait_for(self.vista.despertar.wait(), max(0.005, cada - (time.monotonic() - t0)))
                # Let the app paint what the input caused; never above ~25 times/s.
                await asyncio.sleep(max(0.012, 0.04 - (time.monotonic() - t0)))
            except asyncio.TimeoutError:
                pass

    async def _repartir(self, r: Optional[tuple], quieta: bool):
        hechos: dict = {}
        for e in list(self.vista.espectadores):
            e.sucio = (0, 0, ANCHO, ALTO) if e.nuevo else VI.unir(e.sucio, r)
            e.nuevo = False
            fino = True
            if not e.sucio and quieta and e.borroso:
                e.sucio, e.borroso = e.borroso, None        # it settled: the same, now sharp
            elif e.sucio:
                x0, y0, x1, y1 = e.sucio
                fino = quieta or (x1 - x0) * (y1 - y0) < ANCHO * ALTO // 4
            if not e.sucio or not e.listo:
                continue
            clave = (e.sucio, fino)
            if clave not in hechos:
                x0, y0, x1, y1 = e.sucio
                hechos[clave] = VI.cabecera(x0, y0, x1 - x0, y1 - y0, ANCHO, ALTO) + await asyncio.to_thread(
                    self.pantalla.jpeg, e.sucio, 85 if fino else 62, fino)
            if not fino:
                e.borroso = VI.unir(e.borroso, e.sucio)
            e.sucio = None
            e.cuadro(hechos[clave])


class Escritorios:
    def __init__(self):
        self.items: dict = {}

    def de(self, aid) -> EscritorioAgente:
        aid = int(aid)
        if aid not in self.items:
            self.items[aid] = EscritorioAgente(aid)
        return self.items[aid]

    @staticmethod
    def disponible() -> bool:
        from plotspace.core import agentes_computadora as C
        return C.parte_activa('computadora') and not faltantes()

    async def para_navegador(self, aid) -> Optional[EscritorioAgente]:
        """The desktop its browser opens in (None = this machine can't: headless)."""
        if not self.disponible():
            return None
        e = self.de(aid)
        await e.asegurar()
        return e


escritorios = Escritorios()


# ─── MCP tools ────────────────────────────────────────────────────────────────

_MOTIVO = {'type': 'string', 'description': 'Por qué lo hacés, en una línea (se muestra si hay que pedir permiso).'}


def _t(nombre, descripcion, props=None, req=None):
    return {'name': nombre, 'description': descripcion,
            'inputSchema': {'type': 'object', 'properties': props or {}, 'required': req or []}}


HERRAMIENTAS = [
    _t('escritorio_ver', 'Mira la pantalla entera de tu computadora (tu navegador y los programas que abriste): una '
       'captura y las ventanas. Para páginas web usá navegador_*, que es más preciso.', {'motivo': _MOTIVO}),
    _t('escritorio_abrir_app', 'Abre un programa en tu computadora: «terminal», «archivos», «navegador» o un comando '
       '(ej. "libreoffice --calc informe.ods"). Corre en tu carpeta.',
       {'comando': {'type': 'string'}, 'motivo': _MOTIVO}, ['comando']),
    _t('escritorio_click', 'Clic en tu pantalla, en coordenadas de la última captura de escritorio_ver.',
       {'x': {'type': 'number'}, 'y': {'type': 'number'},
        'boton': {'type': 'string', 'enum': ['izquierdo', 'derecho', 'medio']},
        'doble': {'type': 'boolean'}, 'motivo': _MOTIVO}, ['x', 'y']),
    _t('escritorio_escribir', 'Escribe texto donde esté el foco en tu pantalla.',
       {'texto': {'type': 'string'}, 'motivo': _MOTIVO}, ['texto']),
    _t('escritorio_tecla', 'Aprieta una tecla o combinación en tu pantalla (enter, ctrl+s, alt+f4…).',
       {'tecla': {'type': 'string'}, 'motivo': _MOTIVO}, ['tecla']),
    _t('escritorio_scroll', 'Scrollea en un punto de tu pantalla.',
       {'x': {'type': 'number'}, 'y': {'type': 'number'},
        'direccion': {'type': 'string', 'enum': ['abajo', 'arriba']}, 'cantidad': {'type': 'integer'},
        'motivo': _MOTIVO}, ['x', 'y']),
]
NOMBRES = {t['name'] for t in HERRAMIENTAS}


def en_terminal(aid) -> bool:
    """What the agent types now would go to a terminal or another program, not to the browser."""
    e = escritorios.items.get(int(aid))
    return bool(e and e.activo and e.ventanas() and not e.en_navegador())


async def llamar(agente: dict, nombre: str, args: dict) -> dict:
    """Runs one `escritorio_*` (the control was already checked by agentes_herramientas)."""
    import base64
    from plotspace.core import agentes_computadora as C
    aid = int(agente['id'])
    e = escritorios.de(aid)
    if nombre == 'escritorio_ver':
        img, texto = await e.ver()
        return {'content': [{'type': 'image', 'data': base64.b64encode(img).decode('ascii'), 'mimeType': 'image/jpeg'},
                            {'type': 'text', 'text': texto}]}
    if nombre == 'escritorio_abrir_app':
        comando = str(args.get('comando') or '').strip()

        async def accion():
            if comando.lower() in APPS:
                await e.abrir(comando.lower())
                return f'Abrí {comando.lower()}. Mirá con {"navegador_ver" if comando.lower() != "terminal" else "escritorio_ver"}.'
            return await e.abrir_comando(comando)
    else:
        def accion():
            return e.accion(nombre.split('_', 1)[1], args)
    r = await C.con_recibo(aid, nombre, args, 'escritorio', e.captura, accion)
    return {'content': [{'type': 'text', 'text': r}]}
