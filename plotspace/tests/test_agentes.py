# plotspace/tests/test_agentes.py
"""Agentes persistentes (core/agentes, agentes_herramientas, agentes_pc puras y
routers/agentes) con un CLI FALSO que imita el stream-json de `claude -p`.

El CLI falso lee el prompt por stdin y, según lo que dice, emite:
  · 'lento'  → tarda (para probar la cola y «parar»)
  · siempre  → init (sesión), un paso Bash con su resultado, texto y result
y deja en un archivo los argv con los que lo llamaron."""
import asyncio
import json
import os
import stat
import sys
import textwrap
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.core import agentes as A
from plotspace.core import agentes_flujo as F
from plotspace.core import agentes_herramientas as H
from plotspace.core import agentes_pc as PC

FAKE = textwrap.dedent('''\
    #!{py}
    import json, sys, time, os
    prompt = sys.stdin.read()
    with open(os.environ['FAKE_LOG'], 'a') as f:
        f.write(json.dumps({{'argv': sys.argv[1:], 'prompt': prompt, 'cwd': os.getcwd()}}) + '\\n')
    def out(d):
        print(json.dumps(d), flush=True)
    if 'ses-vieja' in sys.argv:         # what the real CLI prints when the conversation is gone
        print('No conversation found with session ID: ses-vieja')
        out({{'type': 'result', 'subtype': 'error_during_execution', 'is_error': True, 'session_id': 'ses-vieja',
             'errors': ['No conversation found with session ID: ses-vieja']}})
        sys.exit(1)
    out({{'type': 'system', 'subtype': 'init', 'session_id': 'ses-fake'}})
    if 'corte' in prompt:               # writes half an answer and hangs
        out({{'type': 'stream_event', 'parent_tool_use_id': None, 'event': {{'type': 'content_block_delta',
             'delta': {{'type': 'text_delta', 'text': 'Media respuesta'}}}}}})
        time.sleep(20)
    if 'limite' in prompt:              # the CLI repeats the API error as if it were its answer
        e = "API Error: Request rejected (429) · You've hit your limit · resets 5pm"
        out({{'type': 'assistant', 'parent_tool_use_id': None, 'message': {{'content': [{{'type': 'text', 'text': 'Empecé.'}}]}}}})
        out({{'type': 'assistant', 'parent_tool_use_id': None, 'message': {{'content': [{{'type': 'text', 'text': e}}]}}}})
        out({{'type': 'result', 'subtype': 'success', 'is_error': True, 'result': e, 'session_id': 'ses-fake'}})
        sys.exit(1)
    if 'lento' in prompt:
        time.sleep(3)
    out({{'type': 'stream_event', 'parent_tool_use_id': None, 'event': {{'type': 'content_block_delta',
         'delta': {{'type': 'text_delta', 'text': 'Miro'}}}}}})
    out({{'type': 'assistant', 'parent_tool_use_id': None, 'message': {{'content': [
         {{'type': 'tool_use', 'id': 't1', 'name': 'Bash', 'input': {{'command': 'ls'}}}}]}}}})
    out({{'type': 'user', 'parent_tool_use_id': None, 'message': {{'content': [
         {{'type': 'tool_result', 'tool_use_id': 't1', 'content': 'a.txt'}}]}}}})
    respuesta = 'Hecho: ' + prompt.strip().splitlines()[-1][:60]
    out({{'type': 'assistant', 'parent_tool_use_id': None, 'message': {{'content': [
         {{'type': 'text', 'text': respuesta}}]}}}})
    out({{'type': 'result', 'subtype': 'success', 'is_error': False, 'result': respuesta,
         'session_id': 'ses-fake', 'num_turns': 2, 'duration_ms': 10}})
''')


@pytest.fixture()
def entorno(tmp_path, monkeypatch):
    from plotspace.core import datadir
    fake = tmp_path / 'claude-fake'
    fake.write_text(FAKE.format(py=sys.executable))
    fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
    log = tmp_path / 'llamadas.jsonl'
    monkeypatch.setenv('JARVIS_AGENTES_CLAUDE', str(fake))
    monkeypatch.setenv('FAKE_LOG', str(log))
    monkeypatch.setattr(datadir, 'DATA_DIR', str(tmp_path / 'data'))
    monkeypatch.setattr(A, 'CARPETA_BASE', str(tmp_path / 'agentes'))
    monkeypatch.setattr(A, 'motor', A.Motor())
    return {'log': log, 'tmp': tmp_path}


def _llamadas(log):
    """Los turnos que corrió el CLI falso (sin la consulta de `--help`)."""
    ll = [json.loads(l) for l in log.read_text().splitlines()] if log.exists() else []
    return [x for x in ll if x['argv'] != ['--help']]


async def _esperar(cond, t=10):
    for _ in range(int(t / 0.05)):
        if cond():
            return True
        await asyncio.sleep(0.05)
    return False


# ─── Identidad y persistencia ─────────────────────────────────────────────────

