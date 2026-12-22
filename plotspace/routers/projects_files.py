"""The files of a project: the tree, reading and saving for the editor, uploads and
zips. Moving, deleting and searching live in routers/archivos.py."""
import asyncio
import io
import os
import subprocess
import threading
import zipfile
from typing import List, Optional

from fastapi import APIRouter, HTTPException, Query, UploadFile, File, Form
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel

from plotspace.core.database import get_db
from plotspace.core import datadir, escritura, git_estado, gitutil, papelera, publicar, texto_archivo
from plotspace.core.idioma_ui import L


class _RutaQueInvalidaGit(APIRoute):
    """Every write of this router (save, upload, mkdir, delete…) drops the
    shared `git status` cache (core/git_estado): the tree re-reads its git
    marks right after a save and must see it, not a 2 s old answer."""

    def get_route_handler(self):
        original = super().get_route_handler()
        if self.methods and self.methods <= {'GET', 'HEAD'}:
            return original

        async def _handler(request):
            try:
                return await original(request)
            finally:
                git_estado.invalidar()
        return _handler


router = APIRouter(prefix="/api/projects", tags=["files"], route_class=_RutaQueInvalidaGit)

# Never listed.
IGNORE_DIRS = {
    '.git', '.worktrees', '__pycache__', 'node_modules',
    'venv', '.venv', '.workspace', '.idea', '.vscode',
    'dist', 'build', '.next', '.cache',
}

# Never shown nor served. Jarvis's own secrets too: its repository can be one of the
# projects.
HIDDEN_FILES = {
    '.env', '.env.local', '.env.production', '.env.development',
    'jarvis_token.txt', 'telegram.json',
    'jarvis.db', 'jarvis.db-wal', 'jarvis.db-shm',
}

# Extension → language, for the colours of the editor.
LANG_BY_EXT = {
    '.py':    'python',
    '.js':    'javascript',
    '.jsx':   'javascript',
    '.ts':    'typescript',
    '.tsx':   'typescript',
    '.html':  'html',
    '.htm':   'html',
    '.css':   'css',
    '.scss':  'scss',
    '.json':  'json',
    '.yaml':  'yaml',
    '.yml':   'yaml',
    '.toml':  'toml',
    '.md':    'markdown',
    '.sh':    'shell',
    '.bash':  'shell',
    '.sql':   'sql',
    '.xml':   'xml',
    '.go':    'go',
    '.rs':    'rust',
    '.java':  'java',
    '.cpp':   'cpp',
    '.c':     'c',
    '.h':     'c',
    '.rb':    'ruby',
    '.php':   'php',
    '.dockerfile': 'dockerfile',
}

# What the editor opens (1 MB), and what it opens if the person insists (5 MB).
MAX_FILE_SIZE = 1 * 1024 * 1024
HARD_MAX_FILE_SIZE = 5 * 1024 * 1024

# Shown as a picture instead of text.
IMAGE_EXTS = {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico'}

# One upload, or one zip.
MAX_UPLOAD_TOTAL     = 200 * 1024 * 1024
MAX_UPLOAD_FILES     = 2000
MAX_ZIP_RATIO        = 100                 # written / compressed bytes: more is a zip bomb


# ─── Helpers ──────────────────────────────────────────────────────────────────

def _get_project_path(project_id: int) -> str:
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute('SELECT ruta FROM projects WHERE id = ?', (project_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail=L('Proyecto no encontrado', 'Project not found'))
        ruta = row['ruta']
    finally:
        conn.close()

    if not os.path.isdir(ruta):
        raise HTTPException(status_code=404, detail=L('La carpeta del proyecto ya no está en el disco', "The project's folder is no longer on disk"))
    return ruta


def _safe_join(base: str, rel: str) -> str:
    """base + rel, never outside of base: normpath stops `../`, realpath stops links that
    point elsewhere."""
    rel = rel.lstrip('/').replace('\\', '/')
    full = os.path.normpath(os.path.join(base, rel))
    base_norm = os.path.normpath(base)
    if '\0' in rel or (not full.startswith(base_norm + os.sep) and full != base_norm):
        raise HTTPException(status_code=400, detail=L('Esa ruta está fuera del proyecto', 'That path is outside the project'))

    real_full = os.path.realpath(full)
    real_base = os.path.realpath(base)
    if not real_full.startswith(real_base + os.sep) and real_full != real_base:
        raise HTTPException(status_code=400, detail=L('Esa ruta está fuera del proyecto', 'That path is outside the project'))

    return full


# ─── Secrets: never read, searched, written or deleted from here ─────────────
# _safe_join keeps us inside the project, but when the project is Jarvis's own repo its
# token and its .env are inside. Blocked by name AND by real path.
_JARVIS_ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), '..', '..'))
_JARVIS_DATA = os.path.join(_JARVIS_ROOT, 'data')
_JARVIS_ENV  = os.path.join(_JARVIS_ROOT, 'plotspace', '.env')
# With JARVIS_DATA_DIR the data lives somewhere else.
_DATA_ACTIVO = os.path.realpath(datadir.DATA_DIR)


