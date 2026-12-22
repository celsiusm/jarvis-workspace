"""The network an isolated agent gets: a small filtering proxy (HTTP + CONNECT + SOCKS5).

A sandboxed command has no network of its own (bubblewrap / Seatbelt cut it): it
reaches the internet only through this proxy, which refuses this machine itself —
above all Jarvis' own API, that answers anyone on loopback and could start an
unsandboxed terminal — and pins the IP it validated (no DNS rebinding). Same
policy as the agents' browser (`core/ssrf.py`): public hosts and your detected dev
servers yes, the rest of loopback / link-local / cloud metadata no.

Claude Code's sandbox uses the TCP port (`sandbox.network.httpProxyPort` /
`socksProxyPort`); the apps of the agent's desktop, a unix socket per agent
bridged by socat inside their own network namespace (`core/agentes_aislado.py`).
"""
import asyncio
import base64
import os
import struct
from typing import Optional
from urllib.parse import unquote, urlsplit

from plotspace.core import ssrf

MAX_CABECERA = 64 * 1024
_CONEXION_S = 20


def puertos_permitidos() -> set:
    """Loopback ports an agent may reach: detected dev servers, never Jarvis."""
    from plotspace.core import remote_browser as rb
    from plotspace.core.escucha import host_puerto_actuales
    puertos = set(rb._puertos_loopback())
    try:
        puertos.discard(int(host_puerto_actuales()[1]))
    except Exception:
        pass
    return puertos


def destino(primera: str) -> Optional[tuple]:
    """'CONNECT a.com:443 HTTP/1.1' → ('CONNECT', 'a.com', 443, ''); 'GET http://a.com/x HTTP/1.1'
    → ('GET', 'a.com', 80, '/x'). None when it is not a proxy request."""
    partes = primera.split(' ')
    if len(partes) != 3 or not partes[2].startswith('HTTP/1.'):
        return None
    metodo, que = partes[0], partes[1]
    try:
        u = urlsplit('//' + que if metodo == 'CONNECT' else que)
        puerto = u.port
    except ValueError:
        return None
    if not u.hostname or (metodo == 'CONNECT' and not puerto) or (metodo != 'CONNECT' and u.scheme != 'http'):
        return None
    ruta = (u.path or '/') + (f'?{u.query}' if u.query else '')
    return metodo, u.hostname, puerto or 80, '' if metodo == 'CONNECT' else ruta


async def _tubo(lector, escritor):
    try:
        while True:
            b = await lector.read(1 << 16)
            if not b:
                break
            escritor.write(b)
            await escritor.drain()
    except (OSError, asyncio.IncompleteReadError):
        pass
    finally:
        try:
            escritor.write_eof()
        except (OSError, RuntimeError):
            pass


async def _unir(r1, w1, r2, w2):
    try:
        await asyncio.gather(_tubo(r1, w2), _tubo(r2, w1))
    finally:
        w2.close()


def _host_url(host: str) -> str:
    return f'[{host}]' if ':' in host else host


class Rechazado(Exception):
    pass


async def _abrir(host: str, puerto: int) -> tuple:
    """Opens the validated destination (through the machine's own HTTPS_PROXY if it has one)."""
    url = f'http://{_host_url(host)}:{int(puerto)}/'
    ok, motivo, ip = await asyncio.to_thread(ssrf.resolver_y_validar, url, puertos_permitidos())
    arriba = urlsplit(os.environ.get('HTTPS_PROXY') or os.environ.get('https_proxy') or '')
    # Behind a corporate proxy names may not resolve here: the proxy resolves public names.
    if not ok and arriba.hostname and not ssrf._resolver(host) and '.' in host and not host.replace('.', '').isdigit():
        ok = True
    if not ok:
        raise Rechazado(motivo)
    if arriba.hostname and not ssrf.es_loopback_permitido(url, puertos_permitidos()):
        r, w = await asyncio.wait_for(asyncio.open_connection(arriba.hostname, arriba.port or 3128), _CONEXION_S)
        auth = ''
        if arriba.username:
            cred = f'{unquote(arriba.username)}:{unquote(arriba.password or "")}'
            auth = f'Proxy-Authorization: Basic {base64.b64encode(cred.encode()).decode()}\r\n'
        w.write(f'CONNECT {_host_url(host)}:{puerto} HTTP/1.1\r\nHost: {_host_url(host)}:{puerto}\r\n{auth}\r\n'.encode())
        cab = await asyncio.wait_for(r.readuntil(b'\r\n\r\n'), _CONEXION_S)
        if b' 200' not in cab.split(b'\r\n', 1)[0]:
            w.close()
            raise Rechazado('the upstream proxy refused it')
        return r, w
    return await asyncio.wait_for(asyncio.open_connection(ip, int(puerto)), _CONEXION_S)


