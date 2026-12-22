# plotspace/tests/test_pantalla_bloqueante.py
"""B1: «¿el CLI está en su prompt de entrada?» (core/bandeja.pantalla_bloqueante).

El orquestador le pegó una tarea a un Claude Code parado en su selector de tema
del primer arranque: el Enter eligió un tema, el trust quedó en «❯ No, exit» y
Jarvis contestó «On it». Los menús de arranque de Claude Code 2.1 no tienen
número, y lo único que se reconocía eran menús numerados.

Los panes `fixtures/panes/claude_2.1.346_*.txt` son capturas REALES
(`tmux capture-pane -p -J`) de Claude Code 2.1.346 con un HOME vacío; el resto
son panes armados con la forma de cada CLI."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest

from plotspace.core import bandeja

_FIX = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'panes')


def _pane(nombre):
    with open(os.path.join(_FIX, nombre), encoding='utf-8') as f:
        return f.read()


THEME = _pane('claude_2.1.346_theme.txt')
SECURITY = _pane('claude_2.1.346_security.txt')
TRUST = _pane('claude_2.1.346_trust.txt')
READY = _pane('claude_2.1.346_ready.txt')

# Lo que el usuario está tipeando en la caja de Claude (dos renglones).
READY_TIPEANDO = READY.replace('❯ Try "fix typecheck errors"',
                               '❯ arreglá el login\n  y después los tests')

CODEX_TRUST = """\
> You are running Codex in /home/me/projects/demo

  Since this folder is version controlled, you may wish to allow Codex to work in this folder without asking for approval.

› 1. Yes, allow Codex to work in this folder without asking for approval
  2. No, ask me to approve edits and commands

  Press enter to continue
"""

CLAUDE_BYPASS = """\
 WARNING: Claude Code running in Bypass Permissions mode

 In Bypass Permissions mode, Claude Code will not ask for your approval before running potentially dangerous commands.
 This mode should only be used in a sandboxed container/VM that has restricted internet access and can easily be restored if damaged.

 By proceeding, you accept all responsibility for actions taken while running in Bypass Permissions mode.

 https://code.claude.com/docs/en/security

 ❯ 1. No, exit
   2. Yes, I accept

 Enter to confirm · Esc to exit
"""

CLAUDE_LOGIN = """\
 Claude Code can be used with your Claude subscription or billed based on API usage through your Console account.

 Select login method:

 ❯ 1. Claude account with subscription · Pro, Max, Team, or Enterprise

   2. Anthropic Console account · API usage billing

   3. 3rd-party platform · Amazon Bedrock, Microsoft Foundry, or Vertex AI
"""

CLAUDE_OAUTH = """\
 Browser didn't open? Use the url below to sign in (c to copy)

 https://claude.ai/oauth/authorize?code=true&client_id=abc

 Paste code here if prompted >
"""

# Un selector sin número que no es de arranque (el /model de Claude).
CLAUDE_MODEL = """\
 Select model
 Switch between Claude models. Applies to this session and future sessions.

 ❯ Default (recommended)   Sonnet 5.5
   Opus                    Opus 5.5
   Haiku                   Haiku 4.5

 Enter to confirm · Esc to exit
"""

# Codex con su compositor listo.
CODEX_LISTO = """\
>_ OpenAI Codex (v0.60.0)

 model:     gpt-5.2-codex   /model to change
 directory: ~/projects/demo

› Find and fix a bug in @filename

  100% context left · ? for shortcuts
"""

GEMINI_LISTO = """\
 Using: 1 GEMINI.md file
╭──────────────────────────────────────────────────────────────────╮
│ >   Type your message or @path/to/file                           │
╰──────────────────────────────────────────────────────────────────╯
 ~/projects/demo (main*)      no sandbox      gemini-2.5-pro (100% context left)
"""

# Un agente citando markdown: «> » con texto, pero sin opciones en columna.
CITA = """\
● Here is what the docs say:

> Note: the config is read once at startup.
> Restart the server after editing it.

