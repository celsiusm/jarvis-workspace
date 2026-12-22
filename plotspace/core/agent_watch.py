"""What each terminal is doing, read from its screen once a second.

One state machine per terminal, for any CLI. Three kinds of evidence, best first:

  1. exact edges: the CLI's hooks (`turno_empezo`, `registrar_fin_hook`) and the sentinel file;
  2. what the CLI says of itself on screen: its «esc to interrupt» line means work, its prompt
     box back means it finished, a menu or a permission means it needs the person;
  3. the screen changing (≥4 ticks in a row = working, 4 still ones + 4 more = finished): the
     only evidence for a CLI whose status line we don't know, and for a build in a shell.

What the person types, scrolls or resizes changes the screen too and is not work.

`core/estado_terminal.py` turns the result into the mark people see. Events for the rest of
the server and for sounds: `agente_trabajando`, `agente_espera` (a question appeared; a menu
the person opened doesn't count), `agente_termino`.
"""

import asyncio
import os
import re
import time

from plotspace.core import atencion, cierre, estado_terminal, liveness, pane_capture, rotacion_cuentas
from plotspace.core.database import get_db, sin_servicios
from plotspace.core.events import broadcaster

INTERVALO_S = 1
# Under INTERVALO_S on purpose: this compares one tick with the next, so a cached capture as old
# as a tick would hide every other change. The 2 s pollers reuse this one's.
TTL_CAPTURA_PROPIA = 0.9
POLLS_PARA_TRABAJANDO = 4
POLLS_PARA_QUIETO = 4
CONFIRMACION_FIN_S = 4      # still for this long after that: an agent that commits and goes on didn't finish
SUPRESION_S = 10            # a TASK_* closing already made its sound
SUPRESION_FRENO_S = 15      # nor is it news that it ended when the person stopped it
SUPRESION_HOOK_S = 40       # the Stop hook too, and the quiet screen notices up to ~16 s later
GRACIA_ARRANQUE_S = 60      # a CLI starts in bursts (banner, quiet, last burst): not a finished task
TECLEO_GRACIA_S = 1.6       # what changes this soon after a key is the person's, not the CLI's
COMANDO_PROPIO_S = 4        # a menu this soon after sending «/algo» is the one the person opened
SENAL_VIEJA = 30            # ticks with the same screen: an «esc to interrupt» there is only text
TURNO_EXACTO_S = 5          # how long the start of a turn counts by itself, before the screen shows it
SIN_CLI_S = 20              # a CLI that hasn't opened by now isn't going to
RECIEN_TECLEADO_S = 5
RESIZE_GRACIA_S = 3.0

_ANSI_RE = re.compile(r'\x1b\[[0-9;]*[mGKHFJA-Z]')
_RATON_RE = re.compile(r'\x1b\[(?:<[\d;]+[Mm]|M...|[IO])', re.S)
_PEGADO_RE = re.compile(r'\x1b\[200~.*?(?:\x1b\[201~|$)', re.S)

_estados: dict = {}         # tid → state of the machine
_fin_pendiente: dict = {}   # tid → (since, screen): a «finished» being confirmed
_ultimo_resize: dict = {}
_ultimo_keyword: dict = {}
_ultimo_hook: dict = {}
_turno: dict = {}           # tid → when the current turn started, if somebody told us
_tecleo: dict = {}          # tid → {'ts', 'linea', 'comando'}
_frenada: dict = {}         # tid → when the person stopped what it was doing
_reabierta: dict = {}       # tid → when its CLI was asked to open again
_servidor: dict = {}        # tid → the tmux server its screen was last read from


def _ahora() -> float:
    return time.monotonic()


def reiniciar() -> None:
    for d in (_estados, _fin_pendiente, _ultimo_resize, _ultimo_keyword, _ultimo_hook, _turno, _tecleo,
              _frenada, _reabierta, _servidor):
        d.clear()


# ─── Pure logic ───────────────────────────────────────────────────────────────

