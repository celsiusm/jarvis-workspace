# plotspace/tests/test_jarvis_ops_hook.py
"""El hook de provenance corre en CADA edición de CADA agente: si se cuelga o
se rompe, arrastra a todo el enjambre. Estos tests fijan sus dos garantías.

1. CORTA-CORRIENTE. En WSL, conectar a un puerto cerrado no se rechaza: se
   descarta y el intento se come el timeout entero. Medido: con Jarvis caído,
   cada edición pagaba 2.165 ms de nada. Con el corta-corriente, el primer
   fallo marca y los siguientes se saltean en ~50 ms.
2. NUNCA ROMPER. Sin terminal, con basura por stdin o con el server abajo, el
   hook termina en 0 y sin escribir nada — el agente ni se entera.
"""
import io
import json
import os
import subprocess
import sys
import time

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'scripts'))

import jarvis_ops_hook as hook   # noqa: E402

RUTA = os.path.join(os.path.dirname(__file__), '..', '..', 'scripts',
                    'jarvis_ops_hook.py')
EDIT = {'hook_event_name': 'PostToolUse', 'tool_name': 'Edit',
        'tool_input': {'file_path': 'a.py', 'old_string': 'x', 'new_string': 'y'}}


def _correr(payload, env_extra=None, timeout=20):
    env = dict(os.environ, JARVIS_DATA_DIR=env_extra.pop('_data', '/tmp/no-existe-jv')
               if env_extra else '/tmp/no-existe-jv')
    env.update(env_extra or {})
    return subprocess.run([sys.executable, RUTA],
                          input=json.dumps(payload).encode(),
                          capture_output=True, env=env, timeout=timeout)


# ─── Garantía 2: nunca romper ─────────────────────────────────────────────────

def test_sin_terminal_id_es_noop():
    r = _correr(EDIT, {'JARVIS_TERMINAL_ID': ''})
    assert r.returncode == 0 and r.stdout == b''


def test_stdin_basura_no_rompe():
    r = subprocess.run([sys.executable, RUTA], input=b'no soy json',
                       capture_output=True, timeout=20,
                       env=dict(os.environ, JARVIS_TERMINAL_ID='1'))
    assert r.returncode == 0 and r.stdout == b''


def test_payload_que_no_es_objeto_no_rompe():
    r = _correr([1, 2, 3], {'JARVIS_TERMINAL_ID': '1'})
    assert r.returncode == 0


def test_server_caido_no_rompe_ni_escribe(tmp_path):
    r = _correr(EDIT, {'JARVIS_TERMINAL_ID': '1', 'JARVIS_PORT': '59999',
                       '_data': str(tmp_path)})
    assert r.returncode == 0
    assert r.stdout == b''          # nada que el CLI pueda malinterpretar


def test_pretooluse_con_server_caido_deja_pasar(tmp_path):
    """Falla ABIERTO: si no puedo preguntar, no bloqueo."""
    r = _correr({'hook_event_name': 'PreToolUse', 'tool_name': 'Write',
                 'tool_input': {'file_path': 'a.py', 'content': 'x'}},
                {'JARVIS_TERMINAL_ID': '1', 'JARVIS_PORT': '59999',
                 '_data': str(tmp_path)})
    assert r.returncode == 0
    assert b'deny' not in r.stdout


# ─── Garantía 1: corta-corriente ──────────────────────────────────────────────

def test_corta_corriente_cerrado_por_defecto(tmp_path):
    assert hook._corta_corriente_abierto(str(tmp_path)) is False


def test_corta_corriente_se_abre_al_marcar(tmp_path):
    hook._marcar_caido(str(tmp_path), True)
    assert hook._corta_corriente_abierto(str(tmp_path)) is True


def test_corta_corriente_se_cierra_al_limpiar(tmp_path):
    hook._marcar_caido(str(tmp_path), True)
    hook._marcar_caido(str(tmp_path), False)
    assert hook._corta_corriente_abierto(str(tmp_path)) is False


