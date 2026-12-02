import asyncio
import os
import shutil
import subprocess

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel
from typing import List, Optional
from datetime import datetime
from plotspace.core import git_clonar
from plotspace.core.database import get_db
from plotspace.core.idioma_ui import L


# Paths "peligrosos" — no permitir registrar proyecto apuntando ahí
RUTAS_PROHIBIDAS = {
    '/', '/home', '/root', '/etc', '/var', '/usr', '/bin', '/sbin',
    '/tmp', '/dev', '/proc', '/sys',
}

# Raíz del propio repo Jarvis (este archivo vive en plotspace/routers/ → ../../ = raíz).
_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))


def _es_ruta_protegida(ruta_abs: str) -> bool:
    """True si `ruta_abs` NO puede borrarse ni renombrarse: rutas del sistema,
    el HOME, o CUALQUIER parte del árbol del propio Jarvis (la raíz, un ancestro
    suyo, o un subdirectorio interno).

    El blindaje del árbol de Jarvis evita que el dashboard se destruya a sí mismo
    cuando su propio repo quedó registrado como "proyecto": el 2026-07-03 un
    DELETE /api/projects (rmtree) y luego un PATCH .../rename (os.rename) sobre
    /home/user/jarvis se llevaron el repo entero. Falla cerrado."""
    if not ruta_abs:
        return False
    # Se evalúa la ruta tal cual Y resuelta (realpath): un proyecto registrado
    # bajo un symlink (~/jw → ~/jarvis-workspace) esquivaba el blindaje por
    # comparación de strings, y rmtree solo rechaza el symlink en el tope.
    raiz_real = os.path.realpath(_REPO_ROOT)
    for ruta in {ruta_abs, os.path.realpath(ruta_abs)}:
        if ruta in RUTAS_PROHIBIDAS or ruta == os.path.expanduser('~'):
            return True
        for raiz in {_REPO_ROOT, raiz_real}:
            if (ruta == raiz
                    or raiz.startswith(ruta + os.sep)      # ruta es ancestro del repo
                    or ruta.startswith(raiz + os.sep)):    # ruta está dentro del repo
                return True
    return False

async def _avisar_projects_update():
    """Push global: la lista de proyectos cambió → todo workspace abierto
    refresca su sidebar en vivo (sin F5). Nunca rompe el endpoint."""
    try:
        from plotspace.core.events import broadcaster
        await broadcaster.broadcast_global({'type': 'projects_update'})
    except Exception:
        pass


router = APIRouter(prefix="/api/projects", tags=["projects"])


class ProjectCreate(BaseModel):
    nombre: str
    ruta: str


class ProjectResponse(BaseModel):
    id: int
    nombre: str
    ruta: str
    fecha_creacion: str
    ultimo_acceso: str
    terminales_activas: Optional[int] = 0
    seccion: Optional[str] = 'active'
    orden: Optional[int] = 0
    branch: Optional[str] = ''
    status: Optional[str] = 'idle'  # 'run' | 'work' | 'err' | 'idle'


class SectionPatch(BaseModel):
    seccion: Optional[str] = None  # 'pinned' | 'active' | 'archived'
    orden:   Optional[int] = None


class RenameRequest(BaseModel):
    nombre: str


def _git_branch_actual(ruta: str) -> str:
    """Devuelve el nombre del branch actual del proyecto, o '' si no es repo git."""
    if not os.path.isdir(os.path.join(ruta, '.git')):
        return ''
    try:
        result = subprocess.run(
            ['git', 'branch', '--show-current'],
            cwd=ruta, capture_output=True, text=True, timeout=2,
        )
        return result.stdout.strip()
    except Exception:
        return ''


def _calcular_status(seccion: str, trabajando: bool) -> str:
    """Status del proyecto para el ANILLO del orbe en la franja.
    - archived → idle (gris, sin anillo)
    - con agentes TRABAJANDO (nivel agent_watch) → run (anillo verde animado)
    - resto (incluye tener terminales pero quietas) → idle (sin anillo)
    El usuario pidió que el anillo salga SOLO mientras hay agentes trabajando en
    ese workspace y se apague al terminar (no por el mero hecho de tener panes).
    """
    if seccion == 'archived':
        return 'idle'
    return 'run' if trabajando else 'idle'


