"""Bytes ↔ text of a file, without changing what the person did not touch. PURE.

The editor works with plain text and `\\n`. A file may be CRLF, start with a BOM or
be in another encoding: `leer` tells what it is and `escribir` puts the edited text
back in the same format, line by line when the file mixes line endings."""
import codecs
import hashlib
import re
from collections import Counter, namedtuple

Texto = namedtuple('Texto', 'texto codificacion eol motivo')   # motivo '' = it can be edited


class NoEsTexto(ValueError):
    """Writing text over this file would destroy it."""


class CaracterImposible(ValueError):
    """The file's encoding has no way to write this character."""

    def __init__(self, caracter: str, codificacion: str):
        super().__init__(f'{caracter!r} / {codificacion}')
        self.caracter, self.codificacion = caracter, codificacion


def _tabla_1252() -> str:
    """windows-1252 as browsers read it: its 5 empty places are the control
    characters of the same number, so any byte goes and comes back."""
    out = []
    for b in range(256):
        try:
            out.append(bytes([b]).decode('cp1252'))
        except UnicodeDecodeError:
            out.append(chr(b))
    return ''.join(out)


_T1252 = _tabla_1252()
_M1252 = codecs.charmap_build(_T1252)
_BOM = (('utf-8-bom', codecs.BOM_UTF8, 'utf-8'),
        ('utf-16-le', codecs.BOM_UTF16_LE, 'utf-16-le'),
        ('utf-16-be', codecs.BOM_UTF16_BE, 'utf-16-be'))
_CONTROL = re.compile(rb'[\x00-\x06\x0e-\x1a\x1c-\x1f\x7f]')
_FINAL = re.compile(r'\r\n|\r|\n')
_EOL = {'\n': 'lf', '\r\n': 'crlf', '\r': 'cr'}


def version(datos: bytes) -> str:
    """Identifies the content: two reads with the same version are the same bytes."""
    return hashlib.sha256(datos).hexdigest()[:32]


def _decodificar(datos: bytes):
    """(text with its own line endings, encoding, reason not to edit it) or None."""
    if datos.startswith((codecs.BOM_UTF32_LE, codecs.BOM_UTF32_BE)):
        return None
    for nombre, bom, codec in _BOM:
        if datos.startswith(bom):
            try:
                texto = datos[len(bom):].decode(codec)
            except UnicodeDecodeError:
                return None
            return None if '\x00' in texto else (texto, nombre, '')
    if b'\x00' in datos:
        return None
    try:
        return datos.decode('utf-8'), 'utf-8', ''
    except UnicodeDecodeError:
        pass
    if _CONTROL.search(datos):
        return None
    texto = datos.decode('utf-8', 'replace')
    if any(ord(c) > 127 and c != '\ufffd' for c in texto):
        # UTF-8 with broken bytes, or an encoding we can't tell: guessing would mix two.
        return texto, 'desconocida', 'codificacion'
    return codecs.charmap_decode(datos, 'strict', _T1252)[0], 'windows-1252', ''


def leer(datos: bytes):
    """What the editor shows: Texto with `\\n` endings, or None if it isn't text."""
    r = _decodificar(datos)
    if not r:
        return None
    clases = set(_FINAL.findall(r[0]))
    eol = _EOL[clases.pop()] if len(clases) == 1 else 'mixto' if clases else 'lf'
    return Texto(_FINAL.sub('\n', r[0]), r[1], eol, r[2])


def _codificar(texto: str, codificacion: str) -> bytes:
    try:
        if codificacion == 'windows-1252':
            return codecs.charmap_encode(texto, 'strict', _M1252)[0]
        for nombre, bom, codec in _BOM:
            if nombre == codificacion:
                return bom + texto.encode(codec)
        return texto.encode('utf-8')
    except UnicodeEncodeError as e:
        raise CaracterImposible(e.object[e.start], codificacion) from None


def _con_finales(nuevo: str, viejo: str) -> str:
    """`nuevo` (with `\\n`) with the line endings `viejo` had."""
    finales = _FINAL.findall(viejo)
    cuenta = Counter(finales)
    comun = cuenta.most_common(1)[0][0] if cuenta else '\n'
    lineas = nuevo.split('\n')
    if len(cuenta) < 2:
        return comun.join(lineas)
    # Mixed: the lines above and below the edit keep theirs, the edited ones take the
    # most common.
    antes = _FINAL.split(viejo)
    tope = min(len(antes), len(lineas))
    a = 0
    while a < tope and antes[a] == lineas[a]:
        a += 1
    z = 0
    while z < tope - a and antes[-1 - z] == lineas[-1 - z]:
        z += 1
    nuevos = [comun] * (len(lineas) - 1)
    n = min(a, len(nuevos), len(finales))
    nuevos[:n] = finales[:n]
    m = min(z - 1, len(nuevos) - n, len(finales) - n)
    if m > 0:
        nuevos[len(nuevos) - m:] = finales[len(finales) - m:]
    return ''.join(l + f for l, f in zip(lineas, nuevos + ['']))


def escribir(texto: str, original) -> bytes:
    """The bytes to save for `texto`, in the format of `original` (None = new file:
    UTF-8, `\\n`)."""
    texto = _FINAL.sub('\n', texto)
    if original is None:
        return _codificar(texto, 'utf-8')
    r = _decodificar(original)
    if r is None or r[2]:
        raise NoEsTexto(r[2] if r else 'binario')
    return _codificar(_con_finales(texto, r[0]), r[1])
