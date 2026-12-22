#!/usr/bin/env python3
# SWARM PROVENANCE hook (PreToolUse + PostToolUse) for Claude Code.
#
# WHY
# ---
# Jarvis inferred which file each agent touched by parsing the tmux pane looking
# for `● Update(file)`. Claude Code 2.1.x stopped printing that: it collapses
# tool-calls into a summary that doesn't even name the file. Measured: 4.8 MB of
# log from two agents → ZERO operations detected, and with that, file ownership,
# the commit guard and the conflict alerts died silently.
#
# This hook reads the data from the tool CONTRACT (documented and stable)
# instead of the screen (a presentation surface that changes every week).
#
# TWO EVENTS, TWO RESPONSIBILITIES
# --------------------------------
#   PostToolUse  → POST /api/swarm/op    : records the edit ALREADY made.
#   PreToolUse   → POST /api/swarm/check : asks BEFORE writing; if Jarvis
#                  answers no, the tool is DENIED with the reason.
#
# DOCTRINE: absolute best-effort. Outside a Jarvis pane (claude outside
# Jarvis), without server, with timeout or with any exception → NO-OP that lets
# it through. A hook must never stop an agent because of a problem of its own:
# the server may be restarting right when the agent writes.
#
# It installs itself (plotspace/core/hooks_cli.py, idempotent, at server boot)
# in the user's GLOBAL CLI settings, behind a pure-shell guard
# (`[ -z "$JARVIS_TERMINAL_ID$TMUX" ] || …`): outside Jarvis python never starts.
import json
import os
import re
import shlex
import sys

TIMEOUT_POST_S = 1.0     # record: if it takes long, not worth waiting
TIMEOUT_CHECK_S = 1.5    # block: worth waiting a bit longer, but not much
TIMEOUT_BRIEF_S = 1.5    # briefing: runs once per task, not per edit

# Circuit breaker: on WSL, connecting to a closed port is NOT rejected — it's
# dropped, and the attempt eats the whole timeout. Without this, with Jarvis
# down EVERY edit of EVERY agent would pay ~1s of nothing. Measured: 2.165s per
# edit with the server down vs 50ms when the hook skips itself.
CAIDO_NOMBRE = ".hook-swarm-caido"
CAIDO_S = 60             # after a failure, don't retry for a minute


def _dir_datos():
    return os.environ.get("JARVIS_DATA_DIR") or os.path.join(
        os.path.expanduser("~"), "jarvis", "data")


def _corta_corriente_abierto(data_dir):
    """True if there was a failure recently → skip without touching the network."""
    try:
        import time
        return (time.time() - os.path.getmtime(
            os.path.join(data_dir, CAIDO_NOMBRE))) < CAIDO_S
    except OSError:
        return False


def _marcar_caido(data_dir, caido=True):
    p = os.path.join(data_dir, CAIDO_NOMBRE)
    try:
        if caido:
            with open(p, "w") as f:
                f.write("")
        elif os.path.exists(p):
            os.unlink(p)
    except OSError:
        pass


def _anfitriones():
    """Which addresses to try, in order.

    `127.0.0.1` first: it's the normal case (agent and engine on the same
    machine) and the only one that existed until now.

    The second case appears with the port to Windows: an agent running INSIDE
    a WSL distro and the engine on the Windows side. There `127.0.0.1` is the
    distro, not the host — and without this fallback the hook fails silently on
    every write, leaving the swarm without provenance precisely on WSL-profile
    terminals. With `networkingMode=mirrored` the first one is enough; without
    it, the host IP is the one WSL leaves as nameserver in /etc/resolv.conf.

    It can be set by hand with JARVIS_HOST, which wins over everything else.
    """
    fijo = (os.environ.get("JARVIS_HOST") or "").strip()
    if fijo:
        return [fijo]
    hosts = ["127.0.0.1"]
    try:
        # It only makes sense to look for the host if we're inside WSL.
        with open("/proc/version") as f:
            if "microsoft" not in f.read().lower():
                return hosts
        with open("/etc/resolv.conf") as f:
            for linea in f:
                if linea.startswith("nameserver"):
                    ip = linea.split()[1].strip()
                    if ip and ip not in hosts:
                        hosts.append(ip)
                    break
    except OSError:
        pass
    return hosts