def test_corta_corriente_expira(tmp_path):
    """Se cura solo: pasado el minuto vuelve a intentar (el server puede haber
    vuelto tras un reinicio)."""
    hook._marcar_caido(str(tmp_path), True)
    p = os.path.join(str(tmp_path), hook.CAIDO_NOMBRE)
    viejo = time.time() - hook.CAIDO_S - 5
    os.utime(p, (viejo, viejo))
    assert hook._corta_corriente_abierto(str(tmp_path)) is False


def test_corta_corriente_evita_la_espera(tmp_path):
    """La prueba que importa: con el corta-corriente abierto, el hook contra un
    puerto muerto termina rápido en vez de comerse el timeout."""
    hook._marcar_caido(str(tmp_path), True)
    t0 = time.perf_counter()
    r = _correr(EDIT, {'JARVIS_TERMINAL_ID': '1', 'JARVIS_PORT': '59999',
                       '_data': str(tmp_path)})
    ms = (time.perf_counter() - t0) * 1000
    assert r.returncode == 0
    assert ms < 900, f'tardó {ms:.0f}ms: el corta-corriente no cortó'


def test_marcar_caido_en_dir_inexistente_no_rompe():
    hook._marcar_caido('/proc/no/existe', True)     # no debe tirar


# ─── Salida de bloqueo y de contexto ──────────────────────────────────────────

def test_formato_de_denegacion(capsys):
    hook._denegar('no reescribas eso')
    out = json.loads(capsys.readouterr().out)
    hso = out['hookSpecificOutput']
    assert hso['hookEventName'] == 'PreToolUse'
    assert hso['permissionDecision'] == 'deny'
    assert hso['permissionDecisionReason'] == 'no reescribas eso'


# ─── Antigravity: otro payload y otro contrato de salida ─────────────────────

def test_datos_herramienta_forma_clasica():
    tn, ti, agy = hook.datos_herramienta(
        {'tool_name': 'Edit', 'tool_input': {'file_path': 'a.py'}})
    assert tn == 'Edit' and ti == {'file_path': 'a.py'} and agy is False


def test_datos_herramienta_forma_antigravity():
    """Antigravity manda {toolCall:{name,args}} (protojson camelCase), NO
    {tool_name, tool_input} — sin traducirlo, el hook no vería la edición."""
    tn, ti, agy = hook.datos_herramienta(
        {'toolCall': {'name': 'write_to_file', 'args': {'path': 'a.py', 'content': 'x'}},
         'stepIdx': 3, 'conversationId': 'c1'})
    assert tn == 'write_to_file'
    assert ti == {'path': 'a.py', 'content': 'x'}
    assert agy is True


def test_datos_herramienta_basura_no_rompe():
    assert hook.datos_herramienta({}) == (None, None, False)
    assert hook.datos_herramienta({'toolCall': 'no-dict'})[2] is False
    assert hook.datos_herramienta({'toolCall': {'name': 'x', 'args': 'no-dict'}})[1] is None


def test_antigravity_siempre_contesta_allow(tmp_path):
    """Su hook corre SÍNCRONO y BLOQUEA el loop del agente si no recibe JSON
    válido: hay que contestar allow SIEMPRE, aun con Jarvis caído."""
    r = _correr({'toolCall': {'name': 'write_to_file',
                              'args': {'path': 'a.py', 'content': 'x'}}},
                {'JARVIS_TERMINAL_ID': '1', 'JARVIS_PORT': '59999',
                 '_data': str(tmp_path)})
    assert r.returncode == 0
    assert json.loads(r.stdout)['decision'] == 'allow'


def test_briefing_sin_server_no_rompe_ni_ensucia_el_prompt(tmp_path):
    """UserPromptSubmit corre ANTES de cada tarea. Si Jarvis está caído el
    agente tiene que arrancar igual, sin un solo byte raro en su contexto."""
    r = _correr({'hook_event_name': 'UserPromptSubmit', 'prompt': 'arreglá X'},
                {'JARVIS_TERMINAL_ID': '1', 'JARVIS_PORT': '9', '_data': str(tmp_path)})
    assert r.returncode == 0
    assert r.stdout.strip() == b''


