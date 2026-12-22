"""The Chat view reads the CLI's own transcript. The fixtures are real sessions of Claude Code 2.1.355 and Codex
0.179 (against a scripted model), without the rows nobody reads."""
import json
import os

import pytest

from plotspace.core.conversacion import lectores, seguidor

F = os.path.join(os.path.dirname(__file__), 'fixtures', 'conversacion')
CLAUDE, TAREAS = os.path.join(F, 'claude_turnos.jsonl'), os.path.join(F, 'claude_tareas_y_errores.jsonl')
CODEX, OCUPADO = os.path.join(F, 'codex_turnos.jsonl'), os.path.join(F, 'codex_ocupado.jsonl')


def leer(ruta, cli):
    """(items, final state) of a whole transcript."""
    from plotspace.core.conversacion.sala import unir_estado
    s, estado = seguidor.Seguidor(ruta, cli, turnos=10 ** 6), {}
    for op in s.leer()[0]:
        if op['op'] == 'estado':
            unir_estado(estado, op['estado'])
    return s.items, estado


@pytest.fixture(scope='module')
def claude():
    return leer(CLAUDE, 'claude')


def de(items, tipo, **k):
    return [i for i in items if i['tipo'] == tipo and all(i.get(a) == b for a, b in k.items())]


# ─── Claude Code ─────────────────────────────────────────────────────────────

def test_un_turno_con_herramientas(claude):
    items, _ = claude
    leer_, editar, crear = [next(i for i in items if i.get('herramienta') == h) for h in ('Read', 'Edit', 'Write')]
    assert (leer_['clase'], leer_['estado'], leer_['archivo']) == ('leer', 'ok', '/home/demo/tienda/app.js')
    assert 'salida' not in leer_                         # nobody needs the file it read repeated
    assert (editar['clase'], editar['mas'], editar['menos']) == ('editar', 2, 1)
    assert (crear['mas'], crear['nuevo']) == (1, True)
    assert de(items, 'paso', detalle='node -e "console.log(6*7)"')[0]['salida'] == '42'


def test_lo_que_se_nego_no_es_un_error(claude):
    negado = next(i for i in claude[0] if i.get('detalle') == 'ls /no-existe')
    assert (negado['estado'], negado['salida']) == ('denegado', 'No corras eso, usá los tests')


def test_preguntas_y_planes(claude):
    items, _ = claude
    p = de(items, 'pregunta')[0]
    assert p['estado'] == 'ok' and p['respuestas'] == {'¿Qué base de datos usamos?': 'Postgres', '¿Qué partes hago?': 'API, Tests'}
    assert {'ok', 'denegado', 'interrumpido'} <= {i['estado'] for i in de(items, 'plan')}
    assert all(i['md'].startswith('# Plan: carrito') for i in de(items, 'plan'))
    assert not [i for i in de(items, 'paso') if '/plans/' in (i.get('archivo') or '')]      # its file is plumbing


def test_un_mensaje_en_cola_que_se_leyo_en_mitad_del_turno_se_ve(claude):
    # Claude Code never writes a `user` row for it.
    assert de(claude[0], 'persona', texto='mensaje en cola ESC:hola\nsegunda linea')[0]['entrega'] == 'enviado'


def test_lo_rebobinado_se_va_y_las_herramientas_en_paralelo_no(claude):
    textos = [i['texto'] for i in de(claude[0], 'persona')]
    assert 'ESC:demora\ndos lineas' not in textos          # Esc before the first word took it back
    assert {i['salida'] for i in claude[0] if i.get('detalle') in ('echo dos', 'sleep 2; echo uno')} == {'uno', 'dos'}


def test_un_texto_pegado_se_ve_como_se_escribio(claude):
    largos = [i['texto'] for i in de(claude[0], 'persona') if 'línea 59' in i['texto']]
    assert largos and not any('pasted_content' in t for t in largos)


def test_comandos_avisos_y_consola(claude):
    items, _ = claude
    assert de(items, 'comando', texto='! echo hola desde bash')[0]['salida'] == 'hola desde bash'
    assert de(items, 'comando', texto='/model opus')[0]['salida'].startswith('Set model to')
    assert de(items, 'aviso', clave='cli')[0]['texto'] == 'Unknown command: /noexiste'
    assert de(items, 'aviso', clave='interrumpido')


