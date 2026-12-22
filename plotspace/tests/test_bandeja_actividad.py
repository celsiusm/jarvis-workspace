# plotspace/tests/test_bandeja_actividad.py
"""Barra lateral global (terminales · Bandeja):

  · core/bandeja.extraer_pregunta sobre panes reales de Claude Code, Codex,
    Gemini y prompts y/n de shell; plan_respuesta (qué teclas se mandan).
  · core/actividad: mapeo de eventos, un cierre = una entrada, persistencia
    con tope, lo que guardaban versiones viejas y el listener.
  · GET /api/agentes, POST /api/agentes/{id}/responder y GET /api/actividad
    con fuentes y motor de terminales falsos."""
import asyncio
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.core import actividad, atencion, bandeja, pane_capture
from plotspace.core import terminal_backend
from plotspace.core.database import get_db
from plotspace.routers import tasks


# ─── Panes de verdad ──────────────────────────────────────────────────────────

CLAUDE_BASH = """\
● I'll run the test suite to check everything passes.

╭───────────────────────────────────────────────────────────────────────────────╮
│ Bash command                                                                  │
│                                                                               │
│   npm test                                                                    │
│   Run the test suite                                                          │
│                                                                               │
│ Do you want to proceed?                                                       │
│ \x1b[36m❯\x1b[39m \x1b[36m1. Yes\x1b[39m                                                                      │
│   2. Yes, and don't ask again for npm test commands in /home/user/proj        │
│   3. No, and tell Claude what to do differently (\x1b[1mesc\x1b[22m)                         │
╰───────────────────────────────────────────────────────────────────────────────╯



"""

# Claude Code 2.x: sin caja, separadores horizontales y la pregunta cortada por
# el ancho del pane.
CLAUDE_EDIT = """\
● Update(plotspace/routers/tasks.py)
────────────────────────────────────────────────────────────────────
 Edit file
 plotspace/routers/tasks.py
╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
  10   import asyncio
  11 + import json
╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
 Do you want to make this edit to
 tasks.py?
 ❯ 1. Yes
   2. Yes, allow all edits during this session (shift+tab)
   3. No, and tell Claude what to do differently (esc)

"""

CLAUDE_TRUST = """\
╭─────────────────────────────────────────────────────╮
│ Do you trust the files in this folder?              │
│                                                     │
│ /home/user/proj                                     │
│                                                     │
│ Claude Code may read files in this folder.          │
│                                                     │
│ ❯ 1. Yes, proceed                                   │
│   2. No, exit                                       │
╰─────────────────────────────────────────────────────╯
   Enter to confirm · Esc to exit
"""

# AskUserQuestion: cada opción con su descripción debajo.
CLAUDE_ASK = """\
☐ Library

Which date library should we use?

❯ 1. date-fns
     Lightweight, tree-shakable
  2. dayjs
     Tiny, moment-compatible API
  3. Type something.

Enter to select · Tab/Arrow keys to navigate · Esc to cancel
"""

CODEX = """\
• Running npm install to fetch the deps.

Would you like to run the following command?

Reason: need to install dependencies

$ npm install

› 1. Yes, proceed (y)
  2. Yes, and don't ask again for this command (a)
  3. No, and tell Codex what to do differently (esc)

Press enter to confirm or esc to cancel
"""

GEMINI = """\
╭──────────────────────────────────────────╮
│ ?  Shell npm test                        │
│                                          │
│ Allow execution?                         │
│                                          │
│ ● 1. Yes, allow once                     │
│   2. Yes, allow always ...               │
│   3. No (esc)                            │
╰──────────────────────────────────────────╯
"""

APT_YN = """\
Reading package lists... Done
The following NEW packages will be installed:
  libfoo libbar
Do you want to continue? [Y/n] """

YN_SOLO = """\
Overwrite existing file src/a.py?
(y/n): """

PREGUNTA_LIBRE = """\
● I found two candidate libraries. Should I go with date-fns or
  dayjs?

╭──────────────────────────────────────────╮
│ >                                        │
╰──────────────────────────────────────────╯
  ? for shortcuts
"""

# Una lista numerada de PROSA con el prompt de entrada debajo: no es un menú.
PROSA_LISTA = """\
● Here's the plan:
  1. Refactor the router
  2. Add tests
  3. Update docs

╭──────────────────────────────────────────╮
│ >                                        │
╰──────────────────────────────────────────╯
  ? for shortcuts
"""