def _conectar(puerto, timeout):
    """Socket to the engine, trying each host. None if none responds —
    the hook is absolute best-effort and NEVER stops the agent."""
    import socket
    for host in _anfitriones():
        try:
            return socket.create_connection((host, int(puerto)), timeout)
        except OSError:
            continue
    return None


def _http_crudo(puerto, ruta, cuerpo, timeout):
    """POST JSON over a bare socket. Returns the response dict.

    Why not `urllib.request`: importing it costs 82 ms (it drags in http.client →
    the whole `email` package), and this hook runs TWICE per write of EVERY
    agent. With a raw socket the import takes 7 ms. Measured, not estimated.

    `Connection: close` avoids having to parse Content-Length or chunked:
    it's read until the server closes."""
    body = json.dumps(cuerpo).encode()
    pedido = (
        f"POST {ruta} HTTP/1.1\r\n"
        f"Host: 127.0.0.1:{puerto}\r\n"
        f"Content-Type: application/json\r\n"
        f"Content-Length: {len(body)}\r\n"
        f"Connection: close\r\n\r\n"
    ).encode() + body

    s = _conectar(puerto, timeout)
    if s is None:
        return {}
    try:
        s.settimeout(timeout)
        s.sendall(pedido)
        trozos = []
        while True:
            c = s.recv(65536)
            if not c:
                break
            trozos.append(c)
    finally:
        s.close()
    datos = b"".join(trozos)
    corte = datos.find(b"\r\n\r\n")
    if corte < 0:
        raise ValueError("incomplete HTTP response")
    estado = datos[:datos.find(b"\r\n")].split()
    if len(estado) < 2 or not estado[1].startswith(b"2"):
        raise ValueError(f"HTTP {estado[1].decode() if len(estado) > 1 else '?'}")
    return json.loads(datos[corte + 4:].decode("utf-8", errors="replace") or "{}")


def _http_get(puerto, ruta, timeout):
    """GET JSON over a bare socket (same reason as _http_crudo: urllib costs
    82 ms to import and this hook runs on the agent's hot path)."""
    pedido = (
        f"GET {ruta} HTTP/1.1\r\n"
        f"Host: 127.0.0.1:{puerto}\r\n"
        f"Connection: close\r\n\r\n"
    ).encode()
    s = _conectar(puerto, timeout)
    if s is None:
        return {}
    try:
        s.settimeout(timeout)
        s.sendall(pedido)
        trozos = []
        while True:
            c = s.recv(65536)
            if not c:
                break
            trozos.append(c)
    finally:
        s.close()
    datos = b"".join(trozos)
    corte = datos.find(b"\r\n\r\n")
    if corte < 0:
        raise ValueError("incomplete HTTP response")
    estado = datos[:datos.find(b"\r\n")].split()
    if len(estado) < 2 or not estado[1].startswith(b"2"):
        raise ValueError(f"HTTP {estado[1].decode() if len(estado) > 1 else '?'}")
    return json.loads(datos[corte + 4:].decode("utf-8", errors="replace") or "{}")


def _get(ruta, timeout):
    """GET to Jarvis with the same circuit breaker as _post. None if it's open."""
    data_dir = _dir_datos()
    if _corta_corriente_abierto(data_dir):
        return None
    try:
        out = _http_get(os.environ.get("JARVIS_PORT", "3000"), ruta, timeout)
    except Exception:
        _marcar_caido(data_dir, True)
        raise
    _marcar_caido(data_dir, False)
    return out


def _post(ruta, cuerpo, timeout):
    """POST JSON to Jarvis. Returns the response dict, or None if the circuit
    breaker is open. Propagates the exception if the call fails (the caller
    decides), but marks the failure so it won't retry on every edit."""
    data_dir = _dir_datos()
    if _corta_corriente_abierto(data_dir):
        return None
    try:
        out = _http_crudo(os.environ.get("JARVIS_PORT", "3000"), ruta, cuerpo, timeout)
    except Exception:
        _marcar_caido(data_dir, True)
        raise
    _marcar_caido(data_dir, False)
    return out


def _contexto(texto, evento="PostToolUse"):
    """Injects text into the agent's context. It's emitted in BOTH known forms
    of the contract (top-level and inside hookSpecificOutput): fields the CLI
    doesn't know are ignored, so the notice survives a format change — which is
    exactly what left us blind last time.

    `evento` must be the one that fired the hook: with a crossed hookEventName
    the CLI discards the block and the text dies mute."""
    json.dump({
        "additionalContext": texto,
        "hookSpecificOutput": {"hookEventName": evento,
                               "additionalContext": texto},
    }, sys.stdout)
    sys.stdout.write("\n")


