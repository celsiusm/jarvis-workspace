# plotspace/tests/test_agentes_aislado.py
"""«Qué puede tocar» (core/agentes_aislado), la red filtrada (agentes_red) y cómo
decide Motor.permiso con un agente encerrado. bubblewrap de verdad, si está."""
import asyncio
import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest

from plotspace.core import agentes as A
from plotspace.core import agentes_aislado as I
from plotspace.core import agentes_red as R


def _agente(tmp_path, **k):
    casa = tmp_path / 'casa'
    casa.mkdir(exist_ok=True)
    return {'id': 1, 'toca': 'computadora', 'carpeta_propia': str(casa), 'directorio': str(casa), **k}


def test_raices_por_modo(tmp_path):
    a = _agente(tmp_path, rutas_proyectos=['/p/web'])
    casa = a['carpeta_propia']
    assert I.raices(a) == [casa]
    assert I.raices({**a, 'toca': 'proyectos'}) == [casa, '/p/web']
    assert I.raices({**a, 'toca': 'maquina'}) is None and I.raices({'toca': 'raro'}) is None


def test_dentro_no_se_deja_enganar(tmp_path):
    casa, otra = tmp_path / 'casa', tmp_path / 'casa-2'
    casa.mkdir()
    otra.mkdir()
    (casa / 'atajo').symlink_to(otra)
    ok = lambda r: I.dentro(r, [str(casa)], str(casa))
    assert ok('a.txt') and ok(str(casa)) and ok('sub/../b')
    assert not ok(str(otra)) and not ok('../casa-2/x') and not ok('atajo/x') and not ok('~/x')


def test_rutas_que_nombra_una_herramienta(tmp_path):
    casa = str(tmp_path / 'casa')
    f = lambda n, e: I.fuera_de_lugar(n, e, [casa], casa)
    assert f('Edit', {'file_path': casa + '/a.py'}) == '' and f('Write', {'file_path': '/etc/hosts'}) == '/etc/hosts'
    assert f('Bash', {'command': 'cat ~/.ssh/id_rsa'}) == '~/.ssh/id_rsa'
    assert f('Bash', {'command': 'cp a.txt ../otra/'}) == '../otra/'
    assert f('Bash', {'command': f'ls {casa} && python3 x.py > /dev/null && /usr/bin/env'}) == ''
    assert I.fuera_de_lugar('Write', {'file_path': '/etc/hosts'}, None) == ''        # «Toda mi máquina»


def test_ajustes_para_claude(tmp_path):
    a = _agente(tmp_path, toca='proyectos', rutas_proyectos=['/p/web'], directorio='/p/web')
    argv = I.argv_claude(a, 4567)
    s = json.loads(argv[argv.index('--settings') + 1])
    assert s['sandbox']['enabled'] and s['sandbox']['allowUnsandboxedCommands'] is False
    assert s['sandbox']['network']['httpProxyPort'] == 4567 == s['sandbox']['network']['socksProxyPort']
    assert s['permissions']['blockWritesOutsideWorkingDirectories'] and s['permissions']['ask'] == ['Bash']
    assert argv[argv.index('--add-dir') + 1:] == [a['carpeta_propia']]       # trabaja en el proyecto + su carpeta
    assert I.argv_claude({**a, 'toca': 'maquina'}) == []
    from plotspace.core import agentes_motores as M
    cfg = M.config_opencode(['py'], {}, 'p.js', 'i.md', None, I.raices(a))
    assert cfg['permission']['external_directory'] == {'*': 'deny', a['carpeta_propia'] + '/*': 'allow', '/p/web/*': 'allow'}


def test_estado_dice_la_verdad():
    todo = lambda b: '/usr/bin/' + b
    assert I.estado_de('linux', todo, lambda: '')['ok']
    assert I.estado_de('darwin', lambda b: None, lambda: 'x')['ok']           # Seatbelt viene con macOS
    r = I.estado_de('linux', lambda b: None if b == 'bwrap' else todo(b), lambda: '')
    assert not r['ok'] and r['faltan'] == ['bubblewrap'] and r['instalar'] == 'sudo apt install bubblewrap socat'
    r = I.estado_de('linux', todo, lambda: 'Operation not permitted')         # está, pero no lo dejan
    assert not r['ok'] and r['faltan'] == [] and r['motivo'] == 'Operation not permitted'


