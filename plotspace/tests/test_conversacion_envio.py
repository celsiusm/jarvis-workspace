"""Typing in a CLI: only at its empty prompt box, one Enter, and never into a question."""
import asyncio
import os
from contextlib import contextmanager

import pytest

from plotspace.core import bandeja, terminal_backend as tb
from plotspace.core.conversacion import caja, envio

PANES = os.path.join(os.path.dirname(__file__), 'fixtures', 'panes')
R = '─' * 60
MENU = 'Switch model?\n\n❯ 1. Yes, switch to Opus\n  2. No, go back\n\nenter to confirm · esc to cancel\n'


def pantalla(texto='', pie='⏸ manual mode on · ? for shortcuts'):
    return f'● Listo.\n\n{R}\n❯ {texto}\n{R}\n  {pie}\n'


class Cli:
    """A pane with a program that behaves like Claude Code's prompt. `tras_enter(texto)` → the screen it leaves."""

    def __init__(self, borrador='', tras_enter=None, guarda=True, traga_enter=0):
        self.texto, self.guardado, self.menu = borrador, None, None
        self.enviados, self.teclas, self.pegados = [], [], []
        self.tras_enter, self.guarda, self.traga_enter = tras_enter, guarda, traga_enter
        self.alto = 30

    def capturar(self, tid, lineas=None, con_escapes=False, unir=False):
        return self.menu or (pantalla(self.texto) if self.alto > 8 else f'● Listo.\n\n{R}\n')

    async def capturar_async(self, tid, lineas=None, unir=False):
        return self.capturar(tid)

    @contextmanager
    def con_alto(self, tid, filas, si_menos_de):
        antes, crece = self.alto, self.alto < si_menos_de
        self.alto = filas if crece else antes
        yield crece
        self.alto = antes

    def existe(self, tid):
        return True

    def pegar(self, tid, partes):
        self.pegados.append(partes)
        self.texto += ''.join(partes)
        return True

    def enviar_texto(self, tid, t):
        self.teclas.append(t)

    def enviar_tecla(self, tid, k):
        self.teclas.append(k)
        if k == 'C-s' and self.guarda:
            self.guardado, self.texto = self.texto, ''
        if k == 'Enter':
            if self.traga_enter:
                self.traga_enter -= 1
                return
            self.enviados.append(self.texto)
            self.texto, self.guardado = self.guardado or '', None
            if self.tras_enter:
                self.menu = self.tras_enter(self.enviados[-1])


@pytest.fixture
def cli(monkeypatch):
    def armar(tipo='claude', recibe=True, **k):
        c = Cli(**k)
        monkeypatch.setattr(envio, 'backend', lambda: c)
        monkeypatch.setattr(envio, '_ficha', lambda tid: {'nombre': 'API', 'tipo_ia': tipo, 'project_id': 1, 'ruta': '/p'})
        monkeypatch.setattr(envio, 'cayo_al_shell', lambda tid, t: False)
        monkeypatch.setattr(envio, 'ESPERA_ACUSE_S', 1.6)
        monkeypatch.setattr(envio, 'ESPERA_CAMBIO_S', 0.4)
        from plotspace.core.conversacion import vinculo
        monkeypatch.setattr(vinculo, 'testigo', lambda tid, t: (lambda: recibe and bool(c.enviados)))
        return c
    return armar


def enviar(texto, **k):
    return asyncio.run(envio.enviar(7, texto, **k))


def test_un_mensaje_sale_con_un_solo_enter(cli):
    c = cli()
    r = enviar('hola\nqué tal')
    assert (r['ok'], r['estado'], c.enviados, c.teclas) == (True, 'recibido', ['hola\nqué tal'], ['Enter'])


def test_con_una_pregunta_abierta_no_se_escribe_nada(cli):
    c = cli()
    c.menu = MENU
    r = enviar('hacé otra cosa')
    assert (r['ok'], r['estado'], c.pegados, c.teclas) == (False, 'bloqueada', [], [])
    assert 'API' in r['motivo']


def test_lo_que_abre_un_menu_no_se_contesta_solo(cli):
    # The Enter that «confirms just in case» would choose the marked option in the person's name.
    c = cli(recibe=False, tras_enter=lambda t: MENU)
    r = enviar('/model opus', comando=True)
    assert (r['ok'], r['estado'], c.teclas) == (True, 'pide', ['Enter'])
    c = cli(recibe=False, tras_enter=lambda t: MENU)
    assert enviar('algo')['estado'] == 'pide' and c.teclas == ['Enter']


