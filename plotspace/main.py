import asyncio
import os
import sys
from contextlib import asynccontextmanager

# ANTES de cualquier print del arranque: la consola de Windows usa cp1252 y un
# solo carácter fuera de ASCII (el banner, una tilde) levanta UnicodeEncodeError
# DENTRO del lifespan de FastAPI — que aborta el arranque entero. Ver
# core/consola.py.
from plotspace.core.consola import asegurar_salida_estandar

asegurar_salida_estandar()

from datetime import datetime

from dotenv import load_dotenv
from fastapi import FastAPI

# Cargar variables de entorno desde plotspace/.env antes de cualquier import que las use
_env_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.env')
load_dotenv(_env_path)
# …y desde <data>/.env: ahí guarda sus claves la app instalada / el contenedor
# (p. ej. la de Groq), porque es lo único que sobrevive a un update de la imagen.
# Sin pisar: lo del entorno y lo de plotspace/.env ganan.
from plotspace.core.datadir import ruta_data as _ruta_data
load_dotenv(_ruta_data('.env'))

# Asegurar que el directorio raíz esté en el path para imports absolutos
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi import WebSocket, WebSocketDisconnect

from plotspace.core import estaticos, idioma_ui
from plotspace.core.database import init_db
from plotspace.core.events import broadcaster
from plotspace.routers import agentes, archivos, browser, conversacion, cuentas, fs, live, memory, publicar, review, orchestrator, projects, projects_files, rutinas, servicios, system, tasks, terminals, voice, workspace

# Referencias a los background tasks del startup: asyncio solo guarda weakrefs
# a las tasks, así que sin esto el GC podía recogerlas a mitad de ejecución.
_dev_detect_task = None
_bg_tasks: list = []


@asynccontextmanager
async def lifespan(app):
    """Ciclo de vida del server: startup → yield → shutdown. Reemplaza los
    @app.on_event('startup'/'shutdown') deprecados de FastAPI."""
    await _startup()
    yield
    await _shutdown()


app = FastAPI(
    title="JARVIS",
    description="Dashboard local para orquestar agentes de IA",
    version=system.leer_version_disco(),   # fuente única: archivo VERSION
    lifespan=lifespan,
    # No API pages: nobody here uses them and they load their scripts from a CDN.
    docs_url=None, redoc_url=None, openapi_url=None,
)

# Sin CORSMiddleware A PROPÓSITO: la UI es same-origin (este mismo server la
# sirve), así que no necesita CORS. Con él, cualquier página de otro puerto local
# (un dev server con código de terceros) o de la LAN podía LEER la API con
# credentials. Las mutaciones las cuida el chequeo de Origin del middleware http.

init_db()


# ─── Startup ──────────────────────────────────────────────────────────────────

