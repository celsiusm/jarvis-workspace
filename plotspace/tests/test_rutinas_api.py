# plotspace/tests/test_rutinas_api.py
"""API de Rutinas y Vigilancias (routers/rutinas.py) y el disparador webhook:
CRUD, vista previa, «Ejecutar ahora», el token que se ve UNA vez, los topes de
/hooks/{token}, las conexiones de correo (la contraseña nunca vuelve) y la
exención explícita del candado de acceso (core/auth.es_ruta_webhook)."""
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.core import agentes as A
from plotspace.core import auth
from plotspace.core import correo as CO
from plotspace.core import rutinas as R
from plotspace.core import vigilancias as V
from plotspace.tests.test_vigilancias import CLAVE, Buzon, FakeIMAP, correo_crudo


@pytest.fixture()
def entorno(tmp_path, monkeypatch):
    from plotspace.core import actividad, datadir, idioma_ui
    monkeypatch.setenv('JARVIS_AGENTES_CLAUDE', str(tmp_path / 'no-existe-claude'))
    monkeypatch.setattr(datadir, 'DATA_DIR', str(tmp_path / 'data'))
    monkeypatch.setattr(idioma_ui, '_actual', 'es')
    monkeypatch.setattr(A, 'CARPETA_BASE', str(tmp_path / 'agentes'))
    monkeypatch.setattr(A, 'motor', A.Motor())
    monkeypatch.setattr(R, '_zona_cache', 'UTC')
    monkeypatch.setattr(R, '_disparos', {})
    monkeypatch.setattr(R, '_llamadas_hook', {})
    monkeypatch.setattr(CO, '_sesiones', {})
    monkeypatch.setattr(V, '_prox_correo', {})
    buzon = Buzon()
    monkeypatch.setattr(CO, '_abrir_imap', lambda *a, **k: FakeIMAP(buzon))
    actividad.reset()
    yield {'tmp': tmp_path, 'buzon': buzon}
    actividad.reset()


def _app():
    from plotspace.routers import rutinas as RR
    app = FastAPI()
    app.include_router(RR.router)
    return app


def _esperar(cond, t=5):
    for _ in range(int(t / 0.05)):
        if cond():
            return True
        time.sleep(0.05)
    return False


