"""Permissions, questions and plans answered from the Chat: the hook, its installation and the endpoints."""
import asyncio
import importlib.util
import json
import os
import subprocess

import pytest

from plotspace.core import hooks_cli
from plotspace.core.conversacion import pendientes, sala, vivo

RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BASH = {'tool_name': 'Bash', 'tool_input': {'command': 'npm test'}, 'permission_suggestions': [
    {'type': 'addRules', 'rules': [{'toolName': 'Bash', 'ruleContent': 'npm test'}], 'behavior': 'allow', 'destination': 'localSettings'}]}
PREGUNTA = {'tool_name': 'AskUserQuestion', 'tool_input': {'questions': [{'question': '¿Cuál?', 'options': []}, {'question': '¿Qué partes?', 'multiSelect': True}]}}
PLAN = {'tool_name': 'ExitPlanMode', 'tool_input': {'plan': '# Plan', 'planFilePath': '/x.md'}}


@pytest.fixture(autouse=True)
def limpio():
    pendientes._vivos.clear()
    sala._salas.clear()
    yield
    pendientes._vivos.clear()
    sala._salas.clear()


def hacer(payload):
    async def f():
        return pendientes.registrar(4, payload)
    return asyncio.run(f())


def decision(payload, *a, **k):
    v = pendientes.veredicto(hacer(payload), *a, **k)
    return v and v['hookSpecificOutput']['decision']


# ─── The verdict ─────────────────────────────────────────────────────────────

def test_permisos():
    assert decision(BASH, 'permitir') == {'behavior': 'allow'}
    assert decision(BASH, 'siempre') == {'behavior': 'allow', 'updatedPermissions': BASH['permission_suggestions']}
    assert decision(BASH, 'negar', 'usá los tests') == {'behavior': 'deny', 'message': 'usá los tests'}
    assert decision(BASH, 'negar', detener=True)['interrupt'] is True
    assert decision(BASH, 'cualquier cosa') is None
    assert decision({**BASH, 'permission_suggestions': None}, 'siempre') is None        # the CLI doesn't offer it


def test_una_pregunta_necesita_todas_sus_respuestas():
    d = decision(PREGUNTA, 'permitir', respuestas={'¿Cuál?': 'la mía', '¿Qué partes?': ['API', 'Web'], 'inventada': 'x'})
    assert d['updatedInput'] == {**PREGUNTA['tool_input'], 'answers': {'¿Cuál?': 'la mía', '¿Qué partes?': 'API, Web'}}
    for r in (None, {}, {'¿Cuál?': 'a'}, {'¿Cuál?': 'a', '¿Qué partes?': []}):
        assert decision(PREGUNTA, 'permitir', respuestas=r) is None


def test_un_plan_vuelve_con_su_entrada():
    # Without `updatedInput` Claude Code ignores the yes.
    d = decision(PLAN, 'permitir', modo='acceptEdits')
    assert d['updatedInput'] == PLAN['tool_input'] and d['updatedPermissions'][0]['mode'] == 'acceptEdits'
    assert 'updatedPermissions' not in decision(PLAN, 'permitir', modo='bypassPermissions')


def test_lo_que_ve_la_persona():
    f = pendientes.ficha(hacer(BASH))
    assert (f['clase'], f['detalle'], f['siempre']) == ('permiso', 'npm test', {'reglas': ['Bash(npm test)']})
    assert pendientes.ficha(hacer(PREGUNTA))['preguntas'][0]['question'] == '¿Cuál?'
    assert pendientes.ficha(hacer(PLAN))['md'] == '# Plan'
    assert hacer({'tool_name': 'Bash'}) is None and hacer({'tool_name': 'Bash', 'tool_input': {'c': 'x' * 300_000}}) is None


def test_a_que_paso_corresponde():
    p = hacer({'tool_name': 'Edit', 'tool_input': {'file_path': 'a', 'old_string': 'x', 'replace_all': False}})
    assert pendientes.misma_llamada(p, ('Edit', {'file_path': 'a', 'old_string': 'x'}))
    assert not pendientes.misma_llamada(p, ('Edit', {'file_path': 'a', 'old_string': 'y'}))
    assert not pendientes.misma_llamada(p, ('Write', {'file_path': 'a'})) and not pendientes.misma_llamada(p, None)


# ─── Waiting ─────────────────────────────────────────────────────────────────

