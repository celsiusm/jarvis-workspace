"""core/estaticos: compressed files the browser keeps for good and that never go stale."""
import gzip
import os
import re

import pytest
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.routing import Mount, Route
from starlette.testclient import TestClient

from plotspace.core import estaticos
from plotspace.core.estaticos import INMUTABLE, REVALIDAR, Estaticos, Pagina, acepta_gzip

JS = 'console.log("hola");\n' * 200


@pytest.fixture
def sitio(tmp_path):
    (tmp_path / 'shell').mkdir()
    (tmp_path / 'vendor' / 'fonts' / 'x').mkdir(parents=True)
    (tmp_path / 'app.js').write_text(JS)
    (tmp_path / 'chico.css').write_text('a{}')
    (tmp_path / 'logo.png').write_bytes(os.urandom(4000))
    (tmp_path / 'vendor' / 'fonts' / 'x' / 'f.woff2').write_bytes(os.urandom(2000))
    (tmp_path / 'shell' / 'workspace.html').write_text(
        '<html><head><link rel="preload" href="/static/vendor/fonts/x/f.woff2"></head><body>'
        '<script src="/static/app.js?v=7"></script><img src="/static/logo.png">'
        '<script type="application/json">{"g":["/static/chico.css"]}</script>'
        '<script src="/static/no-esta.js?v=3"></script></body></html>')
    e = Estaticos(str(tmp_path))
    pagina = Pagina(e, 'shell/workspace.html')

    async def ver(request: Request):
        return await pagina.responder(request.headers, request.method, request.query_params.get('extra', ''))
    c = TestClient(Starlette(routes=[Route('/w', ver), Mount('/static', e)]))
    return tmp_path, c


def _url(html, nombre):
    return re.search(r'"(/static/%s[^"]*)"' % re.escape(nombre), html).group(1)


def test_la_pagina_versiona_por_contenido(sitio):
    raiz, c = sitio
    html = c.get('/w').text
    u = _url(html, 'app.js')
    assert re.fullmatch(r'/static/app\.js\?v=[0-9a-f]{12}', u)          # the hand-written ?v=7 is gone
    assert re.fullmatch(r'/static/chico\.css\?v=[0-9a-f]{12}', _url(html, 'chico.css'))   # also inside JSON
    assert '"/static/no-esta.js?v=3"' in html                            # missing file: left as written
    assert '"/static/vendor/fonts/x/f.woff2"' in html                    # must equal the URL in the CSS
    # touching the file without changing it keeps the URL; editing it changes it
    os.utime(raiz / 'app.js', (1, 1))
    assert _url(c.get('/w').text, 'app.js') == u
    (raiz / 'app.js').write_text(JS + '// cambio')
    assert _url(c.get('/w').text, 'app.js') != u


def test_version_vigente_es_inmutable_y_el_resto_revalida(sitio):
    raiz, c = sitio
    u = _url(c.get('/w').text, 'app.js')
    assert c.get(u).headers['cache-control'] == INMUTABLE
    for otra in ('/static/app.js', '/static/app.js?v=7', '/static/app.js?v='):
        r = c.get(otra)
        assert r.status_code == 200 and r.headers['cache-control'] == REVALIDAR and r.text == JS
    assert c.get('/static/vendor/fonts/x/f.woff2').headers['cache-control'] == INMUTABLE
    # the file changed after the page was rendered: the new content, never pinned to the old URL
    (raiz / 'app.js').write_text(JS + '// cambio')
    c.get('/w')
    r = c.get(u)
    assert r.headers['cache-control'] == REVALIDAR and r.text.endswith('// cambio')


def test_gzip_identidad_y_vary(sitio):
    _, c = sitio
    con = c.get('/static/app.js', headers={'accept-encoding': 'gzip, br'})
    assert con.headers['content-encoding'] == 'gzip' and con.text == JS
    assert int(con.headers['content-length']) < len(JS) / 5
    sin = c.get('/static/app.js', headers={'accept-encoding': 'identity'})
    assert 'content-encoding' not in sin.headers and sin.text == JS
    assert con.headers['vary'] == sin.headers['vary'] == 'Accept-Encoding'
    assert con.headers['etag'] != sin.headers['etag']
    png = c.get('/static/logo.png')
    assert 'content-encoding' not in png.headers and 'vary' not in png.headers
    assert 'content-encoding' not in c.get('/static/chico.css').headers     # too small to pay off


@pytest.mark.parametrize('valor,ok', [('gzip', True), ('br, gzip;q=0.5', True), ('*', True), ('GZIP', True),
                                      ('gzip;q=0', False), ('br', False), ('', False), (None, False)])
