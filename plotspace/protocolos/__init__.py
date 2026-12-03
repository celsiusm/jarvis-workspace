# Datos que el producto lee en runtime: el texto del bloque que Jarvis escribe
# en el CLAUDE.md/AGENTS.md de cada proyecto (`jarvis.md`, ver
# core/protocolo_proyecto.py), las categorías de memoria y la spec de cada CLI.
#
# `jarvis.md` incluye sus propios markers (`<!-- JARVIS_START -->` …): quien
# inyecta busca esos markers para reemplazar el bloque sin tocar el resto del
# archivo, así que sacarlos rompería la idempotencia de la inyección.

import os

_DIR = os.path.dirname(os.path.abspath(__file__))


def leer(nombre: str) -> str:
    """El texto crudo de un protocolo, tal cual está en disco."""
    with open(os.path.join(_DIR, f'{nombre}.md'), encoding='utf-8') as f:
        return f.read()


def clis() -> list:
    """La especificación de cada CLI (dónde vive su credencial).

    Las rutas vienen con `~` (el home del usuario) y `$CODEX_HOME` (el home
    aislado de la cuenta de Codex activa) sin expandir: quien lo lee resuelve,
    porque los dos valores cambian en caliente.
    """
    import json
    with open(os.path.join(_DIR, 'clis.json'), encoding='utf-8') as f:
        return json.load(f)