def test_briefing_emite_contexto_en_el_evento_correcto(capsys):
    """El texto viaja como additionalContext de UserPromptSubmit — si el
    hookEventName no coincide, el CLI lo descarta y el briefing muere mudo."""
    hook._contexto('[Jarvis] You are X', evento='UserPromptSubmit')
    d = json.loads(capsys.readouterr().out)
    assert d['additionalContext'] == '[Jarvis] You are X'
    assert d['hookSpecificOutput']['hookEventName'] == 'UserPromptSubmit'
    assert d['hookSpecificOutput']['additionalContext'] == '[Jarvis] You are X'


def test_briefing_vacio_no_escribe_nada(tmp_path, monkeypatch):
    """Un agente solo en el proyecto no debe pagar ni un token de briefing."""
    monkeypatch.setattr(hook, '_get', lambda *a, **k: {'texto': ''})
    monkeypatch.setenv('JARVIS_TERMINAL_ID', '1')
    monkeypatch.setattr('sys.stdin', io.StringIO(
        json.dumps({'hook_event_name': 'UserPromptSubmit'})))
    import contextlib
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        hook.main()
    assert buf.getvalue().strip() == ''


def test_briefing_pide_con_la_sesion_del_cli(monkeypatch):
    """El server deduplica por sesión: el hook le pasa el session_id (solo
    caracteres de uuid — nada raro viaja en la URL)."""
    pedidos = []
    monkeypatch.setattr(hook, '_get', lambda ruta, t: pedidos.append(ruta) or {'texto': ''})
    monkeypatch.setenv('JARVIS_TERMINAL_ID', '4')
    monkeypatch.setattr('sys.stdin', io.StringIO(json.dumps(
        {'hook_event_name': 'UserPromptSubmit', 'session_id': 'ab-12/../x?y'})))
    hook.main()
    assert pedidos == ['/api/swarm/briefing/4?sesion=ab-12xy']


def test_la_edicion_dice_que_el_cli_tiene_hook_de_prompt(monkeypatch):
    """Claude Code / qwen ya reciben el briefing al empezar: sus ediciones
    avisan `prompt_hook` para que el server no se lo pegue de nuevo."""
    cuerpos = []
    monkeypatch.setattr(hook, '_post', lambda ruta, c, t: cuerpos.append(c) or {})
    monkeypatch.setenv('JARVIS_TERMINAL_ID', '4')
    monkeypatch.setattr('sys.stdin', io.StringIO(json.dumps(EDIT)))
    hook.main()
    assert cuerpos[0]['prompt_hook'] is True


def test_tid_por_variable_o_por_la_sesion_tmux(monkeypatch):
    import subprocess as sp
    monkeypatch.setenv('JARVIS_TERMINAL_ID', '12')
    assert hook.tid_de_jarvis() == '12'
    monkeypatch.delenv('JARVIS_TERMINAL_ID')
    monkeypatch.delenv('TMUX', raising=False)
    monkeypatch.setattr(sp, 'run', lambda *a, **k: (_ for _ in ()).throw(AssertionError('sin tmux no forkea')))
    assert hook.tid_de_jarvis() is None
    monkeypatch.setenv('TMUX', '/tmp/tmux-0/default,1,0')
    monkeypatch.setenv('TMUX_PANE', '%3')

    class _R:
        stdout = 'jarvis_41\n'
    vistos = []
    monkeypatch.setattr(sp, 'run', lambda argv, **k: vistos.append(argv) or _R())
    assert hook.tid_de_jarvis() == '41'
    assert vistos[0][:5] == ['tmux', 'display-message', '-p', '-t', '%3']
    _R.stdout = 'mi-sesion\n'
    assert hook.tid_de_jarvis() is None, 'un tmux que no es de Jarvis'


def test_antigravity_fuera_de_jarvis_igual_recibe_allow(tmp_path):
    """Su hook BLOQUEA el loop del agente sin JSON en stdout: fuera de Jarvis
    también contesta allow (antes no imprimía nada)."""
    env = {k: v for k, v in os.environ.items() if k not in ('JARVIS_TERMINAL_ID', 'TMUX')}
    r = subprocess.run([sys.executable, RUTA], capture_output=True, timeout=20, env=env,
                       input=json.dumps({'toolCall': {'name': 'write_to_file', 'args': {}}}).encode())
    assert r.returncode == 0 and json.loads(r.stdout)['decision'] == 'allow'