def test_acepta_gzip(valor, ok):
    assert acepta_gzip(valor) is ok


def test_304(sitio):
    _, c = sitio
    for ruta in ('/w', '/static/app.js', '/static/logo.png'):
        r = c.get(ruta)
        assert r.headers['cache-control'] == REVALIDAR
        r2 = c.get(ruta, headers={'if-none-match': r.headers['etag']})
        assert r2.status_code == 304 and not r2.content
        assert r2.headers['etag'] == r.headers['etag'] and r2.headers['cache-control'] == REVALIDAR
        assert c.get(ruta, headers={'if-none-match': 'W/"otra", "x"'}).status_code == 200


def test_head_y_range(sitio):
    raiz, c = sitio
    h = c.head('/static/app.js', headers={'accept-encoding': 'identity'})
    assert h.status_code == 200 and not h.content and int(h.headers['content-length']) == len(JS)
    r = c.get('/static/app.js', headers={'range': 'bytes=0-6'})
    assert r.status_code == 206 and r.text == 'console' and 'content-encoding' not in r.headers
    assert r.headers['content-range'] == f'bytes 0-6/{len(JS)}'
    assert c.get('/static/logo.png', headers={'range': 'bytes=9999999-'}).status_code == 416
    assert c.post('/static/app.js').status_code == 405


def test_carpetas_grandes_y_fugas(sitio, monkeypatch):
    raiz, c = sitio
    (raiz / 'demo').mkdir()
    (raiz / 'demo' / 'index.html').write_text('<h1>demo</h1>')
    r = c.get('/static/demo/')
    assert r.status_code == 200 and 'demo' in r.text and r.headers['cache-control'] == REVALIDAR
    monkeypatch.setattr(estaticos, '_MAX_ARCHIVO', 100)      # over the cap: streamed from disk
    r = c.get('/static/logo.png')
    assert r.status_code == 200 and len(r.content) == 4000 and r.headers['cache-control'] == REVALIDAR
    (raiz.parent / 'secreto.txt').write_text('x')
    assert c.get('/static/%2e%2e/secreto.txt').status_code == 404
    assert c.get('/static/no.js').status_code == 404


def test_memoria_acotada(sitio, monkeypatch):
    raiz, _ = sitio
    e = Estaticos(str(raiz))
    monkeypatch.setattr(estaticos, '_MAX_MEMORIA', 5000)
    for i in range(6):
        (raiz / f'n{i}.png').write_bytes(os.urandom(2000))
        assert e.recurso(f'n{i}.png')
    assert e._bytes <= 5000 and len(e._memoria) == 2
    assert e._bytes == sum(len(r.crudo) for r in e._memoria.values())


def test_extra_en_la_cabecera(sitio):
    _, c = sitio
    r = c.get('/w', params={'extra': '<link rel="preload" as="script" href="/static/app.js">'})
    assert re.search(r'href="/static/app\.js\?v=[0-9a-f]{12}"></head>', r.text)


def test_el_workspace_real(tmp_path):
    """The app's own page: every file it mentions exists and is versioned."""
    from fastapi.testclient import TestClient as FTC

    from plotspace.tests._harness import fresh_db
    fresh_db()
    import plotspace.main as main
    c = FTC(main.app)
    r = c.get('/workspace', headers={'accept-encoding': 'gzip'})
    assert r.headers['cache-control'] == 'no-cache' and r.headers['content-encoding'] == 'gzip'
    urls = set(re.findall(r'"(/static/[^"]+)"', r.text))
    assert len(urls) > 60
    for u in urls:
        assert '?v=' in u or '/vendor/fonts/' in u, f'missing file in workspace.html: {u}'
        assert c.head(u).headers['cache-control'] == INMUTABLE, u
    assert gzip.decompress(main._workspace.recurso().gz) == main._workspace.recurso().crudo
    m = c.get('/manifest.webmanifest')
    assert m.status_code == 200 and m.headers['content-type'].startswith('application/manifest+json')
    assert c.get('/favicon.ico').headers['content-type'] == 'image/x-icon'


def test_cabeza_del_workspace():
    """What the server knows travels in the page; nothing from the URL is echoed raw."""
    import plotspace.main as main
    es = main.cabeza_workspace('es', '7')
    assert 'content="es"' in es and '/api/workspace/7/state' in es and 'i18n-dict' not in es
    assert 'i18n-dict.js' in main.cabeza_workspace('en', '7')
    for raro in ('', 'x', '1"><script>', '-1'):
        assert '/api/' not in main.cabeza_workspace('es', raro)