def test_un_borrador_de_la_persona_vuelve_a_su_lugar(cli):
    c = cli(borrador='mi idea a medias')
    r = enviar('tarea de Jarvis')
    assert r['ok'] and r['borrador_guardado'] and c.enviados == ['tarea de Jarvis'] and c.texto == 'mi idea a medias'


@pytest.mark.parametrize('k', [{'tipo': 'codex'}, {'tipo': 'claude', 'guarda': False}])
def test_si_el_borrador_no_se_puede_guardar_no_se_manda_nada(cli, k):
    c = cli(borrador='mi idea a medias', **k)
    r = enviar('tarea de Jarvis')
    assert (r['ok'], r['estado'], c.enviados, c.pegados, c.texto) == (False, 'borrador', [], [], 'mi idea a medias')


def test_el_enter_se_repite_solo_si_nuestro_texto_sigue_ahi(cli):
    c = cli(traga_enter=1)
    assert enviar('hola') ['ok'] and c.enviados == ['hola'] and c.teclas == ['Enter', 'Enter']
    c = cli(traga_enter=9)
    r = enviar('hola')
    assert (r['ok'], r['estado']) == (False, 'no_salio') and len(c.teclas) == 2


def test_un_cli_ocupado_que_no_confirma_igual_recibio(cli):
    c = cli(tipo='codex', recibe=False)
    assert enviar('hola')['estado'] == 'enviado' and c.teclas == ['Enter']


def test_los_demas_clis_tambien_van_con_un_enter(cli):
    c = cli(tipo='opencode', recibe=False)
    assert enviar('hola')['ok'] and c.enviados == ['hola'] and c.teclas == ['Enter']


def test_send_to_agent_dice_por_que_no_llego(cli):
    c = cli()
    c.menu = MENU
    assert asyncio.run(envio.send_to_agent(7, 'x', registrar=False)) is False
    assert 'API' in envio.motivos_no_entrega.pop(7)


@pytest.mark.parametrize('crudo', [False, True])
def test_su_pantalla_de_configuracion_la_termina_la_persona(cli, crudo):
    c = cli()
    c.menu = open(os.path.join(PANES, 'claude_2.1.346_theme.txt'), encoding='utf-8').read()
    assert asyncio.run(envio.send_to_agent(7, '2', crudo=crudo)) is False
    assert (c.pegados, c.teclas) == ([], []) and 'API' in envio.motivos_no_entrega.pop(7)
    assert asyncio.run(envio.pantalla_que_bloquea(7))['tipo'] == 'setup'


def test_solo_una_tarea_queda_anotada_como_la_tarea(cli, monkeypatch):
    from plotspace.core import orq_contexto
    monkeypatch.setattr(envio, '_anotar_envio', lambda tid: None)
    cli()
    assert asyncio.run(envio.send_to_agent(7, 'Add a /health endpoint')) is True
    assert asyncio.run(envio.send_to_agent(7, '1 message for you', registrar=False)) is True
    assert orq_contexto.ultimo_envio(7)[1] == 'Add a /health endpoint'


def test_una_respuesta_del_chat_elige_la_opcion_sin_enter(cli):
    c = cli()
    c.menu = MENU
    assert asyncio.run(envio.send_to_agent(7, '2', crudo=True)) is True
    assert c.teclas == ['2']
    c.teclas.clear()
    assert asyncio.run(envio.send_to_agent(7, 'mejor hacé otra cosa', crudo=True)) is False and c.teclas == []


def test_contestar_otra_pregunta_que_la_que_se_leyo_no_hace_nada(cli):
    c = cli()
    c.menu = MENU
    leida = asyncio.run(envio.pregunta_en_pantalla(7))
    c.menu = MENU.replace('Switch model?', 'Delete everything?')
    r = asyncio.run(envio.responder(7, tecla='1', firma=leida['firma']))
    assert (r['ok'], r['estado'], c.teclas) == (False, 'cambio', [])
    c.menu = MENU
    assert asyncio.run(envio.responder(7, tecla='1', firma=leida['firma']))['ok'] and c.teclas == ['1']
    c.menu = None
    assert asyncio.run(envio.responder(7, tecla='1'))['estado'] == 'cambio'        # nothing is asked any more


def test_dos_respuestas_a_la_vez_son_una(cli):
    """A double click, or the list and the Chat: the CLI takes a moment to repaint, and the second key would answer
    whatever it asks next."""
    import threading
    c = cli()
    c.menu = MENU

    def escribe(tid, t):
        c.teclas.append(t)
        threading.Timer(0.2, lambda: setattr(c, 'menu', MENU.replace('Switch model?', 'Delete everything?'))).start()
    c.enviar_texto = escribe

    async def dos():
        f = (await envio.pregunta_en_pantalla(7))['firma']
        return await asyncio.gather(*[envio.responder(7, tecla='1', firma=f) for _ in range(2)])
    assert [r['estado'] for r in asyncio.run(dos())] == ['recibido', 'cambio'] and c.teclas == ['1']