# In an AI terminal a screen that keeps changing is the agent. In a shell it isn't: a dev server
# logs every request.
TIPOS_SHELL = frozenset({'shell', 'manual', 'bash', 'zsh', ''})
_SHELLS = frozenset({'bash', 'sh', 'zsh', 'fish', 'dash', 'ash'})
_OBSERVADORES = frozenset({'tail', 'less', 'more', 'watch', 'top', 'htop', 'btop',
                           'journalctl', 'man', 'multitail', 'lnav'})
# The CLIs somebody can open by hand in a shell: from then on it is an AI terminal.
_PROGRAMAS_IA = frozenset({'claude', 'codex', 'opencode', 'qwen', 'agy', 'grok', 'agent', 'cursor-agent', 'pi', 'gemini'})


def programa_de(comando_fg):
    """Foreground program as a bare lowercase name; None = tmux couldn't say."""
    return None if comando_fg is None else os.path.basename(comando_fg.strip().lower().lstrip('-'))


def puede_trabajar(tipo_ia, comando_fg, con_dev_server: bool) -> bool:
    """Can a change on this screen be work? AI terminals, always. A shell, only while a program
    of its own runs in the foreground, and not one that just shows things, nor a dev server."""
    if (tipo_ia or '').strip().lower() not in TIPOS_SHELL:
        return True
    if con_dev_server:
        return False
    cmd = programa_de(comando_fg)
    return cmd is None or (bool(cmd) and cmd not in _SHELLS and cmd not in _OBSERVADORES)


def hay_pregunta(texto) -> bool:
    """Does this screen, already still, ask the person something?"""
    return estado_terminal.pregunta_de(estado_terminal.leer_pantalla(texto), True, None, 99) is not None


def estado_inicial(ts: float = None) -> dict:
    """A terminal seen for the first time: 'arrancando' until its screen settles, because a CLI
    starting up is not work. `ts` = birth, for the start-up grace (None = no grace)."""
    return {'fase': 'arrancando', 'hash': None, 'cambios': 0, 'quietos': 0,
            'nacido': ts, 'esperando': False, 'fase_desde': ts}


def transicionar(st: dict, hash_pane) -> tuple:
    """One tick of the change counter → (state, None | 'trabajando' | 'evaluar')."""
    cambio = st['hash'] is not None and hash_pane != st['hash']
    nuevo = dict(st, hash=hash_pane)

    if st['fase'] == 'arrancando':
        # A screen that never settles is an agent that was given work at birth.
        if cambio:
            nuevo['quietos'] = 0
            nuevo['cambios'] = st['cambios'] + 1
            if nuevo['cambios'] >= POLLS_PARA_TRABAJANDO:
                nuevo.update(fase='trabajando', quietos=0)
                return nuevo, 'trabajando'
        else:
            nuevo['cambios'] = 0
            nuevo['quietos'] = st['quietos'] + 1
            if nuevo['quietos'] >= POLLS_PARA_QUIETO:
                nuevo.update(fase='idle', cambios=0, quietos=0)
        return nuevo, None

    if st['fase'] == 'idle':
        nuevo['cambios'] = st['cambios'] + 1 if cambio else 0
        if nuevo['cambios'] >= POLLS_PARA_TRABAJANDO:
            nuevo['fase'] = 'trabajando'
            nuevo['quietos'] = 0
            return nuevo, 'trabajando'
        return nuevo, None

    if cambio:
        nuevo['quietos'] = 0
        return nuevo, None
    nuevo['quietos'] = st['quietos'] + 1
    if nuevo['quietos'] >= POLLS_PARA_QUIETO:
        nuevo.update(fase='idle', cambios=0, quietos=0)
        return nuevo, 'evaluar'
    return nuevo, None


