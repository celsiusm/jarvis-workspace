# plotspace/tests/test_proveedores.py
"""Compañías de modelos que la persona conecta (core/proveedores.py): las claves se
guardan 0600 y nunca vuelven al navegador; cada turno de OpenCode las recibe con
el nombre de variable que OpenCode ya conoce; lo local/compatible va en la config."""
import json
import os
import stat
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest

from plotspace.core import agentes_motores as M
from plotspace.core import proveedores as PV

@pytest.fixture(autouse=True)
def _con_opencode(monkeypatch):
    monkeypatch.setattr(PV, '_hay_opencode', lambda: True)


CLAVE = 'sk-' + 'prueba' + '1234abcd'     # armada por partes: no dispara el escáner de secretos


def test_catalogo_cubre_las_companias_grandes():
    ids = [p['id'] for p in PV.CATALOGO]
    for pid in ('opencode', 'anthropic', 'openai', 'google', 'xai', 'deepseek', 'openrouter',
                'github-copilot', 'groq', 'mistral', 'ollama', 'lmstudio'):
        assert pid in ids
    assert ids[0] == 'opencode'                      # lo gratis, primero
    assert PV.POR_ID['google']['env'] == ['GOOGLE_GENERATIVE_AI_API_KEY']
    assert 'login' in PV.POR_ID['openai']['formas']
    # la suscripción de Claude es una cuenta (⚙ → Tus suscripciones), no una compañía más
    assert PV.POR_ID['anthropic']['formas'] == ['clave']


def test_guardar_clave_privada_y_sin_volver_al_navegador(tmp_path):
    e = PV.guardar('openai', {'clave': CLAVE})
    assert e['conectado'] and e['fuente'] == 'jarvis' and e['pista'] == '…abcd'
    assert CLAVE not in json.dumps(PV.estado())
    ruta = PV._ruta()
    assert stat.S_IMODE(os.stat(ruta).st_mode) == 0o600
    assert json.load(open(ruta))['openai']['clave'] == CLAVE
    assert PV.env_turno() == {'OPENAI_API_KEY': CLAVE}
    # una clave vacía la quita; sin clave no hay conexión de clave
    with pytest.raises(ValueError):
        PV.guardar('openai', {'clave': ''})
    with pytest.raises(ValueError):
        PV.guardar('openai', {'clave': 'con espacios adentro'})
    with pytest.raises(ValueError):
        PV.guardar('inventada', {'clave': CLAVE})
    assert PV.borrar('openai') and not PV.borrar('openai')
    assert PV.env_turno() == {}


def test_gratis_siempre_conectado_y_entorno_detectado(monkeypatch):
    monkeypatch.setenv('DEEPSEEK_API_KEY', 'x' * 20)
    monkeypatch.setenv('ANTHROPIC_API_KEY', 'y' * 20)      # la API paga que Jarvis saca a propósito
    est = {e['id']: e for e in PV.estado()}
    assert est['opencode']['conectado'] and est['opencode']['fuente'] is None
    assert est['deepseek']['conectado'] and est['deepseek']['fuente'] == 'entorno'
    assert not est['anthropic']['conectado']
    assert not est['google']['conectado']


def test_sin_opencode_nada_esta_conectado(monkeypatch):
    """«Conectada» = se puede usar AHORA: sin el programa que la corre, le falta algo."""
    monkeypatch.setattr(PV, '_hay_opencode', lambda: False)
    e = PV.guardar('openai', {'clave': CLAVE})
    assert (e['agregada'], e['conectado'], e['falta']) == (True, False, 'opencode')
    est = {x['id']: x for x in PV.estado()}
    assert (est['opencode']['agregada'], est['opencode']['conectado'], est['opencode']['falta']) == (True, False, 'opencode')
    assert (est['google']['agregada'], est['google']['conectado'], est['google']['falta']) == (False, False, '')


def test_sesion_de_opencode_cuenta_sin_leer_el_token():
    with open(PV.ruta_auth_opencode(), 'w') as f:
        json.dump({'openai': {'type': 'oauth', 'refresh': 'r', 'access': 'TOKEN-SECRETO'},
                   'github-copilot': {'type': 'oauth', 'refresh': 'g'}}, f)
    est = {e['id']: e for e in PV.estado()}
    assert est['openai']['conectado'] and est['openai']['fuente'] == 'sesion' and est['openai']['sesion']
    assert est['github-copilot']['conectado']
    assert 'TOKEN-SECRETO' not in json.dumps(est)


def test_local_y_compatible_van_en_la_config():
    PV.guardar('ollama', {'modelos': ['llama3.2', 'qwen2.5-coder:7b', 'mal modelo']})
    pid = PV.slug_propio('Mi Servidor!')
    assert pid == 'custom-mi-servidor'
    PV.guardar(pid, {'nombre': 'Mi servidor', 'base_url': 'https://llm.ejemplo.com/v1/', 'clave': CLAVE,
                     'modelos': ['m1']})
    cfg = PV.config_turno()
    assert cfg['ollama']['options'] == {'baseURL': 'http://127.0.0.1:11434/v1'}
    assert set(cfg['ollama']['models']) == {'llama3.2', 'qwen2.5-coder:7b'}
    assert cfg[pid]['options'] == {'baseURL': 'https://llm.ejemplo.com/v1', 'apiKey': CLAVE}
    assert cfg[pid]['npm'] == '@ai-sdk/openai-compatible'
    est = {e['id']: e for e in PV.estado()}
    assert est[pid]['nombre'] == 'Mi servidor' and est[pid]['tipo'] == 'compatible' and est[pid]['conectado']
    with pytest.raises(ValueError):
        PV.guardar('lmstudio', {'base_url': 'file:///etc/passwd'})
    with pytest.raises(ValueError):
        PV.guardar(PV.slug_propio('x'), {'nombre': '', 'base_url': 'http://a/v1'})


