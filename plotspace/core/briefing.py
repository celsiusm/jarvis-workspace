# plotspace/core/briefing.py
"""What an agent has to know about the others before it starts, without asking.

`jv status` has it all, but an agent has to remember to run it. This travels alone:

  1. `UserPromptSubmit`: the CLI hands it over before the agent thinks (Claude Code,
     Qwen). Only when it CHANGED for that session of the CLI.
  2. Attached to the result of an edit (`/swarm/op`), for the CLIs without a prompt
     hook (Antigravity, OpenCode).

Two rules:
  · Nothing to say, nothing said: an agent alone in the project gets '' (zero tokens).
  · Short: everything has a cap, and a test fails above 2000 characters.

Pure layer: no DB, network or tmux. `briefing_para()` is the only impure one.
"""

MAX_PARES = 8               # more is a wall of text
MAX_ARCHIVOS_POR_PAR = 3    # enough to know whether you will meet
MAX_TERRITORIO = 6

MARCA = '[Jarvis]'
_MUERTOS = ('caido', 'sin_sesion')


def _texto(v) -> str:
    """Cualquier cosa → str limpio. El briefing NUNCA puede romper un prompt por
    un dato raro, así que todo lo que entra pasa por acá."""
    if v is None:
        return ''
    return ' '.join(str(v).split())


def _lista(v) -> list:
    return list(v) if isinstance(v, (list, tuple, set)) else []


def _dic(v) -> dict:
    return v if isinstance(v, dict) else {}


def _recorte(items, tope) -> tuple:
    """(primeros `tope`, cuántos quedaron afuera)."""
    items = list(items)
    return items[:tope], max(0, len(items) - tope)


def _vivos(e) -> list:
    return [p for p in _lista(e.get('pares'))
            if isinstance(p, dict) and _texto(p.get('estado')) not in _MUERTOS]


def _sin_leer(e) -> int:
    try:
        return int(e.get('mensajes_sin_leer') or 0)
    except (TypeError, ValueError):
        return 0


def _reservado(e) -> list:
    """[(who, what)] the others keep for themselves."""
    return [(_texto(t[0]), _texto(t[1])) for t in _lista(e.get('territorio_ajeno'))
            if isinstance(t, (list, tuple)) and len(t) >= 2]


def armar_briefing(estado) -> str:
    """The text, from `swarm_cli.estado()`. '' when nobody else is here and nothing
    arrived, the most common case. Pure and defensive: garbage still returns str."""
    e = _dic(estado)
    pares, sin_leer = _vivos(e), _sin_leer(e)
    if not pares and not sin_leer:
        return ''
    out = [f"{MARCA} You are {_texto(e.get('yo')) or 'an agent of this project'}."
           + (' Also working in this folder now:' if pares else '')]
    otros = _dic(e.get('otros'))
    visibles, resto = _recorte(pares, MAX_PARES)
    for p in visibles:
        nombre = _texto(p.get('nombre')) or '?'
        archivos, mas = _recorte([_texto(a) for a in _lista(otros.get(nombre))], MAX_ARCHIVOS_POR_PAR)
        out.append(f"  · {nombre} ({_texto(p.get('tipo_ia')) or 'manual'})"
                   + (', edited ' + ', '.join(archivos) if archivos else '') + (f' (+{mas})' if mas else ''))
    if resto:
        out.append(f'  (+{resto} more)')
    reservado, mas = _recorte(_reservado(e) if pares else [], MAX_TERRITORIO)
    if reservado:
        out.append('Kept by others, ask before touching: '
                   + ', '.join(f'`{que}` ({quien})' for quien, que in reservado) + (f' (+{mas})' if mas else ''))
    if sin_leer:
        out.append(f"{sin_leer} unread message{'s' if sin_leer != 1 else ''}: .jarvis/jv inbox")
    if pares:
        out.append('They edit the same files as you: stay on this branch, edit instead of rewriting what they '
                   'touch, and if you are asked to commit use .jarvis/jv commit -m "…" (only your changes).')
    return '\n'.join(out)


def firma(estado) -> str:
    """Moves when something that changes the agent's DECISIONS does: who is here, what
    they keep, how many messages wait. Not whether each one is working or resting: that
    flips every turn and matters to nobody."""
    e = _dic(estado)
    return '|'.join(sorted([_texto(p.get('nombre')) for p in _vivos(e)]
                           + [f'T{quien}/{que}' for quien, que in _reservado(e)] + [f'M{_sin_leer(e)}']))


