# plotspace/tests/test_estado_terminal.py
"""The state of a terminal, second by second: real screens in, marks and events out.

`Corrida` runs agent_watch's cycle with a fake clock (one tick = one second), a screen and
the program in the foreground, and records what the browser would hear."""
import asyncio
import os

import pytest

from plotspace.core import agent_watch as aw
from plotspace.core import atencion, estado_terminal as et, pane_capture
from plotspace.core.database import get_db

_FIX = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'panes')


def pane(nombre):
    with open(os.path.join(_FIX, nombre + '.txt'), encoding='utf-8') as f:
        return f.read()


LISTO = pane('claude_2.1.355_terminado')
BORRADOR = pane('claude_2.1.355_borrador')
TRABAJA = pane('claude_2.1.355_trabajando')
PREGUNTA = pane('claude_2.1.355_pregunta')
MODELO = pane('claude_2.1.355_model')


class Corrida:
    def __init__(self, monkeypatch, tipo='claude', fg='claude', edad=3600.0):
        self.t, self.pantalla, self.fg, self.eventos = 1000.0, '', fg, []
        aw.reiniciar(); et.reiniciar(); atencion.reset()
        conn = get_db()
        cur = conn.execute("INSERT INTO projects (nombre, ruta, fecha_creacion, ultimo_acceso) VALUES ('cafe','/tmp','x','x')")
        self.pid = cur.lastrowid
        cur = conn.execute("INSERT INTO terminals (project_id, nombre, tipo_ia, activa, fecha_creacion) "
                           "VALUES (?, 'Tests', ?, 1, 'x')", (self.pid, tipo))
        self.tid = cur.lastrowid
        conn.commit(); conn.close()

        async def capturar(tid, ttl=None):
            return self.pantalla

        async def contexto(rows):
            return ({self.tid: self.fg} if self.fg is not None else None), set()

        async def emitir(data):
            self.eventos.append(data)
            for cb in (aw._on_evento, atencion._on_evento):
                await cb(data)

        async def por_proyecto(pid, data):
            await emitir(data)

        async def no_rotar(row, texto):
            return None
        monkeypatch.setattr(aw, '_ahora', lambda: self.t)
        monkeypatch.setattr(pane_capture, 'capturar', capturar)
        self.tmux = '100'
        monkeypatch.setattr(aw, '_contexto', contexto)
        monkeypatch.setattr(aw, '_servidor_tmux', lambda: self.tmux)
        monkeypatch.setattr(aw.broadcaster, 'broadcast', por_proyecto)
        monkeypatch.setattr(aw.broadcaster, 'broadcast_global', emitir)
        monkeypatch.setattr(aw.rotacion_cuentas, '_quizas_rotar', no_rotar)
        if edad:
            aw._estados[self.tid] = aw.sembrar_estado(False, None, edad, self.t)

    def ver(self, pantalla, segundos=1):
        """`pantalla`: text, or a function of the second (a spinner)."""
        for i in range(segundos):
            self.t += 1.0
            self.pantalla = pantalla(i) if callable(pantalla) else pantalla
            asyncio.run(aw._ciclo())
        return self

    def teclear(self, texto):
        aw.registrar_tecleo(self.tid, texto)
        return self

    def oyo(self, tipo):
        return [e for e in self.eventos if e['type'] == tipo]

    @property
    def marca(self):
        return et.de(self.tid)['marca']


@pytest.fixture
def corrida(monkeypatch):
    hechas = []

    def nueva(**kw):
        hechas.append(Corrida(monkeypatch, **kw))
        return hechas[-1]
    yield nueva
    aw.reiniciar(); et.reiniciar(); atencion.reset()


girando = lambda i: TRABAJA.replace('Paso 15 listo.', f'Paso {15 + i} listo.')


# ─── The question nobody reported ─────────────────────────────────────────────

def test_a_quick_question_after_a_finished_turn_is_reported(corrida):
    c = corrida().ver(LISTO, 3)
    asyncio.run(aw.broadcaster.broadcast(c.pid, {'type': 'agente_termino', 'terminal_id': c.tid, 'terminal_nombre': 'Tests'}))
    assert c.marca == 'fin'
    c.teclear('consulta').teclear('\r').ver(PREGUNTA, 2)
    e = et.de(c.tid)
    assert e['marca'] == 'espera' and e['porque'] == '¿Qué base de datos usamos?'
    assert e['pregunta']['opciones'][0] == {'tecla': '1', 'texto': 'SQLite'}
    assert len(c.oyo('agente_espera')) == 1
    assert c.oyo('terminal_estado')[-1]['marca'] == 'espera'
    c.ver(PREGUNTA, 30)
    assert len(c.oyo('agente_espera')) == 1, 'one notice per question'


def test_answering_a_question_clears_it_everywhere(corrida):
    c = corrida().ver(LISTO).ver(PREGUNTA, 3)
    c.teclear('1').ver(LISTO, 2)
    assert c.marca == ''