✻ Thinking…
"""

SHELL = "user@host:~/proj$ ls\nREADME.md  src\nuser@host:~/proj$ "


@pytest.fixture(autouse=True)
def _ingles(monkeypatch):
    from plotspace.core import idioma_ui
    monkeypatch.setattr(idioma_ui, 'actual', lambda: 'en')


# ─── Pantallas de primer arranque ────────────────────────────────────────────

def test_selector_de_tema_real():
    p = bandeja.pantalla_bloqueante(THEME)
    assert p['tipo'] == 'setup'
    assert p['pregunta'] == 'Choose the text style that looks best with your terminal'
    assert p['opciones'][0] == {'tecla': 'mover:0', 'texto': 'Auto (match terminal)'}
    assert p['opciones'][1] == {'tecla': 'mover:1', 'texto': 'Dark mode'}
    assert len(p['opciones']) == 7
    assert p['trust'] is False


def test_notas_de_seguridad_real():
    p = bandeja.pantalla_bloqueante(SECURITY)
    assert p['tipo'] == 'setup'
    assert p['pregunta'] == 'Security notes'
    assert p['opciones'] == [{'tecla': 'mover:0', 'texto': 'Continue'}]


def test_trust_real_sin_numero_con_no_exit_marcado():
    p = bandeja.pantalla_bloqueante(TRUST)
    assert p['tipo'] == 'setup'
    assert p['pregunta'] == ('Quick safety check: Is this a project you created '
                             'or one you trust?')
    assert p['opciones'] == [{'tecla': 'mover:0', 'texto': 'No, exit'},
                             {'tecla': 'mover:1', 'texto': 'Yes, I trust this folder'}]
    assert p['trust'] is True


def test_trust_con_el_cursor_ya_en_yes():
    movido = TRUST.replace(' ❯ No, exit', '   No, exit').replace(
        '   Yes, I trust this folder', ' ❯ Yes, I trust this folder')
    p = bandeja.pantalla_bloqueante(movido)
    assert p['opciones'] == [{'tecla': 'mover:-1', 'texto': 'No, exit'},
                             {'tecla': 'mover:0', 'texto': 'Yes, I trust this folder'}]


@pytest.mark.parametrize('pane,pregunta', [
    (CLAUDE_BYPASS, 'WARNING: Claude Code running in Bypass Permissions mode'),
    (CLAUDE_LOGIN, 'Select login method'),
    (CLAUDE_OAUTH, "Browser didn't open?"),
])
def test_otras_pantallas_de_arranque_de_claude(pane, pregunta):
    p = bandeja.pantalla_bloqueante(pane)
    assert p['tipo'] == 'setup' and p['pregunta'] == pregunta
    assert p['trust'] is False


def test_trust_de_codex_no_se_acepta_solo():
    p = bandeja.pantalla_bloqueante(CODEX_TRUST)
    assert p['tipo'] == 'setup'
    assert p['opciones'][0]['tecla'] == '1'
    assert p['trust'] is False, 'dar permiso de editar sin aprobación lo decide la persona'


# ─── Menús sin número que no son de arranque ─────────────────────────────────

def test_selector_sin_numero_generico():
    p = bandeja.pantalla_bloqueante(CLAUDE_MODEL)
    assert p['tipo'] == 'seleccion'
    assert [o['tecla'] for o in p['opciones']] == ['mover:0', 'mover:1', 'mover:2']
    assert p['opciones'][1]['texto'].startswith('Opus')


def test_menu_numerado_es_menu():
    p = bandeja.pantalla_bloqueante(
        ' Do you want to proceed?\n ❯ 1. Yes\n   2. No (esc)\n\n Esc to cancel\n')
    assert p['tipo'] == 'menu' and p['pregunta'] == 'Do you want to proceed?'


def test_press_enter_suelto():
    p = bandeja.pantalla_bloqueante('Update installed.\n\nPress Enter to continue…\n')
    assert p['tipo'] == 'continuar'
    assert p['opciones'] == [{'tecla': 'mover:0', 'texto': 'Continue'}]


# ─── En su prompt: NO hay nada que bloquee ───────────────────────────────────

@pytest.mark.parametrize('pane', [READY, READY_TIPEANDO, CODEX_LISTO, GEMINI_LISTO,
                                  CITA, SHELL, '', None, '\n\n  \n'])
def test_en_su_prompt_no_bloquea(pane):
    assert bandeja.pantalla_bloqueante(pane) is None


def test_un_trust_viejo_arriba_del_prompt_no_cuenta():
    """El prompt de entrada está DEBAJO: lo de arriba ya pasó."""
    assert bandeja.pantalla_bloqueante(TRUST.rstrip() + '\n' + READY) is None


def test_marca_de_arranque_impresa_por_un_agente_no_cuenta():
    pane = ("● The README says: choose the text style that looks best\n"
            "  and run /theme later.\n\n✻ Working…\n")
    assert bandeja.pantalla_bloqueante(pane) is None


# ─── Bandeja: la pregunta se ve y se contesta con flechas ────────────────────

def test_extraer_pregunta_del_trust_y_del_tema():
    p = bandeja.extraer_pregunta(TRUST)
    assert p['pregunta'].startswith('Quick safety check')
    assert [o['texto'] for o in p['opciones']] == ['No, exit', 'Yes, I trust this folder']
    assert set(p) == {'pregunta', 'opciones', 'yn', 'contexto'}
    assert bandeja.extraer_pregunta(THEME)['opciones'][2]['texto'] == 'Light mode'


@pytest.mark.parametrize('tecla,plan', [
    ('mover:0', [('tecla', 'Enter')]),
    ('mover:1', [('tecla', 'Down'), ('tecla', 'Enter')]),
    ('mover:+2', [('tecla', 'Down'), ('tecla', 'Down'), ('tecla', 'Enter')]),
    ('mover:-1', [('tecla', 'Up'), ('tecla', 'Enter')]),
    ('mover:40', None),
    ('mover:', None),
    ('mover:x', None),
])
def test_plan_respuesta_mover(tecla, plan):
    assert bandeja.plan_respuesta(tecla) == plan


# ─── El motivo que ve el chat ────────────────────────────────────────────────

def test_motivo_bloqueo():
    m = bandeja.motivo_bloqueo(bandeja.pantalla_bloqueante(THEME), 'Claude Code #2')
    assert m.startswith('Claude Code #2 is on its setup screen')
    assert m.endswith('finish it there first')
    assert bandeja.motivo_bloqueo(None, 'x') == ''


if __name__ == '__main__':
    sys.exit(pytest.main([__file__, '-q']))


# ─── Real screens of Claude Code 2.1.355, Codex 0.179 and OpenCode 1.19 ───────

def test_the_title_of_a_dialog_never_comes_from_the_chat_above_its_rule():
    pane = _pane('claude_2.1.355_model.txt').replace('  Paso 59 listo.', '● Hola. ¿En qué te ayudo?')
    p = bandeja.pantalla_bloqueante(pane)
    assert p['tipo'] == 'menu' and p['pregunta'] == 'Select model'
    assert [o['tecla'] for o in p['opciones']] == ['1', '2', '3', '4', '5', '6']


def test_plan_approval_and_permissions():
    p = bandeja.pantalla_bloqueante(_pane('claude_2.1.355_plan.txt'))
    assert p['pregunta'] == 'Would you like to proceed?' and len(p['opciones']) == 3
    p = bandeja.pantalla_bloqueante(_pane('claude_2.1.355_permiso.txt'))
    assert p['pregunta'] == 'Do you want to proceed?' and len(p['opciones']) == 4
    p = bandeja.pantalla_bloqueante(_pane('claude_2.1.355_permiso_sin_numero.txt'))
    assert p['tipo'] == 'seleccion' and [o['tecla'] for o in p['opciones']] == ['mover:0', 'mover:1']
    p = bandeja.pantalla_bloqueante(_pane('claude_2.1.355_pregunta.txt'))
    assert p['pregunta'] == '¿Qué base de datos usamos?'
    p = bandeja.pantalla_bloqueante(_pane('codex_0.179_permiso.txt'))
    assert p['pregunta'] == 'Would you like to run the following command?' and len(p['opciones']) == 3


def test_opencode_permission_bar_is_a_question_answered_sideways():
    p = bandeja.pantalla_bloqueante(_pane('opencode_1.19_permiso.txt'))
    assert p['pregunta'] == 'Permission required: Edit app.js'
    assert p['opciones'] == [{'tecla': 'lado:0', 'texto': 'Allow once'},
                             {'tecla': 'lado:1', 'texto': 'Allow always'},
                             {'tecla': 'lado:2', 'texto': 'Reject'}]
    assert bandeja.extraer_pregunta(_pane('opencode_1.19_permiso.txt'))['pregunta'] == p['pregunta']
    assert bandeja.plan_respuesta('lado:2') == [('tecla', 'Right'), ('tecla', 'Right'), ('tecla', 'Enter')]
    assert bandeja.plan_respuesta('lado:0') == [('tecla', 'Enter')]


def test_a_settings_panel_is_not_the_prompt():
    """Nothing to answer, but whatever is typed there doesn't reach the CLI."""
    p = bandeja.pantalla_bloqueante(_pane('claude_2.1.355_config.txt'))
    assert p['tipo'] == 'panel' and p['opciones'] == []
    assert 'Tests' in bandeja.motivo_bloqueo(p, 'Tests')