# Committed on purpose, without values: a file like any other.
_ENV_DE_EJEMPLO = ('.example', '.sample', '.template', '.dist')


def _nombre_secreto(nombre: str) -> bool:
    return nombre in HIDDEN_FILES or (
        nombre.startswith('.env') and not nombre.endswith(_ENV_DE_EJEMPLO))


def _es_servible(full: str) -> bool:
    """False for a secret."""
    if _nombre_secreto(os.path.basename(full)):
        return False
    real = os.path.realpath(full)
    # Its real name too: `notes.txt` can be a link to a .env.
    if _nombre_secreto(os.path.basename(real)):
        return False
    if real == _JARVIS_ENV or real == _JARVIS_DATA or real.startswith(_JARVIS_DATA + os.sep):
        return False
    if real == _DATA_ACTIVO or real.startswith(_DATA_ACTIVO + os.sep):
        return False
    return True


def _guard_servible(full: str) -> None:
    if not _es_servible(full):
        raise HTTPException(status_code=403, detail=L('Ese archivo está protegido', 'That file is protected'))


def _detectar_lenguaje(path: str) -> str:
    name = os.path.basename(path).lower()
    if name == 'dockerfile':
        return 'dockerfile'
    if name in ('makefile', 'gnumakefile'):
        return 'makefile'
    _, ext = os.path.splitext(name)
    return LANG_BY_EXT.get(ext, 'plaintext')


def _construir_arbol(base: str, rel_path: str = '') -> list:
    """The whole tree: folders first, then files, each by name."""
    abs_dir = os.path.join(base, rel_path) if rel_path else base
    if not os.path.isdir(abs_dir):
        return []

    try:
        entries = os.listdir(abs_dir)
    except PermissionError:
        return []

    dirs, files = [], []
    for entry in entries:
        if entry in IGNORE_DIRS or _nombre_secreto(entry):
            continue

        full_path = os.path.join(abs_dir, entry)
        if not _es_servible(full_path):
            continue
        rel       = os.path.join(rel_path, entry) if rel_path else entry
        rel       = rel.replace('\\', '/')

        try:
            if os.path.isdir(full_path):
                # A linked folder is shown but never walked: it may leave the project,
                # and two links to a parent folder make the walk exponential.
                enlace = os.path.islink(full_path)
                dirs.append({
                    'name':     entry,
                    'path':     rel,
                    'type':     'dir',
                    'children': [] if enlace else _construir_arbol(base, rel),
                    **({'enlace': True} if enlace else {}),
                })
            elif os.path.isfile(full_path):
                files.append({
                    'name': entry,
                    'path': rel,
                    'type': 'file',
                })
        except (PermissionError, OSError):
            continue

    # The tools' own (.github, .jarvis, .prettierrc) after the project's.
    orden = lambda x: (x['name'].startswith('.'), x['name'].lower())
    dirs.sort(key=orden)
    files.sort(key=orden)
    return dirs + files


def _git_run(base: str, *args: str) -> subprocess.CompletedProcess:
    """Blocking: call it in a thread."""
    return subprocess.run(
        ['git', '--no-optional-locks', '-C', base, *args],   # the agents need index.lock
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=10,
    )


def _mapear_xy(xy: str) -> str:
    """The two letters of `status --porcelain` (index, working tree) → one."""
    if xy == '??':
        return 'U'
    x, y = xy[0], xy[1]
    if 'R' in (x, y):
        return 'R'
    if 'C' in (x, y):
        return 'C'
    if 'D' in (x, y):
        return 'D'
    if 'A' in (x, y):
        return 'A'
    if 'M' in (x, y):
        return 'M'
    return 'M'


