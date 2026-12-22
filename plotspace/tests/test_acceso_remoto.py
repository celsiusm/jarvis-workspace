"""Whoever does not come straight from this machine's own browser needs the token,
even when Jarvis listens on 127.0.0.1 only: a tunnel or a reverse proxy reaches it
through loopback, so the bind address says nothing about who is asking."""
import re

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from plotspace.core import auth
from plotspace.tests._harness import fresh_db

LOCAL = ('127.0.0.1', 51000)
LAN = ('192.168.1.20', 51000)
PUBLICO = 'x.tunel.example'


def _app(monkeypatch, tmp_path, *, escucha='127.0.0.1', token=None, hosts=None):
    monkeypatch.setattr(auth, 'host_de_escucha', lambda: escucha)
    monkeypatch.setattr(auth, '_RUTA_TOKEN', str(tmp_path / 'acceso-token'))
    monkeypatch.setattr(auth, '_token_cache', None)
    for clave, valor in (('JARVIS_TOKEN', token), ('JARVIS_ALLOWED_HOSTS', hosts)):
        monkeypatch.setenv(clave, valor) if valor else monkeypatch.delenv(clave, raising=False)
    fresh_db()
    import plotspace.main as main
    return main.app


@pytest.fixture
def app(monkeypatch, tmp_path):
    """The default: loopback only, with the tunnel's name allowed."""
    return _app(monkeypatch, tmp_path, hosts=PUBLICO)


def _cli(app, client=LOCAL, base='http://localhost:3000', **kw):
    return TestClient(app, base_url=base, client=client, **kw)


# ─── This machine: free, as always ──────────────────────────────────────────

@pytest.mark.parametrize('host', ['localhost:3000', '127.0.0.1:3000', '[::1]:3000', '0.0.0.0:3000'])
def test_el_navegador_de_esta_maquina_entra_libre(app, host):
    assert _cli(app).get('/api/projects', headers={'Host': host}).status_code == 200
    with _cli(app).websocket_connect('/ws/events/1', headers={'Host': host, 'Origin': f'http://{host}'}) as ws:
        assert ws.receive_json()['type'] == 'hola'


# ─── Through a tunnel or a proxy on this same machine ───────────────────────

@pytest.mark.parametrize('cabecera', [
    'X-Forwarded-For', 'X-Forwarded-Host', 'X-Forwarded-Proto', 'Forwarded', 'X-Real-IP',
    'CF-Connecting-IP', 'CF-Ray', 'True-Client-IP', 'X-Client-IP', 'Via', 'X-Original-Host',
    'Tailscale-User-Login',
])
def test_una_cabecera_de_proxy_pide_el_token(app, cabecera):
    c = _cli(app)
    assert c.get('/api/projects', headers={cabecera: '203.0.113.9'}).status_code == 401
    assert c.post('/api/system/idioma', json={'lang': 'es'}, headers={cabecera: '203.0.113.9'}).status_code == 401
    with pytest.raises(WebSocketDisconnect) as e:
        with c.websocket_connect('/ws/events/1', headers={cabecera: '203.0.113.9'}) as ws:
            ws.receive_json()
    assert e.value.code == 4401


@pytest.mark.parametrize('host', [PUBLICO, PUBLICO + ':443', '192.168.1.5:3000', '203.0.113.9', 'otro.example',
                                  '[roto'])
def test_un_host_que_no_es_esta_maquina_pide_el_token(app, host):
    # Without proxy headers too: some proxies only pass the Host.
    c = _cli(app)
    assert c.get('/api/projects', headers={'Host': host}).status_code == 401
    with pytest.raises(WebSocketDisconnect) as e:
        with c.websocket_connect('/ws/events/1', headers={'Host': host}) as ws:
            ws.receive_json()
    assert e.value.code == 4401