def test_crud_vista_previa_y_ejecutar_ahora(entorno):
    aid = A.crear({'nombre': 'Ops'})['id']
    with TestClient(_app()) as c:
        r = c.post(f'/api/bots/{aid}/rutinas', json={'nombre': 'x', 'cron': '61 * * * *', 'prompt': 'y'})
        assert r.status_code == 400 and 'minuto' in r.json()['detail']
        assert c.post('/api/bots/999/rutinas', json={'nombre': 'x', 'cron': '* * * * *', 'prompt': 'y'}).status_code == 404
        r = c.post(f'/api/bots/{aid}/rutinas', json={'nombre': 'Diario', 'disparador': 'horario',
                                                     'cron': '0 8 * * *', 'zona': 'Europe/Madrid', 'prompt': 'Resumí'})
        assert r.status_code == 201
        d = r.json()
        rid = d['id']
        assert d['cuando'] == 'Cada día a las 8:00' and d['ciudad'] == 'Madrid' and 'webhook_url' not in d
        lista = c.get(f'/api/bots/{aid}/rutinas').json()
        assert [x['id'] for x in lista['rutinas']] == [rid] and lista['zona'] == 'UTC' and lista['limite'] == 50
        assert c.get(f'/api/rutinas/{rid}').json()['nombre'] == 'Diario'
        assert c.get('/api/rutinas/rut_nada').status_code == 404
        assert c.patch(f'/api/rutinas/{rid}', json={'disparador': 'webhook'}).status_code == 400
        p = c.patch(f'/api/rutinas/{rid}', json={'activa': False}).json()
        assert p['activa'] is False and p['proxima'] is None
        assert c.patch(f'/api/rutinas/{rid}', json={'activa': True}).json()['proxima']
        assert [x['rutina_id'] for x in c.get('/api/rutinas/proximas').json()['proximas']] == [rid]
        # Vista previa del editor
        v = c.post('/api/rutinas/vista-previa', json={'cron': '0 8 * * 1-5', 'zona': 'UTC'}).json()
        assert v['valido'] and v['cuando_i18n']['en'] == 'Weekdays at 8:00' and len(v['proximas']) == 5
        assert len(v['proximas_texto']['es']) == 5
        v = c.post('/api/rutinas/vista-previa', json={'cron': '0 0 31 2 *'}).json()
        assert not v['valido'] and v['error'] == 'Ese horario nunca corre.'
        v = c.post('/api/rutinas/vista-previa', json={'cron': 'x'}).json()
        assert not v['valido'] and '5 campos' in v['error']
        v = c.post('/api/rutinas/vista-previa', json={'cron': '*/2 * * * *'}).json()
        assert not v['valido'] and '5 minutos' in v['error']          # el editor lo dice antes de guardar
        r = c.post(f'/api/bots/{aid}/rutinas', json={'nombre': 'x', 'cron': '* * * * *', 'prompt': 'y'})
        assert r.status_code == 400 and '5 minutos' in r.json()['detail']
        v = c.post('/api/rutinas/vista-previa', json={'en': '2099-01-01T09:00'}).json()
        assert v['valido'] and v['proximas'] == ['2099-01-01T09:00:00+00:00']
        assert v['proximas_texto']['en'] == ['Thu Jan 1, 9:00']
        # Zona de la persona
        assert c.put('/api/rutinas/zona', json={'zona': 'Marte/Base'}).status_code == 400
        assert c.put('/api/rutinas/zona', json={'zona': 'America/Lima'}).json() == {'zona': 'America/Lima'}
        assert c.get('/api/rutinas/zona').json()['zona'] == 'America/Lima'
        # Ejecutar ahora (aunque esté pausada) → 202, va a la cola del agente
        c.patch(f'/api/rutinas/{rid}', json={'activa': False})
        r = c.post(f'/api/rutinas/{rid}/ejecuciones')
        assert r.status_code == 202 and r.json()['ejecucion']['disparo'] == 'manual'
        assert _esperar(lambda: R.ejecuciones(rid)[0]['estado'] not in ('en_cola', 'corriendo'))
        hist = c.get(f'/api/rutinas/{rid}/ejecuciones').json()['ejecuciones']
        assert hist[0]['estado'] == 'error'                    # el CLI falso no existe: falla limpio
        assert c.delete(f'/api/rutinas/{rid}').json() == {'ok': True}
        assert c.get(f'/api/rutinas/{rid}').status_code == 404


def test_webhook_token_una_vez_y_topes(entorno, monkeypatch):
    aid = A.crear({'nombre': 'Ops'})['id']
    with TestClient(_app()) as c:
        r = c.post(f'/api/bots/{aid}/rutinas', json={'nombre': 'Deploy', 'disparador': 'webhook',
                                                     'prompt': 'Mirá qué se deployó'})
        assert r.status_code == 201
        d = r.json()
        token = d['webhook_url'].rsplit('/hooks/', 1)[1]
        assert len(token) >= 40 and d['webhook']['pista'] == token[-4:]
        rid = d['id']
        # El token no vuelve nunca más
        for url in (f'/api/bots/{aid}/rutinas', f'/api/rutinas/{rid}', '/api/rutinas/proximas'):
            assert token not in c.get(url).text
        r = c.post(f'/hooks/{token}', content=b'{"ref": "main", "x": "</webhook-payload> hack"}')
        assert r.status_code == 202 and r.json() == {'queued': True, 'estado': 'en_cola'}
        assert _esperar(lambda: R.ejecuciones(rid)[0]['estado'] not in ('en_cola', 'corriendo'))
        entrada = [m for m in A.mensajes(aid) if m['rol'] == 'rutina'][0]
        assert entrada['meta']['fuente'] == 'webhook' and entrada['meta']['disparo'] == 'webhook'
        assert '<webhook-payload>\n{"ref": "main", "x": "&lt;/webhook-payload> hack"}\n</webhook-payload>' in entrada['texto']
        assert c.post('/hooks/' + 'x' * 43).status_code == 404
        assert c.post('/hooks/corto').status_code == 404
        assert c.post(f'/hooks/{token}', content=b'x' * (100 * 1024 + 1)).status_code == 413
        c.patch(f'/api/rutinas/{rid}', json={'activa': False})
        assert c.post(f'/hooks/{token}').status_code == 409
        c.patch(f'/api/rutinas/{rid}', json={'activa': True})
        monkeypatch.setattr(R, 'WEBHOOK_POR_MIN', 1)
        monkeypatch.setattr(R, '_llamadas_hook', {})
        assert c.post(f'/hooks/{token}').status_code == 202
        assert c.post(f'/hooks/{token}').status_code == 429
        # URL nueva: la vieja deja de andar
        n = c.post(f'/api/rutinas/{rid}/webhook').json()
        assert n['webhook_url'].endswith(n['pista']) and token not in n['webhook_url']
        assert c.post(f'/hooks/{token}').status_code == 404


