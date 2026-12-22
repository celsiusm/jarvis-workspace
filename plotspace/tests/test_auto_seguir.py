"""«Seguir solo después de rotar» (opt-in, ⚙ → Cuentas y uso).

Cuando un agente pega el límite de su cuenta y la auto-rotación lo pasa a otra,
el CLI queda parado en el mensaje de límite hasta que alguien le escriba. Con
este interruptor prendido, Jarvis le escribe «seguí» a ESA terminal — solo
cuando su CLI está en el prompt de entrada (nunca a un menú: bug B1) — y si no
puede, avisa por qué. Apagado por defecto: gasta cuota de la cuenta nueva.
"""
import asyncio
import os
import shutil
import sys
import tempfile
from contextlib import contextmanager

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..'))

from plotspace.core import agent_watch, rotacion_cuentas as _aw


@contextmanager
def _ajustes_aislados(rotacion='on'):
    """data/auto-rotacion y data/auto-seguir en un tmp; AUTO_ROTACION fijada."""
    d = tempfile.mkdtemp(prefix='jarvis_seguir_')
    rr, rs = os.path.join(d, 'auto-rotacion'), os.path.join(d, 'auto-seguir')
    orig = (_aw._ruta_ajuste_rotacion, _aw._ruta_ajuste_seguir, os.environ.get('AUTO_ROTACION'))
    _aw._ruta_ajuste_rotacion = lambda: rr
    _aw._ruta_ajuste_seguir = lambda: rs
    os.environ['AUTO_ROTACION'] = rotacion
    try:
        yield rr, rs
    finally:
        _aw._ruta_ajuste_rotacion, _aw._ruta_ajuste_seguir = orig[0], orig[1]
        if orig[2] is None:
            os.environ.pop('AUTO_ROTACION', None)
        else:
            os.environ['AUTO_ROTACION'] = orig[2]
        shutil.rmtree(d, ignore_errors=True)


# ─── El ajuste ────────────────────────────────────────────────────────────────

def test_seguir_viene_apagado():
    with _ajustes_aislados():
        assert _aw.seguir_guardado() is False
        assert _aw._seguir_tras_rotar_on() is False


def test_seguir_se_guarda_y_necesita_la_rotacion_prendida():
    with _ajustes_aislados() as (_, rs):
        _aw.guardar_seguir(True)
        with open(rs, encoding='utf-8') as f:
            assert f.read() == 'on'
        assert _aw._seguir_tras_rotar_on() is True
        _aw.guardar_rotacion(False)                 # sin rotación no hay a qué seguir
        assert _aw._seguir_tras_rotar_on() is False
        _aw.guardar_rotacion(True)
        _aw.guardar_seguir(False)
        assert _aw._seguir_tras_rotar_on() is False


def test_archivo_raro_cuenta_como_apagado():
    with _ajustes_aislados() as (_, rs):
        with open(rs, 'w', encoding='utf-8') as f:
            f.write('quizás')
        assert _aw.seguir_guardado() is False


def test_endpoint_rotacion_lleva_seguir():
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from plotspace.routers import cuentas

    app = FastAPI()
    app.include_router(cuentas.router)
    c = TestClient(app)
    with _ajustes_aislados() as (_, rs):
        assert c.get('/api/cuentas/rotacion').json() == {'activa': True, 'seguir': False}
        r = c.put('/api/cuentas/rotacion', json={'seguir': True})
        assert r.status_code == 200 and r.json() == {'activa': True, 'seguir': True}
        with open(rs, encoding='utf-8') as f:
            assert f.read() == 'on'
        # Cambiar solo la rotación no toca «seguir» (pero sin rotación no sigue).
        assert c.put('/api/cuentas/rotacion', json={'activa': False}).json() == {'activa': False, 'seguir': True}
        assert _aw._seguir_tras_rotar_on() is False
        assert c.put('/api/cuentas/rotacion', json={}).status_code == 422


# ─── La rotación agenda (o no) el «seguí» ────────────────────────────────────

class _Falsos:
    """Reemplaza lo impuro de _quizas_rotar: firma, switch, WS y la tarea de seguir."""

    def __init__(self):
        self.ws, self.seguir = [], []
        self._orig = {}

    def __enter__(self):
        for nombre, falso in (
            ('debe_rotar', lambda *a, **k: (True, 'Claude usage limit reached', 'fuerte')),
            ('_rotar_cuenta_sync', lambda tipo: {'de': 1, 'a': 2, 'de_label': 'A', 'a_label': 'B'}),
            ('_seguir_tras_rotar', self._seguir),
        ):
            self._orig[nombre] = getattr(_aw, nombre)
            setattr(_aw, nombre, falso)
        self._orig['broadcast'] = _aw.broadcaster.broadcast
        _aw.broadcaster.broadcast = self._broadcast
        _aw._rotacion_terminal.clear()
        return self

    def __exit__(self, *a):
        _aw.broadcaster.broadcast = self._orig.pop('broadcast')
        for nombre, v in self._orig.items():
            setattr(_aw, nombre, v)
        _aw._rotacion_terminal.clear()

    async def _broadcast(self, pid, ev):
        self.ws.append(ev)

    async def _seguir(self, row):
        self.seguir.append(row['tid'])
        return True