SHELL = "user@host:~/proj$ ls\nREADME.md  src\nuser@host:~/proj$ "


# ─── extraer_pregunta ─────────────────────────────────────────────────────────

def test_claude_permiso_bash():
    p = bandeja.extraer_pregunta(CLAUDE_BASH)
    assert p['pregunta'] == 'Do you want to proceed?'
    assert p['yn'] is False
    assert p['opciones'] == [
        {'tecla': '1', 'texto': 'Yes'},
        {'tecla': '2', 'texto': "Yes, and don't ask again for npm test commands in /home/user/proj"},
        {'tecla': '3', 'texto': 'No, and tell Claude what to do differently'},
    ]
    assert p['contexto'] == 'npm test\nRun the test suite'


def test_claude_editar_pregunta_cortada_por_el_ancho():
    p = bandeja.extraer_pregunta(CLAUDE_EDIT)
    assert p['pregunta'] == 'Do you want to make this edit to tasks.py?'
    assert [o['tecla'] for o in p['opciones']] == ['1', '2', '3']
    assert p['opciones'][1]['texto'] == 'Yes, allow all edits during this session'
    assert 'import json' in p['contexto']


def test_claude_trust_prompt():
    p = bandeja.extraer_pregunta(CLAUDE_TRUST)
    assert p['pregunta'] == 'Do you trust the files in this folder?'
    assert p['opciones'] == [{'tecla': '1', 'texto': 'Yes, proceed'},
                             {'tecla': '2', 'texto': 'No, exit'}]
    assert p['contexto'].startswith('/home/user/proj')


def test_claude_ask_user_question_con_descripciones():
    p = bandeja.extraer_pregunta(CLAUDE_ASK)
    assert p['pregunta'] == 'Which date library should we use?'
    assert [o['texto'] for o in p['opciones']] == ['date-fns', 'dayjs', 'Type something.']


def test_codex_aprobacion():
    p = bandeja.extraer_pregunta(CODEX)
    assert p['pregunta'] == 'Would you like to run the following command?'
    assert p['opciones'][0] == {'tecla': '1', 'texto': 'Yes, proceed'}       # sin «(y)»
    assert p['opciones'][2]['texto'] == 'No, and tell Codex what to do differently'
    assert p['contexto'] == 'Reason: need to install dependencies\n$ npm install'


def test_gemini_menu_con_bullet():
    p = bandeja.extraer_pregunta(GEMINI)
    assert p['pregunta'] == 'Allow execution?'
    assert [o['texto'] for o in p['opciones']] == ['Yes, allow once', 'Yes, allow always ...', 'No']


def test_yn_en_la_misma_linea():
    p = bandeja.extraer_pregunta(APT_YN)
    assert p['yn'] is True
    assert p['pregunta'] == 'Do you want to continue?'
    assert p['opciones'] == [{'tecla': 'y', 'texto': 'Sí'}, {'tecla': 'n', 'texto': 'No'}]
    assert 'libfoo libbar' in p['contexto']


def test_yn_solo_toma_la_pregunta_de_arriba():
    p = bandeja.extraer_pregunta(YN_SOLO)
    assert p['yn'] is True and p['pregunta'] == 'Overwrite existing file src/a.py?'


def test_pregunta_suelta_se_contesta_con_texto():
    p = bandeja.extraer_pregunta(PREGUNTA_LIBRE)
    assert p == {'pregunta': 'I found two candidate libraries. Should I go with date-fns or dayjs?',
                 'opciones': [], 'yn': False, 'contexto': ''}


def test_el_prompt_mas_reciente_gana():
    p = bandeja.extraer_pregunta(CLAUDE_BASH.rstrip() + '\n' + APT_YN)
    assert p['yn'] is True


@pytest.mark.parametrize('pane', [PROSA_LISTA, SHELL, '', None, '\n\n   \n'])
def test_nada_con_forma_de_pregunta(pane):
    assert bandeja.extraer_pregunta(pane) is None


def test_yn_ya_contestado_no_cuenta():
    assert bandeja.extraer_pregunta('Do you want to continue? [Y/n] y\nSetting up libfoo\n$ ') is None


def test_menu_viejo_ya_contestado_no_cuenta():
    salida = '\n'.join(f'línea de salida {i}' for i in range(20))
    assert bandeja.extraer_pregunta(CLAUDE_BASH.rstrip() + '\n' + salida + '\n$ ') is None


# ─── plan_respuesta ───────────────────────────────────────────────────────────

