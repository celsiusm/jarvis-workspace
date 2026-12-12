# plotspace/tests/test_agentes_computadora.py
"""«Esta computadora» de los Agentes (core/agentes_computadora + agentes_pc):
partes con switch (catálogo filtrado), diagnóstico con lo que falta, tarjetas
«Acción necesaria», recibos por turno, la pantalla de la persona (turno de
mouse/teclado entre agentes, una aprobación por tarea, freno de pánico,
capturas ≤1568 px) y la API /api/computadora. Todo con fakes: sin Chromium,
sin X, sin Windows."""
import asyncio
import base64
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

JPG = base64.b64encode(b'\xff\xd8\xff\xe0' + b'x' * 64).decode('ascii')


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
    monkeypatch.setattr(PC.computadoras, 'pantalla', PC.Pantalla())
    from plotspace.core import agentes_escritorio as ESC
    monkeypatch.setattr(ESC.escritorios, 'items', {})
    monkeypatch.setenv('JARVIS_AGENTES_INDICADOR', 'off')
    return {'tmp': tmp_path, 'eventos': eventos, 'datos': datos}


def _tipos(eventos):
    return [e['type'] for e in eventos]


# ─── Partes y catálogo ────────────────────────────────────────────────────────

def test_tu_pantalla_viene_apagada_y_lo_elegido_se_respeta(entorno):
    """«Tu pantalla» (el mouse y el teclado de la persona) es opt-in; navegador,
    escritorio virtual y terminales siguen prendidos. Lo que la persona ya eligió
    (el archivo tiene la clave) no se toca."""
    assert C.partes() == {'navegador': True, 'pantalla': False, 'escritorio': True, 'terminales': True}
    assert not C.parte_activa('pantalla')
    (entorno['datos'] / 'agentes-computadora.json').write_text('{"pantalla": true, "navegador": false}')
    C.olvidar_cache()
    assert C.partes() == {'navegador': False, 'pantalla': True, 'escritorio': True, 'terminales': True}
    (entorno['datos'] / 'agentes-computadora.json').write_text('{"navegador": true}')     # nunca la eligió
    C.olvidar_cache()
    assert C.partes()['pantalla'] is False
    d = C.diagnostico_de(lambda b: None, {}, False)
    assert {p['id']: p['activa'] for p in d['partes']}['pantalla'] is False


def test_partes_persisten_y_filtran_el_catalogo(entorno, monkeypatch):
    C.guardar_partes({'pantalla': True})                         # la persona la prendió
    assert C.partes() == {'navegador': True, 'pantalla': True, 'escritorio': True, 'terminales': True}
    monkeypatch.setattr(H, 'backend_pantalla', lambda: 'x11')
    monkeypatch.setattr(C, 'disponible', lambda p: C.parte_activa(p))
    a = A.crear({'nombre': 'Ana', 'computadora': True})
    nombres = {t['name'] for t in H.catalogo(a)}
    assert {'navegador_ver', 'navegador_pestanas', 'navegador_dialogo', 'pantalla_click', 'escritorio_ver',
            'escritorio_abrir_app', 'terminal_tarea', 'proyectos_ver', 'terminal_estado'} <= nombres

    C.guardar_partes({'navegador': False, 'escritorio': False, 'otra': True})
    C.olvidar_cache()                                              # se relee de disco
    assert C.partes() == {'navegador': False, 'pantalla': True, 'escritorio': False, 'terminales': True}
    nombres = {t['name'] for t in H.catalogo(a)}
    assert not any(n.startswith(('navegador_', 'escritorio_')) for n in nombres)
    assert 'pantalla_ver' in nombres and 'recordar' in nombres
    assert 'pantalla_ver' not in {t['name'] for t in H.catalogo({**a, 'computadora': False})}

    async def correr():           # una parte apagada a mitad de turno: la llamada se rechaza
        r = await H.llamar(A.motor, a, 'navegador_abrir', {'url': 'https://x.org'})
        assert r['isError'] and 'apagó esa parte' in r['content'][0]['text']
    asyncio.run(correr())


def test_sistema_habla_de_lo_que_hay(entorno, monkeypatch):
    monkeypatch.setattr(C, 'disponible', lambda p: p in ('escritorio', 'terminales'))
    a = A.crear({'nombre': 'Ana'})
    s = A.sistema_de(a, '/tmp/x')
    assert 'navegador_*' in s and 'ESCRITORIO VIRTUAL' in s and 'terminal_tarea' in s
    C.guardar_partes({'navegador': False})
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