def test_una_respuesta_propia_se_escribe_en_su_opcion(cli):
    c = cli()
    c.menu = '¿Qué base usamos?\n\n❯ 1. SQLite\n  2. Type something else\n\nenter to select · esc to cancel\n'
    c.enviar_texto = lambda tid, t: c.teclas.append(t)
    f = asyncio.run(envio.pregunta_en_pantalla(7))['firma']
    assert asyncio.run(envio.responder(7, tecla='1', texto='Mongo', firma=f))['estado'] == 'invalida' and c.teclas == []
    assert asyncio.run(envio.responder(7, tecla='2', texto='Mongo\nya', firma=f))['ok'] and c.teclas == ['2', 'Mongo ya', 'Enter']


def test_si_alguien_movio_el_cursor_la_respuesta_no_cae_en_otra_opcion(cli):
    """A menu without numbers is answered with arrows counted from the cursor the person saw."""
    c = cli()
    c.menu = open(os.path.join(PANES, 'claude_2.1.346_trust.txt'), encoding='utf-8').read()
    leida = asyncio.run(envio.pregunta_en_pantalla(7))
    si = leida['opciones'][1]
    assert si == {'tecla': 'mover:1', 'texto': 'Yes, I trust this folder'}
    c.menu = c.menu.replace('❯ No, exit', '  No, exit').replace('  Yes, I trust', '❯ Yes, I trust')
    r = asyncio.run(envio.responder(7, tecla=si['tecla'], firma=leida['firma']))
    assert (r['estado'], c.teclas) == ('cambio', [])


def test_una_pantalla_que_no_se_entiende_solo_se_puede_cerrar(cli):
    c = cli()
    c.menu = '● Listo.\n\n  Showing detailed transcript · ctrl+o to toggle\n'
    assert enviar('hola')['estado'] == 'bloqueada' and c.teclas == []
    assert asyncio.run(envio.responder(7, tecla='1', firma=envio.OTRA_PANTALLA))['estado'] == 'cambio' and c.teclas == []
    assert asyncio.run(envio.responder(7, tecla='esc', firma=envio.OTRA_PANTALLA))['ok'] and c.teclas == ['Escape']
    c.menu = None                            # already back at its prompt: an Escape there would mean something else
    assert asyncio.run(envio.responder(7, tecla='esc', firma=envio.OTRA_PANTALLA))['ok'] and c.teclas == ['Escape']


def test_interrumpir_no_contesta_una_pregunta(cli):
    c = cli()
    c.menu = MENU
    assert asyncio.run(envio.interrumpir(7))['ok'] is False and c.teclas == []
    c.menu = None
    assert asyncio.run(envio.interrumpir(7))['ok'] and c.teclas == ['Escape']


# ─── The screen ──────────────────────────────────────────────────────────────

def test_la_caja():
    assert caja.caja(pantalla()) == ''
    assert caja.caja(pantalla('hola')) == 'hola'
    assert caja.caja(f'x\n{R}\n❯ uno\n  dos\n{R}\n  pie\n') == 'uno\ndos'
    assert caja.caja('  una\n  larga\n' + R + '\n  pie\n') == 'una\nlarga'        # taller than the pane
    assert caja.caja('$ ls\napp.js\n$ ') is None
    assert caja.caja(f'╭{R}╮\n│ > hola   │\n╰{R}╯\n  ? for shortcuts\n') == 'hola'


def test_la_caja_de_un_pane_de_pocas_filas():
    arriba = '● Hola. ¿En qué te ayudo?\n\n✻ Baked for 0s · done 3:37 PM\n\n'
    assert caja.caja(f'{arriba}{R}\n❯ \n{R}\n') == ''
    assert caja.caja(f'{arriba}{R}\n❯ \n') == '' and caja.caja(f'{arriba}{R}\n❯ mi idea') == 'mi idea'
    assert caja.caja(f'{arriba}{R}\n') is None and caja.cortada(f'{arriba}{R}\n')
    assert not caja.cortada(pantalla()) and not caja.cortada('') and not caja.cortada('Do you want to proceed?\n❯ 1. Yes')


def test_con_pocas_filas_se_le_da_lugar_mientras_se_escribe(cli):
    c = cli()
    c.alto = 5
    assert enviar('hola')['ok'] and c.enviados == ['hola'] and c.alto == 5


