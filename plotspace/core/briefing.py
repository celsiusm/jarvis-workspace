# plotspace/core/briefing.py
"""Briefing del enjambre — que saber del otro no dependa de que el agente pregunte.

EL AGUJERO QUE TAPA
-------------------
`jv estado` tiene el dato fresco y completo, pero es PULL: el agente tiene que
acordarse de correrlo. No se acuerda. Y la única entrega GARANTIZADA de contexto
que existía (`mailbox.bloque_pendientes_para_tarea`) solo corre cuando Jarvis
entrega una tarea — pero el trabajo real de este repo pasa en terminales directas, donde el usuario
pega la tarea a mano. En ese camino no había ningún momento en el que el sistema
garantizara que el agente sabe con quién está compartiendo el árbol.

Resultado medido: los agentes se enteraban del otro CHOCÁNDOSE, y después
gastaban una saga de mensajes en repararlo (73% del tráfico del mailbox habla de
commits/índice; 24% es "tu trabajo sigue sin commitear, agarralo vos").

EL DISEÑO
---------
El briefing se ARMA acá (server, con el estado vivo) y se ENTREGA sin iniciativa
del agente. Dos canales, por orden de calidad:

  1. `UserPromptSubmit` — el CLI le pasa el briefing ANTES de que el agente
     piense. Cero turnos, cero latencia. Es el bueno (Claude Code, qwen). Solo
     viaja si CAMBIÓ para esa sesión del CLI: repetir lo idéntico en cada
     prompt (hasta en un «sí» o un digest del mailbox) era contexto pagado
     muchas veces por nada.
  2. Piggyback en el resultado de una edición (`/swarm/op`) — SOLO para los
     CLIs sin hook de prompt (Antigravity, opencode): a los que tienen el canal
     bueno se les re-inyectaba a mitad de tarea en cada cambio del enjambre.

DOS REGLAS QUE NO SE NEGOCIAN
-----------------------------
  · **Si no hay nada que decir, no se dice nada.** Un agente solo en el proyecto
    y sin mensajes recibe '' — string vacío, cero tokens. Un briefing vacío
    repetido en cada prompt entrena al agente a saltear el bloque entero, y ahí
    perdimos el canal para cuando SÍ importa.
  · **Corto.** Viaja en cada prompt: todo tiene tope (pares, archivos por par,
    territorio) y hay un test que falla si se pasa de 2000 chars.

Capa pura: no toca DB, red ni tmux. `briefing_para()` es la única impura.
"""

MAX_PARES = 8               # más que esto es un muro de texto, no un briefing
MAX_ARCHIVOS_POR_PAR = 3    # con tres ya sabés si te cruzás con él
MAX_TERRITORIO = 6
MAX_HERENCIA = 3            # muertos distintos
MAX_ARCHIVOS_HERENCIA = 4

MARCA = '[Enjambre]'

_ESTADO_MARCA = {
    'trabajando': '🟢 trabajando',
    'caido':      '💀 caído (su CLI se cerró)',
}
_ESTADO_DEFAULT = '⚪ libre'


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


