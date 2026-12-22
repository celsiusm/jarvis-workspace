"""Services: state, crash line, the command that runs in the pane, and the whole
cycle against a real (private) tmux."""
import asyncio
import os
import shutil
import socket
import tempfile
import time

import pytest

import plotspace.core.dev_detect as dd
from plotspace.core import servicios as sv
from plotspace.core import servicios_detectar
from plotspace.core.database import get_db


@pytest.fixture(autouse=True)
def _aislado(tmp_path, monkeypatch):
    monkeypatch.setattr(sv, 'ruta_data', lambda *p: str(tmp_path.joinpath('data', *p)))
    for d in (dd._detectados, dd._descartadas, sv._ultimos, sv._candados, servicios_detectar._cache):
        d.clear()
    yield
    for d in (dd._detectados, dd._descartadas, sv._ultimos):
        d.clear()


def _proyecto(ruta):
    conn = get_db()
    cur = conn.execute("INSERT INTO projects (nombre, ruta, fecha_creacion, ultimo_acceso) VALUES ('p', ?, '', '')", (str(ruta),))
    conn.commit()
    conn.close()
    return cur.lastrowid


# ─── Pure ────────────────────────────────────────────────────────────────────

def test_state_of_a_service():
    e = lambda **k: sv.derivar_estado(**{**dict(sesion=True, codigo=None, desde=100.0, comando_vivo='node',
                                               puertos=[], ahora=105.0), **k})
    assert e() == 'arrancando'
    assert e(ahora=100 + sv.ARRANQUE_S + 1) == 'corriendo'          # a worker: no port, still running
    assert e(puertos=['u']) == 'corriendo'
    assert e(puertos=['u'], codigo=1) == 'corriendo'                # restarted by hand in its own pane
    assert e(codigo=1, comando_vivo='bash') == 'caido'
    assert e(codigo=0) == 'terminado' and e(codigo=130) == 'terminado'   # Ctrl+C isn't a crash
    assert e(sesion=False) == 'terminado'
    # a terminal sent to the background: no exit code, the foreground command tells
    assert e(desde=None) == 'corriendo' and e(desde=None, comando_vivo='-bash') == 'terminado'


def test_the_line_that_explains_the_crash():
    log = ('\x1b[32m> vite\x1b[0m\n\nfailed to load config\n'
           "Error: Cannot find module 'vite'\n    at Module._resolve (node:internal:1:2)\n\nNode.js v22.1.0\n"
           '\n— El proceso terminó (código 1)\nroot@vm:~# error de otra cosa\n')
    assert sv.linea_de_error(log) == "Error: Cannot find module 'vite'"
    assert sv.linea_de_error('bash: npm: command not found\n') == 'bash: npm: command not found'
    assert sv.linea_de_error('hola\nchau\n') == 'chau'              # nothing says «error»: the last line
    assert sv.linea_de_error('') == ''


def test_a_crash_says_what_to_do():
    e = lambda log, cmd='npm run dev', quien=lambda p: '': sv.explicar(log, cmd, quien)
    ocupado = "OSError: [Errno 98] Address already in use"
    assert e(ocupado, 'python3 -m http.server 5500') == 'El puerto 5500 está ocupado'
    assert e('Error: listen EADDRINUSE: address already in use :::3001', quien=lambda p: f'Backend{p}') == 'El puerto 3001 lo está usando Backend3001'
    assert e('Port 5173 is already in use', quien=lambda p: 'node') == 'El puerto 5173 lo está usando node'
    assert e('npm error code ENOENT\nnpm error syscall open\nnpm error path /x/package.json\nnpm error enoent Could not read package.json: Error') == 'No hay package.json en esta carpeta'
    assert e('npm error Missing script: "dev"') == 'Este proyecto no tiene el script «dev»'
    for log in ('sh: 1: vite: not found', 'bash: line 1: vite: command not found', "sh: vite: command not found"):
        assert e(log) == 'Falta instalar vite', log
    assert e("Error: Cannot find module 'express'") == 'Faltan dependencias del proyecto (express)'
    assert e("ModuleNotFoundError: No module named 'fastapi'", 'python3 main.py') == 'Faltan dependencias del proyecto (fastapi)'
    assert e("/usr/bin/python3: No module named uvicorn") == 'Faltan dependencias del proyecto (uvicorn)'
    # what isn't known is told as the program said it
    assert e('RuntimeError: no hay base de datos\n') == 'RuntimeError: no hay base de datos'
    assert e('') == ''
    # the shell left open after the crash doesn't count
    assert e('RuntimeError: x\n— El proceso terminó (código 1)\nbash: foo: command not found') == 'RuntimeError: x'


