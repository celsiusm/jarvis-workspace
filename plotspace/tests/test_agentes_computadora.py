# plotspace/tests/test_agentes_computadora.py
"""La computadora de los Agentes (core/agentes_computadora + agentes_pc): partes con
switch (catálogo filtrado), qué falta en la máquina, tarjetas «Acción necesaria»,
recibos por turno y la API /api/computadora. Todo con fakes: sin Chromium ni X."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.core import agentes as A
from plotspace.core import agentes_computadora as C
from plotspace.core import agentes_herramientas as H
from plotspace.core import agentes_pc as PC

JPG = b'\xff\xd8\xff\xe0' + b'x' * 64


@pytest.fixture()
def entorno(tmp_path, monkeypatch):
    datos = tmp_path / 'data'
    datos.mkdir()
    ruta = lambda *p: str(datos.joinpath(*p))
    monkeypatch.setattr(C, 'ruta_data', ruta)
    monkeypatch.setattr(PC, 'ruta_data', ruta)
    monkeypatch.setattr(C, '_cache', None)
    monkeypatch.setattr(C, '_avisos', {})
    monkeypatch.setattr(A, 'CARPETA_BASE', str(tmp_path / 'agentes'))
    monkeypatch.setattr(A, 'motor', A.Motor())
    eventos = []

    async def emitir(d):
        eventos.append(d)
    A.motor.emitir = emitir
    from plotspace.core import agentes_escritorio as ESC
    monkeypatch.setattr(ESC.escritorios, 'items', {})
    return {'tmp': tmp_path, 'eventos': eventos, 'datos': datos}


def _tipos(eventos):
    return [e['type'] for e in eventos]


# ─── Partes y catálogo ────────────────────────────────────────────────────────

def test_partes_persisten_y_filtran_el_catalogo(entorno, monkeypatch):
    monkeypatch.setattr('plotspace.core.agentes_escritorio.faltantes', lambda *a, **k: [])
    assert C.partes() == {'computadora': True, 'terminales': True}
    a = A.crear({'nombre': 'Ana', 'toca': 'maquina'})
    nombres = {t['name'] for t in H.catalogo(a)}
    assert {'navegador_ver', 'escritorio_abrir_app', 'terminal_tarea', 'proyectos_ver'} <= nombres
    # Encerrado en su computadora: ninguna terminal de Jarvis (trabajan con todo tu acceso).
    assert not {t['name'] for t in H.catalogo({**a, 'toca': 'computadora'})} & {'terminal_tarea', 'proyectos_ver'}
    C.guardar_partes({'computadora': False, 'otra': True})
    C.olvidar_cache()                                              # se relee de disco
    assert C.partes() == {'computadora': False, 'terminales': True}
    nombres = {t['name'] for t in H.catalogo(a)}
    assert not any(n.startswith(('navegador_', 'escritorio_')) for n in nombres) and 'recordar' in nombres

    async def correr():           # una parte apagada a mitad de turno: la llamada se rechaza
        r = await H.llamar(A.motor, a, 'navegador_abrir', {'url': 'https://x.org'})
        assert r['isError'] and 'apagó eso' in r['content'][0]['text']
    asyncio.run(correr())


def test_lo_elegido_antes_se_respeta(entorno):
    """El archivo de antes traía navegador y escritorio por separado."""
    f = entorno['datos'] / 'agentes-computadora.json'
    for texto, espera in (('{"navegador": false, "escritorio": false}', False), ('{"navegador": true, "pantalla": true}', True)):
        f.write_text(texto)
        C.olvidar_cache()
        assert C.partes()['computadora'] is espera


def test_sistema_habla_de_lo_que_hay(entorno, monkeypatch):
    a = A.crear({'nombre': 'Ana'})
    monkeypatch.setattr('plotspace.core.agentes_escritorio.faltantes', lambda *a, **k: ['Xvfb'])
    s = A.sistema_de(a, '/tmp/x')
    assert 'navegador_*' in s and 'escritorio_ver' not in s and 'terminal_tarea' not in s
    assert 'Sólo podés tocar ' + a['carpeta'] in s                  # sabe hasta dónde llega
    monkeypatch.setattr('plotspace.core.agentes_escritorio.faltantes', lambda *a, **k: [])
    assert 'escritorio_ver' in A.sistema_de(a, '/tmp/x')
    s = A.sistema_de({**a, 'toca': 'maquina'}, '/tmp/x')
    assert 'terminal_tarea' in s and 'Sólo podés tocar' not in s
    C.guardar_partes({'computadora': False})
    assert 'navegador_*' not in A.sistema_de(a, '/tmp/x')

def test_agente_con_proyecto_trabaja_en_su_ruta(entorno, tmp_path):
    """(Arreglo) la tabla projects tiene ruta/nombre, no path/name."""
    from plotspace.core.database import get_db
    conn = get_db()
    conn.execute("INSERT INTO projects (id,nombre,ruta,fecha_creacion,ultimo_acceso) VALUES (5,'Web',?,'x','x')",
                 (str(tmp_path),))
    conn.commit()
    conn.close()
    a = A.crear({'nombre': 'Ana', 'project_id': 5})
    assert a['directorio'] == str(tmp_path) and a['proyecto'] == 'Web'


# ─── Diagnóstico ──────────────────────────────────────────────────────────────

def _which(tiene):
    return lambda b: f'/usr/bin/{b}' if b in tiene else None


def test_que_puede_esta_maquina():
    ais = {'ok': True, 'faltan': [], 'instalar': None, 'motivo': ''}

    def e(plataforma, tiene, chromium='/c', pillow=True):
        return C.estado_de(plataforma, _which(tiene), chromium, pillow, ais, {'computadora': True})['computadora']
    assert e('linux', {'Xvfb', 'openbox', 'xterm'}) == {'modo': 'escritorio', 'faltan': [], 'instalar': None}
    r = e('linux', {'openbox'})                                     # sin Xvfb: el navegador igual anda
    assert r['modo'] == 'navegador' and r['faltan'] == ['Xvfb'] and r['instalar'] == 'sudo apt install xvfb openbox xterm'
    assert e('linux', {'Xvfb', 'openbox'})['faltan'] == ['xterm']   # hay escritorio, falta la terminal
    assert 'pillow' in e('linux', {'Xvfb', 'openbox'}, pillow=False)['instalar']
    assert e('darwin', set()) == {'modo': 'navegador', 'faltan': [], 'instalar': None}     # en macOS no hay qué instalar
    assert e('linux', {'Xvfb', 'openbox'}, chromium=None)['instalar'] == C.INSTALAR_CHROMIUM


# ─── «Necesita a la persona» (puras) ──────────────────────────────────────────

def test_detectar_necesidad():
    D = PC.detectar_necesidad
    assert D('https://example.com/', 'Just a moment...')['tipo'] == 'verificacion'
    assert D('https://www.google.com/sorry/index?continue=x', 'Google')['tipo'] == 'verificacion'
    assert D('https://x.org/', 'Inicio', 'Please verify you are human to continue')['tipo'] == 'verificacion'
    assert D('https://github.com/login', 'Sign in to GitHub', '', password=True)['tipo'] == 'login'
    assert D('https://github.com/login', 'Sign in to GitHub', '', password=False) is None   # sin campo
    assert D('https://accounts.google.com/v3/signin/identifier', 'Iniciar sesión')['tipo'] == 'login'
    assert 'github.com' in D('https://github.com/login', '', '', True)['motivo']
    assert D('https://github.com/anthropics', 'GitHub', 'repos', password=False) is None
    assert D('about:blank', 'captcha') is None
    assert D('https://shop.com/cuenta', 'Iniciá sesión', '', password=True)['tipo'] == 'login'


# ─── «Acción necesaria» ───────────────────────────────────────────────────────

def test_tarjeta_accion_necesaria_se_crea_una_vez_y_se_resuelve(entorno):
    ev = entorno['eventos']
    aid = A.crear({'nombre': 'Ana'})['id']

    async def correr():
        nec = {'tipo': 'login', 'motivo': 'Hay que iniciar sesión en github.com.', 'url': 'https://github.com/login',
               'sitio': 'github.com', 'titulo': 'Sign in'}
        await C.on_aviso(aid, 'navegador', 'pagina', nec)
        await C.on_aviso(aid, 'navegador', 'pagina', dict(nec))          # el mismo: no se repite
        tarjetas = [m for m in A.mensajes(aid) if (m['meta'] or {}).get('tipo') == 'accion_necesaria']
        assert len(tarjetas) == 1
        m = tarjetas[0]
        assert m['rol'] == 'aviso' and m['meta']['necesidad'] == 'login' and m['meta']['sitio'] == 'github.com'
        assert m['meta']['resuelta'] is False and 'github.com' in m['texto']
        assert _tipos(ev).count('agente_accion_necesaria') == 1
        nec_ev = next(e for e in ev if e['type'] == 'agente_accion_necesaria')
        assert nec_ev['mensaje_id'] == m['id'] and nec_ev['necesidad'] == 'login'
        assert C.avisos_pendientes(aid) == [{'fuente': 'navegador', 'grupo': 'pagina', 'mensaje_id': m['id']}]

        await C.on_aviso(aid, 'navegador', 'pagina', None)                # ya no hace falta
        m = next(x for x in A.mensajes(aid) if x['id'] == m['id'])
        assert m['meta']['resuelta'] is True
        assert 'agente_accion_resuelta' in _tipos(ev) and 'agente_mensaje_actualizado' in _tipos(ev)
        assert C.avisos_pendientes(aid) == []

        # Un diálogo es otro grupo: convive con la necesidad de la página.
        await C.on_aviso(aid, 'navegador', 'dialogo', {'tipo': 'dialogo', 'motivo': 'confirm: ¿Seguro?',
                                                       'dialogo': {'tipo': 'confirm', 'mensaje': '¿Seguro?'}})
        await C.on_aviso(aid, 'navegador', 'pagina', {'tipo': 'verificacion', 'url': 'https://x.org'})
        assert len(C.avisos_pendientes(aid)) == 2
        d = [m for m in A.mensajes(aid) if (m['meta'] or {}).get('necesidad') == 'dialogo'][0]
        assert d['meta']['dialogo']['mensaje'] == '¿Seguro?'
    asyncio.run(correr())


# ─── Recibos ──────────────────────────────────────────────────────────────────

def test_recibos_del_turno(entorno):
    ev = entorno['eventos']
    a = A.crear({'nombre': 'Ana'})
    aid = a['id']
    yo = A.guardar_mensaje(aid, 'yo', 'abrí github')

    async def correr():
        # Sin turno en curso: corre la acción y no deja recibo.
        assert await C.con_recibo(aid, 'navegador_click', {}, 'navegador', _cap(), _acc('hecho')) == 'hecho'
        assert C.listar_recibos(aid) == []
        A.motor._turnos[aid] = {'mensaje_id': yo['id']}
        r = await C.con_recibo(aid, 'navegador_click', {'ref': 3, 'motivo': 'x' * 400}, 'navegador',
                               _cap(), _acc('Clic hecho.'))
        assert r == 'Clic hecho.'
        with pytest.raises(RuntimeError):
            await C.con_recibo(aid, 'escritorio_tecla', {'tecla': 'f4'}, 'escritorio', _cap(None), _falla())
        (lista,) = C.listar_recibos(aid)
        assert lista['turno'] == yo['id'] and lista['acciones'] == 2 and lista['respuesta_id'] is None
        rec = C.recibo(aid, yo['id'])
        a1, a2 = rec['acciones']
        assert a1['herramienta'] == 'navegador_click' and a1['ok'] and a1['antes'] == '001-antes.jpg'
        assert a1['despues_url'] == f'/api/bots/{aid}/recibos/{yo["id"]}/img/001-despues.jpg'
        assert len(a1['args']['motivo']) < 310
        assert a2['ok'] is False and a2['antes'] is None and a2['fuente'] == 'escritorio'
        exp = C.recibo(aid, yo['id'], imagenes=True)
        assert exp['acciones'][0]['antes_img'].startswith('data:image/jpeg;base64,')
        assert C.ruta_imagen(aid, yo['id'], '001-antes.jpg')
        assert C.ruta_imagen(aid, yo['id'], '../../secreto') is None
        assert C.ruta_imagen(aid, yo['id'], '009-antes.jpg') is None

        # La respuesta del agente queda enlazada a su recibo (listener del broadcaster).
        resp = A.guardar_mensaje(aid, 'agente', 'Listo')
        await C._on_evento({'type': 'agente_mensaje', 'agente_id': aid, 'mensaje': resp})
        assert C.listar_recibos(aid)[0]['respuesta_id'] == resp['id']
        m = next(x for x in A.mensajes(aid) if x['id'] == resp['id'])
        assert m['meta']['recibo'] == yo['id'] and m['meta']['recibo_acciones'] == 2
        assert any(e['type'] == 'agente_recibo' and e['turno'] == yo['id'] for e in ev)
    asyncio.run(correr())


def test_recibos_se_podan(entorno, monkeypatch):
    monkeypatch.setattr(C, 'RECIBOS_MAX_TURNOS', 2)
    aid = A.crear({'nombre': 'Ana'})['id']

    async def correr():
        for turno in (10, 11, 12):
            A.motor._turnos[aid] = {'mensaje_id': turno}
            await C.con_recibo(aid, 'navegador_click', {}, 'navegador', _cap(None), _acc('ok'))
    asyncio.run(correr())
    assert [r['turno'] for r in C.listar_recibos(aid)] == [12, 11]


def _cap(img=JPG):
    async def f():
        return img
    return f


def _acc(r):
    async def f():
        return r
    return f


def _falla():
    async def f():
        raise RuntimeError('no')
    return f


# ─── API ──────────────────────────────────────────────────────────────────────

def _cliente():
    from plotspace.routers import agentes as R
    from plotspace.routers import agentes_computadora as RC
    R.motor = A.motor
    app = FastAPI()
    app.include_router(RC.router)
    app.include_router(R.router)
    return TestClient(app)


def test_api_computadora(entorno, monkeypatch):
    c = _cliente()
    r = c.get('/api/computadora').json()
    assert set(r) == {'computadora', 'aislamiento', 'terminales', 'partes'}
    assert c.put('/api/computadora', json={'terminales': False}).json()['partes'] == {'computadora': True, 'terminales': False}

    monkeypatch.setattr('plotspace.core.agentes_escritorio.faltantes', lambda *a, **k: ['Xvfb'])
    monkeypatch.setattr(C, '_chromium_encontrado', lambda *a: '/c')
    aid = A.crear({'nombre': 'Ana'})['id']
    info = c.get(f'/api/bots/{aid}/computadora').json()
    assert info['modo'] == 'navegador' and info['faltan'] == ['Xvfb'] and 'apt install' in info['instalar']
    assert info['prendida'] is False and info['control'] == 'agente'
    assert c.post(f'/api/bots/{aid}/computadora', json={'accion': 'x'}).status_code == 400
    assert c.post(f'/api/bots/{aid}/computadora', json={'accion': 'apagar'}).json() == {'ok': True}
    assert c.post(f'/api/bots/{aid}/navegador/dialogo', json={'accion': 'aceptar'}).status_code == 404
    assert c.post(f'/api/bots/{aid}/navegador/pestana', json={'n': 0}).status_code == 409
    assert c.post(f'/api/bots/{aid}/control', json={'accion': 'tomar'}).json() == {'quien': 'persona'}
    assert c.get('/api/bots').json()['agentes'][0]['computadora'] == {'prendida': False, 'control': 'persona'}
    assert c.post(f'/api/bots/{aid}/control', json={'accion': 'devolver'}).json() == {'quien': 'agente'}

    assert c.get(f'/api/bots/{aid}/recibos').json() == {'recibos': []}
    assert c.get(f'/api/bots/{aid}/recibos/5').status_code == 404
    assert c.get(f'/api/bots/{aid}/recibos/5/img/..%2Fx').status_code == 404
    A.motor._turnos[aid] = {'mensaje_id': 5}
    asyncio.run(C.con_recibo(aid, 'navegador_click', {}, 'navegador', _cap(), _acc('ok')))
    assert c.get(f'/api/bots/{aid}/recibos').json()['recibos'][0]['turno'] == 5
    img = c.get(f'/api/bots/{aid}/recibos/5/img/001-antes.jpg')
    assert img.status_code == 200 and img.headers['content-type'] == 'image/jpeg'
    assert c.get(f'/api/bots/{aid}/recibos/5?imagenes=1').json()['acciones'][0]['antes_img'].startswith('data:')
    assert c.get(f'/api/bots/{aid}/delegaciones').json() == {'delegaciones': []}
    assert c.post('/api/bots/999/computadora', json={'accion': 'apagar'}).status_code == 404


if __name__ == '__main__':
    sys.exit(pytest.main([__file__, '-q']))
