"""Actividad: la línea de tiempo del enjambre en TODOS los proyectos.

Alimenta la pestaña «Actividad» de la barra lateral: qué pasó, en qué
proyecto y con qué agente, sin tener que estar mirando ese workspace.

De dónde sale:
  · Un listener del broadcaster (`broadcaster.escuchar`) que convierte los
    eventos WS en entradas:
      agente_termino                → 'termino'
      task_event TASK_DONE          → 'termino'   (con su motivo)
      task_event TASK_ERROR/BLOCKED → 'error' / 'bloqueado' (con su motivo)
      agente_espera                 → 'pregunta'  (la pregunta en pantalla, si se
                                                   puede leer — core/bandeja.py)
      cuenta_rotada                 → 'cuenta'
      limite_sin_cuenta             → 'limite'
    Dedupe: la misma terminal con 'termino' en < DEDUP_TERMINO_S o 'pregunta'
    en < DEDUP_PREGUNTA_S no se repite (el hook Stop y el sentinel cierran el
    mismo turno; agent_watch re-emite la espera).
    Persistidas en data/actividad.jsonl (las últimas TOPE), cargadas al primer uso.
  · Los commits de los últimos 7 días de cada proyecto (`git log`, cache de
    COMMITS_TTL_S por proyecto) — se mezclan al leer, no se persisten.

Entrada: {ts (epoch s), tipo, project_id, terminal_id, nombre (de la terminal;
en un commit, el autor), proyecto (nombre), texto} (+ hash/autor en 'commit').
"""
import asyncio
import json
import os
import subprocess
import threading
import time

from plotspace.core.database import get_db
from plotspace.core.datadir import ruta_data
from plotspace.core.gitutil import entorno_no_interactivo
from plotspace.core.idioma_ui import L

TOPE = 400                 # entradas de eventos que se guardan (las más nuevas)
DEDUP_TERMINO_S = 90
DEDUP_PREGUNTA_S = 300
COMMITS_TTL_S = 30
COMMITS_DIAS = 7
COMMITS_TOPE = 100         # por proyecto
N_MAX = 1000
GIT_TIMEOUT = 5
_TOPE_TEXTO = 300

_EVENTOS = {'agente_termino', 'task_event', 'agente_espera', 'cuenta_rotada', 'limite_sin_cuenta'}
_TIPO_POR_TASK = {'TASK_DONE': 'termino', 'TASK_ERROR': 'error', 'TASK_BLOCKED': 'bloqueado'}
_VENTANA_DEDUP = {'termino': DEDUP_TERMINO_S, 'pregunta': DEDUP_PREGUNTA_S}

_items: list = []          # más vieja primero (append barato); se invierte al leer
_ultimo: dict = {}         # (terminal_id, tipo) → ts de la última registrada (dedupe)
_commits_cache: dict = {}  # project_id → (monotonic, [entradas])
_cargado = False
_lock = threading.Lock()
_lock_commits = threading.Lock()   # dos pedidos a la vez no corren el mismo git log dos veces
_listener_registrado = False


def _ruta() -> str:
    return ruta_data('actividad.jsonl')


def reset() -> None:
    """Olvida todo lo que hay en memoria (tests). El próximo uso recarga el archivo."""
    global _cargado
    with _lock:
        _items.clear()
        _ultimo.clear()
        _commits_cache.clear()
        _cargado = False


def _int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


# ─── Lógica pura ──────────────────────────────────────────────────────────────

def tipo_de_evento(data: dict):
    """El tipo de entrada que produce un evento del broadcaster, o None."""
    tipo = data.get('type')
    if tipo not in _EVENTOS:
        return None
    if tipo == 'task_event':
        return _TIPO_POR_TASK.get(data.get('event'))
    return {'agente_termino': 'termino', 'agente_espera': 'pregunta',
            'cuenta_rotada': 'cuenta', 'limite_sin_cuenta': 'limite'}[tipo]


def _texto(tipo: str, data: dict, pregunta=None) -> str:
    motivo = str(data.get('motivo') or '').strip()
    cli = str(data.get('tipo_ia') or '').strip() or 'CLI'
    if tipo == 'termino':
        if data.get('type') == 'task_event':
            return motivo or L('Terminó la tarea', 'Finished the task')
        return L('Terminó su turno', 'Finished its turn')
    if tipo == 'error':
        return f'Error: {motivo}' if motivo else L('La tarea falló', 'The task failed')
    if tipo == 'bloqueado':
        return (L(f'Bloqueado: {motivo}', f'Blocked: {motivo}') if motivo
                else L('Se bloqueó', 'Got blocked'))
    if tipo == 'pregunta':
        return pregunta or L('Espera tu respuesta', 'Waiting for your answer')
    if tipo == 'cuenta':
        de = data.get('de_label') or '—'
        a = data.get('a_label') or '—'
        return L(f'{cli} llegó al límite: se cambió de la cuenta {de} a {a}',
                 f'{cli} hit its limit: switched account from {de} to {a}')
    if tipo == 'limite':
        return L(f'{cli} llegó al límite y no hay otra cuenta a la que rotar',
                 f'{cli} hit its limit and there is no other account to switch to')
    return ''