def _git_status_map(base: str) -> dict:
    """{'git': bool, 'branch': str|None, 'files': {path: code}}. Blocking."""
    # Its own repository, or the bigger one it is a folder of.
    if gitutil.ubicar(base) is None:
        return {'git': False, 'branch': None, 'files': {}}

    branch = None
    try:
        b = _git_run(base, 'rev-parse', '--abbrev-ref', 'HEAD')
        if b.returncode == 0:
            name = b.stdout.decode('utf-8', 'replace').strip()
            branch = None if name == 'HEAD' else name
    except (OSError, subprocess.TimeoutExpired):
        pass

    # status --porcelain -z — the SHARED short-TTL cache (core/git_estado): the
    # sidebar badge and Review read the same run, with paths relative to `base`.
    rc, raw = git_estado.status_z(base)
    if rc != 0:
        return {'git': True, 'branch': branch, 'files': {}}
    files: dict = {}
    for xy, path, _origen in git_estado.entradas(raw):      # a rename counts under its new path
        path = path.replace('\\', '/')
        if not publicar.solo_de_jarvis(base, path):
            files[path] = _mapear_xy(xy)

    return {'git': True, 'branch': branch, 'files': files}


# ─── Endpoints ────────────────────────────────────────────────────────────────

# What was created from this window: in Jarvis's own folder only that can be deleted from
# here. In memory. project_id → set(rel).
_CREADOS_UI: dict = {}
def _marcar_creado(pid, rel):    _CREADOS_UI.setdefault(int(pid), set()).add(rel)
def _fue_creado_ui(pid, rel):    return rel in _CREADOS_UI.get(int(pid), set())
def _olvidar_creado(pid, rel):   _CREADOS_UI.get(int(pid), set()).discard(rel)


@router.get("/{project_id}/files/tree")
async def obtener_arbol(project_id: int):
    ruta = _get_project_path(project_id)
    # Thousands of stat(): on the event loop they freeze every terminal.
    children = await asyncio.to_thread(_construir_arbol, ruta)
    from plotspace.routers.projects import _es_ruta_protegida   # they import each other
    return {
        'root':      ruta,
        'name':      os.path.basename(ruta.rstrip('/')) or ruta,
        'children':  children,
        # Jarvis's own folder: only what is in `creados` can be deleted from here.
        'protegido': _es_ruta_protegida(ruta),
        'creados':   sorted(_CREADOS_UI.get(int(project_id), set())),
    }


def _en_disco(base: str, rel: str):
    """[mtime, size] as /files/read gives them, or None: the editor's cheap question
    «did it change?» before reading the file again."""
    try:
        full = _safe_join(base, rel)
        _guard_servible(full)
        st = os.stat(full)
    except (HTTPException, OSError):
        return None
    return [st.st_mtime, st.st_size]


@router.get("/{project_id}/files/git-status")
async def git_status(project_id: int, abierto: List[str] = Query([])):
    """Git state per file, for the tree: {git, branch, files: {path: code}}. With
    `abierto` (the files open in the editor), `disco`: {path: [mtime, size] | null}."""
    base = _get_project_path(project_id)

    def leer():
        d = _git_status_map(base)
        if abierto:
            d['disco'] = {p: _en_disco(base, p) for p in abierto[:40]}
        return d
    return await asyncio.to_thread(leer)


def _motivo(razon: str) -> str:
    """Why a file opens read-only, for the person."""
    return {
        'binario': L('No es un archivo de texto: no se puede editar acá.',
                     "It isn't a text file: it can't be edited here."),
        'codificacion': L('Solo se puede leer: tiene partes que no son texto, y guardarlo desde acá las rompería.',
                          "It can only be read: parts of it aren't text, and saving it from here would break them."),
        'permiso': L('No tenés permiso para escribir este archivo.',
                     "You don't have permission to write this file."),
        'grande': L('Es demasiado grande para editarlo acá.', "It's too big to edit here."),
    }[razon]


def _cabeza_binaria(full: str) -> bool:
    """A NUL in the first bytes, before reading a file that may be huge."""
    with open(full, 'rb') as f:
        cabeza = f.read(1024)
    return b'\x00' in cabeza and not cabeza.startswith((b'\xff\xfe', b'\xfe\xff'))