def test_diagnostico_dice_que_falta_y_como_instalarlo():
    d = C.diagnostico_de(_which({'tmux'}), {'HOME': '/nada'}, wsl=False, existe=lambda p: False)
    partes = {p['id']: p for p in d['partes']}
    assert partes['navegador']['disponible'] is False and partes['navegador']['instalar'] == C.INSTALAR_CHROMIUM
    esc = partes['escritorio']
    assert not esc['disponible'] and {f['id'] for f in esc['faltan']} == {'xvfb', 'xdotool', 'imagemagick'}
    assert esc['instalar'] == 'sudo apt install xvfb openbox x11-utils xdotool imagemagick'
    pan = partes['pantalla']
    assert pan['backend'] is None and {'display', 'xdotool', 'imagemagick'} == {f['id'] for f in pan['faltan']}
    assert pan['nota'] and 'X11' in pan['nota']
    assert partes['terminales']['disponible'] and partes['terminales']['instalar'] is None
    assert {c['id'] for c in d['checks']} >= {'chromium', 'xvfb', 'powershell', 'display', 'tmux'}

    todo = {'Xvfb', 'xdotool', 'import', 'openbox', 'notify-send', 'tmux', 'chromium'}
    d = C.diagnostico_de(_which(todo), {'DISPLAY': ':0'}, wsl=False, existe=lambda p: False)
    partes = {p['id']: p for p in d['partes']}
    assert all(p['disponible'] for p in partes.values())
    assert partes['pantalla']['backend'] == 'x11' and partes['navegador']['faltan'] == []

    d = C.diagnostico_de(_which({'tmux'}), {}, wsl=True, existe=lambda p: False)
    pan = {p['id']: p for p in d['partes']}['pantalla']
    assert pan['backend'] is None and pan['faltan'][0]['id'] == 'powershell' and 'WSL' in pan['nota']
    d = C.diagnostico_de(_which({'powershell.exe'}), {}, wsl=True, existe=lambda p: False)
    assert {p['id']: p for p in d['partes']}['pantalla']['backend'] == 'wsl'
    d = C.diagnostico_de(_which(todo), {'DISPLAY': ':0', 'JARVIS_AGENTES_PANTALLA': 'off'}, wsl=False,
                         existe=lambda p: False)
    assert not {p['id']: p for p in d['partes']}['pantalla']['disponible']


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


def test_script_del_indicador_y_notify():
    s = PC.script_indicador('Jarvis · Ana está usando tu pantalla')
    assert 'TopMost=$true' in s and 'GetAsyncKeyState(0x1B)' in s and "WriteLine('PARAR')" in s
    assert 'BeginRead' in s and 'IsCompleted' in s                      # se cierra al cerrarle el stdin
    b64 = s.split("FromBase64String('")[1].split("'")[0]
    assert base64.b64decode(b64).decode() == 'Jarvis · Ana está usando tu pantalla'
    assert PC.argv_notify('hola')[0] == 'notify-send' and PC.argv_notify('hola')[-1] == 'hola'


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


# ─── La pantalla de la persona ───────────────────────────────────────────────

def test_turno_de_mouse_y_teclado_entre_agentes(entorno):
    p = PC.computadoras.pantalla
    cambios = []

    async def on_cambio(dueno, nombre):
        cambios.append((dueno, nombre))
    p.on_cambio = on_cambio

    async def correr():
        await p.adquirir(1, 'Ana')
        assert p.en_uso_por() == {'id': 1, 'nombre': 'Ana'}
        await p.adquirir(1, 'Ana')                        # renovar no avisa de nuevo
        with pytest.raises(RuntimeError, match='Ana'):
            await p.adquirir(2, 'Leo', espera=0.3)       # Leo espera y se rinde
        t = asyncio.create_task(p.adquirir(2, 'Leo', espera=5))
        await asyncio.sleep(0.4)
        assert not t.done()
        await p.fin_de_tarea(1)                           # Ana terminó su tarea → suelta
        await asyncio.wait_for(t, 3)
        assert p.en_uso_por()['id'] == 2
        p.dueno_ts -= PC.LEASE_PANTALLA_S + 1             # Leo dejó de usarla: vence sola
        assert p.en_uso_por() is None
        await p.adquirir(1, 'Ana', espera=0)
        assert p.dueno == 1
    asyncio.run(correr())
    assert cambios[0] == (1, 'Ana') and (None, '') in cambios and (2, 'Leo') in cambios