def test_http_1_0_pide_el_token():
    # nginx as it comes: Host rewritten to 127.0.0.1:3000, no header added.
    assert auth.acceso_por_token('127.0.0.1', {'host': '127.0.0.1:3000'}, {}, {}, '1.0') == (False, False)
    assert auth.acceso_por_token('127.0.0.1', {'host': '127.0.0.1:3000'}, {}, {}, '1.1') == (True, False)


def test_un_origin_de_afuera_pide_el_token(app):
    # The proxy rewrote the Host and passed nothing else: the page's Origin gives it away.
    r = _cli(app).post('/api/system/idioma', json={'lang': 'es'}, headers={'Origin': f'https://{PUBLICO}'})
    assert r.status_code == 401


def test_con_el_token_el_tunel_anda(app):
    c = _cli(app)
    cab = {'Host': PUBLICO, 'X-Forwarded-For': '203.0.113.9', 'X-Forwarded-Proto': 'https'}
    c.cookies.set(auth.TOKEN_COOKIE, auth.token_actual())
    assert c.get('/api/projects', headers=cab).status_code == 200
    r = c.post('/api/system/idioma', json={'lang': 'es'}, headers={**cab, 'Origin': f'https://{PUBLICO}'})
    assert r.status_code == 200
    assert c.post('/api/system/idioma', json={'lang': 'es'},
                  headers={**cab, 'Origin': 'https://evil.example'}).status_code == 403
    with c.websocket_connect('/ws/events/1', headers={**cab, 'Origin': f'https://{PUBLICO}'}) as ws:
        assert ws.receive_json()['type'] == 'hola'


# ─── The person types the token ─────────────────────────────────────────────

TUNEL = {'Host': PUBLICO, 'X-Forwarded-For': '203.0.113.9', 'X-Forwarded-Proto': 'https'}


def test_la_pagina_pide_el_token_y_su_css_se_ve(app):
    c = _cli(app)
    r = c.get('/workspace?id=3', headers=TUNEL)
    assert r.status_code == 401
    assert '<form' in r.text and 'action="/acceso"' in r.text and 'value="/workspace?id=3"' in r.text
    assert 'no-store' in r.headers['cache-control']
    css = c.get('/static/shared/tokens.css', headers=TUNEL)
    assert css.status_code == 200
    faltan = {v for v in re.findall(r'var\((--[a-z0-9-]+)', r.text) if f'{v}:' not in css.text}
    assert not faltan, 'the page would lose its colors'
    # The page says where the token is: the file must exist by then.
    assert (open(auth._RUTA_TOKEN).read().strip()) == auth.token_actual()


def test_escribir_el_token_deja_entrar(app):
    c = _cli(app, follow_redirects=False)
    r = c.post('/acceso', data={'token': f' {auth.token_actual()} ', 'ir': '/workspace?id=3'}, headers=TUNEL)
    assert r.status_code == 303 and r.headers['location'] == '/workspace?id=3'
    galleta = r.headers['set-cookie'].lower()
    assert auth.TOKEN_COOKIE in galleta and 'httponly' in galleta and 'secure' in galleta and 'samesite=lax' in galleta
    c.cookies.set(auth.TOKEN_COOKIE, auth.token_actual())
    assert c.get('/api/projects', headers=TUNEL).status_code == 200


def test_token_equivocado_lo_dice_y_no_entra(app):
    c = _cli(app, follow_redirects=False)
    r = c.post('/acceso', data={'token': 'nope', 'ir': '/workspace?id=3'}, headers=TUNEL)
    assert r.status_code == 401 and 'set-cookie' not in r.headers
    assert 'Ese token no es' in r.text and 'value="/workspace?id=3"' in r.text
    assert 'nope' not in r.text
    assert 'Ese token no es' in c.get('/workspace?token=nope', headers=TUNEL).text


@pytest.mark.parametrize('ir', ['//evil.example', 'https://evil.example', '/\\evil.example', 'javascript:x', '',
                                '/ok\r\nX-A: b'])