def test_nada_interno_llega_a_la_conversacion(claude):
    todo = json.dumps(claude[0], ensure_ascii=False)
    for interno in ('system-reminder', 'local-command', 'command-name', 'task-notification', 'tool_use_error'):
        assert interno not in todo


def test_el_relleno_que_escribe_al_retomar_no_es_una_respuesta():
    fila = {'type': 'assistant', 'uuid': 'a', 'message': {'model': '<synthetic>', 'content': [{'type': 'text', 'text': 'No response requested.'}]}}
    assert lectores.LectorClaude().fila(fila) == []
    aviso = lectores.LectorClaude().fila({**fila, 'isApiErrorMessage': True})
    assert aviso[0]['item']['tipo'] == 'aviso'


def test_el_estado_de_la_sesion(claude):
    _, e = claude
    assert (e['modelo'], e['esfuerzo'], e['turno']['activo']) == ('claude-haiku-5-5', 'high', False)
    assert e['contexto']['usados'] > 20_000


def test_tareas_subagente_y_errores():
    items, e = leer(TAREAS, 'claude')
    ag = de(items, 'paso', clase='agente')[0]
    assert (ag['estado'], ag['segundo_plano'], 'salida' in ag) == ('ok', True, False)
    assert de(items, 'pensamiento')[0]['texto'].startswith('Primero miro')
    assert [i['codigo'] for i in de(items, 'aviso', clave='api')] == [400, 401]
    assert e['tareas'][0]['texto']


def test_las_tareas_se_siguen_por_su_numero():
    l = lectores.LectorClaude()
    def llamada(i, n, **e):
        return l.fila({'type': 'assistant', 'uuid': 'u' + i, 'message': {'content': [{'type': 'tool_use', 'id': i, 'name': n, 'input': e}]}})
    llamada('a', 'TaskCreate', subject='Leer')
    l.fila({'type': 'user', 'uuid': 'r', 'message': {'content': [{'type': 'tool_result', 'tool_use_id': 'a', 'content': 'ok'}]},
            'toolUseResult': {'task': {'id': '1', 'subject': 'Leer'}}})
    ops = llamada('b', 'TaskUpdate', taskId='1', status='completed')
    assert ops[0]['estado']['tareas'] == [{'id': '1', 'texto': 'Leer', 'estado': 'completed'}]


def test_un_paso_dice_si_ya_empezo():
    # call-started can be written before the row of the call itself.
    for orden in ((0, 1), (1, 0)):
        l = lectores.LectorClaude()
        filas = [{'type': 'assistant', 'uuid': 'u', 'message': {'content': [{'type': 'tool_use', 'id': 't', 'name': 'Bash', 'input': {'command': 'ls'}}]}},
                 {'type': 'call-started', 'toolUseId': 't'}]
        l.fila(filas[orden[0]])
        assert not l.items or l.items['t']['empezo'] is False
        l.fila(filas[orden[1]])
        assert l.items['t']['empezo'] is True


# ─── Codex ───────────────────────────────────────────────────────────────────

def test_codex_un_turno():
    items, e = leer(CODEX, 'codex')
    ed = [i for i in de(items, 'paso', clase='editar') if i['archivo'].endswith('app.js')][-1]
    assert (ed['mas'], ed['menos'], ed['estado']) == (2, 1, 'ok')
    assert [i for i in de(items, 'paso', clase='editar') if i.get('nuevo') and i['mas'] == 1]
    assert de(items, 'paso', detalle='cat app.js')[-1]['clase'] == 'leer'
    assert de(items, 'paso', detalle='ls /no-existe')[-1]['estado'] == 'error'
    assert de(items, 'pensamiento')[0]['texto'] == '**Mirando** el archivo'
    assert de(items, 'aviso', clave='interrumpido')
    assert e['modelo'] == 'gpt-6-sol' and e['contexto']['ventana'] == 258400


def test_codex_ocupado_negado_e_interrumpido():
    items, _ = leer(OCUPADO, 'codex')
    assert de(items, 'persona', texto='mensaje mientras trabaja ESC:hola')
    assert de(items, 'paso')[0]['estado'] == 'denegado'
    assert not [i for i in items if i.get('estado') == 'corriendo']


