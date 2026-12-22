"""The one way Jarvis writes in a terminal's CLI: look, paste, look again, ONE Enter, wait for the receipt.

A second Enter «just in case» answers whatever question the CLI opened meanwhile, in the person's name. So nothing is
typed unless the CLI is at its empty prompt box, and Enter is only repeated when our own text is still there.
A draft the person left is stashed and comes back by itself (Claude Code), or nothing is sent and we say why."""
import asyncio
import os
import re
import time
from contextlib import contextmanager

from plotspace.core import bandeja
from plotspace.core.conversacion import caja as _caja
from plotspace.core.idioma_ui import L
from plotspace.core.pane_capture import LINEAS_PANE
from plotspace.core.terminal_backend import backend

CON_CAJA = ('claude', 'codex')     # CLIs whose prompt box we can read
SOLO_LA_PERSONA = ('setup', 'seleccion', 'continuar')       # screens no model answers for them
OTRA_PANTALLA = 'pantalla'         # stands for the `firma` of a screen we can't read: it can only be closed
ESPERA_CAJA_S = 1.5                # for the paste to show up
ESPERA_ACUSE_S = 3.0
ESPERA_CAMBIO_S = 1.0              # for an answered question to leave the screen
FILAS_JUSTAS, FILAS_COMODAS = 14, 24
PAUSA_TECLAS_S = 0.15              # between a key and the next, or the CLI takes the Enter as part of a paste
_MAX_TROZOS = 400                  # beyond this the folding is fine: it is a file, not a sentence
_IMAGEN = re.compile(r'\.(png|jpe?g|gif|webp)$', re.I)

# terminal → when its CLI last told us (UserPromptSubmit) that a prompt went in
_prompts: dict = {}
_candados: dict = {}
# terminal → why the last send_to_agent did not deliver, for whoever called it
motivos_no_entrega: dict = {}


def registrar_prompt(terminal_id: int) -> None:
    _prompts[terminal_id] = time.monotonic()


# ─── The pane (all blocking: call it from a thread) ──────────────────────────

class Pane:
    def __init__(self, terminal_id: int):
        self.tid, self.motor = terminal_id, backend()

    def ver(self) -> str:
        t = self.motor.capturar(self.tid, con_escapes=True, unir=True)
        if t is None:
            raise OSError('pane')
        return t

    def tecla(self, *teclas) -> None:
        for t in teclas:
            self.motor.enviar_tecla(self.tid, t)

    def pegar(self, texto: str, en_trozos: bool = False) -> None:
        partes = _caja.trozos(texto) if en_trozos else [texto]
        if not self.motor.pegar(self.tid, partes if len(partes) <= _MAX_TROZOS else [texto]):
            raise OSError('paste')


def _esperar(condicion, segundos: float, paso: float = 0.05) -> bool:
    fin = time.monotonic() + segundos
    while time.monotonic() < fin:
        time.sleep(paso)
        if condicion():
            return True
    return False


@contextmanager
def _a_la_vista(pane):
    """In a tile of a few rows a CLI cuts its own prompt box off: gives it room while we write."""
    from plotspace.core import agent_watch
    with pane.motor.con_alto(pane.tid, FILAS_COMODAS, si_menos_de=FILAS_JUSTAS) as crecio:
        if crecio:
            agent_watch.registrar_resize(pane.tid)       # its repaint is not work
            _esperar(lambda: _caja.caja(pane.ver()) is not None, 1.0)
        yield
    if crecio:
        agent_watch.registrar_resize(pane.tid)


def _bloquea(pantalla: str):
    return bandeja.pantalla_bloqueante(_caja.limpia(pantalla))


