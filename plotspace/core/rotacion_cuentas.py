"""When an account hits its usage limit: switch to the next healthy one of the same CLI.

A running CLI reads the new credential on its next message, so nothing restarts. The switch
itself is `cli_accounts.usar`; here is only the decision (which line on screen means «limit»,
which account comes next, how often) and the notice. «Seguir solo» (opt-in) then writes one
«continue» line, only at an idle prompt.
"""
import asyncio
import os
import re
import time

from plotspace.core import bandeja, cli_accounts
from plotspace.core import logs as _logs
from plotspace.core.datadir import ruta_data
from plotspace.core.events import broadcaster

_ANSI_RE = re.compile(r'\x1b\[[0-9;]*[mGKHFJA-Z]')


def _estado_de(terminal_id) -> dict:
    from plotspace.core import agent_watch
    return agent_watch._estados.get(terminal_id) or {}


# ─── Decision (pure) ─────────────────────────────────────────────────────────

AUTO_ROTACION_ENV = 'AUTO_ROTACION'   # 'on' (default) / 'off'
COOLDOWN_ROTACION_S = 600       # per terminal: the message stays on screen for a long while
LIMITE_CUENTA_TTL_S = 5 * 3600  # an account that hit its limit is skipped this long (a 5 h window)
_LINEAS_LIMITE = 15             # a limit that scrolled away doesn't count: the agent went on

# Two levels, because a false positive rewrites the credential and bans a healthy account:
#   strong   what the CLIs print when they stop for THEIR limit: switches at any time;
#   generic  HTTP prose that is also in the work itself (somebody debugging 429s): only when
#            the agent isn't working, since a CLI that hit its limit stops.
_LIMITE_FUERTES = [re.compile(p, re.I) for p in (
    r'usage limit reached',
    r'reached your usage limit',
    r'approaching usage limit',
    r'hit your .{0,20}limit',                       # "you've hit your usage/plan limit"
    r'5[\s-]?hour limit',
    r'rate_limit_error',                            # error type verbatim de la API Anthropic
)]
_LIMITE_GENERICOS = [re.compile(p, re.I) for p in (
    r'rate.?limit.?(?:reached|exceeded|error|exhausted)',
    r'quota exceeded',
    r'has been exhausted',                          # "Resource has been exhausted" (quota)
    r'too many requests',
    r'try again (?:at|in)\b',                       # "...at 3pm" / "...in 25 min" (reset)
)]


def linea_limite(texto):
    """(linea, tier) de la primera línea de la COLA del pane que matchea una
    firma de límite — tier ∈ {'fuerte','generica'} — o (None, None). Las fuertes
    se buscan primero: si conviven ambas, gana la clasificación fuerte."""
    limpio = _ANSI_RE.sub('', texto or '')
    lineas = [l.strip() for l in limpio.splitlines() if l.strip()]
    cola = lineas[-_LINEAS_LIMITE:]
    for l in cola:
        if any(p.search(l) for p in _LIMITE_FUERTES):
            return l, 'fuerte'
    for l in cola:
        if any(p.search(l) for p in _LIMITE_GENERICOS):
            return l, 'generica'
    return None, None


def debe_rotar(texto, fase) -> tuple:
    """Decisión PURA de la auto-rotación: (rotar, linea, tier).
    Fuerte → rota siempre. Genérica → solo con el agente NO 'trabajando'
    (fase None = terminal sin estado todavía: no se bloquea)."""
    linea, tier = linea_limite(texto)
    if linea is None:
        return False, None, None
    if tier == 'generica' and fase == 'trabajando':
        return False, linea, tier
    return True, linea, tier


def proxima_cuenta_sana(cuentas, activa_id, excluidas=None):
    """Selección PURA de la próxima cuenta a la que rotar. Round-robin: empieza
    JUSTO DESPUÉS de la activa y devuelve el primer id que no sea la activa ni
    esté en `excluidas` (cuentas limitadas hace poco). None si no hay ninguna
    sana distinta de la activa.

    `cuentas` = lista de dicts con 'id' (orden estable, como cli_accounts.listar).
    Si la activa no está en la lista, recorre desde el principio."""
    excluidas = excluidas or set()
    ids = [c['id'] for c in cuentas]
    if activa_id in ids:
        start = ids.index(activa_id) + 1
        orden = ids[start:] + ids[:start]
    else:
        orden = ids
    for cid in orden:
        if cid == activa_id or cid in excluidas:
            continue
        return cid
    return None