async def _socks(r, w):
    n = (await r.readexactly(1))[0]
    await r.readexactly(n)
    w.write(b'\x05\x00')
    await w.drain()
    _ver, cmd, _rsv, tipo = await r.readexactly(4)
    if tipo == 1:
        host = '.'.join(str(b) for b in await r.readexactly(4))
    elif tipo == 4:
        import ipaddress
        host = str(ipaddress.IPv6Address(await r.readexactly(16)))
    else:
        host = (await r.readexactly((await r.readexactly(1))[0])).decode('idna' if tipo == 3 else 'ascii', 'replace')
    puerto = struct.unpack('>H', await r.readexactly(2))[0]

    def respuesta(codigo):
        return bytes([5, codigo, 0, 1, 0, 0, 0, 0, 0, 0])
    if cmd != 1:
        w.write(respuesta(7))
        return
    try:
        r2, w2 = await _abrir(host, puerto)
    except Rechazado:
        w.write(respuesta(2))
        return
    except (OSError, asyncio.TimeoutError, asyncio.IncompleteReadError):
        w.write(respuesta(4))
        return
    w.write(respuesta(0))
    await w.drain()
    await _unir(r, w, r2, w2)


async def atender(r: asyncio.StreamReader, w: asyncio.StreamWriter):
    try:
        b = await asyncio.wait_for(r.readexactly(1), 60)
        if b == b'\x05':
            await _socks(r, w)
            return
        cab = b + await asyncio.wait_for(r.readuntil(b'\r\n\r\n'), 60)
        lineas = cab.decode('latin-1').split('\r\n')
        d = destino(lineas[0])
        if not d:
            w.write(b'HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
            return
        metodo, host, puerto, ruta = d
        try:
            r2, w2 = await _abrir(host, puerto)
        except Rechazado as e:
            t = f'Jarvis does not let this agent reach {host}:{puerto} ({e}).\n'.encode('utf-8', 'replace')
            w.write(b'HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\n'
                    b'Content-Length: ' + str(len(t)).encode() + b'\r\n\r\n' + t)
            return
        except (OSError, asyncio.TimeoutError, asyncio.IncompleteReadError):
            w.write(b'HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
            return
        if metodo == 'CONNECT':
            w.write(b'HTTP/1.1 200 Connection Established\r\n\r\n')
            await w.drain()
        else:
            # One request per connection: the next one could name another host.
            limpia = [x for x in lineas[1:-2] if x.split(':', 1)[0].strip().lower() not in
                      ('proxy-connection', 'proxy-authorization', 'connection')]
            w2.write('\r\n'.join([f'{metodo} {ruta} HTTP/1.1', *limpia, 'Connection: close', '', '']).encode('latin-1'))
        await _unir(r, w, r2, w2)
    except (OSError, asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError, ValueError, UnicodeError):
        pass
    finally:
        try:
            w.close()
        except Exception:
            pass


class Red:
    def __init__(self):
        self._tcp = None
        self.puerto = 0
        self._unix: dict = {}

    async def puerto_tcp(self) -> int:
        """The loopback port for Claude Code's sandbox (started on first use)."""
        if self._tcp is None or not self._tcp.is_serving():
            self._tcp = await asyncio.start_server(atender, '127.0.0.1', 0, limit=MAX_CABECERA)
            self.puerto = self._tcp.sockets[0].getsockname()[1]
        return self.puerto

    async def abrir_socket(self, ruta: str):
        await self.cerrar_socket(ruta)
        try:
            os.unlink(ruta)
        except OSError:
            pass
        self._unix[ruta] = await asyncio.start_unix_server(atender, ruta, limit=MAX_CABECERA)
        os.chmod(ruta, 0o600)

    async def cerrar_socket(self, ruta: str):
        s = self._unix.pop(ruta, None)
        if s:
            s.close()

    async def cerrar_todo(self):
        for ruta in list(self._unix):
            await self.cerrar_socket(ruta)
        if self._tcp:
            self._tcp.close()
            self._tcp = None


red = Red()