def _escribir(pane, cli: str, texto: str, imagenes, comando: bool, acuse) -> dict:
    """The sequence, for a CLI whose box we can read. → {ok, estado, pantalla?}"""
    p = pane.ver()
    pant = _bloquea(p)
    en_caja = _caja.caja(p)
    if pant or en_caja is None:
        return {'ok': False, 'estado': 'bloqueada', 'pantalla': pant}
    guardado = False
    if en_caja:
        if cli != 'claude':
            return {'ok': False, 'estado': 'borrador'}
        pane.tecla('C-s')                    # Claude Code stashes the draft and brings it back after the next send
        if not _esperar(lambda: not _caja.caja(pane.ver()), 1.0):
            return {'ok': False, 'estado': 'borrador'}
        guardado = True
    for ruta in imagenes:
        antes = (_caja.caja(pane.ver()) or '').count('[Image')
        pane.pegar(ruta)                     # alone in its paste: that is what makes it an image and not a path
        _esperar(lambda: (_caja.caja(pane.ver()) or '').count('[Image') > antes, 3.0)
    if imagenes and texto:
        texto = ' ' + texto
    if texto:
        previo = _caja.caja(pane.ver()) or ''
        pane.pegar(texto, en_trozos=cli == 'claude')
        if not _esperar(lambda: (_caja.caja(pane.ver()) or '') != previo, ESPERA_CAJA_S):
            return {'ok': False, 'estado': 'no_entro'}
    desde = time.monotonic()
    pane.tecla('Enter')
    repetido, r = False, {'borrador_guardado': guardado}
    while time.monotonic() - desde < ESPERA_ACUSE_S:
        time.sleep(0.05)
        if not comando and acuse(desde):
            return {'ok': True, 'estado': 'recibido', **r}
        if time.monotonic() - desde < (0.4 if comando else 1.0):
            continue
        p = pane.ver()
        pant = _bloquea(p)
        if pant:                             # what we sent opened a menu: the person answers it, not us
            return {'ok': True, 'estado': 'pide', 'pantalla': pant, **r}
        nuestro = _caja.sigue_en_caja(_caja.caja(p), texto) and not guardado
        if comando and not nuestro:
            return {'ok': True, 'estado': 'recibido', **r}
        if nuestro and not repetido:
            repetido = True
            pane.tecla('Enter')
        time.sleep(0.2)
    if _caja.sigue_en_caja(_caja.caja(pane.ver()), texto) and not guardado:
        return {'ok': False, 'estado': 'no_salio', **r}
    return {'ok': True, 'estado': 'enviado', **r}         # it left the box; this CLI confirms later (it was busy) or never


def _escribir_a_ciegas(pane, texto: str) -> dict:
    """For the other CLIs: the box can't be read, but the screen tells whether something happened."""
    p = pane.ver()
    pant = _bloquea(p)
    if pant:
        return {'ok': False, 'estado': 'bloqueada', 'pantalla': pant}
    pane.pegar(texto)
    if not _esperar(lambda: pane.ver() != p, ESPERA_CAJA_S):
        return {'ok': False, 'estado': 'no_entro'}
    time.sleep(0.25)
    p = pane.ver()
    pane.tecla('Enter')
    if not _esperar(lambda: pane.ver() != p, 1.5) and not _bloquea(pane.ver()):
        pane.tecla('Enter')                  # not one character moved: the text is still in its box
    pant = _bloquea(pane.ver())
    return {'ok': True, 'estado': 'pide', 'pantalla': pant} if pant else {'ok': True, 'estado': 'enviado'}


# ─── Who may be written to ───────────────────────────────────────────────────

def _ficha(terminal_id: int):
    from plotspace.core.database import get_db
    conn = get_db()
    try:
        f = conn.execute('SELECT t.nombre, t.tipo_ia, t.project_id, p.ruta FROM terminals t '
                         'JOIN projects p ON p.id = t.project_id WHERE t.id = ?', (terminal_id,)).fetchone()
        return dict(f) if f else None
    finally:
        conn.close()


def cayo_al_shell(terminal_id: int, tipo_ia) -> bool:
    """The CLI exited and its pane is a bare shell: whatever is pasted there RUNS. No data = not fallen."""
    from plotspace.core import liveness
    try:
        cmd = (liveness.panes_ahora(forzar=True) or {}).get(terminal_id, '')
        return liveness.resolver(None, tipo_ia, cmd, True) == 'caido'
    except Exception:
        return False


def adjuntos_validos(rutas, raiz_proyecto: str) -> list:
    """Of the paths the browser sends, the files that are really in the project or among what the person dropped."""
    from plotspace.core import subidas
    raices = [os.path.realpath(x) for x in (raiz_proyecto, subidas.carpeta()) if x]
    out = []
    for r in list(rutas or [])[:10]:
        if not isinstance(r, str) or not os.path.isabs(r) or re.search(r'[\x00-\x1f\x7f]', r):
            continue
        real = os.path.realpath(r)
        if os.path.isfile(real) and any(real.startswith(x.rstrip(os.sep) + os.sep) for x in raices):
            out.append(real)
    return out