def test_crear_valida_y_pone_defaults(entorno):
    with pytest.raises(ValueError):
        A.crear({'nombre': '  '})
    a = A.crear({'nombre': 'Writer', 'instrucciones': 'Escribí notas'})
    assert a['color'] in A.COLORES and a['forma'] in A.FORMAS
    assert a['carpeta'] == os.path.join(A.CARPETA_BASE, 'writer') == a['directorio']
    # Nace encerrado en su carpeta, y ahí adentro no pregunta; en la web, sí.
    assert a['toca'] == 'computadora' and a['permisos']['comandos'] == 'permitir' and a['permisos']['navegador'] == 'preguntar'
    assert a['modelo'] == 'sonnet' and a['cli'] == 'claude'
    otra = A.crear({'nombre': 'Writer', 'color': 'violeta', 'forma': 'rombo'})
    assert otra['carpeta'] == a['carpeta'] + '-2'                   # dos agentes no comparten carpeta
    assert otra['color'] == 'azul' and otra['forma'] == 'rombo'      # el violeta de antes es azul
    b = A.crear({'nombre': 'Ops'})
    assert (b['color'], b['forma']) != (a['color'], a['forma'])     # se reparten
    with pytest.raises(ValueError):
        A.crear({'nombre': 'X', 'cli': 'otro'})
    with pytest.raises(ValueError):
        A.actualizar(a['id'], {'modelo': 'rm -rf /'})


def test_actualizar_y_borrar(entorno):
    a = A.crear({'nombre': 'Ops'})
    b = A.actualizar(a['id'], {'permisos': {'comandos': 'permitir', 'raro': 1}, 'color': 'nope'})
    assert b['permisos']['comandos'] == 'permitir' and 'raro' not in b['permisos']
    assert b['color'] == A.COLORES[0]
    A.guardar_mensaje(a['id'], 'yo', 'hola')
    assert A.borrar(a['id']) and A.obtener(a['id']) is None
    assert A.mensajes(a['id']) == []


def test_listar_cuenta_no_leidos(entorno):
    a = A.crear({'nombre': 'Writer'})
    A.guardar_mensaje(a['id'], 'yo', 'hola')
    A.guardar_mensaje(a['id'], 'agente', 'listo')
    (fila,) = A.listar()
    assert fila['no_leidos'] == 1 and fila['ultimo']['texto'] == 'listo'
    A.marcar_leido(a['id'])
    assert A.listar()[0]['no_leidos'] == 0


def test_la_fila_dice_lo_que_paso(entorno):
    a = A.crear({'nombre': 'Writer'})
    A.guardar_mensaje(a['id'], 'rutina', '', meta={'tipo': 'saltada', 'rutina': 'Resumen'})
    (fila,) = A.listar()
    assert fila['ultimo']['tipo'] == 'saltada' and fila['ultimo']['rutina'] == 'Resumen' and 'meta' not in fila['ultimo']
    assert fila['necesita'] == 0
    # A card nobody solved keeps the row asking, also after a reload; old ones without the mark don't.
    A.guardar_mensaje(a['id'], 'aviso', 'viejo', meta={'tipo': 'accion_necesaria', 'motivo': 'conectar_correo'})
    A.guardar_mensaje(a['id'], 'aviso', 'x', meta={'tipo': 'accion_necesaria', 'motivo': 'conectar_correo', 'resuelta': False})
    assert A.listar()[0]['necesita'] == 1
    from plotspace.core import agentes_computadora as C
    asyncio.run(C.resolver_avisos('correo_credencial'))
    assert A.listar()[0]['necesita'] == 1
    asyncio.run(C.resolver_avisos('conectar_correo'))
    assert A.listar()[0]['necesita'] == 0


def test_argv_y_sistema():
    ag = {'id': 3, 'nombre': 'Writer', 'modelo': 'opus', 'sesion': 'abc',
          'instrucciones': 'Sé breve', 'memoria': [{'id': 'x1', 'texto': 'usa pnpm'}]}
    sis = A.sistema_de(ag, '/tmp/w', ['Ops'])
    assert 'Writer' in sis and '/tmp/w' in sis and 'Sé breve' in sis and '[x1] usa pnpm' in sis and 'Ops' in sis
    mcp = json.loads(A.mcp_config(3, 'tok', 'http://127.0.0.1:3000', python='py'))
    srv = mcp['mcpServers']['jarvis']
    assert srv['command'] == 'py' and srv['args'][0].endswith('agentes_mcp.py')
    assert srv['env'] == {'JARVIS_URL': 'http://127.0.0.1:3000', 'JARVIS_AGENTE_ID': '3', 'JARVIS_AGENTE_TOKEN': 'tok'}
    argv = A.argv_claude(ag, sis, 'MCP', 'claude')
    assert argv[:2] == ['claude', '-p'] and '--resume' in argv and argv[argv.index('--resume') + 1] == 'abc'
    assert argv[argv.index('--permission-prompt-tool') + 1] == 'mcp__jarvis__permiso'
    assert argv[argv.index('--model') + 1] == 'opus'
    assert '--resume' not in A.argv_claude({**ag, 'sesion': ''}, sis, 'MCP')
    assert '--settings' not in argv                                 # «Toda mi máquina»: como siempre
    encerrado = A.argv_claude({**ag, 'toca': 'computadora', 'carpeta_propia': '/tmp/w', 'directorio': '/tmp/w'}, sis, 'MCP')
    assert '--strict-mcp-config' in encerrado and json.loads(encerrado[encerrado.index('--settings') + 1])['sandbox']['enabled']
    env = A.env_agente({'ANTHROPIC_API_KEY': 'x', 'PATH': '/bin', 'CLAUDECODE': '1'})
    assert 'ANTHROPIC_API_KEY' not in env and 'CLAUDECODE' not in env and env['PATH'] == '/bin'


