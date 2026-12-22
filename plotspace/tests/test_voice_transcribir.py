"""POST /api/voice/transcribe on the local engine: decode options, silence, no leftovers."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from plotspace.routers import voice


def test_whisper_kwargs():
    kw = voice._whisper_kwargs()
    assert kw["task"] == "transcribe" and kw["language"] == "es"
    assert "Jarvis" in kw["initial_prompt"]        # the words of the app: fewer mistakes with technical names
    assert "fp16" not in kw                        # faster-whisper refuses it with a TypeError


def test_chunk_length_adapta_al_clip_corto():
    # Dictado de 5s → ventana de 8s (mínimo), no la de 30s default.
    assert voice._chunk_length_para(5.2) == 8
    # Clip mediano → duración + 2s de colchón.
    assert voice._chunk_length_para(12.5) == 14


def test_chunk_length_none_para_largos_o_desconocidos():
    # Clip largo o duración ilegible → None (faster-whisper usa su default de 30s).
    assert voice._chunk_length_para(28.0) is None
    assert voice._chunk_length_para(45.0) is None
    assert voice._chunk_length_para(None) is None
    assert voice._chunk_length_para(0) is None


def test_compute_type_default_float32(monkeypatch):
    # En CPUs sin VNNI (este Ryzen) int8 es MÁS LENTO que fp32 → default float32,
    # overrideable por env para CPUs modernas.
    monkeypatch.delenv("WHISPER_COMPUTE", raising=False)
    assert voice._compute_type() == "float32"
    monkeypatch.setenv("WHISPER_COMPUTE", "int8")
    assert voice._compute_type() == "int8"


def _fake_model(rec):
    # Contrato de faster-whisper: transcribe() devuelve (generador_de_segmentos, info)
    # y el texto se arma uniendo segment.text.
    class _Seg:
        def __init__(self, text):
            self.text = text

    class _M:
        def transcribe(self, _path, **kw):
            rec.update(kw)
            return iter([_Seg("hello"), _Seg(" world")]), {"language": "es"}
    return _M()


def test_transcribe_endpoint(monkeypatch):
    rec = {}

    async def _fake_convertir(src, dst, filtro):
        with open(dst, "wb"):
            pass
        return 0, b""

    monkeypatch.setenv("STT_WORKER", "off")   # ejercita el camino in-proc viejo
    monkeypatch.setattr(voice, "_convertir_a_wav", _fake_convertir)
    monkeypatch.setattr(voice, "_cargar_whisper", lambda: _fake_model(rec))

    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    app = FastAPI()
    app.include_router(voice.router)
    client = TestClient(app)

    r = client.post(
        "/api/voice/transcribe",
        files={"audio": ("a.webm", b"x" * 64, "audio/webm")},
    )
    assert r.status_code == 200, r.text
    assert rec.get("task") == "transcribe"


def test_transcribe_silencio_cortocircuita_sin_whisper(monkeypatch):
    # El recorte de ffmpeg deja un WAV de ~0.1s (era puro silencio) → el endpoint
    # devuelve texto vacío SIN cargar ni invocar el modelo (caso más común del
    # fallback: PTT apretado sin hablar).
    import wave as _wave

    async def _fake_convertir(src, dst, filtro):
        with _wave.open(dst, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(16000)
            w.writeframes(b"\x00\x00" * 1600)   # 0.1s
        return 0, b""

    def _boom():
        raise AssertionError("con silencio NO se debe tocar Whisper")

    monkeypatch.setattr(voice, "_convertir_a_wav", _fake_convertir)
    monkeypatch.setattr(voice, "_cargar_whisper", _boom)

    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    app = FastAPI()
    app.include_router(voice.router)
    client = TestClient(app)

    r = client.post(
        "/api/voice/transcribe",
        files={"audio": ("a.webm", b"x" * 64, "audio/webm")},
    )
    assert r.status_code == 200, r.text
    assert r.json()["text"] == ""


def test_transcribe_limpia_tmp_dir_si_ffmpeg_falla(monkeypatch, tmp_path):
    # Regresión: cuando ffmpeg falla (rc!=0 con y sin recorte) el endpoint devuelve
    # 500 PERO igual borra el tmp_dir (antes salía con raise antes del finally).
    import os
    forzado = str(tmp_path / "jarvis_audio_forzado")
    os.makedirs(forzado, exist_ok=True)
    monkeypatch.setattr(voice, "_nuevo_dir_audio", lambda: forzado)

    async def _ffmpeg_falla(src, dst, filtro):
        return 1, b"boom"
    monkeypatch.setattr(voice, "_convertir_a_wav", _ffmpeg_falla)

    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    app = FastAPI()
    app.include_router(voice.router)
    client = TestClient(app)

    r = client.post(
        "/api/voice/transcribe",
        files={"audio": ("a.webm", b"x" * 64, "audio/webm")},
    )
    assert r.status_code == 500, r.text
    assert not os.path.exists(forzado), "el tmp_dir quedó huérfano tras el fallo de ffmpeg"
