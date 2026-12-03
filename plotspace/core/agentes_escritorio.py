"""JARVIS — «Escritorio propio» de cada Agente (fase B: un escritorio virtual).

Como el *agent display* de nightly-labs/openbot: cada agente tiene una pantalla
APARTE (Xvfb `:<100+id>`, 1280×800, con openbox si está) donde abre programas
con ventanas — LibreOffice, una herramienta de escritorio, un Chromium con su
interfaz — sin tocar nunca la pantalla de la persona. Se prende cuando hace
falta y se apaga sola tras 15 min sin uso ni espectadores (como el navegador).

Herramientas (`HERRAMIENTAS`, vía el puente MCP): escritorio_ver · _click ·
_escribir · _tecla · _scroll · _abrir_app{comando}. Reusan las capas puras de
agentes_pc (`escalar`, `a_real`, `teclas_xdotool`) con `DISPLAY=:N`.

Vista en vivo: frames de `import -window root` a ~3 fps SÓLO mientras alguien
mira, por el WS existente `/ws/bots/{id}/pantalla?fuente=escritorio` (cada
frame lleva `fuente`). «Tomar el control» reenvía mouse y teclado con xdotool
a ese display; mientras la persona lo tiene, las acciones del agente esperan.

Sin Xvfb / xdotool / ImageMagick no se ofrece nada (el diagnóstico dice el
`apt install` exacto). Las capas puras (`argv_*`, `keysym_de`) se testean sin X.
"""
import asyncio
import base64
import hashlib
import os
import shutil
import signal
import subprocess
import time
from typing import Optional

from plotspace.core import agentes_pc as PC
from plotspace.core.agentes_pc import CALIDAD, MAX_ANCHO_PANTALLA, a_real, escalar, teclas_xdotool
from plotspace.core.datadir import ruta_data

ANCHO, ALTO = 1280, 800
BASE_DISPLAY = 100
OCIOSO_S = 15 * 60
FPS = 3
REQUERIDOS = ('Xvfb', 'xdotool', 'import')
APT = 'sudo apt install xvfb openbox x11-utils xdotool imagemagick'
_ENV_FUERA = ('ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT',
              'JARVIS_AGENTE_TOKEN')


# ─── Puras ────────────────────────────────────────────────────────────────────

def display_de(aid) -> int:
    return BASE_DISPLAY + int(aid)


def faltantes(which=shutil.which) -> list:
    return [b for b in REQUERIDOS if not which(b)]


def argv_xvfb(n: int, ancho: int = ANCHO, alto: int = ALTO) -> list:
    return ['Xvfb', f':{int(n)}', '-screen', '0', f'{int(ancho)}x{int(alto)}x24',
            '-nolisten', 'tcp', '-noreset', '-br']


def argv_captura(ws: int, hs: int, calidad: int = CALIDAD) -> list:
    return ['import', '-window', 'root', '-resize', f'{int(ws)}x{int(hs)}!', '-quality', str(int(calidad)), 'jpeg:-']


_BOTON = {'izquierdo': '1', 'left': '1', 'medio': '2', 'middle': '2', 'derecho': '3', 'right': '3'}


def argv_click(x: int, y: int, boton: str = 'izquierdo', doble: bool = False) -> list:
    n = _BOTON.get(str(boton or 'izquierdo').lower(), '1')
    return ['xdotool', 'mousemove', str(int(x)), str(int(y)), 'click',
            *(['--repeat', '2', '--delay', '80'] if doble else []), n]


def argv_escribir(texto: str) -> list:
    return ['xdotool', 'type', '--delay', '12', '--', str(texto or '')]


def argv_tecla(combo: str) -> list:
    return ['xdotool', 'key', '--clearmodifiers', teclas_xdotool(combo)]


def argv_scroll(x: int, y: int, direccion: str = 'abajo', cantidad: int = 3) -> list:
    n = max(1, min(int(cantidad or 3), 20))
    return ['xdotool', 'mousemove', str(int(x)), str(int(y)), 'click', '--repeat', str(n),
            '4' if str(direccion) == 'arriba' else '5']


