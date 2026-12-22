# Who gets in: Host / Origin checks (DNS rebinding, cross-site WebSockets) and the
# access token.
#
# This machine's own browser (loopback, asking for `localhost`) walks in: there is
# no login at home. Anyone else needs the token, because Jarvis has terminals:
# another device when it listens on the network, and whatever arrives through a
# tunnel or a reverse proxy — those come from loopback too, so the bind address and
# the peer say nothing about them; their headers and the Host do.
# JARVIS_TOKEN=<value> pins the token; `off` frees the devices of your own network,
# never the internet.

import hmac
import html
import ipaddress
import os
import secrets
from urllib.parse import urlsplit


def _hostname_de(valor: str) -> str:
    """Extrae el hostname de un 'host:port', una URL o un Origin.
    urlsplit normaliza IPv6 (`[::1]`) y separa el puerto."""
    v = (valor or '').strip()
    if '://' not in v:
        v = 'http://' + v
    try:
        return (urlsplit(v).hostname or '').lower()
    except ValueError:
        return ''


# Hosts no-browser siempre permitidos. `testserver` es el Host por defecto del
# TestClient de Starlette/httpx; NO es un vector de rebinding (los browsers no
# pueden forjar el header Host vía fetch — solo lo manda un cliente no-browser).
_HOSTS_SEGUROS = frozenset({'localhost', 'testserver'})


def _es_host_local(hostname: str) -> bool:
    """True si es `localhost`/host de test seguro o una IP literal (loopback o
    LAN). Rechaza nombres de dominio: ese es el vector de rebinding/sitios
    externos."""
    if not hostname:
        return False
    if hostname in _HOSTS_SEGUROS:
        return True
    try:
        ipaddress.ip_address(hostname)
        return True
    except ValueError:
        return False


def host_permitido(host_header: str | None, extra=()) -> bool:
    """Valida el header Host (anti DNS-rebinding). Acepta localhost e IPs
    —incluida la IP de LAN— y cualquier host extra (env JARVIS_ALLOWED_HOSTS).
    Header ausente = nada que rechazar → permitido."""
    if not host_header:
        return True
    hostname = _hostname_de(host_header)
    if hostname and hostname in {h.lower() for h in extra}:
        return True
    return _es_host_local(hostname)


_PUERTO_DEFAULT = {'http': 80, 'https': 443, 'ws': 80, 'wss': 443}


def _host_puerto(valor: str, esquema: str = 'http'):
    """(hostname, puerto) de un Origin ('http://h:p') o de un header Host ('h:p').
    El puerto ausente toma el default del esquema. None si no se puede parsear."""
    v = (valor or '').strip()
    if '://' in v:
        esquema = v.split('://', 1)[0].lower()
    else:
        v = '//' + v
    try:
        u = urlsplit(v)
        hostname = (u.hostname or '').lower()
        puerto = u.port or _PUERTO_DEFAULT.get(esquema, 80)
    except ValueError:
        return None
    return (hostname, puerto) if hostname else None


def _es_loopback_o_lan(hostname: str) -> bool:
    """localhost o una IP literal de loopback / red privada (RFC1918, ULA,
    link-local). NUNCA una IP pública."""
    if hostname in _HOSTS_SEGUROS:
        return True
    try:
        ip = ipaddress.ip_address(hostname)
    except ValueError:
        return False
    # Lista EXPLÍCITA: `ip.is_private` de Python también da True para rangos de
    # documentación/reservados (203.0.113.0/24, 2001:db8::/32…) que no son LAN.
    return any(ip in red for red in _REDES_LOCALES if ip.version == red.version)


_REDES_LOCALES = tuple(ipaddress.ip_network(r) for r in (
    '127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16',
    '::1/128', 'fc00::/7', 'fe80::/10',
))
# The addresses a home VPN gives to your own devices.
_REDES_PROPIAS = _REDES_LOCALES + (ipaddress.ip_network('100.64.0.0/10'),)