def datos_herramienta(payload):
    """(tool_name, tool_input, is_antigravity) from the payload, whatever the CLI.

    Claude/qwen/Gemini send {tool_name, tool_input}; Antigravity sends
    {toolCall: {name, args}} (protojson, camelCase). Without translating it, the
    hook would see NONE of Antigravity's edits."""
    if not isinstance(payload, dict):
        return None, None, False
    tc = payload.get("toolCall")
    if isinstance(tc, dict):
        args = tc.get("args")
        return tc.get("name"), args if isinstance(args, dict) else None, True
    ti = payload.get("tool_input")
    return payload.get("tool_name"), ti if isinstance(ti, dict) else None, False


def _permitir(texto=None):
    """Antigravity requires valid JSON on stdout or it BLOCKS the agent's loop.
    This hook is an OBSERVER: it never denies, it always lets it through.

    If there's something to tell it (briefing / collision) it travels as
    `additionalContext` next to the decision: a field Antigravity doesn't know
    it ignores, and it's the ONLY channel it has — its hook doesn't run on the
    prompt. Same defensive criterion as `_contexto`: over-emitting never broke
    anything; staying mute did."""
    salida = {"decision": "allow"}
    if texto:
        salida["additionalContext"] = str(texto)
        salida["hookSpecificOutput"] = {"hookEventName": "PreToolUse",
                                        "additionalContext": str(texto)}
    json.dump(salida, sys.stdout)
    sys.stdout.write("\n")


def _denegar(motivo):
    """PreToolUse block format (Claude / qwen): exit 0 + JSON with the
    decision. (The agent reads the reason, so it has to tell it WHAT to do.)
    Antigravity never denies — this hook is an observer and always answers
    `allow` (see _permitir)."""
    json.dump({"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": "deny",
        "permissionDecisionReason": motivo,
    }}, sys.stdout)
    sys.stdout.write("\n")


# ─── Git guard (PreToolUse on Bash) ───────────────────────────────────────────
# In a folder several agents share, these commands take away, overwrite or move
# everybody's work, not only the caller's. The command line is read here (no server
# call); only when it would be refused is Jarvis asked who else is in: an agent on
# its own is never stopped. The person's own shell is never affected (hooks only run
# on the agent's tool calls). JARVIS_GIT_GUARD=off turns it off.

_HEREDOC = re.compile(r"<<-?\s*(['\"]?)(\w+)\1([^\n]*)\n.*?\n[ \t]*\2(?=\s|$)", re.DOTALL)
_PREFIJOS = {'sudo', 'command', 'exec', 'time', 'nice', 'env', 'nohup'}
_JV = '.jarvis/jv'
_AJENO = 'Other agents are editing files in this same folder: '
_VER = 'To see how a file was, `git show HEAD:<path>`; to undo your own edit, edit the file back.'
_QUEDATE = ('Stay on this branch: the person can publish your changes as a branch or a pull request '
            'from Jarvis.')
_COMMIT = f'If you were asked to commit, `{_JV} commit -m "…"` takes only your changes.'


def _segmentos(comando):
    """The simple commands of a shell line. What is inside quotes or a heredoc (a
    commit message, a file being written) is text, not a command."""
    partes, actual, comilla, escape = [], '', '', False
    for ch in _HEREDOC.sub(r'\3', comando or ''):
        if escape:
            escape = False
        elif ch == '\\' and comilla != "'":
            escape = True
        elif comilla:
            comilla = '' if ch == comilla else comilla
        elif ch in '"\'':
            comilla = ch
        elif ch in ';&|\n':
            partes.append(actual)
            actual = ''
            continue
        actual += ch
    return partes + [actual]


def _tokens(segmento):
    try:
        return shlex.split(segmento)
    except ValueError:
        return segmento.split()