async def _startup():
    global _dev_detect_task

    # 0. Executor default más amplio. El default de Python es min(32, CPUs+4)
    #    — con 4 CPUs son 8 threads, que se agotan rápido entre tareas
    #    bloqueantes concurrentes (subprocess, archivos, etc.) y dejan al
    #    resto en cola (input lag). 32 da margen sin costo apreciable.
    from concurrent.futures import ThreadPoolExecutor
    asyncio.get_event_loop().set_default_executor(
        ThreadPoolExecutor(max_workers=32, thread_name_prefix='jarvis')
    )

    jarvis_auth.imprimir_banner()

    # 0.7 Salud del event loop. Si el server arrancó SIN `--loop asyncio` quedó en
    #     uvloop, que en este entorno (WSL2 + Py3.14) traba el loop ~0.4-1s de
    #     forma periódica bajo el workload subprocess/PTY → corta el eco de TODAS
    #     las terminales a la vez. Antes era SILENCIOSO; ahora se grita acá y se
    #     expone en /version (el frontend ofrece reiniciar). Ver
    #     system.nombre_event_loop / _comando_uvicorn.
    _loop = system.nombre_event_loop()
    if _loop == 'uvloop':
        print('[startup] ⚠️  EVENT LOOP = uvloop — el tipeo de las terminales se '
              'cortará ~0.4-1s cada tanto. Reiniciá con `python -m plotspace` (o '
              '`--loop asyncio`, o el botón "Actualizar ahora" de la UI).')
    else:
        print(f'[startup] event loop = {_loop} ✓ (sin stall)')

    # 0.8 Provenance del enjambre: repoblar el libro de ediciones desde el
    #     snapshot. El "Actualizar ahora" reemplaza el proceso (os.execv) y la
    #     memoria se va entera — sin esto, cada update apagaba de golpe TODOS los
    #     íconos de vínculo de las cards y dejaba al overlay sin nada que
    #     mostrar, con los agentes todavía escribiendo los mismos archivos.
    try:
        from plotspace.core import provenance as _prov
        _n = _prov.cargar_snapshot()
        if _n:
            print(f'[startup] provenance: {_n} ediciones recuperadas del snapshot')
        from plotspace.core import territorio as _terr
        _nt = _terr.cargar_snapshot()
        if _nt:
            print(f'[startup] territorio: {_nt} reclamos recuperados del snapshot')
    except Exception as e:
        print(f'[startup] provenance/territorio: snapshot no recuperado ({e})')

    # 1. Voz: el modelo local NO se carga al arrancar (~1 GB residente para algo que
    #    quizás no se use): lo pide la tecla de voz (/api/voice/prewarm) y el
    #    vigilante lo descarga tras WHISPER_IDLE_UNLOAD s de ocio. Con
    #    WHISPER_PRELOAD=on se carga igual, después de que arranquen los CLIs (o a
    #    los 90 s) para no pelearles la CPU, y en su proceso, nunca en éste.
    async def _precargar_voz():
        try:
            await asyncio.wait_for(terminals.reconcile_listo.wait(), timeout=90)
        except asyncio.TimeoutError:
            pass
        try:
            await voice.prewarm()
        except Exception as e:
            print(f'[startup] voz: no se pudo precargar el modelo: {e}')
    if os.getenv('WHISPER_PRELOAD', 'off').strip().lower() in ('on', '1', 'true', 'yes'):
        _bg_tasks.append(asyncio.create_task(_precargar_voz()))
    _bg_tasks.append(asyncio.create_task(voice.vigilar_ocio_whisper()))

    # 1b. UI files read, hashed and gzipped in a thread: the first page load
    #     finds them in memory (core/estaticos.py).
    _bg_tasks.append(asyncio.create_task(asyncio.to_thread(_workspace.precalentar)))

    # 2. Reconciliar sesiones tmux en background — no bloquea el startup
    _bg_tasks.append(asyncio.create_task(terminals.reconciliar_sesiones_tmux()))

    # 2a. Una copia del repo bajo /tmp (scratchpad, checkout de prueba) NO
    #     instala hooks en el settings del USUARIO: cuando la copia se borra,
    #     el hook queda apuntando a la nada (2026-09-25: así se trabaron los
    #     prompts de Claude Code). Ver hooks_cli.raiz_es_efimera.
    try:
        from plotspace.core import hooks_cli as _hc0
        _raiz_efimera = _hc0.raiz_es_efimera(
            os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))
    except Exception:
        _raiz_efimera = False
    if _raiz_efimera:
        print('[startup] repo bajo un directorio temporal: no instalo hooks de CLI')

    # 2b. Instalar el SessionStart hook de claude (idempotente): captura el
    #     session-id VIVO en cada arranque para que --resume traiga el transcript
    #     actual (claude rota el .jsonl al compactar). Ver [[persistencia-resume-terminales]].
    try:
        from plotspace.core import hooks_cli as _hc
        _raiz_hook = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
        _settings = os.path.join(os.path.expanduser('~'), '.claude', 'settings.json')
        if not _raiz_efimera and terminals.asegurar_session_hook(
                _settings, _hc.comando_session_hook(_raiz_hook)):
            print('[startup] SessionStart hook de claude instalado')
    except Exception as e:
        print(f'[startup] no pude instalar el session hook: {e}')

    # 2c. Instalar los hooks de PROVENANCE (idempotente): PostToolUse registra
    #     cada edición REAL y PreToolUse frena la sobrescritura destructiva. Es
    #     el reemplazo del parseo de panes, que quedó ciego cuando el CLI pasó a
    #     resúmenes colapsados sin nombre de archivo (0 ops detectadas en 4,8 MB
    #     de log). Sin esto no hay propiedad, ni guard de commits, ni conflictos.
    try:
        from plotspace.core import hooks_cli
        _raiz = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
        _settings = os.path.join(os.path.expanduser('~'), '.claude', 'settings.json')
        if not _raiz_efimera and hooks_cli.asegurar_hooks_provenance(
                _settings, hooks_cli.comando_hook(_raiz)):
            print('[startup] hooks de provenance del enjambre instalados')
    except Exception as e:
        print(f'[startup] no pude instalar los hooks de provenance: {e}')

    # 2c-bis. The Chat view of the terminals: its live-text files of the last run, and its
    #     hooks, only the ones the installed Claude Code knows (core/conversacion).
    from plotspace.core.conversacion import sala, vivo
    vivo.limpiar()
    _bg_tasks.append(asyncio.create_task(asyncio.to_thread(
        sala.preparar, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')), _raiz_efimera)))

    # 2d. Adaptador de provenance de opencode (plugin JS): opencode NO dispara el
    #     hook de Claude, así que sin esto sus ediciones son invisibles para el
    #     enjambre (fantasma: sin propiedad, sin colisiones, sin jv estado).
    #     Idempotente, best-effort. Codex va aparte (tailer del rollout).
    try:
        from plotspace.core import cli_adapters
        _raiz_oc = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
        if not _raiz_efimera and cli_adapters.asegurar_opencode_plugin(_raiz_oc):
            print('[startup] plugin de provenance de opencode instalado')
        if not _raiz_efimera and cli_adapters.asegurar_qwen_hook(_raiz_oc):
            print('[startup] hook de provenance de qwen instalado')
        if not _raiz_efimera and cli_adapters.asegurar_antigravity_hook(_raiz_oc):
            print('[startup] hook de provenance de Antigravity instalado')
    except Exception as e:
        print(f'[startup] no pude instalar los adaptadores de CLI: {e}')

    # 4.1 Acotar task_events (insert-only, antes crecía sin techo)
    try:
        from plotspace.core.database import purgar_task_events
        purgar_task_events()
    except Exception as e:
        print(f'[startup] purgar_task_events falló: {e}')

    # 5. Mailbox entre agentes: watcher que entrega mensajes en vivo
    from plotspace.core.mailbox import vigilar_mailboxes
    _bg_tasks.append(asyncio.create_task(vigilar_mailboxes()))

    # 6. Detección de dev servers de agentes → auto-abre el Web Preview
    from plotspace.core.dev_detect import poller_dev_servers
    _dev_detect_task = asyncio.create_task(poller_dev_servers())

    # 7. Detección de "terminó / espera respuesta" de agentes → sonidos en UI.
    #    Antes del poll, RECONCILIAR el estado desde los panes vivos: tras un
    #    reload por actualización _estados queda vacío y una terminal que ya venía
    #    trabajando quedaría atrapada en 'arrancando' (nunca 'trabajando'). El
    #    reconcile la siembra correcta; recién después arranca el poller (sin
    #    carrera). No bloquea el startup (es un bg task).
    _bg_tasks.append(asyncio.create_task(agentes.al_arrancar()))
    from plotspace.core.agent_watch import poller_agentes, reconciliar_al_boot

    async def _reconciliar_y_pollear_agentes():
        await reconciliar_al_boot()
        await poller_agentes()
    _bg_tasks.append(asyncio.create_task(_reconciliar_y_pollear_agentes()))
    # Agentes que te necesitan en CUALQUIER proyecto (espera/bloqueo/error/límite):
    # escucha los eventos por proyecto y los anuncia global (core/atencion.py).
    from plotspace.core import atencion
    atencion.registrar_listener()
    # Línea de tiempo de la barra lateral (core/actividad.py → GET /api/actividad).
    # Fuera de pytest: el broadcaster es un singleton y los tests que emiten
    # eventos escribirían en el data/actividad.jsonl real.
    if not os.environ.get('PYTEST_CURRENT_TEST'):
        from plotspace.core import actividad
        actividad.registrar_listener()

    # 8. Agents Live: tracking de archivos por agente + propiedad/permisos
    from plotspace.core.agent_live import poller_live
    _bg_tasks.append(asyncio.create_task(poller_live()))

    # 9. FE Watch: cambió el frontend / reinició el server → el browser se
    #    recarga solo (nadie vuelve a pedir F5)
    from plotspace.core.fe_watch import poller_frontend
    _bg_tasks.append(asyncio.create_task(poller_frontend()))

    # 10. Sentinel-file: cierre estructurado de tareas (determinista, multi-CLI)
    from plotspace.core.sentinel import poller_sentinel
    _bg_tasks.append(asyncio.create_task(poller_sentinel()))

    # 11b. Codex Watch: tailea el rollout JSONL de cada Codex → provenance. Codex
    #      edita con apply_patch (fuera del gate de los hooks), así que sin esto es
    #      un fantasma para el enjambre (sin propiedad, colisiones, jv estado).
    #      Apagable con CODEX_WATCH=off.
    from plotspace.core.codex_watch import poller_codex
    _bg_tasks.append(asyncio.create_task(poller_codex()))

    # 12. Janitor (30 min): backup de la DB, foto del WIP, INDEX de memoria,
    #     clientes tmux huérfanos (y al boot, los logs por-terminal legado)
    from plotspace.core.mantenimiento import poller_janitor
    _bg_tasks.append(asyncio.create_task(poller_janitor()))

    # 13. Snapshot de shells: guarda el scrollback de las terminales SHELL para
    #     restaurar su historial visual tras un corte de luz (los CLIs reanudan
    #     su conversación solos; un shell no, así que se re-imprime el snapshot).
    from plotspace.core.terminal_snapshot import poller_snapshots
    _bg_tasks.append(asyncio.create_task(poller_snapshots()))

    # 13b. Rutinas de los Agentes (core/rutinas.py): cada 15 s dispara las de
    #      horario / una vez vencidas (encoladas en la cola del agente; lo que
    #      se perdió con Jarvis apagado se saltea). Y las Vigilancias
    #      (core/vigilancias.py): correo por IMAP y páginas, sin tokens de modelo.
    from plotspace.core.rutinas import poller_rutinas
    _bg_tasks.append(asyncio.create_task(poller_rutinas()))
    from plotspace.core.vigilancias import poller_vigilancias
    _bg_tasks.append(asyncio.create_task(poller_vigilancias()))

    # 14. Cazador de STALLS del event loop (deep work 2026-07-11, 2ª vuelta):
    #     la telemetría del update real probó un bloqueo SÍNCRONO de ~4.0s del
    #     loop (lag=3980ms, CPU 28% → algo ESPERÓ un lock/IO en el thread del
    #     loop, alineado 1:1 con la ventana muda del scroll del usuario). Este
    #     latido re-arma un timer de faulthandler cada 0.5s; si el loop no late
    #     por ≥2s, el timer vence y vuelca el STACK de TODOS los threads a
    #     data/diag_stall.log — el stack del MainThread firma al culpable con
    #     archivo:línea. OPT-IN (JARVIS_DIAG_STALL=on) desde 2026-12: es una
    #     herramienta de diagnóstico, no algo para correr siempre.
    async def _cazador_stalls():
        import faulthandler
        import time
        from plotspace.core.datadir import ruta_data
        # Apagado salvo JARVIS_DIAG_STALL=on. (La suite de tests lo fuerza off: el
        # watchdog de faulthandler vuelca los stacks de TODOS los threads SIN el
        # GIL, y con un test lento se pisa con threads que mutan frames →
        # segfault nativo intermitente.)
        if os.environ.get('JARVIS_DIAG_STALL', 'off').lower() != 'on':
            return
        try:
            f = open(ruta_data('diag_stall.log'), 'a')
        except OSError as e:
            print(f'[diag-stall] sin log: {e}')
            return
        ultimo_tam = os.fstat(f.fileno()).st_size
        while True:
            try:
                # ¿Hubo un dump mientras estábamos clavados? Sellarlo con hora
                # (faulthandler escribe crudo al fd, sin timestamps propios).
                tam = os.fstat(f.fileno()).st_size
                if tam > ultimo_tam:
                    f.write(f'\n^^^ stall del event loop detectado — sellado '
                            f'{datetime.now().isoformat()} (epoch {time.time():.3f})\n\n')
                    f.flush()
                    ultimo_tam = os.fstat(f.fileno()).st_size
                faulthandler.dump_traceback_later(2.0, file=f)
            except Exception:
                pass
            await asyncio.sleep(0.5)
    _bg_tasks.append(asyncio.create_task(_cazador_stalls()))


async def _shutdown():
    # Los Agentes: cortar los turnos en curso y cerrar sus navegadores.
    try:
        await asyncio.wait_for(agentes.cerrar_todo(), timeout=10)
    except Exception:
        pass
    # El libro del enjambre, a disco: un Ctrl+C o un SIGTERM no tienen por qué
    # dejar ciegos a los agentes. (El re-exec del updater NO pasa por acá —
    # execv no corre el shutdown de lifespan — así que lo guarda `_reexec()`.)
    try:
        from plotspace.core import provenance as _prov
        _prov.guardar_snapshot()
        from plotspace.core import territorio as _terr
        _terr.guardar_snapshot()
        from plotspace.core import autoria as _aut
        _aut.guardar()
    except Exception:
        pass


# ─── Archivos estáticos ────────────────────────────────────────────────────────
# Todo el árbol frontend/ en /static; el HTML referencia rutas reales (frontend
# organizado por sección: shell/, shared/, sections/<x>/). Sale comprimido,
# versionado por contenido y cacheado sin quedar viejo: core/estaticos.py.
# Una URL de DIRECTORIO ('/static/<demo>/') sirve su index.html: los agentes
# anuncian sus demos así y el iframe del Web Preview recibía 404 (pedido del
# usuario 2026-07-11).
# Mounted BEFORE the routers: routes are matched in order, and a page load asks
# for ~100 files.
FRONTEND = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'frontend')
_estaticos = estaticos.Estaticos(FRONTEND)
_workspace = estaticos.Pagina(_estaticos, 'shell/workspace.html')
app.mount("/static", _estaticos, name="static")


# ─── Routers ──────────────────────────────────────────────────────────────────

app.include_router(live.router)
app.include_router(projects.router)
app.include_router(projects_files.router)
app.include_router(archivos.router)  # …/files: raw, buscar, mover, borrar con deshacer
app.include_router(fs.router)        # /api/fs: explorador de carpetas (picker de proyecto)
app.include_router(terminals.router)
app.include_router(workspace.router)
app.include_router(orchestrator.router)
app.include_router(voice.router)
app.include_router(tasks.router)
app.include_router(conversacion.router)  # /ws/conversacion + /api/terminals/{id}/conversacion: the Chat of a terminal
app.include_router(memory.router)
app.include_router(review.router)
app.include_router(publicar.router)  # /api/projects/{id}/publicar: commit, push, PR, checks, merge, release
app.include_router(system.router)   # /api/system: versión + reinicio in-app (re-exec in place)
app.include_router(cuentas.router)  # /api/cuentas: vincular/switchear cuentas de CLIs
app.include_router(servicios.router)  # /api/projects/{id}/servicios, /api/servicios: correr el proyecto
app.include_router(browser.router)  # /ws/browser: Browser server-side (Chromium + screencast)
app.include_router(agentes.router)  # /api/bots + /ws/bots: Agentes persistentes (chat, computadora, MCP)
app.include_router(rutinas.router)  # /api/bots/{id}/rutinas, /api/rutinas, /api/correo, POST /hooks/{token}
from plotspace.routers import agentes_computadora  # noqa: E402
app.include_router(agentes_computadora.router)  # /api/computadora + escritorio virtual, recibos, delegaciones

# ─── Who gets in: token, Host and Origin (core/auth.py) ──────────────────────

from fastapi import Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from starlette.datastructures import MutableHeaders
from urllib.parse import parse_qs, quote, urlencode
from plotspace.core import auth as jarvis_auth


# Headers de seguridad aplicados a TODA respuesta HTTP (defensa en profundidad):
# - nosniff: el browser no adivina el Content-Type (evita que un .md/.txt se
#   ejecute como HTML/JS).
# - X-Frame-Options SAMEORIGIN + frame-ancestors 'self': nadie EXTERNO puede
#   embeber Jarvis en un iframe (anti-clickjacking del workspace). No afecta a
#   Jarvis embebiendo OTROS sitios (eso lo gobiernan los headers del hijo).
# - Referrer-Policy no-referrer: ninguna URL de Jarvis viaja en el header
#   Referer hacia afuera cuando el preview carga un sitio externo.
# No `script-src` yet: the page still has a few inline scripts and one inline
# handler. Nothing comes from outside, so a hash or nonce policy is possible.
SECURITY_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': "frame-ancestors 'self'",
    'Referrer-Policy': 'no-referrer',
}

# Tope de tamaño de request (256 MB). Cubre uploads/zip; el editor y la API real
# mandan payloads chicos. Configurable por env para casos legítimos grandes.
try:
    MAX_BODY_BYTES = int(os.environ.get('JARVIS_MAX_BODY_MB', '256')) * 1024 * 1024
except ValueError:
    MAX_BODY_BYTES = 256 * 1024 * 1024


def _body_demasiado_grande(content_length) -> bool:
    """True si el header Content-Length supera el tope. Ausente/no-numérico → no
    se puede pre-chequear acá: lo corta el LimiteBodyMiddleware contando bytes."""
    if not content_length or not str(content_length).isdigit():
        return False
    return int(content_length) > MAX_BODY_BYTES


class _BodyDemasiadoGrande(Exception):
    """Se levanta cuando el body supera MAX_BODY_BYTES contando bytes reales."""


class LimiteBodyMiddleware:
    """Middleware ASGI que envuelve `receive` y cuenta los BYTES REALES del body
    a medida que llegan, cortando en MAX_BODY_BYTES — funcione o no el header
    Content-Length (un upload chunked sin Content-Length esquivaba el chequeo del
    middleware http y Starlette spool-eaba las partes-archivo a /tmp sin tope =
    disk-fill / caída del server). Al exceder levanta _BodyDemasiadoGrande, que el
    exception handler convierte en 413; el parser deja de leer → el spool queda
    acotado al límite. Lee MAX_BODY_BYTES del módulo en cada request (testeable)."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            return await self.app(scope, receive, send)
        total = 0
        limite = MAX_BODY_BYTES

        async def receive_contado():
            nonlocal total
            message = await receive()
            if message.get("type") == "http.request":
                total += len(message.get("body", b"") or b"")
                if total > limite:
                    raise _BodyDemasiadoGrande()
            return message

        return await self.app(scope, receive_contado, send)


app.add_middleware(LimiteBodyMiddleware)


@app.exception_handler(_BodyDemasiadoGrande)
async def _handler_body_grande(request: Request, exc: _BodyDemasiadoGrande):
    return JSONResponse(status_code=413, content={'detail': 'Cuerpo demasiado grande'})


# Open without the token: Docker's healthcheck, the icon and manifest, /static (the
# frontend's code is public and the page that asks for the token uses its colors),
# that page's form, and the automations' webhook, whose URL is the credential.
def _exenta_de_token(path: str) -> bool:
    return (path in ('/api/health', '/favicon.ico', '/manifest.webmanifest', jarvis_auth.RUTA_ACCESO)
            or path.startswith('/static/')
            or jarvis_auth.es_ruta_webhook(path))


class GuardiaMiddleware:
    """Every HTTP request goes through here: access token, Host, body size and
    Origin; every response leaves with SECURITY_HEADERS. Plain ASGI on purpose
    (not `@app.middleware('http')`): that wrapper runs each request in an extra
    task and re-streams the body, a cost the 100 files of a page load pay."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)
        cookie = None     # set when the person came in through the ?token= link

        async def enviar(mensaje):
            if mensaje['type'] == 'http.response.start':
                cab = MutableHeaders(scope=mensaje)
                for k, v in SECURITY_HEADERS.items():
                    cab.setdefault(k, v)
                if cookie:
                    cab.append('set-cookie', cookie)
            await send(mensaje)

        resp, cookie = _revisar(Request(scope))
        await (resp or self.app)(scope, receive, enviar)


def _revisar(request: Request):
    """(response that cuts the request short | None, cookie to set | None)."""
    # The served path, not `request.url`: that one is built with the Host, which the
    # other side writes.
    path, metodo = request.scope['path'], request.method
    # The Host is part of the question: a domain that resolves to 127.0.0.1 (DNS
    # rebinding) is not this machine, so it needs the token like any stranger.
    client = request.client.host if request.client else ''
    permitido, con_token = jarvis_auth.acceso_por_token(
        client, request.headers, request.cookies, request.query_params,
        request.scope.get('http_version'))
    if not permitido and not _exenta_de_token(path):
        if path.startswith('/api/') or metodo not in ('GET', 'HEAD'):
            return JSONResponse(status_code=401, content={'detail': 'Falta el token de acceso'}), None
        return _pagina_acceso(_sin_token(request), error=bool(request.query_params.get('token'))), None
    # Tope de body ANTES de leerlo: un POST multipart de varios GB (upload /
    # upload-zip) llenaba /tmp o reventaba la RAM de uvicorn (Starlette spool-ea
    # las partes-archivo sin cuota). Rechazar por Content-Length cubre TODOS los
    # endpoints de una. (auditoría 2ª pasada — DoS)
    if _body_demasiado_grande(request.headers.get('content-length')):
        return JSONResponse(status_code=413, content={'detail': 'Cuerpo demasiado grande'}), None
    # CSRF: una mutación disparada por una web maliciosa viaja con Origin
    # cross-site → afuera. Origin ausente = curl o same-origin → permitido.
    if (path.startswith('/api/')
            and metodo not in ('GET', 'HEAD', 'OPTIONS')
            and not jarvis_auth.origen_permitido(request.headers.get('origin'),
                                                 jarvis_auth.hosts_extra(),
                                                 host=request.headers.get('host', ''),
                                                 confiar_host=con_token)):
        return JSONResponse(status_code=403, content={'detail': 'Origin no permitido'}), None
    if not (con_token and request.query_params.get('token')):
        return None, None
    # Came in with the ?token= link: the browser remembers it and the page loads again
    # without the token in the address bar.
    resp = None
    if metodo == 'GET' and not path.startswith('/api/'):
        resp = RedirectResponse(_sin_token(request), status_code=303)
    return resp, _galleta_acceso(request)


def _sin_token(request: Request) -> str:
    resto = [(k, v) for k, v in request.query_params.multi_items() if k != 'token']
    return jarvis_auth.destino_seguro(quote(request.scope['path']) + (('?' + urlencode(resto)) if resto else ''))


def _galleta_acceso(request: Request) -> str:
    """The Set-Cookie that makes this browser remember the token for a year."""
    por_https = (request.headers.get('x-forwarded-proto') or request.url.scheme).split(',')[0].strip() == 'https'
    r = Response()
    r.set_cookie(jarvis_auth.TOKEN_COOKIE, jarvis_auth.token_actual(),
                 max_age=60 * 60 * 24 * 365, httponly=True, samesite='lax', secure=por_https, path='/')
    return r.headers['set-cookie']


def _pagina_acceso(ir: str, error: bool = False) -> HTMLResponse:
    return HTMLResponse(jarvis_auth.pagina_login_html(ir, error), status_code=401,
                        headers={'Cache-Control': 'no-store'})


app.add_middleware(GuardiaMiddleware)


# ─── Páginas HTML ─────────────────────────────────────────────────────────────

_MAX_FORM_ACCESO = 8 * 1024


@app.post(jarvis_auth.RUTA_ACCESO)
async def entrar_con_token(request: Request):
    """The form where a person types the token. A POST keeps it out of the address
    bar, the history and the proxies' logs. Anyone can call it: read little."""
    cuerpo = b''
    async for trozo in request.stream():
        cuerpo += trozo
        if len(cuerpo) > _MAX_FORM_ACCESO:
            return JSONResponse(status_code=413, content={'detail': 'Cuerpo demasiado grande'})
    campos = parse_qs(cuerpo.decode('utf-8', 'replace'))
    ir = jarvis_auth.destino_seguro(campos.get('ir', ['/'])[0])
    if not jarvis_auth.token_valido(campos.get('token', [''])[0].strip()):
        return _pagina_acceso(ir, error=True)
    return RedirectResponse(ir, status_code=303, headers={'set-cookie': _galleta_acceso(request)})


def destino_inicio(proyectos, evitar=None) -> str:
    """A dónde lleva `/`: el workspace del último proyecto abierto (no
    archivado), o el arranque «Nuevo proyecto» si no hay ninguno. Pura:
    `proyectos` = [{id, seccion, ultimo_acceso}]. `evitar` = un id que no se
    pudo cargar (el workspace vuelve con `/?evitar=<id>`): sin esto, un
    proyecto roto que es el último abierto sería un bucle de redirects.
    (La home con la grilla de proyectos se eliminó en 2026-12: la barra lateral
    ya los lista.)"""
    vivos = [p for p in (proyectos or [])
             if (p.get('seccion') or 'active') != 'archived'
             and str(p.get('id')) != str(evitar)]
    if not vivos:
        return '/workspace?launcher=nuevo'
    ultimo = max(vivos, key=lambda p: (p.get('ultimo_acceso') or '', p.get('id') or 0))
    return f"/workspace?id={ultimo['id']}"


def _proyectos_para_inicio() -> list:
    from plotspace.core.database import get_db
    conn = get_db()
    try:
        return [dict(r) for r in conn.execute(
            'SELECT id, seccion, ultimo_acceso FROM projects').fetchall()]
    finally:
        conn.close()


@app.get("/")
async def pagina_home(request: Request, evitar: str = ''):
    try:
        proyectos = await asyncio.to_thread(_proyectos_para_inicio)
    except Exception as e:
        print(f'[inicio] no pude leer los proyectos: {e}')
        proyectos = []
    destino = destino_inicio(proyectos, evitar or None)
    # El modo observador de QA (`?qa=1`: no roba ni redimensiona el attach del
    # usuario) tiene que sobrevivir al redirect.
    if 'qa' in request.query_params:
        destino += '&qa=1'
    return RedirectResponse(destino, status_code=307)


@app.get("/workspace")
async def pagina_workspace(request: Request):
    return await _workspace.responder(request.headers, request.method,
                                      extra=cabeza_workspace(idioma_ui.actual(), request.query_params.get('id', '')))


def cabeza_workspace(lang: str, project_id: str) -> str:
    """What only the server knows, for the <head> of the workspace. PURE.
    - the language it has for the texts born here: the page reports its own only
      if it is another (one request less per load);
    - what the page is going to ask for anyway, so it travels while the scripts
      load: the project, the project list and, in English, the dictionary."""
    partes = [f'<meta name="jw-idioma" content="{"en" if lang == "en" else "es"}">']
    if project_id.isdigit():
        partes += [f'<link rel="preload" as="fetch" crossorigin href="{u}">'
                   for u in (f'/api/workspace/{int(project_id)}/state', '/api/projects')]
    if lang == 'en':
        partes.append('<link rel="preload" as="script" href="/static/shared/i18n-dict.js">')
    return '\n  '.join(['', *partes]) + '\n'


@app.get("/api/health")
async def health():
    """Health check liviano. Solo confirma que el proceso responde."""
    return {'status': 'ok'}


@app.get("/favicon.ico")
async def favicon(request: Request):
    # Fallback multiresolución (16/32/48) para navegadores sin soporte de favicon SVG
    # y para requests directos a la raíz. El SVG se sirve vía /static/shared/favicon.svg.
    return await _archivo(request, 'shared/favicon.ico', 'public, max-age=86400')


@app.get("/manifest.webmanifest")
async def manifest(request: Request):
    # Web App Manifest servido desde la RAÍZ (scope "/") para que Jarvis sea
    # instalable como app standalone: en ese modo el navegador corre sin barra de
    # pestañas ni omnibox y —clave— SIN el botón nativo de "salir de pantalla
    # completa" de Chrome (ese ✕ que aparece al llevar el mouse arriba en F11).
    return await _archivo(request, 'manifest.webmanifest')


async def _archivo(request: Request, ruta: str, cache: str = estaticos.REVALIDAR):
    r = await asyncio.to_thread(_estaticos.recurso, ruta)
    if r is None:
        return JSONResponse(status_code=404, content={'detail': 'No existe'})
    return estaticos.responder(r, request.headers, request.method, cache)


# ─── WebSocket de eventos por proyecto ───────────────────────────────────────

@app.websocket("/ws/events/{project_id}")
async def ws_events(websocket: WebSocket, project_id: int):
    """Canal de eventos en tiempo real para el workspace.
    Broadcasts: task_event, agentes_update, orquestador_mensaje, …"""
    # El middleware http NO corre para websockets: Origin anti CSWSH.
    ok, codigo = jarvis_auth.ws_permitido(websocket)   # token (from outside this machine) + Origin
    if not ok:
        await websocket.close(code=codigo)
        return
    if not await broadcaster.connect(websocket, project_id):
        return   # tope global de WS alcanzado (el broadcaster ya cerró el socket)
    try:
        # Primer mensaje: boot_id del proceso. El cliente compara al
        # reconectar — distinto = server reiniciado → se recarga solo.
        from plotspace.core.fe_watch import BOOT_ID
        await websocket.send_json({'type': 'hola', 'boot_id': BOOT_ID})
        while True:
            # Mantener la conexión viva esperando mensajes del cliente (ping/pong)
            await websocket.receive_text()
    except (WebSocketDisconnect, asyncio.CancelledError):
        pass
    except Exception:
        pass
    finally:
        broadcaster.disconnect(websocket, project_id)