def test_env_agente_sin_marcas_del_pane():
    """Un server lanzado desde una terminal de Jarvis hereda JARVIS_TERMINAL_ID y
    TMUX: si llegaban al turno del agente, los hooks del enjambre se disparaban
    adentro (briefings, ediciones atribuidas a esa terminal, el guard de commits)."""
    base = {'PATH': '/bin', 'HOME': '/h', 'JARVIS_TERMINAL_ID': '7', 'TMUX': '/tmp/tmux-0/default,1,0',
            'TMUX_PANE': '%3', 'CLAUDE_CODE_SESSION_ID': 's', 'CLAUDE_CODE_CHILD_SESSION': '1',
            'CLAUDE_CODE_SSE_PORT': '9', 'CI': '1', 'JARVIS_DATA_DIR': '/d'}
    env = A.env_agente(base)
    for k in ('JARVIS_TERMINAL_ID', 'TMUX', 'TMUX_PANE', 'CLAUDE_CODE_SESSION_ID',
              'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SSE_PORT', 'CI'):
        assert k not in env, k
    assert env['PATH'] == '/bin' and env['HOME'] == '/h' and env['JARVIS_DATA_DIR'] == '/d'
    assert base['JARVIS_TERMINAL_ID'] == '7'            # no muta lo que recibe


# ─── Motor con el CLI falso ───────────────────────────────────────────────────

def test_un_turno_completo(entorno):
    eventos = []

    async def correr():
        m = A.motor

        async def emitir(d):
            eventos.append(d)
        m.emitir = emitir
        a = A.crear({'nombre': 'Writer'})
        await m.enviar(a['id'], 'listá la carpeta')
        assert await _esperar(lambda: not m.trabajando(a['id']) and not m.en_cola(a['id'])
                              and any(e['type'] == 'agente_mensaje' and e['mensaje']['rol'] == 'agente' for e in eventos))
        return a

    a = asyncio.run(correr())
    msgs = A.mensajes(a['id'])
    assert [x['rol'] for x in msgs] == ['yo', 'agente']
    resp = msgs[1]
    assert resp['estado'] == 'ok' and resp['texto'] == 'Hecho: listá la carpeta'
    assert resp['pasos'][0]['tipo'] == 'comando' and resp['pasos'][0]['estado'] == 'ok'
    assert A.obtener(a['id'])['sesion'] == 'ses-fake'
    (ll,) = _llamadas(entorno['log'])
    assert ll['prompt'] == 'listá la carpeta' and '--resume' not in ll['argv']
    assert os.path.realpath(ll['cwd']) == os.path.realpath(a['directorio'])
    tipos = [e['type'] for e in eventos]
    assert 'agente_turno' in tipos and 'agente_estado' in tipos


def test_segundo_turno_retoma_la_sesion(entorno):
    async def correr():
        m = A.motor
        a = A.crear({'nombre': 'Writer'})
        await m.enviar(a['id'], 'uno')
        await _esperar(lambda: len(A.mensajes(a['id'])) == 2)
        await m.enviar(a['id'], 'dos')
        await _esperar(lambda: len(A.mensajes(a['id'])) == 4)
    asyncio.run(correr())
    ll = _llamadas(entorno['log'])
    assert len(ll) == 2 and ll[1]['argv'][ll[1]['argv'].index('--resume') + 1] == 'ses-fake'


def test_la_carpeta_se_llama_como_el_agente():
    assert [A.slug(x) for x in ('Vigía', 'Señor Ñandú 2', '日本', '')] == ['vigia', 'senor-nandu-2', 'agente', 'agente']


def test_lo_suyo_no_pregunta_y_lo_tuyo_si(entorno):
    a = A.crear({'nombre': 'Ana'})
    assert a['permisos']['comandos'] == 'permitir'
    b = A.actualizar(a['id'], {'toca': 'maquina'})
    assert (b['permisos']['comandos'], b['permisos']['archivos'], b['permisos']['web']) == ('preguntar', 'preguntar', 'permitir')
    # Elegirlo a mano manda; y achicar lo que toca no cambia nada.
    b = A.actualizar(a['id'], {'permisos': {**b['permisos'], 'comandos': 'permitir'}})
    assert A.actualizar(a['id'], {'toca': 'computadora'})['permisos']['comandos'] == 'permitir'
    assert A.crear({'nombre': 'Beto', 'toca': 'maquina'})['permisos']['comandos'] == 'preguntar'


