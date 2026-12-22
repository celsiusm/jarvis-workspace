"""«Archivos»: what isn't reading or saving a text (that is projects_files.py) —
pictures, search in the content, move, delete with undo."""
import asyncio
import mimetypes
import os

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel

from plotspace.core import buscar_texto, gitutil, papelera
from plotspace.core.idioma_ui import L
from plotspace.routers import projects_files as A

router = APIRouter(prefix='/api/projects', tags=['files'], route_class=A._RutaQueInvalidaGit)


def _ruta(project_id: int, rel: str) -> tuple:
    """(project folder, absolute path, clean relative path) of something the person may
    touch; the project's own folder is not."""
    base = A._get_project_path(project_id)
    full = A._safe_join(base, rel or '')
    if os.path.normpath(full) == os.path.normpath(base):
        raise HTTPException(status_code=400, detail=L('Es la carpeta del proyecto', "It's the project's folder"))
    return base, full, os.path.relpath(full, os.path.normpath(base)).replace(os.sep, '/')


def _guard_mover(project_id: int, full: str, rel: str) -> None:
    """Deleting and moving take things away: never a key, never a tool's folder, and in
    Jarvis's own tree only what was created from here."""
    from plotspace.routers.projects import _es_ruta_protegida
    if _es_ruta_protegida(full) and not A._fue_creado_ui(project_id, rel):
        raise HTTPException(status_code=403, detail=L('Es parte de Jarvis: no se toca desde acá', "It's part of Jarvis: it can't be changed from here"))
    if any(p in A.IGNORE_DIRS for p in rel.split('/')):
        raise HTTPException(status_code=403, detail=L('Esa carpeta no se toca desde acá', "That folder can't be changed from here"))
    A._guard_servible(full)
    if not os.path.lexists(full):
        raise HTTPException(status_code=404, detail=L('Ya no está', "It's no longer there"))


def _tiene_claves(full: str) -> bool:
    if os.path.islink(full):
        return False
    for d, carpetas, archivos in os.walk(full):
        if any(not A._es_servible(os.path.join(d, n)) for n in (*carpetas, *archivos)):
            return True
    return False


@router.get('/{project_id}/files/raw')
async def imagen(project_id: int, path: str = Query(...)):
    """The bytes of a picture, for the editor. Only pictures: anything else served from
    this origin could be a page with scripts (an SVG opened by itself is one: sandbox)."""
    _, full, _ = _ruta(project_id, path)
    A._guard_servible(full)
    ext = os.path.splitext(full.lower())[1]
    if ext not in A.IMAGE_EXTS or not os.path.isfile(full):
        raise HTTPException(status_code=404, detail=L('No es una imagen', 'Not a picture'))
    return FileResponse(full, media_type=mimetypes.types_map.get(ext, 'image/x-icon'), headers={
        'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:"})


@router.get('/{project_id}/files/buscar')
async def buscar(project_id: int, q: str = Query(..., min_length=2, max_length=200)):
    base = A._get_project_path(project_id)
    if '\n' in q or '\0' in q:
        return {'resultados': [], 'mas': False}

    def correr():
        return buscar_texto.buscar(base, q, gitutil.ubicar(base) is not None, sorted(A.IGNORE_DIRS), A._es_servible)
    return await asyncio.to_thread(correr)


class Mover(BaseModel):
    de: str
    a: str


@router.post('/{project_id}/files/mover')
async def mover(project_id: int, datos: Mover):
    """Rename or move a file or folder. Never over something that exists."""
    base, origen, rel = _ruta(project_id, datos.de)
    _, destino, nuevo = _ruta(project_id, datos.a)
    _guard_mover(project_id, origen, rel)
    A._guard_servible(destino)
    if any(p in A.IGNORE_DIRS for p in nuevo.split('/')):
        raise HTTPException(status_code=403, detail=L('Ahí no se puede', "It can't go there"))
    if nuevo == rel:
        return {'ok': True, 'path': rel}
    if nuevo.startswith(rel + '/'):
        raise HTTPException(status_code=400, detail=L('No se puede mover una carpeta adentro de sí misma', "A folder can't go inside itself"))
    # On a disk that ignores case, App.js → app.js finds itself.
    if os.path.lexists(destino) and not (os.path.exists(origen) and os.path.samefile(origen, destino)):
        raise HTTPException(status_code=409, detail=L(f'Ya existe «{os.path.basename(nuevo)}» ahí', f'“{os.path.basename(nuevo)}” already exists there'))

    def correr():
        os.makedirs(os.path.dirname(destino), exist_ok=True)
        os.rename(origen, destino)
    try:
        await asyncio.to_thread(correr)
    except (FileExistsError, NotADirectoryError):
        raise HTTPException(status_code=400, detail=L('En esa ruta hay un archivo, no una carpeta', 'There is a file, not a folder, in that path'))
    except OSError as e:
        print(f'[files] mover {origen} → {destino}: {e}')
        raise HTTPException(status_code=500, detail=L('No se pudo mover', "It couldn't be moved"))
    if A._fue_creado_ui(project_id, rel):
        A._olvidar_creado(project_id, rel)
        A._marcar_creado(project_id, nuevo)
    return {'ok': True, 'path': nuevo}


@router.delete('/{project_id}/files')
async def borrar(project_id: int, path: str = Query(...)):
    """A file or a folder with everything inside goes to the bin (core/papelera) →
    {deshacer: id} for /files/restaurar."""
    base, full, rel = _ruta(project_id, path)
    _guard_mover(project_id, full, rel)
    es_carpeta = os.path.isdir(full) and not os.path.islink(full)
    if es_carpeta and await asyncio.to_thread(_tiene_claves, full):
        raise HTTPException(status_code=403, detail=L('Adentro hay archivos con claves: borrala desde una terminal',
                                                      'There are files with keys inside: delete it from a terminal'))
    try:
        ident = await asyncio.to_thread(papelera.tirar, project_id, base, rel)
    except OSError as e:
        print(f'[files] borrar {full}: {e}')
        raise HTTPException(status_code=500, detail=L('No se pudo eliminar', "It couldn't be deleted"))
    A._olvidar_creado(project_id, rel)
    return {'ok': True, 'path': rel, 'deshacer': ident, 'carpeta': es_carpeta}


class Restaurar(BaseModel):
    id: str


@router.post('/{project_id}/files/restaurar')
async def restaurar(project_id: int, datos: Restaurar):
    meta = papelera.ver(datos.id)
    if not meta or meta.get('proyecto') != project_id:
        raise HTTPException(status_code=404, detail=L('Esa copia ya no está', 'That copy is gone'))
    _, destino, rel = _ruta(project_id, meta['ruta'])
    try:
        await asyncio.to_thread(papelera.restaurar, datos.id, destino)
    except papelera.Ocupado:
        raise HTTPException(status_code=409, detail=L('Ya hay otro archivo en ese lugar', 'Something else is there now'))
    except OSError as e:
        print(f'[files] restaurar {destino}: {e}')
        raise HTTPException(status_code=500, detail=L('No se pudo recuperar', "It couldn't be recovered"))
    A._marcar_creado(project_id, rel)
    return {'ok': True, 'path': rel}
