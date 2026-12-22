#!/usr/bin/env python3
"""jv: how the agents of a project coordinate. Run by agents, not by the person.

Each command answers one question on demand, so nobody carries the state of
everybody else in their context.

COMMANDS
--------
  jv status                         who else is working here, on what, and what arrived for you
  jv claim "<file|folder|name>"     keep something for yourself before editing it (--release gives it back)
  jv ask "<agent>" "<question>"     ask and wait for the answer
  jv msg "<agent>" "<text>"         leave a note (it does not interrupt them)
  jv inbox                          your unread messages
  jv commit -m "<message>" [path…]  commit only your changes
  jv done                           the task Jarvis gave you is finished
  jv blocked "<what is missing>"    you can't finish it
  jv help

Standard library only. If Jarvis doesn't answer, each command says so and exits with 1.
"""
import json
import os
import shlex
import sys
import time
import urllib.error
import urllib.request

TIMEOUT_S = 6
# How long `jv ask` waits. Under Claude Code's Bash tool timeout (120 s by default):
# killed mid-wait, the agent asks again and wakes the other one a second time.
ESPERA_ASK_S = 100
INTERVALO_ASK_S = 3


def _base():
    return f"http://127.0.0.1:{os.environ.get('JARVIS_PORT', '3000')}"


def _yo():
    """This command as the agent can run it from the folder it is in now."""
    jv = os.environ.get('JARVIS_JV')
    if not jv:
        return '.jarvis/jv'
    corto = os.path.relpath(os.path.abspath(jv))
    return shlex.quote(min(corto, os.path.abspath(jv), key=len))


def _tid():
    tid = os.environ.get('JARVIS_TERMINAL_ID')
    if tid:
        return tid
    # Fallback: the tmux session is named jarvis_<id>.
    import re
    import subprocess
    try:
        r = subprocess.run(['tmux', 'display-message', '-p', '#{session_name}'],
                           capture_output=True, text=True, timeout=3)
        m = re.match(r'jarvis_(\d+)', (r.stdout or '').strip())
        if m:
            return m.group(1)
    except Exception:
        pass
    return None


def _pedir(ruta, cuerpo=None, timeout=TIMEOUT_S):
    req = urllib.request.Request(
        _base() + ruta,
        data=json.dumps(cuerpo).encode() if cuerpo is not None else None,
        headers={'Content-Type': 'application/json'},
        method='POST' if cuerpo is not None else 'GET')
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8', errors='replace'))


def _fallo(msg, code=1):
    print(f'jv: {msg}')
    return code


# ─── Commands ─────────────────────────────────────────────────────────────────

def cmd_status(tid, args):
    d = _pedir(f'/api/swarm/estado/{tid}')
    if d.get('error'):
        return _fallo(d['error'])
    print(f"You are: {d['yo']}")
    pares = d.get('pares') or []
    otros = d.get('otros') or {}
    if pares:
        print(f'Also working in this folder ({len(pares)}):')
        for p in pares:
            est = p.get('estado')
            estado = ('working' if est == 'trabajando' else 'closed'
                      if est in ('caido', 'sin_sesion') else 'idle')
            linea = f"  · {p['nombre']} ({p.get('tipo_ia', 'manual')}), {estado}"
            archs = otros.get(p['nombre'])
            if archs:
                linea += ', edited ' + ', '.join(archs[:6])
            print(linea)
    else:
        print('No other agents are open in this project.')
    if d.get('mis_archivos'):
        print('Your files: ' + ', '.join(d['mis_archivos'][:12]))
    if d.get('mi_territorio'):
        print('Kept for you: ' + ', '.join(d['mi_territorio'][:10]))
    if d.get('territorio_ajeno'):
        print('Kept by others (ask before touching):')
        for nombre, patron in d['territorio_ajeno'][:8]:
            print(f'  · {patron}: {nombre}')
    for h in (d.get('herencia') or [])[:4]:
        archivos = h.get('archivos') or []
        print(f"Not committed yet, from {h.get('nombre', '?')} (closed): " + ', '.join(archivos[:6])
              + (f' (+{len(archivos) - 6})' if len(archivos) > 6 else ''))
    if d.get('mensajes_sin_leer'):
        print(f"Unread messages: {d['mensajes_sin_leer']}. Read them: {_yo()} inbox")
    return 0


def cmd_inbox(tid, args):
    d = _pedir(f'/api/swarm/inbox/{tid}')
    if d.get('error'):
        return _fallo(d['error'])
    print(d.get('texto') or 'No new messages.')
    if d.get('mensajes'):
        print(f'Answer only if needed: {_yo()} msg "<name>" "<text>"')
    return 0


def _enviar(tid, para, texto, espera=False):
    d = _pedir('/api/swarm/msg', {'terminal_id': int(tid), 'para': para,
                                  'msg': texto, 'espera': espera})
    if not d.get('ok'):
        print(f"jv: {d.get('error', 'could not send')}")
        sug = d.get('sugerencias') or []
        if sug:
            print('     Did you mean: ' + ' · '.join(sug[:6]))
        return None
    if d.get('destino_vivo') is False:
        print(f"jv: {d['para']} is closed and won't read it. What it had claimed is free now; "
              f"its uncommitted changes are listed in {_yo()} status")
        return d
    if d.get('destino_bloqueado'):
        print(f"jv: message saved, but {d['para']} can't read it yet: its terminal shows "
              "something only the person can answer.")
        return d
    print(f"jv: message delivered to {d['para']}")
    return d


def cmd_msg(tid, args):
    if len(args) < 2:
        return _fallo(f'usage: {_yo()} msg "<agent>" "<text>"')
    return 0 if _enviar(tid, args[0], ' '.join(args[1:])) else 1