def test_una_conversacion_perdida_sigue_en_otra(entorno):
    a = A.crear({'nombre': 'Memoriosa'})
    A.guardar_mensaje(a['id'], 'yo', 'el proveedor es Kenia AA')
    A.guardar_mensaje(a['id'], 'agente', 'Anotado.')
    A._set(a['id'], sesion='ses-vieja')

    async def correr():
        await A.motor.enviar(a['id'], 'hola')
        assert await _esperar(lambda: len(A.mensajes(a['id'])) == 4)
    asyncio.run(correr())
    ll = _llamadas(entorno['log'])
    assert len(ll) == 2 and '--resume' in ll[0]['argv'] and '--resume' not in ll[1]['argv']
    assert 'Kenia AA' in ll[1]['prompt'] and ll[1]['prompt'].rstrip().endswith('hola')
    assert A.mensajes(a['id'])[-1]['estado'] == 'ok' and A.obtener(a['id'])['sesion'] == 'ses-fake'


def test_un_turno_huerfano_se_corta_al_arrancar_y_se_cuenta(entorno, monkeypatch):
    import psutil
    import subprocess
    a, b = A.crear({'nombre': 'Ana'}), A.crear({'nombre': 'Beto'})
    p = subprocess.Popen(['sleep', '60'])
    A._anotar_turno(a['id'], p.pid)
    ficha = A._ficha_turno(b['id'])         # a recycled pid: it is somebody else's process now
    A._anotar_turno(b['id'], os.getpid())
    d = json.load(open(ficha))
    json.dump({**d, 'nacio': d['nacio'] - 500}, open(ficha, 'w'))
    assert A.cortar_turnos_huerfanos() == 0 and psutil.pid_exists(p.pid)       # a turn of THIS Jarvis
    monkeypatch.setattr(A, '_ARRANQUE', time.time() + 1)
    assert A.cortar_turnos_huerfanos() == 1 and not psutil.pid_exists(p.pid)
    assert not os.path.exists(ficha) and not os.path.exists(A._ficha_turno(a['id']))
    m = A.mensajes(a['id'])[-1]
    assert m['rol'] == 'aviso' and m['estado'] == 'error'
    assert A.cortar_turnos_huerfanos() == 0


def test_cola_quitar_y_parar(entorno):
    eventos = []

    async def correr():
        m = A.motor

        async def emitir(d):
            eventos.append(d)
        m.emitir = emitir
        a = A.crear({'nombre': 'Ops'})
        await m.enviar(a['id'], 'lento uno')
        await _esperar(lambda: m.trabajando(a['id']))
        m2 = await m.enviar(a['id'], 'dos')
        m3 = await m.enviar(a['id'], 'tres')
        assert m2['meta'].get('en_cola') and [c['id'] for c in m.cola(a['id'])] == [m2['id'], m3['id']]
        assert await m.quitar_de_cola(a['id'], m3['id'])
        assert not await m.quitar_de_cola(a['id'], 99999)
        assert await m.parar(a['id'], devolver=True)
        await _esperar(lambda: not m.trabajando(a['id']))
        return a, m2
    a, m2 = asyncio.run(correr())
    msgs = A.mensajes(a['id'])
    # «tres» se quitó y «dos» nunca corrió: Parar lo saca del chat y la UI lo devuelve al compositor
    assert [x['rol'] for x in msgs] == ['yo', 'agente']
    assert msgs[-1]['estado'] == 'parado'
    ev = [e for e in eventos if e['type'] == 'agente_cola' and e.get('quitados')]
    assert ev and ev[-1]['quitados'] == [m2['id']] and ev[-1]['devolver'] is True


def test_parar_conserva_lo_que_ya_habia_escrito(entorno):
    async def correr():
        m = A.motor
        a = A.crear({'nombre': 'Ops'})
        await m.enviar(a['id'], 'corte')
        await _esperar(lambda: (m.vivo(a['id']) or {}).get('vivo'))
        assert await m.parar(a['id'], devolver=True, esperar=True)
        return a
    a = asyncio.run(correr())
    ultimo = A.mensajes(a['id'])[-1]
    assert ultimo['estado'] == 'parado' and ultimo['texto'] == 'Media respuesta'


def test_un_error_se_cuenta_en_palabras(entorno):
    async def correr():
        a = A.crear({'nombre': 'Ops'})
        await A.motor.enviar(a['id'], 'limite')
        await _esperar(lambda: len(A.mensajes(a['id'])) == 2 and not A.motor.trabajando(a['id']))
        return a
    a = asyncio.run(correr())
    m = A.mensajes(a['id'])[-1]
    assert m['estado'] == 'error' and m['texto'] == 'Empecé.'          # what it did write stays, without the raw error
    assert m['meta']['codigo'] == 'limite' and '5pm' in m['meta']['error'] and 'API Error' not in m['meta']['error']
    assert 'API Error' in m['meta']['detalle']
    assert A.listar()[0]['ultimo']['error'] == m['meta']['error']


