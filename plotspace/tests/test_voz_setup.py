"""«Can this Jarvis transcribe?» (GET /api/voice/setup) and the local engine asked
for from the page (POST /api/voice/local). No model, no network: the worker is a
small script that answers like the real one."""
import asyncio
import sys

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from plotspace.core import stt_proc
from plotspace.routers import voice

MODELO = 'hub/models--istupakov--parakeet-tdt-0.6b-v3-onnx/snapshots/abc'


@pytest.fixture
def pc(monkeypatch, tmp_path):
    """A machine with the local engine installed, no Groq and no model yet."""
    for k in ('HF_HUB_CACHE', 'GROQ_API_KEY', 'STT_MOTOR'):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv('HF_HOME', str(tmp_path))
    monkeypatch.setattr(voice.importlib.util, 'find_spec', lambda n: object() if n == 'onnx_asr' else None)
    monkeypatch.setattr(voice, '_worker_stt', stt_proc.WorkerSTT(cmd=[sys.executable, '-c', 'pass']))
    monkeypatch.setattr(voice, '_whisper_model', None)
    monkeypatch.setattr(voice, '_descarga_pedida', False)
    app = FastAPI()
    app.include_router(voice.router)
    return TestClient(app), tmp_path


def _bajar_modelo(raiz):
    d = raiz / MODELO
    d.mkdir(parents=True)
    (d / 'encoder-model.int8.onnx').write_bytes(b'x')


def test_sin_groq_ni_modelo_no_esta_lista(pc):
    c, raiz = pc
    assert c.get('/api/voice/setup').json() == {
        'groq': False, 'clave_groq': False, 'motor': 'parakeet', 'local': 'sin_modelo', 'lista': False}
    _bajar_modelo(raiz)
    r = c.get('/api/voice/setup').json()
    assert r['local'] == 'listo' and r['lista'] is True      # the local engine is enough: no Groq key needed


def test_groq_alcanza_y_sin_motor_se_dice(pc, monkeypatch):
    c, _ = pc
    monkeypatch.setattr(voice.importlib.util, 'find_spec', lambda n: None)
    r = c.get('/api/voice/setup').json()
    assert r['local'] == 'sin_motor' and r['lista'] is False
    r = c.post('/api/voice/local')
    assert r.status_code == 503 and 'onnx-asr' in r.json()['detail']
    monkeypatch.setenv('STT_MOTOR', 'groq')
    monkeypatch.setenv('GROQ_API_KEY', 'gsk' + '_' + 'x' * 24)
    assert c.get('/api/voice/setup').json()['lista'] is True


_FALSO = '''
import json, sys, time
time.sleep(.3)
print(json.dumps({salida}), flush=True)
sys.stdin.read()
'''


@pytest.mark.parametrize('salida,ok', [({'ev': 'listo', 'motor': 'parakeet'}, True),
                                       ({'ev': 'error_carga', 'codigo': 'descarga', 'error': 'sin red'}, False)])
def test_pedir_el_motor_local_avisa_al_terminar(pc, monkeypatch, salida, ok):
    """The download takes minutes: the answer is immediate and the end is an event."""
    from plotspace.core import events
    emitidos = []

    async def _emitir(ev):
        emitidos.append(ev)
    monkeypatch.setattr(events.broadcaster, 'broadcast_global', _emitir)

    async def _flujo():
        w = stt_proc.WorkerSTT(cmd=[sys.executable, '-c', _FALSO.format(salida=repr(salida))],
                               al_terminar_carga=voice._al_terminar_carga)
        monkeypatch.setattr(voice, '_worker_stt', w)
        w._fallo = {'codigo': 'descarga', 'error': 'antes', 'hasta': 1e18}     # a failure still in back-off
        assert (await voice.usar_motor_local()) == {'local': 'descargando'}
        assert voice.voice_setup()['lista'] is False and not emitidos
        for _ in range(100):
            if emitidos:
                break
            await asyncio.sleep(0.05)
        assert w.listo is ok
        assert voice._estado_local() == ('listo' if ok else 'sin_modelo')      # not «downloading» any more
        await w.terminar()
    asyncio.run(_flujo())
    assert len(emitidos) == 1
    assert emitidos[0]['type'] == 'voz_motor' and emitidos[0]['ok'] is ok
    assert bool(emitidos[0]['error']) is not ok


def test_una_carga_comun_no_avisa_nada(pc, monkeypatch):
    from plotspace.core import events

    async def _emitir(ev):
        raise AssertionError(ev)
    monkeypatch.setattr(events.broadcaster, 'broadcast_global', _emitir)
    asyncio.run(voice._al_terminar_carga(None))     # nobody asked for the download