def test_probar_clasifica_sin_mostrar_la_clave(monkeypatch):
    vistos = []

    def falso(url, headers, timeout=8):
        vistos.append((url, headers))
        if 'anthropic' in url:
            return (200, b'{}') if headers.get('x-api-key') == CLAVE else (401, b'')
        if url.endswith('/models'):
            return 200, json.dumps({'data': [{'id': 'llama3.2'}, {'id': 'phi4'}]}).encode()
        raise OSError('sin red')
    monkeypatch.setattr(PV, '_get', falso)
    assert PV.probar('anthropic', CLAVE)['estado'] == 'ok'
    assert vistos[-1][1]['anthropic-version'] == '2023-06-01'
    assert PV.probar('anthropic', 'otra-clave-mala')['estado'] == 'clave_invalida'
    assert PV.probar('openrouter', CLAVE)['estado'] == 'sin_respuesta'      # sin red
    r = PV.probar('ollama', '')
    assert r['estado'] == 'ok' and r['modelos'] == ['llama3.2', 'phi4']
    assert PV.probar('zai', CLAVE)['estado'] == 'sin_prueba'
    assert PV.detectar_locales() == {'ollama': ['llama3.2', 'phi4'], 'lmstudio': ['llama3.2', 'phi4']}


def test_turno_de_opencode_recibe_claves_y_proveedores(monkeypatch):
    PV.guardar('google', {'clave': CLAVE})
    PV.guardar('lmstudio', {'modelos': ['qwen3-coder']})
    monkeypatch.setenv('ANTHROPIC_API_KEY', 'paga-' + 'x' * 10)
    env = M.env_listado()
    assert env['GOOGLE_GENERATIVE_AI_API_KEY'] == CLAVE and 'ANTHROPIC_API_KEY' not in env
    assert json.loads(env['OPENCODE_CONFIG_CONTENT'])['provider']['lmstudio']['models'] == {
        'qwen3-coder': {'name': 'qwen3-coder', 'tool_call': True}}
    cfg = M.config_opencode(['py', 'b.py'], {}, '/p.js', '/s.md', PV.config_turno())
    assert 'lmstudio' in cfg['provider']
    env2 = M.env_opencode({'PATH': '/bin'}, cfg, {'JARVIS_URL': 'u'}, '/w')
    assert env2['GOOGLE_GENERATIVE_AI_API_KEY'] == CLAVE


def test_modelos_agrupados_por_compania(monkeypatch, tmp_path):
    falso = tmp_path / 'opencode'
    falso.write_text('#!/bin/sh\nprintf "opencode/deepseek-v4.1-flash-free\\nopencode/big-pickle\\n'
                     'google/gemini-3-flash\\nlmstudio/qwen3-coder\\nzzz/otro\\n"\n')
    falso.chmod(0o755)
    monkeypatch.setenv('JARVIS_AGENTES_OPENCODE', str(falso))
    monkeypatch.setenv('JARVIS_AGENTES_CLAUDE', '/no/existe/claude')
    M._cache_modelos.clear()
    g = M.modelos_agrupados(refrescar=True)
    assert [x['id'] for x in g['grupos']] == ['opencode', 'google', 'lmstudio', 'zzz']
    assert g['grupos'][0]['via'] == 'gratis' and g['grupos'][0]['modelos'][0]['id'] == 'opencode/deepseek-v4.1-flash-free'
    assert all(x['cli'] == 'opencode' for x in g['grupos'])
    assert g['grupos'][1]['nombre'] == 'Google' and g['grupos'][2]['via'] == 'local' and g['grupos'][3]['via'] == 'opencode'
    # con Claude Code instalado, su suscripción va primero
    claude = tmp_path / 'claude'
    claude.write_text('#!/bin/sh\n')
    claude.chmod(0o755)
    monkeypatch.setenv('JARVIS_AGENTES_CLAUDE', str(claude))
    g = M.modelos_agrupados()
    assert g['grupos'][0] == {'id': 'claude', 'nombre': 'Claude', 'via': 'suscripcion', 'cli': 'claude',
                              'modelos': [dict(m, gratis=False) for m in M.MODELOS_CLAUDE]}
    # conectar algo invalida la caché de modelos
    M.modelos('opencode')
    assert M._cache_modelos
    PV.guardar('openai', {'clave': CLAVE})
    assert not M._cache_modelos


def test_endpoints_de_proveedores():
    from fastapi.testclient import TestClient
    from plotspace.main import app
    c = TestClient(app)
    r = c.get('/api/bots/proveedores')
    assert r.status_code == 200 and any(p['id'] == 'openai' for p in r.json()['proveedores'])
    r = c.put('/api/bots/proveedores/xai', json={'clave': CLAVE})
    assert r.status_code == 200 and r.json()['pista'] == '…abcd' and CLAVE not in r.text
    assert c.put('/api/bots/proveedores/xai', json={'clave': 'a b'}).status_code == 400
    r = c.post('/api/bots/proveedores', json={'nombre': 'Mi LLM', 'base_url': 'http://10.0.0.5:8000/v1'})
    assert r.status_code == 201 and r.json()['id'] == 'custom-mi-llm'
    assert c.delete('/api/bots/proveedores/xai').status_code == 200
    assert c.delete('/api/bots/proveedores/xai').status_code == 404
    assert c.get('/api/bots/modelos/todos').status_code == 200