def test_command_and_folder_come_from_the_browser(tmp_path):
    (tmp_path / 'web').mkdir()
    assert sv.validar_carpeta(str(tmp_path), 'web/') == ('web', os.path.realpath(tmp_path / 'web'))
    assert sv.validar_carpeta(str(tmp_path), None)[0] == ''
    for mala in ('../', '/../..', 'web/../../etc'):
        with pytest.raises(sv.ErrorServicio):
            sv.validar_carpeta(str(tmp_path), mala)
    for malo in ('', '  ', None, 'a\nrm -rf ~', 'x' * 2000, 'a\x00b'):
        with pytest.raises(sv.ErrorServicio):
            sv.validar_comando(malo)
    assert sv.validar_comando('  npm run dev ') == 'npm run dev'


def _fila(pid, comando='npm run dev', carpeta='', fondo=1, activa=1, nombre='Dev', tipo='manual'):
    conn = get_db()
    cur = conn.execute("INSERT INTO terminals (project_id, nombre, tipo_ia, activa, fecha_creacion, segundo_plano, "
                       "comando, carpeta) VALUES (?, ?, ?, ?, '', ?, ?, ?)",
                       (pid, nombre, tipo, activa, fondo, comando, carpeta))
    conn.commit()
    conn.close()
    return cur.lastrowid


class _Motor:
    def __init__(self, comandos, pantalla=''):
        self.comandos, self.pantalla = comandos, pantalla

    def comandos_vivos(self):
        return self.comandos

    def nombre_sesion(self, tid):
        return f'jarvis_{tid}'

    def capturar(self, tid, **k):
        return self.pantalla


def test_one_row_per_thing_running(tmp_path, monkeypatch):
    pid = _proyecto(tmp_path)
    serv = _fila(pid)
    front = _fila(pid, comando=None, fondo=0, nombre='Frontend', tipo='claude')
    monkeypatch.setattr(sv, 'backend', lambda: _Motor({f'jarvis_{serv}': 'node'}))
    dd._detectados[pid] = {
        'http://localhost:24678': {'terminal_id': serv, 'terminal_nombre': 'x'},      # Vite's HMR socket
        'http://localhost:5173/app/': {'terminal_id': serv, 'terminal_nombre': 'x'},
        'http://localhost:8000': {'terminal_id': front, 'terminal_nombre': 'nombre viejo'},
        'http://localhost:9000': {'terminal_id': None, 'terminal_nombre': None}}
    got = [(s['clase'], s['nombre'], s['puerto'], s['estado'], s['url']) for s in sv.listar(pid)]
    assert got == [('servicio', 'Dev', 5173, 'corriendo', 'http://localhost:5173/app/'),
                   ('puerto', 'Frontend', 8000, 'corriendo', 'http://localhost:8000'),
                   ('puerto', 'localhost:9000', 9000, 'corriendo', 'http://localhost:9000')]


def test_tmux_not_answering_is_not_a_crash(tmp_path, monkeypatch):
    pid = _proyecto(tmp_path)
    _fila(pid)
    monkeypatch.setattr(sv, 'backend', lambda: _Motor(None))
    assert sv.listar(pid)[0]['estado'] != 'terminado'


def _usar(pid, comando, sirvio=1, carpeta=''):
    """A command that was run before and is closed now. `sirvio`: it got to run."""
    tid = _fila(pid, comando, carpeta, activa=0)
    conn = get_db()
    conn.execute('UPDATE terminals SET sirvio=? WHERE id=?', (sirvio, tid))
    conn.commit()
    conn.close()


def test_what_ejecutar_offers(tmp_path, monkeypatch):
    (tmp_path / 'package.json').write_text('{"scripts": {"dev": "vite", "start": "node ."}}')
    pid = _proyecto(tmp_path)
    monkeypatch.setattr(sv, 'backend', lambda: _Motor({}))

    def ofrece(*a):
        return [(c['comando'], c['propio'], c['principal']) for c in sv.comandos(pid, *a)]
    assert ofrece() == [('npm run dev', False, True), ('npm start', False, False)]
    # one typed by hand is remembered only if it worked, and never goes before the project's own
    _usar(pid, 'noexiste --x', sirvio=0)
    _usar(pid, './correr.sh --rapido')
    assert ofrece() == [('npm run dev', False, True), ('npm start', False, False), ('./correr.sh --rapido', True, False)]
    # the project's command the person chose last is the one a click runs
    _usar(pid, 'npm start')
    assert ofrece()[:2] == [('npm start', False, True), ('npm run dev', False, False)]
    _usar(pid, 'npm run dev', sirvio=0)                         # tried again and it failed: not chosen
    assert ofrece()[0] == ('npm start', False, True)
    sv.olvidar_comando(pid, './correr.sh --rapido')
    assert len(ofrece()) == 2
    # what is running isn't offered again
    activo = [{'clase': 'servicio', 'estado': 'corriendo', 'comando': 'npm run dev', 'carpeta': ''}]
    assert [c[0] for c in ofrece(activo)] == ['npm start']


