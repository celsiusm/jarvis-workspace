# plotspace/tests/test_agentes_motores.py
"""Agentes con OTROS motores (core/agentes_motores): OpenCode y sus modelos
(gratis incluidos) y el equipo que orquesta un agente.

Las líneas de OpenCode imitan lo que escribe `opencode run --format json`
(CLI 1.19): {type, timestamp, sessionID, part}."""
import asyncio
import json
import os
import stat
import sys
import textwrap
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest

from plotspace.core import agentes as A
from plotspace.core import agentes_herramientas as H
from plotspace.core import agentes_motores as M


def _l(tipo, part=None, **extra):
    return json.dumps({'type': tipo, 'timestamp': 1, 'sessionID': 'ses_abc123', 'part': part or {}, **extra})


# ─── Modelos ──────────────────────────────────────────────────────────────────

def test_modelos_de_opencode_los_gratis_primero():
    salida = textwrap.dedent('''\
        anthropic/claude-sonnet-5-5
        opencode/deepseek-v4.1-flash-free
        openrouter/qwen/qwen3-coder:free
        opencode/big-pickle
        basura con espacios
        opencode/deepseek-v4.1-flash-free
        sin-barra
        google/gemini-3-flash
    ''')
    ms = M.modelos_de_texto(salida)
    ids = [m['id'] for m in ms]
    assert ids[:2] == ['opencode/deepseek-v4.1-flash-free', 'openrouter/qwen/qwen3-coder:free']
    assert set(ids[2:]) == {'anthropic/claude-sonnet-5-5', 'opencode/big-pickle', 'google/gemini-3-flash'}
    assert ms[0] == {'id': 'opencode/deepseek-v4.1-flash-free', 'nombre': 'deepseek-v4.1-flash-free',
                     'proveedor': 'opencode', 'gratis': True}
    assert M.es_gratis('opencode/glm-5.3-flash-free') and M.es_gratis('x/y:free')
    assert not M.es_gratis('opencode/freestyle-pro') and not M.es_gratis('google/gemini-3-flash')


def test_modelo_valido_por_motor():
    assert M.modelo_valido('claude', 'sonnet') and not M.modelo_valido('claude', '')
    assert M.modelo_valido('opencode', '') and M.modelo_valido('opencode', 'opencode/deepseek-v4.1-flash-free')
    assert M.modelo_valido('opencode', 'openrouter/qwen/qwen3-coder:free')
    assert not M.modelo_valido('opencode', 'rm -rf /') and not M.modelo_valido('opencode', 'a;b')
    assert M.modelo_por_defecto('claude') == 'sonnet' and M.modelo_por_defecto('opencode') == ''


def test_modelos_endpoint_sin_opencode(monkeypatch):
    monkeypatch.setenv('JARVIS_AGENTES_OPENCODE', '/no/existe/opencode')
    M._cache_modelos.clear()
    assert M.modelos('opencode', refrescar=True) == {'modelos': [], 'error': 'no_instalado'}
    assert M.modelos('claude')['modelos'][0]['id'] == 'opus'


def test_modelos_lentos_no_bloquean_y_no_se_cortan(monkeypatch, tmp_path):
    """La primera vez OpenCode tarda (instala sus plugins): quien pide espera poco y
    recibe 'cargando'; el listado sigue en su hilo (no se corta) y la próxima llamada
    lo encuentra. Un error se reintenta al minuto, no a los 10."""
    marca = tmp_path / 'listo'
    falso = tmp_path / 'opencode'
    falso.write_text(f'#!/bin/sh\nsleep 0.6\ntouch {marca}\nprintf "opencode/big-pickle\\n"\n')
    falso.chmod(0o755)
    monkeypatch.setenv('JARVIS_AGENTES_OPENCODE', str(falso))
    M._cache_modelos.clear()
    assert M.modelos('opencode', esperar=0.05) == {'modelos': [], 'error': 'cargando'}
    r = M.modelos('opencode', esperar=5)                     # el mismo hilo, no otro listado
    assert r['error'] is None and [m['id'] for m in r['modelos']] == ['opencode/big-pickle']
    assert M.modelos('opencode', esperar=0)['modelos']        # cacheado
    # un error vale 1 min: pasado ese rato se vuelve a listar
    huella = M.PV.huella()
    M._cache_modelos['opencode'] = (time.time() - M.VALE_ERROR_S - 1, {'modelos': [], 'error': 'timeout'}, huella)
    assert M.modelos('opencode', esperar=5)['error'] is None
    M._cache_modelos['opencode'] = (time.time() - 30, {'modelos': [], 'error': 'timeout'}, huella)
    assert M.modelos('opencode', esperar=5)['error'] == 'timeout'