def test_env_limpio():
    e = I.env_limpio('/casa', {'DISPLAY': ':5'}, {'PATH': '/bin', 'ANTHROPIC_API_KEY': 'x', 'JARVIS_TOKEN': 'y',
                                                  'GITHUB_TOKEN': 'z', 'SSH_AUTH_SOCK': '/s', 'LANG': 'es_AR.UTF-8'})
    assert e == {'PATH': '/bin', 'LANG': 'es_AR.UTF-8', 'HOME': '/casa', 'SHELL': '/bin/bash', 'DISPLAY': ':5'}


@pytest.mark.skipif(not I.disponible() or sys.platform != 'linux', reason='sin bubblewrap')
def test_bubblewrap_de_verdad(tmp_path):
    casa, ajena = tmp_path / 'casa', tmp_path / 'ajena'
    casa.mkdir()
    ajena.mkdir()
    (ajena / 'clave').write_text('secreto')
    orden = (f'echo hola > nota.txt; cat {ajena}/clave; echo x > {ajena}/roto; ls -d /home /root; touch /usr/x; '
             'ps ax | wc -l; id -u')
    r = subprocess.run(I.envolver(['bash', '-c', orden], [str(casa)]), env=I.env_limpio(str(casa)),
                       capture_output=True, text=True, timeout=20)
    assert (casa / 'nota.txt').read_text() == 'hola\n' and not (ajena / 'roto').exists()
    assert 'secreto' not in r.stdout and '/home' not in r.stdout.split() and r.stdout.split()[-1] != '0'


# ─── La red ───────────────────────────────────────────────────────────────────

def test_destino_del_proxy():
    assert R.destino('CONNECT a.com:443 HTTP/1.1') == ('CONNECT', 'a.com', 443, '')
    assert R.destino('GET http://a.com:81/x?y=1 HTTP/1.1') == ('GET', 'a.com', 81, '/x?y=1')
    for malo in ('GET / HTTP/1.1', 'CONNECT a.com HTTP/1.1', 'GET https://a.com/ HTTP/1.1', 'hola'):
        assert R.destino(malo) is None


def test_el_proxy_no_llega_a_esta_maquina(monkeypatch):
    """Lo que importa: un comando aislado no puede hablarle a la API de Jarvis."""
    async def correr():
        async def servir(r, w):
            await r.readuntil(b'\r\n\r\n')
            w.write(b'HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\nhola')
            w.close()
        jarvis = await asyncio.start_server(servir, '127.0.0.1', 0)
        dev = await asyncio.start_server(servir, '127.0.0.1', 0)
        pj, pd = (s.sockets[0].getsockname()[1] for s in (jarvis, dev))
        monkeypatch.setattr(R, 'puertos_permitidos', lambda: {pd})
        monkeypatch.delenv('HTTPS_PROXY', raising=False)
        monkeypatch.delenv('https_proxy', raising=False)
        proxy = R.Red()
        puerto = await proxy.puerto_tcp()

        async def pedir(datos: bytes, n=4096) -> bytes:
            r, w = await asyncio.open_connection('127.0.0.1', puerto)
            w.write(datos)
            out = await asyncio.wait_for(r.read(n), 5)
            w.close()
            return out
        for host in ('127.0.0.1', 'localhost', '127.0.0.2', '[::1]', '2130706433'):
            assert b' 403 ' in await pedir(f'CONNECT {host}:{pj} HTTP/1.1\r\n\r\n'.encode()), host
        assert b' 403 ' in await pedir(f'GET http://127.0.0.1:{pj}/api HTTP/1.1\r\nHost: x\r\n\r\n'.encode())
        assert b' 200 ' in await pedir(f'GET http://127.0.0.1:{pd}/ HTTP/1.1\r\nHost: x\r\n\r\n'.encode())
        socks = b'\x05\x01\x00' + b'\x05\x01\x00\x01\x7f\x00\x00\x01' + pj.to_bytes(2, 'big')
        r, w = await asyncio.open_connection('127.0.0.1', puerto)
        w.write(socks)
        assert await r.readexactly(4) == b'\x05\x00\x05\x02'                   # SOCKS: tampoco
        w.close()
        jarvis.close()
        dev.close()
        await proxy.cerrar_todo()
    asyncio.run(correr())


