"""The questions on a terminal's screen, for every project:

  · core/bandeja.extraer_pregunta over real screens of Claude Code, Codex, Gemini and the
    y/n of a shell; plan_respuesta (which keys are sent);
  · GET /api/agentes and POST /api/agentes/{id}/responder with fake sources and engine."""
import asyncio
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.core import atencion, bandeja, pane_capture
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


@pytest.fixture(autouse=True)
def _aislado():
    atencion.reset()
    yield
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
