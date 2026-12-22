"""
Test: motor STT conmutable — parakeet (default, onnx-asr) vs whisper (vía de
escape STT_MOTOR=whisper). La carga real SIEMPRE mockeada: acá se prueba la
selección de motor.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from plotspace.routers import voice


# ─── _stt_motor (env) ─────────────────────────────────────────────────────────

def test_motor_default_parakeet(monkeypatch):
    monkeypatch.delenv('STT_MOTOR', raising=False)
    assert voice._stt_motor() == 'parakeet'


def test_motor_escape_whisper(monkeypatch):
    monkeypatch.setenv('STT_MOTOR', 'whisper')
    assert voice._stt_motor() == 'whisper'


def test_motor_basura_cae_a_parakeet(monkeypatch):
    monkeypatch.setenv('STT_MOTOR', 'banana')
    assert voice._stt_motor() == 'parakeet'


# ─── _plan_inferencia (pura) ──────────────────────────────────────────────────

# ─── _cargar_whisper despacha al loader del motor activo ─────────────────────

def test_cargar_despacha_por_motor(monkeypatch):
    monkeypatch.setattr(voice, '_whisper_model', None)
    monkeypatch.setenv('STT_MOTOR', 'whisper')
    monkeypatch.setattr(voice, '_cargar_motor_whisper', lambda: 'W')
    monkeypatch.setattr(voice, '_cargar_motor_parakeet', lambda: 'P')
    assert voice._cargar_whisper() == 'W'

    monkeypatch.setattr(voice, '_whisper_model', None)
    monkeypatch.delenv('STT_MOTOR', raising=False)
    assert voice._cargar_whisper() == 'P'


def test_cargar_no_recarga_si_ya_hay_modelo(monkeypatch):
    # Con modelo vivo, ni mira el env: renueva el timestamp y devuelve el cargado.
    centinela = object()
    monkeypatch.setattr(voice, '_whisper_model', centinela)
    monkeypatch.setattr(voice, '_whisper_ultimo_uso', 0.0)
    monkeypatch.setattr(voice, '_cargar_motor_whisper', lambda: 1 / 0)
    monkeypatch.setattr(voice, '_cargar_motor_parakeet', lambda: 1 / 0)
    assert voice._cargar_whisper() is centinela
    assert voice._whisper_ultimo_uso > 0.0


# ─── /transcribe con motor parakeet (fake con .recognize, sin .transcribe) ───

def test_transcribe_endpoint_con_parakeet(monkeypatch):
    class _FakeParakeet:
        def recognize(self, _path, **kw):
            return "hola mundo"

    async def _fake_convertir(src, dst, filtro):
        with open(dst, "wb"):
            pass
        return 0, b""

    monkeypatch.setenv("STT_WORKER", "off")   # ejercita el camino in-proc viejo
    monkeypatch.setattr(voice, "_convertir_a_wav", _fake_convertir)
    monkeypatch.setattr(voice, "_cargar_whisper", lambda: _FakeParakeet())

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
    assert r.json()["text"] == "hola mundo"


if __name__ == '__main__':
    import pytest
    raise SystemExit(pytest.main([__file__, '-q']))