_rotacion_terminal: dict = {}   # terminal_id → time.monotonic() de la última rotación
_limite_cuenta: dict = {}       # account_id → time.monotonic() en que pegó el límite

# A discarded line stays on screen for many ticks: it is logged once.
_DESCARTE_LOG_S = 300
_descarte_logueado: dict = {}   # terminal_id → monotonic del último log de descarte


def _descartar_logueable(terminal_id: int, ahora: float = None) -> bool:
    ahora = time.monotonic() if ahora is None else ahora
    t = _descarte_logueado.get(terminal_id)
    if t is not None and ahora - t < _DESCARTE_LOG_S:
        return False
    _descarte_logueado[terminal_id] = ahora
    return True


def olvidar(terminal_id: int) -> None:
    """The terminal is gone (what is known of the ACCOUNTS expires by itself)."""
    _rotacion_terminal.pop(terminal_id, None)
    _descarte_logueado.pop(terminal_id, None)


def registrar_rotacion(terminal_id: int, ts: float = None):
    """Sella el cooldown de rotación de una terminal."""
    _rotacion_terminal[terminal_id] = time.monotonic() if ts is None else ts


def cooldown_rotacion_vencido(terminal_id: int, ahora: float = None) -> bool:
    """¿Pasó COOLDOWN_ROTACION_S desde la última rotación de esta terminal?
    (True también si nunca rotó: no hay cooldown que esperar.)"""
    t = _rotacion_terminal.get(terminal_id)
    if t is None:
        return True
    ahora = time.monotonic() if ahora is None else ahora
    return ahora - t >= COOLDOWN_ROTACION_S


def registrar_limite_cuenta(account_id: int, ts: float = None):
    """Marca que una cuenta pegó su límite (para evitarla al elegir la próxima)."""
    _limite_cuenta[account_id] = time.monotonic() if ts is None else ts


def cuentas_limitadas(ahora: float = None) -> set:
    """Ids de cuentas que pegaron su límite dentro de LIMITE_CUENTA_TTL_S (las que
    NO conviene reusar todavía). Las vencidas se ignoran (vuelven a entrar)."""
    ahora = time.monotonic() if ahora is None else ahora
    return {cid for cid, t in _limite_cuenta.items()
            if ahora - t < LIMITE_CUENTA_TTL_S}


# ─── Settings and switch ─────────────────────────────────────────────────────

def _ruta_ajuste_rotacion() -> str:
    """El interruptor de ⚙→Cuentas, persistido ('on'/'off'). Gana sobre la env."""
    return ruta_data('auto-rotacion')


def rotacion_guardada():
    """True/False si el usuario eligió en ⚙→Cuentas; None si nunca eligió
    (o el archivo no se entiende) → manda la variable de entorno."""
    try:
        with open(_ruta_ajuste_rotacion(), encoding='utf-8') as f:
            valor = f.read().strip().lower()
    except OSError:
        return None
    if valor in ('on', '1', 'true'):
        return True
    if valor in ('off', '0', 'false'):
        return False
    return None


def guardar_rotacion(activa: bool) -> None:
    """Persiste el interruptor (atómico: un lector nunca ve el archivo a medias)."""
    ruta = _ruta_ajuste_rotacion()
    os.makedirs(os.path.dirname(ruta), exist_ok=True)
    tmp = ruta + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        f.write('on' if activa else 'off')
    os.replace(tmp, ruta)


def _auto_rotacion_on() -> bool:
    guardada = rotacion_guardada()
    if guardada is not None:
        return guardada
    return os.getenv(AUTO_ROTACION_ENV, 'on').lower() != 'off'


# ─── «Seguir solo» (opt-in: it spends quota) ─────────────────────────────────
# After the switch the CLI waits at its limit message until somebody writes to it. This does,
# only at its input prompt, and says why when it couldn't.