ENTER = ('tecla', 'Enter')


@pytest.mark.parametrize('tecla,texto,plan', [
    ('1', None, [('texto', '1')]),
    ('9', None, [('texto', '9')]),
    (' 2 ', None, [('texto', '2')]),
    (2, None, [('texto', '2')]),
    ('y', None, [('texto', 'y'), ENTER]),
    ('N', None, [('texto', 'n'), ENTER]),
    ('0', None, None),
    ('10', None, None),
    ('x', None, None),
    ('Enter', None, None),
    ('x', 'algo', None),                       # tecla inválida: no cae al texto
    (None, 'usá date-fns', [('texto', 'usá date-fns'), ENTER]),
    ('', 'sí, seguí', [('texto', 'sí, seguí'), ENTER]),
    (None, 'línea 1\nlínea 2\r\n', [('texto', 'línea 1 línea 2'), ENTER]),
    (None, 'a\x1b\x07b\x00c\x7f', [('texto', 'abc'), ENTER]),
    (None, '   \n ', None),
    (None, '', None),
    (None, None, None),
])
def test_plan_respuesta(tecla, texto, plan):
    assert bandeja.plan_respuesta(tecla, texto) == plan


def test_plan_respuesta_tope_de_texto():
    plan = bandeja.plan_respuesta(texto='x' * 5000)
    assert len(plan[0][1]) == 2000 and plan[1] == ENTER


# ─── actividad: aislamiento ───────────────────────────────────────────────────

@pytest.fixture(autouse=True)
def _aislado(tmp_path, monkeypatch):
    """Nada de esto toca data/actividad.jsonl real ni deja estado global."""
    monkeypatch.setattr(actividad, '_ruta', lambda: str(tmp_path / 'actividad.jsonl'))
    actividad.reset()
    atencion.reset()
    yield
    actividad.reset()
    atencion.reset()


def _proyecto(nombre='demo', ruta='/tmp'):
    conn = get_db()
    try:
        cur = conn.execute("INSERT INTO projects (nombre, ruta, fecha_creacion, ultimo_acceso) "
                           "VALUES (?, ?, '2026-12-01', '2026-12-01')", (nombre, ruta))
        conn.commit()
        return cur.lastrowid
    finally:
        conn.close()


def _terminal(pid, nombre, tipo='claude', activa=1):
    conn = get_db()
    try:
        cur = conn.execute("INSERT INTO terminals (project_id, nombre, tipo_ia, activa, fecha_creacion) "
                           "VALUES (?, ?, ?, ?, '2026-12-01T10:00:00')", (pid, nombre, tipo, activa))
        conn.commit()
        return cur.lastrowid
    finally:
        conn.close()


CTX = {'project_id': 3, 'nombre': 'Backend', 'proyecto': 'demo'}


# ─── actividad: mapeo de eventos ──────────────────────────────────────────────

def test_mapeo_de_eventos():
    ctx = dict(CTX, titulo='Escribir tests del carrito', tarea='escribí los tests')
    e = actividad.entrada_desde_evento({'type': 'agente_termino', 'terminal_id': 7}, ctx, ahora=10.0)
    # Sin relleno: «terminó» lo dice la UI; acá va QUÉ estaba haciendo.
    assert e == {'ts': 10.0, 'tipo': 'termino', 'project_id': 3, 'terminal_id': 7, 'nombre': 'Backend',
                 'proyecto': 'demo', 'texto': '', 'titulo': 'Escribir tests del carrito', 'tarea': 'escribí los tests'}
    ev = lambda **k: actividad.entrada_desde_evento({'type': 'task_event', 'terminal_id': 7, **k}, CTX)
    for evento, tipo in (('TASK_ERROR', 'error'), ('TASK_BLOCKED', 'bloqueado'), ('TASK_DONE', 'termino')):
        x = ev(event=evento, motivo='falta la API key')
        assert (x['tipo'], x['texto']) == (tipo, 'falta la API key')
    assert ev(event='SENT') is None
    c = actividad.entrada_desde_evento({'type': 'cuenta_rotada', 'terminal_id': 7, 'tipo_ia': 'claude',
                                        'de_label': 'Personal', 'a_label': 'Trabajo'}, CTX)
    assert c['tipo'] == 'cuenta' and 'Personal' in c['texto'] and 'Trabajo' in c['texto']
    assert actividad.entrada_desde_evento({'type': 'limite_sin_cuenta', 'terminal_id': 7}, CTX)['tipo'] == 'limite'
    # El nombre que trae el evento gana; sin contexto de DB igual sale algo.
    n = actividad.entrada_desde_evento({'type': 'agente_termino', 'terminal_id': 9,
                                        'terminal_nombre': 'Front'}, None)
    assert n['nombre'] == 'Front' and n['project_id'] is None and n['proyecto'] == ''
    # Una pregunta no es historia (se contesta en «Para vos»); eventos ajenos o sin terminal, nada.
    for data in ({'type': 'agente_espera', 'terminal_id': 7}, {'type': 'agente_trabajando', 'terminal_id': 7},
                 {'type': 'agente_termino'}):
        assert actividad.entrada_desde_evento(data, CTX) is None