def _describir(full: str, path: str, datos: bytes) -> dict:
    """What the editor needs to show `datos`, the content of `full`."""
    d = {'path': path, 'size': len(datos), 'mtime': os.path.getmtime(full),
         'version': texto_archivo.version(datos)}
    if len(datos) > HARD_MAX_FILE_SIZE:
        return {**d, 'solo_lectura': True, 'razon': 'grande', 'motivo': _motivo('grande')}
    t = texto_archivo.leer(datos)
    if t is None:
        return {**d, 'binary': True, 'kind': 'binary',
                'solo_lectura': True, 'razon': 'binario', 'motivo': _motivo('binario')}
    razon = t.motivo or ('' if os.access(full, os.W_OK) else 'permiso')
    return {**d, 'content': t.texto, 'language': _detectar_lenguaje(full),
            'encoding': t.codificacion, 'eol': t.eol,
            'solo_lectura': bool(razon), 'razon': razon or None, 'motivo': _motivo(razon) if razon else None}


def _leer_archivo(full: str, path: str, force: bool, version: Optional[str]) -> dict:
    size = os.path.getsize(full)
    es_imagen = os.path.splitext(full.lower())[1] in IMAGE_EXTS
    if es_imagen or _cabeza_binaria(full):
        return {'path': path, 'size': size, 'mtime': os.path.getmtime(full), 'binary': True,
                'kind': 'image' if es_imagen else 'binary',
                'solo_lectura': True, 'razon': 'binario', 'motivo': _motivo('binario')}
    limite = HARD_MAX_FILE_SIZE if force else MAX_FILE_SIZE
    if size > limite:
        raise HTTPException(status_code=413, detail=L(f'El archivo es demasiado grande (más de {limite // 1024} KB)', f'The file is too big (over {limite // 1024} KB)'))
    with open(full, 'rb') as f:
        datos = f.read()
    if version and version == texto_archivo.version(datos):
        return {'path': path, 'size': size, 'mtime': os.path.getmtime(full), 'version': version, 'igual': True}
    return _describir(full, path, datos)


@router.get("/{project_id}/files/read")
async def leer_archivo(project_id: int, path: str = Query(...), force: bool = Query(False),
                       version: Optional[str] = Query(None)):
    """A file for the editor: content (always with `\\n`), language, encoding, line
    endings and the `version` to send back when saving. Binary → no content;
    `solo_lectura` + `motivo` when it can't be saved from here. With `version`, a file
    that is still the same answers `igual` without its content."""
    base     = _get_project_path(project_id)
    full     = _safe_join(base, path)
    _guard_servible(full)

    if not os.path.isfile(full):
        raise HTTPException(status_code=404, detail=L('Ese archivo ya no existe', 'That file no longer exists'))
    try:
        return await asyncio.to_thread(_leer_archivo, full, path, force, version)
    except HTTPException:
        raise
    except Exception as e:
        # The raw message (absolute paths, errno) stays in the log.
        print(f'[files] Error leyendo {full}: {e}')
        raise HTTPException(status_code=500, detail=L('No se pudo leer el archivo', "Couldn't read the file"))


class FileSaveRequest(BaseModel):
    path:    str
    content: str
    version: Optional[str] = None   # the one that was read; if the file changed since → 409
    crear:   bool = False           # a new file: 409 if something is already there


class _NoGuardado(Exception):
    def __init__(self, status: int, codigo: str, detail: str, actual: Optional[dict] = None):
        super().__init__(codigo)
        self.status, self.cuerpo = status, {'codigo': codigo, 'detail': detail, 'actual': actual}


# Compare and write are one step for the saves of this server.
_GUARDANDO = threading.Lock()


def _crear_archivo(full: str, datos: bytes) -> None:
    padre = os.path.dirname(full)
    try:
        os.makedirs(padre, exist_ok=True)
        with open(full, 'xb') as f:
            f.write(datos)
    except (FileExistsError, NotADirectoryError):
        if os.path.lexists(full):
            raise _NoGuardado(409, 'existe', L('Ya existe', 'It already exists')) from None
        while not os.path.lexists(padre):
            padre = os.path.dirname(padre)
        nombre = os.path.basename(padre)
        raise _NoGuardado(400, 'ruta', L(f'«{nombre}» es un archivo, no una carpeta.',
                                         f'“{nombre}” is a file, not a folder.')) from None


def _visible(c: str) -> str:
    return c if c.isprintable() else f'U+{ord(c):04X}'