def test_freno_de_panico_y_una_aprobacion_por_tarea(entorno, monkeypatch):
    C.guardar_partes({'pantalla': True})                         # opt-in: la persona la prendió
    ev = entorno['eventos']
    m = A.motor
    a = A.crear({'nombre': 'Ana', 'computadora': True})
    aid = a['id']
    acciones = []

    async def accion(tipo, args):
        acciones.append(tipo)
        return 'hecho'

    async def capturar():
        return JPG, 100, 50
    p = PC.computadoras.pantalla
    monkeypatch.setattr(p, 'accion', accion)
    monkeypatch.setattr(p, 'capturar', capturar)

    async def correr():
        m._turnos[aid] = {'mensaje_id': 1}
        m._tarea_ok[aid] = set()
        # Una aprobación «una vez» en la pantalla vale para el resto de la tarea.
        t = asyncio.create_task(m.permiso(aid, {'tool_name': 'mcp__jarvis__pantalla_click', 'input': {'x': 1, 'y': 2}}))
        for _ in range(100):
            if m.pendientes(aid):
                break
            await asyncio.sleep(0.02)
        assert m.pendientes(aid)[0]['categoria'] == 'escritorio'
        m.responder(aid, m.pendientes(aid)[0]['id'], 'una')
        assert (await t)['behavior'] == 'allow'
        assert (await m.permiso(aid, {'tool_name': 'mcp__jarvis__pantalla_tecla', 'input': {}}))['behavior'] == 'allow'

        r = await H.llamar(m, a, 'pantalla_click', {'x': 1, 'y': 2})
        assert not r.get('isError') and acciones == ['click'] and p.dueno == aid

        frenados = await C.parar_pantalla()
        assert frenados == [aid] and p.en_uso_por() is None and p.parada(aid)
        assert 'escritorio' not in m._tarea_ok[aid]
        assert any(e['type'] == 'pantalla_parada' and e['agentes'] == [aid] for e in ev)
        assert any((x['meta'] or {}).get('tipo') == 'pantalla_parada' for x in A.mensajes(aid))
        r = await H.llamar(m, a, 'pantalla_tecla', {'tecla': 'enter'})
        assert r['isError'] and 'paró' in r['content'][0]['text'] and acciones == ['click']
        assert (await m.permiso(aid, {'tool_name': 'mcp__jarvis__pantalla_click', 'input': {}}))['behavior'] == 'deny'

        # Termina la tarea: el freno se levanta para la próxima.
        await C._on_evento({'type': 'agente_estado', 'agente_id': aid, 'estado': 'libre'})
        assert not p.parada(aid)
    asyncio.run(correr())


def test_recibo_de_la_pantalla_reusa_la_ultima_captura(entorno, monkeypatch):
    C.guardar_partes({'pantalla': True})                         # opt-in: la persona la prendió
    a = A.crear({'nombre': 'Ana', 'computadora': True})
    aid = a['id']
    p = PC.computadoras.pantalla
    capturas = []

    async def accion(tipo, args):
        return 'ok'

    async def capturar():
        capturas.append(1)
        return JPG, 10, 10
    monkeypatch.setattr(p, 'accion', accion)
    monkeypatch.setattr(p, 'capturar', capturar)
    p.ultima = JPG

    async def correr():
        A.motor._turnos[aid] = {'mensaje_id': 7}
        await H.llamar(A.motor, a, 'pantalla_escribir', {'texto': 'hola'})
    asyncio.run(correr())
    assert len(capturas) == 1                                  # sólo la de «después»
    acc = C.recibo(aid, 7)['acciones'][0]
    assert acc['antes'] and acc['despues'] and acc['fuente'] == 'pantalla'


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
    assert r['host']['nombre'] and {p['id'] for p in r['partes']} == set(C.PARTES)
    r = c.put('/api/computadora', json={'pantalla': False}).json()
    assert {p['id']: p['activa'] for p in r['partes']}['pantalla'] is False
    assert C.partes()['pantalla'] is False
    d = c.get('/api/computadora/diagnostico').json()
    assert d['checks'] and d['partes'] and d['host']
    assert c.post('/api/computadora/parar', json={}).json() == {'parados': []}

    aid = A.crear({'nombre': 'Ana'})['id']
    monkeypatch.setattr('plotspace.core.agentes_escritorio.faltantes', lambda which=None: ['Xvfb'])
    e = c.get(f'/api/bots/{aid}/computadora').json()['escritorio']
    assert e['disponible'] is False and e['faltan'] == ['Xvfb'] and e['display'] == f':{100 + aid}'
    r = c.post(f'/api/bots/{aid}/escritorio-propio', json={'accion': 'iniciar'})
    assert r.status_code == 409 and 'apt install' in r.json()['detail']
    assert c.post(f'/api/bots/{aid}/escritorio-propio', json={'accion': 'x'}).status_code == 400
    info = c.get(f'/api/bots/{aid}/computadora').json()
    assert set(info) >= {'navegador', 'pantalla', 'escritorio', 'terminales', 'partes', 'avisos'}
    assert info['navegador']['pestanas'] == [] and info['pantalla']['en_uso_por'] is None
    assert c.post(f'/api/bots/{aid}/navegador/dialogo', json={'accion': 'aceptar'}).status_code == 404
    assert c.post(f'/api/bots/{aid}/navegador/pestana', json={'n': 0}).status_code == 409
    r = c.post(f'/api/bots/{aid}/control', json={'accion': 'tomar', 'fuente': 'escritorio'}).json()
    assert r == {'quien': 'persona', 'fuente': 'escritorio'}
    lista = c.get('/api/bots').json()['agentes'][0]
    assert lista['escritorio']['control'] == 'persona' and lista['pantalla_en_uso'] is False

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
    assert c.post('/api/bots/999/escritorio-propio', json={'accion': 'detener'}).status_code == 404


if __name__ == '__main__':
    sys.exit(pytest.main([__file__, '-q']))