# ─── Capa impura: el estado vivo + memoria de qué ya se dijo ──────────────────

_ultima_firma: dict = {}       # tid → firma del último briefing entregado por piggyback
_ultimo_ts: dict = {}          # tid → cuándo se calculó por última vez (piggyback)
_firma_prompt: dict = {}       # (tid, sesión del CLI) → (firma, monotonic) del canal de prompt

# Freno del canal de PIGGYBACK. Ese canal cuelga de `/swarm/op`, o sea que corre
# una vez por CADA edición de CADA agente, y armar el estado no es gratis:
# `git status` + `tmux list-panes` + tres barridos del libro de provenance. Con
# un agente haciendo 50 ediciones seguidas eso es puro desperdicio, porque el
# enjambre no cambia 50 veces en un minuto.
THROTTLE_PIGGYBACK_S = 20

# Canal de prompt: lo idéntico NO se repite en la misma sesión del CLI, salvo
# que haya pasado este rato (una compactación pudo habérselo llevado).
REFRESCO_PROMPT_S = 1800

# CLIs con hook de prompt (UserPromptSubmit): no reciben piggyback.
CLIS_CON_HOOK_DE_PROMPT = ('claude', 'qwen')


def briefing_para(terminal_id, solo_si_cambio=False, ahora=None, sesion=None) -> dict:
    """{texto, firma, nuevo}.

    · `solo_si_cambio=True` (piggyback): texto '' si el estado es idéntico al
      del último briefing entregado, y ni siquiera lo calcula si se calculó
      hace menos de THROTTLE_PIGGYBACK_S.
    · Canal de prompt (default): siempre recalcula, pero devuelve '' si esa
      sesión del CLI (`sesion`, el session_id del hook) ya recibió este mismo
      briefing hace menos de REFRESCO_PROMPT_S. Una sesión nueva lo recibe.

    Best-effort absoluto: si el estado no se puede armar, devuelve vacío. Este
    camino cuelga del prompt de un agente — jamás puede tirar."""
    import time as _time
    ahora = _time.monotonic() if ahora is None else ahora
    if solo_si_cambio:
        previo = _ultimo_ts.get(terminal_id)
        if previo is not None and (ahora - previo) < THROTTLE_PIGGYBACK_S:
            return {'texto': '', 'firma': '', 'nuevo': False}
        _ultimo_ts[terminal_id] = ahora
    try:
        from plotspace.core import swarm_cli
        estado = swarm_cli.estado(terminal_id)
    except Exception as ex:
        print(f'[briefing] no pude armar el estado de {terminal_id}: {ex}')
        return {'texto': '', 'firma': '', 'nuevo': False}
    if not isinstance(estado, dict) or estado.get('error'):
        return {'texto': '', 'firma': '', 'nuevo': False}

    f = firma(estado)
    texto = armar_briefing(estado)
    if solo_si_cambio:
        nuevo = _ultima_firma.get(terminal_id) != f
        if not nuevo:
            return {'texto': '', 'firma': f, 'nuevo': False}
        _ultima_firma[terminal_id] = f
        return {'texto': texto, 'firma': f, 'nuevo': True}

    clave = (terminal_id, str(sesion or ''))
    previo = _firma_prompt.get(clave)
    nuevo = previo is None or previo[0] != f or (ahora - previo[1]) >= REFRESCO_PROMPT_S
    if not nuevo:
        return {'texto': '', 'firma': f, 'nuevo': False}
    _firma_prompt[clave] = (f, ahora)
    if len(_firma_prompt) > 2048:          # sesiones viejas: no crecer sin techo
        for k in sorted(_firma_prompt, key=lambda k: _firma_prompt[k][1])[:1024]:
            _firma_prompt.pop(k, None)
    return {'texto': texto, 'firma': f, 'nuevo': True}


def olvidar_terminal(terminal_id):
    """La terminal murió: su memoria de briefing se va con ella (si el id se
    reusa, el agente nuevo merece el briefing completo)."""
    _ultima_firma.pop(terminal_id, None)
    _ultimo_ts.pop(terminal_id, None)
    for k in [k for k in _firma_prompt if k[0] == terminal_id]:
        _firma_prompt.pop(k, None)


def reset():
    """Solo para tests."""
    _ultima_firma.clear()
    _ultimo_ts.clear()
    _firma_prompt.clear()
