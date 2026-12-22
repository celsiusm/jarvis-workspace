"""Folders of this computer, for «Abrir proyecto»: the system's own dialog when there is
one, or the browser in the page (GET /list) when there isn't.

Only names of folders, never what is inside a file. What nobody would open as a project
(dotfolders, node_modules, virtual environments, build output) is left out; everything else
is shown: a hidden folder is one the person thinks they lost.
"""
import os
import asyncio
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel

from plotspace.core import auth, selector_nativo

router = APIRouter(prefix="/api/fs", tags=["fs"])

# The kernel's own: nothing to look for there.
_BLOQUEADAS = {'/proc', '/sys', '/dev'}

_OCULTAR = {
    'node_modules', '__pycache__', '.git', '.venv', 'venv', 'env', 'dist', 'build',
    'out', 'target', '.next', '.nuxt', '.svelte-kit', '.cache', '.idea', '.vscode',
    '.pytest_cache', '.mypy_cache', '.ruff_cache', 'coverage', '.turbo',
    '.parcel-cache', 'vendor', 'bower_components', '.gradle', 'Pods',
}


def _bloqueada(ruta: str) -> bool:
    return any(ruta == b or ruta.startswith(b + os.sep) for b in _BLOQUEADAS)


def _listar(base: str) -> dict:
    """The folders inside `base`, by name (sync: call in a thread)."""
    dirs = []
    with os.scandir(base) as it:
        for e in it:
            if e.name.startswith('.') or e.name in _OCULTAR:
                continue
            try:
                if e.is_dir():
                    dirs.append({'name': e.name, 'path': os.path.join(base, e.name)})
            except OSError:
                continue
    dirs.sort(key=lambda d: d['name'].lower())
    return {'path': base, 'parent': None if base == '/' else os.path.dirname(base.rstrip('/')) or '/', 'dirs': dirs}


@router.get("/list")
async def listar_dir(path: str = Query('')):
    """The folders inside `path` (the home by default): {path, parent, dirs: [{name, path}]}."""
    base = os.path.abspath(os.path.expanduser((path or '').strip() or '~'))
    if _bloqueada(base):
        raise HTTPException(status_code=403, detail="Ruta no navegable")
    if not os.path.isdir(base):
        raise HTTPException(status_code=404, detail="No es una carpeta")
    try:
        return await asyncio.to_thread(_listar, base)
    except PermissionError:
        raise HTTPException(status_code=403, detail="Sin permiso para leer la carpeta")
    except OSError:
        raise HTTPException(status_code=500, detail="No se pudo leer la carpeta")


def hogar_de_la_maquina() -> dict:
    """Rutas del usuario REAL de esta máquina (expanduser, nunca las de Jarvis):
    home y la carpeta por-defecto para proyectos nuevos. El front la usa para
    sembrar sus valores por-defecto y dejar de hardcodear /home/user — en una
    máquina ajena (o macOS) el launcher debe proponer el homedir de ESA gente."""
    home = os.path.expanduser('~')
    return {'home': home, 'proyectos': os.path.join(home, 'projects')}


@router.get("/hogar")
async def ruta_hogar():
    return hogar_de_la_maquina()


# ── Selector NATIVO del sistema (macOS / Linux GTK·KDE / Windows vía WSL) ──────
# El servidor abre el diálogo del SO en tu escritorio y devuelve la ruta elegida
# (plotspace/core/selector_nativo.py). El explorador de arriba (/list) queda de
# respaldo para cuando no hay selector: servidor sin pantalla, falta zenity…

_NOMBRES_LOCALES = {'localhost', '127.0.0.1', '::1', 'testserver'}


def _es_local(request: Request) -> bool:
    """¿La persona usa Jarvis desde ESTA máquina? Un diálogo del SO solo tiene sentido
    en la pantalla de quien lo pidió: por la LAN o un túnel se abriría en el escritorio
    del servidor, donde nadie lo ve."""
    return (auth._hostname_de(request.headers.get('host', '')) in _NOMBRES_LOCALES
            and not auth.por_proxy(request.headers))


@router.get("/nativo")
async def selector_disponible(request: Request):
    """¿Hay selector nativo? `{disponible, motor, entorno, razon, ayuda}`."""
    entorno = selector_nativo.entorno()
    if not _es_local(request):
        return {'disponible': False, 'motor': None, 'entorno': entorno, 'razon': 'remoto', 'ayuda': None}
    nombre, razon = selector_nativo.motor()
    return {'disponible': bool(nombre), 'motor': nombre, 'entorno': entorno, 'razon': razon,
            'ayuda': None if nombre else selector_nativo.ayuda_instalacion()}


class ElegirCarpeta(BaseModel):
    inicio: str = ''
    titulo: str = ''


@router.post("/elegir")
async def elegir_carpeta(body: ElegirCarpeta, request: Request):
    """Abre el selector del sistema y espera a que la persona elija.
    `{ruta | null, cancelado, aviso | null, motor}`. 503 sin selector, 409 si ya hay uno abierto."""
    if not _es_local(request):
        raise HTTPException(status_code=403, detail="El selector del sistema solo se abre desde esta máquina")
    try:
        return await asyncio.to_thread(selector_nativo.elegir_carpeta, body.inicio or None, (body.titulo or '').strip() or None)
    except selector_nativo.NoDisponible as e:
        raise HTTPException(status_code=503, detail=e.razon)
    except selector_nativo.Ocupado:
        raise HTTPException(status_code=409, detail="Ya hay un selector de carpeta abierto")
    except selector_nativo.ErrorSelector as e:
        raise HTTPException(status_code=500, detail=str(e) or "El selector del sistema falló")
