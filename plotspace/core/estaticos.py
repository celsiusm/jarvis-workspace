"""Static files: compressed once, cached by the browser for good, never stale.

Three rules:

  · The version is the CONTENT. `workspace.html` is rendered with `?v=<hash of
    the file>` on every `/static/…` URL it mentions, so nobody bumps numbers by
    hand: edit a file, reload, and the browser asks for a new URL.
  · `?v=` equal to the file's current hash → `immutable` for a year (a reload
    asks the server for nothing). Any other URL — no `?v`, an old one, one
    written by hand in a script — → `no-cache` + ETag: a cheap 304, never an
    old file. Asking for an old version while the file changed gets the new
    content under `no-cache`, so a race can't pin the wrong bytes.
  · Text is gzipped once per content and kept in memory. A request whose `?v`
    matches is answered from memory: no disk, no thread, no CPU.

Range requests, big files and folders (`/static/<demo>/` → index.html) go
through Starlette's StaticFiles as always.
"""
import gzip
import hashlib
import os
import re
import stat
import threading
from collections import OrderedDict
from typing import NamedTuple, Optional
from urllib.parse import parse_qs

import anyio.to_thread
from starlette.datastructures import Headers
from starlette.responses import Response
from starlette.staticfiles import StaticFiles

INMUTABLE = 'public, max-age=31536000, immutable'
REVALIDAR = 'no-cache'

_TIPOS = {
    '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8',
    '.json': 'application/json', '.webmanifest': 'application/manifest+json',
    '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
    '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon',
}
_COMPRIMIBLES = {'.js', '.mjs', '.css', '.html', '.json', '.webmanifest', '.svg', '.txt', '.md'}
_MIN_GZIP = 512
_MAX_ARCHIVO = 1024 * 1024          # bigger files are streamed from disk
_MAX_MEMORIA = 24 * 1024 * 1024     # everything the UI loads is ~3 MB

# The vendored fonts are asked for from CSS (no ?v there) and their name says
# what they are: a new font is a new file.
_SIN_VERSION = 'vendor/fonts/'
_RE_URL = re.compile(r'''(["'])/static/([^"'?#\s<>]+)(?:\?v=[\w.-]*)?\1''')


class Recurso(NamedTuple):
    firma: tuple            # (real path, mtime_ns, size) of the file on disk
    version: str            # content hash
    tipo: str
    crudo: bytes
    gz: Optional[bytes]     # None = not worth compressing


def version_de(datos: bytes) -> str:
    return hashlib.blake2b(datos, digest_size=6).hexdigest()


def empaquetar(datos: bytes, ext: str, firma: tuple = ()) -> Recurso:
    gz = None
    if ext in _COMPRIMIBLES and len(datos) >= _MIN_GZIP:
        gz = gzip.compress(datos, 6, mtime=0)
        if len(gz) > len(datos) * 0.95:
            gz = None
    return Recurso(firma, version_de(datos), _TIPOS.get(ext, 'application/octet-stream'), datos, gz)


def acepta_gzip(cabecera: Optional[str]) -> bool:
    """`Accept-Encoding` lists gzip (or *) and doesn't forbid it with q=0."""
    for parte in (cabecera or '').split(','):
        nombre, _, q = parte.strip().partition(';')
        if nombre.strip().lower() in ('gzip', '*'):
            return q.replace(' ', '').lower() not in ('q=0', 'q=0.0', 'q=0.00', 'q=0.000')
    return False


def responder(r: Recurso, cabeceras, metodo: str = 'GET', cache: str = REVALIDAR) -> Response:
    """200 (gzip when it pays off) or 304. Each encoding has its own ETag."""
    gz = r.gz is not None and acepta_gzip(cabeceras.get('accept-encoding'))
    etag = f'"{r.version}-gz"' if gz else f'"{r.version}"'
    salida = {'Cache-Control': cache, 'ETag': etag}
    if r.gz is not None:
        salida['Vary'] = 'Accept-Encoding'
    pedidos = {t.strip().removeprefix('W/') for t in (cabeceras.get('if-none-match') or '').split(',')}
    if '*' in pedidos or f'"{r.version}"' in pedidos or f'"{r.version}-gz"' in pedidos:
        return Response(status_code=304, headers=salida)
    cuerpo = r.gz if gz else r.crudo
    if gz:
        salida['Content-Encoding'] = 'gzip'
    salida['Content-Type'] = r.tipo
    salida['Content-Length'] = str(len(cuerpo))
    return Response(b'' if metodo == 'HEAD' else cuerpo, headers=salida)