def con_senales(antes: str, nuevo: dict, evento, trabaja: bool, prompt: bool) -> tuple:
    """What the CLI says of itself beats counting changes. → (state, event), where 'fin' is an
    end that needs no confirmation: its working line is gone and its prompt box is back."""
    if trabaja:
        nuevo = dict(nuevo, fase='trabajando', senal=True, sin_senal=0, cambios=0, quietos=0)
        return nuevo, None if antes == 'trabajando' else 'trabajando'
    if antes == 'trabajando' and nuevo.get('senal') and prompt:
        n = nuevo.get('sin_senal', 0) + 1          # twice: the line blinks while it repaints
        if n >= 2:
            return dict(nuevo, fase='idle', senal=False, sin_senal=0, cambios=0, quietos=0), 'fin'
        return dict(nuevo, fase='trabajando', sin_senal=n), None
    return nuevo, evento


def confirmar_fin(pendiente, hash_actual, ahora: float, confirmacion_s: float = None) -> str:
    """'cancelar' (the screen moved: it went on) | 'emitir' | 'esperar'."""
    if confirmacion_s is None:
        confirmacion_s = CONFIRMACION_FIN_S
    desde, hash0 = pendiente
    if hash_actual != hash0:
        return 'cancelar'
    return 'emitir' if ahora - desde >= confirmacion_s else 'esperar'


def edad_desde_creacion(fecha_creacion_iso, ahora_wall: float) -> float:
    """Seconds since the terminal was created; 0.0 when the date can't be read."""
    if not fecha_creacion_iso:
        return 0.0
    try:
        from datetime import datetime
        creado = datetime.fromisoformat(str(fecha_creacion_iso)).timestamp()
    except (ValueError, TypeError):
        return 0.0
    return max(0.0, ahora_wall - creado)


def sembrar_estado(activo: bool, hash_actual, edad_seg: float, ahora: float) -> dict:
    """State of a terminal that was already there when the server started. Never 'arrancando':
    its only way out is a still screen, which an agent at work never gives."""
    st = dict(estado_inicial(ts=ahora - min(edad_seg, 3600.0)), hash=hash_actual, cli_visto=True)
    return dict(st, fase='trabajando', cambios=POLLS_PARA_TRABAJANDO) if activo else dict(st, fase='idle')


def en_gracia(st: dict, ahora: float = None) -> bool:
    nacido = st.get('nacido')
    if nacido is None:
        return False
    return (_ahora() if ahora is None else ahora) - nacido < GRACIA_ARRANQUE_S


def hay_agentes_ocupados(estados: dict = None, terminal_ids=None) -> bool:
    """Is somebody in the middle of something (working, or waiting for an answer)? The gate of
    «Actualizar ahora». `terminal_ids` limits it to those terminals."""
    items = (_estados if estados is None else estados).items()
    return any((st.get('fase') == 'trabajando' or st.get('esperando'))
               for tid, st in items if terminal_ids is None or tid in terminal_ids)


def terminales_trabajando(estados: dict = None, pendientes=None) -> list:
    """Terminals working right now, the ones whose end is being confirmed included: the spinner
    goes off together with the sound."""
    estados = _estados if estados is None else estados
    pendientes = _fin_pendiente if pendientes is None else pendientes
    return [tid for tid, st in estados.items() if st.get('fase') == 'trabajando' or tid in pendientes]


# ─── What others tell us ──────────────────────────────────────────────────────

def registrar_resize(terminal_id: int, ts: float = None):
    """The window changed size: every program repaints, and that isn't work."""
    _ultimo_resize[terminal_id] = _ahora() if ts is None else ts


def en_gracia_resize(terminal_id: int, ahora: float = None) -> bool:
    ts = _ultimo_resize.get(terminal_id)
    return ts is not None and (_ahora() if ahora is None else ahora) - ts < RESIZE_GRACIA_S