def test_primera_linea_de_la_tarea():
    assert actividad.primera_linea('\n\n  Arreglá el login  \ny corré los tests') == 'Arreglá el login'
    assert actividad.primera_linea(None) == ''
    assert len(actividad.primera_linea('x' * 500)) == 140


def _e(tipo, tid, ts, texto=''):
    return {'ts': ts, 'tipo': tipo, 'project_id': 1, 'terminal_id': tid,
            'nombre': f'T{tid}', 'proyecto': 'demo', 'texto': texto}


def test_un_cierre_una_entrada():
    reg, ventana = actividad.registrar, actividad.DEDUP_CIERRE_S
    assert reg(_e('termino', 1, 1000.0)) is True
    # El sentinel cierra el mismo turno que el hook: no se repite, pero aporta el motivo.
    assert reg(_e('termino', 1, 1002.0, 'tests verdes')) is False
    assert [x['texto'] for x in actividad.linea_de_tiempo()] == ['tests verdes']
    assert reg(_e('termino', 2, 1010.0)) is True                       # otra terminal
    assert reg(_e('termino', 1, 1000.0 + ventana + 1)) is True         # otro turno
    # «Terminó con error» y, 4 s después, el aviso de pane quieto: es el mismo cierre.
    assert reg(_e('error', 3, 2000.0, 'pytest rojo')) is True
    assert reg(_e('termino', 3, 2004.0)) is False
    # Un error DESPUÉS de un cierre sí es noticia.
    assert reg(_e('error', 3, 2005.0, 'otra cosa')) is True
    actividad.reset()                                                  # sobrevive al reinicio
    assert reg(_e('termino', 3, 2010.0)) is False
    assert 'tests verdes' in [x['texto'] for x in actividad.linea_de_tiempo()]


def test_un_segundo_turno_rapido_mueve_la_entrada():
    actividad.registrar(_e('termino', 1, 1000.0))
    actividad.registrar(_e('termino', 1, 1016.0))        # the quiet-pane echo of the same turn
    assert [x['ts'] for x in actividad.linea_de_tiempo()] == [1000.0]
    actividad.registrar(_e('termino', 1, 1060.0))        # another short turn: same row, new time
    actividad.reset()
    assert [x['ts'] for x in actividad.linea_de_tiempo()] == [1060.0]


def test_persistencia_con_tope_y_recarga(tmp_path, monkeypatch):
    monkeypatch.setattr(actividad, 'TOPE', 5)
    for i in range(8):
        assert actividad.registrar(_e('error', i, 100.0 + i))
    with open(actividad._ruta(), encoding='utf-8') as f:
        filas = [json.loads(l) for l in f]
    assert [f['terminal_id'] for f in filas] == [3, 4, 5, 6, 7]       # reescrito, recortado
    actividad.reset()                                                # «reinicio» del server
    items = actividad.linea_de_tiempo(50)
    assert [i['terminal_id'] for i in items] == [7, 6, 5, 4, 3]       # la más nueva primero
    assert actividad.linea_de_tiempo(2)[0]['terminal_id'] == 7 and len(actividad.linea_de_tiempo(2)) == 2


def test_carga_lo_de_versiones_viejas():
    """Líneas rotas, commits y preguntas afuera; los rellenos y prefijos viejos, limpios."""
    with open(actividad._ruta(), 'w', encoding='utf-8') as f:
        f.write(json.dumps(_e('termino', 4, 5000.0, 'Terminó su turno')) + '\n')
        f.write('{esto no es json\n')
        f.write(json.dumps({'sin': 'tipo'}) + '\n')
        f.write(json.dumps(_e('error', 5, 5001.0, 'Error: pytest rojo')) + '\n')
        f.write(json.dumps(_e('pregunta', 6, 5002.0, '¿Sigo?')) + '\n')
        f.write(json.dumps(_e('commit', None, 5003.0, 'feat: x')) + '\n')
    assert [(i['terminal_id'], i['texto']) for i in actividad.linea_de_tiempo()] == [(5, 'pytest rojo'), (4, '')]