def test_formato_de_contexto_emite_las_dos_formas(capsys):
    """El aviso viaja en las dos formas conocidas del contrato: si el CLI
    renombra una, la otra sigue llegando (la lección del parser muerto)."""
    hook._contexto('ojo con esto')
    out = json.loads(capsys.readouterr().out)
    assert out['additionalContext'] == 'ojo con esto'
    assert out['hookSpecificOutput']['additionalContext'] == 'ojo con esto'


if __name__ == '__main__':
    import pytest
    sys.exit(pytest.main([__file__, '-q']))


def test_stop_avisa_el_fin_y_no_imprime_nada(monkeypatch, capsys):
    """Stop = el agente terminó de responder: POST /api/swarm/fin y silencio
    (un hook Stop que imprime puede mantener al agente en marcha)."""
    llamadas = []
    monkeypatch.setenv('JARVIS_TERMINAL_ID', '12')
    monkeypatch.setattr(hook, '_post', lambda ruta, cuerpo, t: llamadas.append((ruta, cuerpo)))
    monkeypatch.setattr(sys, 'stdin', io.StringIO(json.dumps({'hook_event_name': 'Stop'})))
    hook.main()
    assert llamadas == [('/api/swarm/fin', {'terminal_id': 12})]
    assert capsys.readouterr().out == ''


@pytest.mark.parametrize('evento', ['Stop', 'UserPromptSubmit'])
def test_un_claude_p_del_agente_no_es_el_turno_de_la_terminal(monkeypatch, evento):
    """`claude -p` in the agent's Bash fires the same hooks with the pane's marks: its end is
    not the end of the terminal's turn, and it gets no briefing."""
    llamadas = []
    monkeypatch.setenv('JARVIS_TERMINAL_ID', '12')
    monkeypatch.setenv('CLAUDE_CODE_ENTRYPOINT', 'sdk-cli')
    monkeypatch.setattr(hook, '_post', lambda *a: llamadas.append(a))
    monkeypatch.setattr(hook, '_get', lambda *a: llamadas.append(a))
    monkeypatch.setattr(sys, 'stdin', io.StringIO(json.dumps({'hook_event_name': evento, 'session_id': 'x'})))
    hook.main()
    assert llamadas == []


@pytest.mark.parametrize('entrada, esperado', [('cli', [('/api/terminals/12/session-uuid', 's1')]), ('sdk-cli', [])])
def test_la_conversacion_de_la_terminal_no_es_la_de_un_claude_p(monkeypatch, entrada, esperado):
    """Saving it would make the terminal come back with the script's conversation."""
    import urllib.request
    from urllib.parse import urlsplit
    import jarvis_claude_hook as sesion
    llamadas = []
    monkeypatch.setenv('JARVIS_TERMINAL_ID', '12')
    monkeypatch.setenv('CLAUDE_CODE_ENTRYPOINT', entrada)
    monkeypatch.setattr(urllib.request, 'urlopen', lambda r, timeout: llamadas.append(
        (urlsplit(r.full_url).path, json.loads(r.data)['session_uuid'])) or io.BytesIO())
    monkeypatch.setattr(sys, 'stdin', io.StringIO(json.dumps({'session_id': 's1'})))
    sesion.main()
    assert llamadas == esperado


def test_stop_con_server_caido_no_rompe(monkeypatch, capsys):
    monkeypatch.setenv('JARVIS_TERMINAL_ID', '12')
    def _boom(*a, **k): raise OSError('caído')
    monkeypatch.setattr(hook, '_post', _boom)
    monkeypatch.setattr(sys, 'stdin', io.StringIO(json.dumps({'hook_event_name': 'Stop'})))
    hook.main()
    assert capsys.readouterr().out == ''


# ─── Guardia de git destructivo (PreToolUse Bash) ─────────────────────────────
# En un árbol que comparten varios agentes, `git stash`, `reset --hard`,
# `clean -f`, `checkout -- .`, `add -A` o `commit -a` se llevan (o barren) el
# trabajo SIN commitear de TODOS. El hook los frena antes de que corran, con un
# motivo que le dice al agente qué hacer en su lugar. Es local: no llama al server.