def test_espera_corta_y_veredicto():
    async def f():
        p = pendientes.registrar(4, BASH)
        assert await pendientes.esperar(p.id, 0.01) == {'sigue': True}
        asyncio.get_running_loop().call_later(0.02, pendientes.cerrar, p, {'x': 1})
        assert await pendientes.esperar(p.id, 2) == {'salida': {'x': 1}}
        assert await pendientes.esperar(p.id, 2) is None and await pendientes.esperar('nada', 0) is None
    asyncio.run(f())


def test_un_hook_que_murio_no_queda_abierto(monkeypatch):
    p = hacer(BASH)
    assert pendientes.de(4) == [p] and pendientes.de(5) == [] and pendientes.buscar(5, p.id) is None
    p.visto -= pendientes.ABANDONO_S + 1
    assert pendientes.de(4) == [] and pendientes.buscar(4, p.id) is None


# ─── The hook script ─────────────────────────────────────────────────────────

def _hook():
    spec = importlib.util.spec_from_file_location('permiso_hook', os.path.join(RAIZ, 'scripts', hooks_cli.SCRIPT_PERMISO))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def test_el_hook_espera_y_devuelve_lo_que_decidio_la_persona():
    pedidos, respuestas = [], [{'sigue': True}, {'sigue': True}, {'salida': {'ok': 1}}]
    def post(ruta, cuerpo):
        pedidos.append(cuerpo)
        return {'id': 'p1'}
    assert _hook().veredicto({**BASH, 'cwd': '/x'}, '4', post, lambda r: respuestas.pop(0)) == {'ok': 1}
    assert pedidos == [{'terminal_id': 4, 'session_id': None, **BASH}]


def test_el_hook_se_va_sin_opinar():
    m = _hook()
    assert m.veredicto(BASH, '4', lambda *a: {}, None) is None                          # nobody has the Chat open
    assert m.veredicto(BASH, '4', lambda *a: {'id': 'p'}, lambda r: {'salida': {}}) is None        # answered in the terminal
    assert m.veredicto(BASH, '4', lambda *a: {'id': 'p'}, None, vive=lambda: False) is None        # its CLI is gone


def test_sin_jarvis_el_hook_no_imprime_nada_ni_falla(tmp_path):
    (tmp_path / 'vivo').mkdir()
    cmd = hooks_cli.eventos_chat(RAIZ, (9, 0, 0))['PermissionRequest'][0]
    env = {'PATH': os.environ['PATH'], 'JARVIS_TERMINAL_ID': '4', 'JARVIS_DATA_DIR': str(tmp_path), 'JARVIS_PORT': '1'}
    for abierto in (False, True):
        if abierto:
            (tmp_path / 'vivo' / '4').write_text('')
        r = subprocess.run(['sh', '-c', cmd], input=json.dumps(BASH), capture_output=True, text=True, env=env, timeout=20)
        assert (r.returncode, r.stdout) == (0, '')


def test_el_texto_vivo_solo_se_escribe_con_un_chat_abierto(tmp_path):
    (tmp_path / 'vivo').mkdir()
    cmd = hooks_cli.eventos_chat(RAIZ, (9, 0, 0))['MessageDisplay'][0]
    env = {'PATH': os.environ['PATH'], 'JARVIS_TERMINAL_ID': '4', 'JARVIS_DATA_DIR': str(tmp_path)}
    def correr(**e):
        assert subprocess.run(['sh', '-c', cmd], input='{"delta":"hola"}', text=True, env={**env, **e}, timeout=20).returncode == 0
    correr()
    assert not (tmp_path / 'vivo' / '4').exists()
    (tmp_path / 'vivo' / '4').write_text('')
    correr(), correr(JARVIS_TERMINAL_ID='')
    assert (tmp_path / 'vivo' / '4').read_text() == '{"delta":"hola"}\n'


# ─── Installing it ───────────────────────────────────────────────────────────

def test_cada_hook_desde_la_version_que_lo_tiene(tmp_path):
    # An unknown name makes Claude Code open a «Settings Warning» at every start.
    p = tmp_path / 'settings.json'
    ajeno = {'hooks': [{'type': 'command', 'command': 'mi-linter'}]}
    p.write_text(json.dumps({'model': 'opus', 'hooks': {'PermissionRequest': [ajeno]}}))
    poner = lambda v: hooks_cli.asegurar_hooks_chat(str(p), RAIZ, v)
    def hay():
        return {e: [h['command'].split()[0] for g in gs for h in g['hooks']] for e, gs in json.loads(p.read_text())['hooks'].items()}
    assert poner(None) is False
    assert poner((2, 0, 10)) is False
    assert poner((2, 1, 100)) and hay() == {'PermissionRequest': ['mi-linter', '[']}
    assert poner((2, 1, 355)) and hay() == {'PermissionRequest': ['mi-linter', '['], 'MessageDisplay': ['[']}
    assert poner((2, 1, 355)) is False                      # nothing to change
    assert poner((2, 0, 10)) and hay() == {'PermissionRequest': ['mi-linter']}
    assert json.loads(p.read_text())['model'] == 'opus'