# ─── actividad: listener ──────────────────────────────────────────────────────

def test_listener_resuelve_nombre_titulo_y_tarea(monkeypatch):
    from plotspace.core import orq_contexto
    from plotspace.routers import terminals
    pid = _proyecto('jarvis')
    tid = _terminal(pid, 'Tests')
    monkeypatch.setattr(terminals, '_titulos_vivos_tmux', lambda: {tid: 'Escribir tests del carrito'})
    monkeypatch.setattr(orq_contexto, 'ultimo_envio', lambda t: (0, 'escribí los tests\ny corrélos'))
    asyncio.run(actividad._on_evento({'type': 'agente_termino', 'terminal_id': tid}))
    asyncio.run(actividad._on_evento({'type': 'agente_termino', 'terminal_id': tid}))   # el mismo cierre
    asyncio.run(actividad._on_evento({'type': 'live_update', 'terminal_id': tid}))      # ajeno
    (e,) = actividad.linea_de_tiempo()
    assert (e['tipo'], e['nombre'], e['proyecto'], e['project_id'], e['titulo'], e['tarea'], e['texto']) == \
        ('termino', 'Tests', 'jarvis', pid, 'Escribir tests del carrito', 'escribí los tests', '')


def test_listener_registrado_una_vez(monkeypatch):
    from plotspace.core.events import broadcaster
    monkeypatch.setattr(broadcaster, '_listeners', [])          # no dejarlo colgado del singleton
    monkeypatch.setattr(actividad, '_listener_registrado', False)
    actividad.registrar_listener()
    actividad.registrar_listener()
    assert broadcaster._listeners.count(actividad._on_evento) == 1


# ─── Endpoints ────────────────────────────────────────────────────────────────

def _client():
    app = FastAPI()
    app.include_router(tasks.router)
    return TestClient(app)


class _MotorFalso:
    def __init__(self, vivo=True):
        self.vivo, self.pantalla = vivo, CLAUDE_BASH
        self.llamadas = []

    async def capturar_async(self, tid, lineas=None, unir=False):
        return self.pantalla

    def existe(self, tid):
        return self.vivo

    def enviar_texto(self, tid, texto):
        self.llamadas.append(('texto', tid, texto))

    def enviar_tecla(self, tid, tecla):
        self.llamadas.append(('tecla', tid, tecla))


@pytest.fixture
def motor(monkeypatch):
    m = _MotorFalso()
    terminal_backend.set_backend(m)
    from plotspace.core.conversacion import envio
    monkeypatch.setattr(envio, 'PAUSA_TECLAS_S', 0)
    yield m
    terminal_backend.set_backend(None)


def test_agentes_de_todos_los_proyectos(monkeypatch):
    from plotspace.core import bandeja, estado_terminal as et
    p1, p2 = _proyecto('jarvis'), _proyecto('web')
    back = _terminal(p1, 'Backend')
    front = _terminal(p1, 'Front', 'codex')
    shell = _terminal(p1, 'Consola', 'manual')
    docs = _terminal(p2, 'Docs')
    _terminal(p2, 'Vieja', activa=0)
    monkeypatch.setattr(tasks, '_infos', lambda pid, ts: {})
    monkeypatch.setattr(tasks, '_titulos', lambda: {front: 'Refactor del login'})

    async def no_capturar(*a, **k):
        raise AssertionError('the list reads no screens: the poller already did')
    monkeypatch.setattr(pane_capture, 'capturar', no_capturar)
    et.reiniciar()
    nada = dict(pregunta=None, murio=False, aviso=None, trabajando=False, cerrada=False)

    async def publicar():
        await et.publicar(back, p1, 'Backend', **{**nada, 'pregunta': bandeja.extraer_pregunta(CLAUDE_BASH)})
        await et.publicar(front, p1, 'Front', **{**nada, 'aviso': {'motivo': 'bloqueado', 'detalle': 'falta la API key'}})
        await et.marcar_fin(docs, True)
        await et.publicar(docs, p2, 'Docs', **{**nada, 'cerrada': True})
    asyncio.run(publicar())

    data = _client().get('/api/agentes').json()
    por_id = {a['id']: a for a in data['agentes']}
    assert [a['id'] for a in data['agentes']] == [back, front, shell, docs]   # not the closed one
    b, f, d = por_id[back], por_id[front], por_id[docs]
    assert (b['project_id'], b['proyecto'], b['nombre']) == (p1, 'jarvis', 'Backend')
    assert (b['marca'], b['porque']) == ('espera', 'Do you want to proceed?')
    assert b['pregunta']['opciones'][0] == {'tecla': '1', 'texto': 'Yes'}
    assert (f['marca'], f['porque'], f['titulo'], f['pregunta']) == ('error', 'falta la API key', 'Refactor del login', None)
    assert (d['marca'], d['cerrada'], d['proyecto']) == ('fin', True, 'web')
    assert (por_id[shell]['marca'], por_id[shell]['servicio']) == ('', False)

    assert _client().post(f'/api/agentes/{docs}/visto').json() == {'ok': True, 'era': True}
    assert _client().post(f'/api/agentes/{docs}/visto').json() == {'ok': True, 'era': False}
    assert [a['marca'] for a in _client().get('/api/agentes').json()['agentes'] if a['id'] == docs] == ['']
    et.reiniciar()


