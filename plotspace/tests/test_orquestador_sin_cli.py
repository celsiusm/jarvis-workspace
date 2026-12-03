"""El chat del orquestador corre con la suscripción (claude -p): sin el CLI
`claude` devuelve un error ESTRUCTURADO (409 {"detail": {"error": "no_cli"}})
en vez de un 500 crudo, y NUNCA pide una ANTHROPIC_API_KEY (la vía de escape
ORQUESTADOR_MOTOR=api se eliminó en 2026-12).
"""
import os
import shutil
import sys
from datetime import datetime

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from plotspace.core.database import get_db
from plotspace.routers import orchestrator
from plotspace.tests._harness import fresh_db


def _crear_proyecto() -> int:
    now = datetime.now().isoformat()
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            "INSERT INTO projects (nombre, ruta, fecha_creacion, ultimo_acceso) VALUES (?, ?, ?, ?)",
            ("test", "/tmp/proyecto-test", now, now),
        )
        pid = cur.lastrowid
        conn.commit()
    finally:
        conn.close()
    return pid


@pytest.fixture
def client():
    app = FastAPI()
    app.include_router(orchestrator.router)
    return TestClient(app)


@pytest.mark.parametrize('ruta', ['/api/orchestrator/chat', '/api/orchestrator/chat-stream'])
def test_sin_cli_devuelve_409_no_cli_y_jamas_pide_key(client, monkeypatch, ruta):
    fresh_db()
    pid = _crear_proyecto()
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    # Sin el binario `claude` a la vista el guard degrada limpio (y el test
    # jamás spawnea un CLI real). El guard corre ANTES de armar el SSE.
    monkeypatch.setattr(shutil, 'which', lambda _: None)

    r = client.post(ruta, json={"project_id": pid, "message": "hola"})

    assert r.status_code == 409, "sin CLI NO debe ser un 500 crudo"
    assert r.json()["detail"]["error"] == "no_cli"
    assert "ANTHROPIC_API_KEY" not in r.json()["detail"]["message"]


def test_chat_proyecto_inexistente_sigue_404(client):
    # El 404 de proyecto inexistente se evalúa ANTES del guard del CLI.
    fresh_db()
    r = client.post("/api/orchestrator/chat", json={"project_id": 99999, "message": "hola"})
    assert r.status_code == 404


def test_el_modulo_no_conoce_el_motor_api():
    assert not hasattr(orchestrator, 'ORQUESTADOR_MOTOR')
    assert not hasattr(orchestrator, '_guard_api_key')


if __name__ == "__main__":
    sys.exit(pytest.main([__file__, "-q"]))
