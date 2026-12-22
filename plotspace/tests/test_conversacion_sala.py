"""The room of an open Chat: what it tells, and what it closes when the terminal went ahead on its own."""
import asyncio
import json

import pytest

from plotspace.core import liveness, pane_capture
from plotspace.core.conversacion import envio, pendientes, sala, vinculo

R = '─' * 60
LIBRE = f'● Listo.\n\n{R}\n❯ \n{R}\n  ⏸ manual mode on · ? for shortcuts\n'
MENU = 'Do you want to proceed?\n\n❯ 1. Yes\n  2. No\n\nEsc to cancel\n'
VISOR = 'Showing detailed transcript · ctrl+o to toggle\n'
SESION = 'a' * 8 + '-0000-4000-8000-' + '0' * 12


def persona(texto, u='u1'):
    return {'type': 'user', 'uuid': u, 'timestamp': '2026-01-01T00:00:00Z', 'message': {'role': 'user', 'content': texto}}


def usa(i='t1', orden='npm test'):
    return {'type': 'assistant', 'uuid': 'a-' + i, 'timestamp': '2026-01-01T00:00:01Z',
            'message': {'model': 'm', 'content': [{'type': 'tool_use', 'id': i, 'name': 'Bash', 'input': {'command': orden}}]}}


def resultado(i='t1'):
    return {'type': 'user', 'uuid': 'r-' + i, 'timestamp': '2026-01-01T00:00:02Z', 'toolUseResult': {'stdout': 'ok', 'stderr': ''},
            'message': {'role': 'user', 'content': [{'type': 'tool_result', 'tool_use_id': i, 'content': 'ok'}]}}


@pytest.fixture
def mundo(tmp_path, monkeypatch):
    class Mundo:
        pantalla, estado, sesion, comando = LIBRE, 'idle', SESION, 'claude'
        ruta = tmp_path / 'a.jsonl'

        def dice(self, *filas, ruta=None):
            with open(ruta or self.ruta, 'a', encoding='utf-8') as f:
                f.writelines(json.dumps(x) + '\n' for x in filas)

        def correr(self, guion):
            async def f():
                s = sala._salas[4] = sala.Sala(4, 'claude', SESION)
                c = await s.entrar()
                try:
                    await guion(s, c)
                finally:
                    await s.salir(c)
            asyncio.run(f())

        async def mirar(self, s, veces=1):
            for _ in range(veces):
                s._t_pantalla = s._t_vinculo = 0.0
                await s._mirar()

    m = Mundo()
    m.dice(persona('hola'))
    monkeypatch.setattr(vinculo, 'ficha', lambda tid: {'cli': 'claude', 'sesion': SESION, 'ruta_proyecto': '/p', 'project_id': 1, 'nombre': 'API'})
    monkeypatch.setattr(vinculo, 'actual', lambda tid, cli, g: {'sesion': m.sesion, 'ruta': str(m.ruta), 'archivo': None})
    monkeypatch.setattr(vinculo, 'estado_de', lambda a: m.estado)
    monkeypatch.setattr(liveness, 'panes_ahora', lambda *a, **k: {4: m.comando})

    async def capturar(tid, ttl=0):
        return m.pantalla
    monkeypatch.setattr(pane_capture, 'capturar', capturar)
    monkeypatch.setattr(sala, 'TICK_S', 60)              # the test looks when it wants to
    monkeypatch.setattr(sala, '_salas', {})
    monkeypatch.setattr(pendientes, '_vivos', {})
    return m


def recibido(c, tipo):
    out = []
    while not c.cola.empty():
        out.append(c.cola.get_nowait())
    return [x for x in out if x['type'] == tipo]


def pide(orden='npm test', sesion=SESION):
    return pendientes.registrar(4, {'tool_name': 'Bash', 'tool_input': {'command': orden}, 'session_id': sesion})