def test_agentes_sin_terminales():
    r = _client().get('/api/agentes')
    assert r.status_code == 200 and r.json() == {'agentes': []}


def test_responder_digito_va_solo(motor):
    tid = _terminal(_proyecto(), 'Backend')
    r = _client().post(f'/api/agentes/{tid}/responder', json={'tecla': '2'})
    assert r.status_code == 200 and r.json() == {'ok': True}
    assert motor.llamadas == [('texto', tid, '2')]


def test_responder_yn_lleva_enter(motor):
    tid = _terminal(_proyecto(), 'Backend')
    motor.pantalla = 'Overwrite config.json? (y/n)'
    assert _client().post(f'/api/agentes/{tid}/responder', json={'tecla': 'y'}).status_code == 200
    assert motor.llamadas == [('texto', tid, 'y'), ('tecla', tid, 'Enter')]


def test_responder_no_contesta_otra_pregunta(motor):
    from plotspace.core.bandeja import pantalla_bloqueante
    from plotspace.core.conversacion.caja import firma
    tid = _terminal(_proyecto(), 'Backend')
    leida, c, ruta = firma(pantalla_bloqueante(CLAUDE_BASH)), _client(), f'/api/agentes/{tid}/responder'
    motor.pantalla = CLAUDE_BASH.replace('npm test', 'rm -rf build')     # it was answered in the terminal and asks again
    assert c.post(ruta, json={'tecla': '1', 'firma': leida}).status_code == 409
    motor.pantalla = '● Listo.\n'
    assert c.post(ruta, json={'tecla': '1'}).status_code == 409           # nothing is asked any more
    motor.pantalla = CLAUDE_BASH
    assert c.post(ruta, json={'texto': 'mejor otra cosa'}).status_code == 400       # a menu doesn't take text
    assert motor.llamadas == []
    assert c.post(ruta, json={'tecla': '1', 'firma': leida}).json() == {'ok': True}


def test_responder_errores(motor):
    pid = _proyecto()
    tid = _terminal(pid, 'Backend')
    vieja = _terminal(pid, 'Vieja', activa=0)
    c = _client()
    assert c.post(f'/api/agentes/{tid}/responder', json={'tecla': 'x'}).status_code == 400
    assert c.post(f'/api/agentes/{tid}/responder', json={}).status_code == 400
    assert c.post(f'/api/agentes/{tid}/responder').status_code == 400
    assert c.post(f'/api/agentes/{vieja}/responder', json={'tecla': '1'}).status_code == 404
    assert c.post('/api/agentes/99999/responder', json={'tecla': '1'}).status_code == 404
    motor.vivo = False                                  # la sesión tmux murió
    assert c.post(f'/api/agentes/{tid}/responder', json={'tecla': '1'}).status_code == 404
    assert motor.llamadas == []


def test_endpoint_actividad():
    actividad.registrar(_e('termino', 1, 100.0))
    actividad.registrar(_e('error', 2, 200.0))
    c = _client()
    r = c.get('/api/actividad')
    assert r.status_code == 200
    assert [i['terminal_id'] for i in r.json()['items']] == [2, 1]
    assert [i['terminal_id'] for i in c.get('/api/actividad?n=1').json()['items']] == [2]