def registrar_tecleo(terminal_id: int, data: str) -> bool:
    """Something the browser sent to the terminal: keys, a paste, the wheel. Called on every
    key, so it only takes notes. True = the person wrote (not just the mouse)."""
    ahora = _ahora()
    t = _tecleo.setdefault(terminal_id, {'ts': 0.0, 'linea': '', 'comando': 0.0})
    t['ts'] = ahora
    resto = _PEGADO_RE.sub(' ', _RATON_RE.sub('', data))
    if '\r' in resto:
        linea = (t['linea'] + resto.split('\r')[0]).strip()
        t['linea'] = ''
        if linea.startswith('/'):
            t['comando'] = ahora
        _frenada.pop(terminal_id, None)
        t['ts'] = 0.0                              # sent: from here on it is the CLI's
        t['envio'] = ahora
    elif resto in ('\x03', '\x15', '\x1b'):
        t['linea'] = ''
        if resto != '\x15':
            frenar(terminal_id)
    elif resto == '\x7f':
        t['linea'] = t['linea'][:-1]
    elif resto and resto[0] != '\x1b':
        t['linea'] = (t['linea'] + resto)[:64]
    return bool(resto)


def _tecleando(terminal_id: int) -> bool:
    return _ahora() - (_tecleo.get(terminal_id) or {}).get('ts', 0.0) < TECLEO_GRACIA_S


def _recien_tecleado(terminal_id: int) -> bool:
    t = _tecleo.get(terminal_id) or {}
    return _ahora() - max(t.get('ts', 0.0), t.get('envio', 0.0)) < RECIEN_TECLEADO_S


def _abrio_un_menu(terminal_id: int) -> bool:
    return _ahora() - (_tecleo.get(terminal_id) or {}).get('comando', 0.0) < COMANDO_PROPIO_S


def frenar(terminal_id: int) -> None:
    """The person stopped it (Esc, Ctrl+C, the button of the Chat): they already know that it ended."""
    if (_estados.get(terminal_id) or {}).get('fase') == 'trabajando' or terminal_id in _turno:
        _frenada[terminal_id] = _ahora()
        _turno.pop(terminal_id, None)


def turno_empezo(terminal_id: int) -> None:
    """Somebody knows a turn started (UserPromptSubmit hook, a task Jarvis sent)."""
    _frenada.pop(terminal_id, None)
    _turno[terminal_id] = _ahora()


def registrar_keyword(terminal_id: int, ts: float = None):
    """A TASK_* closing was read from the sentinel file: that is the notice."""
    _ultimo_keyword[terminal_id] = _ahora() if ts is None else ts


def registrar_fin_hook(terminal_id: int, ts: float = None):
    """The CLI's Stop hook: the turn ended this instant. The quiet screen won't repeat it."""
    _ultimo_hook[terminal_id] = _ahora() if ts is None else ts
    _fin_pendiente.pop(terminal_id, None)
    _turno.pop(terminal_id, None)
    st = _estados.get(terminal_id)
    if st:
        _estados[terminal_id] = dict(st, fase='idle', senal=False, sin_senal=0, cambios=0, quietos=0,
                                     fase_desde=_ahora(), esperando=False, pregunta=None, vistas=0)


def suprimido(terminal_id: int, ahora: float = None) -> bool:
    """Was this end already announced (Stop hook, TASK_*), or is it the person's own doing?"""
    ahora = _ahora() if ahora is None else ahora
    th, tk = _ultimo_hook.get(terminal_id), _ultimo_keyword.get(terminal_id)
    return ((th is not None and ahora - th < SUPRESION_HOOK_S) or (tk is not None and ahora - tk < SUPRESION_S)
            or ahora - _frenada.get(terminal_id, -1e9) < SUPRESION_FRENO_S)


def reabriendo(terminal_id: int) -> None:
    """«Volver a abrir»: its CLI is starting again in the same shell."""
    _reabierta[terminal_id] = _ahora()
    st = _estados.get(terminal_id)
    if st:
        _estados[terminal_id] = dict(st, cerrada=False, murio=False, cli_visto=False, en_shell=0)


# ─── Poller ───────────────────────────────────────────────────────────────────

async def _capture_pane(terminal_id: int) -> str:
    return await pane_capture.capturar(terminal_id, ttl=TTL_CAPTURA_PROPIA)


async def poller_agentes():
    """Background task: never takes the server down."""
    while True:
        await asyncio.sleep(INTERVALO_S)
        try:
            await _ciclo()
        except Exception as e:
            print(f'[agent-watch] Error en ciclo: {e}')


