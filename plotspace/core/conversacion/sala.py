"""One room per terminal with a Chat open. While someone is in it, it follows the transcript, the screen and the
requests of the CLI's hooks, and tells everybody inside; when the last one leaves, nothing runs for that terminal
(unless a question is open: then it waits for its answer)."""
import asyncio
import time

from plotspace.core import bandeja, liveness, pane_capture
from plotspace.core.conversacion import caja, envio, pendientes, vinculo
from plotspace.core.conversacion.seguidor import Seguidor
from plotspace.core.conversacion.vivo import Vivo
from plotspace.core.idioma_ui import L
from plotspace.core.terminal_backend import backend

TICK_S = 0.25                  # while something is happening
TICK_QUIETO_S = 1.0            # and after QUIETA_S without news: a hook or a message of yours wakes it at once
QUIETA_S = 5
CADA_PANTALLA_S = 1.0
CADA_VINCULO_S = 2.0
RETENER_S = 1.6                # after an answer, a screen captured before it still shows the old dialog
COLA_MAX = 300

_salas: dict = {}


def mirando(terminal_id: int) -> bool:
    s = _salas.get(terminal_id)
    return bool(s and s.clientes)


def despertar(terminal_id: int) -> None:
    """Something happened that the room should look at now (a hook, an answer)."""
    s = _salas.get(terminal_id)
    if s:
        s._novedad = time.monotonic()
        s.despierta.set()


class Cliente:
    """A socket's queue. If it falls behind, it loses the queue and gets the whole conversation again."""

    def __init__(self):
        self.cola = asyncio.Queue(COLA_MAX)

    def dar(self, mensaje, inicio) -> None:
        try:
            self.cola.put_nowait(mensaje)
        except asyncio.QueueFull:
            while not self.cola.empty():
                self.cola.get_nowait()
            self.cola.put_nowait(inicio())


def unir_estado(estado: dict, parte: dict) -> None:
    """Partial states add up: a dict inside (turno, contexto) is merged, the rest replaced."""
    for k, v in parte.items():
        if isinstance(v, dict) and isinstance(estado.get(k), dict) and k != 'turno':
            estado[k] = {**estado[k], **{a: b for a, b in v.items() if b is not None}}
        elif v is not None:
            estado[k] = v


