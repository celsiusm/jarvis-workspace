# plotspace/tests/test_agentes_flujo.py
"""Agentes — capa pura del turno (core/agentes_flujo) y el puente MCP
(core/agentes_mcp.Puente). Las líneas imitan las del CLI real (claude 2.1.x
con --output-format stream-json --include-partial-messages)."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from plotspace.core import agentes_flujo as F
from plotspace.core.agentes_mcp import Puente


def _l(d):
    return json.dumps(d)


INIT = _l({'type': 'system', 'subtype': 'init', 'session_id': 'ses-1', 'tools': ['Bash']})
DELTA = _l({'type': 'stream_event', 'parent_tool_use_id': None,
            'event': {'type': 'content_block_delta', 'index': 0,
                      'delta': {'type': 'text_delta', 'text': 'Miro '}}})
TEXTO = _l({'type': 'assistant', 'parent_tool_use_id': None,
            'message': {'content': [{'type': 'text', 'text': 'Miro los merges primero.'}]}})
TOOL = _l({'type': 'assistant', 'parent_tool_use_id': None,
           'message': {'content': [{'type': 'tool_use', 'id': 'tu1', 'name': 'Bash',
                                    'input': {'command': 'git log --oneline -5'}}]}})
TOOL_MCP = _l({'type': 'assistant', 'parent_tool_use_id': None,
               'message': {'content': [{'type': 'tool_use', 'id': 'tu2', 'name': 'mcp__jarvis__navegador_abrir',
                                        'input': {'url': 'https://github.com'}}]}})
RES = _l({'type': 'user', 'parent_tool_use_id': None,
          'message': {'role': 'user', 'content': [{'type': 'tool_result', 'tool_use_id': 'tu1',
                                                   'content': 'abc123 fix: algo'}]}})
RES_ERR = _l({'type': 'user', 'parent_tool_use_id': None,
              'message': {'role': 'user', 'content': [{'type': 'tool_result', 'tool_use_id': 'tu2', 'is_error': True,
                                                       'content': [{'type': 'text', 'text': 'URL no permitida'}]}]}})
FIN = _l({'type': 'result', 'subtype': 'success', 'is_error': False, 'result': 'Listo.',
          'session_id': 'ses-1', 'num_turns': 3, 'duration_ms': 2300})
SUB = _l({'type': 'assistant', 'parent_tool_use_id': 'tuX',
          'message': {'content': [{'type': 'text', 'text': 'texto de un subagente'}]}})


def test_eventos_de_cada_linea():
    assert list(F.eventos(INIT)) == [{'t': 'sesion', 'id': 'ses-1'}]
    assert list(F.eventos(DELTA)) == [{'t': 'delta', 'texto': 'Miro '}]
    assert list(F.eventos(TEXTO)) == [{'t': 'texto', 'texto': 'Miro los merges primero.'}]
    (p,) = list(F.eventos(TOOL))
    assert p['t'] == 'paso' and p['id'] == 'tu1' and p['tipo'] == 'comando'
    assert p['categoria'] == 'comandos' and p['detalle'] == 'git log --oneline -5'
    (p2,) = list(F.eventos(TOOL_MCP))
    assert p2['herramienta'] == 'navegador_abrir' and p2['categoria'] == 'lectura'
    assert list(F.eventos(RES)) == [{'t': 'paso_fin', 'id': 'tu1', 'ok': True, 'resumen': 'abc123 fix: algo'}]
    (e,) = list(F.eventos(RES_ERR))
    assert e['ok'] is False and e['resumen'] == 'URL no permitida'
    (f,) = list(F.eventos(FIN))
    assert f == {'t': 'fin', 'ok': True, 'texto': 'Listo.', 'sesion': 'ses-1', 'turnos': 3,
                 'subtipo': 'success', 'ms': 2300}


def test_ignora_ruido_y_subagentes():
    assert list(F.eventos('')) == []
    assert list(F.eventos('npm WARN algo')) == []
    assert list(F.eventos('{roto')) == []
    assert list(F.eventos(SUB)) == []
    assert list(F.eventos(_l({'type': 'rate_limit_event'}))) == []


def test_aplicar_arma_el_mensaje():
    turno = F.nuevo_turno()
    for i, linea in enumerate([INIT, DELTA, TEXTO, TOOL, RES, TOOL_MCP, RES_ERR, FIN]):
        for ev in F.eventos(linea):
            F.aplicar(turno, ev, 100.0 + i)
    assert turno['texto'] == 'Miro los merges primero.'
    assert turno['vivo'] == ''
    assert [p['estado'] for p in turno['pasos']] == ['ok', 'error']
    assert turno['pasos'][0]['inicio'] == 103.0 and turno['pasos'][0]['fin'] == 104.0


def test_lo_que_la_persona_denego_dice_denegado_no_fallo():
    """Motor.permiso anota en `denegados` la herramienta que la persona no dejó: su
    paso queda 'denegado' (una sola vez: otro error de la misma herramienta es un fallo)."""
    turno = F.nuevo_turno()
    turno['denegados'] = ['Bash']
    for ev in F.eventos(TOOL):            # Bash
        F.aplicar(turno, ev, 1.0)
    F.aplicar(turno, {'t': 'paso_fin', 'id': turno['pasos'][0]['id'], 'ok': False, 'resumen': 'no'}, 2.0)
    assert turno['pasos'][0]['estado'] == 'denegado' and turno['denegados'] == []
    F.aplicar(turno, {'t': 'paso', 'id': 'b2', 'herramienta': 'Bash', 'tipo': 'comando', 'titulo': 'x',
                      'detalle': '', 'categoria': 'comandos'}, 3.0)
    F.aplicar(turno, {'t': 'paso_fin', 'id': 'b2', 'ok': False, 'resumen': 'boom'}, 4.0)
    assert turno['pasos'][1]['estado'] == 'error'


def test_fin_sin_texto_usa_el_resultado_y_cierra_pasos_colgados():
    turno = F.nuevo_turno()
    for ev in F.eventos(TOOL):
        F.aplicar(turno, ev, 1.0)
    F.aplicar(turno, {'t': 'fin', 'ok': False, 'texto': 'Se cortó'}, 2.0)
    assert turno['texto'] == 'Se cortó'
    assert turno['pasos'][0]['estado'] == 'error' and turno['pasos'][0]['fin'] == 2.0


def test_categorias_y_decision():
    assert F.categoria('Bash') == 'comandos'
    assert F.categoria('Edit') == 'archivos'
    assert F.categoria('WebFetch') == 'web'
    assert F.categoria('mcp__jarvis__navegador_click') == 'navegador'
    assert F.categoria('mcp__jarvis__navegador_escribir') == 'navegador'
    assert F.categoria('mcp__jarvis__navegador_ver') == 'lectura'
    assert F.categoria('mcp__jarvis__recordar') == 'lectura'
    assert F.categoria('mcp__jarvis__escritorio_ver') == 'lectura' and F.categoria('mcp__jarvis__pull_requests') == 'lectura'
    assert F.categoria('mcp__jarvis__escritorio_click') == 'navegador' and F.categoria('mcp__jarvis__escritorio_abrir_app') == 'comandos'
    assert F.categoria('Read') == 'lectura'
    assert F.decidir({}, 'comandos') == 'preguntar'
    assert F.decidir({'comandos': 'permitir'}, 'comandos') == 'permitir'
    assert F.decidir({}, 'archivos') == 'preguntar' and F.decidir({}, 'web') == 'permitir'
    assert F.decidir('{"archivos": "preguntar"}', 'archivos') == 'preguntar'
    assert F.decidir({'comandos': 'cualquiera'}, 'comandos') == 'preguntar'
    assert F.decidir({}, 'lectura') == 'permitir'
    assert F.decidir({}, 'otro') == 'permitir'
    p = {'sitios': ['GitHub.com ', 'github.com', '', 3]}
    assert F.permisos_normalizados(p)['sitios'] == ['github.com']
    assert F.decidir(p, 'navegador', 'github.com') == 'permitir'
    assert F.decidir(p, 'navegador', 'x.com') == 'preguntar'
    assert F.decidir(p, 'comandos', 'github.com') == 'preguntar'


def test_paso_de_es_legible():
    assert F.paso_de('Read', {'file_path': '/a/b.py'})['detalle'] == '/a/b.py'
    assert F.paso_de('mcp__jarvis__navegador_click', {'ref': 4})['detalle'] == '[4]'
    assert F.paso_de('mcp__jarvis__escritorio_escribir', {'texto': 'hola'})['tipo'] == 'escritorio'
    largo = F.paso_de('Bash', {'command': 'x' * 900})['detalle']
    assert len(largo) == 300 and largo.endswith('…')
    assert F.paso_de('Raro', {})['tipo'] == 'otro'
    assert F.motivo_de({'command': 'ls', 'description': 'Lista la carpeta'}) == 'Lista la carpeta'
    assert F.motivo_de({'motivo': 'Para entrar a GitHub'}) == 'Para entrar a GitHub'
    assert F.motivo_de(None) == ''


# ─── Puente MCP ───────────────────────────────────────────────────────────────

class _Back:
    def __init__(self):
        self.llamadas = []

    def herramientas(self):
        return [{'name': 'navegador_ver', 'inputSchema': {'type': 'object'}}]

    def llamar(self, nombre, args):
        self.llamadas.append((nombre, args))
        if nombre == 'explota':
            raise RuntimeError('se cayó')
        return {'content': [{'type': 'text', 'text': 'ok'}]}


def test_puente_mcp_responde_el_protocolo():
    b = _Back()
    p = Puente(b)
    r = p.procesar({'jsonrpc': '2.0', 'id': 1, 'method': 'initialize',
                    'params': {'protocolVersion': '2025-06-18'}})
    assert r['result']['protocolVersion'] == '2025-06-18'
    assert r['result']['capabilities'] == {'tools': {}}
    assert p.procesar({'jsonrpc': '2.0', 'method': 'notifications/initialized'}) is None
    r = p.procesar({'jsonrpc': '2.0', 'id': 2, 'method': 'tools/list'})
    assert r['result']['tools'][0]['name'] == 'navegador_ver'
    r = p.procesar({'jsonrpc': '2.0', 'id': 3, 'method': 'tools/call',
                    'params': {'name': 'navegador_ver', 'arguments': {'a': 1}}})
    assert r['result']['content'][0]['text'] == 'ok' and b.llamadas == [('navegador_ver', {'a': 1})]
    r = p.procesar({'jsonrpc': '2.0', 'id': 4, 'method': 'tools/call', 'params': {'name': 'explota'}})
    assert r['result']['isError'] is True and 'se cayó' in r['result']['content'][0]['text']
    r = p.procesar({'jsonrpc': '2.0', 'id': 5, 'method': 'resources/list'})
    assert r['error']['code'] == -32601
    assert p.procesar({'jsonrpc': '2.0', 'id': 6, 'method': 'ping'})['result'] == {}


if __name__ == '__main__':
    import pytest
    sys.exit(pytest.main([__file__, '-q']))


def test_errores_del_cli_en_palabras():
    casos = {
        'Failed to authenticate. API Error: 401 OAuth token has expired': 'login',
        'API Error: 500 Internal server error. This is a server-side issue': 'sobrecarga',
        'API Error: 529 overloaded_error': 'sobrecarga',
        'API Error: Connection error (ECONNREFUSED)': 'sin_red',
        'Error: --resume requires a valid session ID. Usage: claude -p --resume <id>': 'otro',
        '': 'otro',
    }
    for crudo, codigo in casos.items():
        e = F.error_claro(crudo)
        assert e['codigo'] == codigo, crudo
        assert 'API Error' not in e['error'] and '--resume' not in e['error'] and e['detalle'] == crudo
    assert 'OpenCode' in F.error_claro('algo raro', 'opencode')['error']
    assert F.sin_repetir_error('Hice uno.\n\nAPI Error: 500', 'API Error: 500') == 'Hice uno.'
    assert F.sin_repetir_error('Hice uno.', '') == 'Hice uno.'