@pytest.mark.parametrize('ancho', ['', '_angosto'])
def test_a_dialog_with_only_keys_at_the_foot_is_a_question(ancho):
    """«Auto mode can't check actions…»: no menu, and the person's last message right above it. In a narrow
    terminal its foot takes two lines."""
    pane = _pane(f'claude_2.1.355_auto_sin_revision{ancho}.txt')
    p = bandeja.pantalla_bloqueante(pane)
    assert p['tipo'] == 'continuar' and p['pregunta'] == "Auto mode can't check actions in this session"
    assert p['opciones'] == [{'tecla': 'mover:0', 'texto': 'Stay in auto mode'}] and p['contexto'].startswith("Auto mode's safety check")
    assert bandeja.en_su_prompt(pane) is False
    assert bandeja.extraer_pregunta(pane)['pregunta'] == p['pregunta']


def test_the_last_message_in_the_chat_is_not_the_prompt_box():
    """`/config` opened under a message: the «❯ …» above its rule is what was said before."""
    pane = '❯ corré los tests\n\n● Listo.\n\n' + _pane('claude_2.1.355_config.txt').lstrip('\n')
    assert bandeja.pantalla_bloqueante(pane)['tipo'] == 'panel' and bandeja.en_su_prompt(pane) is False


@pytest.mark.parametrize('nombre', ['borrador', 'trabajando', 'terminado'])
def test_the_prompt_box_is_not_a_dialog(nombre):
    assert bandeja.pantalla_bloqueante(_pane(f'claude_2.1.355_{nombre}.txt')) is None
    assert bandeja.en_su_prompt(_pane(f'claude_2.1.355_{nombre}.txt')) is True