def _proyectos_trabajando() -> set:
    """PIDs de proyectos con ≥1 terminal 'trabajando' EN NIVEL (agent_watch).
    Fuente única y consistente con el brillo Liquid Glass de las cards."""
    try:
        from plotspace.core import agent_watch
        tids = set(agent_watch.terminales_trabajando())
    except Exception:
        return set()
    if not tids:
        return set()
    conn = get_db()
    try:
        ph = ','.join('?' * len(tids))
        cur = conn.cursor()
        cur.execute(
            f'SELECT DISTINCT project_id FROM terminals WHERE activa = 1 AND id IN ({ph})',
            tuple(tids),
        )
        return {r['project_id'] for r in cur.fetchall()}
    finally:
        conn.close()


@router.get("", response_model=List[ProjectResponse])
async def listar_proyectos():
    """Lista todos los proyectos enriquecidos con branch real, status y agents.
    Orden: primero por sección (pinned > active > archived), después por orden, después por último acceso."""
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute('''
            SELECT p.*, COUNT(t.id) AS terminales_activas
            FROM projects p
            LEFT JOIN terminals t ON t.project_id = p.id AND t.activa = 1
            GROUP BY p.id
            ORDER BY
              CASE p.seccion WHEN 'pinned' THEN 0 WHEN 'active' THEN 1 ELSE 2 END,
              p.orden ASC,
              p.id ASC
        ''')
        rows = [dict(row) for row in cursor.fetchall()]
    finally:
        conn.close()

    # Enriquecer con branch (git) + status. El git de cada proyecto va EN PARALELO y en
    # THREAD: antes era un subprocess git SÍNCRONO por proyecto EN SERIE dentro del handler
    # async → con varios proyectos bloqueaba el event loop al listar (camino de navegación).
    branches = await asyncio.gather(*[asyncio.to_thread(_git_branch_actual, r['ruta']) for r in rows])
    trabajando = _proyectos_trabajando()
    for r, br in zip(rows, branches):
        r['branch'] = br
        r['status'] = _calcular_status(r.get('seccion', 'active'), r['id'] in trabajando)
    return rows


def _contar_terminales_activas() -> dict:
    """{project_id: terminales activas} de TODOS los proyectos. Un solo GROUP BY,
    sin git ni enriquecido — es la fuente del contador de la franja para los
    workspaces que NO son el activo."""
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            'SELECT project_id, COUNT(*) AS n FROM terminals WHERE activa = 1 GROUP BY project_id'
        )
        return {r['project_id']: r['n'] for r in cur.fetchall()}
    finally:
        conn.close()


@router.get("/working")
async def proyectos_con_trabajo():
    """PIDs de proyectos con agentes trabajando AHORA (nivel agent_watch) + cuántas
    terminales activas tiene CADA proyecto. BARATO (sin git ni el resto del
    enriquecido) → el frontend lo pollea cada pocos segundos para RECONCILIAR por
    NIVEL (self-healing): el anillo verde del orbe y el CONTADOR de la franja.
    Sin esto, el contador de los workspaces que no son el activo se congelaba en
    el valor del último `GET /api/projects` (nada avisa cuando otro workspace
    abre o cierra terminales) — se veía como "Derlis-APP no muestra terminales".
    `atencion` = agentes de cada proyecto que esperan/se bloquearon/fallaron/sin
    cuota (core/atencion.py), por el mismo camino self-healing.
    Definido ANTES de /{project_id} para no ser sombreado."""
    from plotspace.core import atencion
    return {
        "ids": sorted(_proyectos_trabajando()),
        "counts": {str(k): v for k, v in _contar_terminales_activas().items()},
        # Agentes que te necesitan (espera / bloqueado / error / límite), por
        # proyecto: la franja marca el proyecto aunque estés mirando otro.
        "atencion": atencion.pendientes(),
    }