SEGUIR_ESPERA_S = 3       # deja que el CLI termine de pintar el límite
SEGUIR_VENTANA_S = 120    # cuánto espera a que el CLI vuelva a su prompt
SEGUIR_PASO_S = 2
MENSAJE_SEGUIR = ('Jarvis switched this CLI to another account because the previous one hit '
                  'its usage limit. Continue the task exactly where you left off.')
_tareas_seguir: set = set()   # referencias a las tareas en vuelo (que el GC no las corte)


def _ruta_ajuste_seguir() -> str:
    return ruta_data('auto-seguir')


def seguir_guardado() -> bool:
    """¿La persona prendió «seguir solo»? Cualquier otra cosa (sin archivo,
    archivo raro) = apagado: es opt-in."""
    try:
        with open(_ruta_ajuste_seguir(), encoding='utf-8') as f:
            return f.read().strip().lower() in ('on', '1', 'true')
    except OSError:
        return False


def guardar_seguir(activa: bool) -> None:
    ruta = _ruta_ajuste_seguir()
    os.makedirs(os.path.dirname(ruta), exist_ok=True)
    tmp = ruta + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        f.write('on' if activa else 'off')
    os.replace(tmp, ruta)


def _seguir_tras_rotar_on() -> bool:
    return _auto_rotacion_on() and seguir_guardado()


async def _enviar_texto(terminal_id: int, texto: str):
    """(entregado, motivo). Por el mismo camino que las tareas de Jarvis
    (send_to_agent: se niega si el CLI no está en su prompt) pero sin pisar la
    «tarea» de la terminal."""
    from plotspace.routers import orchestrator as orq
    ok = await orq.send_to_agent(terminal_id, texto, registrar=False)
    return ok, ('' if ok else orq._motivos_no_entrega.pop(terminal_id, ''))


async def _seguir_tras_rotar(row) -> bool:
    """Le escribe MENSAJE_SEGUIR a la terminal que pegó el límite, cuando deja de
    trabajar y no tiene un menú en pantalla. Una sola vez; si no se pudo en
    SEGUIR_VENTANA_S, WS `agente_no_siguio` con el motivo."""
    tid = row['tid']
    await asyncio.sleep(SEGUIR_ESPERA_S)
    fin = time.monotonic() + SEGUIR_VENTANA_S
    motivo = ''
    while True:
        st = _estado_de(tid)
        if st.get('fase') != 'trabajando' and not st.get('pantalla'):
            try:
                ok, motivo = await _enviar_texto(tid, MENSAJE_SEGUIR)
            except Exception as e:
                ok, motivo = False, str(e)
            if ok:
                _logs.evento('auto_seguir_enviado', terminal_id=tid)
                return True
        if time.monotonic() >= fin:
            break
        await asyncio.sleep(SEGUIR_PASO_S)
    from plotspace.core.idioma_ui import L
    pant = _estado_de(tid).get('pantalla')
    if pant:
        motivo = bandeja.motivo_bloqueo(pant, row.get('tnombre') or '') or motivo
    motivo = motivo or L('no volvió a su prompt', "it didn't get back to its prompt")
    _logs.evento('auto_seguir_no_entregado', nivel='warn', terminal_id=tid, motivo=motivo[:200])
    await broadcaster.broadcast(row['pid'], {'type': 'agente_no_siguio', 'terminal_id': tid,
                                             'motivo': motivo})
    return False


def _label_cuenta(cuentas, cid) -> str:
    """Nombre legible de una cuenta para el toast (label > email > #id)."""
    if cid is None:
        return '—'
    c = next((x for x in cuentas if x['id'] == cid), None)
    if not c:
        return f'#{cid}'
    return (c.get('label') or '').strip() or c.get('email') or f'#{cid}'