class Sala:
    def __init__(self, terminal_id: int, cli: str, sesion=None):
        self.tid, self.cli = terminal_id, cli
        self.clientes, self.tarea, self.despierta = set(), None, asyncio.Event()
        self.sesion, self.ruta, self.seguidor = sesion, None, None
        self.estado, self.pendiente, self.actividad = {}, None, {'fase': 'libre', 'texto': ''}
        self.vivo = Vivo(terminal_id) if cli == 'claude' else None
        self.estado_cli, self.pantalla, self.cerrada = None, '', False
        self.caida, self._archivo_cli, self._puerta = False, None, asyncio.Lock()
        self._t_pantalla = self._t_vinculo = self._sin_pantalla_hasta = 0.0
        self._novedad = 0.0                  # when it last had something to say
        self._sin_caja = 0                   # looks in a row at a screen we don't know

    # ── what the clients get ────────────────────────────────────────────

    @property
    def soporte(self) -> str:
        if self.cli not in ('claude', 'codex'):
            return 'ninguno'
        return 'completo' if self.vivo and hay_texto_vivo() else 'sin_vivo'

    def inicio(self) -> dict:
        return {'type': 'inicio', 'soporte': self.soporte, 'cli': self.cli, 'sesion': self.sesion,
                'items': self.seguidor.items if self.seguidor else [], 'antes': self.seguidor.desde if self.seguidor else 0,
                'estado': self.estado, 'pendiente': self.pendiente, 'actividad': self.actividad,
                'vivo': self.vivo.texto if self.vivo else ''}

    def _tick(self) -> float:
        viva = self.actividad['fase'] == 'trabajando' or time.monotonic() - self._novedad < QUIETA_S
        return TICK_S if self.clientes and viva else TICK_QUIETO_S

    def _decir(self, mensaje: dict) -> None:
        self._novedad = time.monotonic()
        for c in list(self.clientes):
            c.dar(mensaje, self.inicio)

    # ── life ────────────────────────────────────────────────────────────

    async def entrar(self) -> Cliente:
        c = Cliente()
        async with self._puerta:
            if not self.clientes:
                await self._parar()
                if self.vivo:
                    await asyncio.to_thread(self.vivo.abrir)
                await self._mirar(primera=True)
            self.clientes.add(c)
            c.cola.put_nowait(self.inicio())
            if not self.tarea or self.tarea.done():
                self.tarea = asyncio.create_task(self._seguir())
        return c

    async def salir(self, c: Cliente) -> None:
        self.clientes.discard(c)
        async with self._puerta:
            if self.clientes:
                return
            # A question already asked waits for who comes back (a reload, the other view): the terminal's own
            # dialog can answer it meanwhile, and `_seguir` sees it.
            if not pendientes.de(self.tid):
                await self._parar()
            if self.vivo:
                await asyncio.to_thread(self.vivo.cerrar)

    async def _parar(self) -> None:
        tarea, self.tarea = self.tarea, None
        if tarea:
            tarea.cancel()
            await asyncio.gather(tarea, return_exceptions=True)

    async def _seguir(self) -> None:
        while self.clientes or pendientes.de(self.tid):
            try:
                await asyncio.wait_for(self.despierta.wait(), self._tick())
            except asyncio.TimeoutError:
                pass
            self.despierta.clear()
            try:
                await self._mirar()
            except asyncio.CancelledError:
                raise
            except Exception as e:           # never the content: only where it broke
                print(f'[conversacion] terminal {self.tid}: {type(e).__name__}')
                await asyncio.sleep(1)

    # ── one look ────────────────────────────────────────────────────────

    async def _mirar(self, primera: bool = False) -> None:
        ahora = time.monotonic()
        # Until the first message there is no transcript: look for it more often.
        if primera or ahora - self._t_vinculo >= (CADA_VINCULO_S if self.ruta else 0.5):
            self._t_vinculo = ahora
            a = await asyncio.to_thread(vinculo.actual, self.tid, self.cli, await self._sesion_guardada())
            self._archivo_cli = a['archivo']
            if a['sesion'] != self.sesion or (a['ruta'] and a['ruta'] != self.ruta):
                self.sesion, self.ruta, self.estado = a['sesion'], a['ruta'], {}
                self.seguidor = Seguidor(a['ruta'], self.cli) if a['ruta'] else None
                if self.vivo:
                    self.vivo.borrar()
                await self._leer(nueva=True)
        await self._leer()
        self.estado_cli = await asyncio.to_thread(vinculo.estado_de, self._archivo_cli)
        if self.vivo and await asyncio.to_thread(self.vivo.leer):
            self._decir({'type': 'vivo', 'texto': self.vivo.texto, 'fin': self.vivo.fin})
        if primera or ahora - self._t_pantalla >= CADA_PANTALLA_S:
            self._t_pantalla = ahora
            await self._ver_pantalla()
        self._atender()
        self._decidir_actividad()

    async def _sesion_guardada(self):
        f = await asyncio.to_thread(vinculo.ficha, self.tid)
        self.cerrada = f is None
        return (f or {}).get('sesion')

    async def _leer(self, nueva: bool = False) -> None:
        if not self.seguidor:
            if nueva:
                self._decir(self.inicio())
            return
        ops, reinicio = await asyncio.to_thread(self.seguidor.leer)
        if reinicio:
            self.estado = {}
        utiles = []
        for op in ops:
            if op['op'] == 'estado':
                unir_estado(self.estado, op['estado'])
            elif op['op'] == 'poner' and self.vivo and op['item']['tipo'] == 'texto' and self.vivo.llego(op['item']['md']):
                utiles.append({'type': 'vivo', 'texto': '', 'fin': True})
        if nueva or reinicio:
            self._decir(self.inicio())
        elif ops:
            self._decir({'type': 'ops', 'ops': ops})
            for m in utiles:                 # after the real text, or the answer would blink
                self._decir(m)

    async def _ver_pantalla(self) -> None:
        self.pantalla = await pane_capture.capturar(self.tid, ttl=0.5) or ''
        if self.cli == 'claude':
            m = caja.modo(self.pantalla)
            if m and m != self.estado.get('modo'):
                self.estado['modo'] = m
                self._decir({'type': 'ops', 'ops': [{'op': 'estado', 'estado': {'modo': m}}]})
        en_caja = caja.caja(self.pantalla) is not None or bandeja.en_su_prompt(self.pantalla) or caja.cortada(self.pantalla)
        self._sin_caja = 0 if en_caja else self._sin_caja + 1
        cmd = (await asyncio.to_thread(liveness.panes_ahora) or {}).get(self.tid)
        self.caida = bool(cmd) and liveness.resolver(None, self.cli, cmd, True) == 'caido'

    def pedir_revinculo(self) -> None:
        """A hook says that the session may be another one. Any thread: the next look sees it."""
        self._t_vinculo = 0.0

    def retener(self) -> None:
        self._sin_pantalla_hasta = time.monotonic() + RETENER_S

    def _atender(self) -> None:
        """What is waiting for the person: a hook's request, or else the question on the screen."""
        crudas = getattr(self.seguidor.lector, 'crudas', {}) if self.seguidor else {}
        items = self.seguidor.lector.items if self.seguidor else {}
        abiertos = pendientes.de(self.tid)
        tomados = {p.paso_id for p in abiertos if p.paso_id}
        for p in abiertos:
            if not p.paso_id:
                p.paso_id = next((i for i, c in crudas.items() if i not in tomados and pendientes.misma_llamada(p, c)
                                  and items.get(i, {}).get('estado') == 'corriendo'), None)
                tomados.add(p.paso_id)
            it = items.get(p.paso_id) if p.paso_id else None
            edad = time.monotonic() - p.creado
            otra = p.sesion and self.sesion and p.sesion != self.sesion and self._t_vinculo > p.creado
            # `busy` after having asked = the terminal answered (versions that don't write when a tool starts).
            if otra or (it and (it.get('estado') != 'corriendo' or it.get('empezo'))) or (edad > 2 and self.estado_cli == 'busy'):
                pendientes.cerrar(p)         # answered in the terminal, or that conversation is over
                self.retener()
        abiertos = pendientes.de(self.tid)
        nuevo = None
        if abiertos:
            nuevo = {**pendientes.ficha(abiertos[0]), 'mas': len(abiertos) - 1}
        elif time.monotonic() >= self._sin_pantalla_hasta and not self.caida:
            p = bandeja.pantalla_bloqueante(self.pantalla)
            if p:
                self._sin_caja = 0
                # Claude Code tells which step hasn't started; Codex doesn't, so only when there is just one.
                corren = [i for i, it in items.items() if it.get('estado') == 'corriendo' and not it.get('empezo')]
                nuevo = {'id': caja.firma(p), 'via': 'teclas', 'clase': 'panel' if p.get('tipo') == 'panel' else 'menu', 'titulo': p.get('pregunta') or '',
                         'detalle': p.get('contexto') or '', 'opciones': p.get('opciones') or [], 'mas': 0,
                         'paso_id': corren[0] if corren and (self.cli == 'claude' or len(corren) == 1) else None}
            elif self.cli in envio.CON_CAJA and self._sin_caja > 1 and self.pantalla.strip():
                # A full-screen list, a viewer…: nothing can be sent until it is closed.
                nuevo = {'id': envio.OTRA_PANTALLA, 'via': 'teclas', 'clase': 'panel', 'titulo': '', 'detalle': '',
                         'opciones': [], 'mas': 0, 'paso_id': None}
        if nuevo != self.pendiente:
            self.pendiente = nuevo
            self._decir({'type': 'pendiente', 'pendiente': nuevo})

    def _decidir_actividad(self) -> None:
        turno = self.estado.get('turno') or {}
        texto = ''
        if self.cerrada or self.caida or not self.pantalla:
            fase = 'cerrado'
        elif (self.pendiente or {}).get('clase', 'panel') != 'panel' or self.estado_cli == 'waiting':
            fase = 'esperando'
        else:
            if self.estado_cli:
                trabaja = self.estado_cli == 'busy'
            elif self.soporte == 'ninguno':
                trabaja = _trabaja_segun_pantalla(self.tid)
            else:
                trabaja = turno.get('activo')
            fase = 'trabajando' if trabaja else 'libre'
            r = caja.reintento(self.pantalla) if fase == 'trabajando' else None
            if r:
                texto = L(f"{r['motivo']}: reintenta en {r['en']} s ({r['n']} de {r['de']})",
                          f"{r['motivo']}: trying again in {r['en']} s ({r['n']} of {r['de']})")
        nueva = {'fase': fase, 'texto': texto, 'desde': turno.get('desde') if fase in ('trabajando', 'esperando') else None}
        if nueva != self.actividad:
            if nueva['fase'] == 'libre' and self.vivo and self.vivo.borrar():
                self._decir({'type': 'vivo', 'texto': '', 'fin': True})
            self.actividad = nueva
            self._decir({'type': 'actividad', **nueva})