def _rows_activas():
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            'SELECT id AS tid, nombre AS tnombre, project_id AS pid, '
            'tipo_ia AS tipo_ia, fecha_creacion AS creada '
            'FROM terminals WHERE activa = 1 AND ' + sin_servicios()   # a dev server isn't an agent
        )
        return [dict(r) for r in cursor.fetchall()]
    finally:
        conn.close()


async def reconciliar_al_boot():
    """Seeds the machine from the live screens when the server starts: two captures apart tell
    who is working, so an update in the middle of a task doesn't show it idle."""
    try:
        await asyncio.to_thread(estado_terminal.cargar)
        rows = await asyncio.to_thread(_rows_activas)
        if not rows:
            return
        cap1 = await asyncio.gather(*[pane_capture.capturar(r['tid'], ttl=0) for r in rows])
        await asyncio.sleep(1.3)
        cap2 = await asyncio.gather(*[pane_capture.capturar(r['tid'], ttl=0) for r in rows])
        ahora_mono, ahora_wall = _ahora(), time.time()
        trabajando = []
        for row, t1, t2 in zip(rows, cap1, cap2):
            activo = bool(t1) and bool(t2) and _norm_pane(t1) != _norm_pane(t2)
            edad = edad_desde_creacion(row.get('creada'), ahora_wall)
            _estados[row['tid']] = sembrar_estado(activo, hash(_norm_pane(t2)), edad, ahora_mono)
            if activo:
                trabajando.append(row)
        for row in trabajando:
            await _emitir(row, 'agente_trabajando')
        print(f'[agent-watch] boot reconcile: {len(rows)} terminales, '
              f'{len(trabajando)} trabajando')
    except Exception as e:
        print(f'[agent-watch] reconciliar_al_boot falló: {e}')


async def _contexto(rows) -> tuple:
    """({tid: program in the foreground} or None, terminals with a dev server). The tmux photo is
    the one the capture just took: no extra fork."""
    comandos = None
    try:
        from plotspace.core.terminal_backend import backend
        motor = backend()
        vivos = await asyncio.to_thread(motor.comandos_vivos)
        if vivos is not None:
            comandos = {r['tid']: vivos.get(motor.nombre_sesion(r['tid'])) or '' for r in rows}
    except Exception:
        comandos = None
    try:
        from plotspace.core import dev_detect
        con_server = dev_detect.terminales_con_server()
    except Exception:
        con_server = set()
    return comandos, con_server


def _norm_pane(texto: str) -> str:
    return _ANSI_RE.sub('', texto or '')


async def _emitir(row, tipo: str) -> None:
    await broadcaster.broadcast(row['pid'], {
        'type': tipo, 'terminal_id': row['tid'], 'terminal_nombre': row['tnombre']})


def _cerrada(st: dict, row, programa, lectura: dict, ahora: float) -> dict:
    """Has the CLI of this AI terminal ended, leaving a shell? And did it die at work?"""
    if programa is None or (row.get('tipo_ia') or '').strip().lower() in TIPOS_SHELL:
        return st
    tid = row['tid']
    if programa not in _SHELLS:
        # In a shell that outlived its CLI, any program runs: only a CLI makes it one again.
        if not st.get('cerrada') or programa in _PROGRAMAS_IA or lectura['prompt'] or lectura['trabaja']:
            return dict(st, cli_visto=True, cerrada=False, murio=False, en_shell=0)
        return st
    if st.get('cerrada'):
        return dict(st, murio=st.get('murio') and not _recien_tecleado(tid))
    n = st.get('en_shell', 0) + 1
    st = dict(st, en_shell=n)
    if st.get('cli_visto'):
        if n < 2:
            return st
        murio = st['fase'] == 'trabajando' and not _recien_tecleado(tid)
    else:
        desde = max(st.get('nacido') or ahora, _reabierta.get(tid, 0.0))
        if ahora - desde < SIN_CLI_S:
            return st
        murio = not _recien_tecleado(tid)
    _fin_pendiente.pop(tid, None)
    return dict(st, cerrada=True, murio=murio, fase='idle', senal=False, cambios=0, quietos=0)


