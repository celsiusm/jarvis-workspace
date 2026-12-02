# plotspace/tests/test_bandeja_actividad.py
"""Barra lateral global (Agentes · Bandeja · Actividad):

  · core/bandeja.extraer_pregunta sobre panes reales de Claude Code, Codex,
    Gemini y prompts y/n de shell; plan_respuesta (qué teclas se mandan).
  · core/actividad: mapeo de eventos, dedupe, persistencia con tope, mezcla
    de commits (repo git temporal) y el listener.
  · GET /api/agentes, POST /api/agentes/{id}/responder y GET /api/actividad
    con fuentes y motor de terminales falsos."""
import asyncio
import json
import os
import subprocess
import sys
from datetime import datetime, timedelta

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
    tasks._terminados.clear()
    yield
    actividad.reset()
    atencion.reset()
    tasks._terminados.clear()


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
    e = actividad.entrada_desde_evento({'type': 'agente_termino', 'terminal_id': 7}, CTX, ahora=10.0)
    assert e == {'ts': 10.0, 'tipo': 'termino', 'project_id': 3, 'terminal_id': 7,
                 'nombre': 'Backend', 'proyecto': 'demo', 'texto': 'Terminó su turno'}
    ev = lambda **k: actividad.entrada_desde_evento({'type': 'task_event', 'terminal_id': 7, **k}, CTX)
    assert ev(event='TASK_ERROR', motivo='pytest rojo')['tipo'] == 'error'
    assert 'pytest rojo' in ev(event='TASK_ERROR', motivo='pytest rojo')['texto']
    b = ev(event='TASK_BLOCKED', motivo='falta la API key')
    assert b['tipo'] == 'bloqueado' and 'falta la API key' in b['texto']
    assert ev(event='TASK_DONE', motivo='tests verdes')['tipo'] == 'termino'
    assert ev(event='TASK_DONE', motivo='tests verdes')['texto'] == 'tests verdes'
    assert ev(event='SENT') is None
    p = actividad.entrada_desde_evento({'type': 'agente_espera', 'terminal_id': '7'}, CTX,
                                       pregunta='Do you want to proceed?')
    assert p['tipo'] == 'pregunta' and p['texto'] == 'Do you want to proceed?' and p['terminal_id'] == 7
    c = actividad.entrada_desde_evento({'type': 'cuenta_rotada', 'terminal_id': 7, 'tipo_ia': 'claude',
                                        'de_label': 'Personal', 'a_label': 'Trabajo'}, CTX)
    assert c['tipo'] == 'cuenta' and 'Personal' in c['texto'] and 'Trabajo' in c['texto']
    lim = actividad.entrada_desde_evento({'type': 'limite_sin_cuenta', 'terminal_id': 7,
                                          'tipo_ia': 'codex'}, CTX)
    assert lim['tipo'] == 'limite' and 'codex' in lim['texto']
    # El nombre que trae el evento gana; sin contexto de DB igual sale algo.
    n = actividad.entrada_desde_evento({'type': 'agente_termino', 'terminal_id': 9,
                                        'terminal_nombre': 'Front'}, None)
    assert n['nombre'] == 'Front' and n['project_id'] is None and n['proyecto'] == ''
    # Eventos ajenos o sin terminal: nada.
    assert actividad.entrada_desde_evento({'type': 'agente_trabajando', 'terminal_id': 7}, CTX) is None
    assert actividad.entrada_desde_evento({'type': 'agente_termino'}, CTX) is None


def _e(tipo, tid, ts):
    return {'ts': ts, 'tipo': tipo, 'project_id': 1, 'terminal_id': tid,
            'nombre': f'T{tid}', 'proyecto': 'demo', 'texto': tipo}


def test_dedupe_termino_y_pregunta():
    reg = actividad.registrar
    assert reg(_e('termino', 1, 1000.0)) is True
    assert reg(_e('termino', 1, 1000.0 + actividad.DEDUP_TERMINO_S - 1)) is False
    assert reg(_e('termino', 2, 1010.0)) is True                       # otra terminal
    assert reg(_e('termino', 1, 1000.0 + actividad.DEDUP_TERMINO_S + 1)) is True
    assert reg(_e('pregunta', 1, 2000.0)) is True
    assert reg(_e('pregunta', 1, 2000.0 + actividad.DEDUP_PREGUNTA_S - 1)) is False
    assert reg(_e('pregunta', 1, 2000.0 + actividad.DEDUP_PREGUNTA_S + 1)) is True
    # error/bloqueado/cuenta/límite no se deduplican
    assert reg(_e('error', 1, 3000.0)) is True
    assert reg(_e('error', 1, 3001.0)) is True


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