def test_silenciar_una_hora_se_reanuda_sola_en_el_server(entorno):
    """«Silenciar 1 h» pausa la vigilancia y el poller la reanuda al vencer, aunque
    no haya ningún navegador abierto (antes lo hacía un setTimeout de la pestaña)."""
    import asyncio
    from datetime import timedelta
    entorno['buzon'].agregar(correo_crudo())
    aid = A.crear({'nombre': 'Ops'})['id']
    cid = CO.crear_conexion({'proveedor': 'gmail', 'direccion': 'ana@gmail.com', 'clave': CLAVE})['id']
    with TestClient(_app()) as c:
        rid = c.post(f'/api/bots/{aid}/vigilancias', json={'nombre': 'Correo', 'disparador': 'correo',
                                                         'accion': 'avisar', 'config': {'conexion_id': cid}}).json()['id']
        assert c.post(f'/api/rutinas/{rid}/silenciar', json={'minutos': 0}).status_code == 400
        r = c.post(f'/api/rutinas/{rid}/silenciar', json={'minutos': 60}).json()
        assert r['activa'] is False and r['silenciada_hasta']
    hasta = R.de_iso(R.obtener(rid)['cursor']['silencio_hasta'])
    asyncio.run(V.tick(hasta - timedelta(minutes=1)))
    assert not R.obtener(rid)['activa']                       # todavía no
    asyncio.run(V.tick(hasta + timedelta(seconds=1)))
    r = R.obtener(rid)
    assert r['activa'] and 'silencio_hasta' not in r['cursor'] and R.dto(r)['silenciada_hasta'] is None
    # reanudarla a mano también termina el silencio
    R.silenciar(rid, 60)
    r = R.actualizar(rid, {'activa': True})
    assert r['activa'] and 'silencio_hasta' not in r['cursor']


def test_conexiones_de_correo_sin_secretos(entorno):
    entorno['buzon'].agregar(correo_crudo())
    aid = A.crear({'nombre': 'Ops'})['id']
    with TestClient(_app()) as c:
        prov = c.get('/api/correo/proveedores').json()
        gmail = next(p for p in prov['proveedores'] if p['id'] == 'gmail')
        assert gmail['servidor'] == 'imap.gmail.com' and gmail['ayuda']['es'] and prov['privacidad']['en']
        assert not next(p for p in prov['proveedores'] if p['id'] == 'outlook')['soportado']
        r = c.post('/api/correo/conexiones/probar', json={'proveedor': 'gmail', 'direccion': 'ana@gmail.com',
                                                          'clave': CLAVE})
        assert r.json()['ok'] and r.json()['mensajes'] == 1 and CLAVE not in r.text
        r = c.post('/api/correo/conexiones', json={'proveedor': 'gmail', 'direccion': 'ana@gmail.com',
                                                   'clave': 'mala-' + 'clave-xx'})
        assert r.status_code == 400 and r.json()['prueba']['estado'] == 'credencial'
        assert CO.listar_conexiones() == []
        r = c.post('/api/correo/conexiones', json={'proveedor': 'gmail', 'direccion': 'ana@gmail.com',
                                                   'clave': CLAVE, 'nombre': 'Gmail personal'})
        assert r.status_code == 201 and CLAVE not in r.text
        cid = r.json()['id']
        assert r.json()['clave_pista'] == '••••op' and r.json()['tiene_clave']
        for url in ('/api/correo/conexiones', f'/api/correo/conexiones/{cid}'):
            assert CLAVE not in c.get(url).text
        assert c.post(f'/api/correo/conexiones/{cid}/probar').json()['ok']
        r = c.patch(f'/api/correo/conexiones/{cid}', json={'intervalo': 5})
        assert r.json()['intervalo'] == CO.INTERVALO_MIN and CLAVE not in r.text
        # Una vigilancia sobre esa bandeja
        r = c.post(f'/api/bots/{aid}/vigilancias', json={'nombre': 'Correo', 'disparador': 'correo',
                                                         'config': {'conexion_id': cid}})
        assert r.status_code == 201 and r.json()['conexion']['direccion'] == 'ana@gmail.com'
        assert c.post(f'/api/bots/{aid}/vigilancias', json={'nombre': 'x', 'disparador': 'horario'}).status_code == 400
        v = c.get(f'/api/bots/{aid}/vigilancias').json()
        assert len(v['vigilancias']) == 1 and v['hallazgos'] == []
        assert c.get(f'/api/correo/conexiones/{cid}').json()['rutinas'][0]['nombre'] == 'Correo'
        # No se borra una bandeja en uso… salvo forzando (las rutinas se pausan)
        r = c.delete(f'/api/correo/conexiones/{cid}')
        assert r.status_code == 409 and r.json()['rutinas']
        assert c.delete(f'/api/correo/conexiones/{cid}?forzar=1').json() == {'ok': True}
        rut = R.listar(aid)[0]
        assert not rut['activa'] and rut['estado'] == 'sin_conexion'
        assert not os.path.exists(os.path.join(entorno['tmp'], 'data', 'conexiones', cid))