def test_one_click_only_when_there_is_no_doubt():
    def c(comando, carpeta='', **k):
        return dict(dict(comando=comando, carpeta=carpeta, propio=False, usado=False), **k)
    web, api, suyo = c('npm run dev', 'web'), c('uvicorn', 'api'), c('./correr.sh', propio=True)
    assert sv.elegir([web, api]) is None                                        # two apps: the person says which
    assert sv.elegir([c('turbo dev'), web, api])['comando'] == 'turbo dev'      # the root runs them all
    assert sv.elegir([web, c('npm run preview', 'web')]) is web
    assert sv.elegir([web, dict(api, usado=True)])['comando'] == 'uvicorn'      # chosen before
    assert sv.elegir([suyo]) is suyo and sv.elegir([web, api, suyo]) is None
    assert sv.elegir([]) is None


def test_stopping_someone_elses_port(tmp_path, monkeypatch):
    from plotspace.core import puertos
    pid, otro = _proyecto(tmp_path), _proyecto(tmp_path / 'b')
    matados = []
    monkeypatch.setattr(puertos, 'matar_puerto', lambda p: matados.append(p) or {'ok': True, 'pids': [1]})
    dd._detectados[pid] = {'http://localhost:5173/': {'terminal_id': None, 'terminal_nombre': None}}
    dd._detectados[otro] = {'http://localhost:5999': {'terminal_id': None, 'terminal_nombre': None}}
    for ajeno in (22, 5999, dd.PUERTO_JARVIS):
        with pytest.raises(sv.ErrorServicio):
            asyncio.run(sv.cerrar_puerto(pid, ajeno))
    assert matados == []
    asyncio.run(sv.cerrar_puerto(pid, 5173))
    assert matados == [5173] and pid not in dd._detectados


def test_a_hidden_terminal_is_still_a_terminal(tmp_path, monkeypatch):
    from plotspace.routers import terminals as rt
    pid = _proyecto(tmp_path)
    monkeypatch.setattr(sv, 'backend', lambda: _Motor({}))
    tid = _fila(pid, comando=None, fondo=0, nombre='Servidor')
    r = asyncio.run(sv.pasar_a_segundo_plano(tid, True))
    assert (r['segundo_plano'], r['comando']) == (1, None)
    assert sv.listar(pid) == []                                 # the list on the left has it, not «Ejecutar»
    dd._detectados[pid] = {'http://localhost:8000': {'terminal_id': tid, 'terminal_nombre': 'Servidor'}}
    assert [(s['clase'], s['nombre']) for s in sv.listar(pid)] == [('puerto', 'Servidor')]     # its server, yes
    for i in range(rt.MAX_TERMINALES):
        _fila(pid, comando=None, fondo=0, nombre=f'T{i}')
    with pytest.raises(sv.ErrorServicio) as e:
        asyncio.run(sv.pasar_a_segundo_plano(tid, False))
    assert e.value.codigo == 409


def test_only_a_command_that_got_to_run_is_remembered(tmp_path, monkeypatch):
    pid = _proyecto(tmp_path)
    tid = _fila(pid, './correr.sh')
    monkeypatch.setattr(sv, 'backend', lambda: _Motor({f'jarvis_{tid}': 'node'}))

    async def _avisar(p):
        pass
    monkeypatch.setattr(sv, 'avisar', _avisar)
    monkeypatch.setattr(sv, '_desde_de', lambda t: time.time())       # still starting
    asyncio.run(sv.revisar())
    assert sv.usados(pid) == []
    dd._detectados[pid] = {'http://localhost:8000': {'terminal_id': tid, 'terminal_nombre': 'x'}}
    asyncio.run(sv.revisar())
    assert [u['comando'] for u in sv.usados(pid)] == ['./correr.sh']


def test_the_browser_is_told_only_when_a_state_changes(tmp_path, monkeypatch):
    pid = _proyecto(tmp_path)
    tid = _fila(pid)
    motor = _Motor({f'jarvis_{tid}': 'node'})
    monkeypatch.setattr(sv, 'backend', lambda: motor)
    avisos = []

    async def _avisar(p):
        avisos.append(p)
    monkeypatch.setattr(sv, 'avisar', _avisar)
    asyncio.run(sv.revisar())
    asyncio.run(sv.revisar())
    assert avisos == []
    motor.comandos = {}                       # its session is gone
    asyncio.run(sv.revisar())
    assert avisos == [pid]


