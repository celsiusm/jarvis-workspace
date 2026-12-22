"""A tiny X11 client (pure Python, stdlib only) for the agents' computers.

Why not xdotool: it forks a process per event (~10 ms each), types accents by
remapping ONE spare key while the app is still reading the previous one (lost or
wrong letters), and cannot paste. Why not libX11 through ctypes: Xlib calls
`exit()` when the display dies — it would take the whole server down.

`X11(n, cookie)` speaks the protocol over `/tmp/.X11-unix/X<n>`:
  · mouse and keyboard through the XTEST extension (`mover`, `boton`, `tecla`,
    `escribir`): every character people type here gets its own key up front
    (`preparar_teclado`), so «ñandú é ¿? @» arrives exactly as written;
  · `pegar(texto)`: owns CLIPBOARD + PRIMARY and presses Shift+Insert, which
    pastes in a browser, in xterm and in GTK/Qt apps alike; `copiado()` reads
    what an app copied;
  · `fondo(rgb)`, `ventanas()`, `activar(id)`, `cerrar(id)` (EWMH, with openbox).

Synchronous and thread-safe: a reader thread dispatches replies and answers
the selection requests of the apps. Call it from `asyncio.to_thread`.
"""
import os
import queue
import re
import socket
import struct
import threading
import time
from typing import Optional

# ─── Keysyms (pure) ───────────────────────────────────────────────────────────
_KS = {'return': 0xff0d, 'enter': 0xff0d, 'backspace': 0xff08, 'tab': 0xff09, 'escape': 0xff1b, 'esc': 0xff1b,
       'delete': 0xffff, 'supr': 0xffff, 'insert': 0xff63, 'home': 0xff50, 'end': 0xff57, 'left': 0xff51,
       'up': 0xff52, 'right': 0xff53, 'down': 0xff54, 'pageup': 0xff55, 'prior': 0xff55, 'pagedown': 0xff56,
       'next': 0xff56, 'space': 0x20, 'menu': 0xff67, 'contextmenu': 0xff67,
       'arrowup': 0xff52, 'arrowdown': 0xff54, 'arrowleft': 0xff51, 'arrowright': 0xff53,
       'arriba': 0xff52, 'abajo': 0xff54, 'izquierda': 0xff51, 'derecha': 0xff53, 'plus': 0x2b}
MODIFICADORES = {'ctrl': 0xffe3, 'control': 0xffe3, 'shift': 0xffe1, 'alt': 0xffe9, 'super': 0xffeb, 'win': 0xffeb,
                 'cmd': 0xffeb, 'meta': 0xffeb}
# Characters that get a key of their own from the start (what a US layout lacks).
EXTRA = 'áéíóúüñÁÉÍÓÚÜÑ¿¡çÇàèìòùâêîôûãõäëïöÀÈÌÒÙÂÊÎÔÛÃÕÄËÏÖßªº°€£«»“”‘’–—…·'
_COMODINES = 6          # spare keys remapped on the fly for anything else (emoji, CJK…)


def keysym(tecla: str) -> Optional[int]:
    """'Enter' → 0xff0d · 'a' → 0x61 · 'ñ' → 0xf1 · 'F5' → 0xffc2 · '€' → unicode keysym."""
    t = str(tecla or '')
    if len(t) == 1:
        c = ord(t)
        if t == '\n':
            return 0xff0d
        if t == '\t':
            return 0xff09
        if 0x20 <= c <= 0x7e or 0xa0 <= c <= 0xff:
            return c
        return 0x01000000 | c if c > 0xff else None
    b = t.lower()
    if b in MODIFICADORES:
        return MODIFICADORES[b]
    if b in _KS:
        return _KS[b]
    m = re.fullmatch(r'f(\d{1,2})', b)
    return 0xffbd + int(m.group(1)) if m and 1 <= int(m.group(1)) <= 24 else None