# ─── argv / config / herramientas ────────────────────────────────────────────

def test_argv_config_y_env():
    ag = {'modelo': 'opencode/deepseek-v4.1-flash-free', 'sesion': 'ses_9'}
    assert M.argv_opencode(ag, 'oc') == ['oc', 'run', '--format', 'json', '--auto',
                                         '-m', 'opencode/deepseek-v4.1-flash-free', '--session', 'ses_9']
    assert M.argv_opencode({}, 'oc') == ['oc', 'run', '--format', 'json', '--auto']
    assert M.argv_opencode({}, 'oc', '/w/a')[-2:] == ['--dir', '/w/a']
    env_mcp = {'JARVIS_URL': 'http://127.0.0.1:3000', 'JARVIS_AGENTE_ID': '4', 'JARVIS_AGENTE_TOKEN': 't'}
    cfg = M.config_opencode(['py', '/x/agentes_mcp.py'], env_mcp, '/x/plugin.js', '/d/sistema.md')
    assert cfg['mcp']['jarvis'] == {'type': 'local', 'command': ['py', '/x/agentes_mcp.py'],
                                    'environment': env_mcp, 'enabled': True}
    assert cfg['plugin'] == ['file:///x/plugin.js'] and cfg['instructions'] == ['/d/sistema.md']
    # el permiso lo pide el plugin por HTTP: el modelo no tiene que ver «jarvis_permiso» como herramienta
    assert cfg['tools'] == {'jarvis_permiso': False}
    env = M.env_opencode({'PATH': '/bin', 'PWD': '/jarvis'}, cfg, env_mcp, '/w/a')
    assert json.loads(env['OPENCODE_CONFIG_CONTENT']) == cfg and env['PWD'] == '/w/a'
    assert env['JARVIS_AGENTE_ID'] == '4' and env['PATH'] == '/bin'


def test_herramientas_de_opencode_a_los_nombres_de_siempre():
    assert M.herramienta_opencode('bash') == 'Bash'
    assert M.herramienta_opencode('edit') == 'Edit'
    assert M.herramienta_opencode('jarvis_navegador_click') == 'mcp__jarvis__navegador_click'
    assert M.herramienta_opencode('rara') == 'rara'
    assert M.entrada_opencode({'filePath': 'a.py', 'oldString': 'x', 'newString': 'y', 'otro': 1}) == \
        {'file_path': 'a.py', 'old_string': 'x', 'new_string': 'y', 'otro': 1}


def test_lector_opencode():
    L = M.LectorOpenCode()
    evs = []
    for linea in [
        'npm warn algo',
        _l('step_start', {'type': 'step-start'}),
        _l('text', {'type': 'text', 'text': 'Miro el repo.', 'time': {'end': 2}}),
        _l('tool_use', {'type': 'tool', 'tool': 'bash', 'callID': 'c1',
                        'state': {'status': 'completed', 'input': {'command': 'ls', 'description': 'Lista'},
                                  'output': 'a.txt\nb.txt'}}),
        _l('tool_use', {'type': 'tool', 'tool': 'jarvis_navegador_abrir', 'callID': 'c2',
                        'state': {'status': 'error', 'input': {'url': 'http://x'}, 'error': 'URL no permitida'}}),
        _l('text', {'type': 'text', 'text': 'Listo.'}),
        _l('step_finish', {'type': 'step-finish', 'reason': 'stop'}),
    ]:
        evs += L.eventos(linea)
    assert [e['t'] for e in evs] == ['sesion', 'texto', 'paso', 'paso_fin', 'paso', 'paso_fin', 'texto']
    assert evs[0] == {'t': 'sesion', 'id': 'ses_abc123'}
    assert evs[2]['tipo'] == 'comando' and evs[2]['categoria'] == 'comandos' and evs[2]['detalle'] == 'ls'
    assert evs[3] == {'t': 'paso_fin', 'id': 'c1', 'ok': True, 'resumen': 'a.txt ⏎ b.txt'}
    assert evs[4]['herramienta'] == 'navegador_abrir' and evs[5]['ok'] is False
    fin = L.cerrar(0)
    assert fin['ok'] and fin['texto'] == 'Miro el repo.\n\nListo.' and fin['sesion'] == 'ses_abc123'
    L2 = M.LectorOpenCode()
    L2.eventos(json.dumps({'type': 'error', 'sessionID': 's', 'error': {'name': 'X', 'data': {'message': 'Free usage limit reached'}}}))
    f2 = L2.cerrar(1)
    assert not f2['ok'] and f2['texto'] == 'Free usage limit reached'
    assert not M.LectorOpenCode().cerrar(2)['ok']


