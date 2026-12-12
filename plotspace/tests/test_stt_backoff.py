"""STT worker whose model load FAILED: no respawn on every prewarm.

Before: the worker printed `error_carga`, exited 1, and the next prewarm (fired
by any mouse move) spawned it again — one Python + onnxruntime process per
minute of activity, forever, each one retrying the HuggingFace download. Now a
failed load arms a back-off window (`BACKOFF_FALLO_S`): `asegurar()` refuses
to spawn inside it, `/prewarm` answers `estado: error` with a message a person
can act on, and `/transcribe` answers 503 with that same message.
"""
import asyncio
import sys

import pytest

from plotspace.core import stt_proc
from plotspace.routers import voice

# A worker whose model load fails the way the real one does: it emits
# error_carga and exits 1.
_FAKE_FALLA = [sys.executable, '-u', '-c', (
    'import json\n'
    'print(json.dumps({"ev": "error_carga", "codigo": "sin_motor_local",\n'
    '                  "error": "No module named onnx_asr"}), flush=True)\n'
    'raise SystemExit(1)\n'
)]

_FAKE_OK = [sys.executable, '-u', '-c', (
    'import sys, json\n'
    'print(json.dumps({"ev": "listo", "motor": "fake"}), flush=True)\n'
    'for linea in sys.stdin:\n'
    '    req = json.loads(linea)\n'
    '    print(json.dumps({"id": req["id"], "ok": True, "motor": "fake",\n'
    '                      "texto": "ok"}), flush=True)\n'
)]


async def _esperar_muerte(w, tope=5.0):
    t = 0.0
    while w.vivo and t < tope:
        await asyncio.sleep(0.05)
        t += 0.05


def test_carga_fallida_arma_backoff_y_no_respawnea():
    async def _t():
        w = stt_proc.WorkerSTT(cmd=_FAKE_FALLA)
        await w.asegurar()
        await _esperar_muerte(w)
        await asyncio.sleep(0.1)          # el reader procesa el EOF
        fallo = w.fallo_reciente()
        assert fallo and fallo['codigo'] == 'sin_motor_local'
        assert 'onnx_asr' in fallo['error']
        spawns = []
        orig = asyncio.create_subprocess_exec

        async def _contar(*a, **k):
            spawns.append(a)
            return await orig(*a, **k)
        asyncio.create_subprocess_exec = _contar
        try:
            with pytest.raises(stt_proc.CargaFallida) as e:
                await w.asegurar()
            assert e.value.codigo == 'sin_motor_local'
        finally:
            asyncio.create_subprocess_exec = orig
        assert spawns == [], 'dentro del backoff no se spawnea otro worker'
    asyncio.run(_t())


def test_backoff_vencido_permite_reintentar():
    async def _t():
        w = stt_proc.WorkerSTT(cmd=_FAKE_FALLA)
        await w.asegurar()
        await _esperar_muerte(w)
        await asyncio.sleep(0.1)
        assert w.fallo_reciente()
        # Vence la ventana (sin esperar 10 min de verdad).
        w._fallo['hasta'] = 0.0
        assert w.fallo_reciente() is None
        w._cmd = _FAKE_OK
        await w.asegurar()
        motor, _ = await w.transcribir('/a.wav', False, timeout=10)
        assert motor == 'fake'
        assert w.fallo_reciente() is None    # el 'listo' limpia el fallo
        await w.terminar()
    asyncio.run(_t())


def test_transcribir_durante_backoff_falla_con_el_motivo():
    async def _t():
        w = stt_proc.WorkerSTT(cmd=_FAKE_FALLA)
        await w.asegurar()
        await _esperar_muerte(w)
        await asyncio.sleep(0.1)
        with pytest.raises(stt_proc.CargaFallida):
            await w.transcribir('/a.wav', False, timeout=5)
    asyncio.run(_t())


def test_backoff_default_es_de_minutos():
    assert stt_proc.BACKOFF_FALLO_S >= 300