def _rotar_una_vez():
    async def correr():
        await _aw._quizas_rotar({'tid': 5, 'pid': 1, 'tipo_ia': 'claude', 'tnombre': 'Claude'},
                                'Claude usage limit reached.')
        await asyncio.sleep(0)                      # deja correr la tarea agendada
        await asyncio.sleep(0)
    asyncio.run(correr())


def test_con_seguir_prendido_la_rotacion_agenda_el_seguir():
    with _ajustes_aislados(), _Falsos() as f:
        _aw.guardar_seguir(True)
        _rotar_una_vez()
    (ev,) = [e for e in f.ws if e['type'] == 'cuenta_rotada']
    assert ev['seguira'] is True
    assert f.seguir == [5]


def test_con_seguir_apagado_solo_rota_y_avisa():
    with _ajustes_aislados(), _Falsos() as f:
        _rotar_una_vez()
    (ev,) = [e for e in f.ws if e['type'] == 'cuenta_rotada']
    assert ev['seguira'] is False
    assert f.seguir == []


# ─── El «seguí» en sí ─────────────────────────────────────────────────────────

@contextmanager
def _seguir_rapido(enviar):
    """Tiempos chicos + un envío falso; limpia el estado de la terminal 9."""
    orig = (_aw.SEGUIR_ESPERA_S, _aw.SEGUIR_VENTANA_S, _aw.SEGUIR_PASO_S, _aw._enviar_texto,
            _aw.broadcaster.broadcast)
    eventos = []

    async def _bc(pid, ev):
        eventos.append(ev)
    _aw.SEGUIR_ESPERA_S, _aw.SEGUIR_VENTANA_S, _aw.SEGUIR_PASO_S = 0, 0.3, 0.01
    _aw._enviar_texto = enviar
    _aw.broadcaster.broadcast = _bc
    try:
        yield eventos
    finally:
        (_aw.SEGUIR_ESPERA_S, _aw.SEGUIR_VENTANA_S, _aw.SEGUIR_PASO_S, _aw._enviar_texto,
         _aw.broadcaster.broadcast) = orig
        agent_watch._estados.pop(9, None)


def test_espera_a_que_el_agente_deje_de_trabajar_y_escribe_una_sola_vez():
    enviados = []

    async def enviar(tid, texto):
        enviados.append((tid, texto, agent_watch._estados.get(9, {}).get('fase')))
        return True, ''

    async def correr():
        agent_watch._estados[9] = {'fase': 'trabajando'}
        t = asyncio.create_task(_aw._seguir_tras_rotar({'tid': 9, 'pid': 1, 'tnombre': 'Claude'}))
        await asyncio.sleep(0.05)
        assert enviados == []                       # trabajando: no se le escribe encima
        agent_watch._estados[9] = {'fase': 'idle'}
        return await t

    with _seguir_rapido(enviar) as eventos:
        assert asyncio.run(correr()) is True
    assert len(enviados) == 1
    tid, texto, fase = enviados[0]
    assert tid == 9 and fase == 'idle'
    assert 'usage limit' in texto and 'where you left off' in texto
    assert eventos == []                            # salió bien: el aviso de la rotación ya lo dijo


def test_nunca_le_escribe_a_un_menu_y_avisa_por_que():
    enviados = []

    async def enviar(tid, texto):
        enviados.append(tid)
        return True, ''

    async def correr():
        agent_watch._estados[9] = {'fase': 'idle', 'pantalla': {'tipo': 'seleccion',
                                                        'pregunta': 'What do you want to do?',
                                                        'opciones': []}}
        return await _aw._seguir_tras_rotar({'tid': 9, 'pid': 1, 'tnombre': 'Claude'})

    with _seguir_rapido(enviar) as eventos:
        assert asyncio.run(correr()) is False
    assert enviados == []
    (ev,) = eventos
    assert ev['type'] == 'agente_no_siguio' and ev['terminal_id'] == 9 and ev['motivo']


def test_si_el_envio_se_niega_reintenta_y_al_final_avisa_el_motivo():
    intentos = []

    async def enviar(tid, texto):
        intentos.append(tid)
        return False, 'Claude está en su pantalla de configuración'

    async def correr():
        agent_watch._estados[9] = {'fase': 'idle'}
        return await _aw._seguir_tras_rotar({'tid': 9, 'pid': 1, 'tnombre': 'Claude'})

    with _seguir_rapido(enviar) as eventos:
        assert asyncio.run(correr()) is False
    assert len(intentos) >= 2
    (ev,) = eventos
    assert ev['type'] == 'agente_no_siguio' and 'configuración' in ev['motivo']


if __name__ == '__main__':
    import traceback
    fallos = 0
    for nombre, fn in sorted(globals().items()):
        if nombre.startswith('test_') and callable(fn):
            try:
                fn()
                print('ok', nombre)
            except Exception:
                fallos += 1
                print('FAIL', nombre)
                traceback.print_exc()
    sys.exit(1 if fallos else 0)