# ─── Turno con un OpenCode falso ──────────────────────────────────────────────

FAKE_OC = textwrap.dedent('''\
    #!{py}
    import json, sys, os
    prompt = sys.stdin.read()
    with open(os.environ['FAKE_LOG'], 'a') as f:
        f.write(json.dumps({{'argv': sys.argv[1:], 'prompt': prompt,
                            'cfg': os.environ.get('OPENCODE_CONFIG_CONTENT'),
                            'id': os.environ.get('JARVIS_AGENTE_ID')}}) + '\\n')
    def out(t, part):
        print(json.dumps({{'type': t, 'timestamp': 1, 'sessionID': 'ses_oc1', 'part': part}}), flush=True)
    out('step_start', {{'type': 'step-start'}})
    out('tool_use', {{'type': 'tool', 'tool': 'read', 'callID': 'r1',
                     'state': {{'status': 'completed', 'input': {{'filePath': 'README.md'}}, 'output': 'hola'}}}})
    out('text', {{'type': 'text', 'text': 'Hecho con OpenCode: ' + prompt.strip()[:40]}})
    out('step_finish', {{'type': 'step-finish', 'reason': 'stop'}})
''')


@pytest.fixture()
def oc(tmp_path, monkeypatch):
    fake = tmp_path / 'opencode-fake'
    fake.write_text(FAKE_OC.format(py=sys.executable))
    fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
    log = tmp_path / 'oc.jsonl'
    monkeypatch.setenv('JARVIS_AGENTES_OPENCODE', str(fake))
    monkeypatch.setenv('FAKE_LOG', str(log))
    monkeypatch.setattr(A, 'CARPETA_BASE', str(tmp_path / 'agentes'))
    monkeypatch.setattr(A, 'motor', A.Motor())
    from plotspace.core import datadir
    monkeypatch.setattr(datadir, 'ruta_data', lambda *p: str(tmp_path.joinpath('data', *p)))
    return log


async def _esperar(cond, t=10):
    for _ in range(int(t / 0.05)):
        if cond():
            return True
        await asyncio.sleep(0.05)
    return False


def test_turno_con_opencode(oc):
    async def correr():
        a = A.crear({'nombre': 'Barato', 'cli': 'opencode', 'modelo': 'opencode/deepseek-v4.1-flash-free',
                     'instrucciones': 'Sé breve.'})
        await A.motor.enviar(a['id'], 'mirá el README')
        await _esperar(lambda: len(A.mensajes(a['id'])) == 2)
        await A.motor.enviar(a['id'], 'otra cosa')
        await _esperar(lambda: len(A.mensajes(a['id'])) == 4)
        return a
    a = asyncio.run(correr())
    m = A.mensajes(a['id'])[1]
    assert m['estado'] == 'ok' and m['texto'] == 'Hecho con OpenCode: mirá el README'
    assert m['pasos'][0]['tipo'] == 'leer' and m['pasos'][0]['detalle'] == 'README.md'
    assert A.obtener(a['id'])['sesion'] == 'ses_oc1'
    ll = [json.loads(x) for x in oc.read_text().splitlines()]
    assert ll[0]['argv'][:5] == ['run', '--format', 'json', '--auto', '--dir']
    assert os.path.realpath(ll[0]['argv'][5]) == os.path.realpath(a['directorio'])
    assert '--session' not in ll[0]['argv'] and ll[1]['argv'][-2:] == ['--session', 'ses_oc1']
    cfg = json.loads(ll[0]['cfg'])
    assert cfg['mcp']['jarvis']['environment']['JARVIS_AGENTE_ID'] == str(a['id'])
    assert cfg['plugin'][0].endswith('agentes_opencode_plugin.js')
    with open(cfg['instructions'][0]) as f:
        sis = f.read()
    assert 'Barato' in sis and 'Sé breve.' in sis
    assert ll[0]['id'] == str(a['id'])