def test_al_entrar_recibe_todo_y_despues_solo_lo_nuevo(mundo):
    async def guion(s, c):
        i = recibido(c, 'inicio')[0]
        assert [x['texto'] for x in i['items']] == ['hola'] and i['actividad']['fase'] == 'libre' and i['pendiente'] is None
        mundo.dice(usa())
        mundo.estado = 'busy'
        await mundo.mirar(s)
        assert [o['item']['id'] for m in recibido(c, 'ops') for o in m['ops'] if o['op'] == 'poner'] == ['t1']
        assert s.actividad['fase'] == 'trabajando'
    mundo.correr(guion)
    assert not sala.mirando(4)


def test_un_permiso_se_pega_a_su_paso_y_se_cierra_si_lo_contestaron_en_la_terminal(mundo):
    async def guion(s, c):
        mundo.dice(usa('t0', 'ls'), usa())
        mundo.pantalla = MENU
        p = pide()
        await mundo.mirar(s)
        assert (s.pendiente['id'], s.pendiente['via'], s.pendiente['paso_id'], s.actividad['fase']) == (p.id, 'hook', 't1', 'esperando')
        mundo.dice(resultado())
        await mundo.mirar(s)
        assert p.salida == {} and s.pendiente is None        # the screen still shows the old dialog: not offered again
    mundo.correr(guion)


def test_varios_a_la_vez_van_de_a_uno(mundo):
    async def guion(s, c):
        mundo.dice(usa('t1', 'ls'), usa('t2', 'ls'))
        a, b = pide('ls'), pide('ls')
        await mundo.mirar(s)
        assert (s.pendiente['id'], s.pendiente['mas']) == (a.id, 1) and {a.paso_id, b.paso_id} == {'t1', 't2'}
    mundo.correr(guion)


def test_al_irse_el_ultimo_nadie_queda_esperando(mundo):
    pedidos = []

    async def guion(s, c):
        pedidos.append(pide())
        await mundo.mirar(s)
    mundo.correr(guion)
    assert pedidos[0].salida == {}


def test_lo_que_solo_se_ve_en_la_pantalla(mundo):
    async def guion(s, c):
        mundo.pantalla = MENU
        await mundo.mirar(s)
        assert (s.pendiente['via'], s.pendiente['clase'], [o['tecla'] for o in s.pendiente['opciones']]) == ('teclas', 'menu', ['1', '2'])
        mundo.pantalla = VISOR
        await mundo.mirar(s)
        assert s.pendiente is None                          # one look can catch it half drawn
        await mundo.mirar(s)
        assert (s.pendiente['id'], s.pendiente['clase']) == (envio.OTRA_PANTALLA, 'panel')
        mundo.pantalla = f'● Hola.\n\n{R}\n'               # a very short tile: the prompt is there, cut off
        await mundo.mirar(s, 3)
        assert s.pendiente is None
    mundo.correr(guion)


def test_otra_sesion_en_la_misma_terminal_empieza_de_nuevo(mundo, tmp_path):
    async def guion(s, c):
        recibido(c, 'inicio')
        otra = tmp_path / 'b.jsonl'
        mundo.dice(persona('otra charla'), ruta=otra)
        mundo.ruta, mundo.sesion = otra, 'b' * 8 + SESION[8:]
        await mundo.mirar(s)
        i = recibido(c, 'inicio')
        assert len(i) == 1 and [x['texto'] for x in i[0]['items']] == ['otra charla'] and i[0]['sesion'] == mundo.sesion
    mundo.correr(guion)


def test_un_cli_que_se_cerro_se_dice(mundo):
    async def guion(s, c):
        mundo.comando, mundo.pantalla = 'bash', '$ '
        await mundo.mirar(s, 3)
        assert s.actividad['fase'] == 'cerrado' and s.pendiente is None
    mundo.correr(guion)


def test_un_cliente_lento_no_pierde_el_hilo():
    c = sala.Cliente()
    for n in range(sala.COLA_MAX):
        c.dar({'type': 'ops', 'n': n}, lambda: {'type': 'inicio'})
    c.dar({'type': 'ops', 'n': 'una de más'}, lambda: {'type': 'inicio'})
    assert c.cola.qsize() == 1 and c.cola.get_nowait() == {'type': 'inicio'}
