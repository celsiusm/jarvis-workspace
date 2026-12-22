"""Follows a transcript that grows: only the new bytes are read, only whole lines are parsed.

A transcript can weigh 100 MB (screenshots inside), so a conversation opens with its last turns and goes back
page by page. A page always starts at a message from the person: a step is never cut from its result."""
import json
import os

from plotspace.core.conversacion.lectores import LECTORES

VENTANA = 1_000_000            # first try, from the end
VENTANA_MAX = 16_000_000       # a turn can carry several screenshots
TURNOS = 6                     # messages from the person per page, when they fit


def _objeto(linea: bytes):
    try:
        o = json.loads(linea)
    except ValueError:
        return None
    return o if isinstance(o, dict) else None


def _pasar(lector, linea: bytes, pos: int) -> list:
    o = _objeto(linea)
    if o is None:
        return []
    try:
        return lector.fila(o, [pos, len(linea)])
    except (AttributeError, KeyError, TypeError, IndexError, ValueError):
        return []              # one row of a shape we don't know never stops the conversation


def _lineas(datos: bytes, base: int):
    p = base
    for l in datos.splitlines(keepends=True):
        yield p, l
        p += len(l)


def _tramo(f, hasta: int, ventana: int):
    """(start, bytes) of the last `ventana` bytes before `hasta`, from the start of a line."""
    ini = max(0, hasta - ventana)
    if ini:
        f.seek(ini - 1)
        ini = ini - 1 + len(f.readline())
    f.seek(ini)
    return ini, f.read(max(0, hasta - ini))


def _corte(cli: str, ini: int, datos: bytes, turnos: int):
    """(where to start so the page opens with a message from the person, how many it holds)."""
    lector, prompts = LECTORES[cli](), []
    for p, l in _lineas(datos, ini):
        for op in _pasar(lector, l, p):
            it = op.get('item') or {}
            if op['op'] == 'poner' and it.get('tipo') == 'persona' and it.get('entrega') != 'en_cola':
                prompts.append(p)
                break
    if not prompts:
        return None, 0
    # A queued message that was read mid-turn is not a turn: its `poner` hangs from the same row, harmless.
    return prompts[max(0, len(prompts) - turnos)], len(prompts)


def buscar_pagina(f, cli: str, hasta: int, turnos: int = TURNOS):
    """(start, bytes) of the page that ends at `hasta`."""
    ventana = VENTANA
    while True:
        ini, datos = _tramo(f, hasta, ventana)
        corte, n = _corte(cli, ini, datos, turnos)
        if ini == 0 and n < turnos:
            return 0, datos                       # the whole beginning fits
        if n >= turnos or ventana >= VENTANA_MAX:
            if corte is None:
                return ini, datos
            return corte, datos[corte - ini:]
        ventana *= 4


def pagina(ruta: str, cli: str, hasta: int, turnos: int = TURNOS) -> dict:
    """The turns before byte `hasta` → {items, antes}. `antes` = where it starts (0 = nothing earlier)."""
    with open(ruta, 'rb') as f:
        tam = os.fstat(f.fileno()).st_size
        ini, datos = buscar_pagina(f, cli, min(max(0, hasta), tam), turnos)
    lector = LECTORES[cli]()
    for p, l in _lineas(datos, ini):
        _pasar(lector, l, p)
    for it in lector.items.values():
        if it.get('estado') == 'corriendo':       # nothing of the past is still running
            it['estado'] = 'interrumpido'
    return {'items': list(lector.items.values()), 'antes': ini}


def fila_en(ruta: str, pos: int, largo: int, tope: int = 8_000_000):
    """The transcript row a step points to with `ref`, or None. The numbers come from the browser: they only
    count if they are exactly one whole line of THIS file."""
    if pos < 0 or not 0 < largo <= tope:
        return None
    with open(ruta, 'rb') as f:
        if pos:
            f.seek(pos - 1)
            if f.read(1) != b'\n':
                return None
        l = f.read(largo)
    if len(l) != largo or l.find(b'\n') not in (-1, largo - 1):
        return None
    return _objeto(l)


class Seguidor:
    """One transcript of one CLI. `leer()` → (ops, reinicio): what is new since the last call, and whether the
    file is another one now (replaced, or shorter), in which case the ops are the whole page again."""

    def __init__(self, ruta: str, cli: str, turnos: int = TURNOS):
        self.ruta, self.cli, self.turnos = ruta, cli, turnos
        self.inodo = None
        self._cero()

    def _cero(self):
        self.lector, self.pos, self.desde = LECTORES[self.cli](), None, 0

    @property
    def items(self) -> list:
        return list(self.lector.items.values())

    def leer(self):
        try:
            st = os.stat(self.ruta)
        except OSError:
            return [], False
        reinicio = self.inodo is not None and (st.st_ino != self.inodo or st.st_size < (self.pos or 0))
        if reinicio:
            self._cero()
        self.inodo = st.st_ino
        if self.pos == st.st_size:
            return [], reinicio
        with open(self.ruta, 'rb') as f:
            if self.pos is None:
                f.seek(0, os.SEEK_END)
                self.pos, datos = buscar_pagina(f, self.cli, f.tell(), self.turnos)
                self.desde = self.pos
            else:
                f.seek(self.pos)
                datos = f.read()
        fin = datos.rfind(b'\n') + 1              # a half-written line waits for the next call
        ops = []
        for p, l in _lineas(datos[:fin], self.pos):
            ops += _pasar(self.lector, l, p)
        self.pos += fin
        return ops, reinicio