@router.patch("/{project_id}/section", response_model=ProjectResponse)
async def cambiar_seccion_proyecto(project_id: int, datos: SectionPatch):
    """Mueve un proyecto entre Pinned/Active/Archived o cambia su orden interno."""
    if datos.seccion and datos.seccion not in ('pinned', 'active', 'archived'):
        raise HTTPException(status_code=400, detail="Sección inválida")

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute('SELECT id, seccion, orden FROM projects WHERE id = ?', (project_id,))
        actual = cursor.fetchone()
        if not actual:
            raise HTTPException(status_code=404, detail="Proyecto no encontrado")

        nueva_seccion = datos.seccion if datos.seccion is not None else actual['seccion']
        nuevo_orden   = datos.orden   if datos.orden   is not None else actual['orden']

        cursor.execute(
            'UPDATE projects SET seccion = ?, orden = ? WHERE id = ?',
            (nueva_seccion, nuevo_orden, project_id),
        )
        conn.commit()

        cursor.execute('SELECT * FROM projects WHERE id = ?', (project_id,))
        row = dict(cursor.fetchone())
        row['terminales_activas'] = 0
        row['branch'] = _git_branch_actual(row['ruta'])
        row['status'] = _calcular_status(row['seccion'], project_id in _proyectos_trabajando())
        await _avisar_projects_update()
        return row
    finally:
        conn.close()