def motivo(estado: str, nombre: str, pantalla=None) -> str:
    """Why nothing was sent, for the person."""
    if estado == 'bloqueada':
        return bandeja.motivo_bloqueo(pantalla, nombre) if pantalla else L(
            f'{nombre} no está en su cuadro de texto: mirá la terminal',
            f"{nombre} isn't at its text box: look at the terminal")
    return {
        'borrador': L(f'{nombre} tiene un texto a medio escribir: mandalo o borralo primero',
                      f'{nombre} has a half-written text: send it or clear it first'),
        'caida': L(f'{nombre} se cerró y quedó una consola: abrila de nuevo', f'{nombre} exited and left a shell: open it again'),
        'sin_sesion': L(f'{nombre} no está abierta', f"{nombre} isn't open"),
        'no_entro': L(f'{nombre} no recibió el texto', f"{nombre} didn't take the text"),
        'no_salio': L(f'El texto quedó escrito en {nombre} sin enviarse', f'The text is in {nombre} but was not sent'),
        'vacio': L('No hay nada para enviar', 'There is nothing to send'),
    }.get(estado, '')


async def enviar(terminal_id: int, texto: str, *, comando: bool = False, adjuntos=()) -> dict:
    """Types `texto` in the terminal's CLI as the person would.

    → {ok, estado, motivo, nombre, pantalla?, borrador_guardado?}. ok: `recibido` (the CLI confirmed it) · `enviado`
    (it left the box) · `pide` (it opened a menu, in `pantalla`). Not ok, and nothing was sent: `bloqueada` ·
    `borrador` · `caida` · `sin_sesion` · `no_entro` · `no_salio` · `vacio`."""
    ficha = await asyncio.to_thread(_ficha, terminal_id)
    nombre = (ficha or {}).get('nombre') or f'#{terminal_id}'

    def falla(estado, pantalla=None):
        return {'ok': False, 'estado': estado, 'motivo': motivo(estado, nombre, pantalla), 'nombre': nombre,
                **({'pantalla': pantalla} if pantalla else {})}

    if not ficha or not await asyncio.to_thread(backend().existe, terminal_id):
        return falla('sin_sesion')
    cli = (ficha['tipo_ia'] or '').lower()
    archivos = await asyncio.to_thread(adjuntos_validos, adjuntos, ficha['ruta']) if adjuntos else []
    imagenes = [a for a in archivos if cli == 'claude' and _IMAGEN.search(a)]
    resto = [a for a in archivos if a not in imagenes]
    cuerpo = _caja.preparar('\n'.join([texto or ''] + resto).strip('\n'), comando)
    if not cuerpo.strip() and not imagenes:
        return falla('vacio')
    if await asyncio.to_thread(cayo_al_shell, terminal_id, cli):
        return falla('caida')

    async with _candados.setdefault(terminal_id, asyncio.Lock()):
        try:
            r = await asyncio.to_thread(_enviar_ya, terminal_id, cli, cuerpo, imagenes, comando)
        except OSError as e:
            print(f'[envio] jarvis_{terminal_id}: {type(e).__name__}')
            r = {'ok': False, 'estado': 'sin_sesion'}
    r['nombre'] = nombre
    r['motivo'] = '' if r['ok'] else motivo(r['estado'], nombre, r.get('pantalla'))
    return r


def _enviar_ya(terminal_id: int, cli: str, cuerpo: str, imagenes, comando: bool) -> dict:
    pane = Pane(terminal_id)
    if cli not in CON_CAJA:
        with _a_la_vista(pane):
            return _escribir_a_ciegas(pane, cuerpo)
    from plotspace.core.conversacion import vinculo
    en_transcripcion = vinculo.testigo(terminal_id, cli)

    def acuse(desde):
        return _prompts.get(terminal_id, 0) >= desde or en_transcripcion()
    with _a_la_vista(pane):
        return _escribir(pane, cli, cuerpo, imagenes, comando, acuse)


# ─── Answers to what is on screen ────────────────────────────────────────────

