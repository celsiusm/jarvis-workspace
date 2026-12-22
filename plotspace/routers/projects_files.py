"""
Endpoints para explorar y editar archivos de un proyecto (árbol del strip y
editor deslizable).
"""
import asyncio
import io
import os
import shutil
import subprocess
import threading
import zipfile
from typing import List, Optional

from fastapi import APIRouter, HTTPException, Query, UploadFile, File, Form
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel

from plotspace.core.database import get_db
from plotspace.core import datadir, escritura, git_estado, texto_archivo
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

# Directorios a ignorar en el árbol de archivos
IGNORE_DIRS = {
    '.git', '.worktrees', '__pycache__', 'node_modules',
    'venv', '.venv', '.workspace', '.idea', '.vscode',
    'dist', 'build', '.next', '.cache',
}

# Archivos a ocultar (seguridad). Incluye los secretos del PROPIO Jarvis por si
# su repo está registrado como proyecto navegable (el caso real que filtraba el
# token y la API key vía el editor).
HIDDEN_FILES = {
    '.env', '.env.local', '.env.production', '.env.development',
    'jarvis_token.txt', 'telegram.json',
    'jarvis.db', 'jarvis.db-wal', 'jarvis.db-shm',
}

# Extensión → lenguaje Monaco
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

# Tamaño máximo para leer un archivo en el editor (1 MB)
MAX_FILE_SIZE = 1 * 1024 * 1024

# Tope duro al forzar la apertura de un archivo grande (5 MB)
HARD_MAX_FILE_SIZE = 5 * 1024 * 1024

# Extensiones tratadas como imagen (preview en vez de Monaco)
IMAGE_EXTS = {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico'}

# ─── Límites transversales (preparación; los consumen Fases 6 y 7) ──────────────
# Upload (carpetas + zip): tope global de bytes y de cantidad de archivos.
MAX_UPLOAD_TOTAL     = 200 * 1024 * 1024   # 200 MB sumando todos los archivos
MAX_UPLOAD_FILES     = 2000                # nº máximo de archivos por subida
# Zip: ratio máximo de descompresión (anti zip-bomb).
MAX_ZIP_RATIO        = 100                 # bytes escritos / bytes comprimidos


# ─── Helpers ──────────────────────────────────────────────────────────────────

def _get_project_path(project_id: int) -> str:
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute('SELECT ruta FROM projects WHERE id = ?', (project_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Proyecto no encontrado")
        ruta = row['ruta']
    finally:
        conn.close()

    if not os.path.isdir(ruta):
        raise HTTPException(status_code=404, detail="La ruta del proyecto no existe en disco")
    return ruta


def _safe_join(base: str, rel: str) -> str:
    """Une base + rel evitando escapes con .. (normpath) y con symlinks (realpath).

    Doble capa: normpath atrapa traversal léxico (../); realpath atrapa symlinks
    que apuntan fuera del proyecto (defensa anti zip-slip / anti-traversal, spec §4.1).
    """
    rel = rel.lstrip('/').replace('\\', '/')
    full = os.path.normpath(os.path.join(base, rel))
    base_norm = os.path.normpath(base)
    if not full.startswith(base_norm + os.sep) and full != base_norm:
        raise HTTPException(status_code=400, detail="Ruta inválida (fuera del proyecto)")

    # Anti-symlink: la ruta REAL (resuelta) debe seguir dentro de la base REAL.
    real_full = os.path.realpath(full)
    real_base = os.path.realpath(base)
    if not real_full.startswith(real_base + os.sep) and real_full != real_base:
        raise HTTPException(status_code=400, detail="Ruta inválida (fuera del proyecto)")

    return full


# ─── Guard de secretos (read/raw/stat/search/save/delete) ────────────────────
# El _safe_join confina al proyecto, pero si el proyecto ES el repo de Jarvis,
# data/jarvis_token.txt y plotspace/.env quedan DENTRO del proyecto y se servirían.
# Este guard los bloquea por nombre Y por ruta real (cubre symlinks y el caso
# repo-como-proyecto), pase lo que pase el _safe_join.
_JARVIS_ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), '..', '..'))
_JARVIS_DATA = os.path.join(_JARVIS_ROOT, 'data')
_JARVIS_ENV  = os.path.join(_JARVIS_ROOT, 'plotspace', '.env')   # (antes backend/.env: alias retirado)
# Con JARVIS_DATA_DIR los datos pueden vivir FUERA del repo: ese directorio
# activo (token/DB) tampoco debe poder servirse desde el editor.
_DATA_ACTIVO = os.path.realpath(datadir.DATA_DIR)