def test_the_next_question_of_an_unattended_terminal_is_another_notice(corrida):
    c = corrida().ver(LISTO).ver(PREGUNTA, 15)
    c.ver(pane('claude_2.1.355_permiso'), 3)
    assert len(c.oyo('agente_espera')) == 2 and et.de(c.tid)['porque'] == 'Do you want to proceed?'


def test_a_menu_the_person_opened_is_not_a_question(corrida):
    c = corrida().ver(LISTO, 2)
    for k in '/model':
        c.teclear(k)
    c.teclear('\r').ver(MODELO, 20)
    assert c.marca == '' and not c.oyo('agente_espera')
    assert aw._estados[c.tid]['pantalla'], 'but nobody may type a task into it'
    c.ver(LISTO, 2).ver(PREGUNTA, 2)
    assert c.marca == 'espera', 'the next one is the CLI asking'


def test_opencode_permission_and_a_plain_sudo_prompt(corrida):
    c = corrida(tipo='opencode', fg='opencode').ver(pane('opencode_1.19_permiso'), 3)
    assert c.marca == 'espera'
    c = corrida(tipo='manual', fg='sudo').ver('$ sudo apt update\n[sudo] password for ana: ', 5)
    assert c.marca == 'espera'
    c = corrida(tipo='manual', fg='bash').ver('$ echo "Seguimos? (y/n)"\nSeguimos? (y/n)\n$ ', 5)
    assert c.marca == ''


# ─── Working ──────────────────────────────────────────────────────────────────

def test_working_from_the_first_second_and_finished_when_the_prompt_is_back(corrida):
    c = corrida().ver(LISTO, 2).teclear('hacelo').teclear('\r').ver(girando)
    assert c.marca == 'trabajando' and len(c.oyo('agente_trabajando')) == 1
    c.ver(girando, 5).ver(LISTO, 2)
    assert c.marca == 'fin' and len(c.oyo('agente_termino')) == 1
    c.ver(LISTO, 20)
    assert c.marca == 'fin' and len(c.oyo('agente_termino')) == 1


@pytest.mark.parametrize('tecla', ['\x1b', '\x03'])
def test_stopping_it_yourself_is_not_news(corrida, tecla):
    c = corrida().ver(LISTO, 2).teclear('hacelo').teclear('\r').ver(girando, 3)
    c.teclear(tecla).ver(LISTO, 2)
    assert c.marca == '' and not c.oyo('agente_termino')
    c.ver(LISTO, 20)
    assert c.marca == '' and not c.oyo('agente_termino')
    c.teclear('otra').teclear('\r').ver(girando, 3).ver(LISTO, 2)
    assert c.marca == 'fin' and len(c.oyo('agente_termino')) == 1, 'the next end is'


def test_a_long_silent_step_is_still_work(corrida):
    c = corrida().ver(girando, 3).ver(girando(3), 20)
    assert c.marca == 'trabajando' and not c.oyo('agente_termino')


def test_typing_or_scrolling_is_not_work(corrida):
    c = corrida().ver(LISTO, 2)
    for i in range(12):
        c.teclear('a').ver(BORRADOR.replace('trabajá un rato', 'a' * (i + 1)))
    for i in range(8):
        c.teclear('\x1b[<64;40;12M').ver(LISTO.replace('listo', f'listo {i}'))
    c.ver(LISTO, 12)
    assert not c.oyo('agente_trabajando') and not c.oyo('agente_termino') and c.marca == ''


def test_a_cli_without_a_known_status_line_still_works_by_its_changes(corrida):
    c = corrida(tipo='grok', fg='grok').ver('> ', 2).teclear('hola').teclear('\r')
    c.ver(lambda i: f'pensando {i}\n\n', 6)
    assert c.marca == 'trabajando'
    c.ver('Listo, quedó.\n\n> ', 12)
    assert c.marca == 'fin'


def test_a_shell_is_born_quiet_and_only_a_program_works(corrida):
    c = corrida(tipo='manual', fg='bash', edad=0).ver(lambda i: '$ ' * (i % 3 + 1), 8)
    assert c.marca == '' and not c.oyo('terminal_estado')
    c.fg = 'npm'
    c.ver(lambda i: f'test {i}', 6)
    assert c.marca == 'trabajando'
    c.fg = 'bash'
    c.ver('test 6\n$ ', 10)
    assert c.marca == 'fin'


def test_a_cli_starting_up_is_not_work(corrida):
    c = corrida(edad=0).ver(lambda i: f'cargando {i}', 8).ver(LISTO, 8)
    assert c.marca == '' and not c.oyo('agente_trabajando') and not c.oyo('agente_termino')


# ─── Finished, seen ───────────────────────────────────────────────────────────

def test_the_stop_hook_ends_it_now_and_once(corrida):
    c = corrida().ver(girando, 5)
    aw.registrar_fin_hook(c.tid)
    asyncio.run(aw.broadcaster.broadcast(c.pid, {'type': 'agente_termino', 'terminal_id': c.tid, 'terminal_nombre': 'Tests'}))
    assert c.marca == 'fin', 'without waiting for the next tick'
    c.ver(LISTO, 20)
    assert c.marca == 'fin' and len(c.oyo('agente_termino')) == 1 and len(c.oyo('agente_trabajando')) == 1