async def pregunta_en_pantalla(terminal_id: int):
    """The question the pane shows right now (fresh, not the pollers' copy) with its `firma`, or None."""
    texto = await backend().capturar_async(terminal_id, LINEAS_PANE, unir=True)      # the same view the poller reads
    p = bandeja.pantalla_bloqueante(texto) or bandeja.extraer_pregunta(texto)
    return {**p, 'firma': _caja.firma(p)} if p else None


_CAMPO = re.compile(r'type something', re.I)      # an option that is a text field


async def _que_se_vaya(terminal_id: int, firma: str) -> None:
    """Waits for an answered question to leave the screen. Until then a second answer (a double click, another window)
    would find it there, and its key would land on whatever opens next."""
    fin = time.monotonic() + ESPERA_CAMBIO_S
    while time.monotonic() < fin:
        await asyncio.sleep(0.05)
        q = await pregunta_en_pantalla(terminal_id)
        if not q or q['firma'] != firma:
            return


async def responder(terminal_id: int, tecla=None, texto=None, firma=None) -> dict:
    """Answers the question on screen, if it is still the one the person read: `tecla` chooses, `texto` is a free
    answer (with both, `tecla` is the option that opens a field: «Type something else»). → {ok, estado}: `cambio` when
    it is another one (or none), `invalida` when the answer makes no sense."""
    plan = [('tecla', 'Escape')] if tecla == 'esc' else bandeja.plan_respuesta(tecla, texto)
    if plan is None:
        return {'ok': False, 'estado': 'invalida'}
    async with _candados.setdefault(terminal_id, asyncio.Lock()):
        p = await pregunta_en_pantalla(terminal_id)
        if firma == OTRA_PANTALLA and tecla == 'esc' and not p:
            if _caja.caja(await backend().capturar_async(terminal_id, None, unir=True)) is None:
                await asyncio.to_thread(backend().enviar_tecla, terminal_id, 'Escape')
            return {'ok': True, 'estado': 'recibido'}
        if (firma and (not p or p['firma'] != firma)) or (tecla is not None and not p):
            return {'ok': False, 'estado': 'cambio', 'pregunta': p}
        if tecla is not None and texto:
            campo = next((o for o in p.get('opciones') or [] if o['tecla'] == tecla and _CAMPO.match(o['texto'])), None)
            escribir = bandeja.plan_respuesta(None, texto)
            if not campo or not escribir:
                return {'ok': False, 'estado': 'invalida'}
            plan = plan + escribir
        if tecla is not None or (p or {}).get('yn'):
            motor = backend()
            for i, (clase, valor) in enumerate(plan):
                if i:
                    await asyncio.sleep(PAUSA_TECLAS_S)
                await asyncio.to_thread(motor.enviar_texto if clase == 'texto' else motor.enviar_tecla, terminal_id, valor)
            await _que_se_vaya(terminal_id, p['firma'])
            return {'ok': True, 'estado': 'recibido'}
        if p and p.get('opciones'):          # text typed into a menu would end up choosing the marked option
            return {'ok': False, 'estado': 'invalida'}
    return await enviar(terminal_id, texto)  # a question asked in prose: the CLI is at its prompt box


# ─── Stop, permission mode, model ────────────────────────────────────────────

async def interrumpir(terminal_id: int) -> dict:
    """One Escape, only with nothing open on screen: there, Escape is an answer."""
    async with _candados.setdefault(terminal_id, asyncio.Lock()):
        p = await pregunta_en_pantalla(terminal_id)
        if p and p.get('opciones'):
            return {'ok': False, 'estado': 'cambio', 'pregunta': p}
        from plotspace.core import agent_watch
        agent_watch.frenar(terminal_id)
        await asyncio.to_thread(backend().enviar_tecla, terminal_id, 'Escape')
    return {'ok': True, 'estado': 'recibido'}


def _poner_modo(terminal_id: int, modo: str) -> dict:
    pane = Pane(terminal_id)
    with _a_la_vista(pane):
        return _girar_hasta(pane, modo)