def _guardar_archivo(full: str, path: str, content: str, version: Optional[str], crear: bool) -> dict:
    with _GUARDANDO:
        original = None
        if not crear:
            if os.path.exists(full) and not os.path.isfile(full):    # a folder, a pipe…
                raise _NoGuardado(409, 'solo_lectura', _motivo('binario'))
            try:
                with open(full, 'rb') as f:
                    original = f.read()
            except (FileNotFoundError, NotADirectoryError):
                if version:
                    raise _NoGuardado(409, 'borrado', L('El archivo ya no está en el disco.',
                                                        'The file is no longer on disk.')) from None
        try:
            datos = texto_archivo.escribir(content, original)
        except texto_archivo.NoEsTexto as e:
            raise _NoGuardado(409, 'solo_lectura', _motivo(str(e)), _describir(full, path, original)) from None
        except texto_archivo.CaracterImposible as e:
            raise _NoGuardado(422, 'caracter', L(
                f'El archivo está en {e.codificacion}, que no tiene el carácter «{_visible(e.caracter)}».',
                f'The file is in {e.codificacion}, which has no “{_visible(e.caracter)}” character.')) from None
        if original is None:
            _crear_archivo(full, datos)
        elif datos != original:
            if version and version != texto_archivo.version(original):
                raise _NoGuardado(409, 'cambio', L('El archivo cambió en el disco desde que lo abriste.',
                                                   'The file changed on disk since you opened it.'),
                                  _describir(full, path, original))
            if not os.access(full, os.W_OK):
                raise _NoGuardado(409, 'solo_lectura', _motivo('permiso'), _describir(full, path, original))
            escritura.escribir_atomico(full, datos)
        return {'ok': True, 'path': path, 'size': len(datos), 'mtime': os.path.getmtime(full),
                'version': texto_archivo.version(datos), 'nuevo': original is None}


@router.post("/{project_id}/files/save")
async def guardar_archivo(project_id: int, datos: FileSaveRequest):
    """Saves a file in the format it had (encoding, BOM, line endings, permissions).
    Refused saves answer {detail, codigo, actual}: `cambio`, `borrado`, `existe`,
    `solo_lectura` (409), `caracter` (422), `ruta` (400); `actual` is what is on disk
    now, as /files/read gives it."""
    base = _get_project_path(project_id)
    full = _safe_join(base, datos.path)
    _guard_servible(full)
    try:
        r = await asyncio.to_thread(_guardar_archivo, full, datos.path, datos.content, datos.version, datos.crear)
    except _NoGuardado as e:
        return JSONResponse(status_code=e.status, content=e.cuerpo)
    except Exception as e:
        # The raw message (absolute paths, errno) stays in the log.
        print(f'[files] Error guardando {full}: {e}')
        raise HTTPException(status_code=500, detail=L('No se pudo guardar el archivo', "Couldn't save the file"))
    if r.pop('nuevo'):
        _marcar_creado(project_id, datos.path)
    return r


# ─── Uploads ─────────────────────────────────────────────────────────────────

# One file; MAX_UPLOAD_TOTAL still rules over all of them.
MAX_UPLOAD_SIZE = 50 * 1024 * 1024

# Bytes really written by a zip, whatever its headers say.
MAX_UNZIP_TOTAL = 200 * 1024 * 1024
_ZIP_CHUNK = 1024 * 1024


def _escribir_subido(project_id: int, base: str, dest: str, contenido: bytes, queda_lugar: bool) -> Optional[str]:
    """Blocking. Writes an uploaded file; another one that was there goes to the bin → its
    id there ('' = it was the same, None = there was none). FileExistsError when it can't be kept."""
    if os.path.lexists(dest):
        if os.path.isdir(dest) or not queda_lugar:
            raise FileExistsError(dest)
        with open(dest, 'rb') as f:
            if f.read() == contenido:
                return ''
    ident = papelera.tirar(project_id, base, os.path.relpath(dest, base)) if os.path.lexists(dest) else None
    try:
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest, 'wb') as out:
            out.write(contenido)
    except OSError:
        if ident:
            if os.path.lexists(dest):
                os.remove(dest)
            papelera.restaurar(ident, dest)
        raise
    return ident