def test_un_texto_de_ejemplo_no_es_un_borrador():
    assert caja.caja(pantalla('\x1b[7mO\x1b[0;2mnce fixed, send a message\x1b[0m')) == ''
    assert caja.caja(pantalla('\x1b[2mAsk Codex to do anything\x1b[0m')) == ''
    assert caja.caja(pantalla('hola\x1b[7m \x1b[0m')) == 'hola'


def test_la_caja_de_codex_es_un_fondo_de_color():
    fondo = '\x1b[38;2;133;133;133m\x1b[48;2;30;30;30m'
    dicho = f'{fondo}      \n\x1b[1;2m› \x1b[0m{fondo}lo de antes  \n      \n\x1b[39m\x1b[49m \n• Hola\n'
    pie = '\x1b[39m\x1b[49m  GPT-5 medium · ~/projects/shop\n'
    assert caja.caja(f'{dicho}{fondo}     \n\x1b[1m›\x1b[0m{fondo} uno\n  dos\n     \n{pie}') == 'uno\ndos'
    assert caja.caja(dicho) is None                                  # what was said, not the box
    assert caja.caja('› 1. Yes, proceed (y)\n  2. No (esc)\n') is None


@pytest.mark.parametrize('n', sorted(os.listdir(PANES)))
def test_las_pantallas_reales(n):
    t = open(os.path.join(PANES, n), encoding='utf-8').read()
    if 'borrador' in n:
        assert caja.caja(t)
    elif any(x in n for x in ('ready', 'terminado', 'trabajando')):
        assert caja.caja(t) is not None and not bandeja.pantalla_bloqueante(t)
    else:
        assert caja.caja(t) is None


def test_lo_que_se_pega():
    assert caja.preparar('hola\r\nchau\n') == 'hola\nchau'
    assert caja.preparar('/etc/hosts qué es') == ' /etc/hosts qué es'        # not a command
    assert caja.preparar('!importante') == ' !importante'                    # not a shell line
    assert caja.preparar('termina en \\') == 'termina en \\ '                # not a line break
    assert caja.preparar('a\x1b[201~b\x03') == 'a[201~b'                      # nobody closes the paste from inside
    assert caja.preparar(' /model opus\n', comando=True) == '/model opus'
    assert caja.preparar('!echo "a  b"', comando=True) == '!echo "a  b"'


def test_los_trozos_no_se_pliegan_y_suman_el_texto():
    t = '\n'.join(f'línea {i} ' + 'x' * (i * 20) for i in range(60))
    partes = caja.trozos(t)
    assert ''.join(partes) == t
    assert all(p.count('\n') <= 2 and len(p) <= 600 for p in partes)


def test_pegar_en_lotes_respeta_a_tmux():
    lotes = tb.lotes_de_pegado(['a;', 'b' * 5000, 'c' * 5000, 'd' * 5000], 'buf', '=jarvis_7:')
    assert lotes[0][:5] == ['set-buffer', '-b', 'buf', '--', 'a\\;']         # a bare «;» would end the command
    assert len(lotes) == 2 and all(sum(map(len, l)) < 16_000 for l in lotes)


def test_modo_y_reintento():
    assert caja.modo(pantalla(pie='⏵⏵ accept edits on (shift+tab to cycle)')) == 'acceptEdits'
    assert caja.modo(pantalla(pie='⏸ plan mode on')) == 'plan'
    assert caja.modo('nada') is None
    assert caja.reintento('✻ 429 fake 429 · retrying in 5s · attempt 4/10\n') == {'motivo': '429 fake 429', 'en': 5, 'n': 4, 'de': 10}
    assert caja.reintento('✻ Pensando… (4s · ↓ 118 tokens)') is None


def test_adjuntos_solo_del_proyecto_o_de_lo_que_se_solto(tmp_path, monkeypatch):
    from plotspace.core import subidas
    proy, sub = tmp_path / 'p', tmp_path / 's'
    proy.mkdir(), sub.mkdir()
    monkeypatch.setattr(subidas, 'carpeta', lambda: str(sub))
    (proy / 'a.png').write_text('x'), (sub / 'b.png').write_text('x'), (tmp_path / 'secreto').write_text('x')
    (proy / 'enlace').symlink_to(tmp_path / 'secreto')
    rutas = [proy / 'a.png', sub / 'b.png', tmp_path / 'secreto', proy / 'enlace', proy / '..' / 'secreto', 'a.png', proy / 'no', None]
    assert envio.adjuntos_validos([str(r) if r else r for r in rutas], str(proy)) == [str(proy / 'a.png'), str(sub / 'b.png')]