def test_borrar_el_chat_en_medio_de_un_turno_lo_deja_vacio(entorno):
    """«Borrar el chat» con un turno corriendo: el turno cortado guardaba su «Parado.»
    y su sesión DESPUÉS del borrado (el chat no quedaba vacío y el CLI retomaba la
    conversación borrada). `parar(esperar=True)` lo evita."""
    from plotspace.routers import agentes as R

    async def correr():
        m = A.motor
        R.motor = m
        a = A.crear({'nombre': 'Ops'})
        await m.enviar(a['id'], 'lento uno')
        await _esperar(lambda: m.trabajando(a['id']))
        await asyncio.sleep(0.5)                  # el CLI ya anunció su sesión
        await R.borrar_chat(a['id'])
        await asyncio.sleep(0.3)
        return a
    a = asyncio.run(correr())
    assert A.mensajes(a['id']) == []
    assert A.obtener(a['id'])['sesion'] == ''


def test_lo_encolado_se_muestra_donde_empezo(entorno):
    """«dos» se encola mientras corre «uno»: al arrancar su turno queda marcado
    `tras` = la respuesta a «uno» (la UI lo pinta debajo de esa respuesta)."""
    eventos = []

    async def correr():
        m = A.motor

        async def emitir(d):
            eventos.append(d)
        m.emitir = emitir
        a = A.crear({'nombre': 'Ops'})
        await m.enviar(a['id'], 'lento uno')
        await _esperar(lambda: m.trabajando(a['id']))
        dos = await m.enviar(a['id'], 'dos')
        await _esperar(lambda: len(A.mensajes(a['id'])) == 4)
        return a, dos
    a, dos = asyncio.run(correr())
    msgs = A.mensajes(a['id'])
    assert [x['rol'] for x in msgs] == ['yo', 'yo', 'agente', 'agente']
    resp_uno = msgs[2]
    movido = next(x for x in msgs if x['id'] == dos['id'])
    assert movido['meta']['tras'] == resp_uno['id'] and movido['meta']['en_cola']
    assert any(e['type'] == 'agente_mensaje_actualizado' and e['mensaje']['id'] == dos['id']
               and e['mensaje']['meta']['tras'] == resp_uno['id'] for e in eventos)
    # el primero (agente libre) no se mueve
    assert 'tras' not in msgs[0]['meta']


def test_sin_cli_avisa(entorno, monkeypatch):
    monkeypatch.setenv('JARVIS_AGENTES_CLAUDE', '/no/existe/claude')

    async def correr():
        a = A.crear({'nombre': 'Ops'})
        await A.motor.enviar(a['id'], 'hola')
        await _esperar(lambda: len(A.mensajes(a['id'])) == 2)
        return a
    a = asyncio.run(correr())
    m = A.mensajes(a['id'])[-1]
    assert m['estado'] == 'error' and m['meta']['codigo'] == 'no_instalado'


def test_pedido_entre_agentes(entorno):
    async def correr():
        m = A.motor
        w = A.crear({'nombre': 'Writer'})
        o = A.crear({'nombre': 'Ops'})
        r = await m.pedir(w['id'], 'ops', '¿cómo está el VPS?')
        assert r.startswith('Respuesta de «Ops»') and 'Hecho:' in r
        assert 'No hay ningún agente' in await m.pedir(w['id'], 'nadie', 'x')
        assert 'círculo' in await m.pedir(w['id'], 'Ops', 'x', cadena=[o['id']])
        return w, o
    w, o = asyncio.run(correr())
    recibido = A.mensajes(o['id'])[0]
    assert recibido['meta']['de'] == 'Writer'
    assert any('Pedido de otro agente' in ll['prompt'] for ll in _llamadas(entorno['log']))
    aviso = [x for x in A.mensajes(w['id']) if x['rol'] == 'aviso'][0]
    assert aviso['meta']['tipo'] == 'pedido' and aviso['meta']['a'] == 'Ops'


# ─── Turnos automáticos: sesión aparte + puente al chat ──────────────────────