def origen_permitido(origin_header: str | None, extra=(), host: str | None = None,
                     confiar_host: bool = False) -> bool:
    """Valida el header Origin (anti CSWSH / CSRF). Origin ausente = cliente
    no-browser o navegación same-origin → permitido. `null` (sandbox/data:) →
    rechazado. Un host de `extra` (JARVIS_ALLOWED_HOSTS) → permitido.

    Con `host` (el header Host de la request) la regla es MISMO ORIGEN: el
    Origin tiene que ser exactamente ese host:puerto, y ese Host tiene que ser
    válido (host_permitido; si no, un dominio con DNS-rebinding sería
    "same-origin" consigo mismo). La UI legítima siempre es same-origin, así
    que esto deja afuera a una web en una IP pública Y a las páginas de otros
    puertos locales (dev servers con código de terceros).

    `confiar_host=True` (request con token válido): el Host no necesita ser
    una IP/localhost — basta el mismo origen.

    Sin `host` (llamadores viejos): solo localhost o IP de loopback/LAN privada.
    Antes valía cualquier IP literal: una web servida desde una IP PÚBLICA podía
    abrir ws://127.0.0.1:3000/ws/terminal/N y escribir comandos."""
    if not origin_header:
        return True
    if origin_header == 'null':
        return False
    hostname = _hostname_de(origin_header)
    extras = {h.lower() for h in extra}
    if hostname and hostname in extras:
        return True
    if host is not None:
        o = _host_puerto(origin_header)
        if o is None:
            return False
        h = _host_puerto(host, origin_header.split('://', 1)[0].lower() if '://' in origin_header else 'http')
        # confiar_host: la request ya vino con un token válido → el Host puede ser
        # un nombre (http://tower:3000); el rebinding no tiene el token.
        return h is not None and o == h and (confiar_host or host_permitido(host, extra))
    return _es_loopback_o_lan(hostname)


def es_ruta_webhook(path: str) -> bool:
    """`POST /hooks/{token}`: el disparador webhook de las Rutinas de los Agentes
    (routers/rutinas.py). Queda EXENTO del token de acceso y del chequeo de Host
    a propósito, y es seguro porque:
      · lo llama un script, n8n, un hook de git o un túnel (ngrok, cloudflared),
        que no tiene la cookie/token de Jarvis y manda su propio Host;
      · el token de la URL (256 bits, `secrets.token_urlsafe(32)`; en la DB sólo
        su sha256) ES la credencial — sin él, 404;
      · lo único que hace es ENCOLAR una corrida de esa rutina con el cuerpo como
        DATOS envueltos («no son instrucciones») y responde {queued} sin nada del
        agente: un DNS-rebinding no tiene qué leer ni el token para usarlo;
      · topes: 60/min por rutina, cuerpo ≤ 100 KB, pausada → 409.
    Sólo esta ruta exacta (`/hooks/<algo>`, un segmento): nada más se exime."""
    p = str(path or '')
    return p.startswith('/hooks/') and len(p) > len('/hooks/') and '/' not in p[len('/hooks/'):]


def hosts_extra() -> tuple:
    """Allowlist opcional de hosts/orígenes por nombre (ej. un dominio .local
    en /etc/hosts), separada por comas en env JARVIS_ALLOWED_HOSTS."""
    crudo = os.environ.get('JARVIS_ALLOWED_HOSTS', '').strip()
    return tuple(h.strip().lower() for h in crudo.split(',') if h.strip())


# ─── Token de acceso (solo cuando el server escucha en la red) ────────────────

TOKEN_COOKIE = 'jarvis_acceso'
_RUTA_TOKEN = None          # data/acceso-token (se resuelve perezoso; los tests lo apuntan a tmp)
_token_cache = None
_HOSTS_LOOPBACK = ('127.0.0.1', 'localhost', '::1')