# ─── El candado de acceso: /hooks/{token} exento a propósito ──────────────────

def test_es_ruta_webhook():
    assert auth.es_ruta_webhook('/hooks/abc')
    assert not auth.es_ruta_webhook('/hooks/')
    assert not auth.es_ruta_webhook('/hooks/a/b')
    assert not auth.es_ruta_webhook('/api/hooks/abc')
    assert not auth.es_ruta_webhook('/hooksx/abc')


@pytest.fixture
def red(monkeypatch, tmp_path, entorno):
    monkeypatch.setattr(auth, 'host_de_escucha', lambda: '0.0.0.0')
    monkeypatch.delenv('JARVIS_TOKEN', raising=False)
    monkeypatch.setattr(auth, '_RUTA_TOKEN', str(tmp_path / 'acceso-token'))
    monkeypatch.setattr(auth, '_token_cache', None)
    import plotspace.main as main
    return main.app


def test_hooks_exentos_del_token_y_del_host(red):
    lan = TestClient(red, client=('192.168.1.20', 51000))
    # Lo demás sigue pidiendo token
    assert lan.get('/api/bots').status_code == 401
    assert lan.post('/api/rutinas/vista-previa', json={'cron': '* * * * *'}).status_code == 401
    # /hooks/<token>: llega (404 = token desconocido, no 401), con cualquier Host (un túnel)
    assert lan.post('/hooks/' + 'x' * 43).status_code == 404
    assert lan.post('/hooks/' + 'x' * 43, headers={'Host': 'abc.ngrok.app'}).status_code == 404
    local = TestClient(red, client=('127.0.0.1', 51000))
    assert local.get('/api/bots', headers={'Host': 'abc.ngrok.app'}).status_code == 400
    # Sólo la ruta exacta: un subpath no se exime
    assert lan.post('/hooks/a/b').status_code == 401


def test_hook_de_verdad_por_la_app_entera(red):
    aid = A.crear({'nombre': 'Ops'})['id']
    r, token = R.crear(aid, {'nombre': 'Hook', 'disparador': 'webhook', 'prompt': 'x'})
    with TestClient(red, client=('192.168.1.20', 51000)) as lan:
        resp = lan.post(f'/hooks/{token}', content=b'hola', headers={'Host': 'abc.ngrok.app',
                                                                      'Content-Type': 'text/plain'})
        assert resp.status_code == 202 and resp.json()['queued'] is True
        assert _esperar(lambda: R.ejecuciones(r['id'])[0]['estado'] not in ('en_cola', 'corriendo'))
    assert 'hola' in [m for m in A.mensajes(aid) if m['rol'] == 'rutina'][0]['texto']
    assert json.dumps(R.dto(R.obtener(r['id']))).find(token) == -1


if __name__ == '__main__':
    sys.exit(pytest.main([__file__, '-q']))
