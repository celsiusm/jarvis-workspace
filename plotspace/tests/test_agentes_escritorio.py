# plotspace/tests/test_agentes_escritorio.py
"""El «Escritorio propio» de cada Agente (core/agentes_escritorio): capas puras
(display, argv de Xvfb/import/xdotool, teclas y mouse de la persona), el gate
cuando faltan Xvfb/xdotool/ImageMagick, la espera mientras la persona tiene el
control, y —si la máquina tiene Xvfb + xdotool + import— una corrida REAL:
arranca el display, captura, mueve el mouse, abre un programa, transmite
frames por la vista en vivo con `fuente` y lo apaga."""
import asyncio
import base64
import os
import shutil
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest

from plotspace.core import agentes as A
from plotspace.core import agentes_computadora as C
from plotspace.core import agentes_escritorio as E
from plotspace.core import agentes_flujo as F
from plotspace.core import agentes_herramientas as H
from plotspace.core import agentes_pc as PC


def test_puras():
    assert E.display_de(3) == 103
    assert E.argv_xvfb(103) == ['Xvfb', ':103', '-screen', '0', '1280x800x24', '-nolisten', 'tcp', '-noreset', '-br']
    assert E.argv_captura(1280, 800, 55)[-1] == 'jpeg:-' and '1280x800!' in E.argv_captura(1280, 800)
    assert E.argv_click(10, 20) == ['xdotool', 'mousemove', '10', '20', 'click', '1']
    assert E.argv_click(1, 2, 'derecho', doble=True)[-4:] == ['2', '--delay', '80', '3']
    assert E.argv_escribir('-hola') == ['xdotool', 'type', '--delay', '12', '--', '-hola']
    assert E.argv_tecla('ctrl+s') == ['xdotool', 'key', '--clearmodifiers', 'ctrl+s']
    assert E.argv_scroll(5, 6, 'arriba', 2)[-2:] == ['2', '4'] and E.argv_scroll(5, 6)[-1] == '5'
    assert E.faltantes(lambda b: None) == ['Xvfb', 'xdotool', 'import']
    assert E.faltantes(lambda b: '/x') == []
    assert 'No hay ventanas' in E.texto_ventanas([]) and '«Calc»' in E.texto_ventanas(['Calc'])


def test_teclas_y_mouse_de_la_persona():
    T = E.argv_tecla_persona
    assert T('a') == ['xdotool', 'type', '--', 'a']
    assert T('ñ') == ['xdotool', 'type', '--', 'ñ'] and T('A', 8) == ['xdotool', 'type', '--', 'A']
    assert T('c', 2) == ['xdotool', 'key', '--clearmodifiers', 'ctrl+c']
    assert T('Enter') == ['xdotool', 'key', '--clearmodifiers', 'Return']
    assert T('Tab', 8) == ['xdotool', 'key', '--clearmodifiers', 'shift+Tab']
    assert T('ArrowLeft', 2 | 1) == ['xdotool', 'key', '--clearmodifiers', 'ctrl+alt+Left']
    assert T('F5') == ['xdotool', 'key', '--clearmodifiers', 'F5']
    assert T('Shift') is None and T('Control', 2) is None and T('Unidentified') is None
    assert E.keysym_de(' ') == 'space' and E.keysym_de('PageDown') == 'Next'
    M = E.argv_mouse_persona
    assert M('move', 10.6, 3) == ['xdotool', 'mousemove', '10', '3']
    assert M('down', 1, 2, 'right') == ['xdotool', 'mousemove', '1', '2', 'mousedown', '3']
    assert M('up', 1, 2) == ['xdotool', 'mousemove', '1', '2', 'mouseup', '1'] and M('x', 1, 1) is None
    R = E.argv_rueda_persona
    assert R(5, 5, 0, 250)[-3:] == ['--repeat', '2', '5'] and R(5, 5, 0, -40)[-1] == '4'
    assert R(5, 5, 300, 10)[-1] == '7' and R(0, 0, 0, 0) is None


def test_categorias_del_escritorio():
    assert F.categoria('mcp__jarvis__escritorio_ver') == 'lectura'
    assert F.categoria('mcp__jarvis__escritorio_click') == 'escritorio_propio'
    assert F.categoria('mcp__jarvis__escritorio_abrir_app') == 'comandos'      # corre un programa
    assert F.decidir(None, 'escritorio_propio') == 'permitir'                   # aislado: no pregunta
    assert F.permisos_normalizados({'escritorio_propio': 'preguntar'})['escritorio_propio'] == 'preguntar'
    p = F.paso_de('mcp__jarvis__escritorio_abrir_app', {'comando': 'xterm'})
    assert p['tipo'] == 'escritorio' and p['detalle'] == 'xterm'


@pytest.fixture()
def entorno(tmp_path, monkeypatch):
    monkeypatch.setattr(A, 'CARPETA_BASE', str(tmp_path / 'agentes'))
    monkeypatch.setattr(A, 'motor', A.Motor())
    monkeypatch.setattr(C, 'ruta_data', lambda *p: str(tmp_path.joinpath('data', *p)))
    monkeypatch.setattr(E, 'ruta_data', lambda *p: str(tmp_path.joinpath('data', *p)))
    monkeypatch.setattr(C, '_cache', None)
    monkeypatch.setattr(E.escritorios, 'items', {})
    return tmp_path