def test_version():
    assert hooks_cli.version_de('2.1.355 (Claude Code)\n') == (2, 1, 355)
    assert hooks_cli.version_de('command not found') is None


# ─── Live text ───────────────────────────────────────────────────────────────

def linea(m, d, final=False):
    return json.dumps({'message_id': m, 'delta': d, 'final': final}).encode()


def test_el_texto_vivo_se_va_cuando_llega_el_de_verdad():
    v = vivo.Vivo(4)
    assert v.sumar(linea('a', '## Hola\n')) and v.sumar(linea('a', 'Mundo\n')) and v.texto == '## Hola\nMundo\n'
    assert v.llego('## Hola\nMundo\nFin.') and v.texto == ''
    assert not v.sumar(linea('a', 'Fin.', True)) and v.texto == ''            # its last line came late
    assert v.sumar(linea('b', 'Otra cosa')) and not v.llego('Nada que ver') and v.texto == 'Otra cosa'
    assert not v.sumar(b'roto') and not v.sumar(json.dumps({'delta': 'x', 'agent_id': 's'}).encode())


# ─── The endpoints ───────────────────────────────────────────────────────────

class _Sala:
    clientes, sesion, ruta, retenida = {1}, None, None, False

    def __init__(self):
        self.despierta = asyncio.Event()

    def retener(self):
        self.retenida = True

    def pedir_revinculo(self):
        pass


@pytest.fixture
def api(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from plotspace.core.conversacion import vinculo
    from plotspace.routers import conversacion
    monkeypatch.setattr(vinculo, 'ficha', lambda tid: {'cli': 'claude', 'sesion': None, 'ruta_proyecto': '/p', 'project_id': 1, 'nombre': 'API'}
                        if tid == 4 else None)
    app = FastAPI()
    app.include_router(conversacion.router)
    with TestClient(app) as c:
        yield c


def test_ida_y_vuelta_de_un_permiso(api):
    pedido = {'terminal_id': 4, **BASH}
    assert api.post('/api/swarm/permiso', json=pedido).json() == {}          # no Chat: the hook leaves at once
    sala._salas[4] = s = _Sala()
    pid = api.post('/api/swarm/permiso', json=pedido).json()['id']
    assert api.get(f'/api/swarm/permiso/{pid}?espera=0').json() == {'sigue': True}
    r = '/api/terminals/4/conversacion/responder'
    assert api.post(r, json={'pendiente_id': 'otro', 'decision': 'permitir'}).status_code == 409
    assert api.post(r, json={'pendiente_id': pid, 'decision': 'quizás'}).status_code == 400
    assert api.post('/api/terminals/5/conversacion/responder', json={'pendiente_id': pid, 'decision': 'permitir'}).status_code == 404
    assert api.post(r, json={'pendiente_id': pid, 'decision': 'permitir'}).json() == {'ok': True} and s.retenida
    assert api.post(r, json={'pendiente_id': pid, 'decision': 'negar'}).status_code == 409      # already answered
    assert api.get(f'/api/swarm/permiso/{pid}').json()['salida']['hookSpecificOutput']['decision'] == {'behavior': 'allow'}
    assert api.get(f'/api/swarm/permiso/{pid}').status_code == 404


@pytest.mark.parametrize('ruta,cuerpo', [
    ('mensaje', {'texto': 'rm -rf', 'comando': True}), ('modo', {'modo': 'bypassPermissions'}),
    ('modelo', {'modelo': 'opus; ls'}), ('modelo', {}), ('modelo', {'esfuerzo': 'mucho'})])
def test_lo_que_no_se_acepta(api, ruta, cuerpo):
    assert api.post(f'/api/terminals/4/conversacion/{ruta}', json=cuerpo).status_code == 400


def test_sin_conversacion_todavia(api):
    assert api.get('/api/terminals/4/conversacion?antes=10').status_code == 404
    assert api.get('/api/terminals/4/conversacion/paso?ref=../etc').status_code == 400
