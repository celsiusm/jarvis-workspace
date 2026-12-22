"""Motor de terminales — la interfaz y su implementación tmux.

POR QUÉ EXISTE ESTE MÓDULO
==========================
`terminals.py` mezclaba dos cosas distintas en las mismas funciones:

  1. QUÉ lanzar — lógica de producto: qué CLI corre en la terminal, con qué
     cuenta de Codex, con qué PATH de nvm, si el arranque se ve o no. Eso es
     Jarvis y no cambia nunca según el sistema operativo.
  2. CÓMO spawnearlo — detalle del motor: `tmux new-session`, `send-keys`,
     `capture-pane`. Eso SÍ cambia: en Windows no hay tmux y las PTYs se
     crean con ConPTY.

Este módulo se queda con (2) detrás de una interfaz. `terminals.py` conserva
(1) y le pasa al backend una `EspecSesion` — "corré este comando, en este
directorio, con estas variables" — sin saber cómo se hace.

Hoy hay una sola implementación (`TmuxBackend`, comportamiento idéntico al
histórico). Los motores de la app de Windows (ConPTY/termhost/in-proc y el
motor Rust) se eliminaron el 2026-08-06 junto con la app: tmux es EL motor.
La interfaz queda porque separa el QUÉ del CÓMO y los tests inyectan dobles
por acá (`set_backend`).

REGLA HEREDADA QUE NO SE NEGOCIA
--------------------------------
`subprocess.run` síncrono para TODO comando tmux de control:
`asyncio.create_subprocess_exec` cuelga indefinidamente con `new-session -d`
(hereda FDs y `communicate()` no retorna). Lo que se hace para no trabar el
event loop es sacarlo a un thread (`asyncio.to_thread`), NUNCA cambiar de API.
Ver CLAUDE.md § "subprocess.run vs asyncio para tmux/git".
"""
import asyncio
import os
import subprocess
import threading
import time
import uuid
from abc import ABC, abstractmethod
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Dict, Optional, Set, Tuple

# Timeout de pared para los comandos de control. Un server tmux trabado (socket
# colgado tras un crash) sin esto congela al handler que lo llama; con esto se
# degrada a "no existe" / "no pude", que siempre es la respuesta segura.
TIMEOUT_CONTROL = 5


@dataclass
class EspecSesion:
    """Lo que `terminals.py` le pide al backend: el QUÉ, sin el CÓMO.

    `comando` None = el pane nace como shell pelado (arranque visible, el CLI
    se tipea después con `enviar_texto`). Con comando = el CLI es el programa
    del pane y no se ve tipeado nada.
    """
    terminal_id: int
    cwd: str
    comando: Optional[str] = None
    # Variables que van al ENTORNO DE LA SESIÓN (en tmux, cada una un `-e`).
    # OJO: tmux IGNORA el override de PATH por esta vía — el toolchain de nvm
    # se antepone dentro del propio `comando`. Ver [[codex-wsl-path-node]].
    env: Dict[str, str] = field(default_factory=dict)
    # Entorno del PROCESO que lanza la sesión (hoy `_env_terminal()`: sin
    # ANTHROPIC_API_KEY para que los agentes usen sus propias credenciales).
    # OJO: en tmux solo vale si este `new-session` ARRANCA el server; con el
    # server ya vivo, el pane hereda el entorno GLOBAL del server — por eso lo
    # que importa va en `env` (-e) y lo que no debe llegar, en `quitar_env`.
    entorno_proceso: Optional[Dict[str, str]] = None
    # Variables que NO deben llegar al pane aunque el server tmux las tenga en su
    # entorno global (lo arrancó otra sesión de Claude Code, un shell con la key…).
    quitar_env: Tuple[str, ...] = ()
    cols: int = 220
    rows: int = 50


# "Todo el scrollback disponible", para quien necesita el buffer ENTERO y no
# una ventana: el watchdog rescatando un TASK_* que quedó fuera de las últimas
# N líneas. El motor lo traduce a lo suyo — tmux a `-S -`. No puede ser 0 ni
# None: esos ya significan "solo la
# pantalla visible", que es exactamente lo contrario.
TODO_EL_SCROLLBACK = -1