def test_entrar_nunca_manda_a_otro_sitio(app, ir):
    c = _cli(app, follow_redirects=False)
    r = c.post('/acceso', data={'token': auth.token_actual(), 'ir': ir}, headers=TUNEL)
    assert r.status_code == 303 and r.headers['location'] == '/'


def test_la_pagina_escapa_la_direccion(app):
    r = _cli(app).get('/workspace?id="><script>alert(1)</script>', headers=TUNEL)
    assert '<script>alert(1)' not in r.text


def test_un_formulario_enorme_se_corta(app):
    r = _cli(app).post('/acceso', content=b'token=' + b'a' * 20000, headers=TUNEL)
    assert r.status_code == 413


# ─── JARVIS_TOKEN=off: only for the devices of your own network ─────────────

def test_off_deja_libre_la_red_de_casa(monkeypatch, tmp_path):
    app = _app(monkeypatch, tmp_path, escucha='0.0.0.0', token='off', hosts='tower,jarvis.lan,' + PUBLICO)
    for host in ('192.168.1.5:3000', 'tower:3000', 'jarvis.lan'):
        assert _cli(app, client=LAN).get('/api/projects', headers={'Host': host}).status_code == 200, host


def test_off_no_abre_jarvis_a_internet(monkeypatch, tmp_path):
    app = _app(monkeypatch, tmp_path, escucha='0.0.0.0', token='off', hosts='tower,' + PUBLICO)
    casos = [
        (LOCAL, {'Host': PUBLICO}),                                              # a tunnel's name
        (LOCAL, {'Host': 'localhost:3000', 'X-Forwarded-For': '203.0.113.9'}),   # a proxy
        (LAN, {'Host': 'tower:3000', 'X-Forwarded-For': '192.168.1.9'}),
        (('203.0.113.9', 5000), {'Host': '192.168.1.5:3000'}),                   # straight from internet
        (LAN, {'Host': '203.0.113.7:3000'}),                                     # a server's public address
        (LAN, {'Host': 'evil.example:3000'}),                                    # DNS rebinding
    ]
    for cliente, cab in casos:
        assert _cli(app, client=cliente).get('/api/projects', headers=cab).status_code == 401, cab
        with pytest.raises(WebSocketDisconnect):
            with _cli(app, client=cliente).websocket_connect('/ws/events/1', headers=cab) as ws:
                ws.receive_json()
    c = _cli(app)
    c.cookies.set(auth.TOKEN_COOKIE, auth.token_actual())
    assert c.get('/api/projects', headers=TUNEL).status_code == 200


# ─── The start-up lines say how to get in ───────────────────────────────────

def test_el_arranque_dice_como_entrar_por_el_tunel(monkeypatch, tmp_path, capsys):
    _app(monkeypatch, tmp_path, hosts=PUBLICO)
    auth.imprimir_banner()
    assert auth.token_actual() in capsys.readouterr().out


def test_el_arranque_no_habla_de_token_si_nadie_mas_entra(monkeypatch, tmp_path, capsys):
    _app(monkeypatch, tmp_path)
    auth.imprimir_banner()
    assert 'token' not in capsys.readouterr().out


# ─── What a stranger has no reason to see ───────────────────────────────────

@pytest.mark.parametrize('ruta', ['/docs', '/redoc', '/openapi.json', '/docs/oauth2-redirect'])
def test_sin_paginas_de_la_api(app, ruta):
    assert _cli(app).get(ruta).status_code == 404


@pytest.mark.parametrize('host', ['x/static/a?', 'localhost/static/a?', 'localhost:3000/api/health?', 'x/api/health#'])
def test_un_host_con_ruta_no_saltea_el_token(monkeypatch, tmp_path, host):
    """The path that decides who is exempt is the one that gets served, not the one
    a crafted Host writes into the URL."""
    app = _app(monkeypatch, tmp_path, escucha='0.0.0.0')
    r = _cli(app, client=LAN).get('/api/projects', headers={'Host': host})
    assert r.status_code == 401