# Committed on purpose, without values: a file like any other.
_ENV_DE_EJEMPLO = ('.example', '.sample', '.template', '.dist')


def _nombre_secreto(nombre: str) -> bool:
    return nombre in HIDDEN_FILES or (
        nombre.startswith('.env') and not nombre.endswith(_ENV_DE_EJEMPLO))


def _es_servible(full: str) -> bool:
    """False si el archivo es un secreto que NO debe leerse/servirse/buscarse."""
    if _nombre_secreto(os.path.basename(full)):
        return False
    real = os.path.realpath(full)
    # El nombre REAL también: un symlink `notas.txt -> ../otro/.env` pasaba el
    # chequeo por nombre (es `notas.txt`) y servía el .env de destino.
    if _nombre_secreto(os.path.basename(real)):
        return False
    if real == _JARVIS_ENV or real == _JARVIS_DATA or real.startswith(_JARVIS_DATA + os.sep):
        return False
    if real == _DATA_ACTIVO or real.startswith(_DATA_ACTIVO + os.sep):
        return False
    return True


def _guard_servible(full: str) -> None:
    """Aborta con 403 si la ruta no es servible (secreto protegido)."""
    if not _es_servible(full):
        raise HTTPException(status_code=403, detail="Archivo protegido")


def _detectar_lenguaje(path: str) -> str:
    name = os.path.basename(path).lower()
    if name == 'dockerfile':
        return 'dockerfile'
    if name in ('makefile', 'gnumakefile'):
        return 'makefile'
    _, ext = os.path.splitext(name)
    return LANG_BY_EXT.get(ext, 'plaintext')


def _construir_arbol(base: str, rel_path: str = '') -> list:
    """Construye recursivamente el árbol de archivos. Carpetas primero, después archivos, ambos alfabéticos."""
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
        if not _es_servible(full_path):   # no listar secretos (data/, .env, token, db…)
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

    dirs.sort(key=lambda x: x['name'].lower())
    files.sort(key=lambda x: x['name'].lower())
    return dirs + files


def _git_run(base: str, *args: str) -> subprocess.CompletedProcess:
    """Corre git -C <base> <args> síncrono, stdout/stderr SEPARADOS, con timeout.
    Pensado para llamarse dentro de run_in_executor (NO en el handler async)."""
    return subprocess.run(
        ['git', '--no-optional-locks', '-C', base, *args],   # no pisar index.lock de los agentes
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=10,
    )


def _mapear_xy(xy: str) -> str:
    """Traduce los dos chars de estado XY de --porcelain a un código de 1 letra.
    X = index, Y = working tree. '??' = untracked → 'U'."""
    if xy == '??':
        return 'U'
    x, y = xy[0], xy[1]
    # Renombre/copia tienen prioridad de letra propia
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
    # Cualquier otra combinación con cambios la tratamos como modificada
    return 'M'