def _args_de_git(tokens):
    """(subcommand, args, -C dir) if the segment is a git call; else None."""
    i = 0
    while i < len(tokens) and (tokens[i] in _PREFIJOS or re.match(r'^[A-Za-z_][A-Za-z0-9_]*=', tokens[i])):
        i += 1
    if i >= len(tokens) or os.path.basename(tokens[i]) != 'git':
        return None
    i += 1
    dir_c = None
    while i < len(tokens) and tokens[i].startswith('-'):
        if tokens[i] in ('-C', '-c') and i + 1 < len(tokens):
            if tokens[i] == '-C':
                dir_c = tokens[i + 1]
            i += 2
            continue
        i += 1
    if i >= len(tokens):
        return None
    return tokens[i], tokens[i + 1:], dir_c


def _flags_cortas(args):
    """Letters of the short-flag clusters (-fd → f, d). Stops at `m` in a
    cluster (what follows is -m's message: `-ma` is message "a", not -a)."""
    letras = set()
    for a in args:
        if a == '--':
            break
        if a.startswith('-') and not a.startswith('--') and len(a) > 1:
            for ch in a[1:]:
                if ch == 'm':
                    break
                letras.add(ch)
    return letras


def motivos_git(comando, cwd=None):
    """[(reason to refuse, folder it acts on)] of a shell line, [] if it's fine. The
    reason says what to do instead: it is all the agent reads."""
    donde, out = cwd or '.', []
    for segmento in _segmentos(comando):
        tokens = _tokens(segmento.strip().lstrip('({ ').rstrip(')} '))
        if len(tokens) > 1 and tokens[0] in ('cd', 'pushd'):
            donde = os.path.join(donde, os.path.expanduser(tokens[1]))
            continue
        partes = _args_de_git(tokens)
        if not partes:
            continue
        sub, args, dir_c = partes
        base = os.path.join(donde, dir_c) if dir_c else donde
        motivo = _motivo_de(sub, args, base)
        if motivo:
            out.append((_AJENO + motivo, base))
    return out


def _motivo_de(sub, args, base):
    largas = {a.split('=', 1)[0] for a in args if a.startswith('--')}
    cortas = _flags_cortas(args)
    posicionales = [a for a in args if not a.startswith('-')]
    if sub == 'stash' and posicionales[:1] not in (['list'], ['show']):
        return f'`git stash` would take their uncommitted work away too. Leave your changes as they are. {_VER}'
    if sub == 'reset' and largas & {'--hard', '--merge', '--keep'}:
        return f'`git reset --hard` would erase their uncommitted work too. {_VER}'
    if sub == 'clean' and ('f' in cortas or '--force' in largas) and not ('n' in cortas or '--dry-run' in largas):
        return '`git clean -f` would delete their new files too. Delete only the ones you created, by name.'
    if sub == 'checkout' and (largas & {'--force', '--ours', '--theirs'} or 'f' in cortas or '--' in args
                              or '.' in posicionales
                              or any(os.path.exists(os.path.join(base, a)) for a in posicionales)
                              and not (cortas & {'b', 'B'} or '--orphan' in largas)):
        return f'`git checkout` on files would overwrite uncommitted changes, maybe theirs. {_VER}'
    if sub == 'restore' and not ({'--staged', '-S'} & set(args) and not ({'--worktree', '-W'} & set(args))):
        return f'`git restore` would overwrite uncommitted changes, maybe theirs. {_VER}'
    if sub in ('checkout', 'switch') and (args and args != ['--help']):
        return f'`git {sub}` would change the branch under all of them. {_QUEDATE}'
    if sub == 'rebase' and not largas & {'--abort', '--continue', '--skip', '--quit', '--show-current-patch'}:
        return f'`git rebase` would rewrite the files under all of them. {_QUEDATE}'
    if sub == 'pull' and (largas & {'--rebase', '--autostash'} or 'r' in cortas) and 'false' not in _valor(args, '--rebase'):
        return ('`git pull --rebase` would rewrite the files under all of them. '
                'Use `git pull --ff-only`, or tell the person what blocks it.')
    if sub == 'add' and (largas & {'--all', '--update'} or cortas & {'A', 'u'}
                         or any(a in ('.', ':/', '*') for a in posicionales)):
        return f'this would stage their half-done work too. {_COMMIT}'
    if sub == 'commit' and ('--all' in largas or 'a' in cortas):
        return f'`git commit -a` would commit their half-done work too. {_COMMIT}'
    return None


def _valor(args, opcion):
    return next((a.split('=', 1)[1] for a in args if a.startswith(opcion + '=')), '')