def armar_briefing(estado) -> str:
    """Texto del briefing a partir del estado de `swarm_cli.estado()`.

    '' cuando no hay nada que decir — que es el caso más común (un agente solo)
    y tiene que costar cero. Puro y defensivo: cualquier basura devuelve str."""
    e = _dic(estado)
    pares = [p for p in _lista(e.get('pares')) if isinstance(p, dict)]
    otros = _dic(e.get('otros'))
    herencia = [h for h in _lista(e.get('herencia')) if isinstance(h, dict)]
    try:
        sin_leer = int(e.get('mensajes_sin_leer') or 0)
    except (TypeError, ValueError):
        sin_leer = 0

    # Nada que decir: ni pares, ni mensajes, ni herencia de un muerto.
    if not pares and not sin_leer and not herencia:
        return ''

    yo = _texto(e.get('yo')) or 'vos'
    out = []

    if pares:
        visibles, resto = _recorte(pares, MAX_PARES)
        cab = (f'{MARCA} Sos {yo} · {len(pares)} agente'
               f"{'s' if len(pares) != 1 else ''} más en este proyecto:")
        out.append(cab)
        for p in visibles:
            nombre = _texto(p.get('nombre')) or '?'
            tipo = _texto(p.get('tipo_ia')) or 'manual'
            marca = _ESTADO_MARCA.get(_texto(p.get('estado')), _ESTADO_DEFAULT)
            linea = f'  · {nombre} ({tipo}) {marca}'
            archivos, mas = _recorte(
                [_texto(a) for a in _lista(otros.get(nombre))],
                MAX_ARCHIVOS_POR_PAR)
            if archivos:
                linea += ' — toca ' + ', '.join(archivos)
                if mas:
                    linea += f' (+{mas})'
            out.append(linea)
        if resto:
            out.append(f'  (+{resto} más)')
    else:
        out.append(f'{MARCA} Sos {yo}.')

    # Territorio ajeno: lo ÚNICO que el guard te va a frenar de verdad.
    terr = []
    for t in _lista(e.get('territorio_ajeno')):
        if isinstance(t, (list, tuple)) and len(t) >= 2:
            terr.append((_texto(t[0]), _texto(t[1])))
    if terr:
        visibles, mas = _recorte(terr, MAX_TERRITORIO)
        cuerpo = ', '.join(f'{pat} ({nom})' for nom, pat in visibles)
        out.append(f'No borres ni renombres territorio ajeno: {cuerpo}'
                   + (f' (+{mas})' if mas else ''))

    # Herencia: trabajo sin commitear de un agente que ya no está. Es lo que
    # antes quedaba huérfano en el árbol para siempre (o se lo llevaba el
    # próximo commit ajeno sin que nadie se enterara).
    for h in _recorte(herencia, MAX_HERENCIA)[0]:
        nombre = _texto(h.get('nombre')) or 'un agente que ya no está'
        archivos, mas = _recorte([_texto(a) for a in _lista(h.get('archivos'))],
                                 MAX_ARCHIVOS_HERENCIA)
        detalle = ', '.join(archivos) + (f' (+{mas})' if mas else '')
        out.append(f'⚠ Herencia: {nombre} se fue dejando sin commitear '
                   f'{detalle} — si tocás alguno, commitealo vos.')

    if sin_leer:
        out.append(f'📬 {sin_leer} mensaje{"s" if sin_leer != 1 else ""} sin leer '
                   f'→ .jarvis/jv inbox')

    if _dic(e.get('salud_provenance')).get('muda'):
        out.append('⚠ El tracking de ediciones no registró NADA todavía: si ya '
                   'hubo escrituras, nadie está protegido (avisale al usuario).')

    if pares:
        out.append('Commit only your work: .jarvis/jv commit -m "..."')

    return '\n'.join(out)


_MUERTOS = ('caido', 'sin_sesion')


def firma(estado) -> str:
    """Firma estable del estado, para no repetir un briefing IDÉNTICO.

    Incluye lo que cambia la DECISIÓN del agente: quién está (y si se cayó),
    qué territorio ajeno hay, qué herencia quedó y cuántos mensajes esperan.
    NO el trabajando/quieto de cada par: cambia cada vez que alguien empieza o
    termina un turno (15-30 veces por hora en un enjambre de 4) y no le cambia
    nada a nadie — re-inyectaba el briefing entero por eso."""
    e = _dic(estado)
    partes = []
    for p in _lista(e.get('pares')):
        if isinstance(p, dict):
            caido = _texto(p.get('estado')) in _MUERTOS
            partes.append(f"{_texto(p.get('nombre'))}:{'caido' if caido else 'vivo'}")
    for t in _lista(e.get('territorio_ajeno')):
        if isinstance(t, (list, tuple)) and len(t) >= 2:
            partes.append(f'T{_texto(t[0])}/{_texto(t[1])}')
    for h in _lista(e.get('herencia')):
        if isinstance(h, dict):
            partes.append(f"H{_texto(h.get('nombre'))}:"
                          f"{len(_lista(h.get('archivos')))}")
    partes.append(f"M{_texto(e.get('mensajes_sin_leer')) or '0'}")
    return '|'.join(sorted(partes))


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
