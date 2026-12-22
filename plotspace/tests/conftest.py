"""Aislamiento global de los tests.

dev_detect persiste detectados/descartadas a data/dev_servers.json para
sobrevivir reinicios; los tests NO deben escribir ni leer el archivo real del
workspace (contaminarían el estado del server vivo con entradas fake).

Lo mismo, y peor, con la DB: un test que llame a `swarm_cli.enviar` escribe
mensajes de mentira en `data/jarvis.db` — y esos mensajes le aparecen DESPUÉS a
un agente de verdad en su `jv inbox`. Pasó (2026-07-25: cinco filas 'hola' de
Frontend a Backend en la DB del workspace vivo). Por eso la DB también se aísla
para TODA la suite."""
import atexit
import os
import shutil
import tempfile

import pytest

# A home of its own, before importing anything of plotspace: starting the app in a
# test installs hooks in ~/.claude/settings.json and rotates ~/.jarvis-backups, so
# running the suite threw the person's real backups away.
os.environ['HOME'] = os.environ['USERPROFILE'] = tempfile.mkdtemp(prefix='jarvis-tests-home-')
atexit.register(shutil.rmtree, os.environ['HOME'], ignore_errors=True)

# El cazador de stalls de main.py (faulthandler.dump_traceback_later) vuelca los
# stacks de todos los threads sin el GIL: con tests lentos provocaba segfaults
# intermitentes (exit 139) en la suite. En tests no hace falta.
os.environ.setdefault('JARVIS_DIAG_STALL', 'off')


@pytest.fixture(scope='session')
def _db_plantilla(tmp_path_factory):
    """Una DB con el esquema creado, UNA sola vez por corrida. Los tests reciben
    una copia (copiar el archivo sale más barato que correr init_db 1000 veces)."""
    import plotspace.core.database as db
    ruta = tmp_path_factory.mktemp('db-plantilla') / 'plantilla.db'
    original = db.DB_PATH
    db.DB_PATH = str(ruta)
    try:
        db.init_db()
    finally:
        db.DB_PATH = original
    return str(ruta)


@pytest.fixture(autouse=True)
def _db_aislada(tmp_path, monkeypatch, _db_plantilla):
    """Ningún test escribe en la DB del workspace vivo.

    Cada test arranca con una DB VACÍA pero con el esquema completo, así que el
    código bajo test encuentra sus tablas y ninguna fila de mentira sobrevive al
    test. Un fixture propio del test que pise `DB_PATH` sigue funcionando (corre
    después de este)."""
    import shutil
    import plotspace.core.database as db
    destino = tmp_path / 'jarvis-test.db'
    shutil.copy(_db_plantilla, destino)
    monkeypatch.setattr(db, 'DB_PATH', str(destino))


@pytest.fixture(autouse=True)
def _dev_detect_persistencia_aislada(tmp_path, monkeypatch):
    import plotspace.core.dev_detect as dd
    monkeypatch.setattr(dd, '_PERSIST_PATH', str(tmp_path / 'dev_servers.json'))
    monkeypatch.setattr(dd, '_persist_cargado', True)   # no cargar el archivo real
    monkeypatch.setattr(dd, '_persist_ultimo', None)


@pytest.fixture(autouse=True)
def _autoria_aislada(tmp_path, monkeypatch):
    """El libro de autoría de Review (core/autoria) nunca lee ni escribe el
    data/review-autoria.json real: cada test arranca con el libro vacío."""
    import plotspace.core.autoria as au
    au.reset()
    monkeypatch.setattr(au, 'ruta_libro', lambda: str(tmp_path / 'review-autoria.json'))
    # Lo mismo con los snapshots del enjambre: un test que corre el shutdown de
    # main (TestClient con lifespan) pisaba el swarm-provenance.json del server vivo.
    import plotspace.core.provenance as prov
    import plotspace.core.territorio as terr
    monkeypatch.setattr(prov, 'RUTA_SNAPSHOT', str(tmp_path / 'swarm-provenance.json'))
    monkeypatch.setattr(terr, 'RUTA_SNAPSHOT', str(tmp_path / 'swarm-territorio.json'))
    yield
    au.reset()


@pytest.fixture(autouse=True)
def _proveedores_aislados(tmp_path, monkeypatch):
    """Las compañías conectadas (claves) y las sesiones de OpenCode de la máquina
    nunca entran a la suite: cada test arranca sin nada conectado."""
    import plotspace.core.proveedores as pv
    monkeypatch.setattr(pv, '_ruta', lambda: str(tmp_path / 'proveedores.json'))
    monkeypatch.setattr(pv, 'ruta_auth_opencode', lambda: str(tmp_path / 'opencode-auth.json'))


@pytest.fixture(autouse=True)
def _stt_env_aislado(monkeypatch):
    """La suite no debe depender del plotspace/.env del box: cualquier import de
    plotspace.main corre load_dotenv y, con STT_MOTOR=groq + GROQ_API_KEY reales
    en ese .env, prewarm/transcribe tomarían el camino remoto y los tests del
    motor local fallarían según la máquina. Se neutraliza acá; los tests de
    Groq setean su entorno explícito con monkeypatch (pisa a este fixture)."""
    monkeypatch.delenv('GROQ_API_KEY', raising=False)
    monkeypatch.delenv('STT_MOTOR', raising=False)


@pytest.fixture
def motor_tmux():
    """Fuerza el motor tmux para este test.

    tmux volvió a ser el ÚNICO motor (2026-08-06, se fue con la app de
    Windows), pero declararlo sigue siendo lo correcto: un test que asume en
    silencio cuál es el default deja de probar lo que cree si el default
    cambia algún día.
    """
    from plotspace.core import terminal_backend as _tb
    _tb.set_backend(_tb.TmuxBackend())
    yield
    _tb.set_backend(None)


@pytest.fixture(autouse=True)
def _idioma_ui_aislado(tmp_path, monkeypatch):
    """Los textos del server que dependen del idioma de la UI (core/idioma_ui)
    salen en español en los tests — los asserts históricos están en español —
    y ningún test escribe el data/ui-lang real del workspace vivo."""
    from plotspace.core import idioma_ui
    monkeypatch.setattr(idioma_ui, '_archivo', lambda: str(tmp_path / 'ui-lang'))
    monkeypatch.setattr(idioma_ui, '_actual', 'es')


@pytest.fixture(autouse=True)
def _subidas_aisladas(tmp_path, monkeypatch):
    """What the tests «drop» on a terminal never lands in the real data/subidas."""
    from plotspace.core import subidas
    monkeypatch.setattr(subidas, 'ruta_data', lambda *p: str(tmp_path.joinpath('data-subidas', *p)))


@pytest.fixture(autouse=True)
def _publicar_aislado(tmp_path, monkeypatch):
    """The recorded pull requests (core/publicar_flujo) never touch the real
    data/publicar.json."""
    import plotspace.core.publicar_flujo as F
    monkeypatch.setattr(F, '_ruta_registro', lambda: str(tmp_path / 'publicar.json'))