def entrada_desde_evento(data: dict, ctx: dict = None, pregunta: str = None,
                         ahora: float = None):
    """Evento del broadcaster → entrada de la línea de tiempo (sin dedupe), o None.
    `ctx` = {'project_id', 'nombre', 'proyecto'} de la terminal (DB)."""
    tipo = tipo_de_evento(data or {})
    tid = _int((data or {}).get('terminal_id'))
    if tipo is None or tid is None:
        return None
    ctx = ctx or {}
    return {
        'ts': time.time() if ahora is None else ahora,
        'tipo': tipo,
        'project_id': ctx.get('project_id'),
        'terminal_id': tid,
        'nombre': data.get('terminal_nombre') or ctx.get('nombre') or f'T{tid}',
        'proyecto': ctx.get('proyecto') or '',
        'texto': _texto(tipo, data, pregunta)[:_TOPE_TEXTO],
    }


def es_duplicada(entrada: dict) -> bool:
    """¿La misma terminal registró este tipo hace menos que su ventana de dedupe?"""
    ventana = _VENTANA_DEDUP.get(entrada.get('tipo'))
    tid = entrada.get('terminal_id')
    if not ventana or tid is None:
        return False
    previo = _ultimo.get((tid, entrada['tipo']))
    return previo is not None and (entrada.get('ts') or 0) - previo < ventana


def parsear_log(salida: str, project_id, proyecto: str) -> list:
    """Salida de `git log --pretty=format:%H␟%h␟%an␟%at␟%s` → entradas 'commit'."""
    out = []
    for linea in (salida or '').splitlines():
        partes = linea.split('\x1f')
        if len(partes) != 5:
            continue
        completo, corto, autor, at, asunto = partes
        ts = _int(at)
        if ts is None:
            continue
        out.append({
            'ts': float(ts), 'tipo': 'commit', 'project_id': project_id,
            'terminal_id': None, 'nombre': autor, 'proyecto': proyecto or '',
            'texto': asunto[:_TOPE_TEXTO], 'hash': corto, 'autor': autor,
            '_hash_completo': completo,
        })
    return out


# ─── Persistencia (data/actividad.jsonl) ──────────────────────────────────────

def _asegurar_cargado() -> None:
    """Carga el archivo una sola vez (con _lock tomado)."""
    global _cargado
    if _cargado:
        return
    _cargado = True
    try:
        with open(_ruta(), encoding='utf-8') as f:
            filas = f.readlines()
    except OSError:
        return
    leidas = []
    for linea in filas:
        try:
            e = json.loads(linea)
        except ValueError:
            continue                  # una línea rota no tira la historia entera
        if isinstance(e, dict) and e.get('tipo') and isinstance(e.get('ts'), (int, float)):
            leidas.append(e)
    leidas.sort(key=lambda e: e['ts'])
    _items[:0] = leidas[-TOPE:]
    del _items[:-TOPE]
    for e in _items:
        if e['tipo'] in _VENTANA_DEDUP and e.get('terminal_id') is not None:
            clave = (e['terminal_id'], e['tipo'])
            _ultimo[clave] = max(_ultimo.get(clave, 0), e['ts'])


def _escribir(nueva: dict, reescribir: bool) -> None:
    ruta = _ruta()
    try:
        os.makedirs(os.path.dirname(ruta), exist_ok=True)
        if reescribir:
            tmp = ruta + '.tmp'
            with open(tmp, 'w', encoding='utf-8') as f:
                for e in _items:
                    f.write(json.dumps(e, ensure_ascii=False) + '\n')
            os.replace(tmp, ruta)
        else:
            with open(ruta, 'a', encoding='utf-8') as f:
                f.write(json.dumps(nueva, ensure_ascii=False) + '\n')
    except OSError as e:
        print(f'[actividad] no pude guardar: {e}')


def registrar(entrada: dict) -> bool:
    """Agrega una entrada (salvo duplicada) y la persiste. SÍNCRONO (disco):
    desde async, en to_thread. True si quedó registrada."""
    if not entrada or not entrada.get('tipo'):
        return False
    with _lock:
        _asegurar_cargado()
        if es_duplicada(entrada):
            return False
        _items.append(entrada)
        if entrada['tipo'] in _VENTANA_DEDUP and entrada.get('terminal_id') is not None:
            _ultimo[(entrada['terminal_id'], entrada['tipo'])] = entrada['ts']
        reescribir = len(_items) > TOPE
        if reescribir:
            del _items[:-TOPE]
        _escribir(entrada, reescribir)
    return True


# ─── Commits (git log de cada proyecto, cacheado) ────────────────────────────