def test_a_turn_that_ends_right_after_the_answer_leaves_its_mark(corrida):
    c = corrida().ver(LISTO).ver(PREGUNTA, 3).teclear('1')
    aw.registrar_fin_hook(c.tid)                      # before the next look at the screen
    asyncio.run(aw.broadcaster.broadcast(c.pid, {'type': 'agente_termino', 'terminal_id': c.tid, 'terminal_nombre': 'Tests'}))
    assert c.marca == 'fin'
    c.ver(LISTO, 3)
    assert c.marca == 'fin'


def test_seen_clears_it_and_it_survives_a_restart_until_then(corrida):
    c = corrida().ver(girando, 5).ver(LISTO, 3)
    assert c.marca == 'fin'
    antes = len(c.oyo('terminal_estado'))
    et.reiniciar(); et.cargar()                       # the server restarted
    c.ver(LISTO, 1)
    assert c.marca == 'fin' and len(c.oyo('terminal_estado')) == antes, 'old news: the browser would ring again'
    asyncio.run(et.visto(c.tid))
    assert c.marca == '' and c.oyo('terminal_estado')[-1]['marca'] == ''
    et.reiniciar(); et.cargar()
    c.ver(LISTO, 1)
    assert c.marca == ''


def test_working_again_clears_finished(corrida):
    c = corrida().ver(girando, 5).ver(LISTO, 3).ver(girando, 2)
    assert c.marca == 'trabajando'


# ─── Error, closed ────────────────────────────────────────────────────────────

def test_a_failed_task_says_why_until_it_works_again(corrida):
    c = corrida().ver(LISTO, 2)
    asyncio.run(aw.broadcaster.broadcast(c.pid, {'type': 'task_event', 'event': 'TASK_ERROR', 'terminal_id': c.tid,
                                                 'motivo': 'faltan credenciales'}))
    c.ver(LISTO)
    assert (c.marca, et.de(c.tid)['porque']) == ('error', 'faltan credenciales')
    c.ver(girando, 1)
    assert c.marca == 'trabajando'


def test_leaving_the_cli_is_not_an_error_but_dying_at_work_is(corrida):
    c = corrida().ver(LISTO, 2)
    c.teclear('/exit').teclear('\r')
    c.fg = 'bash'
    c.ver('Resume this session with:\nclaude --resume x\n$ ', 3)
    e = et.de(c.tid)
    assert e['marca'] == '' and e['cerrada'] is True and c.oyo('terminal_estado')[-1]['cerrada'] is True
    c.fg = 'claude'
    c.ver(LISTO, 2)
    assert et.de(c.tid)['cerrada'] is False

    c = corrida().ver(girando, 6)
    c.fg = 'bash'
    c.ver('Killed\n$ ', 3)
    e = et.de(c.tid)
    assert e['marca'] == 'error' and e['cerrada'] is True and e['porque']


def test_a_cli_that_never_opened_is_an_error(corrida):
    c = corrida(edad=0, fg='bash').ver('$ claude\nbash: claude: command not found\n$ ', 25)
    assert c.marca == 'error' and et.de(c.tid)['cerrada'] is True


def test_a_still_screen_is_read_once(corrida, monkeypatch):
    leidas = []
    leer = et.leer_pantalla
    monkeypatch.setattr(et, 'leer_pantalla', lambda t: leidas.append(t) or leer(t))
    corrida().ver(LISTO, 10).ver(PREGUNTA, 10)
    assert len(leidas) == 2


def test_derivar_priorities():
    d = et.derivar
    base = dict(pregunta=None, murio=False, aviso=None, trabajando=False, fin=False)
    assert d(**base) == ('', '')
    assert d(**{**base, 'fin': True})[0] == 'fin'
    assert d(**{**base, 'fin': True, 'trabajando': True})[0] == 'trabajando'
    assert d(**{**base, 'trabajando': True, 'aviso': {'motivo': 'limite', 'detalle': ''}})[0] == 'error'
    assert d(**{**base, 'pregunta': {'pregunta': '¿Sigo?'}, 'murio': True}) == ('espera', '¿Sigo?')


# ─── Gone ─────────────────────────────────────────────────────────────────────

def test_exit_with_nobody_looking_closes_it_but_a_dead_tmux_does_not(corrida, monkeypatch):
    cerradas = []

    async def termino_sola(tid, razon=''):
        cerradas.append(tid)
    monkeypatch.setattr(aw.cierre, 'termino_sola', termino_sola)
    monkeypatch.setattr(aw.liveness, '_reconcile_terminado', lambda: True)
    c = corrida().ver(LISTO, 2)
    c.fg, c.tmux = '', '200'                 # tmux died and another terminal started it again
    c.ver('', 6)
    assert cerradas == [], 'nobody closed it'
    c.fg = 'claude'
    c.ver(LISTO, 2)                          # opened again: its session is in the new one
    c.fg = ''
    c.ver('', 2)
    assert cerradas == [], 'it takes a moment to be sure'
    c.ver('', 1)
    assert cerradas == [c.tid]