def test_se_puede_interrumpir_is_the_cli_saying_it_works():
    assert bandeja.se_puede_interrumpir(_pane('claude_2.1.355_trabajando.txt')) is True
    for n in ('terminado', 'borrador', 'pregunta', 'model'):
        assert bandeja.se_puede_interrumpir(_pane(f'claude_2.1.355_{n}.txt')) is False, n
    assert bandeja.se_puede_interrumpir('• Working (3s • esc to interrupt)\n\n› Write tests\n') is True
    # the words in the answer of an agent are not the status line
    assert bandeja.se_puede_interrumpir('Press esc to interrupt the run.\n' + 'línea\n' * 12) is False


def test_a_long_command_is_read_whole_or_looks_cut():
    pane = 'Would you like to run the following command?\n\n  Environment: local\n\n  Reason: ¿Puedo?\n\n  $ rm\n  {}\n\n› 1. Yes, proceed (y)\n  2. No (esc)\n'
    assert bandeja.pantalla_bloqueante(pane.format('/un/camino/largo.txt'))['contexto'].endswith('/un/camino/largo.txt')
    assert bandeja.pantalla_bloqueante(pane.format('/un/camino/' + 'x' * 400))['contexto'].endswith('…')


@pytest.mark.parametrize('caja', [
    f"{'─' * 60}\n❯ {{}}\n{'─' * 60}\n  ⏵⏵ auto mode on (shift+tab to cycle)\n",
    '› {}\n\n  GPT-5 medium · ~/projects/shop · Carrito\n  ← for agents · ? for shortcuts\n'])
@pytest.mark.parametrize('borrador', ['hacé esto:\n  1. el login\n  2. el carrito', 'uno\n  dos\n  tres', '¿sigo? (y/n)', 'uno\n\n  dos'])
def test_what_the_person_is_writing_is_never_a_menu(caja, borrador):
    pane = f'● Listo.\n\n{caja.format(borrador)}'
    assert bandeja.pantalla_bloqueante(pane) is None and bandeja.en_su_prompt(pane)