def _git_status_map(base: str) -> dict:
    """Devuelve {'git': bool, 'branch': str|None, 'files': {path: code}}.
    Síncrono — invocar vía run_in_executor."""
    # 1) ¿Es un repo?
    try:
        chk = _git_run(base, 'rev-parse', '--is-inside-work-tree')
    except (FileNotFoundError, subprocess.TimeoutExpired):
        return {'git': False, 'branch': None, 'files': {}}
    if chk.returncode != 0 or chk.stdout.decode('utf-8', 'replace').strip() != 'true':
        return {'git': False, 'branch': None, 'files': {}}

    # 2) Worktrees: si el toplevel del repo != la ruta del proyecto, los paths de
    #    --porcelain salen relativos al toplevel y no encajarían con el árbol.
    #    En ese caso reportamos git:false en vez de pintar badges desalineados.
    try:
        top = _git_run(base, 'rev-parse', '--show-toplevel')
        toplevel = top.stdout.decode('utf-8', 'replace').strip()
    except subprocess.TimeoutExpired:
        return {'git': False, 'branch': None, 'files': {}}
    if toplevel and os.path.realpath(toplevel) != os.path.realpath(base):
        return {'git': False, 'branch': None, 'files': {}}

    # 3) Rama actual (puede ser HEAD desprendido → None)
    branch = None
    try:
        b = _git_run(base, 'rev-parse', '--abbrev-ref', 'HEAD')
        if b.returncode == 0:
            name = b.stdout.decode('utf-8', 'replace').strip()
            branch = None if name == 'HEAD' else name
    except subprocess.TimeoutExpired:
        pass

    # 4) status --porcelain -z — the SHARED short-TTL cache (core/git_estado):
    #    the sidebar badge and Review read the same run instead of their own.
    rc, raw = git_estado.status_z(base)
    if rc != 0:
        return {'git': True, 'branch': branch, 'files': {}}
    files: dict = {}
    for xy, path, _origen in git_estado.entradas(raw):
        files[path.replace('\\', '/')] = _mapear_xy(xy)   # R/C: the new path (origin not painted)

    return {'git': True, 'branch': branch, 'files': files}


# ─── Endpoints ────────────────────────────────────────────────────────────────

# Archivos/carpetas creados DESDE el creador del editor (franja). SOLO estos se
# pueden BORRAR desde el editor dentro del árbol protegido de Jarvis — los archivos
# reales de Jarvis no. En memoria (se pierde al reiniciar). project_id → set(rel).
_CREADOS_UI: dict = {}
def _marcar_creado(pid, rel):    _CREADOS_UI.setdefault(int(pid), set()).add(rel)
def _fue_creado_ui(pid, rel):    return rel in _CREADOS_UI.get(int(pid), set())
def _olvidar_creado(pid, rel):   _CREADOS_UI.get(int(pid), set()).discard(rel)


@router.get("/{project_id}/files/tree")
async def obtener_arbol(project_id: int):
    """Devuelve el árbol completo de archivos del proyecto."""
    ruta = _get_project_path(project_id)
    # En un thread: el walk recursivo (miles de stat()) en el event loop congelaba
    # todas las terminales/pollers al abrir el editor en repos grandes (auditoría perf).
    children = await asyncio.to_thread(_construir_arbol, ruta)
    from plotspace.routers.projects import _es_ruta_protegida   # lazy: evita import circular
    return {
        'root':      ruta,
        'name':      os.path.basename(ruta.rstrip('/')) or ruta,
        'children':  children,
        # True para el propio Jarvis (/home/user/jarvis): el front SOLO deja borrar
        # lo que se creó con el creador del editor (lista `creados`); el resto queda
        # protegido y el backend rechaza el DELETE (blindaje anti auto-destrucción).
        'protegido': _es_ruta_protegida(ruta),
        'creados':   sorted(_CREADOS_UI.get(int(project_id), set())),
    }


@router.get("/{project_id}/files/git-status")
async def git_status(project_id: int):
    """Estado git por archivo, para pintar el árbol. {git, branch, files:{path:code}}.
    Si no es repo → {git:false} con HTTP 200. Subprocess corre en executor."""
    base = _get_project_path(project_id)
    loop = asyncio.get_event_loop()
    return await loop.run_in_executor(None, _git_status_map, base)