# KeyboardEvent.key del navegador de la persona → keysym de X (None = ignorar).
_KEYSYM = {'Enter': 'Return', 'Backspace': 'BackSpace', 'Tab': 'Tab', 'Escape': 'Escape',
           'Delete': 'Delete', 'Insert': 'Insert', 'ArrowUp': 'Up', 'ArrowDown': 'Down',
           'ArrowLeft': 'Left', 'ArrowRight': 'Right', 'Home': 'Home', 'End': 'End',
           'PageUp': 'Prior', 'PageDown': 'Next', ' ': 'space', 'ContextMenu': 'Menu'}
_SOLO_MOD = {'Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'NumLock', 'OS', 'Dead', 'Unidentified'}
# Bits de modificadores como los manda la vista en vivo (los de CDP): Alt=1 Ctrl=2 Meta=4 Shift=8.
_MODS = ((2, 'ctrl'), (1, 'alt'), (4, 'super'), (8, 'shift'))


def keysym_de(key: str) -> Optional[str]:
    k = str(key or '')
    if not k or k in _SOLO_MOD:
        return None
    if k in _KEYSYM:
        return _KEYSYM[k]
    if len(k) >= 2 and k[0] == 'F' and k[1:].isdigit() and 1 <= int(k[1:]) <= 24:
        return k
    if len(k) == 1:
        return k
    return None


def argv_tecla_persona(key: str, mods: int = 0) -> Optional[list]:
    """Una tecla de la persona (keydown) → argv de xdotool. Un carácter sin
    Ctrl/Alt/Meta se TIPEA (vale para tildes, ñ, signos); lo demás va como
    combinación."""
    ks = keysym_de(key)
    if ks is None:
        return None
    mods = int(mods or 0)
    if len(str(key)) == 1 and not mods & (1 | 2 | 4):
        return ['xdotool', 'type', '--', str(key)]
    pre = [nombre for bit, nombre in _MODS if mods & bit and not (nombre == 'shift' and len(str(key)) == 1)]
    return ['xdotool', 'key', '--clearmodifiers', '+'.join(pre + [ks])]


def argv_mouse_persona(a: str, x, y, b: str = 'left') -> Optional[list]:
    n = {'left': '1', 'middle': '2', 'right': '3'}.get(str(b or 'left'), '1')
    xs, ys = str(int(float(x or 0))), str(int(float(y or 0)))
    if a == 'move':
        return ['xdotool', 'mousemove', xs, ys]
    if a == 'down':
        return ['xdotool', 'mousemove', xs, ys, 'mousedown', n]
    if a == 'up':
        return ['xdotool', 'mousemove', xs, ys, 'mouseup', n]
    return None


def argv_rueda_persona(x, y, dx, dy) -> Optional[list]:
    dx, dy = float(dx or 0), float(dy or 0)
    if abs(dy) >= abs(dx):
        if not dy:
            return None
        boton, mag = ('5' if dy > 0 else '4'), abs(dy)
    else:
        boton, mag = ('7' if dx > 0 else '6'), abs(dx)
    n = max(1, min(10, int(round(mag / 100)) or 1))
    return ['xdotool', 'mousemove', str(int(float(x or 0))), str(int(float(y or 0))),
            'click', '--repeat', str(n), boton]


def texto_ventanas(ventanas: list) -> str:
    if not ventanas:
        return 'No hay ventanas abiertas (abrí un programa con escritorio_abrir_app).'
    return 'Ventanas abiertas:\n' + '\n'.join(f'- «{v}»' for v in ventanas)


# ─── Impuras ──────────────────────────────────────────────────────────────────

def _vivo(pid: int) -> bool:
    try:
        os.kill(int(pid), 0)
        return True
    except (OSError, ValueError):
        return False


def _cmdline(pid: int) -> str:
    try:
        with open(f'/proc/{int(pid)}/cmdline', 'rb') as f:
            return f.read().replace(b'\0', b' ').decode('utf-8', 'replace')
    except OSError:
        return ''


def _pid_lock(n: int) -> Optional[int]:
    try:
        with open(f'/tmp/.X{int(n)}-lock') as f:
            return int(f.read().strip() or 0) or None
    except (OSError, ValueError):
        return None


class EscritorioAgente:
    def __init__(self, aid: int):
        self.aid = int(aid)
        self.n = display_de(aid)
        self.xvfb = None
        self.wm = None
        self.pid_adoptado: Optional[int] = None
        self.apps: list = []
        self.lock = asyncio.Lock()
        self.ultimo_uso = time.time()
        self.espectadores: set = set()
        self.control = 'agente'
        self.control_ts = 0.0
        self.acciones_persona = 0
        self.esperando_control = False
        self.geo = {'k': 1.0, 'x0': 0, 'y0': 0}
        self.ancho, self.alto = ANCHO, ALTO
        self._frames = None
        self._ultimo_mov = 0.0

    @property
    def display(self) -> str:
        return f':{self.n}'

    @property
    def activo(self) -> bool:
        if self.xvfb is not None and self.xvfb.poll() is None:
            return True
        return bool(self.pid_adoptado and _vivo(self.pid_adoptado))

    def env(self) -> dict:
        e = {k: v for k, v in os.environ.items() if k not in _ENV_FUERA}
        e['DISPLAY'] = self.display
        e.pop('WAYLAND_DISPLAY', None)
        return e

    # ── arrancar / parar ──
    async def asegurar(self):
        self.ultimo_uso = time.time()
        if self.activo:
            return
        async with self.lock:
            if self.activo:
                return
            await asyncio.to_thread(self._iniciar)
            self._push({'t': 'estado', 'activo': True, 'display': self.display})

    def _iniciar(self):
        falta = faltantes()
        if falta:
            raise RuntimeError(f'Para el escritorio virtual falta instalar {", ".join(falta)}: {APT}')
        pid = _pid_lock(self.n)
        if pid and _vivo(pid):
            # Un Xvfb de un Jarvis anterior (re-exec de «Actualizar»): se adopta.
            if 'Xvfb' in _cmdline(pid):
                self.pid_adoptado = pid
                return
            raise RuntimeError(f'El display {self.display} ya lo usa otro programa.')
        self.xvfb = subprocess.Popen(argv_xvfb(self.n, self.ancho, self.alto), stdout=subprocess.DEVNULL,
                                     stderr=subprocess.DEVNULL, start_new_session=True)
        sock = f'/tmp/.X11-unix/X{self.n}'
        for _ in range(120):
            if os.path.exists(sock):
                break
            if self.xvfb.poll() is not None:
                raise RuntimeError('Xvfb no arrancó.')
            time.sleep(0.05)
        else:
            raise RuntimeError('Xvfb tardó demasiado en arrancar.')
        time.sleep(0.15)
        if shutil.which('openbox'):
            try:
                self.wm = subprocess.Popen(['openbox'], env=self.env(), stdout=subprocess.DEVNULL,
                                           stderr=subprocess.DEVNULL, start_new_session=True)
            except OSError:
                self.wm = None

    async def detener(self):
        await asyncio.to_thread(self._detener)
        self._push({'t': 'estado', 'activo': False, 'display': self.display})

    def _detener(self):
        for p in list(self.apps) + [self.wm, self.xvfb]:
            if p is not None and p.poll() is None:
                try:
                    os.killpg(p.pid, signal.SIGTERM)
                except OSError:
                    try:
                        p.terminate()
                    except OSError:
                        pass
        for p in list(self.apps) + [self.wm, self.xvfb]:
            if p is not None:
                try:
                    p.wait(timeout=3)
                except Exception:
                    try:
                        p.kill()
                    except OSError:
                        pass
        if self.pid_adoptado and _vivo(self.pid_adoptado):
            try:
                os.kill(self.pid_adoptado, signal.SIGTERM)
            except OSError:
                pass
        self.apps, self.wm, self.xvfb, self.pid_adoptado = [], None, None, None

    # ── E/S con X ──
    def _run(self, argv: list, timeout: float = 20, binario: bool = False):
        r = subprocess.run(argv, env=self.env(), capture_output=True, timeout=timeout, text=not binario)
        if r.returncode != 0:
            err = r.stderr if not binario else r.stderr.decode('utf-8', 'replace')
            raise RuntimeError((err or 'falló').strip()[:300])
        return r.stdout

    def _capturar(self, maximo: int = MAX_ANCHO_PANTALLA, calidad: int = CALIDAD) -> tuple:
        k, ws, hs = escalar(self.ancho, self.alto, maximo)
        jpg = self._run(argv_captura(ws, hs, calidad), binario=True)
        self.geo = {'k': k, 'x0': 0, 'y0': 0}
        return base64.b64encode(jpg).decode('ascii'), ws, hs

    async def capturar(self) -> tuple:
        await self.asegurar()
        return await asyncio.to_thread(self._capturar)

    async def captura(self) -> Optional[str]:
        """Para los recibos (None si el escritorio no está prendido)."""
        if not self.activo:
            return None
        try:
            img, _, _ = await asyncio.to_thread(self._capturar, MAX_ANCHO_PANTALLA, 50)
            return img
        except Exception:
            return None

    def _ventanas(self) -> list:
        try:
            ids = self._run(['xdotool', 'search', '--onlyvisible', '--name', '.'], timeout=5).split()
        except Exception:
            return []
        nombres = []
        for wid in ids[:30]:
            try:
                n = self._run(['xdotool', 'getwindowname', wid], timeout=3).strip()
            except Exception:
                continue
            if n and n not in nombres and n.lower() != 'openbox':
                nombres.append(n[:120])
        return nombres[:15]

    async def ver(self) -> tuple:
        img, w, h = await self.capturar()
        ventanas = await asyncio.to_thread(self._ventanas)
        return img, (f'Tu escritorio virtual ({self.display}), captura de {w}×{h}: usá estas coordenadas.\n'
                     + texto_ventanas(ventanas))

    async def accion(self, tipo: str, args: dict) -> str:
        await self.asegurar()
        self.ultimo_uso = time.time()
        return await asyncio.to_thread(self._accion, tipo, args or {})

    def _accion(self, tipo: str, a: dict) -> str:
        if tipo in ('click', 'scroll'):
            x, y = a_real(a.get('x', 0), a.get('y', 0), self.geo)
        if tipo == 'click':
            self._run(argv_click(x, y, a.get('boton') or 'izquierdo', bool(a.get('doble'))))
            time.sleep(0.25)
            return f'Clic en ({a.get("x")}, {a.get("y")}) de tu escritorio.'
        if tipo == 'escribir':
            texto = str(a.get('texto') or '')
            self._run(argv_escribir(texto), timeout=60)
            return f'Escribí {len(texto)} caracteres en tu escritorio.'
        if tipo == 'tecla':
            combo = str(a.get('tecla') or '')
            self._run(argv_tecla(combo))
            time.sleep(0.2)
            return f'Tecla {combo}.'
        if tipo == 'scroll':
            self._run(argv_scroll(x, y, str(a.get('direccion') or 'abajo'), a.get('cantidad') or 3))
            return 'Scroll hecho.'
        raise ValueError(f'acción desconocida: {tipo}')

    async def abrir_app(self, comando: str, cwd: str = None) -> str:
        comando = str(comando or '').strip()
        if not comando:
            raise RuntimeError('Falta el comando del programa.')
        await self.asegurar()
        self.ultimo_uso = time.time()
        log = ruta_data('agentes', str(self.aid), 'escritorio.log')
        os.makedirs(os.path.dirname(log), exist_ok=True)
        cwd = cwd if cwd and os.path.isdir(cwd) else None

        def lanzar():
            with open(log, 'ab') as salida:
                return subprocess.Popen(['bash', '-lc', comando], cwd=cwd, env=self.env(), stdin=subprocess.DEVNULL,
                                        stdout=salida, stderr=subprocess.STDOUT, start_new_session=True)
        p = await asyncio.to_thread(lanzar)
        self.apps = [x for x in self.apps if x.poll() is None] + [p]
        await asyncio.sleep(1.5)
        if p.poll() not in (None, 0):
            try:
                with open(log, 'rb') as f:
                    f.seek(max(0, os.path.getsize(log) - 600))
                    cola = f.read().decode('utf-8', 'replace').strip()
            except OSError:
                cola = ''
            raise RuntimeError(f'«{comando}» terminó con código {p.returncode}. {cola[-400:]}')
        return (f'Abrí «{comando}» en tu escritorio virtual (pid {p.pid}). Mirá con escritorio_ver: '
                'las ventanas pueden tardar unos segundos en aparecer.')

    # ── control de la persona ──
    def _push(self, item: dict):
        for q in list(self.espectadores):
            try:
                q.put_nowait(item)
            except asyncio.QueueFull:
                try:
                    q.get_nowait()
                    q.put_nowait(item)
                except Exception:
                    pass

    def estado_control(self) -> dict:
        return {'t': 'control', 'quien': self.control, 'esperando': self.esperando_control}

    def tomar(self):
        self.control, self.control_ts = 'persona', time.time()
        self._push(self.estado_control())

    def devolver(self):
        self.control = 'agente'
        self._push(self.estado_control())

    def persona_tiene_control(self) -> bool:
        if self.control == 'persona' and time.time() - self.control_ts > PC.CONTROL_VUELVE_S:
            self.devolver()
        return self.control == 'persona'

    async def esperar_control(self, tope: float = None) -> dict:
        tope = PC.ESPERA_CONTROL_S if tope is None else tope
        antes = self.acciones_persona
        fin = time.monotonic() + tope
        self.esperando_control = True
        self._push(self.estado_control())
        try:
            while self.persona_tiene_control():
                if time.monotonic() >= fin:
                    return {'sigue': True}
                await asyncio.sleep(0.25)
        finally:
            self.esperando_control = False
            self._push(self.estado_control())
        return {'sigue': False, 'cambio': self.acciones_persona != antes}

    async def input_persona(self, msg: dict):
        if self.control != 'persona' or not self.activo:
            return
        self.control_ts = time.time()
        self.ultimo_uso = time.time()
        t, a = msg.get('t'), msg.get('a')
        argv = None
        if t == 'mouse':
            if a == 'move':
                ahora = time.monotonic()
                if ahora - self._ultimo_mov < 0.04:          # ~25 movimientos/s alcanzan
                    return
                self._ultimo_mov = ahora
            else:
                self.acciones_persona += 1
            argv = argv_mouse_persona(a, msg.get('x'), msg.get('y'), msg.get('b') or 'left')
        elif t == 'wheel':
            self.acciones_persona += 1
            argv = argv_rueda_persona(msg.get('x'), msg.get('y'), msg.get('dx'), msg.get('dy'))
        elif t == 'key' and a != 'up':
            self.acciones_persona += 1
            argv = argv_tecla_persona(msg.get('key'), msg.get('mods') or 0)
        if not argv:
            return
        try:
            await asyncio.to_thread(self._run, argv, 10)
        except Exception as e:
            self._push({'t': 'err', 'msg': str(e)[:200]})

    # ── vista en vivo ──
    async def mirar(self, cola: asyncio.Queue):
        self.espectadores.add(cola)
        await self.asegurar()
        self._push(self.estado_control())
        self._push({'t': 'estado', 'activo': True, 'display': self.display, 'ancho': self.ancho, 'alto': self.alto})
        if self._frames is None or self._frames.done():
            self._frames = asyncio.create_task(self._bucle_frames())

    async def dejar_de_mirar(self, cola):
        self.espectadores.discard(cola)

    async def _bucle_frames(self):
        ultimo = None
        while self.espectadores and self.activo:
            t0 = time.monotonic()
            try:
                img, w, h = await asyncio.to_thread(self._capturar, MAX_ANCHO_PANTALLA, 55)
                huella = hashlib.sha1(img.encode('ascii')).digest()
                if huella != ultimo:
                    ultimo = huella
                    self._push({'t': 'frame', 'fuente': 'escritorio', 'data': img, 'w': w, 'h': h})
                self.ultimo_uso = time.time()
            except Exception as e:
                self._push({'t': 'err', 'msg': str(e)[:200]})
                await asyncio.sleep(1)
            await asyncio.sleep(max(0.05, 1 / FPS - (time.monotonic() - t0)))


class Escritorios:
    def __init__(self):
        self.items: dict = {}
        self._janitor = None

    def de(self, aid) -> EscritorioAgente:
        aid = int(aid)
        if aid not in self.items:
            self.items[aid] = EscritorioAgente(aid)
        if self._janitor is None or self._janitor.done():
            try:
                self._janitor = asyncio.get_running_loop().create_task(self._limpiar())
            except RuntimeError:
                pass
        return self.items[aid]

    def estado(self, aid) -> dict:
        from plotspace.core import agentes_computadora as C
        falta = faltantes()
        e = self.items.get(int(aid))
        return {'parte': C.parte_activa('escritorio'), 'disponible': not falta, 'faltan': falta,
                'instalar': APT if falta else None, 'activo': bool(e and e.activo),
                'display': f':{display_de(aid)}', 'ancho': ANCHO, 'alto': ALTO,
                'control': e.control if e else 'agente', 'esperando_control': bool(e and e.esperando_control),
                'apps': len([p for p in (e.apps if e else []) if p.poll() is None])}

    async def _limpiar(self):
        while any(e.activo for e in self.items.values()):
            await asyncio.sleep(60)
            for e in list(self.items.values()):
                if e.activo and not e.espectadores and time.time() - e.ultimo_uso > OCIOSO_S:
                    await e.detener()

    async def cerrar_todo(self):
        for e in list(self.items.values()):
            if e.activo:
                await e.detener()

    async def olvidar(self, aid):
        e = self.items.pop(int(aid), None)
        if e and e.activo:
            await e.detener()


escritorios = Escritorios()


# ─── Herramientas MCP ─────────────────────────────────────────────────────────

_MOTIVO = {'type': 'string', 'description': 'Por qué lo hacés, en una línea (se muestra si hay que pedir permiso).'}


def _t(nombre, descripcion, props=None, req=None):
    return {'name': nombre, 'description': descripcion,
            'inputSchema': {'type': 'object', 'properties': props or {}, 'required': req or []}}


HERRAMIENTAS = [
    _t('escritorio_ver', 'Mira TU escritorio virtual (una pantalla aparte: no es la de la persona). Devuelve una '
       'captura y las ventanas abiertas; las coordenadas de las otras herramientas escritorio_* son las de ESTA '
       'captura.', {'motivo': _MOTIVO}),
    _t('escritorio_abrir_app', 'Abre un programa con ventanas en tu escritorio virtual (ej. "libreoffice --calc '
       'informe.ods", "xterm", "chromium https://…"). Corre en tu carpeta.',
       {'comando': {'type': 'string'}, 'motivo': _MOTIVO}, ['comando']),
    _t('escritorio_click', 'Clic en tu escritorio virtual, en coordenadas de la última captura.',
       {'x': {'type': 'number'}, 'y': {'type': 'number'},
        'boton': {'type': 'string', 'enum': ['izquierdo', 'derecho', 'medio']},
        'doble': {'type': 'boolean'}, 'motivo': _MOTIVO}, ['x', 'y']),
    _t('escritorio_escribir', 'Escribe texto donde esté el foco en tu escritorio virtual.',
       {'texto': {'type': 'string'}, 'motivo': _MOTIVO}, ['texto']),
    _t('escritorio_tecla', 'Aprieta una tecla o combinación en tu escritorio virtual (enter, ctrl+s, alt+f4…).',
       {'tecla': {'type': 'string'}, 'motivo': _MOTIVO}, ['tecla']),
    _t('escritorio_scroll', 'Scrollea en un punto de tu escritorio virtual.',
       {'x': {'type': 'number'}, 'y': {'type': 'number'},
        'direccion': {'type': 'string', 'enum': ['abajo', 'arriba']}, 'cantidad': {'type': 'integer'},
        'motivo': _MOTIVO}, ['x', 'y']),
]
NOMBRES = {t['name'] for t in HERRAMIENTAS}


def _texto(t: str, error: bool = False) -> dict:
    r = {'content': [{'type': 'text', 'text': t}]}
    if error:
        r['isError'] = True
    return r


async def llamar(agente: dict, nombre: str, args: dict) -> dict:
    from plotspace.core import agentes_computadora as C
    aid = int(agente['id'])
    e = escritorios.de(aid)
    if nombre != 'escritorio_ver' and e.persona_tiene_control():
        from plotspace.core import agentes as A
        await A.motor.espera_control(aid, 'escritorio', True)
        try:
            r = await e.esperar_control()
        finally:
            await A.motor.espera_control(aid, 'escritorio', False, quien=e.control)
        if r['sigue']:
            return _texto('La persona tiene el control de tu escritorio virtual y no te lo devolvió. Probá más '
                          'tarde o preguntale.', True)
        if r['cambio']:
            return _texto('La persona usó tu escritorio virtual mientras lo tenía. No hice nada: mirá con '
                          'escritorio_ver y seguí desde ahí.')
    if nombre == 'escritorio_ver':
        img, texto = await e.ver()
        return {'content': [{'type': 'image', 'data': img, 'mimeType': 'image/jpeg'},
                            {'type': 'text', 'text': texto}]}
    if nombre == 'escritorio_abrir_app':
        r = await C.con_recibo(aid, nombre, args, 'escritorio', e.captura,
                               lambda: e.abrir_app(args.get('comando'), agente.get('directorio')))
        return _texto(r)
    if nombre in NOMBRES:
        tipo = nombre.split('_', 1)[1]
        r = await C.con_recibo(aid, nombre, args, 'escritorio', e.captura, lambda: e.accion(tipo, args))
        return _texto(r)
    return _texto(f'Herramienta desconocida: {nombre}', True)


# ─── Vista en vivo (WS) de las fuentes que no son el navegador ────────────────

async def servir_ws(websocket, aid: int, fuente: str, agente: dict):
    """`/ws/bots/{id}/pantalla?fuente=escritorio|pantalla` (el router ya
    validó auth y que el agente existe). escritorio = su Xvfb (con «Tomar el
    control»); pantalla = la de la persona, sólo mirar (~1 fps)."""
    await websocket.accept()
    cola: asyncio.Queue = asyncio.Queue(maxsize=4)
    fin = asyncio.Event()
    if fuente == 'escritorio':
        from plotspace.core import agentes_computadora as C
        if not C.parte_activa('escritorio'):
            await websocket.send_json({'t': 'err', 'msg': 'El escritorio virtual está apagado en «Esta computadora».'})
            await websocket.close()
            return
        e = escritorios.de(aid)
        try:
            await e.mirar(cola)
        except Exception as ex:
            await websocket.send_json({'t': 'err', 'msg': f'no se pudo prender el escritorio: {ex}'})
            await websocket.close()
            return

        async def entrada(msg):
            if msg.get('t') == 'tomar':
                e.tomar()
            elif msg.get('t') == 'devolver':
                e.devolver()
            else:
                await e.input_persona(msg)
        salir = e.dejar_de_mirar
    elif fuente == 'pantalla':
        from plotspace.core.agentes_pc import backend_pantalla, computadoras
        if not agente.get('computadora') or not backend_pantalla():
            await websocket.send_json({'t': 'err', 'msg': 'Este agente no usa tu pantalla (o no hay cómo verla).'})
            await websocket.close()
            return

        async def bucle():
            ultimo = None
            while not fin.is_set():
                try:
                    img, w, h = await computadoras.pantalla.capturar()
                    huella = hashlib.sha1(img.encode('ascii')).digest()
                    if huella != ultimo:
                        ultimo = huella
                        try:
                            cola.put_nowait({'t': 'frame', 'fuente': 'pantalla', 'data': img, 'w': w, 'h': h})
                        except asyncio.QueueFull:
                            pass
                except Exception as ex:
                    try:
                        cola.put_nowait({'t': 'err', 'msg': str(ex)[:200]})
                    except asyncio.QueueFull:
                        pass
                    await asyncio.sleep(2)
                await asyncio.sleep(1)
        capturador = asyncio.create_task(bucle())
        cola.put_nowait({'t': 'en_uso', 'por': computadoras.pantalla.en_uso_por()})

        async def entrada(msg):
            return None

        async def salir(_cola):
            capturador.cancel()
    else:
        await websocket.send_json({'t': 'err', 'msg': f'fuente desconocida: {fuente}'})
        await websocket.close()
        return

    async def leer():
        try:
            async for msg in websocket.iter_json():
                if isinstance(msg, dict):
                    await entrada(msg)
        except Exception:
            pass
        finally:
            fin.set()

    lector = asyncio.create_task(leer())
    try:
        while not fin.is_set():
            try:
                item = await asyncio.wait_for(cola.get(), timeout=0.25)
            except asyncio.TimeoutError:
                continue
            await websocket.send_json(item)
    except Exception:
        pass
    finally:
        fin.set()
        lector.cancel()
        await salir(cola)