PELIGROSOS = [
    'git stash',
    'git stash push -m wip',
    'git stash -u',
    'cd sub && git stash pop',
    'git reset --hard',
    'git reset --hard HEAD~1',
    'git -C otra reset --hard origin/main',
    'git clean -fd',
    'git clean -xdf',
    'git clean --force',
    'git checkout -- .',
    'git checkout .',
    'git checkout -f main',
    'git checkout HEAD -- src/app.py',
    'git restore .',
    'git restore src/app.py',
    'git switch --discard-changes main',
    'git add -A',
    'git add --all',
    'git add .',
    'git add -u',
    'git commit -am "fix: algo"',
    'git commit -a -m x',
    'git commit --all -m x',
    'npm test && git add -A && git commit -m x',
    'FOO=1 git stash',
    'sudo git reset --hard',
    # Moving the branch moves the files of everybody.
    'git checkout -b feature/x',
    'git checkout develop',
    'git checkout HEAD~1',
    'git switch main',
    'git switch -c otra',
    'git switch -',
    'git rebase main',
    'git fetch && git rebase origin/main',
    'git pull --rebase',
    'git pull -r origin main',
    'git pull --rebase=merges',
    '(cd src && git stash)',
    'git commit -m "it\'s fine" && git stash',
]

SEGUROS = [
    'git status',
    'git diff',
    'git log --oneline -5',
    'git stash list',
    'git stash show -p',
    'git add src/app.py tests/test_app.py',
    'git commit -m "feat: add login"',
    'git commit -m "a b c" -- src/app.py',
    'git commit -ma',                       # -m con mensaje "a": no es -a
    'git commit --amend --no-edit',
    'git restore --staged src/app.py',
    'git reset HEAD src/app.py',
    'git reset --soft HEAD~1',
    'git clean -n',
    'echo "git reset --hard"',             # texto, no comando
    'grep -r "git stash" docs/',
    'ls -la',
    '.jarvis/jv commit -m "fix: x"',
    'git branch otra',
    'git pull --ff-only',
    'git pull --rebase=false',
    'git rebase --abort',
    'git merge origin/main',
    # A message or a file being written is text, not a command.
    'git commit -m "docs; git rebase main explained" -- a.md',
    "cat > notas.md <<'EOF'\ngit stash\ngit add -A\nEOF",
    'printf "a\ngit checkout main\n" > x',
]


@pytest.mark.parametrize('cmd', PELIGROSOS)
def test_git_que_afecta_a_todos_se_ve(cmd, tmp_path):
    (tmp_path / 'src').mkdir()
    (tmp_path / 'src' / 'app.py').write_text('x')
    assert hook.motivos_git(cmd, str(tmp_path)), cmd


@pytest.mark.parametrize('cmd', SEGUROS)
def test_git_normal_pasa(cmd, tmp_path):
    (tmp_path / 'src').mkdir()
    (tmp_path / 'src' / 'app.py').write_text('x')
    assert hook.motivos_git(cmd, str(tmp_path)) == [], cmd


@pytest.fixture
def proyecto(tmp_path, monkeypatch):
    """A repo and what Jarvis answers about who else is in it."""
    subprocess.run(['git', 'init', '-q', str(tmp_path / 'p')], check=True)
    (tmp_path / 'p' / 'src').mkdir()
    d = {'otros': ['Tests'], 'ruta': str(tmp_path / 'p')}
    monkeypatch.setattr(hook, '_http_get', lambda puerto, ruta, timeout: d)
    return d


def test_solo_en_el_proyecto_nada_se_frena(proyecto):
    proyecto['otros'] = []
    for cmd in PELIGROSOS:
        assert hook.frenar_git(cmd, proyecto['ruta'], '1') is None, cmd