@router.post("/{project_id}/files/upload")
async def subir_archivos(
    project_id: int,
    files: List[UploadFile] = File(...),
    rel_paths: List[str] = Form([]),
    target_dir: str = Query("", description="Folder inside the project (empty = its root)"),
):
    """One or more files. `rel_paths[i]` keeps the folder file i came in (a folder that
    was dropped); without it, its name."""
    base = _get_project_path(project_id)
    full_target = _safe_join(base, target_dir) if target_dir else base

    if not os.path.isdir(full_target):
        try:
            os.makedirs(full_target, exist_ok=True)
        except Exception as e:
            raise HTTPException(status_code=400, detail=L(f'No pude crear la carpeta: {e}', f"Couldn't create the folder: {e}"))

    if len(files) > MAX_UPLOAD_FILES:
        raise HTTPException(status_code=413,
                            detail=L(f'Son demasiados archivos (más de {MAX_UPLOAD_FILES})', f'Too many files (over {MAX_UPLOAD_FILES})'))

    subidos = []
    reemplazados = []
    rechazados = []
    total_bytes = 0
    for i, f in enumerate(files):
        basename = os.path.basename(f.filename or "").strip()
        rel = rel_paths[i] if i < len(rel_paths) and rel_paths[i] else basename
        rel = (rel or "").replace('\\', '/').strip()
        if not rel:
            continue

        segmentos = [s for s in rel.split('/') if s and s != '.']
        if any(s in IGNORE_DIRS for s in segmentos):
            rechazados.append({'archivo': rel, 'motivo': L('es de las que no se suben', 'that folder is never uploaded')})
            continue

        nombre = segmentos[-1] if segmentos else basename
        if _nombre_secreto(nombre):
            rechazados.append({'archivo': rel, 'motivo': L('puede tener claves', 'may hold keys')})
            continue

        try:
            contenido = await f.read()
        except Exception as e:
            rechazados.append({'archivo': rel, 'motivo': L(f'no se pudo leer: {e}', f"couldn't be read: {e}")})
            continue

        if len(contenido) > MAX_UPLOAD_SIZE:
            rechazados.append({'archivo': rel,
                               'motivo': L(f'es demasiado grande (más de {MAX_UPLOAD_SIZE // 1024} KB)', f'too big (over {MAX_UPLOAD_SIZE // 1024} KB)')})
            continue

        total_bytes += len(contenido)
        if total_bytes > MAX_UPLOAD_TOTAL:
            rechazados.append({'archivo': rel,
                               'motivo': L(f'pasa el total de {MAX_UPLOAD_TOTAL // (1024 * 1024)} MB', f'over the total of {MAX_UPLOAD_TOTAL // (1024 * 1024)} MB')})
            break

        try:
            dest = _safe_join(full_target, rel)
        except HTTPException:
            rechazados.append({'archivo': rel, 'motivo': L('la ruta no sirve', "that path can't be used")})
            continue
        if not _es_servible(dest):
            rechazados.append({'archivo': rel, 'motivo': L('ese lugar está protegido', 'that place is protected')})
            continue

        rel_final = os.path.relpath(dest, base).replace('\\', '/')
        try:
            ident = await asyncio.to_thread(_escribir_subido, project_id, base, dest, contenido, len(reemplazados) < papelera.MAX // 2)
        except FileExistsError:
            rechazados.append({'archivo': rel, 'motivo': L('ya hay algo con ese nombre', 'something with that name is already there')})
            continue
        except OSError as e:
            print(f'[files] subir {dest}: {e}')
            rechazados.append({'archivo': rel, 'motivo': L('no se pudo escribir', "it couldn't be written")})
            continue
        subidos.append(rel_final)
        if ident:
            reemplazados.append({'archivo': rel_final, 'deshacer': ident})
        elif ident is None:
            _marcar_creado(project_id, rel_final)

    return {'ok': True, 'subidos': subidos, 'reemplazados': reemplazados, 'rechazados': rechazados}


def _nombre_carpeta_zip(filename: str) -> str:
    """The name of the folder a zip becomes; never empty."""
    stem = os.path.basename(filename or '').replace('\\', '/').split('/')[-1]
    if stem.lower().endswith('.zip'):
        stem = stem[:-4]
    stem = stem.strip().strip('.').strip()
    return stem or 'zip-extraido'


def _analizar_raiz_zip(nombres: list) -> tuple:
    """(True, '') when it has loose files or several folders at the top; (False, name)
    when a single folder holds everything."""
    tops = set()
    archivo_arriba = False
    for nombre in nombres:
        rel = nombre.replace('\\', '/').strip()
        segmentos = [s for s in rel.split('/') if s and s != '.']
        if not segmentos:
            continue
        tops.add(segmentos[0])
        if len(segmentos) == 1 and not rel.endswith('/'):
            archivo_arriba = True
    if not tops:
        return False, ''
    if len(tops) == 1 and not archivo_arriba:
        return False, next(iter(tops))
    return True, ''


def _extraer_zip_bytes(project_id: int, base: str, full_target: str,
                       raw: bytes, nombre_zip: str) -> dict:
    """Blocking: call it in a thread.

    A zip always becomes a NEW folder with its name (-2, -3 if it is taken), never loose
    files. If all it has is a folder with that same name, that one is the folder:
    never <name>/<name>/. Each member goes through _safe_join, and what counts for the
    limits is what is really written."""
    comprimido = len(raw)
    if not zipfile.is_zipfile(io.BytesIO(raw)):
        raise HTTPException(status_code=400, detail=L('Ese archivo no es un .zip válido', "That file isn't a valid .zip"))

    subidos = []
    rechazados = []
    total_escrito = 0
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            nombres = z.namelist()
            if len(nombres) > MAX_UPLOAD_FILES:
                raise HTTPException(status_code=413,
                                    detail=L(f'El zip tiene demasiados archivos (más de {MAX_UPLOAD_FILES})', f'The zip has too many files (over {MAX_UPLOAD_FILES})'))

            stem = _nombre_carpeta_zip(nombre_zip)
            carpeta, n = stem, 2
            while os.path.exists(os.path.join(full_target, carpeta)):
                carpeta = f"{stem}-{n}"
                n += 1
            envolver, top = _analizar_raiz_zip(nombres)
            raiz_es_stem = (not envolver) and top == stem

            for nombre in nombres:
                rel = nombre.replace('\\', '/').strip()
                if not rel or rel.endswith('/'):
                    continue  # the folders themselves

                segmentos = [s for s in rel.split('/') if s and s != '.']
                if '..' in segmentos:
                    # _safe_join only stops it from leaving the project, not the folder.
                    rechazados.append({'archivo': rel, 'motivo': L('la ruta no sirve', "that path can't be used")})
                    continue
                if raiz_es_stem:
                    segmentos = segmentos[1:]
                segmentos = [carpeta] + segmentos
                if len(segmentos) < 2:
                    continue
                rel = '/'.join(segmentos)
                if any(s in IGNORE_DIRS for s in segmentos):
                    rechazados.append({'archivo': rel, 'motivo': L('es de las que no se suben', 'that folder is never uploaded')})
                    continue

                final = segmentos[-1]
                if _nombre_secreto(final):
                    rechazados.append({'archivo': rel, 'motivo': L('puede tener claves', 'may hold keys')})
                    continue

                try:
                    dest = _safe_join(full_target, rel)
                except HTTPException:
                    rechazados.append({'archivo': rel, 'motivo': L('la ruta no sirve', "that path can't be used")})
                    continue
                if not _es_servible(dest):
                    rechazados.append({'archivo': rel, 'motivo': L('ese lugar está protegido', 'that place is protected')})
                    continue

                # The declared size is enough to refuse it before unpacking.
                try:
                    info = z.getinfo(nombre)
                except KeyError as e:
                    rechazados.append({'archivo': rel, 'motivo': L(f'no se pudo leer del zip: {e}', f"couldn't be read from the zip: {e}")})
                    continue
                if info.file_size > MAX_UPLOAD_SIZE:
                    rechazados.append({'archivo': rel,
                                       'motivo': L(f'es demasiado grande (más de {MAX_UPLOAD_SIZE // 1024} KB)', f'too big (over {MAX_UPLOAD_SIZE // 1024} KB)')})
                    continue
                if total_escrito + info.file_size > MAX_UNZIP_TOTAL:
                    rechazados.append({'archivo': rel,
                                       'motivo': L(f'el zip abierto pasa los {MAX_UNZIP_TOTAL // (1024 * 1024)} MB', f'the zip unpacks to more than {MAX_UNZIP_TOTAL // (1024 * 1024)} MB')})
                    break

                # In chunks: the header may lie, and memory has a limit.
                try:
                    partes = []
                    leidos = 0
                    with z.open(info) as src:
                        while leidos <= MAX_UPLOAD_SIZE:
                            chunk = src.read(min(_ZIP_CHUNK, MAX_UPLOAD_SIZE + 1 - leidos))
                            if not chunk:
                                break
                            partes.append(chunk)
                            leidos += len(chunk)
                    data = b''.join(partes)
                except Exception as e:
                    rechazados.append({'archivo': rel, 'motivo': L(f'no se pudo leer del zip: {e}', f"couldn't be read from the zip: {e}")})
                    continue

                if len(data) > MAX_UPLOAD_SIZE:
                    rechazados.append({'archivo': rel,
                                       'motivo': L(f'es demasiado grande (más de {MAX_UPLOAD_SIZE // 1024} KB)', f'too big (over {MAX_UPLOAD_SIZE // 1024} KB)')})
                    continue

                total_escrito += len(data)
                if total_escrito > MAX_UNZIP_TOTAL:
                    rechazados.append({'archivo': rel,
                                       'motivo': L(f'el zip abierto pasa los {MAX_UNZIP_TOTAL // (1024 * 1024)} MB', f'the zip unpacks to more than {MAX_UNZIP_TOTAL // (1024 * 1024)} MB')})
                    break
                if comprimido > 0 and total_escrito / comprimido > MAX_ZIP_RATIO:
                    rechazados.append({'archivo': rel,
                                       'motivo': L('el zip se agranda demasiado al abrirlo', 'the zip grows too much when unpacked')})
                    break

                try:
                    os.makedirs(os.path.dirname(dest), exist_ok=True)
                    with open(dest, 'wb') as out:
                        out.write(data)
                    rel_final = os.path.relpath(dest, base).replace('\\', '/')
                    subidos.append(rel_final)
                    _marcar_creado(project_id, rel_final)
                except Exception as e:
                    rechazados.append({'archivo': rel, 'motivo': L(f'no se pudo escribir: {e}', f"couldn't be written: {e}")})
    except zipfile.BadZipFile:
        raise HTTPException(status_code=400, detail=L('Ese archivo no es un .zip válido', "That file isn't a valid .zip"))

    return {'subidos': subidos, 'rechazados': rechazados, 'carpeta': carpeta}


@router.post("/{project_id}/files/upload-zip")
async def subir_zip(
    project_id: int,
    file: UploadFile = File(...),
    target_dir: str = Query("", description="Folder inside the project (empty = its root)"),
):
    """A .zip from the person's computer, unpacked into its own folder."""
    base = _get_project_path(project_id)
    full_target = _safe_join(base, target_dir) if target_dir else base
    os.makedirs(full_target, exist_ok=True)

    raw = await file.read(MAX_UPLOAD_TOTAL + 1)
    if len(raw) > MAX_UPLOAD_TOTAL:
        raise HTTPException(status_code=413,
                            detail=L(f'El zip es demasiado grande (más de {MAX_UPLOAD_TOTAL // (1024 * 1024)} MB)', f'The zip is too big (over {MAX_UPLOAD_TOTAL // (1024 * 1024)} MB)'))
    resultado = await asyncio.to_thread(
        _extraer_zip_bytes, project_id, base, full_target, raw, file.filename or '')
    return {'ok': True, **resultado}


class ExtractZipRequest(BaseModel):
    path: str


@router.post("/{project_id}/files/extract-zip")
async def extraer_zip(project_id: int, datos: ExtractZipRequest):
    """A .zip that is already in the project, unpacked next to it. The .zip stays."""
    base = _get_project_path(project_id)
    rel = (datos.path or '').strip()
    if not rel:
        raise HTTPException(status_code=400, detail=L('Falta el nombre', 'The name is missing'))

    full = _safe_join(base, rel)
    _guard_servible(full)
    if not os.path.isfile(full):
        raise HTTPException(status_code=404, detail=L('Ese archivo ya no existe', 'That file no longer exists'))

    raw = await asyncio.to_thread(lambda: open(full, 'rb').read())
    full_target = os.path.dirname(full)
    resultado = await asyncio.to_thread(
        _extraer_zip_bytes, project_id, base, full_target, raw, os.path.basename(full))

    return {'ok': True, **resultado}


# ─── New folder (move, delete, search: routers/archivos.py) ──────────────────

class MkdirRequest(BaseModel):
    path: str


@router.post("/{project_id}/files/mkdir")
async def crear_directorio(project_id: int, datos: MkdirRequest):
    """A folder, with its parents. 409 if there is something there."""
    base = _get_project_path(project_id)
    rel = (datos.path or '').strip()
    if not rel:
        raise HTTPException(status_code=400, detail=L('Falta el nombre', 'The name is missing'))

    full = _safe_join(base, rel)
    _guard_servible(full)

    if os.path.exists(full):
        raise HTTPException(status_code=409, detail=L('Ya existe', 'It already exists'))

    try:
        os.makedirs(full, exist_ok=False)
    except FileExistsError:
        raise HTTPException(status_code=409, detail=L('Ya existe', 'It already exists'))
    except Exception as e:
        raise HTTPException(status_code=500, detail=L(f'No pude crear la carpeta: {e}', f"Couldn't create the folder: {e}"))

    _marcar_creado(project_id, rel)
    return {'ok': True, 'path': rel}