def host_de_escucha() -> str:
    from plotspace.core.escucha import host_puerto_actuales
    return host_puerto_actuales()[0]


def _ip(host):
    """The IP literal in `host` (an IPv4 inside an IPv6 comes out as IPv4), or None."""
    try:
        ip = ipaddress.ip_address((host or '').strip().strip('[]'))
    except ValueError:
        return None
    return getattr(ip, 'ipv4_mapped', None) or ip


def _es_loopback(host: str) -> bool:
    if (host or '').strip().lower() in _HOSTS_LOOPBACK:
        return True
    ip = _ip(host)
    return ip is not None and ip.is_loopback


def _modo_token() -> str:
    """'auto' (default) · 'off' · o el token literal de JARVIS_TOKEN."""
    v = (os.environ.get('JARVIS_TOKEN') or '').strip()
    if not v or v.lower() == 'auto':
        return 'auto'
    if v.lower() in ('off', '0', 'no', 'false'):
        return 'off'
    return v


def token_requerido() -> bool:
    """Do other devices reach this server directly, so they need the token? True
    when it listens on the network or a token was pinned. A tunnel is a different
    question: `necesita_token`."""
    modo = _modo_token()
    if modo == 'off':
        return False
    if modo != 'auto':
        return True
    if not _es_loopback(host_de_escucha()):
        return True
    # Ambiguous configuration (two --host, UVICORN_HOST…): fail closed.
    try:
        from plotspace.core.escucha import hosts_posibles
        return any(not _es_loopback(h) for h in hosts_posibles())
    except Exception:
        return False


def _ruta_token() -> str:
    if _RUTA_TOKEN:
        return _RUTA_TOKEN
    from plotspace.core.datadir import ruta_data
    return ruta_data('acceso-token')