# ─── The whole cycle with tmux ───────────────────────────────────────────────

@pytest.fixture
def tmux(monkeypatch):
    if not shutil.which('tmux') or not shutil.which('python3'):
        pytest.skip('no tmux')
    d = tempfile.mkdtemp(prefix='jv', dir='/tmp')
    monkeypatch.setenv('TMUX_TMPDIR', d)
    monkeypatch.delenv('TMUX', raising=False)
    monkeypatch.setenv('SHELL', '/bin/bash')
    from plotspace.core import terminal_backend as tb
    tb.set_backend(tb.TmuxBackend())
    yield
    import subprocess
    subprocess.run(['tmux', 'kill-server'], capture_output=True)
    tb.set_backend(None)
    shutil.rmtree(d, ignore_errors=True)


def _esperar(cond, s=12):
    fin = time.monotonic() + s
    while time.monotonic() < fin:
        if cond():
            return True
        time.sleep(0.15)
    return False


def _escucha(puerto):
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(('127.0.0.1', puerto)) == 0


def test_run_crash_restart_stop(tmp_path, tmux):
    pid = _proyecto(tmp_path)
    (tmp_path / 'web').mkdir()
    puerto = servicios_detectar.puerto_libre(5710)
    script = tmp_path / 'web' / 's.py'
    script.write_text(f'import http.server\nhttp.server.HTTPServer(("127.0.0.1", {puerto}), '
                      'http.server.SimpleHTTPRequestHandler).serve_forever()\n')

    async def ciclo():
        r = await sv.ejecutar(pid, 'python3 s.py', 'web', 'Página')
        tid = r['terminal_id']
        assert sv.listar(pid)[0]['estado'] == 'arrancando'
        assert _esperar(lambda: _escucha(puerto))
        assert (await sv.ejecutar(pid, 'python3 s.py', 'web'))['ya_corria']      # not started twice
        # it breaks: the state says so, with the reason
        script.write_text('print("arrancando")\nraise RuntimeError("no hay base de datos")\n')
        await sv.reiniciar(tid)
        assert _esperar(lambda: sv.listar(pid)[0]['estado'] == 'caido')
        s = sv.listar(pid)[0]
        assert s['terminal_id'] == tid and s['codigo'] == 1
        assert s['error'] == 'RuntimeError: no hay base de datos'
        assert not _escucha(puerto)
        assert 'arrancando' in sv.registro(tid)
        # running it again replaces the crashed one instead of piling up
        script.write_text('import time\ntime.sleep(60)\n')
        nuevo = (await sv.ejecutar(pid, 'python3 s.py', 'web', 'Página'))['terminal_id']
        assert [x['terminal_id'] for x in sv.listar(pid)] == [nuevo] and nuevo != tid
        await sv.detener(nuevo)
        assert sv.listar(pid) == []
        assert not sv.backend().existe(nuevo)
        assert not os.listdir(sv.ruta_data('servicios'))
    asyncio.run(ciclo())


def test_a_typo_leaves_a_readable_crash_not_a_dead_pane(tmp_path, tmux):
    pid = _proyecto(tmp_path)

    async def ciclo():
        tid = (await sv.ejecutar(pid, 'echo "sin cerrar'))['terminal_id']
        assert _esperar(lambda: sv.listar(pid)[0]['estado'] == 'caido')
        assert sv.backend().existe(tid)
        await sv.detener(tid)
    asyncio.run(ciclo())


def test_a_page_already_being_served_is_not_offered_again_on_the_next_port(tmp_path):
    (tmp_path / 'index.html').write_text('<h1>hola</h1>')
    pid = _proyecto(tmp_path)
    assert sv.comandos(pid)[0]['comando'].startswith('python3 -m http.server ')
    activa = {'comando': 'python3 -m http.server 5599 --bind 127.0.0.1', 'carpeta': '', 'clase': 'servicio', 'estado': 'corriendo'}
    assert sv.comandos(pid, [activa]) == []


def test_the_page_server_takes_another_port_when_its_own_is_busy(tmp_path, tmux):
    pid = _proyecto(tmp_path)
    puerto = servicios_detectar.puerto_libre(5730)
    pedido = servicios_detectar.comando_estatico(puerto)
    ocupa = socket.socket()
    ocupa.bind(('127.0.0.1', puerto))
    ocupa.listen()

    async def ciclo():
        tid = (await sv.ejecutar(pid, pedido))['terminal_id']
        assert sv.listar(pid)[0]['comando'] == servicios_detectar.comando_estatico(servicios_detectar.puerto_libre(puerto)) != pedido
        await sv.detener(tid)
    try:
        asyncio.run(ciclo())
    finally:
        ocupa.close()