def _preguntar(st: dict, tid: int, pregunta) -> dict:
    """Keeps the question on screen, if it is one to report: seen on two ticks (menus flash
    by), and not a menu the person opened. `esperando` is what the rest of the server reads."""
    if not pregunta:
        return dict(st, pregunta=None, propia=False, vistas=0, esperando=False)
    vistas = st.get('vistas', 0) + 1
    propia = st.get('propia') if st.get('vistas') else _abrio_un_menu(tid)
    firme = vistas >= 2 or st.get('iguales', 0) >= 1
    return dict(st, pregunta=pregunta, propia=propia, vistas=vistas, esperando=bool(firme and not propia))


async def _avanzar(row, texto: str, comando, con_server: bool) -> None:
    tid, ahora = row['tid'], _ahora()
    st = _estados.get(tid) or estado_inicial(ts=ahora)
    h = hash(texto)
    lectura = st.get('lectura')
    if not lectura or st.get('h') != h:
        lectura = estado_terminal.leer_pantalla(texto)
    iguales = st.get('iguales', 0) + 1 if st.get('h', st['hash']) == h else 0
    st = dict(st, h=h, iguales=iguales, lectura=lectura, pantalla=lectura['pantalla'], ausente=0)
    programa = programa_de(comando)
    st = _cerrada(st, row, programa, lectura, ahora)
    ia = ((row.get('tipo_ia') or '').strip().lower() not in TIPOS_SHELL and not st.get('cerrada')) or programa in _PROGRAMAS_IA
    tipo = row.get('tipo_ia') if ia or not st.get('cerrada') else 'manual'

    antes = st['fase']
    esperaba, pregunta_antes = st.get('esperando'), (st.get('pregunta') or {}).get('pregunta')
    st = _preguntar(st, tid, estado_terminal.pregunta_de(lectura, ia, programa, iguales))

    exacto = ahora - _turno.get(tid, -1e9) < TURNO_EXACTO_S and not lectura['pantalla']
    trabaja = ia and ((lectura['trabaja'] and iguales < SENAL_VIEJA) or exacto)
    # Until it is given something to do, a young CLI's bursts are its start-up.
    joven = ia and en_gracia(st) and not (trabaja or tid in _turno or 'envio' in _tecleo.get(tid, ()))
    evento, pend = None, _fin_pendiente.get(tid)
    if (en_gracia_resize(tid) or (ia and antes != 'trabajando' and _tecleando(tid))) and not trabaja:
        # The new screen is the baseline: neither change nor quiet.
        nuevo, h_maquina = dict(st, hash=h, cambios=0 if antes != 'trabajando' else st['cambios']), h
        if pend:
            pend = _fin_pendiente[tid] = (pend[0], h)
    else:
        puede = puede_trabajar(tipo if ia else 'manual', comando, con_server)
        h_maquina = h if (puede or st['hash'] is None) else st['hash']
        nuevo, evento = transicionar(st, h_maquina)
        if evento == 'trabajando' and joven:
            nuevo, evento = dict(nuevo, fase=antes, cambios=0), None
        nuevo, evento = con_senales(antes, nuevo, evento, trabaja, lectura['prompt'])
        if antes == 'arrancando' and lectura['prompt'] and iguales:
            nuevo['fase'] = 'idle'
    if nuevo['esperando'] and nuevo['fase'] == 'trabajando':
        nuevo, evento = dict(nuevo, fase='idle', senal=False, cambios=0, quietos=0), None
    if nuevo['fase'] != antes or nuevo.get('fase_desde') is None:
        nuevo['fase_desde'] = ahora
    _estados[tid] = nuevo
    if nuevo['esperando']:
        _fin_pendiente.pop(tid, None)
        otra = pregunta_antes != nuevo['pregunta']['pregunta'] and not _recien_tecleado(tid)
        if (not esperaba or otra) and not joven:
            await _emitir(row, 'agente_espera')
        return
    if evento == 'trabajando':
        _fin_pendiente.pop(tid, None)
        await _emitir(row, 'agente_trabajando')
    elif evento == 'fin':
        if not suprimido(tid):
            await _emitir(row, 'agente_termino')
    elif pend is not None:
        accion = confirmar_fin(pend, h_maquina, ahora)
        if accion != 'esperar':
            _fin_pendiente.pop(tid, None)
        if accion == 'emitir' and not suprimido(tid):
            await _emitir(row, 'agente_termino')
    elif evento == 'evaluar' and not suprimido(tid) and not joven:
        _fin_pendiente[tid] = (ahora, h_maquina)