def test_turnos_automaticos_corren_en_una_sesion_aparte(entorno):
    """Una rutina/vigilancia/webhook o un pedido de otro agente NO retoma el chat de
    la persona (`--resume`): corre en una sesión nueva con su identidad y memoria, y
    la sesión del chat queda como estaba. La respuesta se ve en el chat igual."""
    async def correr():
        m = A.motor
        a = A.crear({'nombre': 'Ops'})
        A._set(a['id'], sesion='ses-persona')
        for fuente in ('rutina', 'correo', 'pagina', 'webhook'):
            await m.enviar(a['id'], f'corrida {fuente}', meta={'fuente': fuente, 'rutina': 'Diario'}, rol='rutina')
        w = A.crear({'nombre': 'Writer'})
        await m.pedir(w['id'], 'Ops', 'un pedido')
        await _esperar(lambda: not m.trabajando(a['id']) and not m.en_cola(a['id']))
        return a
    a = asyncio.run(correr())
    ll = _llamadas(entorno['log'])
    assert len(ll) == 5
    for x in ll:
        assert '--resume' not in x['argv'], x['prompt']
        assert '--append-system-prompt' in x['argv']               # identidad + memoria, igual
    assert A.obtener(a['id'])['sesion'] == 'ses-persona'          # el chat no se pisó
    resp = [x for x in A.mensajes(a['id']) if x['rol'] == 'agente']
    assert len(resp) == 5 and all(x['meta'].get('aparte') for x in resp)
    assert {x['meta']['aparte']['fuente'] for x in resp} == {'rutina', 'correo', 'pagina', 'webhook', 'agente'}
    assert all(A.AVISO_APARTE in x['argv'][x['argv'].index('--append-system-prompt') + 1] for x in ll)


def test_la_persona_recibe_lo_que_hicieron_las_corridas_aparte(entorno):
    """Puente: el próximo mensaje de la PERSONA lleva un prefacio corto con lo que
    respondieron las corridas automáticas desde su último mensaje (≤3, la más nueva
    al final); el siguiente ya no lo repite. El chat guarda sólo lo que escribió."""
    async def correr():
        m = A.motor
        a = A.crear({'nombre': 'Ops'})
        await m.enviar(a['id'], 'hola')
        await _esperar(lambda: len(A.mensajes(a['id'])) == 2)
        for i in range(4):
            await m.enviar(a['id'], f'revisá el server {i}', meta={'fuente': 'rutina', 'rutina': f'R{i}'}, rol='rutina')
        await _esperar(lambda: len(A.mensajes(a['id'])) == 10)
        await m.enviar(a['id'], 'contame más de eso')
        await _esperar(lambda: len(A.mensajes(a['id'])) == 12)
        await m.enviar(a['id'], 'gracias')
        await _esperar(lambda: len(A.mensajes(a['id'])) == 14)
        return a
    a = asyncio.run(correr())
    ll = _llamadas(entorno['log'])
    puente = next(x for x in ll if x['prompt'].endswith('contame más de eso'))
    p = puente['prompt']
    assert 'R0' not in p and p.index('R1') < p.index('R2') < p.index('R3')     # las 3 últimas, en orden
    assert 'Hecho: revisá el server 3' in p
    assert '--resume' in puente['argv']                                        # el chat de la persona
    assert next(x for x in ll if x['prompt'].endswith('gracias'))['prompt'] == 'gracias'
    assert ll[0]['prompt'] == 'hola'
    assert [x['texto'] for x in A.mensajes(a['id']) if x['rol'] == 'yo'] == ['hola', 'contame más de eso', 'gracias']


def test_prefacio_puente_puro():
    largo = 'x' * 5000
    items = [{'fuente': 'rutina', 'nombre': f'R{i}', 'ts': '2026-12-12T10:0%d:00' % i, 'texto': largo} for i in range(5)]
    p = A.prefacio_puente(items)
    assert p.count('x' * (A.MAX_PUENTE_CHARS - 1) + '…') == A.MAX_PUENTE and 'x' * A.MAX_PUENTE_CHARS not in p
    assert 'R0' not in p and 'R1' not in p and p.index('R2') < p.index('R4')
    assert A.prefacio_puente([]) == ''
    p = A.prefacio_puente([{'fuente': 'agente', 'nombre': 'Writer', 'ts': '', 'texto': 'listo'},
                           {'fuente': 'correo', 'nombre': 'Banco', 'ts': '', 'texto': 'llegó'}])
    assert '«Writer»' in p and '«Banco»' in p and p.index('listo') < p.index('llegó')


def test_la_memoria_nueva_llega_a_la_sesion_del_chat(entorno, monkeypatch):
    """`claude -p --resume` reusa el system prompt del PRIMER turno (snapshot, Claude
    Code 2.1): un `recordar` no llegaba nunca. Si lo que sabe el agente cambió desde
    que empezó la sesión — y el CLI tiene la opción — va `--system-prompt-snapshot off`
    (y queda así en esa sesión). Sin cambios, el snapshot sigue (más barato)."""
    from plotspace.core import agentes_motores as M
    monkeypatch.setattr(M, 'soporta', lambda binario, opcion: opcion == '--system-prompt-snapshot')

    async def correr():
        m = A.motor
        a = A.crear({'nombre': 'Ops'})
        for i, texto in enumerate(('uno', 'dos', 'tres', 'cuatro')):
            if texto == 'tres':
                A.guardar_memoria(a['id'], [{'id': 'm1', 'texto': 'usa pnpm'}])
            await m.enviar(a['id'], texto)
            await _esperar(lambda: len(A.mensajes(a['id'])) == 2 * (i + 1))
    asyncio.run(correr())
    ll = _llamadas(entorno['log'])
    flag = ['--system-prompt-snapshot' in x['argv'] for x in ll]
    assert flag == [False, False, True, True]
    tres = ll[2]['argv']
    assert tres[tres.index('--system-prompt-snapshot') + 1] == 'off'
    assert '[m1] usa pnpm' in tres[tres.index('--append-system-prompt') + 1]