class TerminalBackend(ABC):
    """Contrato del motor de terminales.

    Todo lo que Jarvis necesita de una sesión viva. Lo que NO está acá a
    propósito: el stream de bytes del attach, que ya vive separado en
    `core/control_mode.py` y se reemplaza por su cuenta.
    """

    @abstractmethod
    def nombre_sesion(self, terminal_id: int) -> str:
        """Identificador de la sesión de esta terminal."""

    @abstractmethod
    def existe(self, terminal_id: int) -> bool:
        """¿La sesión está viva? Un motor colgado responde False."""

    @abstractmethod
    def crear(self, espec: EspecSesion) -> bool:
        """Crea la sesión si no existe. Síncrono a propósito: el caller lo
        saca del event loop con `asyncio.to_thread`."""

    @abstractmethod
    async def matar(self, terminal_id: int) -> bool:
        """Mata la sesión y VERIFICA el kill. False = sigue viva o falló."""

    @abstractmethod
    def enviar_texto(self, terminal_id: int, texto: str) -> None:
        """Escribe texto literal en el pane (sin interpretarlo como teclas)."""

    @abstractmethod
    def enviar_tecla(self, terminal_id: int, tecla: str) -> None:
        """Manda una tecla con nombre ('Enter', 'BSpace', …)."""

    def pegar(self, terminal_id: int, partes: list) -> bool:
        """Pastes each piece on its own (bracketed when the program asked for it).
        False = it could not be done."""
        return False

    @abstractmethod
    def capturar(self, terminal_id: int, lineas: Optional[int] = None,
                 con_escapes: bool = False, unir: bool = False) -> Optional[str]:
        """Texto visible del pane. `lineas` = cuántas de scrollback hacia
        atrás; None = solo la pantalla. `unir` = líneas enteras, como en
        `capturar_async`. None de retorno = no se pudo."""

    def capturar_varios(self, terminal_ids, lineas: Optional[int] = None,
                        unir: bool = False) -> Dict[int, Optional[str]]:
        """Varias pantallas de UNA vez (sincrónico: va en un thread). Mismo
        texto que `capturar_async` por terminal (`unir` = tmux -J, igual que allá). Una terminal que falta en el
        resultado (o en None) no se pudo leer en el lote: quien llama la
        captura sola. Default: {} = el motor no sabe hacerlo en lote."""
        return {}

    async def capturar_async(self, terminal_id: int,
                             lineas: Optional[int] = None, unir: bool = False) -> str:
        """Igual que `capturar`, para los POLLERS (agent_watch 1s, agent_live y
        dev_detect 2s). Existe aparte porque esos corren en el event loop y no
        pueden pagar un `subprocess.run` sincrónico por terminal por tick.

        POR QUÉ ESTO ES UN MÉTODO DEL MOTOR y no un buffer alimentado por el
        stream del WS: los bytes del attach solo fluyen cuando hay un browser
        conectado. La conciencia ambiental del enjambre (los sonidos, el aura,
        la detección de dev servers) tiene que funcionar con el browser cerrado
        — así que la pantalla la sirve quien SIEMPRE lee la PTY: tmux.

        `unir=True`: las líneas que el ANCHO del pane partió vuelven enteras
        (tmux `-J`) — lo que leen la Bandeja, la detección de dev servers y el
        contexto del orquestador es texto, no la grilla de la card.

        Default: envolver la versión sincrónica en un thread. Los motores que
        tienen una vía async nativa la pisan."""
        return await asyncio.to_thread(self.capturar, terminal_id, lineas) or ''

    @abstractmethod
    def listar_sesiones(self) -> Set[str]:
        """Nombres de todas las sesiones vivas del motor."""

    @abstractmethod
    def titulos_vivos(self) -> Dict[str, str]:
        """{nombre_sesión: título del pane} — qué está haciendo cada agente."""

    def comandos_vivos(self) -> Optional[Dict[str, str]]:
        """{nombre_sesión: comando corriendo} — con qué CLI está cada terminal.

        Lo usa el liveness para distinguir un agente vivo de uno caído. None =
        NO SE PUDO LEER, y esa distinción es crítica: `estados()` la interpreta
        como "no sé" y nadie se declara muerto. Un dict vacío significaría "no
        hay ninguna sesión viva" y marcaría caído a todo el enjambre.
        """
        return None

    def servidor(self) -> Optional[str]:
        """Which run of the engine the last photo came from (None = it doesn't say). Another one means
        that every session of before is gone, not that somebody closed them."""
        return None

    def pid_de_terminal(self, terminal_id: int) -> Optional[int]:
        """PID del proceso que corre en la terminal, o None si el motor no lo
        sabe.

        Lo usa la atribución de dev servers: un puerto cuyo árbol de ancestros
        incluye este PID fue levantado EN esa terminal, y así el menú de
        localhost puede decir de quién es. Devolver None degrada esa atribución
        (el server se sigue detectando, solo que sin dueño) — nunca rompe."""
        return None

    def actividad_panes(self, max_edad: float = 0.0) -> Optional[Dict[str, int]]:
        """{nombre_sesión: último segundo (epoch) con salida en su pane}.

        Con esto la captura compartida (core/pane_capture) re-captura SOLO las
        pantallas que cambiaron. None = el motor no lo sabe → se captura siempre
        (el comportamiento de antes)."""
        return None

    def preparar_servidor(self) -> None:
        """Configuración global del motor (estilos, bindings). Opcional: los
        motores que no tienen estado global la dejan en no-op."""

    @contextmanager
    def con_alto(self, terminal_id: int, filas: int, si_menos_de: int):
        """While it lasts, a pane shorter than `si_menos_de` rows has `filas`. Yields whether
        it grew."""
        yield False

    def sanear_sesion(self, nombre: str) -> None:
        """Re-aplica la configuración obligatoria a una sesión que sobrevivió
        a un reinicio de Jarvis. Opcional."""


