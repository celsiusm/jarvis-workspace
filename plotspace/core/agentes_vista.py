"""The live view of an agent's computer: who has the control and who is watching.

One agent = one computer = ONE `Control` (the browser tools and the desktop tools
share it: taking it stops both) and ONE `Vista` (the open live views). Both sources
— the desktop (`agentes_escritorio`) and the headless browser used where there is no
desktop (`agentes_pc`) — send through it:

  · state as JSON (`poner`): control, tabs, dialogs, which app is in front…
  · image as binary: a 16-byte header (`cabecera`) + a JPEG of the rectangle that
    changed. A viewer acknowledges each one (`{t:'ok'}`) and never has more than
    `EN_VUELO` pending: a slow tab gets fewer frames, never a growing delay.
"""
import asyncio
import os
import struct
import time
from typing import Optional

CONTROL_VUELVE_S = 5 * 60     # the person's control goes back on its own after 5 quiet minutes
# An acting tool waits this long for the person to hand the control back.
ESPERA_CONTROL_S = float(os.environ.get('JARVIS_AGENTES_ESPERA_CONTROL', str(10 * 60)))
EN_VUELO = 2


def cabecera(x: int, y: int, w: int, h: int, ancho: int, alto: int) -> bytes:
    """'J1' · rectangle (x, y, w, h) · full screen size · reserved (little endian)."""
    return struct.pack('<2s7H', b'J1', x, y, w, h, ancho, alto, 0)


def unir(a: Optional[tuple], b: Optional[tuple]) -> Optional[tuple]:
    """The rectangle (x0, y0, x1, y1) that covers both."""
    if not a or not b:
        return a or b
    return min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])


class Espectador:
    """One open live view."""

    def __init__(self):
        self.cola: asyncio.Queue = asyncio.Queue(maxsize=300)
        self.sucio: Optional[tuple] = None      # rectangle it hasn't received yet
        self.borroso: Optional[tuple] = None    # … that went out in low quality
        self.nuevo = True                       # it needs the whole screen
        self._pendientes = 0
        self._ultimo = 0.0

    @property
    def listo(self) -> bool:
        if self._pendientes and time.monotonic() - self._ultimo > 3:
            self._pendientes = 0                # a lost acknowledgement never freezes the view
        return self._pendientes < EN_VUELO

    def cuadro(self, datos: bytes):
        self._pendientes += 1
        self._ultimo = time.monotonic()
        self.poner(datos)

    def recibido(self):
        self._pendientes = max(0, self._pendientes - 1)

    def poner(self, item):
        try:
            self.cola.put_nowait(item)
        except asyncio.QueueFull:
            self.cola.get_nowait()
            self.cola.put_nowait(item)
            self.nuevo = True


class Vista:
    def __init__(self):
        self.espectadores: set = set()
        self.despertar = asyncio.Event()        # new viewer, input or acknowledgement
        self.interaccion = 0.0                  # monotonic of the last input (person or agent)

    def push(self, item: dict):
        for e in list(self.espectadores):
            e.poner(item)

    def toque(self):
        self.interaccion = time.monotonic()
        self.despertar.set()


class Control:
    """Who drives: 'agente' or 'persona'. While the person has it the agent's acting
    tools WAIT (they are never refused); if the person changed something, the agent
    is told to look again instead of acting blind."""

    def __init__(self, vista: Vista):
        self.vista = vista
        self.quien = 'agente'
        self.ts = 0.0
        self.acciones = 0
        self.esperando = False

    def publico(self) -> dict:
        return {'t': 'control', 'quien': self.quien, 'esperando': self.esperando}

    def tomar(self):
        self.quien, self.ts = 'persona', time.time()
        self.vista.push(self.publico())

    def devolver(self):
        self.quien = 'agente'
        self.vista.push(self.publico())

    def de_la_persona(self) -> bool:
        if self.quien == 'persona' and time.time() - self.ts > CONTROL_VUELVE_S:
            self.devolver()
        return self.quien == 'persona'

    async def esperar(self, tope: float = None) -> dict:
        """{sigue: True} if it wasn't handed back in `tope` s; else {sigue: False, cambio}."""
        fin = time.monotonic() + (ESPERA_CONTROL_S if tope is None else tope)
        antes = self.acciones
        self.esperando = True
        self.vista.push(self.publico())
        try:
            while self.de_la_persona():
                if time.monotonic() >= fin:
                    return {'sigue': True}
                await asyncio.sleep(0.2)
        finally:
            self.esperando = False
            self.vista.push(self.publico())
        return {'sigue': False, 'cambio': self.acciones != antes}


_vistas: dict = {}


def de(aid) -> tuple:
    """(vista, control) of an agent's computer."""
    aid = int(aid)
    if aid not in _vistas:
        v = Vista()
        _vistas[aid] = (v, Control(v))
    return _vistas[aid]


def olvidar(aid):
    _vistas.pop(int(aid), None)