def test_con_otros_agentes_el_motivo_dice_por_que_y_que_hacer(proyecto):
    p = proyecto['ruta']
    for cmd, haz in (('git add -A', '`.jarvis/jv commit -m "…"`'), ('git switch otra', 'Stay on this branch'),
                     ('git pull --rebase', '`git pull --ff-only`'), ('git stash', 'git show HEAD:<path>')):
        m = hook.frenar_git(cmd, p, '1')
        assert m.startswith('Other agents are editing files in this same folder: ') and haz in m, m
    assert '`../.jarvis/jv commit' in hook.frenar_git('git add .', os.path.join(p, 'src'), '1'), 'runnable from there'


def test_otro_repositorio_no_es_de_nadie_mas(proyecto, tmp_path):
    """A test clone in /tmp or a worktree of its own: nobody else works there."""
    p = proyecto['ruta']
    subprocess.run(['git', 'init', '-q', str(tmp_path / 'demo')], check=True)
    assert hook.frenar_git(f'cd {tmp_path}/demo && git checkout -b x', p, '1') is None
    assert hook.frenar_git(f'git -C {tmp_path}/demo stash', p, '1') is None
    assert hook.frenar_git(f'mkdir -p {tmp_path}/nuevo && cd {tmp_path}/nuevo && git init && git add -A', p, '1') is None
    assert hook.frenar_git(f'cd {tmp_path}/demo && git stash; cd {p}/src && git stash', p, '1')


def test_con_el_server_caido_mira_live_md(tmp_path, monkeypatch):
    def caido(*a):
        raise OSError
    monkeypatch.setattr(hook, '_http_get', caido)
    subprocess.run(['git', 'init', '-q', str(tmp_path)], check=True)
    (tmp_path / '.jarvis').mkdir()
    (tmp_path / 'src').mkdir()
    live = tmp_path / '.jarvis' / 'LIVE.md'
    live.write_text('## Uno (claude, terminal 1) — 🟢 trabajando\n\n## Consola (manual, terminal 3) — ⚪ quieta\n'
                    '\n## Dos (codex, terminal 2) — 💀 caído (su CLI se cerró)\n', encoding='utf-8')
    assert hook.frenar_git('git stash', str(tmp_path / 'src'), '1') is None
    live.write_text(live.read_text(encoding='utf-8').replace('💀 caído (su CLI se cerró)', '⚪ quieta'), encoding='utf-8')
    assert hook.frenar_git('git stash', str(tmp_path / 'src'), '1')


def test_hook_bash_deniega(tmp_path):
    (tmp_path / '.jarvis').mkdir()
    (tmp_path / '.jarvis' / 'LIVE.md').write_text('## Dos (codex, terminal 2) — ⚪ quieta\n', encoding='utf-8')
    payload = {'hook_event_name': 'PreToolUse', 'tool_name': 'Bash', 'cwd': str(tmp_path),
               'tool_input': {'command': 'git reset --hard'}}
    r = _correr(payload, {'JARVIS_TERMINAL_ID': '1', 'JARVIS_PORT': '59999', '_data': str(tmp_path)})
    assert json.loads(r.stdout)['hookSpecificOutput']['permissionDecision'] == 'deny'


def test_hook_bash_normal_no_dice_nada_ni_llama_al_server(tmp_path):
    payload = {'hook_event_name': 'PreToolUse', 'tool_name': 'Bash', 'cwd': str(tmp_path),
               'tool_input': {'command': 'git status && npm test'}}
    r = _correr(payload, {'JARVIS_TERMINAL_ID': '1', 'JARVIS_PORT': '59999', '_data': str(tmp_path)})
    assert r.returncode == 0 and r.stdout == b''
    assert not (tmp_path / hook.CAIDO_NOMBRE).exists()


def test_guardia_apagable(tmp_path):
    (tmp_path / '.jarvis').mkdir()
    (tmp_path / '.jarvis' / 'LIVE.md').write_text('## Dos (codex, terminal 2) — ⚪ quieta\n', encoding='utf-8')
    payload = {'hook_event_name': 'PreToolUse', 'tool_name': 'Bash', 'cwd': str(tmp_path),
               'tool_input': {'command': 'git stash'}}
    r = _correr(payload, {'JARVIS_TERMINAL_ID': '1', 'JARVIS_GIT_GUARD': 'off', '_data': str(tmp_path)})
    assert r.stdout == b''
