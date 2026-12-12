"""What a default install pulls (plotspace/requirements.txt → install.sh,
Dockerfile and CI all install it).

- faster-whisper is NOT a default dependency any more: it is the escape hatch
  of STT_MOTOR=whisper (CTranslate2 roughly doubled the venv). Whoever sets
  that engine installs it; voice.py imports it lazily and says the command.
- aiofiles was never imported.
- The local engine (onnx-asr / parakeet) and the Web Preview (playwright) stay.
"""
import os
import re

RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def _paquetes():
    out = set()
    with open(os.path.join(RAIZ, 'plotspace', 'requirements.txt'), encoding='utf-8') as f:
        for linea in f:
            linea = linea.split('#', 1)[0].strip()
            if linea:
                out.add(re.split(r'[\[<>=~! ]', linea, 1)[0].lower())
    return out


def test_sin_faster_whisper_ni_aiofiles():
    p = _paquetes()
    assert 'faster-whisper' not in p
    assert 'aiofiles' not in p


def test_quedan_el_motor_local_y_el_preview():
    p = _paquetes()
    for nombre in ('onnx-asr', 'playwright', 'fastapi', 'uvicorn', 'httpx'):
        assert nombre in p, nombre


def test_nadie_importa_aiofiles_ni_faster_whisper_al_arrancar():
    for raiz, _dirs, archivos in os.walk(os.path.join(RAIZ, 'plotspace')):
        if 'tests' in raiz:
            continue
        for a in archivos:
            if not a.endswith('.py'):
                continue
            with open(os.path.join(raiz, a), encoding='utf-8') as f:
                src = f.read()
            assert not re.search(r'^(import|from) aiofiles', src, re.M), a
            # faster_whisper only inside a function (lazy), never at module level.
            assert not re.search(r'^(import|from) faster_whisper', src, re.M), a