def _trabaja_segun_pantalla(terminal_id: int) -> bool:
    from plotspace.core import agent_watch
    return (agent_watch._estados.get(terminal_id) or {}).get('fase') == 'trabajando'


# Set at boot, when the installed Claude Code is known to have the hook.
_texto_vivo = False


def hay_texto_vivo() -> bool:
    return _texto_vivo


def con_texto_vivo(si: bool) -> None:
    global _texto_vivo
    _texto_vivo = bool(si)


def preparar(raiz_repo: str, efimera: bool = False) -> None:
    """At boot, in a thread: which hooks does the installed Claude Code have? (`claude --version` takes a moment.)"""
    import os
    import shutil
    import subprocess
    from plotspace.core import hooks_cli
    from plotspace.routers.terminals import _nvm_bin_dir
    ruta = shutil.which('claude') or shutil.which('claude', path=_nvm_bin_dir() or '')
    if not ruta:
        return
    try:
        r = subprocess.run([ruta, '--version'], capture_output=True, text=True, timeout=20, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        return
    version = hooks_cli.version_de(r.stdout)
    if not efimera:
        hooks_cli.asegurar_hooks_chat(os.path.join(os.path.expanduser('~'), '.claude', 'settings.json'), raiz_repo, version)
    con_texto_vivo(bool(version) and version >= hooks_cli.VERSION_TEXTO_VIVO)


async def abrir(terminal_id: int):
    """(room, client) of an active terminal, or None."""
    s = _salas.get(terminal_id)
    if not s:
        f = await asyncio.to_thread(vinculo.ficha, terminal_id)
        if not f or not await asyncio.to_thread(backend().existe, terminal_id):
            return None
        if len(_salas) > 64:                 # rooms nobody is in keep only what they last read
            for t in [t for t, v in _salas.items() if not v.clientes]:
                _salas.pop(t)
        s = _salas.setdefault(terminal_id, Sala(terminal_id, f['cli'], f['sesion']))
    return s, await s.entrar()


def de(terminal_id: int):
    return _salas.get(terminal_id)


async def cerrar_todo() -> None:
    for s in list(_salas.values()):
        pendientes.soltar(s.tid)
        for c in list(s.clientes):
            await s.salir(c)
        await s._parar()