# ══════════════════════════════════════════════════════════════════════════
#  tmux
# ══════════════════════════════════════════════════════════════════════════

# Edad máxima de la foto `list-panes` para las lecturas de títulos/comandos
# (ver TmuxBackend.titulos_vivos). Igual al tick de agent_watch.
EDAD_FOTO_LECTURAS = 1.0

# Guard de proceso: lo global del server tmux se aplica una vez, no una por terminal.
_SERVIDOR_PREPARADO = False


def lotes_de_pegado(partes: list, buffer: str, destino: str, tope: int = 12_000) -> list:
    """The tmux command lines that paste each piece on its own, as few as fit: tmux refuses
    a line over ~16 KB. Pure."""
    out, args, peso = [], [], 0
    for t in partes:
        n = len(t.encode('utf-8', 'replace')) + 120
        if args and peso + n > tope:
            out.append(args)
            args, peso = [], 0
        # An argument that ends in «;» would end the tmux command.
        args += ([';'] if args else []) + ['set-buffer', '-b', buffer, '--', t[:-1] + '\\;' if t.endswith(';') else t,
                                           ';', 'paste-buffer', '-p', '-d', '-b', buffer, '-t', destino]
        peso += n
    return out + ([args] if args else [])


class TmuxBackend(TerminalBackend):
    """El motor histórico: una sesión tmux detached por terminal.

    tmux acá NO dibuja nada — con el motor control-mode es guardián de
    procesos y caño de bytes, y xterm.js es el único emulador. Ver
    [[motor-un-emulador]].
    """

    PREFIJO = 'jarvis_'

    # UNA foto de todos los panes (sesión, pid, actividad, comando, título) por
    # `list-panes -a`: antes títulos y comandos eran llamadas aparte, el pid no
    # se sabía, y cada poller capturaba cada pantalla por tick aunque no cambiara.
    _FORMATO_PANES = ('#{session_name}\t#{pane_pid}\t#{window_activity}'
                      '\t#{pane_current_command}\t#{pid}\t#{pane_title}')

    def __init__(self):
        self._foto = None                    # (monotonic, {sesión: {...}})
        self._servidor = None                # pid of the tmux server of that photo
        self._lock_foto = threading.Lock()   # dos pollers a la vez → un solo fork

    def _foto_panes(self, max_edad: float = 0.0) -> Optional[Dict[str, dict]]:
        """{sesión: {'pid', 'actividad', 'comando', 'titulo'}} de todos los panes.
        Reusa la foto si tiene < max_edad segundos (0 = siempre fresca). None si
        tmux no respondió (≠ {}: "no hay sesiones")."""
        with self._lock_foto:
            foto = self._foto
            if foto is not None and max_edad > 0 and time.monotonic() - foto[0] < max_edad:
                return foto[1]
            try:
                r = subprocess.run(['tmux', 'list-panes', '-a', '-F', self._FORMATO_PANES],
                                   capture_output=True, text=True, timeout=TIMEOUT_CONTROL)
            except Exception:
                return None
            if r.returncode != 0:
                return None
            salida: Dict[str, dict] = {}
            for linea in r.stdout.splitlines():
                partes = linea.split('\t', 5)      # el título (último) puede traer tabs
                if len(partes) < 6:
                    continue
                sesion, pid, act, cmd, servidor, titulo = partes
                self._servidor = servidor.strip()
                salida.setdefault(sesion.strip(), {
                    'pid': int(pid) if pid.strip().isdigit() else None,
                    'actividad': int(act) if act.strip().isdigit() else None,
                    'comando': cmd.strip(),
                    'titulo': titulo,
                })
            self._foto = (time.monotonic(), salida)
            return salida

    # ── identidad ────────────────────────────────────────────────────────
    def nombre_sesion(self, terminal_id: int) -> str:
        return f'{self.PREFIJO}{terminal_id}'

    def _target_exacto(self, terminal_id: int) -> str:
        """Target con '=' — sin él tmux resuelve por PREFIJO cuando no hay
        match exacto, y matar una `jarvis_1` ya muerta se llevaba puesta a
        `jarvis_12` viva."""
        return f'={self.nombre_sesion(terminal_id)}'

    def _pane_exacto(self, terminal_id: int) -> str:
        """Target de PANE exacto para send-keys/capture-pane: `=nombre` solo
        vale como target de sesión; para un pane tmux exige `=nombre:`. Sin el
        '=', con `jarvis_1` muerta y `jarvis_12` viva, el texto/captura de la 1
        iba a parar a la 12."""
        return f'{self._target_exacto(terminal_id)}:'

    # ── ciclo de vida ────────────────────────────────────────────────────
    def existe(self, terminal_id: int) -> bool:
        try:
            r = subprocess.run(
                ['tmux', 'has-session', '-t', self._target_exacto(terminal_id)],
                capture_output=True, timeout=TIMEOUT_CONTROL,
            )
        except subprocess.TimeoutExpired:
            return False       # tmux colgado = degradación segura
        return r.returncode == 0

    def crear(self, espec: EspecSesion) -> bool:
        nombre = self.nombre_sesion(espec.terminal_id)
        if self.existe(espec.terminal_id):
            return True

        argv = ['tmux', 'new-session', '-d', '-s', nombre,
                '-x', str(espec.cols), '-y', str(espec.rows)]
        for clave, valor in espec.env.items():
            argv += ['-e', f'{clave}={valor}']
        argv += self._comando_pane(espec)

        r = subprocess.run(
            argv, capture_output=True, text=True,
            cwd=espec.cwd, env=espec.entorno_proceso,
        )
        if r.returncode != 0:
            print(f'[tmux] Error creando sesión {nombre}: {(r.stderr or "").strip()}')
            return False

        self._foto = None          # la foto cacheada no tiene esta sesión
        self.sanear_sesion(nombre)
        self.preparar_servidor()
        print(f'[tmux] Sesión {nombre} creada en {espec.cwd}')
        return True

    async def matar(self, terminal_id: int) -> bool:
        session = self.nombre_sesion(terminal_id)
        target = self._target_exacto(terminal_id)
        try:
            r = await self._async('tmux', 'kill-session', '-t', target,
                                  text=True, timeout=TIMEOUT_CONTROL)
        except Exception as e:
            print(f'[tmux] kill-session {session}: excepción {e}')
            return False
        self._foto = None              # la foto cacheada todavía la tiene viva
        if r.returncode != 0 and 'find' not in (r.stderr or ''):
            print(f'[tmux] kill-session {session} rc={r.returncode}: {(r.stderr or "").strip()}')
        # Verificar el kill: si "no falló" pero la sesión sigue viva (tmux
        # degradado), el agente fantasma deja de pasar mudo.
        try:
            chk = await self._async('tmux', 'has-session', '-t', target,
                                    text=True, timeout=TIMEOUT_CONTROL)
            if chk.returncode == 0:
                print(f'[tmux] ALERTA: {session} sigue VIVA tras kill-session (¿tmux trabado?)')
                return False
        except Exception:
            pass
        return True

    # ── entrada ──────────────────────────────────────────────────────────
    def enviar_texto(self, terminal_id: int, texto: str) -> None:
        # `-l --` literal: el texto NUNCA se interpreta como nombre de tecla ni
        # como flag. Mismo patrón anti-inyección que el batch y send_to_agent.
        try:
            subprocess.run(
                ['tmux', 'send-keys', '-t', self._pane_exacto(terminal_id), '-l', '--', texto],
                capture_output=True, timeout=TIMEOUT_CONTROL,
            )
        except subprocess.TimeoutExpired:
            print(f'[tmux] send-keys {self.nombre_sesion(terminal_id)}: timeout (¿tmux trabado?)')

    def enviar_tecla(self, terminal_id: int, tecla: str) -> None:
        try:
            subprocess.run(
                ['tmux', 'send-keys', '-t', self._pane_exacto(terminal_id), tecla],
                capture_output=True, timeout=TIMEOUT_CONTROL,
            )
        except subprocess.TimeoutExpired:
            print(f'[tmux] send-keys {self.nombre_sesion(terminal_id)}: timeout (¿tmux trabado?)')

    def pegar(self, terminal_id: int, partes: list) -> bool:
        # `-p` lets tmux decide whether to bracket it. One piece goes by stdin (no size limit);
        # the unique buffer name keeps two pastes at once from swapping their texts.
        buf, destino = f'jarvis_{uuid.uuid4().hex[:12]}', self._pane_exacto(terminal_id)
        if len(partes) == 1:
            ordenes = [(['load-buffer', '-b', buf, '-'], partes[0]),
                       (['paste-buffer', '-p', '-d', '-b', buf, '-t', destino], None)]
        else:
            ordenes = [(a, None) for a in lotes_de_pegado(partes, buf, destino)]
        try:
            return all(subprocess.run(['tmux', *args], input=entrada, capture_output=True, text=True,
                                      timeout=TIMEOUT_CONTROL).returncode == 0 for args, entrada in ordenes)
        except (OSError, subprocess.SubprocessError):
            return False

    @contextmanager
    def con_alto(self, terminal_id: int, filas: int, si_menos_de: int):
        ventana = self._pane_exacto(terminal_id)

        def tmux(*args) -> str:
            try:
                return subprocess.run(['tmux', *args], capture_output=True, text=True, timeout=TIMEOUT_CONTROL).stdout.strip()
            except (OSError, subprocess.SubprocessError):
                return ''
        alto = tmux('display-message', '-p', '-t', ventana, '#{window_height}')
        crece = alto.isdigit() and int(alto) < si_menos_de
        if crece:
            tmux('resize-window', '-t', ventana, '-y', str(filas))
        try:
            yield crece
        finally:
            if crece:                       # resize-window pins the size: `latest` gives it back to whoever is looking
                tmux('resize-window', '-t', ventana, '-y', alto)
                tmux('set-option', '-w', '-t', ventana, 'window-size', 'latest')

    # ── lectura ──────────────────────────────────────────────────────────
    def capturar(self, terminal_id: int, lineas: Optional[int] = None,
                 con_escapes: bool = False, unir: bool = False) -> Optional[str]:
        argv = ['tmux', 'capture-pane', '-t', self._pane_exacto(terminal_id), '-p']
        if con_escapes:
            argv.append('-e')          # conserva los colores del pane
        if unir:
            argv.append('-J')
        if lineas == TODO_EL_SCROLLBACK:
            argv += ['-S', '-']        # el buffer entero
        elif lineas:
            argv += ['-S', f'-{lineas}']
        try:
            r = subprocess.run(argv, capture_output=True, text=True,
                               timeout=TIMEOUT_CONTROL)
        except Exception:
            return None
        return r.stdout if r.returncode == 0 else None

    async def capturar_async(self, terminal_id: int,
                             lineas: Optional[int] = None, unir: bool = False) -> str:
        """Vía async nativa para los pollers. Es la ÚNICA excepción a la regla
        de `subprocess.run` para tmux (ver CLAUDE.md): `capture-pane` produce
        salida y termina, así que no cuelga como los comandos de control — y
        acá el beneficio es real, son ~3N capturas por segundo que no deben
        pasar por un thread cada una."""
        argv = ['tmux', 'capture-pane', '-t', self._pane_exacto(terminal_id), '-p']
        if unir:
            argv.append('-J')          # une las líneas partidas por el ancho del pane
        if lineas == TODO_EL_SCROLLBACK:
            argv += ['-S', '-']
        elif lineas:
            argv += ['-S', f'-{lineas}']
        proc = await asyncio.create_subprocess_exec(
            *argv,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
        try:
            out, _ = await asyncio.wait_for(proc.communicate(), timeout=3.0)
        except asyncio.TimeoutError:
            try:
                proc.kill()
                await proc.wait()   # sin el wait quedaba un zombie por kill (144 medidos)
            except Exception:
                pass
            return ''               # tmux colgado: no acumular procesos/FDs en el poller
        return out.decode(errors='replace') if proc.returncode == 0 else ''

    def capturar_varios(self, terminal_ids, lineas: Optional[int] = None,
                        unir: bool = False) -> Dict[int, Optional[str]]:
        """UN proceso `tmux` para N capturas: `display-message` con un marcador
        aleatorio antes de cada `capture-pane`, todo en una secuencia `;`. Cada
        cliente tmux cuesta ~2,7 ms de CPU solo en conectarse: con 6 agentes
        trabajando, agent_watch gastaba 18 ms de CPU por segundo en capturas
        sueltas; en lote, 3 ms. El texto de cada pane es EXACTAMENTE el de
        `capturar_async` (bytes decodificados con errors='replace'), así la
        máquina de estados de agent_watch no ve un cambio falso al alternar.

        tmux corta la secuencia en el primer comando que falla (sesión muerta):
        lo leído antes vale, esa terminal queda en None y el resto se reintenta
        en otro lote (como mucho una vuelta por sesión muerta)."""
        import secrets
        pendientes = [int(t) for t in dict.fromkeys(terminal_ids)]
        out: Dict[int, Optional[str]] = {}
        rango = []
        if lineas == TODO_EL_SCROLLBACK:
            rango = ['-S', '-']
        elif lineas:
            rango = ['-S', f'-{lineas}']
        while pendientes:
            nonce = secrets.token_hex(8)
            marcas = [f'@@jarvis-lote-{nonce} {tid}@@\n'.encode() for tid in pendientes]
            argv = ['tmux']
            for i, tid in enumerate(pendientes):
                if i:
                    argv.append(';')
                argv += ['display-message', '-p', marcas[i][:-1].decode(), ';',
                         'capture-pane', '-t', self._pane_exacto(tid), '-p',
                         *(['-J'] if unir else []), *rango]
            try:
                r = subprocess.run(argv, capture_output=True, timeout=3.0)
            except Exception:
                return out                   # tmux colgado: el resto, de a uno
            datos = r.stdout or b''
            inicios = []
            desde = 0
            for marca in marcas:
                pos = datos.find(marca, desde)
                if pos < 0:
                    break
                inicios.append(pos)
                desde = pos + len(marca)
            completos = len(inicios) if r.returncode == 0 else len(inicios) - 1
            for i in range(max(0, completos)):
                ini = inicios[i] + len(marcas[i])
                fin = inicios[i + 1] if i + 1 < len(inicios) else len(datos)
                out[pendientes[i]] = datos[ini:fin].decode(errors='replace')
            if r.returncode == 0 or not inicios:
                break
            # La que cortó la secuencia (su marcador salió, su captura no) no
            # se pudo leer; las que no llegaron a correr van en otra vuelta.
            out[pendientes[len(inicios) - 1]] = None
            pendientes = pendientes[len(inicios):]
        return out

    def listar_sesiones(self) -> Set[str]:
        try:
            r = subprocess.run(
                ['tmux', 'list-sessions', '-F', '#{session_name}'],
                capture_output=True, text=True, timeout=TIMEOUT_CONTROL,
            )
        except Exception:
            return set()
        return set(r.stdout.splitlines()) if r.returncode == 0 else set()

    # Títulos y comandos los leen la UI (terminal-titles y /api/agentes, polleados
    # cada ~3-4 s POR PESTAÑA) y el liveness: una foto de < 1 s (agent_watch la
    # refresca cada segundo) es la misma respuesta sin forkear. Antes cada poll
    # tiraba su propio `list-panes -a`: con 3 pestañas, 2,5 forks/s en vez de 1.
    def comandos_vivos(self, max_edad: float = EDAD_FOTO_LECTURAS) -> Optional[Dict[str, str]]:
        foto = self._foto_panes(max_edad)
        return None if foto is None else {s: v['comando'] for s, v in foto.items()}

    def servidor(self) -> Optional[str]:
        return self._servidor

    def titulos_vivos(self, max_edad: float = EDAD_FOTO_LECTURAS) -> Dict[str, str]:
        foto = self._foto_panes(max_edad)
        return {} if foto is None else {s: v['titulo'] for s, v in foto.items()}

    def actividad_panes(self, max_edad: float = 0.0) -> Optional[Dict[str, int]]:
        foto = self._foto_panes(max_edad)
        return None if foto is None else {s: v['actividad'] for s, v in foto.items()
                                          if v['actividad'] is not None}

    def pid_de_terminal(self, terminal_id: int) -> Optional[int]:
        # El pid del shell del pane: un dev server levantado en esta terminal lo
        # tiene de ancestro → el menú de localhost dice de quién es.
        foto = self._foto_panes(max_edad=2.0)
        return ((foto or {}).get(self.nombre_sesion(terminal_id)) or {}).get('pid')

    # ── entorno del pane ─────────────────────────────────────────────────
    def _entorno_global(self) -> Optional[Set[str]]:
        """Nombres del entorno GLOBAL del server tmux (lo que hereda cada pane
        nuevo). None = no hay server: el `new-session` lo arranca con el entorno
        del proceso, que ya viene limpio."""
        try:
            r = subprocess.run(['tmux', 'show-environment', '-g'],
                               capture_output=True, text=True, timeout=TIMEOUT_CONTROL)
        except Exception:
            return None
        if r.returncode != 0:
            return None
        return {l.split('=', 1)[0] for l in r.stdout.splitlines()
                if '=' in l and not l.startswith('-')}

    def _shell_por_defecto(self) -> str:
        """El shell que tmux abriría en un pane (`default-shell`)."""
        try:
            r = subprocess.run(['tmux', 'show-options', '-gv', 'default-shell'],
                               capture_output=True, text=True, timeout=TIMEOUT_CONTROL)
            if r.returncode == 0 and r.stdout.strip():
                return r.stdout.strip()
        except Exception:
            pass
        return os.environ.get('SHELL') or '/bin/sh'

    def _comando_pane(self, espec: EspecSesion) -> list:
        """Lo que va al final de `new-session`. Si el server tmux ya trae en su
        entorno global algo de `quitar_env` (ANTHROPIC_API_KEY, las marcas de
        sesión de Claude Code), el pane arranca con `env -u …` delante — en
        forma argv (tmux la ejecuta directo, sin shell intermedio): vale igual
        con bash, zsh o fish. Sin nada que quitar, exactamente como siempre."""
        sucias = []
        if espec.quitar_env:
            globales = self._entorno_global() or set()
            sucias = [v for v in espec.quitar_env if v in globales]
        if not sucias:
            return [espec.comando] if espec.comando else []
        shell = self._shell_por_defecto()
        quitar = [x for v in sucias for x in ('-u', v)]
        if espec.comando:
            return ['env', *quitar, shell, '-c', espec.comando]
        return ['env', *quitar, shell, '-l']   # el shell de login que tmux abriría

    # ── configuración del server ─────────────────────────────────────────
    def sanear_sesion(self, nombre: str) -> None:
        """Opciones OBLIGATORIAS por sesión. Se re-aplican también a las que
        sobrevivieron a un reinicio de Jarvis: si el server tmux se reinició,
        los globales volvieron al default y el guard de proceso impide
        re-aplicarlos — por-sesión es barato y a prueba de eso."""
        opciones = [
            ('mouse', 'on'),
            ('focus-events', 'off'),
            # window-size latest: la ventana sigue al ÚLTIMO cliente activo,
            # nunca al menor. Sin esto, dos clientes de distinto tamaño clavan
            # la ventana al más chico y aparecen los puntitos.
            ('window-size', 'latest'),
            # status off: la barra de abajo era ruido (el título vivo ya está
            # en el chrome de la card) y se comía una fila del agente.
            ('status', 'off'),
        ]
        for opcion, valor in opciones:
            subprocess.run(
                ['tmux', 'set-option', '-t', nombre, opcion, valor],
                capture_output=True, timeout=TIMEOUT_CONTROL,
            )

    def preparar_servidor(self) -> None:
        """Global options of the tmux server, once per process. Only the status bar:
        it would take a row from the agent. The rest of tmux's look is never drawn,
        the browser is a control-mode client."""
        global _SERVIDOR_PREPARADO
        if _SERVIDOR_PREPARADO:
            return
        _SERVIDOR_PREPARADO = True
        subprocess.run(['tmux', 'set', '-g', 'status', 'off'], capture_output=True)

    def limpiar(self, terminal_id: int, en_su_prompt: bool) -> None:
        """Clears the screen AND the history: without the second, a reload brings it all back.
        A shell at its prompt redraws itself (Ctrl+L keeps what is half typed); anything else
        gets its terminal reset. Clearing pushes the screen into the history, so that goes last."""
        pane = self._pane_exacto(terminal_id)
        for args in (['send-keys', '-t', pane, 'C-l'] if en_su_prompt else ['send-keys', '-R', '-t', pane],
                     ['clear-history', '-t', pane]):
            subprocess.run(['tmux', *args], capture_output=True, timeout=TIMEOUT_CONTROL)
            time.sleep(0.12)

    def matar_sesion_por_nombre(self, nombre: str) -> None:
        """Kill de una sesión que no cuelga de un terminal_id (zombis del
        reconcile). Target exacto, mismo motivo que `_target_exacto`."""
        subprocess.run(['tmux', 'kill-session', '-t', f'={nombre}'],
                       capture_output=True, timeout=TIMEOUT_CONTROL)
        self._foto = None

    # ── plomería ─────────────────────────────────────────────────────────
    @staticmethod
    async def _async(*args, **kw):
        """Comando de control FUERA del event loop. `subprocess.run` sigue
        siendo obligatorio (create_subprocess_exec cuelga); `to_thread` solo
        lo saca del loop para que no trabe el eco de las otras terminales.
        Es el blindaje contra el "freeze por mil cortes"."""
        kw.setdefault('capture_output', True)
        return await asyncio.to_thread(subprocess.run, list(args), **kw)


# ══════════════════════════════════════════════════════════════════════════
#  Selección del motor
# ══════════════════════════════════════════════════════════════════════════

_BACKEND: Optional[TerminalBackend] = None
# En el boot varios hilos piden backend() a la vez (reconcile, pollers): sin
# lock, cada uno fabricaba SU instancia del motor — con motores con estado
# propio eso duplicaba mundos de terminales (cards negras, 2026-08-02).
_BACKEND_LOCK = threading.Lock()


def backend() -> TerminalBackend:
    """El motor de terminales activo. ÚNICO punto de selección: el resto del
    código pide `backend()` y no sabe con qué está hablando.

    Desde 2026-08-06 el motor es UNO: tmux. Los motores de la app nativa de
    Windows (ConPTY in-proc, termhost, motor Rust) se fueron con la app; la
    indirección queda porque es el punto de inyección de los tests
    (`set_backend`) y la costura por si algún día vuelve a haber otro motor."""
    global _BACKEND
    if _BACKEND is None:
        with _BACKEND_LOCK:
            if _BACKEND is None:
                _BACKEND = TmuxBackend()
    return _BACKEND


def set_backend(nuevo: Optional[TerminalBackend]) -> None:
    """Inyección para los tests. None restaura el default."""
    global _BACKEND
    _BACKEND = nuevo