def _proyectos() -> list:
    conn = get_db()
    try:
        return [dict(r) for r in conn.execute('SELECT id, nombre, ruta FROM projects ORDER BY id')]
    finally:
        conn.close()


def _git_log(ruta: str) -> str:
    """git SÍNCRONO (regla del repo), sin locks opcionales ni prompts. '' si falla."""
    if not ruta or not os.path.isdir(ruta):
        return ''
    argv = ['git', '--no-optional-locks', 'log', f'--since={COMMITS_DIAS}.days',
            f'--max-count={COMMITS_TOPE}', '--pretty=format:%H%x1f%h%x1f%an%x1f%at%x1f%s',
            '--', '.']
    try:
        r = subprocess.run(argv, cwd=ruta, capture_output=True, text=True, encoding='utf-8',
                           errors='replace', timeout=GIT_TIMEOUT, env=entorno_no_interactivo())
    except (subprocess.TimeoutExpired, OSError):
        return ''
    return r.stdout if r.returncode == 0 else ''


def commits_de(proyecto: dict, forzar: bool = False, ahora: float = None) -> list:
    """Commits de los últimos COMMITS_DIAS días de un proyecto, con cache por TTL."""
    pid = proyecto['id']
    ahora = time.monotonic() if ahora is None else ahora
    ent = _commits_cache.get(pid)
    if ent and not forzar and ahora - ent[0] < COMMITS_TTL_S:
        return ent[1]
    commits = parsear_log(_git_log(proyecto.get('ruta')), pid, proyecto.get('nombre'))
    _commits_cache[pid] = (ahora, commits)
    return commits


def _commits_todos(forzar: bool = False) -> list:
    try:
        proyectos = _proyectos()
    except Exception as e:
        print(f'[actividad] no pude listar proyectos: {e}')
        return []
    vivos = {p['id'] for p in proyectos}
    for pid in [p for p in _commits_cache if p not in vivos]:
        _commits_cache.pop(pid, None)
    vistos = set()
    out = []
    for p in proyectos:
        for c in commits_de(p, forzar):
            # Dos proyectos sobre el mismo repo: el commit sale una sola vez.
            if c['_hash_completo'] in vistos:
                continue
            vistos.add(c['_hash_completo'])
            out.append({k: v for k, v in c.items() if not k.startswith('_')})
    return out


# ─── API ──────────────────────────────────────────────────────────────────────

def linea_de_tiempo(n: int = 100, forzar: bool = False) -> list:
    """Las últimas `n` entradas (eventos + commits), la más nueva primero.
    SÍNCRONO (git + disco): desde async, en to_thread."""
    try:
        n = max(1, min(int(n), N_MAX))
    except (TypeError, ValueError):
        n = 100
    with _lock:
        _asegurar_cargado()
        eventos = [dict(e) for e in _items]
    with _lock_commits:
        commits = _commits_todos(forzar)
    todo = eventos + commits
    todo.sort(key=lambda e: e.get('ts') or 0, reverse=True)
    return todo[:n]


# ─── Listener del broadcaster ─────────────────────────────────────────────────

def _contexto_terminal(tid: int) -> dict:
    conn = get_db()
    try:
        row = conn.execute(
            'SELECT t.nombre AS nombre, t.project_id AS project_id, p.nombre AS proyecto '
            'FROM terminals t LEFT JOIN projects p ON p.id = t.project_id WHERE t.id = ?',
            (tid,)).fetchone()
    finally:
        conn.close()
    return dict(row) if row else {}


async def _pregunta_en_pantalla(tid: int):
    """El texto de la pregunta que la terminal tiene a la vista, o None.
    Captura compartida con cache (agent_watch la acaba de refrescar)."""
    try:
        from plotspace.core import bandeja, pane_capture
        texto = await asyncio.wait_for(pane_capture.capturar(tid, ttl=2.0), 2.5)
        p = bandeja.extraer_pregunta(texto)
        return p['pregunta'] if p else None
    except Exception:
        return None


async def _on_evento(data: dict):
    tipo = tipo_de_evento(data)
    tid = _int(data.get('terminal_id'))
    if tipo is None or tid is None:
        return
    # Dedupe barato ANTES de tocar la DB o el pane (se re-chequea al registrar).
    if es_duplicada({'tipo': tipo, 'terminal_id': tid, 'ts': time.time()}):
        return
    try:
        ctx = await asyncio.to_thread(_contexto_terminal, tid)
    except Exception:
        ctx = {}
    pregunta = await _pregunta_en_pantalla(tid) if tipo == 'pregunta' else None
    entrada = entrada_desde_evento(data, ctx, pregunta)
    if entrada:
        await asyncio.to_thread(registrar, entrada)


def registrar_listener() -> None:
    global _listener_registrado
    if _listener_registrado:
        return
    try:
        from plotspace.core.events import broadcaster
        broadcaster.escuchar(_on_evento)
        _listener_registrado = True
    except Exception as e:           # nunca romper el arranque por esto
        print(f'[actividad] no se pudo registrar el listener: {e}')