def test_carga_tolera_lineas_rotas_y_rearma_el_dedupe():
    with open(actividad._ruta(), 'w', encoding='utf-8') as f:
        f.write(json.dumps(_e('termino', 4, 5000.0)) + '\n')
        f.write('{esto no es json\n')
        f.write(json.dumps({'sin': 'tipo'}) + '\n')
        f.write(json.dumps(_e('error', 5, 5001.0)) + '\n')
    assert [i['terminal_id'] for i in actividad.linea_de_tiempo()] == [5, 4]
    # El dedupe sobrevive al reinicio: el 'termino' de la T4 sigue fresco.
    assert actividad.registrar(_e('termino', 4, 5010.0)) is False


# ─── actividad: commits ───────────────────────────────────────────────────────

def _git(cwd, *args, fecha=None):
    env = dict(os.environ, GIT_AUTHOR_NAME='Ana', GIT_AUTHOR_EMAIL='ana@example.com',
               GIT_COMMITTER_NAME='Ana', GIT_COMMITTER_EMAIL='ana@example.com')
    if fecha:
        env.update(GIT_AUTHOR_DATE=fecha, GIT_COMMITTER_DATE=fecha)
    subprocess.run(['git', '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', *args],
                   cwd=cwd, env=env, check=True, capture_output=True)


def _repo(path):
    path.mkdir()
    _git(path, 'init', '-q')
    (path / 'a.py').write_text('x = 1\n')
    _git(path, 'add', 'a.py')
    viejo = (datetime.now() - timedelta(days=10)).strftime('%Y-%m-%dT%H:%M:%S')
    _git(path, 'commit', '-q', '-m', 'feat: commit viejo', fecha=viejo)
    (path / 'a.py').write_text('x = 2\n')
    _git(path, 'commit', '-q', '-am', 'fix(api): commit de hoy')
    return path


def test_commits_de_los_ultimos_7_dias_mezclados(tmp_path):
    repo = _repo(tmp_path / 'repo')
    pid = _proyecto('mi-app', str(repo))
    _proyecto('mismo-repo', str(repo))                  # otro proyecto sobre el mismo repo
    _proyecto('sin-git', str(tmp_path))
    actividad.registrar(_e('error', 1, 1.0))           # un evento viejísimo
    items = actividad.linea_de_tiempo()
    commits = [i for i in items if i['tipo'] == 'commit']
    assert len(commits) == 1                            # el de hace 10 días no; sin duplicar
    c = commits[0]
    assert c['texto'] == 'fix(api): commit de hoy' and c['autor'] == 'Ana' == c['nombre']
    assert c['project_id'] == pid and c['proyecto'] == 'mi-app' and c['terminal_id'] is None
    assert len(c['hash']) >= 7 and not any(k.startswith('_') for k in c)
    assert items[0] == c and items[-1]['tipo'] == 'error'             # orden por ts

    # Cache de 30 s: un commit nuevo no aparece hasta vencer o forzar.
    (repo / 'b.py').write_text('y = 1\n')
    _git(repo, 'add', 'b.py')
    _git(repo, 'commit', '-q', '-m', 'feat: otro')
    assert len([i for i in actividad.linea_de_tiempo() if i['tipo'] == 'commit']) == 1
    assert len([i for i in actividad.linea_de_tiempo(forzar=True) if i['tipo'] == 'commit']) == 2


def test_git_log_usa_flags_de_fondo(monkeypatch, tmp_path):
    vistos = []

    def _run(argv, **kw):
        vistos.append((argv, kw))
        return subprocess.CompletedProcess(argv, 0, stdout='', stderr='')
    monkeypatch.setattr(actividad.subprocess, 'run', _run)
    actividad._git_log(str(tmp_path))
    argv, kw = vistos[0]
    assert argv[:3] == ['git', '--no-optional-locks', 'log'] and '--since=7.days' in argv
    assert kw['env']['GIT_TERMINAL_PROMPT'] == '0' and kw['timeout'] == actividad.GIT_TIMEOUT


def test_parsear_log_ignora_basura():
    sal = 'abc\x1fab\x1fAna\x1f1700000000\x1ffeat: x\nbasura\nabc\x1fab\x1fAna\x1fnope\x1fy'
    out = actividad.parsear_log(sal, 1, 'p')
    assert len(out) == 1 and out[0]['ts'] == 1700000000.0


# ─── actividad: listener ──────────────────────────────────────────────────────

def test_listener_resuelve_nombres_y_lee_la_pregunta(monkeypatch):
    pid = _proyecto('jarvis')
    tid = _terminal(pid, 'Backend')

    async def _captura(t, ttl=1.2):
        return CLAUDE_BASH
    monkeypatch.setattr(pane_capture, 'capturar', _captura)
    asyncio.run(actividad._on_evento({'type': 'agente_espera', 'terminal_id': tid}))
    asyncio.run(actividad._on_evento({'type': 'agente_espera', 'terminal_id': tid}))   # dedupe
    asyncio.run(actividad._on_evento({'type': 'live_update', 'terminal_id': tid}))      # ajeno
    items = actividad.linea_de_tiempo()
    assert len(items) == 1
    e = items[0]
    assert (e['tipo'], e['texto'], e['nombre'], e['proyecto'], e['project_id']) == \
        ('pregunta', 'Do you want to proceed?', 'Backend', 'jarvis', pid)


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
        self.vivo = vivo
        self.llamadas = []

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
    monkeypatch.setattr(tasks, 'PAUSA_ENTRE_TECLAS_S', 0)
    yield m
    terminal_backend.set_backend(None)