def _motivo(razon: str) -> str:
    """Why a file opens read-only, for the person."""
    return {
        'binario': L('No es un archivo de texto: no se puede editar acá.',
                     "It isn't a text file: it can't be edited here."),
        'codificacion': L('Tiene partes que no son texto UTF-8: guardarlo desde acá las cambiaría.',
                          "Parts of it are not UTF-8 text: saving it from here would change them."),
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
        raise HTTPException(status_code=413, detail=f"Archivo demasiado grande (>{limite // 1024} KB)")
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
        raise HTTPException(status_code=404, detail="Archivo no encontrado")
    try:
        return await asyncio.to_thread(_leer_archivo, full, path, force, version)
    except HTTPException:
        raise
    except Exception as e:
        # The raw message (absolute paths, errno) stays in the log.
        print(f'[files] Error leyendo {full}: {e}')
        raise HTTPException(status_code=500, detail="No se pudo leer el archivo")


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
    # No permitir leer NI sobrescribir secretos (token/API key/db del propio Jarvis)
    _guard_servible(full)
    try:
        r = await asyncio.to_thread(_guardar_archivo, full, datos.path, datos.content, datos.version, datos.crear)
    except _NoGuardado as e:
        return JSONResponse(status_code=e.status, content=e.cuerpo)
    except Exception as e:
        # The raw message (absolute paths, errno) stays in the log.
        print(f'[files] Error guardando {full}: {e}')
        raise HTTPException(status_code=500, detail="No se pudo guardar el archivo")
    if r.pop('nuevo'):
        _marcar_creado(project_id, datos.path)   # creado desde la UI → borrable en el editor aun en Jarvis
    return r


# ─── Upload (file picker + drag&drop desde el escritorio) ────────────────────

# Tamaño máximo por archivo subido (50 MB — "cualquier tipo de archivo":
# fotos, PDFs, videos cortos; el tope global MAX_UPLOAD_TOTAL sigue mandando)
MAX_UPLOAD_SIZE = 50 * 1024 * 1024

# Anti zip-bomb: límite de bytes DESCOMPRIMIDOS escritos (no los del header)
MAX_UNZIP_TOTAL = 200 * 1024 * 1024    # 200 MB descomprimidos por zip
_ZIP_CHUNK = 1024 * 1024                # lectura por miembro en trozos de 1 MB


@router.post("/{project_id}/files/upload")
async def subir_archivos(
    project_id: int,
    files: List[UploadFile] = File(...),
    rel_paths: List[str] = Form([]),
    target_dir: str = Query("", description="Subcarpeta relativa (vacío = raíz del proyecto)"),
):
    """Sube uno o más archivos al proyecto. Acepta multipart/form-data.
    rel_paths[i] (si viene y es truthy) preserva la estructura relativa del archivo i;
    si no, se usa el basename. Útil para webkitdirectory, drag&drop de carpetas y picker manual."""
    base = _get_project_path(project_id)
    full_target = _safe_join(base, target_dir) if target_dir else base

    if not os.path.isdir(full_target):
        try:
            os.makedirs(full_target, exist_ok=True)
        except Exception as e:
            raise HTTPException(status_code=400, detail=f"No pude crear la carpeta destino: {e}")

    if len(files) > MAX_UPLOAD_FILES:
        raise HTTPException(status_code=413,
                            detail=f"Demasiados archivos (>{MAX_UPLOAD_FILES})")

    subidos = []
    rechazados = []
    total_bytes = 0
    for i, f in enumerate(files):
        basename = os.path.basename(f.filename or "").strip()
        rel = rel_paths[i] if i < len(rel_paths) and rel_paths[i] else basename
        rel = (rel or "").replace('\\', '/').strip()
        if not rel:
            continue

        # Rechazar cualquier segmento en IGNORE_DIRS (no subir .git/node_modules/venv…)
        segmentos = [s for s in rel.split('/') if s and s != '.']
        if any(s in IGNORE_DIRS for s in segmentos):
            rechazados.append({'archivo': rel, 'motivo': 'carpeta ignorada'})
            continue

        nombre = segmentos[-1] if segmentos else basename
        # Bloquear sensibles (por nombre de archivo final)
        if _nombre_secreto(nombre):
            rechazados.append({'archivo': rel, 'motivo': 'archivo sensible'})
            continue

        try:
            contenido = await f.read()
        except Exception as e:
            rechazados.append({'archivo': rel, 'motivo': f'no se pudo leer: {e}'})
            continue

        if len(contenido) > MAX_UPLOAD_SIZE:
            rechazados.append({'archivo': rel,
                               'motivo': f'demasiado grande (>{MAX_UPLOAD_SIZE // 1024} KB)'})
            continue

        total_bytes += len(contenido)
        if total_bytes > MAX_UPLOAD_TOTAL:
            rechazados.append({'archivo': rel,
                               'motivo': f'supera el total permitido (>{MAX_UPLOAD_TOTAL // (1024 * 1024)} MB)'})
            break

        try:
            dest = _safe_join(full_target, rel)   # anti-traversal
        except HTTPException:
            rechazados.append({'archivo': rel, 'motivo': 'ruta inválida'})
            continue
        if not _es_servible(dest):   # no escribir dentro de data/ ni sobre .env (realpath)
            rechazados.append({'archivo': rel, 'motivo': 'destino protegido'})
            continue

        try:
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            with open(dest, 'wb') as out:
                out.write(contenido)
            rel_final = os.path.relpath(dest, base).replace('\\', '/')
            subidos.append(rel_final)
            _marcar_creado(project_id, rel_final)   # subido desde la UI → borrable en el editor (aun en Jarvis)
        except Exception as e:
            rechazados.append({'archivo': rel, 'motivo': f'no se pudo escribir: {e}'})

    return {'ok': True, 'subidos': subidos, 'rechazados': rechazados}


def _nombre_carpeta_zip(filename: str) -> str:
    """Nombre de carpeta seguro derivado del nombre del zip ('' nunca)."""
    stem = os.path.basename(filename or '').replace('\\', '/').split('/')[-1]
    if stem.lower().endswith('.zip'):
        stem = stem[:-4]
    stem = stem.strip().strip('.').strip()
    return stem or 'zip-extraido'


def _analizar_raiz_zip(nombres: list) -> tuple:
    """(envolver, top_unico): envolver=True si el zip NO tiene una única carpeta
    raíz que contenga todo (archivos sueltos arriba, o varias raíces)."""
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
    """Núcleo SÍNCRONO de extracción (correr vía to_thread: una extracción de
    decenas de MB clavaría el event loop). Compartido por upload-zip (multipart)
    y extract-zip (zip ya en disco).

    Regla (pedido del usuario 2026-07-16): el zip SIEMPRE se convierte en una
    carpeta FRESCA con su nombre (sufijo -2/-3 si colisiona) y el contenido va
    adentro. Única excepción al anidado: si el zip ya trae una única carpeta
    raíz con el MISMO nombre (zipear una carpeta), esa raíz ES la carpeta —
    nunca <nombre>/<nombre>/.

    Anti zip-slip: cada miembro pasa por _safe_join. Anti zip-bomb: cuenta bytes
    ESCRITOS (acumulados vs MAX_UNZIP_TOTAL y ratio vs MAX_ZIP_RATIO)."""
    comprimido = len(raw)
    if not zipfile.is_zipfile(io.BytesIO(raw)):
        raise HTTPException(status_code=400, detail="El archivo no es un .zip válido")

    subidos = []
    rechazados = []
    total_escrito = 0
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            nombres = z.namelist()
            if len(nombres) > MAX_UPLOAD_FILES:
                raise HTTPException(status_code=413,
                                    detail=f"El zip tiene demasiados archivos (>{MAX_UPLOAD_FILES})")

            stem = _nombre_carpeta_zip(nombre_zip)
            carpeta, n = stem, 2
            while os.path.exists(os.path.join(full_target, carpeta)):
                carpeta = f"{stem}-{n}"
                n += 1
            # ¿El zip ya ES una carpeta con el mismo nombre (única raíz == stem)?
            # → esa raíz pasa a ser `carpeta` (renombrada si hubo sufijo): así
            # nunca queda <nombre>/<nombre>/.
            envolver, top = _analizar_raiz_zip(nombres)
            raiz_es_stem = (not envolver) and top == stem

            for nombre in nombres:
                rel = nombre.replace('\\', '/').strip()
                if not rel or rel.endswith('/'):
                    continue  # entradas de directorio

                segmentos = [s for s in rel.split('/') if s and s != '.']
                if '..' in segmentos:
                    # Rechazo EXPLÍCITO: un '..' podría colapsar dentro de la
                    # carpeta envoltorio y escaparse de ella (aunque _safe_join
                    # igual frene cualquier escape del proyecto).
                    rechazados.append({'archivo': rel, 'motivo': 'ruta inválida'})
                    continue
                if raiz_es_stem:
                    segmentos = segmentos[1:]   # la raíz del zip ES la carpeta
                segmentos = [carpeta] + segmentos
                if len(segmentos) < 2:
                    continue                    # quedó solo la carpeta, sin archivo
                rel = '/'.join(segmentos)
                if any(s in IGNORE_DIRS for s in segmentos):
                    rechazados.append({'archivo': rel, 'motivo': 'carpeta ignorada'})
                    continue

                final = segmentos[-1]
                if _nombre_secreto(final):
                    rechazados.append({'archivo': rel, 'motivo': 'archivo sensible'})
                    continue

                try:
                    dest = _safe_join(full_target, rel)   # anti zip-slip
                except HTTPException:
                    rechazados.append({'archivo': rel, 'motivo': 'ruta inválida'})
                    continue
                if not _es_servible(dest):   # no extraer dentro de data/ ni sobre .env
                    rechazados.append({'archivo': rel, 'motivo': 'destino protegido'})
                    continue

                # Anti zip-bomb ANTES de descomprimir: el tamaño declarado en el
                # header ya alcanza para rechazar (z.read() inflaría todo en RAM).
                try:
                    info = z.getinfo(nombre)
                except KeyError as e:
                    rechazados.append({'archivo': rel, 'motivo': f'no se pudo leer del zip: {e}'})
                    continue
                if info.file_size > MAX_UPLOAD_SIZE:
                    rechazados.append({'archivo': rel,
                                       'motivo': f'demasiado grande (>{MAX_UPLOAD_SIZE // 1024} KB)'})
                    continue
                if total_escrito + info.file_size > MAX_UNZIP_TOTAL:
                    rechazados.append({'archivo': rel,
                                       'motivo': f'el zip descomprimido supera {MAX_UNZIP_TOTAL // (1024 * 1024)} MB'})
                    break

                # Lectura en streaming con tope: aunque el header mienta, nunca
                # se descomprime más de MAX_UPLOAD_SIZE + 1 bytes por miembro.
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
                    rechazados.append({'archivo': rel, 'motivo': f'no se pudo leer del zip: {e}'})
                    continue

                if len(data) > MAX_UPLOAD_SIZE:
                    rechazados.append({'archivo': rel,
                                       'motivo': f'demasiado grande (>{MAX_UPLOAD_SIZE // 1024} KB)'})
                    continue

                total_escrito += len(data)
                if total_escrito > MAX_UNZIP_TOTAL:
                    rechazados.append({'archivo': rel,
                                       'motivo': f'el zip descomprimido supera {MAX_UNZIP_TOTAL // (1024 * 1024)} MB'})
                    break
                # Anti zip-bomb por ratio: bytes ESCRITOS / bytes comprimidos
                if comprimido > 0 and total_escrito / comprimido > MAX_ZIP_RATIO:
                    rechazados.append({'archivo': rel,
                                       'motivo': f'ratio de descompresión excesivo (>{MAX_ZIP_RATIO}x)'})
                    break

                try:
                    os.makedirs(os.path.dirname(dest), exist_ok=True)
                    with open(dest, 'wb') as out:
                        out.write(data)
                    rel_final = os.path.relpath(dest, base).replace('\\', '/')
                    subidos.append(rel_final)
                    _marcar_creado(project_id, rel_final)   # extraído desde la UI → borrable en el editor
                except Exception as e:
                    rechazados.append({'archivo': rel, 'motivo': f'no se pudo escribir: {e}'})
    except zipfile.BadZipFile:
        raise HTTPException(status_code=400, detail="El archivo no es un .zip válido")

    return {'subidos': subidos, 'rechazados': rechazados, 'carpeta': carpeta}


@router.post("/{project_id}/files/upload-zip")
async def subir_zip(
    project_id: int,
    file: UploadFile = File(...),
    target_dir: str = Query("", description="Subcarpeta relativa (vacío = raíz del proyecto)"),
):
    """Sube un .zip y lo extrae EN MODO CARPETA: siempre queda una carpeta
    fresca <nombre-del-zip>/ (sufijo -2/-3 si ya existe) con el contenido
    adentro — nunca se desparrama suelto en el destino."""
    base = _get_project_path(project_id)
    full_target = _safe_join(base, target_dir) if target_dir else base
    os.makedirs(full_target, exist_ok=True)

    # Tope de lectura: nunca más de MAX_UPLOAD_TOTAL (+1 para detectar exceso)
    # en RAM — un upload sin límite agota la memoria del server.
    raw = await file.read(MAX_UPLOAD_TOTAL + 1)
    if len(raw) > MAX_UPLOAD_TOTAL:
        raise HTTPException(status_code=413,
                            detail=f"El zip supera el total permitido (>{MAX_UPLOAD_TOTAL // (1024 * 1024)} MB)")
    resultado = await asyncio.to_thread(
        _extraer_zip_bytes, project_id, base, full_target, raw, file.filename or '')
    return {'ok': True, **resultado}


class ExtractZipRequest(BaseModel):
    path: str


@router.post("/{project_id}/files/extract-zip")
async def extraer_zip(project_id: int, datos: ExtractZipRequest):
    """Extrae un .zip que YA vive en el proyecto (click derecho en el árbol),
    en modo carpeta y AL LADO del zip. El .zip NO se toca (pedido del usuario
    2026-07-16): queda la carpeta nueva y el zip original conviviendo."""
    base = _get_project_path(project_id)
    rel = (datos.path or '').strip()
    if not rel:
        raise HTTPException(status_code=400, detail="Ruta vacía")

    full = _safe_join(base, rel)
    _guard_servible(full)
    if not os.path.isfile(full):
        raise HTTPException(status_code=404, detail="Archivo no encontrado")

    raw = await asyncio.to_thread(lambda: open(full, 'rb').read())
    full_target = os.path.dirname(full)   # extraer al lado del zip
    resultado = await asyncio.to_thread(
        _extraer_zip_bytes, project_id, base, full_target, raw, os.path.basename(full))

    return {'ok': True, **resultado}


# ─── Mkdir / Rename / Delete-dir (árbol CRUD) ───────────────────────────────

class MkdirRequest(BaseModel):
    path: str


@router.post("/{project_id}/files/mkdir")
async def crear_directorio(project_id: int, datos: MkdirRequest):
    """Crea una carpeta (y sus padres). 409 si ya existe, 403 si el basename es sensible."""
    base = _get_project_path(project_id)
    rel = (datos.path or '').strip()
    if not rel:
        raise HTTPException(status_code=400, detail="Ruta vacía")

    full = _safe_join(base, rel)
    _guard_servible(full)   # nombre + realpath (no crear dentro de data/ ni .env)

    if os.path.exists(full):
        raise HTTPException(status_code=409, detail="Ya existe")

    try:
        os.makedirs(full, exist_ok=False)
    except FileExistsError:
        raise HTTPException(status_code=409, detail="Ya existe")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error creando carpeta: {e}")

    _marcar_creado(project_id, rel)   # creada desde la UI → borrable en el editor aun en Jarvis
    return {'ok': True, 'path': rel}


def _arbol_tiene_sensibles(root: str) -> bool:
    """Camina el árbol y devuelve True si encuentra un archivo/carpeta sensible
    (protege secretos anidados antes de un borrado recursivo). Chequea por
    realpath (_es_servible), no solo por basename: cubre data/ y plotspace/.env."""
    for dirpath, dirnames, filenames in os.walk(root):
        for name in filenames:
            if not _es_servible(os.path.join(dirpath, name)):
                return True
        for name in dirnames:
            if not _es_servible(os.path.join(dirpath, name)):
                return True
    return False


@router.delete("/{project_id}/files/dir")
async def borrar_directorio(project_id: int, path: str = Query("")):
    """Borra una carpeta de forma recursiva y SEGURA:
    rechaza la raíz, rechaza IGNORE_DIRS y aborta si hay secretos anidados."""
    base = _get_project_path(project_id)
    rel = (path or '').strip()

    # Rechazar raíz (vacío, ".", "/")
    if not rel or rel in ('.', '/', './'):
        raise HTTPException(status_code=400, detail="No se puede borrar la raíz del proyecto")

    full = _safe_join(base, rel)

    # Defensa extra: el resultado no puede ser la propia base
    if os.path.normpath(full) == os.path.normpath(base):
        raise HTTPException(status_code=400, detail="No se puede borrar la raíz del proyecto")

    # Blindaje anti auto-destrucción: en el árbol del propio Jarvis SOLO se borra lo
    # que se creó desde el creador del editor; el resto (archivos reales) queda intocable.
    from plotspace.routers.projects import _es_ruta_protegida
    if _es_ruta_protegida(full) and not _fue_creado_ui(project_id, rel):
        raise HTTPException(status_code=403, detail="Protegido: solo se pueden borrar archivos creados desde el editor")

    nombre = os.path.basename(full)
    if nombre in IGNORE_DIRS:
        raise HTTPException(status_code=403, detail="No se puede borrar esta carpeta")
    _guard_servible(full)   # nombre + realpath (no borrar data/ ni plotspace/.env)

    if not os.path.exists(full):
        raise HTTPException(status_code=404, detail="Carpeta no encontrada")
    if not os.path.isdir(full):
        raise HTTPException(status_code=400, detail="No es una carpeta. Usá el borrado de archivo.")

    if _arbol_tiene_sensibles(full):
        raise HTTPException(status_code=403, detail="La carpeta contiene archivos protegidos; borralos manualmente")

    try:
        # En un thread: rmtree de node_modules/ puede tardar 10-60s y clavaba
        # el event loop entero (todas las terminales + pollers congelados).
        await asyncio.to_thread(shutil.rmtree, full)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error borrando carpeta: {e}")

    return {'ok': True, 'path': rel}


# ─── Delete file ─────────────────────────────────────────────────────────────

@router.delete("/{project_id}/files")
async def borrar_archivo(project_id: int, path: str = Query(...)):
    """Borra un archivo del proyecto. NO borra carpetas."""
    base = _get_project_path(project_id)
    full = _safe_join(base, path)
    _guard_servible(full)   # nombre + realpath (no borrar secretos de data/ ni .env)

    # Blindaje anti auto-destrucción: en Jarvis SOLO se borra lo creado desde el editor.
    from plotspace.routers.projects import _es_ruta_protegida
    if _es_ruta_protegida(full) and not _fue_creado_ui(project_id, path):
        raise HTTPException(status_code=403, detail="Protegido: solo se pueden borrar archivos creados desde el editor")

    if not os.path.exists(full):
        raise HTTPException(status_code=404, detail="Archivo no encontrado")

    if os.path.isdir(full):
        raise HTTPException(status_code=400, detail="Es una carpeta, no un archivo. Usá el shell.")

    try:
        os.remove(full)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error borrando: {e}")
    _olvidar_creado(project_id, path)

    return {'ok': True, 'path': path}