def test_soporta_lee_la_ayuda_del_cli(tmp_path):
    from plotspace.core import agentes_motores as M
    falso = tmp_path / 'cli'
    falso.write_text('#!/bin/sh\necho "  --system-prompt-snapshot <on|off>  Record"\n')
    falso.chmod(0o755)
    assert M.soporta(str(falso), '--system-prompt-snapshot')
    assert not M.soporta(str(falso), '--no-existe')
    assert not M.soporta(str(tmp_path / 'no-hay'), '--system-prompt-snapshot')


# ─── Permisos ─────────────────────────────────────────────────────────────────

def test_permiso_permitir_preguntar_y_siempre(entorno):
    async def correr():
        m = A.motor
        a = A.crear({'nombre': 'Ops', 'toca': 'maquina', 'permisos': {'archivos': 'permitir'}})
        aid = a['id']
        r = await m.permiso(aid, {'tool_name': 'Write', 'input': {'file_path': 'x'}})
        assert r == {'behavior': 'allow', 'updatedInput': {'file_path': 'x'}}
        assert (await m.permiso(aid, {'tool_name': 'Read', 'input': {}}))['behavior'] == 'allow'

        t = asyncio.create_task(m.permiso(aid, {'tool_name': 'Bash',
                                                'input': {'command': 'sudo x', 'description': 'Reinicia'}}))
        await _esperar(lambda: m.pendientes(aid))
        (p,) = m.pendientes(aid)
        assert p['categoria'] == 'comandos' and p['detalle'] == 'sudo x' and p['motivo'] == 'Reinicia'
        assert m.estado(aid) == 'esperando'
        assert not m.responder(aid, 'otro-id', 'una')
        assert m.responder(aid, p['id'], 'siempre')
        assert (await t)['behavior'] == 'allow'
        assert A.obtener(aid)['permisos']['comandos'] == 'permitir'
        assert (await m.permiso(aid, {'tool_name': 'Bash', 'input': {}}))['behavior'] == 'allow'

        m._turnos[aid] = F.nuevo_turno()                # en medio de un turno
        t = asyncio.create_task(m.permiso(aid, {'tool_name': 'mcp__jarvis__navegador_click', 'input': {'ref': 2}}))
        await _esperar(lambda: m.pendientes(aid))
        m.responder(aid, m.pendientes(aid)[0]['id'], 'denegar', 'no toques eso')
        r = await t
        assert r == {'behavior': 'deny', 'message': 'no toques eso'}
        assert m._turnos[aid]['denegados'] == ['navegador_click']    # su paso dirá «Denegado»
        m._turnos.pop(aid)
    asyncio.run(correr())


def test_permiso_para_la_tarea(entorno):
    async def correr():
        m = A.motor
        aid = A.crear({'nombre': 'Ops', 'toca': 'maquina'})['id']
        m._tarea_ok[aid] = set()
        t = asyncio.create_task(m.permiso(aid, {'tool_name': 'Edit', 'input': {}}))
        await _esperar(lambda: m.pendientes(aid))
        m.responder(aid, m.pendientes(aid)[0]['id'], 'tarea')
        assert (await t)['behavior'] == 'allow'
        assert (await m.permiso(aid, {'tool_name': 'Write', 'input': {}}))['behavior'] == 'allow'
        assert A.obtener(aid)['permisos']['archivos'] == 'preguntar'    # no quedó guardado
    asyncio.run(correr())


# ─── Herramientas ─────────────────────────────────────────────────────────────

def test_catalogo_y_memoria(entorno):
    a = A.crear({'nombre': 'Ops'})
    nombres = {t['name'] for t in H.catalogo(a)}
    assert {'permiso', 'navegador_ver', 'navegador_click', 'recordar', 'pedir_a_agente'} <= nombres

    async def correr():
        r = await H.llamar(A.motor, a, 'recordar', {'texto': 'el deploy es con make'})
        assert 'Guardado' in r['content'][0]['text']
        mid = A.memoria(a['id'])[0]['id']
        r = await H.llamar(A.motor, a, 'olvidar', {'id': mid})
        assert r['content'][0]['text'] == 'Olvidado.' and A.memoria(a['id']) == []
        r = await H.llamar(A.motor, a, 'inventada', {})
        assert r['isError']
    asyncio.run(correr())


# ─── Computadora: capas puras ─────────────────────────────────────────────────