def _copia_de_trabajo(carpeta):
    """Root of the working copy `carpeta` is in ('' = none). A folder the same command
    is about to create counts as the closest one that exists."""
    import subprocess
    carpeta = os.path.abspath(carpeta)
    while not os.path.isdir(carpeta) and os.path.dirname(carpeta) != carpeta:
        carpeta = os.path.dirname(carpeta)
    try:
        r = subprocess.run(['git', 'rev-parse', '--show-toplevel'], cwd=carpeta,
                           capture_output=True, text=True, timeout=2)
        return os.path.realpath(r.stdout.strip()) if r.returncode == 0 and r.stdout.strip() else ''
    except Exception:
        return ''


def _otros_en_live(carpeta, tid):
    """The same answer from `.jarvis/LIVE.md`, for the moments the server is restarting."""
    d = os.path.abspath(carpeta or '.')
    while not os.path.isfile(os.path.join(d, '.jarvis', 'LIVE.md')):
        if os.path.dirname(d) == d:
            return 0, ''
        d = os.path.dirname(d)
    try:
        with open(os.path.join(d, '.jarvis', 'LIVE.md'), encoding='utf-8') as f:
            filas = re.findall(r'^## .+ \((\S+), terminal (\d+)\)(.*)$', f.read(), re.M)
    except OSError:
        return 0, ''
    return sum(1 for tipo, otro, estado in filas
               if otro != str(tid) and tipo != 'manual' and '💀' not in estado), d


def otros_agentes(tid, cwd=None):
    """(how many other agents work in this project, its folder)."""
    try:
        r = _http_get(os.environ.get("JARVIS_PORT", "3000"), f"/api/swarm/presentes/{tid}", TIMEOUT_CHECK_S)
        return len(r["otros"]), str(r.get("ruta") or "")
    except Exception:
        return _otros_en_live(cwd, tid)


def frenar_git(comando, cwd, tid):
    """The reason to refuse this shell command in this project right now, or None."""
    vistos = motivos_git(comando, cwd)
    if not vistos:
        return None
    otros, ruta = otros_agentes(tid, cwd)
    if not otros:
        return None
    # Another repository (a clone in /tmp, a worktree of its own) is nobody else's.
    aca = _copia_de_trabajo(ruta) if ruta else ''
    motivo = next((m for m, base in vistos if not ruta or _copia_de_trabajo(base) == aca), None)
    if motivo and ruta:
        jv = os.path.join(ruta, '.jarvis', 'jv')
        corto = os.path.relpath(jv, cwd or ruta)
        motivo = motivo.replace(f'`{_JV} ', f'`{shlex.quote(min(corto, jv, key=len))} ')
    return motivo


def tid_de_jarvis():
    """The Jarvis terminal this hook runs in, or None outside Jarvis.

    Every Jarvis pane carries JARVIS_TERMINAL_ID (tmux `-e`). Fallback, only
    inside tmux: the pane's session is named `jarvis_<id>`."""
    tid = (os.environ.get("JARVIS_TERMINAL_ID") or "").strip()
    if tid:
        return tid if tid.isdigit() else None
    if not os.environ.get("TMUX"):
        return None
    import subprocess
    argv = ["tmux", "display-message", "-p"]
    if os.environ.get("TMUX_PANE"):
        argv += ["-t", os.environ["TMUX_PANE"]]
    try:
        r = subprocess.run(argv + ["#{session_name}"], capture_output=True,
                           text=True, timeout=2)
    except Exception:
        return None
    m = re.match(r"jarvis_(\d+)$", (r.stdout or "").strip())
    return m.group(1) if m else None


def sesion_de_script():
    """Is this a `claude -p` that the agent of the terminal ran? It inherits the pane's
    marks and fires the same hooks, but it is neither the conversation of the terminal
    nor its turn."""
    return (os.environ.get("CLAUDE_CODE_ENTRYPOINT") or "").startswith("sdk")