@router.patch("/{project_id}/rename", response_model=ProjectResponse)
async def renombrar_proyecto(project_id: int, datos: RenameRequest):
    """Renombra el proyecto: cambia SÓLO el `nombre` visible en el dashboard.
    NO toca la carpeta en disco — la `ruta` queda intacta (rename cosmético)."""
    nuevo_nombre = datos.nombre.strip()
    if not nuevo_nombre:
        raise HTTPException(status_code=400, detail="El nombre no puede estar vacío")
    if '/' in nuevo_nombre or '\\' in nuevo_nombre:
        raise HTTPException(status_code=400, detail="El nombre no puede contener barras")
    if len(nuevo_nombre) > 200:
        raise HTTPException(status_code=400, detail="Nombre demasiado largo")

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute('SELECT * FROM projects WHERE id = ?', (project_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Proyecto no encontrado")

        # El rename es SÓLO cosmético: cambia el nombre visible en el dashboard y
        # NUNCA toca la carpeta en disco (la `ruta` queda intacta). Así personalizar
        # el nombre del workspace no puede mover ni romper el proyecto — a diferencia
        # del viejo os.rename, que con el propio repo registrado como proyecto lo
        # movió entero (incidente 2026-07-03). Ver [[blindaje-autodestruccion-projects]].
        cursor.execute(
            'UPDATE projects SET nombre = ? WHERE id = ?',
            (nuevo_nombre, project_id),
        )
        conn.commit()

        cursor.execute('''
            SELECT p.*, COUNT(t.id) AS terminales_activas
            FROM projects p
            LEFT JOIN terminals t ON t.project_id = p.id AND t.activa = 1
            WHERE p.id = ?
            GROUP BY p.id
        ''', (project_id,))
        result = dict(cursor.fetchone())
        result['branch'] = _git_branch_actual(result['ruta'])
        result['status'] = _calcular_status(result.get('seccion', 'active'), project_id in _proyectos_trabajando())
        await _avisar_projects_update()
        return result
    finally:
        conn.close()


def _insertar_proyecto(nombre: str, ruta: str) -> dict:
    """Valida y registra un proyecto en la DB (lógica compartida por
    `POST /api/projects` y `POST /api/projects/clonar`). Si la carpeta no existe,
    la crea. Lanza HTTPException 400 con un error claro si el nombre o la ruta
    están vacíos, la ruta es del sistema o no se puede crear la carpeta.
    Devuelve la fila (dict) con `terminales_activas = 0`; avisar a los
    workspaces (`_avisar_projects_update`) queda a cargo del endpoint."""
    nombre = (nombre or '').strip()
    ruta_txt = (ruta or '').strip()

    if not nombre:
        raise HTTPException(status_code=400, detail=L("El nombre no puede estar vacío", "The name can't be empty"))
    # Vacía se chequea ANTES de abspath: abspath('') es el cwd del server (el
    # propio repo de Jarvis), que quedaba registrado como proyecto.
    if not ruta_txt:
        raise HTTPException(status_code=400, detail=L("La ruta no puede estar vacía", "The path can't be empty"))
    ruta = os.path.abspath(os.path.expanduser(ruta_txt))

    # Bloquear paths "peligrosos" (raíz, /home, /etc, etc.)
    # Permitir /home/user (homedir del usuario) pero no /home a secas.
    if ruta in RUTAS_PROHIBIDAS:
        raise HTTPException(
            status_code=400,
            detail=L(f"La ruta '{ruta}' está en el sistema. Usá una subcarpeta tuya.",
                     f"'{ruta}' is a system path. Use a folder of your own."),
        )

    # Auto-crear la carpeta si no existe. Si falla, el usuario lo necesita saber.
    if not os.path.isdir(ruta):
        try:
            os.makedirs(ruta, exist_ok=True)
        except Exception as e:
            raise HTTPException(
                status_code=400,
                detail=L(f"No se pudo crear la carpeta '{ruta}': {e}",
                         f"Couldn't create the folder '{ruta}': {e}"),
            )

    ahora = datetime.now().isoformat()
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            'INSERT INTO projects (nombre, ruta, fecha_creacion, ultimo_acceso) VALUES (?, ?, ?, ?)',
            (nombre, ruta, ahora, ahora)
        )
        conn.commit()
        project_id = cursor.lastrowid

        cursor.execute('SELECT * FROM projects WHERE id = ?', (project_id,))
        row = dict(cursor.fetchone())
        row['terminales_activas'] = 0
        return row
    finally:
        conn.close()


def _proyecto_por_ruta(ruta: str) -> Optional[dict]:
    """El proyecto YA registrado en `ruta` (con sus terminales activas), o None.
    Compara la ruta REAL: un symlink, `~` o una barra final no disfrazan de
    nuevo a un proyecto que ya está en la franja."""
    if not ruta:
        return None
    objetivo = os.path.realpath(os.path.abspath(os.path.expanduser(ruta)))
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute('''
            SELECT p.*, COUNT(t.id) AS terminales_activas
            FROM projects p
            LEFT JOIN terminals t ON t.project_id = p.id AND t.activa = 1
            GROUP BY p.id
            ORDER BY p.id ASC
        ''')
        for row in cursor.fetchall():
            r = row['ruta']
            if not r:
                continue
            try:
                if os.path.realpath(os.path.abspath(os.path.expanduser(r))) == objetivo:
                    return dict(row)
            except (OSError, ValueError):
                continue
        return None
    finally:
        conn.close()


@router.post("", response_model=ProjectResponse, status_code=201)
async def crear_proyecto(project: ProjectCreate):
    """Crea un nuevo proyecto. Si la ruta no existe, la crea.
    Falla con error claro si la ruta apunta a una ubicación peligrosa o
    no se puede crear la carpeta."""
    row = _insertar_proyecto(project.nombre, project.ruta)
    await _avisar_projects_update()
    return row


# ── Nuevo proyecto desde un link git (GitHub, GitLab, cualquier host) ─────────
# La parte que no necesita el server (parsear el link, correr git y clasificar
# el fallo) vive en core/git_clonar.py. Acá: dónde se clona, qué pasa si la
# carpeta ya existe, y el error HTTP con su motivo para que la UI diga POR QUÉ.

class CloneRequest(BaseModel):
    url: str
    base: Optional[str] = None   # carpeta donde se crea <base>/<repo>; default ~/projects


# motivo de git_clonar.clonar → status HTTP.
_STATUS_CLON = {
    'privado_o_no_existe': 404,
    'red':                 502,
    'timeout':             504,
    'git_no_instalado':    500,
    'url_invalida':        400,
    'error':               500,
}

# Un lock por destino: dos pedidos simultáneos del mismo repo no corren dos
# `git clone` sobre la misma carpeta (el segundo fallaría) — el segundo espera
# y recibe el proyecto que registró el primero.
_locks_clon: dict = {}


def _error_clon(status: int, motivo: str, detalle: str) -> HTTPException:
    """HTTPException con el motivo en `X-Jarvis-Motivo` (código estable para la
    UI; `detail` es el texto ya localizado para mostrar)."""
    return HTTPException(status_code=status, detail=detalle, headers={'X-Jarvis-Motivo': motivo})


def _mensaje_fallo_clon(motivo: str, salida: str) -> str:
    if motivo == 'privado_o_no_existe':
        return L("El repositorio no existe o es privado. Si es privado, iniciá sesión en git "
                 "(gh auth login o una clave SSH) y probá de nuevo.",
                 "The repository doesn't exist or is private. If it's private, sign in to git "
                 "(gh auth login or an SSH key) and try again.")
    if motivo == 'red':
        return L("No se pudo conectar con el servidor git. Revisá tu conexión y el link.",
                 "Couldn't reach the git server. Check your connection and the link.")
    if motivo == 'timeout':
        return L(f"El clon tardó más de {git_clonar.TIMEOUT_CLONE_S} s y se canceló.",
                 f"The clone took longer than {git_clonar.TIMEOUT_CLONE_S} s and was cancelled.")
    if motivo == 'git_no_instalado':
        return L("git no está instalado en esta máquina. Instalalo (por ejemplo sudo apt install git) y probá de nuevo.",
                 "git isn't installed on this machine. Install it (e.g. sudo apt install git) and try again.")
    if motivo == 'url_invalida':
        return _mensaje_url_invalida()
    # Error genérico: la última línea de git suele decir exactamente qué pasó.
    lineas = [ln.strip() for ln in (salida or '').splitlines() if ln.strip()]
    ultima = lineas[-1][:300] if lineas else ''
    return L(f"git clone falló: {ultima}" if ultima else "git clone falló.",
             f"git clone failed: {ultima}" if ultima else "git clone failed.")


def _mensaje_url_invalida() -> str:
    return L("Ese link no parece un repositorio git. Pegá algo como https://github.com/usuario/repo",
             "That link doesn't look like a git repository. Paste something like https://github.com/user/repo")


def _destino_clon(base_txt: Optional[str], repo: str) -> str:
    """Ruta absoluta donde se clona: `<base>/<repo>`. La base (default
    `~/projects` de ESTA máquina) tiene que estar dentro del home; se crea si
    falta. El destino no puede ser una ruta protegida (el propio Jarvis, un
    ancestro suyo). La BASE no se mira con `_es_ruta_protegida`: el home y
    `~/projects` son ancestros del repo de Jarvis en muchas máquinas, y clonar
    al lado no lo pone en riesgo — lo que importa es dónde cae el repo nuevo."""
    from plotspace.routers.fs import hogar_de_la_maquina   # lazy: router ↔ router
    hogar = hogar_de_la_maquina()
    home = os.path.abspath(hogar['home'])
    base_txt = (base_txt or '').strip()
    base = os.path.abspath(os.path.expanduser(base_txt)) if base_txt else os.path.abspath(hogar['proyectos'])

    dentro_del_home = base == home or base.startswith(home.rstrip(os.sep) + os.sep)
    if not dentro_del_home:
        raise _error_clon(400, 'base_invalida', L(
            f"La carpeta donde clonar tiene que estar dentro de tu home ({home}).",
            f"The folder to clone into must be inside your home ({home})."))
    destino = os.path.join(base, repo)
    if _es_ruta_protegida(destino):
        raise _error_clon(400, 'base_invalida', L(
            f"No puedo clonar en '{destino}': es una ruta protegida (el propio Jarvis o del sistema).",
            f"Can't clone into '{destino}': it's a protected path (Jarvis itself or a system path)."))
    if os.path.lexists(base) and not os.path.isdir(base):
        raise _error_clon(400, 'base_invalida', L(
            f"'{base}' no es una carpeta.", f"'{base}' is not a folder."))
    try:
        os.makedirs(base, exist_ok=True)
    except OSError as e:
        raise _error_clon(400, 'base_invalida', L(
            f"No se pudo crear la carpeta '{base}': {e}",
            f"Couldn't create the folder '{base}': {e}"))
    return destino


async def _con_estado_git(row: dict) -> dict:
    """Completa branch + status como el listado (el git va en un thread)."""
    row = dict(row)
    row['branch'] = await asyncio.to_thread(_git_branch_actual, row['ruta'])
    row['status'] = _calcular_status(row.get('seccion', 'active'), row['id'] in _proyectos_trabajando())
    return row


def _carpeta_vacia(ruta: str) -> bool:
    try:
        return os.path.isdir(ruta) and not os.listdir(ruta)
    except OSError:
        return False


@router.post("/clonar", response_model=ProjectResponse, status_code=201)
async def clonar_proyecto(datos: CloneRequest, response: Response):
    """«Nuevo proyecto» desde un link git: clona `<base>/<repo>` y lo registra.

    - 201 + el proyecto: clonado y registrado (o la carpeta ya era un clon de
      ESE repo → se registra sin volver a clonar).
    - 200 + el proyecto: ya estaba registrado en esa carpeta (no se duplica).
    - Errores con `X-Jarvis-Motivo`: 400 `url_invalida` / `base_invalida` ·
      409 `ya_existe` (la carpeta existe y no es ese repo) · 404
      `privado_o_no_existe` · 502 `red` · 504 `timeout` · 500
      `git_no_instalado` / `error`."""
    url = git_clonar.url_clonable(datos.url)
    repo = git_clonar.repo_de_url(datos.url)
    if not url or not repo:
        raise _error_clon(400, 'url_invalida', _mensaje_url_invalida())

    destino = _destino_clon(datos.base, repo)
    lock = _locks_clon.setdefault(destino, asyncio.Lock())
    async with lock:
        existente = _proyecto_por_ruta(destino)
        if existente and os.path.isdir(destino):
            response.status_code = 200
            return await _con_estado_git(existente)

        # Carpeta con contenido: solo se adopta si YA es un clon de este repo.
        if os.path.lexists(destino) and not _carpeta_vacia(destino):
            origin = await asyncio.to_thread(git_clonar.origin_de, destino)
            if not (origin and git_clonar.misma_repo(origin, url)):
                raise _error_clon(409, 'ya_existe', L(
                    f"Ya existe '{destino}' y no es un clon de ese repo. Elegí otra carpeta o renombrá la existente.",
                    f"'{destino}' already exists and isn't a clone of that repo. Pick another folder or rename the existing one."))
        else:
            ok, motivo, salida = await asyncio.to_thread(git_clonar.clonar, url, destino)
            if not ok:
                print(f'[clonar] {url} → {destino}: {motivo} {salida[-300:]!r}')
                raise _error_clon(_STATUS_CLON.get(motivo, 500), motivo or 'error',
                                  _mensaje_fallo_clon(motivo, salida))
            # Registrado con la carpeta borrada del disco: el clon la repuso,
            # se devuelve esa fila en vez de duplicarla.
            existente = _proyecto_por_ruta(destino)
            if existente:
                response.status_code = 200
                return await _con_estado_git(existente)

        row = _insertar_proyecto(repo, destino)
        await _avisar_projects_update()
        return await _con_estado_git(row)


@router.get("/{project_id}", response_model=ProjectResponse)
async def obtener_proyecto(project_id: int):
    """Obtiene un proyecto por ID y actualiza el timestamp de acceso"""
    conn = get_db()
    try:
        cursor = conn.cursor()
        ahora = datetime.now().isoformat()

        cursor.execute(
            'UPDATE projects SET ultimo_acceso = ? WHERE id = ?',
            (ahora, project_id)
        )
        conn.commit()

        cursor.execute('''
            SELECT p.*, COUNT(t.id) AS terminales_activas
            FROM projects p
            LEFT JOIN terminals t ON t.project_id = p.id AND t.activa = 1
            WHERE p.id = ?
            GROUP BY p.id
        ''', (project_id,))
        row = cursor.fetchone()

        if not row:
            raise HTTPException(status_code=404, detail="Proyecto no encontrado")

        return dict(row)
    finally:
        conn.close()


@router.delete("/{project_id}")
async def eliminar_proyecto(
    project_id: int,
    keep_folder: bool = Query(False, description="Si true, NO borra la carpeta del disco — solo lo saca del workspace"),
):
    """Elimina un proyecto: DB rows, sesiones tmux, preview server.
    Si keep_folder=false (default), también borra la CARPETA del disco.
    Si keep_folder=true, la carpeta queda intacta en disco y solo lo quita del workspace.

    Orden importante (para que el rmtree no falle en silencio):
      1. Buscar terminal_ids del proyecto
      2. Matar TODAS las sesiones tmux jarvis_{id} (sino mantienen file handles
         abiertos en el proyecto)
      3. Parar el preview server si está activo
      4. Limpiar DB
      5. shutil.rmtree de la carpeta (solo si keep_folder=false)
    """
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute('SELECT id, ruta FROM projects WHERE id = ?', (project_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Proyecto no encontrado")
        ruta = row['ruta']

        cursor.execute('SELECT id FROM terminals WHERE project_id = ?', (project_id,))
        terminal_ids = [r['id'] for r in cursor.fetchall()]
    finally:
        conn.close()

    # 1. Teardown completo de cada terminal: mata su sesión tmux (sino los
    #    archivos abiertos bloquean rmtree) y, además, para su monitor de
    #    keywords y limpia el proceso de attach en memoria (antes quedaban
    #    polleando sesiones muertas).
    try:
        from plotspace.routers.terminals import teardown_terminal
        for tid in terminal_ids:
            await teardown_terminal(tid)
    except Exception as e:
        print(f'[delete] teardown de terminales falló, mato tmux directo: {e}')
        from plotspace.core.terminal_backend import backend
        for tid in terminal_ids:
            backend().matar_sesion_por_nombre(backend().nombre_sesion(tid))

    # 2. Parar el preview server si está corriendo (lazy import por circular)
    try:
        from plotspace.routers.orchestrator import _detener_preview_si_existe
        _detener_preview_si_existe(project_id)
    except Exception as e:
        print(f'[delete] No pude parar preview: {e}')

    # 3. Limpiar DB
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute('DELETE FROM terminals WHERE project_id = ?', (project_id,))
        cursor.execute('DELETE FROM project_skills WHERE project_id = ?', (project_id,))
        cursor.execute('DELETE FROM orquestador_historial WHERE project_id = ?', (project_id,))
        cursor.execute('DELETE FROM task_events WHERE project_id = ?', (project_id,))
        cursor.execute('DELETE FROM projects WHERE id = ?', (project_id,))
        conn.commit()
    finally:
        conn.close()

    # 4. Borrar la carpeta del disco (a menos que keep_folder=true)
    folder_deleted = False
    folder_error   = None
    ruta_abs = os.path.abspath(ruta) if ruta else ''

    if keep_folder:
        folder_deleted = False  # explícitamente no se tocó
    elif not ruta_abs or not os.path.isdir(ruta_abs):
        folder_deleted = True  # no había nada que borrar, OK
    elif _es_ruta_protegida(ruta_abs):
        folder_error = f"No borré '{ruta_abs}': es el propio Jarvis o una ruta protegida. Proyecto sí quitado del workspace."
    else:
        # rmtree con onerror para forzar permisos de write si hace falta
        import stat
        def _force_remove(func, path, exc_info):
            try:
                os.chmod(path, stat.S_IWUSR | stat.S_IRUSR | stat.S_IXUSR)
                func(path)
            except Exception as e:
                print(f'[delete] No pude forzar borrado de {path}: {e}')
                raise
        try:
            # En un thread: rmtree de un proyecto con node_modules/ puede tardar
            # decenas de segundos y clavaba el event loop entero.
            await asyncio.to_thread(shutil.rmtree, ruta_abs, onerror=_force_remove)
            folder_deleted = True
            print(f'[delete] Carpeta borrada: {ruta_abs}')
        except Exception as e:
            folder_error = f"Error borrando carpeta: {e}"
            print(f'[delete] {folder_error}')

    await _avisar_projects_update()
    return {
        'ok':             True,
        'folder_deleted': folder_deleted,
        'folder_error':   folder_error,
        'folder_kept':    keep_folder,
        'ruta':           ruta,
    }


class ReorderRequest(BaseModel):
    seccion: str  # 'pinned' | 'active' | 'archived'
    ids:     List[int]


@router.post("/reorder")
async def reordenar_proyectos(req: ReorderRequest):
    """Reasigna seccion y orden a una lista de proyectos en bloque.
    Útil para drag & drop: el frontend manda el nuevo orden completo
    de una sección y atomicamente se actualiza."""
    if req.seccion not in ('pinned', 'active', 'archived'):
        raise HTTPException(status_code=400, detail="Sección inválida")
    conn = get_db()
    try:
        cursor = conn.cursor()
        for idx, pid in enumerate(req.ids):
            cursor.execute(
                'UPDATE projects SET seccion = ?, orden = ? WHERE id = ?',
                (req.seccion, idx, int(pid)),
            )
        conn.commit()
    finally:
        conn.close()
    await _avisar_projects_update()
    return {'ok': True, 'seccion': req.seccion, 'total': len(req.ids)}