# ─── El permiso ───────────────────────────────────────────────────────────────

@pytest.fixture()
def motor(tmp_path, monkeypatch):
    monkeypatch.setattr(A, 'CARPETA_BASE', str(tmp_path / 'agentes'))
    monkeypatch.setattr(A, 'motor', A.Motor())
    return A.motor


async def _pide(m, aid, args):
    t = asyncio.create_task(m.permiso(aid, args))
    await asyncio.sleep(0.15)
    p = m.pendientes(aid)
    if p:
        m.responder(aid, p[0]['id'], 'siempre')
    return (p[0] if p else None), await t


def test_aislado_no_pregunta_y_sin_aislamiento_pregunta_siempre(motor, monkeypatch):
    async def correr():
        aid = A.crear({'nombre': 'Ana'})['id']
        orden = {'tool_name': 'Bash', 'input': {'command': 'ls'}}
        monkeypatch.setattr(I, 'disponible', lambda: True)
        assert (await _pide(motor, aid, orden)) == (None, {'behavior': 'allow', 'updatedInput': {'command': 'ls'}})
        # Sin bubblewrap no se hace de cuenta: cada comando pregunta, aunque digan «siempre».
        monkeypatch.setattr(I, 'disponible', lambda: False)
        for _ in range(2):
            p, r = await _pide(motor, aid, orden)
            assert p['sin_aislar'] and r['behavior'] == 'allow'
        p, r = await _pide(motor, aid, {'tool_name': 'Write', 'input': {'file_path': '/etc/hosts'}})
        assert p is None and r['behavior'] == 'deny' and 'fuera de lo que podés tocar' in r['message']
    asyncio.run(correr())


def test_una_terminal_de_jarvis_siempre_pregunta(motor, monkeypatch):
    """Trabaja con todo el acceso de la persona: no puede ser la puerta de atrás."""
    monkeypatch.setattr(I, 'disponible', lambda: True)

    async def correr():
        aid = A.crear({'nombre': 'Ana', 'toca': 'proyectos', 'permisos': {'comandos': 'permitir'}})['id']
        p, _ = await _pide(motor, aid, {'tool_name': 'mcp__jarvis__terminal_tarea', 'input': {'tarea': 'x'}})
        assert p and p['sin_aislar']
    asyncio.run(correr())


def test_opencode_revisa_las_rutas_del_comando(motor, monkeypatch):
    monkeypatch.setattr(I, 'disponible', lambda: True)

    async def correr():
        aid = A.crear({'nombre': 'Ana', 'cli': 'opencode'})['id']
        p, r = await _pide(motor, aid, {'tool_name': 'bash', 'motor': 'opencode', 'input': {'command': 'cat ~/.ssh/id_rsa'}})
        assert p is None and r['behavior'] == 'deny' and '~/.ssh/id_rsa' in r['message']
        # No tiene sandbox: sus comandos preguntan, pero se le puede dar la tarea entera.
        motor._tarea_ok[aid] = set()
        orden = {'tool_name': 'bash', 'motor': 'opencode', 'input': {'command': 'ls'}}
        t = asyncio.create_task(motor.permiso(aid, orden))
        await asyncio.sleep(0.15)
        (p,) = motor.pendientes(aid)
        assert p['sin_aislar'] == 'opencode' and motor.responder(aid, p['id'], 'tarea')
        assert (await t)['behavior'] == 'allow' == (await motor.permiso(aid, orden))['behavior']
    asyncio.run(correr())


if __name__ == '__main__':
    sys.exit(pytest.main([__file__, '-q']))