def test_agentes_de_todos_los_proyectos(monkeypatch):
    p1, p2 = _proyecto('jarvis'), _proyecto('web')
    back = _terminal(p1, 'Backend')
    front = _terminal(p1, 'Front', 'codex')
    shell = _terminal(p1, 'Consola', 'shell')
    docs = _terminal(p2, 'Docs')
    _terminal(p2, 'Vieja', activa=0)

    infos = {back: {'fase': 'idle', 'esperando': True, 'fase_hace_s': 5},
             front: {'fase': 'trabajando', 'fase_hace_s': 40},
             shell: {'fase': 'idle'},
             docs: {'fase': 'arrancando'}}
    monkeypatch.setattr(tasks, '_infos', lambda pid, ts: {t['id']: infos[t['id']] for t in ts})
    monkeypatch.setattr(tasks, '_titulos', lambda: {front: 'Refactor del login'})
    pantallas = {back: CLAUDE_BASH, docs: CLAUDE_TRUST, front: CODEX, shell: APT_YN}
    capturadas = []

    async def _captura(tid, ttl=1.2):
        capturadas.append(tid)
        return pantallas[tid]
    monkeypatch.setattr(pane_capture, 'capturar', _captura)
    atencion.aplicar({'type': 'agente_espera', 'terminal_id': back},
                     {'pid': p1, 'nombre': 'Backend', 'activa': True})
    atencion.aplicar({'type': 'task_event', 'event': 'TASK_BLOCKED', 'terminal_id': front,
                      'motivo': 'falta la API key'}, {'pid': p1, 'nombre': 'Front', 'activa': True})

    r = _client().get('/api/agentes')
    assert r.status_code == 200
    data = r.json()
    por_id = {a['id']: a for a in data['agentes']}
    assert [a['id'] for a in data['agentes']] == [back, front, shell, docs]   # la inactiva no
    # Solo se miró la pantalla de los que pueden necesitarte (ni el que trabaja ni la shell quieta).
    assert sorted(capturadas) == sorted([back, docs])

    b = por_id[back]
    assert b['project_id'] == p1 and b['proyecto'] == 'jarvis' and b['nombre'] == 'Backend'
    assert b['estado'] == 'esperando' and b['atencion']['motivo'] == 'espera'
    assert b['pregunta']['pregunta'] == 'Do you want to proceed?'
    assert b['pregunta']['opciones'][0] == {'tecla': '1', 'texto': 'Yes'}

    f = por_id[front]
    assert f['estado'] == 'trabajando' and f['titulo'] == 'Refactor del login'
    assert f['atencion'] == {'motivo': 'bloqueado', 'detalle': 'falta la API key', 'ts': f['atencion']['ts']}
    assert f['pregunta'] is None

    assert por_id[shell]['atencion'] is None and por_id[shell]['pregunta'] is None

    d = por_id[docs]                       # trust prompt del boot que agent_watch no marcó
    assert d['proyecto'] == 'web' and d['estado'] == 'esperando'
    assert d['atencion']['motivo'] == 'espera'
    assert d['pregunta']['pregunta'] == 'Do you trust the files in this folder?'
    assert data['resumen'] == {'esperando': 2, 'trabajando': 1, 'quieto': 1}


def test_agentes_sin_terminales():
    r = _client().get('/api/agentes')
    assert r.status_code == 200 and r.json() == {'agentes': [], 'resumen': {}}


def test_responder_digito_va_solo(motor):
    tid = _terminal(_proyecto(), 'Backend')
    r = _client().post(f'/api/agentes/{tid}/responder', json={'tecla': '2'})
    assert r.status_code == 200 and r.json() == {'ok': True}
    assert motor.llamadas == [('texto', tid, '2')]


def test_responder_yn_y_texto_llevan_enter(motor):
    tid = _terminal(_proyecto(), 'Backend')
    c = _client()
    assert c.post(f'/api/agentes/{tid}/responder', json={'tecla': 'y'}).status_code == 200
    assert c.post(f'/api/agentes/{tid}/responder',
                  json={'texto': 'usá date-fns\ny sumá tests'}).status_code == 200
    assert motor.llamadas == [('texto', tid, 'y'), ('tecla', tid, 'Enter'),
                              ('texto', tid, 'usá date-fns y sumá tests'), ('tecla', tid, 'Enter')]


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
    assert [i['terminal_id'] for i in c.get('/api/actividad?n=1&refrescar=1').json()['items']] == [2]