def test_pc_puras():
    snap = {'titulo': 'GitHub', 'url': 'https://github.com/login',
            'elementos': [{'ref': 1, 'rol': 'campo', 'nombre': 'Usuario', 'valor': 'ana'},
                          {'ref': 2, 'rol': 'botón', 'nombre': 'Entrar', 'valor': ''}],
            'texto': 'Iniciá sesión'}
    t = PC.texto_snapshot(snap)
    assert 'Página: GitHub — https://github.com/login' in t
    assert '[1] campo «Usuario» = "ana"' in t and '[2] botón «Entrar»' in t and 'Iniciá sesión' in t
    assert 'No hay elementos' in PC.texto_snapshot({'elementos': []})
    # Dieta: los que no entraron se cuentan; el estado tras una acción es corto y sin texto
    t = PC.texto_snapshot({**snap, 'total': 140})
    assert '2 de 140' in t and 'navegador_ver' in t
    e = PC.texto_estado({**snap, 'total': 2}, 'Clic hecho.')
    assert e.startswith('Clic hecho. Ahora: https://github.com/login — «GitHub»')
    assert '[2] botón «Entrar»' in e and 'Iniciá sesión' not in e
    assert PC.MAX_ELEMENTOS == 60 and PC.MAX_TEXTO_VER == 2000 and PC.MAX_ANCHO_VER == 1024
    assert PC.escala_ver(1280) == 0.8 and PC.escala_ver(900) == 1.0
    assert PC.sitio_de('https://www.github.com/x') == 'github.com' and PC.sitio_de('nada') == ''
    assert PC.tecla_playwright('ctrl+a') == 'Control+a' and PC.tecla_playwright('enter') == 'Enter'
    assert PC.tecla_playwright('f5') == 'F5'


def test_huerfanos_por_perfil(tmp_path):
    perfil = str(tmp_path / 'agentes' / '3' / 'navegador')
    procs = [(10, ['chrome', f'--user-data-dir={perfil}', '--headless']),
             (11, ['chrome', f'--user-data-dir={perfil}-otro']),
             (12, ['python', 'x.py']),
             (13, ['chrome', '--type=renderer', f'--user-data-dir={perfil}'])]
    assert PC.procesos_con_perfil(perfil, procs) == [10, 13]
    assert PC.matar_huerfanos(str(tmp_path / 'nadie')) == 0


# ─── API ──────────────────────────────────────────────────────────────────────

def _cliente():
    from plotspace.routers import agentes as R
    R.motor = A.motor
    app = FastAPI()
    app.include_router(R.router)
    return TestClient(app), R


def test_api_crud_y_mcp(entorno):
    c, R = _cliente()
    assert c.post('/api/bots', json={'nombre': ''}).status_code == 400
    r = c.post('/api/bots', json={'nombre': 'Writer', 'modelo': 'haiku'})
    assert r.status_code == 201
    aid = r.json()['id']
    assert r.json()['estado_vivo'] == 'libre'
    lista = c.get('/api/bots').json()['agentes']
    assert lista[0]['nombre'] == 'Writer' and lista[0]['aprobacion'] is None
    d = c.get(f'/api/bots/{aid}').json()
    assert d['mensajes'] == [] and d['turno'] is None and d['cola'] == []
    assert c.patch(f'/api/bots/{aid}', json={'instrucciones': 'Hola'}).json()['instrucciones'] == 'Hola'
    assert c.get('/api/bots/999').status_code == 404
    assert c.post(f'/api/bots/{aid}/mensajes', json={'texto': '  '}).status_code == 400
    assert c.post(f'/api/bots/{aid}/aprobaciones/nada', json={'decision': 'una'}).status_code == 404
    assert c.delete(f'/api/bots/{aid}/cola/5').status_code == 404
    mem = c.post(f'/api/bots/{aid}/memoria', json={'texto': 'usa pnpm'}).json()['memoria']
    assert mem[0]['texto'] == 'usa pnpm'
    assert c.delete(f'/api/bots/{aid}/memoria/{mem[0]["id"]}').json()['memoria'] == []
    op = c.get('/api/bots/opciones').json()
    assert 'violeta' not in op['colores'] and 'rosa' not in op['colores'] and len(op['formas']) == 6 and op['modelos'][0]['id'] == 'opus'
    # El puente MCP exige el token del agente
    assert c.get(f'/api/bots/{aid}/mcp/herramientas').status_code == 403
    tok = A.motor.token(aid)
    r = c.get(f'/api/bots/{aid}/mcp/herramientas', headers={'X-Jarvis-Agente': tok})
    assert any(t['name'] == 'navegador_ver' for t in r.json()['tools'])
    r = c.post(f'/api/bots/{aid}/mcp/llamar', headers={'X-Jarvis-Agente': tok},
               json={'nombre': 'recordar', 'args': {'texto': 'dato'}})
    assert 'Guardado' in r.json()['content'][0]['text']
    assert c.post(f'/api/bots/{aid}/mcp/llamar', headers={'X-Jarvis-Agente': 'otro'},
                  json={'nombre': 'recordar'}).status_code == 403
    assert c.delete(f'/api/bots/{aid}').json() == {'ok': True}
    assert c.get('/api/bots').json()['agentes'] == []


if __name__ == '__main__':
    sys.exit(pytest.main([__file__, '-q']))
