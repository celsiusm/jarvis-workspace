"""The answer while it is being written. Claude Code's MessageDisplay hook hands over every finished line; the hook is
one `cat` that appends it to `data/vivo/<terminal>` ONLY while that file exists, and it exists only while a Chat is
open. Its message ids match nothing in the transcript, so this is one block that goes away when the text arrives."""
import json
import os

from plotspace.core.datadir import ruta_data

TOPE = 2_000_000


def _ruta(terminal_id: int) -> str:
    return os.path.join(ruta_data('vivo'), str(int(terminal_id)))


def limpiar() -> None:
    """At boot nobody has a Chat open: a file left by a crash would grow for ever."""
    try:
        for n in os.listdir(ruta_data('vivo')):
            os.remove(os.path.join(ruta_data('vivo'), n))
    except OSError:
        pass


class Vivo:
    def __init__(self, terminal_id: int):
        self.ruta, self.pos, self.mensaje, self.texto, self.fin = _ruta(terminal_id), 0, None, '', False
        self.dicho, self.cerrado = '', None      # the last text of the transcript, and the message it closed

    def abrir(self) -> None:
        os.makedirs(os.path.dirname(self.ruta), mode=0o700, exist_ok=True)
        os.close(os.open(self.ruta, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600))
        self.pos = 0

    def cerrar(self) -> None:
        try:
            os.remove(self.ruta)
        except OSError:
            pass

    def leer(self) -> bool:
        """Reads what is new. True if the live text changed."""
        try:
            tam = os.path.getsize(self.ruta)
            if tam == self.pos:
                return False
            with open(self.ruta, 'rb') as f:
                f.seek(self.pos)
                datos = f.read()
        except OSError:
            return False
        fin = datos.rfind(b'\n') + 1
        self.pos += fin
        cambio = False
        for l in datos[:fin].splitlines():
            cambio |= self.sumar(l)
        if self.pos > TOPE:
            try:
                os.truncate(self.ruta, 0)          # appends go on from the new end
                self.pos = 0
            except OSError:
                pass
        return cambio

    def sumar(self, linea: bytes) -> bool:
        try:
            d = json.loads(linea)
        except ValueError:
            return False
        if not isinstance(d, dict) or not isinstance(d.get('delta'), str) or d.get('agent_id'):
            return False
        m = d.get('message_id')
        if m == self.cerrado:
            return False
        if m != self.mensaje:
            self.mensaje, self.texto = m, ''
        self.texto = (self.texto + d['delta'])[-200_000:]
        self.fin = bool(d.get('final'))
        if self.dicho.startswith(_seguido(self.texto)):    # its last lines can come after the whole text did
            if self.fin:
                self.cerrado = m
                self.borrar()
            return False
        return True

    def llego(self, md: str) -> bool:
        """A text of the transcript arrived. True if it is the one that was being shown live, which goes away."""
        self.dicho = _seguido(md)
        a = _seguido(self.texto)
        if not a or not (self.dicho.startswith(a) or a.startswith(self.dicho)):
            return False
        self.cerrado = self.mensaje
        return self.borrar()

    def borrar(self) -> bool:
        habia = bool(self.texto)
        self.texto, self.mensaje, self.fin = '', None, False
        return habia


def _seguido(t) -> str:
    return ''.join((t or '').split())