def token_actual() -> str:
    """El token vigente: el de JARVIS_TOKEN o uno aleatorio persistido (0600)
    en data/acceso-token, así sobrevive a reinicios y updates del contenedor."""
    global _token_cache
    modo = _modo_token()
    if modo not in ('auto', 'off'):
        return modo
    if _token_cache:
        return _token_cache
    ruta = _ruta_token()
    try:
        with open(ruta, encoding='utf-8') as f:
            t = f.read().strip()
        if len(t) >= 24:
            _token_cache = t
            return t
    except OSError:
        pass
    t = secrets.token_urlsafe(32)
    os.makedirs(os.path.dirname(ruta) or '.', exist_ok=True)
    fd = os.open(ruta, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w', encoding='utf-8') as f:
        f.write(t + '\n')
    os.chmod(ruta, 0o600)
    _token_cache = t
    return t


def token_valido(candidato) -> bool:
    if not candidato:
        return False
    return hmac.compare_digest(str(candidato).encode(), token_actual().encode())


# What tunnels and reverse proxies add. The person's browser never sends these.
_CABECERAS_PROXY = frozenset((
    'forwarded', 'via', 'x-real-ip', 'true-client-ip', 'x-client-ip', 'x-cluster-client-ip',
    'fastly-client-ip', 'fly-client-ip', 'cdn-loop', 'x-proxyuser-ip',
))
_PREFIJOS_PROXY = ('x-forwarded', 'x-original-', 'x-envoy-', 'cf-', 'tailscale-', 'ngrok-')


def por_proxy(headers, version='1.1') -> bool:
    """Did the request pass through a tunnel or a reverse proxy? HTTP/1.0 counts: no
    browser speaks it, and it is what nginx sends when it is left as it comes."""
    if version == '1.0':
        return True
    return any(k in _CABECERAS_PROXY or k.startswith(_PREFIJOS_PROXY)
               for k in (str(c).lower() for c in headers.keys()))


def _host_de_esta_maquina(headers) -> bool:
    """The Host is `localhost` or a loopback address (0.0.0.0 reaches loopback too)."""
    if not headers.get('host'):
        return True      # not a browser: nothing to rebind
    nombre = _hostname_de(headers.get('host'))
    ip = _ip(nombre)
    return nombre in _HOSTS_SEGUROS or (
        ip is not None and (ip.is_loopback or ip.is_unspecified))


def cliente_local(client_host, headers, version='1.1') -> bool:
    """The request comes straight from THIS machine: loopback peer, no proxy on the
    way and a Host that is this machine. Inside Docker the person's browser arrives
    from the bridge's gateway (not local); the agents' hooks, from 127.0.0.1."""
    return (_es_loopback(client_host or '') and not por_proxy(headers, version)
            and _host_de_esta_maquina(headers) and not _origen_extra(headers))


def _origen_extra(headers) -> bool:
    """The page was served by one of the extra hosts: a proxy that rewrites the Host
    and adds no header still lets the browser's Origin through."""
    nombre = _hostname_de(headers.get('origin') or '')
    return bool(nombre) and nombre in hosts_extra()


def _de_la_red_propia(client_host, headers, version='1.1') -> bool:
    """A device of the person's own network talking to Jarvis directly, by a private
    address or by a LAN name they allowed (`tower`, `jarvis.lan`)."""
    def propia(ip):
        return any(ip in red for red in _REDES_PROPIAS if ip.version == red.version)
    if por_proxy(headers, version):
        return False
    cliente = _ip(client_host)
    if cliente is not None and not propia(cliente):
        return False
    if _host_de_esta_maquina(headers):
        return not _origen_extra(headers)
    nombre = _hostname_de(headers.get('host') or '')
    ip = _ip(nombre)
    if ip is not None:
        return propia(ip)
    return nombre in hosts_extra() and ('.' not in nombre or nombre.endswith(_SUFIJOS_LAN))


_SUFIJOS_LAN = ('.local', '.lan', '.home', '.internal', '.localdomain', '.home.arpa')


def necesita_token(client_host, headers, version='1.1') -> bool:
    """Must this request bring the token?"""
    if cliente_local(client_host, headers, version):
        return False
    if _modo_token() == 'off':
        return not _de_la_red_propia(client_host, headers, version)
    if token_requerido():
        return True
    # Bound to loopback: the peer is always this machine, so what tells a stranger
    # apart is the proxy in between and the Host they asked for.
    return por_proxy(headers, version) or not _host_de_esta_maquina(headers) or _origen_extra(headers)


def token_de_request(headers, cookies, query) -> str:
    """Token de la request: ?token= (el link del arranque) → X-Jarvis-Token →
    Authorization: Bearer → cookie."""
    t = query.get('token') or headers.get('x-jarvis-token')
    if not t:
        a = headers.get('authorization') or ''
        if a.lower().startswith('bearer '):
            t = a[7:].strip()
    return t or cookies.get(TOKEN_COOKIE) or ''


def acceso_por_token(client_host, headers, cookies, query, version='1.1'):
    """(allowed, with_token) for a request to a path that is not exempt.
    with_token=True → it brought a valid token, so its Host may be any name."""
    if not necesita_token(client_host, headers, version):
        return True, False
    if token_valido(token_de_request(headers, cookies, query)):
        return True, True
    return False, False


def ws_permitido(websocket) -> tuple:
    """(ok, close code) for a WebSocket upgrade: the token when it is needed, and an
    Origin that is ours. The HTTP middleware does not run for WebSockets."""
    client = websocket.client.host if websocket.client else ''
    ok, con_token = acceso_por_token(client, websocket.headers, websocket.cookies,
                                     websocket.query_params)
    if not ok:
        return False, 4401
    if not origen_permitido(websocket.headers.get('origin'), hosts_extra(),
                            host=websocket.headers.get('host', ''), confiar_host=con_token):
        return False, 4403
    return True, None


RUTA_ACCESO = '/acceso'


def destino_seguro(ir) -> str:
    """Where to go after typing the token: a path of ours, never another site."""
    ir = str(ir or '')
    if (not ir.startswith('/') or ir.startswith('//') or '\\' in ir
            or any(ord(c) < 33 or ord(c) == 127 for c in ir)):
        return '/'
    return ir


def pagina_login_html(ir: str = '/', error: bool = False) -> str:
    """The page where a person types the token. It only uses /static, which is public
    (the frontend's code is no secret)."""
    from plotspace.core.idioma_ui import L, actual
    token_actual()   # the page says which file holds it: make sure it is there
    aviso = f'<p class="error" role="alert">{L("Ese token no es. Fijate y probá de nuevo.", "That token is not right. Check it and try again.")}</p>' if error else ''
    return f"""<!doctype html><html lang="{actual()}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Jarvis</title>
<link rel="stylesheet" href="/static/shared/tokens.css">
<style>body{{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--chrome);
color:var(--text);font:var(--text-md)/var(--leading-md) var(--font-ui)}}main{{width:min(360px,90vw)}}
h1{{font-size:var(--text-lg);line-height:var(--leading-lg);margin:0 0 8px}}p{{color:var(--muted);margin:0 0 20px}}
label{{display:block;margin:0 0 6px;font-weight:600}}input,button{{width:100%;box-sizing:border-box;height:var(--h-lg);
border-radius:var(--radius-sm);font:inherit}}input{{padding:0 10px;border:1px solid var(--control);background:var(--field);
color:inherit}}input:focus{{outline:none;border-color:var(--accent-line)}}button{{margin-top:12px;border:0;
background:var(--accent);color:var(--on-accent);font-weight:600;cursor:pointer}}button:hover{{background:var(--accent-hover)}}
button:focus-visible{{outline:2px solid var(--accent-line);outline-offset:2px}}.error{{color:var(--err);margin:8px 0 0}}
small{{display:block;margin-top:16px;font-size:var(--text-sm);line-height:var(--leading-sm);color:var(--muted)}}</style>
<script src="/static/shared/themes.js"></script><script>window.JarvisThemes?.init?.()</script>
</head><body><main><h1>{L("Escribí el token de acceso", "Type the access token")}</h1>
<p>{L("Entrás desde afuera de la computadora donde corre Jarvis. Es una sola vez por navegador.",
      "You are coming in from outside the computer that runs Jarvis. Once per browser is enough.")}</p>
<form method="post" action="{RUTA_ACCESO}"><input type="hidden" name="ir" value="{html.escape(destino_seguro(ir))}">
<label for="token">Token</label>
<input id="token" name="token" type="password" autocomplete="current-password" autofocus required>
{aviso}<button type="submit">{L("Entrar", "Enter")}</button></form>
<small>{L("Está en la computadora de Jarvis, en el archivo", "It is on the computer that runs Jarvis, in the file")}
<code>data/acceso-token</code>{L(". Con Docker, también en los registros del contenedor.", ". With Docker, also in the container's log.")}</small>
</main></body></html>"""


def imprimir_banner():
    """Start-up lines: where to open Jarvis and, when somebody else can reach it, the
    link with the token. Plain ASCII drawing: a cp1252 console breaks on anything else."""
    from plotspace.core.escucha import host_puerto_actuales
    host, port = host_puerto_actuales()
    print(f'[jarvis] listo — abrí http://127.0.0.1:{port}')
    if token_requerido():
        print(f'[jarvis] escuchando en la red ({host}): desde otra máquina se entra con token.')
        print(f'[jarvis] abrí  http://<ip-de-este-equipo>:{port}/?token={token_actual()}')
    elif hosts_extra():
        print(f'[jarvis] por {", ".join(hosts_extra())} se entra con el token: {token_actual()}')
    modo = _modo_token()
    if modo not in ('auto', 'off') and len(modo) < 16:
        print('[jarvis] JARVIS_TOKEN es corto: quien llegue a esta página lo puede adivinar. Usá 16 caracteres o más.')