def _girar_hasta(pane, modo: str) -> dict:
    """Shift+Tab goes round the modes; which ones there are depends on the account and the version. So: press, read
    the footer, and give up after a whole turn."""
    vistos = []
    for _ in range(8):
        p = pane.ver()
        if _bloquea(p) or _caja.caja(p) is None:
            return {'ok': False, 'estado': 'bloqueada', 'pantalla': _bloquea(p)}
        m = _caja.modo(p)
        if m == modo:
            return {'ok': True, 'estado': 'recibido', 'modo': m}
        if m is None or m in vistos:
            break
        vistos.append(m)
        pane.tecla('BTab')
        _esperar(lambda: _caja.modo(pane.ver()) != m, 1.0)
    return {'ok': False, 'estado': 'no_existe', 'modo': _caja.modo(pane.ver()), 'modos': vistos}


async def cambiar_modo(terminal_id: int, modo: str) -> dict:
    async with _candados.setdefault(terminal_id, asyncio.Lock()):
        try:
            return await asyncio.to_thread(_poner_modo, terminal_id, modo)
        except OSError:
            return {'ok': False, 'estado': 'sin_sesion'}


async def cambiar_modelo(terminal_id: int, modelo=None, esfuerzo=None) -> dict:
    """/model and /effort of Claude Code. If it asks «Switch model?», the person has just said so: yes, by its text."""
    r = {'ok': False, 'estado': 'vacio'}
    for orden, valor in (('/model', modelo), ('/effort', esfuerzo)):
        if not valor:
            continue
        r = await enviar(terminal_id, f'{orden} {valor}', comando=True)
        if r['estado'] == 'pide':
            si = next((o for o in (r['pantalla'] or {}).get('opciones') or [] if o['texto'].lower().startswith('yes, switch')), None)
            if not si:
                return r
            q = await pregunta_en_pantalla(terminal_id)
            r = {**r, **await responder(terminal_id, tecla=si['tecla'], firma=(q or {}).get('firma'))}
            r.pop('pantalla', None)
        if not r['ok']:
            return r
    return r


# ─── What the rest of Jarvis calls ───────────────────────────────────────────

async def pantalla_que_bloquea(terminal_id: int):
    """The screen the person has to deal with before this CLI takes a task (a menu, its setup, a login), or None."""
    try:
        return _bloquea(await backend().capturar_async(terminal_id, None, unir=True))
    except Exception:
        return None

async def send_to_agent(terminal_id: int, mensaje: str, crudo: bool = False, registrar: bool = True, adjuntos=()) -> bool:
    """Hands `mensaje` to a terminal's CLI. True only if it got there; if not, the reason the person can read is in
    `motivos_no_entrega`.
    `crudo`: it answers the question on screen (a digit chooses an option of a menu, without Enter).
    `registrar=False`: it is not the terminal's TASK (a mailbox digest, a review comment)."""
    motivos_no_entrega.pop(terminal_id, None)
    if crudo:
        p = await pregunta_en_pantalla(terminal_id)
        if p and (p.get('opciones') or p.get('tipo') in SOLO_LA_PERSONA):
            t = (mensaje or '').strip()
            sirve = len(t) <= 2 and p.get('tipo') not in SOLO_LA_PERSONA
            r = await responder(terminal_id, tecla=t) if sirve else {'ok': False}
            if not r['ok']:
                ficha = await asyncio.to_thread(_ficha, terminal_id)
                motivos_no_entrega[terminal_id] = motivo('bloqueada', (ficha or {}).get('nombre') or f'#{terminal_id}', p)
            return bool(r['ok'])
    r = await enviar(terminal_id, mensaje, adjuntos=adjuntos)
    if not r['ok']:
        motivos_no_entrega[terminal_id] = r['motivo']
        print(f"[envio] jarvis_{terminal_id}: {r['estado']}")
        return False
    if registrar and not crudo:
        try:
            from plotspace.core import orq_contexto
            orq_contexto.registrar_envio(terminal_id, mensaje)
        except Exception:
            pass
    try:
        await asyncio.to_thread(_anotar_envio, terminal_id)
    except Exception:
        pass
    return True


def _anotar_envio(terminal_id: int) -> None:
    from datetime import datetime
    from plotspace.core.database import get_db
    conn = get_db()
    try:
        fila = conn.execute('SELECT project_id FROM terminals WHERE id = ?', (terminal_id,)).fetchone()
        if fila:
            conn.execute('INSERT INTO task_events (terminal_id, project_id, event, timestamp) VALUES (?, ?, ?, ?)',
                         (terminal_id, fila['project_id'], 'SENT', datetime.now().isoformat()))
            conn.commit()
    finally:
        conn.close()