class Estaticos(StaticFiles):
    """`/static`: StaticFiles + the in-memory, versioned, compressed copies."""

    def __init__(self, directory: str):
        super().__init__(directory=directory, html=True)
        self._memoria: 'OrderedDict[str, Recurso]' = OrderedDict()
        self._bytes = 0
        self._candado = threading.Lock()

    # ── Files (blocking: call from a thread) ──
    def recurso(self, ruta: str) -> Optional[Recurso]:
        """The file as it is on disk NOW (re-read only if mtime/size moved), or
        None: missing, a folder, outside the root, or too big to keep."""
        r = self._memoria.get(ruta)
        try:
            if r is not None:      # known file: one stat (lookup_path resolves every folder)
                st = os.stat(r.firma[0])
                if (st.st_mtime_ns, st.st_size) == r.firma[1:]:
                    return r
            completa, st = self.lookup_path(ruta)
        except (OSError, ValueError):
            return None
        if not st or not stat.S_ISREG(st.st_mode) or st.st_size > _MAX_ARCHIVO:
            return None
        firma = (completa, st.st_mtime_ns, st.st_size)
        with self._candado:
            r = self._memoria.get(ruta)
            if r is not None and r.firma == firma:
                return r
            try:
                with open(completa, 'rb') as f:
                    datos = f.read()
            except OSError:
                return None
            r = empaquetar(datos, os.path.splitext(ruta)[1].lower(), firma)
            self._guardar(ruta, r)
            return r

    def _guardar(self, ruta: str, r: Recurso):
        viejo = self._memoria.pop(ruta, None)
        if viejo is not None:
            self._bytes -= len(viejo.crudo) + len(viejo.gz or b'')
        self._memoria[ruta] = r
        self._bytes += len(r.crudo) + len(r.gz or b'')
        while self._bytes > _MAX_MEMORIA and len(self._memoria) > 1:
            _, fuera = self._memoria.popitem(last=False)
            self._bytes -= len(fuera.crudo) + len(fuera.gz or b'')

    def versionar(self, html: str) -> str:
        """Every "/static/…" URL of the page with `?v=<content hash>`. A file
        that doesn't exist keeps its URL as written (the 404 says so)."""
        def _cambiar(m):
            q, ruta = m.group(1), m.group(2)
            if ruta.startswith(_SIN_VERSION):
                return m.group(0)
            r = self.recurso(ruta)
            return f'{q}/static/{ruta}?v={r.version}{q}' if r else m.group(0)
        return _RE_URL.sub(_cambiar, html)

    # ── Requests ──
    async def get_response(self, path, scope):
        cabeceras = Headers(scope=scope)
        metodo = scope['method']
        if metodo in ('GET', 'HEAD') and 'range' not in cabeceras:
            v = parse_qs(scope.get('query_string', b'').decode('latin-1')).get('v', [''])[0]
            ruta = path.replace(os.sep, '/')
            r = self._memoria.get(ruta)
            if r is None or not v or v != r.version:
                r = await anyio.to_thread.run_sync(self.recurso, ruta)
            if r is not None:
                fijo = v == r.version or (not v and ruta.startswith(_SIN_VERSION))
                return responder(r, cabeceras, metodo, INMUTABLE if fijo else REVALIDAR)
        resp = await super().get_response(path, scope)
        resp.headers.setdefault('Cache-Control', REVALIDAR)
        return resp


class Pagina:
    """An HTML page rendered from a template file, with its URLs versioned.
    `extra` = markup to add at the end of <head> (hints that depend on the request)."""

    def __init__(self, estaticos: Estaticos, ruta: str):
        self.estaticos = estaticos
        self.ruta = ruta
        self._hecha: 'OrderedDict[str, Recurso]' = OrderedDict()   # by rendered hash: gzip once

    def recurso(self, extra: str = '') -> Recurso:
        base = self.estaticos.recurso(self.ruta)
        if base is None:
            raise FileNotFoundError(self.ruta)
        html = base.crudo.decode('utf-8')
        if extra:
            html = html.replace('</head>', extra + '</head>', 1)
        datos = self.estaticos.versionar(html).encode('utf-8')
        clave = version_de(datos)
        r = self._hecha.get(clave)
        if r is None:
            r = empaquetar(datos, '.html')
            self._hecha[clave] = r
            while len(self._hecha) > 8:
                self._hecha.popitem(last=False)
        return r

    async def responder(self, cabeceras, metodo: str = 'GET', extra: str = '') -> Response:
        r = await anyio.to_thread.run_sync(self.recurso, extra)
        return responder(r, cabeceras, metodo, REVALIDAR)

    def precalentar(self):
        """Read, hash and compress everything the page loads (at boot, in a
        thread) so the first visit doesn't pay for it."""
        try:
            self.recurso()
        except Exception as e:
            print(f'[estaticos] no pude precalentar: {e}')