async def publicar(tid: int, pid: int, nombre: str) -> None:
    st = _estados.get(tid) or {}
    await estado_terminal.publicar(
        tid, pid, nombre,
        pregunta=st.get('pregunta') if st.get('esperando') else None,
        murio=st.get('murio'), aviso=atencion.de(tid), cerrada=st.get('cerrada'),
        trabajando=st.get('fase') == 'trabajando' or tid in _fin_pendiente)


async def _on_evento(data: dict) -> None:
    """The end of a turn (this module's, the Stop hook's, the sentinel's) marks the terminal
    at once, without waiting for the next tick."""
    tipo, tid = data.get('type'), data.get('terminal_id')
    if tipo == 'task_event' and data.get('event') in ('TASK_DONE', 'TASK_BLOCKED', 'TASK_ERROR'):
        termino = data['event'] == 'TASK_DONE'
    elif tipo == 'agente_termino':
        termino = True
    else:
        return
    if tid not in _estados:
        return
    if termino:
        await estado_terminal.marcar_fin(tid, True)
    p = estado_terminal._publicado.get(tid)
    if p:
        await publicar(tid, p['pid'], p['nombre'])


def _purgar(vivas: set) -> None:
    for tid in [t for t in _estados if t not in vivas]:
        olvidar(tid)


def olvidar(tid: int) -> None:
    for d in (_estados, _fin_pendiente, _ultimo_resize, _ultimo_keyword, _ultimo_hook, _turno, _tecleo, _frenada, _reabierta, _servidor):
        d.pop(tid, None)
    rotacion_cuentas.olvidar(tid)
    estado_terminal.olvidar(tid)


def _servidor_tmux():
    from plotspace.core.terminal_backend import backend
    return backend().servidor()


async def _sin_pantalla(tid: int, comandos) -> None:
    """No screen to read: it keeps what it had. If its session is gone for good while the others
    live, somebody left it with `exit` and no window was looking. But if tmux is another one now,
    it died and took them all: nobody closed anything, and it comes back when it is opened."""
    st = _estados.get(tid)
    if not st or comandos is None or comandos.get(tid) or not liveness._reconcile_terminado():
        return
    if _servidor.get(tid) != _servidor_tmux():
        return
    st['ausente'] = st.get('ausente', 0) + 1
    if st['ausente'] >= 3:
        await cierre.termino_sola(tid)


async def _ciclo():
    rows = await asyncio.to_thread(_rows_activas)
    _purgar({r['tid'] for r in rows} | cierre.en_gracia())     # a closed one may come back
    if not rows:
        return
    textos = await asyncio.gather(*[_capture_pane(r['tid']) for r in rows])
    comandos, con_server = await _contexto(rows)
    servidor = _servidor_tmux()
    for row, texto in zip(rows, textos):
        tid = row['tid']
        if not texto:
            await _sin_pantalla(tid, comandos)
            continue
        _servidor[tid] = servidor
        await rotacion_cuentas._quizas_rotar(row, texto)
        await _avanzar(row, texto, comandos.get(tid) if comandos is not None else None, tid in con_server)
        await publicar(tid, row['pid'], row['tnombre'])


broadcaster.escuchar(_on_evento)