def test_sin_xvfb_no_se_ofrece_y_avisa_que_instalar(entorno, monkeypatch):
    monkeypatch.setattr(E, 'faltantes', lambda which=None: ['Xvfb', 'xdotool'])
    a = A.crear({'nombre': 'Ana'})
    assert not any(t['name'].startswith('escritorio_') for t in H.catalogo(a))

    async def correr():
        r = await H.llamar(A.motor, a, 'escritorio_ver', {})
        assert r['isError'] and 'apt install xvfb' in r['content'][0]['text']
    asyncio.run(correr())
    est = E.escritorios.estado(a['id'])
    assert est['disponible'] is False and est['instalar'] == E.APT and est['activo'] is False


def test_con_el_control_de_la_persona_espera(entorno, monkeypatch):
    monkeypatch.setattr(PC, 'ESPERA_CONTROL_S', 0.3)
    a = A.crear({'nombre': 'Ana'})
    e = E.escritorios.de(a['id'])
    hechas = []

    async def accion(tipo, args):
        hechas.append(tipo)
        return 'ok'
    monkeypatch.setattr(e, 'accion', accion)
    e.tomar()

    async def correr():
        r = await E.llamar(a, 'escritorio_click', {'x': 1, 'y': 1})
        assert r['isError'] and 'control' in r['content'][0]['text'] and hechas == []
        monkeypatch.setattr(PC, 'ESPERA_CONTROL_S', 5)
        eventos = []

        async def emitir(d):
            eventos.append(d)
        monkeypatch.setattr(A.motor, 'emitir', emitir)
        t = asyncio.create_task(E.llamar(a, 'escritorio_tecla', {'tecla': 'enter'}))
        await asyncio.sleep(0.3)
        assert e.esperando_control and not t.done()
        # Esperar el control que tomó la persona cuenta como «te espera» (fila ámbar, Bandeja).
        assert A.motor.estado(a['id']) == 'esperando' and A.motor.control_esperado(a['id']) == 'escritorio'
        assert any(x['type'] == 'agente_estado' and x['control'] == 'escritorio' for x in eventos)
        e.devolver()
        r = await asyncio.wait_for(t, 3)
        assert r['content'][0]['text'] == 'ok' and hechas == ['tecla']
        assert A.motor.estado(a['id']) == 'libre' and A.motor.control_esperado(a['id']) is None
        assert eventos[-1]['type'] == 'agente_estado' and eventos[-1]['control'] is None
        e.tomar()
        t = asyncio.create_task(E.llamar(a, 'escritorio_tecla', {'tecla': 'enter'}))
        await asyncio.sleep(0.3)
        e.acciones_persona += 1                     # la persona hizo algo
        e.devolver()
        r = await asyncio.wait_for(t, 3)
        assert 'usó tu escritorio' in r['content'][0]['text'] and hechas == ['tecla']
    asyncio.run(correr())


_HAY_X = all(shutil.which(b) for b in ('Xvfb', 'xdotool', 'import'))


@pytest.mark.skipif(not _HAY_X, reason='sin Xvfb/xdotool/ImageMagick en esta máquina')
def test_escritorio_real(entorno, monkeypatch):
    aid = 880 + (os.getpid() % 100)           # un display alto que nadie usa (:980…:1079)
    a = {'id': aid, 'nombre': 'Ana', 'directorio': str(entorno)}
    e = E.escritorios.de(aid)

    async def correr():
        try:
            img, texto = await e.ver()
            raw = base64.b64decode(img)
            assert raw[:2] == b'\xff\xd8' and f':{E.display_de(aid)}' in texto and '1280×800' in texto
            assert e.activo and os.path.exists(f'/tmp/.X11-unix/X{E.display_de(aid)}')
            r = await E.llamar(a, 'escritorio_click', {'x': 300, 'y': 200})
            assert not r.get('isError')
            pos = e._run(['xdotool', 'getmouselocation'])
            assert 'x:300 y:200' in pos
            # Un programa propio: una ventanita de ImageMagick (`display`) si está.
            if shutil.which('display'):
                r = await E.llamar(a, 'escritorio_abrir_app', {'comando': 'display -title Prueba -size 200x100 xc:gray'})
                assert 'Abrí' in r['content'][0]['text'], r
                for _ in range(30):
                    if 'Prueba' in ' '.join(e._ventanas()):
                        break
                    await asyncio.sleep(0.2)
                assert any('Prueba' in v for v in e._ventanas())
            # Vista en vivo: frames con su fuente; con el control, la persona mueve el mouse.
            cola = asyncio.Queue(maxsize=8)
            await e.mirar(cola)
            vistos = {}
            for _ in range(6):
                it = await asyncio.wait_for(cola.get(), 5)
                vistos[it['t']] = it
                if 'frame' in vistos:
                    break
            assert vistos['frame']['fuente'] == 'escritorio' and vistos['frame']['w'] == 1280
            e.tomar()
            await e.input_persona({'t': 'mouse', 'a': 'down', 'x': 40, 'y': 50, 'b': 'left'})
            await e.input_persona({'t': 'mouse', 'a': 'up', 'x': 40, 'y': 50, 'b': 'left'})
            assert 'x:40 y:50' in e._run(['xdotool', 'getmouselocation'])
            assert e.acciones_persona == 2
            e.devolver()
            await e.dejar_de_mirar(cola)
        finally:
            await e.detener()
        assert not e.activo
    asyncio.run(correr())


if __name__ == '__main__':
    sys.exit(pytest.main([__file__, '-q']))