def test_codex_viejo_tambien_se_lee():
    l = lectores.LectorCodex()
    ops = l.fila({'type': 'event_msg', 'payload': {'type': 'patch_apply_end', 'call_id': 'c', 'success': True, 'changes': {
        '/p/a.py': {'type': 'update', 'unified_diff': '@@ -1 +1 @@\n-a\n+b\n'}}}})
    assert (ops[-1]['item']['mas'], ops[-1]['item']['menos']) == (1, 1)


# ─── Following the file ──────────────────────────────────────────────────────

@pytest.mark.parametrize('ruta,cli', [(CLAUDE, 'claude'), (CODEX, 'codex')])
def test_de_a_pedazos_da_lo_mismo_que_de_una(tmp_path, ruta, cli):
    entero, crudo = leer(ruta, cli)[0], open(ruta, 'rb').read()
    p = tmp_path / 't.jsonl'
    p.write_bytes(b'')
    s = seguidor.Seguidor(str(p), cli, turnos=10 ** 6)
    for i in range(0, len(crudo), 997):
        with open(p, 'ab') as f:
            f.write(crudo[i:i + 997])
        s.leer()
    sin_ref = [{k: v for k, v in i.items() if k != 'ref'} for i in s.items]
    assert sin_ref == [{k: v for k, v in i.items() if k != 'ref'} for i in entero]


@pytest.mark.parametrize('ruta,cli', [(CLAUDE, 'claude'), (CODEX, 'codex')])
def test_las_paginas_juntas_son_la_conversacion(ruta, cli):
    s = seguidor.Seguidor(ruta, cli, turnos=3)
    s.leer()
    ids, antes = [i['id'] for i in s.items], s.desde
    assert s.items[0]['tipo'] == 'persona' and antes
    while antes:
        r = seguidor.pagina(ruta, cli, antes, turnos=3)
        assert r['antes'] < antes
        ids, antes = [i['id'] for i in r['items']] + ids, r['antes']
    todos = [i['id'] for i in leer(ruta, cli)[0]]
    assert [i for i in ids if i in set(todos)] == todos


def test_un_archivo_reemplazado_empieza_de_nuevo(tmp_path):
    p = tmp_path / 't.jsonl'
    p.write_bytes(open(CLAUDE, 'rb').read())
    s = seguidor.Seguidor(str(p), 'claude')
    s.leer()
    p.write_text('{"type":"user","uuid":"x","message":{"content":"otra"}}\n')
    ops, reinicio = s.leer()
    assert reinicio and [i['texto'] for i in s.items] == ['otra']


def test_filas_rotas_o_desconocidas_no_cortan_nada(tmp_path):
    p = tmp_path / 't.jsonl'
    p.write_text('no es json\n[1]\n{"type":"algo-nuevo"}\n{"type":"assistant","message":{"content":7}}\n'
                 '{"type":"user","uuid":"x","message":{"content":"sigue"}}\n')
    s = seguidor.Seguidor(str(p), 'claude')
    s.leer()
    assert [i['texto'] for i in s.items] == ['sigue']


def test_el_detalle_de_un_paso_sale_de_su_fila():
    items, _ = leer(CLAUDE, 'claude')
    ed = next(i for i in items if i.get('herramienta') == 'Edit')
    d = lectores.detalle('claude', seguidor.fila_en(CLAUDE, *ed['ref']))
    assert d['diff'] == [{'archivo': '/home/demo/tienda/app.js',
                          'lineas': ['@@ -1,2 +1,3 @@', '-const A = 1;', '+const A = 2;', '+const B = 3;', ' console.log(A);']}]
    nuevo = next(i for i in items if i.get('herramienta') == 'Write')
    assert lectores.detalle('claude', seguidor.fila_en(CLAUDE, *nuevo['ref']))['diff'][0]['lineas'] == ['+export const x = 1;']
    cx = next(i for i in leer(CODEX, 'codex')[0] if i.get('clase') == 'editar')
    assert any('+const A = 2;' in x['lineas'] for x in lectores.detalle('codex', seguidor.fila_en(CODEX, *cx['ref']))['diff'])


def test_una_referencia_inventada_no_lee_nada():
    items, _ = leer(CLAUDE, 'claude')
    pos, largo = next(i['ref'] for i in items if i.get('ref'))
    for mala in ((pos + 1, largo), (pos, largo + 50), (pos, largo - 9), (-1, 10), (pos, 10 ** 9), (10 ** 9, 5)):
        assert seguidor.fila_en(CLAUDE, *mala) is None