def test_opencode_corrida_automatica_en_sesion_aparte(oc):
    """Con OpenCode, una rutina tampoco retoma el chat (`--session`) ni lo pisa."""
    async def correr():
        a = A.crear({'nombre': 'Barato', 'cli': 'opencode', 'modelo': 'opencode/deepseek-v4.1-flash-free'})
        A._set(a['id'], sesion='ses_chat')
        await A.motor.enviar(a['id'], 'revisá', meta={'fuente': 'rutina', 'rutina': 'Diario'}, rol='rutina')
        await _esperar(lambda: len(A.mensajes(a['id'])) == 2)
        return a
    a = asyncio.run(correr())
    (ll,) = [json.loads(x) for x in oc.read_text().splitlines()]
    assert '--session' not in ll['argv']
    assert A.obtener(a['id'])['sesion'] == 'ses_chat'
    assert A.mensajes(a['id'])[1]['meta']['aparte'] == {'fuente': 'rutina', 'nombre': 'Diario'}


def test_validar_motor_equipo_y_cambio_de_motor(oc):
    a = A.crear({'nombre': 'Jefe', 'cli': 'opencode'})
    assert a['modelo'] == '' and a['equipo'] == []
    b = A.crear({'nombre': 'Fuerte'})
    j = A.actualizar(a['id'], {'equipo': [b['id'], str(b['id']), 'x', -3]})
    assert j['equipo'] == [b['id']]
    with pytest.raises(ValueError):
        A.actualizar(a['id'], {'equipo': 'no'})
    A._set(a['id'], sesion='ses_vieja')
    assert A.actualizar(a['id'], {'instrucciones': 'x'})['sesion'] == 'ses_vieja'
    j = A.actualizar(a['id'], {'cli': 'claude'})
    assert j['cli'] == 'claude' and j['modelo'] == 'sonnet'          # cambió de motor: su modelo
    assert j['sesion'] == ''                                          # y su sesión no sirve en otro motor
    A._set(a['id'], sesion='ses_2')
    assert A.actualizar(a['id'], {'carpeta': '/otra'})['sesion'] == ''
    with pytest.raises(ValueError):
        A.actualizar(a['id'], {'cli': 'gpt-loco'})
    with pytest.raises(ValueError):
        A.crear({'nombre': 'X', 'cli': 'opencode', 'modelo': 'a b'})


def test_sistema_del_orquestador():
    sis = A.sistema_de({'nombre': 'Jefe'}, '/w', ['Fuerte'],
                       [{'nombre': 'Fuerte', 'motor': 'Claude Code', 'modelo': 'opus'}])
    assert 'ORQUESTADOR' in sis and '«Fuerte» (Claude Code, opus)' in sis and 'pedir_a_agente' in sis
    assert 'ORQUESTADOR' not in A.sistema_de({'nombre': 'Solo'}, '/w')


def test_permiso_desde_el_plugin_de_opencode(oc):
    async def correr():
        m = A.motor
        aid = A.crear({'nombre': 'Barato', 'cli': 'opencode', 'toca': 'maquina'})['id']
        t = asyncio.create_task(m.permiso(aid, {'tool_name': 'edit', 'motor': 'opencode',
                                                'input': {'filePath': 'a.py', 'oldString': 'x', 'newString': 'y'}}))
        await _esperar(lambda: m.pendientes(aid))
        (p,) = m.pendientes(aid)
        assert p['herramienta'] == 'Edit' and p['categoria'] == 'archivos' and p['detalle'] == 'a.py'
        assert p['entrada']['old_string'] == 'x'
        m.responder(aid, p['id'], 'una')
        assert (await t)['behavior'] == 'allow'
        r = await m.permiso(aid, {'tool_name': 'read', 'motor': 'opencode', 'input': {'filePath': 'a'}})
        assert r['behavior'] == 'allow'
    asyncio.run(correr())


def test_opencode_herramientas_de_jarvis_que_actuan_piden_permiso(oc):
    async def correr():
        m = A.motor
        ag = A.crear({'nombre': 'Barato', 'cli': 'opencode'})
        t = asyncio.create_task(H.llamar(m, ag, 'navegador_click', {'ref': 3}))
        await _esperar(lambda: m.pendientes(ag['id']))
        (p,) = m.pendientes(ag['id'])
        assert p['categoria'] == 'navegador'
        m.responder(ag['id'], p['id'], 'denegar', 'ahí no')
        r = await t
        assert r['isError'] and r['content'][0]['text'] .endswith('te dice: ahí no')
        # Claude ya preguntó por --permission-prompt-tool: acá no se vuelve a preguntar.
        cl = A.crear({'nombre': 'Fuerte'})
        r = await H.llamar(m, cl, 'recordar', {'texto': 'dato'})
        assert not m.pendientes(cl['id']) and 'Guardado' in r['content'][0]['text']
    asyncio.run(correr())


if __name__ == '__main__':
    sys.exit(pytest.main([__file__, '-q']))