def cmd_ask(tid, args):
    """Sends and WAITS for the answer: one blocking call instead of two agents
    waking each other up turn after turn."""
    if len(args) < 2:
        return _fallo(f'usage: {_yo()} ask "<agent>" "<question>"')
    para = args[0]
    # espera=True → the message goes as 'ask': it is the only case, along with
    # HANDOFF, that warrants waking the recipient even if they already closed
    # their task (otherwise this ask would always expire).
    d = _enviar(tid, para, ' '.join(args[1:]), espera=True)
    if not d:
        return 1
    # The message is already written; waiting for someone who can't answer makes no sense.
    if d.get('destino_vivo') is False:
        return 2
    if d.get('destino_bloqueado'):
        print(f'jv: not waiting for it. Go on and check later: {_yo()} inbox')
        return 2
    limite = time.time() + ESPERA_ASK_S
    print(f'jv: waiting for {para} (up to {ESPERA_ASK_S}s)…')
    # `de=`: only the messages from the one asked. Without it, one from a THIRD agent
    # that arrives during the wait would be marked as read here and never shown.
    import urllib.parse
    filtro = urllib.parse.quote(para)
    while time.time() < limite:
        time.sleep(INTERVALO_ASK_S)
        try:
            d = _pedir(f'/api/swarm/inbox/{tid}?de={filtro}')
        except Exception:
            continue
        for m in d.get('mensajes') or []:
            if para.strip().lower() in (m.get('de') or '').strip().lower():
                print(f"\n{m['de']} replied:\n{m['msg']}")
                return 0
    print(f'jv: {para} did not answer in {ESPERA_ASK_S}s. Go on with something else and '
          f'check later: {_yo()} inbox')
    return 2


def cmd_claim(tid, args):
    """Keeps a file, a folder or a name (a function, a class) for this agent. By name,
    never by line number: lines move. What is free is granted at once; what somebody
    has is reported with its owner."""
    if not args:
        return _fallo(f'usage: {_yo()} claim "<file|folder|name>" [more…]\n'
                      f'     To give it back: {_yo()} claim --release "<file|folder|name>"')
    soltar = args[0] in ('--release', '--soltar', '-s')
    patrones = args[1:] if soltar else args
    if not patrones:
        return _fallo('tell me what to release')
    d = _pedir('/api/swarm/claim', {'terminal_id': int(tid),
                                    'patrones': patrones, 'soltar': soltar})
    if not d.get('ok'):
        return _fallo(d.get('error', 'could not do it'))
    if soltar:
        print('jv: released: ' + ', '.join(d.get('soltados') or []))
        return 0
    if d.get('otorgados'):
        print('jv: yours: ' + ', '.join(d['otorgados']))
    for o in d.get('ocupados') or []:
        print(f"jv: {o['patron']} is taken by {o['de']}. Ask for it: "
              f"{_yo()} ask \"{o['de']}\" \"…\"")
    return 0 if d.get('otorgados') or not d.get('ocupados') else 2


def cmd_commit(tid, args):
    import subprocess
    aqui = os.path.dirname(os.path.abspath(__file__))
    return subprocess.run([sys.executable, os.path.join(aqui, 'commit_propio.py'),
                           *args]).returncode


def _cerrar(tid, estado, motivo=''):
    """The end of a task Jarvis gave: a FILE in the project (core/sentinel.py reads it),
    so it works with the server restarting or the network closed to the agent."""
    from commit_propio import carpeta_del_proyecto
    carpeta = os.path.join(carpeta_del_proyecto(), '.jarvis', 'signals')
    ruta = os.path.join(carpeta, f'terminal_{int(tid)}.json')
    os.makedirs(carpeta, exist_ok=True)
    with open(ruta + '.tmp', 'w', encoding='utf-8') as f:
        json.dump({'estado': estado, 'motivo': motivo}, f, ensure_ascii=False)
    os.replace(ruta + '.tmp', ruta)
    print(f'jv: noted, {estado}.')
    return 0


def cmd_done(tid, args):
    return _cerrar(tid, 'done')


def cmd_blocked(tid, args):
    motivo = ' '.join(' '.join(args).split())
    if not motivo:
        return _fallo(f'say what is missing: {_yo()} blocked "<what is missing>"')
    return _cerrar(tid, 'blocked', motivo[:1000])


def cmd_help(tid, args):
    print(__doc__.split('COMMANDS\n--------\n', 1)[-1].split('\n\n', 1)[0].replace('  jv ', f'  {_yo()} '))
    return 0


COMANDOS = {'status': cmd_status, 'inbox': cmd_inbox, 'msg': cmd_msg,
            'ask': cmd_ask, 'claim': cmd_claim, 'commit': cmd_commit,
            'done': cmd_done, 'blocked': cmd_blocked, 'help': cmd_help,
            'estado': cmd_status}           # its name in blocks written by older versions


def main(argv):
    if not argv or argv[0] in ('-h', '--help'):
        return cmd_help(None, [])
    cmd, args = argv[0], argv[1:]
    fn = COMANDOS.get(cmd)
    if not fn:
        return _fallo(f'there is no "{cmd}" command. See: {_yo()} help')
    if cmd == 'help':
        return fn(None, args)
    tid = _tid()
    if not tid:
        return _fallo('this only works in a terminal opened by Jarvis.')
    try:
        return fn(tid, args)
    except urllib.error.HTTPError as e:
        return _fallo(f'Jarvis answered with an error ({e.code}). Go on without it.')
    except Exception as e:
        return _fallo(f'Jarvis is not answering ({e}). Go on without it.')


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