def test_clasificar_error_de_carga():
    c = stt_proc.clasificar_error_carga
    assert c(ModuleNotFoundError("No module named 'onnx_asr'")) == 'sin_motor_local'
    assert c(ModuleNotFoundError("No module named 'onnxruntime'")) == 'sin_motor_local'
    assert c(ModuleNotFoundError("No module named 'faster_whisper'")) == 'sin_whisper'
    assert c(RuntimeError(voice.MSG_SIN_WHISPER_ES)) == 'sin_whisper'
    assert c(OSError('We couldn\'t connect to huggingface.co to load the files')) == 'descarga'
    assert c(RuntimeError('LocalEntryNotFoundError: cannot find the requested files in the Hub')) == 'descarga'
    assert c(ValueError('otra cosa')) == 'otro'


# ─── voice.py: prewarm / transcribe durante el backoff ───────────────────────

class _WorkerEnBackoff:
    vivo = False
    listo = False

    def __init__(self):
        self.llamadas = []

    def fallo_reciente(self):
        return {'codigo': 'descarga', 'error': 'huggingface.co unreachable', 'hasta': 1e18}

    async def asegurar(self):
        self.llamadas.append('asegurar')
        raise stt_proc.CargaFallida('descarga', 'huggingface.co unreachable')

    async def transcribir(self, wav, translate, timeout=180.0):
        self.llamadas.append('transcribir')
        raise stt_proc.CargaFallida('descarga', 'huggingface.co unreachable')

    async def terminar(self):
        return False


def _client():
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    app = FastAPI()
    app.include_router(voice.router)
    return TestClient(app)


def test_prewarm_en_backoff_responde_error_sin_spawnear(monkeypatch):
    monkeypatch.delenv('STT_WORKER', raising=False)
    monkeypatch.delenv('STT_MOTOR', raising=False)
    fake = _WorkerEnBackoff()
    monkeypatch.setattr(voice, '_worker_stt', fake)
    r = _client().post('/api/voice/prewarm')
    assert r.status_code == 200
    d = r.json()
    assert d['estado'] == 'error'
    assert d['codigo'] == 'descarga'
    assert d['error']                  # un mensaje que la persona puede leer
    assert 'asegurar' not in fake.llamadas


def test_transcribe_en_backoff_es_503_con_mensaje(monkeypatch):
    monkeypatch.delenv('STT_WORKER', raising=False)
    monkeypatch.delenv('STT_MOTOR', raising=False)
    fake = _WorkerEnBackoff()
    monkeypatch.setattr(voice, '_worker_stt', fake)

    async def _fake_convertir(src, dst, filtro):
        import wave
        with wave.open(dst, 'wb') as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
            w.writeframes(b'\x00\x00' * 16000)
        return 0, b''
    monkeypatch.setattr(voice, '_convertir_a_wav', _fake_convertir)
    r = _client().post('/api/voice/transcribe',
                       files={'audio': ('a.webm', b'x' * 64, 'audio/webm')})
    assert r.status_code == 503
    assert r.json()['detail']


def test_mensajes_de_error_traen_el_comando(monkeypatch):
    from plotspace.core import idioma_ui
    monkeypatch.setattr(idioma_ui, '_actual', 'en')
    assert 'pip install' in voice.mensaje_error_carga('sin_motor_local', '')
    assert 'pip install faster-whisper' in voice.mensaje_error_carga('sin_whisper', '')
    assert 'huggingface' in voice.mensaje_error_carga('descarga', '').lower()
    monkeypatch.setattr(idioma_ui, '_actual', 'es')
    assert 'pip install' in voice.mensaje_error_carga('sin_motor_local', '')


def test_motor_whisper_sin_paquete_da_mensaje_claro(monkeypatch):
    """faster-whisper ya NO viene en requirements.txt: STT_MOTOR=whisper sin el
    paquete tiene que decir el comando, no un ModuleNotFoundError pelado."""
    import builtins
    real = builtins.__import__

    def _sin_fw(name, *a, **k):
        if name == 'faster_whisper' or name.startswith('faster_whisper.'):
            raise ModuleNotFoundError("No module named 'faster_whisper'")
        return real(name, *a, **k)
    monkeypatch.setattr(builtins, '__import__', _sin_fw)
    with pytest.raises(RuntimeError) as e:
        voice._cargar_motor_whisper()
    assert 'pip install faster-whisper' in str(e.value)