def _rotar_cuenta_sync(tipo_ia: str):
    """SÍNCRONO (corre en to_thread: toca DB + filesystem del switch de cuentas).
    Marca la cuenta activa de `tipo_ia` como limitada, elige la próxima sana y la
    activa con el switch EXISTENTE (cli_accounts.usar) — NO toca el aislamiento de
    Codex ni reinventa el flujo de cuentas. Devuelve un dict para que la capa
    async emita el WS: {'a': id, ...} si rotó, o {'sin_cuenta': True} si no había
    candidata sana."""
    cuentas = [c for c in cli_accounts.listar() if c['tipo'] == tipo_ia]
    activa = next((c for c in cuentas if c['activa']), None)
    activa_id = activa['id'] if activa else None
    if activa_id is not None:
        registrar_limite_cuenta(activa_id)        # la activa pegó el límite: evitarla un rato
    siguiente = proxima_cuenta_sana(cuentas, activa_id, cuentas_limitadas())
    if siguiente is None:
        return {'sin_cuenta': True}
    cli_accounts.usar(siguiente)                  # ← switch que YA existe; no se toca
    return {
        'de': activa_id,
        'a': siguiente,
        'de_label': _label_cuenta(cuentas, activa_id),
        'a_label': _label_cuenta(cuentas, siguiente),
    }


async def _quizas_rotar(row, texto):
    """ADITIVO al ciclo del poller: si el pane muestra una firma de límite y venció
    el cooldown de la terminal, rota a otra cuenta sana del mismo tipo_ia y avisa
    por WS. NO toca la máquina de estados ni los sonidos. El CLI abierto usa la
    cuenta nueva en su siguiente mensaje; con «seguir solo» prendido, Jarvis le
    escribe ese mensaje (_seguir_tras_rotar)."""
    if not _auto_rotacion_on():
        return
    tipo_ia = (row.get('tipo_ia') or '').strip()
    if tipo_ia not in cli_accounts.TIPOS:
        return  # 'manual'/'gemini'/etc: no hay cuentas que rotar
    tid = row['tid']
    fase = _estado_de(tid).get('fase')
    rotar, linea, tier = debe_rotar(texto, fase)
    if linea is None:
        return
    if not rotar:
        # Firma genérica con el agente trabajando = casi seguro contenido del
        # TRABAJO (no un límite real). Se audita (deduplicado: una vez por
        # terminal por ventana) para poder diagnosticar si algún día un límite
        # real quedara retenido por esta regla.
        if _descartar_logueable(tid):
            _logs.evento('auto_rotacion_descartada', nivel='warn', terminal_id=tid,
                         tipo_ia=tipo_ia, tier=tier, fase=fase, linea=linea[:200])
        return
    if not cooldown_rotacion_vencido(tid):
        return  # ya rotamos hace poco para esta terminal: no flapear
    registrar_rotacion(tid)   # sella el cooldown YA (aunque no haya candidata o falle)
    # Audit trail SIEMPRE que se decide rotar: la línea exacta que disparó, su
    # tier y la fase — sin esto, un falso positivo era indiagnosticable.
    _logs.evento('auto_rotacion_firma', terminal_id=tid, tipo_ia=tipo_ia,
                 tier=tier, fase=fase, linea=linea[:200])
    try:
        res = await asyncio.to_thread(_rotar_cuenta_sync, tipo_ia)
    except Exception as e:
        _logs.evento('auto_rotacion_error', nivel='error', terminal_id=tid,
                     tipo_ia=tipo_ia, error=str(e))
        return
    if res.get('sin_cuenta'):
        await broadcaster.broadcast(row['pid'], {
            'type': 'limite_sin_cuenta',
            'terminal_id': tid,
            'tipo_ia': tipo_ia,
        })
        _logs.evento('auto_rotacion_sin_cuenta', nivel='warn',
                     terminal_id=tid, tipo_ia=tipo_ia)
        return
    seguira = _seguir_tras_rotar_on()
    await broadcaster.broadcast(row['pid'], {
        'type': 'cuenta_rotada',
        'terminal_id': tid,
        'tipo_ia': tipo_ia,
        'de': res['de'],
        'a': res['a'],
        'de_label': res['de_label'],
        'a_label': res['a_label'],
        'seguira': seguira,
    })
    _logs.evento('auto_rotacion_rotada', terminal_id=tid, tipo_ia=tipo_ia,
                 de=res['de_label'], a=res['a_label'], seguira=seguira)
    if seguira:
        t = asyncio.create_task(_seguir_tras_rotar(row))
        _tareas_seguir.add(t)
        t.add_done_callback(_tareas_seguir.discard)