def main():
    tid = tid_de_jarvis()
    try:
        payload = json.load(sys.stdin)
    except Exception:
        return
    if not isinstance(payload, dict):
        return
    if not tid:
        # Outside Jarvis → no-op. Antigravity still needs its `allow` (its hook
        # blocks the agent's loop without JSON on stdout).
        if isinstance(payload.get("toolCall"), dict):
            _permitir()
        return

    tool_name, tool_input, es_agy = datos_herramienta(payload)
    cuerpo = {
        "terminal_id": tid,
        "tool_name": tool_name,
        "tool_input": tool_input,
        "cwd": payload.get("cwd"),
        "session_id": payload.get("session_id"),
        # Claude Code / qwen get the swarm briefing on UserPromptSubmit: the
        # server must not attach it to their edits too. Antigravity has no
        # prompt hook — its edits are its only channel.
        "prompt_hook": not es_agy,
    }
    evento = payload.get("hook_event_name") or ""
    if evento in ("Stop", "AfterAgent", "UserPromptSubmit") and sesion_de_script():
        return

    if es_agy:
        # Antigravity: its PostToolUse brings neither tool nor path, so the ONLY
        # moment with the path is PreToolUse → it's RECORDED there (before the
        # edit happens: that or seeing nothing). And its hook runs SYNCHRONOUSLY
        # and BLOCKS the agent's loop, so the POST is fire-and-forget (circuit
        # breaker + usual timeout) and it always answers `allow`, no matter what.
        r = None
        try:
            r = _post("/api/swarm/op", cuerpo, TIMEOUT_POST_S)
        except Exception:
            pass
        partes = ([p for p in (r.get("aviso_texto"), r.get("briefing")) if p]
                  if isinstance(r, dict) else [])
        _permitir("\n\n".join(str(p) for p in partes) if partes else None)
        return

    # BRIEFING (UserPromptSubmit): the agent starts a new task. It's handed the
    # swarm state BEFORE it thinks — who else is alive, what each one touches,
    # what territory it can't step on. It's the good channel: zero turns, zero
    # latency, and it doesn't depend on the agent remembering to ask (which is
    # precisely what it didn't do).
    # FIN (Stop): the agent just finished answering → Jarvis rings the bell NOW.
    # Fire-and-forget; never prints anything (a Stop hook that prints can keep
    # the agent going).
    if evento in ("Stop", "AfterAgent"):
        try:
            _post("/api/swarm/fin", {"terminal_id": int(tid)}, TIMEOUT_POST_S)
        except Exception:
            pass
        return

    if evento == "UserPromptSubmit":
        # The session id dedupes: the same briefing is not injected twice in
        # one CLI session (only uuid-ish characters travel in the URL).
        sesion = re.sub(r"[^A-Za-z0-9_-]", "", str(payload.get("session_id") or ""))[:80]
        try:
            r = _get(f"/api/swarm/briefing/{tid}" + (f"?sesion={sesion}" if sesion else ""),
                     TIMEOUT_BRIEF_S)
        except Exception:
            return                  # server down → the agent starts without briefing
        texto = (r or {}).get("texto") if isinstance(r, dict) else None
        if texto:
            _contexto(str(texto), evento="UserPromptSubmit")
        return

    if evento == "PreToolUse" and tool_name == "Bash":
        # Never a server round-trip on every shell command: see frenar_git.
        if (os.environ.get("JARVIS_GIT_GUARD") or "").lower() != "off":
            cmd = (tool_input or {}).get("command") if isinstance(tool_input, dict) else None
            motivo = frenar_git(cmd or "", payload.get("cwd"), tid)
            if motivo:
                _denegar(motivo)
        return

    if evento == "PreToolUse":
        try:
            r = _post("/api/swarm/check", cuerpo, TIMEOUT_CHECK_S)
        except Exception:
            return                  # server down/slow → let it pass
        if isinstance(r, dict) and r.get("permitir") is False and r.get("motivo"):
            _denegar(str(r["motivo"]))
        return

    # PostToolUse (and any other event hooked here): record.
    try:
        r = _post("/api/swarm/op", cuerpo, TIMEOUT_POST_S)
    except Exception:
        return                      # this edit's provenance is lost; the
                                    # agent doesn't find out and keeps working

    if not isinstance(r, dict):
        return

    # What's injected into the agent, attached to its tool result:
    #   1. SURFACE COLLISION: it deleted something another one uses. Before, this
    #      was discovered by chance (or by breaking) and cost a saga of messages.
    #   2. Piggyback BRIEFING: only for CLIs WITHOUT a prompt hook (Antigravity,
    #      opencode) — this hook says `prompt_hook` so the server leaves it out
    #      for Claude Code / qwen. Kept here for older servers.
    partes = [p for p in (r.get("aviso_texto"), r.get("briefing")) if p]
    if partes:
        _contexto("\n\n".join(str(p) for p in partes))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        pass                        # never propagate: exit 0 = "no decision"