def combo(texto: str) -> tuple:
    """'ctrl+shift+t' → (['ctrl', 'shift'], 't'). Raises ValueError on an unknown key."""
    s = str(texto or '').strip()
    partes = [p.strip() for p in re.split(r'\+(?!$)', s) if p.strip()]
    if not partes:
        raise ValueError('Tecla vacía.')
    mods = [p.lower() for p in partes[:-1]]
    if any(m not in MODIFICADORES for m in mods) or keysym(partes[-1]) is None:
        raise ValueError(f'Tecla desconocida: {texto}')
    k = partes[-1]
    return mods, k.lower() if mods and len(k) == 1 else k


def xauthority(cookie: bytes, n: int) -> bytes:
    """An Xauthority file with one wildcard entry (any host, display n)."""
    def campo(b):
        return struct.pack('>H', len(b)) + b
    return struct.pack('>H', 0xffff) + campo(b'') + campo(str(int(n)).encode()) + campo(b'MIT-MAGIC-COOKIE-1') + campo(cookie)


def _pad(b: bytes) -> bytes:
    return b + b'\0' * (-len(b) % 4)


class ErrorX(RuntimeError):
    pass


class X11:
    def __init__(self, n: int, cookie: bytes = b'', timeout: float = 5):
        self.n = int(n)
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(timeout)
        self.sock.connect(f'/tmp/.X11-unix/X{self.n}')
        self._esperas: dict = {}
        self._seq = 0
        self._escribe = threading.Lock()
        self._teclado = threading.RLock()       # a key combo is never interleaved with another
        self._ids = 0
        self.vivo = True
        self._texto = b''                       # what our selections serve
        self._servido = threading.Event()       # an app took it
        self._pedido: Optional[queue.Queue] = None
        self._saludo(cookie)
        self.sock.settimeout(None)
        threading.Thread(target=self._leer, name=f'x11-{self.n}', daemon=True).start()
        self._xtest = self._extension('XTEST')
        self._atomos: dict = {}
        self.ventana = self._crear_ventana()
        self._mapa: dict = {}
        self._libres: list = []
        self._rota = 0
        self.preparar_teclado()

    # ── protocol ──
    def _exacto(self, k: int) -> bytes:
        partes, falta = [], k
        while falta:
            b = self.sock.recv(min(falta, 1 << 16))
            if not b:
                raise ErrorX('El escritorio se cerró.')
            partes.append(b)
            falta -= len(b)
        return b''.join(partes)

    def _saludo(self, cookie: bytes):
        nombre = b'MIT-MAGIC-COOKIE-1' if cookie else b''
        self.sock.sendall(struct.pack('<BxHHHHxx', 0x6c, 11, 0, len(nombre), len(cookie)) + _pad(nombre) + _pad(cookie))
        cab = self._exacto(8)
        cuerpo = self._exacto(struct.unpack('<H', cab[6:8])[0] * 4)
        if cab[0] != 1:
            raise ErrorX('El escritorio rechazó la conexión: ' + cuerpo[:cab[1]].decode('latin-1', 'replace'))
        _, self._base, self._mascara, _, lv, _ = struct.unpack('<IIIIHH', cuerpo[:20])
        formatos = cuerpo[21]
        self.kmin, self.kmax = cuerpo[26], cuerpo[27]
        p = 32 + lv + (-lv % 4) + formatos * 8
        self.raiz = struct.unpack('<I', cuerpo[p:p + 4])[0]
        self.ancho, self.alto = struct.unpack('<HH', cuerpo[p + 20:p + 24])

    def _enviar(self, req: bytes, espera: bool = False):
        cola = queue.Queue(1) if espera else None
        with self._escribe:
            if not self.vivo:
                raise ErrorX('El escritorio se cerró.')
            self._seq = (self._seq + 1) & 0xffff
            if cola is not None:
                self._esperas[self._seq] = cola
            try:
                self.sock.sendall(req)
            except OSError as e:
                self.vivo = False
                raise ErrorX('El escritorio se cerró.') from e
        return cola

    def _pedir(self, req: bytes, timeout: float = 5) -> bytes:
        cola = self._enviar(req, espera=True)
        try:
            r = cola.get(timeout=timeout)
        except queue.Empty:
            raise ErrorX('El escritorio no contesta.') from None
        if isinstance(r, Exception):
            raise r
        return r

    def _leer(self):
        try:
            while True:
                b = self._exacto(32)
                tipo = b[0] & 0x7f
                if tipo == 1:
                    largo = struct.unpack('<I', b[4:8])[0]
                    if largo:
                        b += self._exacto(largo * 4)
                    self._entregar(struct.unpack('<H', b[2:4])[0], b)
                elif tipo == 0:
                    self._entregar(struct.unpack('<H', b[2:4])[0], ErrorX(f'X error {b[1]}'))
                elif tipo == 30:
                    self._servir_seleccion(b)
                elif tipo == 31 and self._pedido is not None:
                    self._pedido.put(struct.unpack('<I', b[20:24])[0])
        except (OSError, ErrorX, struct.error):
            pass
        self.vivo = False
        for q in list(self._esperas.values()):
            q.put(ErrorX('El escritorio se cerró.'))

    def _entregar(self, seq: int, valor):
        q = self._esperas.pop(seq, None)
        if q is not None:
            q.put(valor)

    def sincronizar(self):
        """Everything sent so far was processed by the server."""
        self._pedir(struct.pack('<BxH', 43, 1))

    def cerrar_conexion(self):
        self.vivo = False
        try:
            self.sock.close()
        except OSError:
            pass

    def _extension(self, nombre: str) -> int:
        b = nombre.encode()
        r = self._pedir(struct.pack('<BxHHxx', 98, 2 + len(_pad(b)) // 4, len(b)) + _pad(b))
        if not r[8]:
            raise ErrorX(f'Falta la extensión {nombre}.')
        return r[9]

    def atomo(self, nombre: str) -> int:
        if nombre not in self._atomos:
            b = nombre.encode()
            r = self._pedir(struct.pack('<BBHHxx', 16, 0, 2 + len(_pad(b)) // 4, len(b)) + _pad(b))
            self._atomos[nombre] = struct.unpack('<I', r[8:12])[0]
        return self._atomos[nombre]

    def _crear_ventana(self) -> int:
        self._ids += 1
        wid = self._base | (self._ids & self._mascara)
        self._enviar(struct.pack('<BBHIIhhHHHHII', 1, 0, 8, wid, self.raiz, -10, -10, 1, 1, 0, 2, 0, 0))
        return wid

    def _propiedad(self, ventana: int, nombre: str, borrar: bool = False) -> bytes:
        r = self._pedir(struct.pack('<BBHIIIII', 20, int(borrar), 6, ventana, self.atomo(nombre), 0, 0, 1 << 20))
        valor, formato = struct.unpack('<I', r[16:20])[0], r[1]
        return r[32:32 + valor * (formato // 8 or 1)]

    # ── mouse and keyboard ──
    def _fingir(self, tipo: int, detalle: int = 0, x: int = 0, y: int = 0):
        self._enviar(struct.pack('<BBHBBHII8xhh7xB', self._xtest, 2, 9, tipo, detalle, 0, 0, self.raiz, x, y, 0))

    def mover(self, x, y):
        self._fingir(6, 0, max(0, min(int(x), self.ancho - 1)), max(0, min(int(y), self.alto - 1)))

    def boton(self, n: int, abajo: bool):
        self._fingir(4 if abajo else 5, int(n))

    def click(self, x, y, n: int = 1, veces: int = 1, mods=()):
        with self._teclado:
            self._mods(mods, True)
            self.mover(x, y)
            for i in range(max(1, veces)):
                if i:
                    time.sleep(0.06)
                self.boton(n, True)
                self.boton(n, False)
            self._mods(mods, False)
        self.sincronizar()

    def rueda(self, x, y, pasos_y: int = 0, pasos_x: int = 0):
        self.mover(x, y)
        for n, k in ((5 if pasos_y > 0 else 4, abs(pasos_y)), (7 if pasos_x > 0 else 6, abs(pasos_x))):
            for _ in range(min(k, 30)):
                self.boton(n, True)
                self.boton(n, False)

    def preparar_teclado(self):
        cuenta = self.kmax - self.kmin + 1
        r = self._pedir(struct.pack('<BxHBBxx', 101, 2, self.kmin, cuenta))
        por = r[1]
        ks = struct.unpack(f'<{cuenta * por}I', r[32:32 + cuenta * por * 4])
        mapa, libres = {}, []
        for i in range(cuenta):
            fila = ks[i * por:(i + 1) * por]
            # Unused keys, and the multimedia ones (XF86…: nobody presses them here).
            if not any(k and k >> 16 != 0x1008 for k in fila):
                libres.append(self.kmin + i)
                continue
            for nivel in (0, 1):
                if nivel < len(fila) and fila[nivel]:
                    mapa.setdefault(fila[nivel], (self.kmin + i, bool(nivel)))
        self._mapa = mapa
        faltan = [c for c in EXTRA if keysym(c) not in mapa]
        for c, kc in zip(faltan, libres[_COMODINES:]):
            self._asignar(kc, keysym(c))
        self._libres = libres[:_COMODINES]
        self.sincronizar()

    def _asignar(self, kc: int, ks: int):
        self._enviar(struct.pack('<BBHBBxxII', 100, 1, 4, kc, 2, ks, ks))
        for viejo in [k for k, v in self._mapa.items() if v[0] == kc]:
            del self._mapa[viejo]
        self._mapa[ks] = (kc, False)

    def _codigo(self, ks: int) -> Optional[tuple]:
        if ks in self._mapa:
            return self._mapa[ks]
        if not self._libres:
            return None
        kc = self._libres[self._rota % len(self._libres)]
        self._rota += 1
        self._asignar(kc, ks)
        self.sincronizar()
        time.sleep(0.06)                        # apps re-read the keymap before the key arrives
        return self._mapa[ks]

    def _mods(self, mods, abajo: bool):
        for m in mods if abajo else reversed(list(mods)):
            c = self._mapa.get(MODIFICADORES[m])
            if c:
                self._fingir(2 if abajo else 3, c[0])

    def tecla(self, nombre: str, mods=()) -> bool:
        """Press and release one key (`nombre` = a character or a name like Enter)."""
        ks = keysym(nombre)
        with self._teclado:
            c = self._codigo(ks) if ks else None
            if not c:
                return False
            todos = list(mods) + (['shift'] if c[1] and 'shift' not in mods else [])
            self._mods(todos, True)
            self._fingir(2, c[0])
            self._fingir(3, c[0])
            self._mods(todos, False)
        return True

    def escribir(self, texto: str, pausa: float = 0.004):
        for ch in str(texto or '').replace('\r\n', '\n').replace('\r', '\n'):
            self.tecla('Enter' if ch == '\n' else ch)
            if pausa:
                time.sleep(pausa)
        self.sincronizar()

    # ── clipboard ──
    def _servir_seleccion(self, b: bytes):
        ts, _dueno, quien, sel, destino, prop = struct.unpack('<IIIIII', b[4:28])
        prop = prop or destino
        utf8, targets = self._atomos.get('UTF8_STRING'), self._atomos.get('TARGETS')
        tipos = [a for a in (utf8, 31, self._atomos.get('text/plain;charset=utf-8')) if a]
        if destino == targets:
            datos = struct.pack(f'<{len(tipos) + 1}I', targets, *tipos)
            self._cambiar_prop(quien, prop, 4, 32, datos)
        elif destino in tipos:
            datos = self._texto if destino != 31 else self._texto.decode('utf-8', 'replace').encode('latin-1', 'replace')
            self._cambiar_prop(quien, prop, destino, 8, datos)
            self._servido.set()
        else:
            prop = 0
        ev = struct.pack('<BxHIIIII8x', 31, 0, ts, quien, sel, destino, prop)
        self._enviar(struct.pack('<BBHII', 25, 0, 11, quien, 0) + ev)

    def _cambiar_prop(self, ventana, prop, tipo, formato, datos: bytes):
        n = len(datos) // (formato // 8)
        self._enviar(struct.pack('<BBHIIIB3xI', 18, 0, 6 + len(_pad(datos)) // 4, ventana, prop, tipo, formato, n) + _pad(datos))

    def pegar(self, texto: str):
        """Paste where the focus is (Shift+Insert reads CLIPBOARD or PRIMARY: we own both)."""
        self._texto = str(texto or '').encode('utf-8')[:200_000]
        for a in ('UTF8_STRING', 'TARGETS', 'text/plain;charset=utf-8'):
            self.atomo(a)
        for sel in (1, self.atomo('CLIPBOARD')):
            self._enviar(struct.pack('<BxHIII', 22, 4, self.ventana, sel, 0))
        self.sincronizar()
        self._servido.clear()
        self.tecla('Insert', ['shift'])
        if self._servido.wait(0.6):             # what comes next (Enter) goes after the text
            time.sleep(0.03)

    def copiado(self, espera: float = 1.0) -> str:
        """The text an app put in the clipboard ('' if none)."""
        self._pedido = queue.Queue()
        try:
            self._enviar(struct.pack('<BxHIIIII', 24, 6, self.ventana, self.atomo('CLIPBOARD'),
                                     self.atomo('UTF8_STRING'), self.atomo('JARVIS_SEL'), 0))
            prop = self._pedido.get(timeout=espera)
        except queue.Empty:
            return ''
        finally:
            self._pedido = None
        return self._propiedad(self.ventana, 'JARVIS_SEL', borrar=True).decode('utf-8', 'replace') if prop else ''

    # ── windows ──
    def fondo(self, rgb: int):
        self._enviar(struct.pack('<BxHIII', 2, 4, self.raiz, 2, int(rgb)))
        self._enviar(struct.pack('<BBHIhhHH', 61, 0, 4, self.raiz, 0, 0, 0, 0))
        self.sincronizar()

    def _ids_de(self, ventana: int, nombre: str) -> list:
        b = self._propiedad(ventana, nombre)
        return list(struct.unpack(f'<{len(b) // 4}I', b[:len(b) // 4 * 4]))

    def ventanas(self) -> list:
        """[{id, titulo, clase, activa}] of the open windows, oldest first."""
        activa = (self._ids_de(self.raiz, '_NET_ACTIVE_WINDOW') or [0])[0]
        out = []
        for w in self._ids_de(self.raiz, '_NET_CLIENT_LIST')[:40]:
            try:
                t = self._propiedad(w, '_NET_WM_NAME') or self._propiedad(w, 'WM_NAME')
                c = self._propiedad(w, 'WM_CLASS').split(b'\0')
            except ErrorX:
                continue                        # it closed meanwhile
            out.append({'id': w, 'titulo': t.decode('utf-8', 'replace')[:160],
                        'clase': c[0].decode('latin-1', 'replace').lower(), 'activa': w == activa})
        return out

    def _mensaje(self, ventana: int, nombre: str, *datos):
        d = (list(datos) + [0] * 5)[:5]
        ev = struct.pack('<BBHII5I', 33, 32, 0, ventana, self.atomo(nombre), *d)
        self._enviar(struct.pack('<BBHII', 25, 0, 11, self.raiz, 0x180000) + ev)
        self.sincronizar()

    def activar(self, ventana: int):
        self._mensaje(ventana, '_NET_ACTIVE_WINDOW', 2, 0, 0)

    def cerrar(self, ventana: int):
        self._mensaje(ventana, '_NET_CLOSE_WINDOW', 0, 2)


def display_libre(desde: int = 100, hasta: int = 600) -> int:
    """A display number nobody uses. Never the low ones (`-displayfd` picks :0,
    and under WSLg that socket exists without a lock: it would be replaced)."""
    for n in range(desde, hasta):
        if not os.path.exists(f'/tmp/.X11-unix/X{n}') and not os.path.exists(f'/tmp/.X{n}-lock'):
            return n
    raise ErrorX('No hay ningún display libre.')
