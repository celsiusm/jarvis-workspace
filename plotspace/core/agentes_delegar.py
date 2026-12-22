"""JARVIS — «Delegar a una terminal» (idea #2): un Agente le pasa una tarea de
código a una terminal de Jarvis.

Es la versión Jarvis del `code_agent` de OpenBot: en vez de hablar ACP con un
CLI, el agente crea una TERMINAL de verdad en un proyecto de la persona (Claude
Code, Codex, OpenCode…) por el MISMO camino que usa el orquestador
(`orchestrator._spawn_terminales` + `_lanzar_agente_con_tarea`: origen
registrado, territorio, tarea pegada cuando el CLI está listo y el cierre
sentinel). La terminal aparece en el workspace y en el monitor de Tasks como
cualquier agente de Jarvis; la persona la ve trabajar y puede intervenir.

En el chat del agente queda un marcador «Le pasó la tarea a <terminal>»
(mensaje `aviso`, meta.tipo='delegacion' con terminal_id y project_id para
saltar a ella) que se actualiza cuando la terminal cierra (task_event del
sentinel). Con `esperar` la herramienta devuelve el resultado al agente: cómo
cerró, el motivo, los archivos que cambió, los commits nuevos si los hubo y las
últimas líneas de la terminal.

Herramientas: proyectos_ver (lectura) · terminal_tarea (categoría «comandos»:
pregunta por defecto) · terminal_estado (lectura).
"""
import asyncio
import os
import shutil
import subprocess
import time
from datetime import datetime
from typing import Optional

from plotspace.core.clis import CATALOGO

CLIS = tuple(c['id'] for c in CATALOGO)
NOMBRES_CLI = {**{c['id']: c['nombre'] for c in CATALOGO}, 'codex': 'Codex', 'opencode': 'OpenCode', 'grok': 'Grok'}
_ALIAS = {'claude code': 'claude', 'claude-code': 'claude', 'qwen code': 'qwen', 'agy': 'antigravity',
          'open code': 'opencode', 'cursor cli': 'cursor', 'cursor-agent': 'cursor'}
TIMEOUT_S = float(os.environ.get('JARVIS_DELEGAR_TIMEOUT', str(50 * 60)))
ESTADOS = {'TASK_DONE': 'hecha', 'TASK_BLOCKED': 'bloqueada', 'TASK_ERROR': 'error'}

_pendientes: dict = {}     # terminal_id -> {aid, mensaje_id, project_id, ruta, nombre, proyecto, cli, inicio, futuro}


def _L(es: str, en: str) -> str:
    try:
        from plotspace.core.idioma_ui import L
        return L(es, en)
    except Exception:
        return es


# ─── Puras ────────────────────────────────────────────────────────────────────

def normalizar_cli(cli) -> Optional[str]:
    c = str(cli or 'claude').strip().lower()
    c = _ALIAS.get(c, c)
    return c if c in CLIS else None


def resolver_proyecto(ref, lista: list, defecto_pid=None):
    """(proyecto, '') o (None, motivo). `ref` = id o nombre (exacto o una parte
    única); vacío → el proyecto del agente, o el único que haya."""
    activos = [p for p in lista if p.get('seccion') != 'archived'] or lista
    if ref in (None, '', 0, '0'):
        if defecto_pid:
            p = next((x for x in lista if x['id'] == int(defecto_pid)), None)
            if p:
                return p, ''
        if len(activos) == 1:
            return activos[0], ''
        return None, ('Decime en qué proyecto (proyecto: id o nombre). Proyectos: '
                      + (', '.join(f'#{p["id"]} «{p["nombre"]}»' for p in activos) or 'ninguno') + '.')
    s = str(ref).strip()
    if s.lstrip('#').isdigit():
        p = next((x for x in lista if x['id'] == int(s.lstrip('#'))), None)
        return (p, '') if p else (None, f'No hay ningún proyecto #{s.lstrip("#")}.')
    low = s.lower()
    exactos = [p for p in lista if p['nombre'].strip().lower() == low]
    if len(exactos) == 1:
        return exactos[0], ''
    parecidos = [p for p in activos if low in p['nombre'].lower()]
    if len(parecidos) == 1:
        return parecidos[0], ''
    if parecidos:
        return None, ('Hay varios proyectos que se llaman parecido: '
                      + ', '.join(f'#{p["id"]} «{p["nombre"]}»' for p in parecidos) + '. Usá el id.')
    return None, (f'No encuentro el proyecto «{s}». Proyectos: '
                  + (', '.join(f'#{p["id"]} «{p["nombre"]}»' for p in activos) or 'ninguno') + '.')


def fase_legible(fase: str, esperando: bool = False) -> str:
    if esperando:
        return 'tiene una pregunta en pantalla'
    return {'trabajando': 'trabajando', 'idle': 'libre', 'arrancando': 'arrancando'}.get(fase or '', 'sin datos')


def texto_proyectos(lista: list, agente_pid=None, instalados: list = None) -> str:
    """Lo que ve el agente con proyectos_ver. `lista` trae `terminales`."""
    if not lista:
        return 'La persona no tiene proyectos en Jarvis.'
    lineas = ['Proyectos de la persona (usá el id o el nombre en terminal_tarea):']
    if instalados is not None:
        lineas.insert(0, 'CLIs instalados para terminal_tarea: ' + (', '.join(instalados) or 'ninguno') + '.')
    for p in lista:
        marca = ' (archivado)' if p.get('seccion') == 'archived' else ''
        tuyo = ' ← trabajás acá' if agente_pid and p['id'] == int(agente_pid) else ''
        lineas.append(f'#{p["id"]} «{p["nombre"]}»{marca}{tuyo} — {p.get("ruta") or ""}')
        for t in p.get('terminales') or []:
            lineas.append(f'    terminal #{t["id"]} «{t["nombre"]}» ({t.get("tipo_ia") or "?"}) — '
                          f'{fase_legible(t.get("fase"), t.get("esperando"))}')
        if not p.get('terminales'):
            lineas.append('    (sin terminales abiertas)')
    return '\n'.join(lineas)


def resultado_texto(nombre: str, cli: str, tid: int, proyecto: str, estado: str, motivo: str = '',
                    commits: list = None, cola: list = None, archivos: list = None) -> str:
    """Lo que vuelve al agente cuando la terminal cierra su tarea. PURA."""
    palabra = {'hecha': 'TERMINADA', 'bloqueada': 'BLOQUEADA', 'error': 'CON ERROR'}.get(estado, estado.upper())
    out = [f'«{nombre}» ({NOMBRES_CLI.get(cli, cli)}, terminal #{tid} en «{proyecto}») cerró la tarea: {palabra}.']
    if motivo:
    if archivos:
        out.append('Archivos que cambió (la persona los revisa en Cambios): ' + ', '.join(archivos[:20])
                   + (f' (+{len(archivos) - 20})' if len(archivos) > 20 else ''))
        out.append(f'Motivo: {motivo}')
    if commits:
        out.append('Commits nuevos:\n' + '\n'.join(f'- {c}' for c in commits))
    if cola:
        out.append('Últimas líneas de su terminal:\n' + '\n'.join(f'  {l}' for l in cola))
    return '\n'.join(out)


# ─── DB / entorno (impuras) ──────────────────────────────────────────────────

def clis_instalados(which=shutil.which) -> list:
    """Los CLIs de CLIS que están en el PATH (los binarios de core/clis.CATALOGO)."""
    return [c['id'] for c in CATALOGO if any(which(b) for b in c.get('binarios') or (c['binario'],))]


def proyectos() -> list:
    from plotspace.core.database import get_db
    conn = get_db()
    try:
        rows = conn.execute(
            "SELECT id, nombre, ruta, seccion FROM projects ORDER BY "
            "CASE seccion WHEN 'pinned' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, orden, id").fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def proyectos_de(agente: dict) -> list:
    """Los que este agente puede ver: todos, o sólo los que le dieron si está aislado."""
    from plotspace.core import agentes_aislado as I
    dados = set(agente.get('proyectos') or [])
    return [p for p in proyectos() if not I.aislado(agente) or p['id'] in dados]


def terminales(project_id: int) -> list:
    from plotspace.core.database import get_db
    conn = get_db()
    try:
        rows = conn.execute('SELECT * FROM terminals WHERE project_id=? AND activa=1 ORDER BY id',
                            (int(project_id),)).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def _estado_vivo(tid: int) -> dict:
    try:
        from plotspace.core import agent_watch
        st = agent_watch._estados.get(int(tid)) or {}
    except Exception:
        st = {}
    return {'fase': st.get('fase') or '', 'esperando': bool(st.get('esperando'))}


def proyectos_con_terminales() -> list:
    out = []
    for p in proyectos():
        ts = []
        for t in terminales(p['id']):
            ts.append({'id': t['id'], 'nombre': t['nombre'], 'tipo_ia': t.get('tipo_ia'),
                       'origen': t.get('origen') or '', **_estado_vivo(t['id'])})
        out.append({**p, 'terminales': ts})
    return out


def _terminal(tid: int) -> Optional[dict]:
    from plotspace.core.database import get_db
    conn = get_db()
    try:
        r = conn.execute('SELECT t.*, p.nombre AS proyecto, p.ruta AS ruta FROM terminals t '
                         'JOIN projects p ON p.id = t.project_id WHERE t.id=?', (int(tid),)).fetchone()
        return dict(r) if r else None
    finally:
        conn.close()


def _ultimo_cierre(tid: int, desde: str = None) -> Optional[dict]:
    from plotspace.core.database import get_db
    conn = get_db()
    try:
        q = ("SELECT event, timestamp, motivo FROM task_events WHERE terminal_id=? "
             "AND event IN ('TASK_DONE','TASK_BLOCKED','TASK_ERROR')")
        params = [int(tid)]
        if desde:
            q += ' AND timestamp >= ?'
            params.append(desde)
        r = conn.execute(q + ' ORDER BY id DESC LIMIT 1', params).fetchone()
        return dict(r) if r else None
    finally:
        conn.close()


def _commits_desde(ruta: str, inicio: float, n: int = 8) -> list:
    if not ruta or not os.path.isdir(ruta):
        return []
    try:
        r = subprocess.run(['git', '--no-optional-locks', 'log', f'--since={datetime.fromtimestamp(inicio).isoformat()}',
                            '--pretty=%h %s', '-n', str(n)], cwd=ruta, capture_output=True, text=True, timeout=5)
        return [l.strip()[:160] for l in r.stdout.splitlines() if l.strip()] if r.returncode == 0 else []
    except Exception:
        return []

def archivos_de(tid: int) -> list:
    """The files that terminal edited, as its CLI reported them."""
    from plotspace.core import provenance
    return sorted({e['path'] for e in provenance.ediciones(tid=tid)})



async def _cola_pane(tid: int, lineas: int = 20) -> list:
    try:
        from plotspace.core import orq_contexto, pane_capture
        texto = await asyncio.wait_for(pane_capture.capturar(int(tid), ttl=1.0), 3)
        return orq_contexto.cola_pane(texto, lineas)
    except Exception:
        return []


def _buscar_marcador(tid: int) -> Optional[dict]:
    """Tras un reinicio no queda nada en memoria: el marcador del chat que
    sigue «trabajando» con esa terminal es el registro."""
    import json
    from plotspace.core.database import get_db
    conn = get_db()
    try:
        rows = conn.execute("SELECT id, agente_id, meta FROM agente_mensajes WHERE rol='aviso' "
                            "AND meta LIKE '%delegacion%' ORDER BY id DESC LIMIT 300").fetchall()
    finally:
        conn.close()
    for r in rows:
        try:
            m = json.loads(r['meta'] or '{}')
        except ValueError:
            continue
        if m.get('tipo') == 'delegacion' and m.get('terminal_id') == int(tid) and m.get('estado') == 'trabajando':
            t = _terminal(tid) or {}
            inicio = m.get('inicio_epoch') or time.time()
            return {'aid': r['agente_id'], 'mensaje_id': r['id'], 'project_id': m.get('project_id'),
                    'ruta': t.get('ruta') or '', 'nombre': m.get('terminal') or '', 'proyecto': m.get('proyecto') or '',
                    'cli': m.get('cli') or '', 'inicio': inicio, 'futuro': None}
    return None


# ─── Delegar ──────────────────────────────────────────────────────────────────

async def delegar(agente: dict, args: dict) -> str:
    from plotspace.core import agentes as A
    from plotspace.core import agentes_computadora as C
    from plotspace.core.events import broadcaster
    from plotspace.routers import orchestrator as orch
    from plotspace.routers.terminals import MAX_TERMINALES
    aid = int(agente['id'])
    tarea = str(args.get('tarea') or '').strip()
    if not tarea:
        raise RuntimeError('Falta la tarea (objetivo, archivos y criterio de éxito).')
    cli = normalizar_cli(args.get('cli'))
    if not cli:
        raise RuntimeError(f'CLI no soportado: {args.get("cli")}. Usá uno de: {", ".join(CLIS)}.')
    instalados = await asyncio.to_thread(clis_instalados)
    if cli not in instalados:
        # Sin el CLI el pane queda en una shell y la tarea se pegaría como comandos.
        raise RuntimeError(f'{NOMBRES_CLI[cli]} no está instalado en esta computadora. Instalados: '
                           f'{", ".join(instalados) or "ninguno"} (se instalan desde «Nueva terminal»).')
    proj, err = resolver_proyecto(args.get('proyecto'), await asyncio.to_thread(proyectos_de, agente),
                                  (agente.get('proyectos') or [None])[0] or agente.get('project_id'))
    if err:
        raise RuntimeError(err)
    activas = await asyncio.to_thread(terminales, proj['id'])
    if len(activas) >= MAX_TERMINALES:
        raise RuntimeError(f'«{proj["nombre"]}» ya tiene {MAX_TERMINALES} terminales (el tope). Pedile a la '
                           'persona que cierre alguna.')
    nombre = str(args.get('nombre') or '').strip()[:40] or f'{NOMBRES_CLI[cli]} · {agente["nombre"]}'
    archivos = [str(x).strip() for x in (args.get('archivos') or []) if isinstance(x, str) and x.strip()][:30]
    esperar = args.get('esperar') is not False
    tope = TIMEOUT_S
    try:
        if args.get('minutos'):
            tope = max(60.0, min(TIMEOUT_S, float(args['minutos']) * 60))
    except (TypeError, ValueError):
        pass

    # El MISMO camino que spawn_terminal con tarea del orquestador.
    nuevas = await orch._spawn_terminales(proj['id'], nombre, cli, 1, len(activas))
    if not nuevas:
        raise RuntimeError('No pude crear la terminal.')
    term = nuevas[0]
    tid = int(term['id'])
    inicio = time.time()
    objetivo = orch._objetivo_orquestacion(f'{agente["nombre"]}: {tarea}')
    await orch._lanzar_agente_con_tarea(proj['id'], term, tarea, archivos, objetivo,
                                        datetime.fromtimestamp(inicio).isoformat(timespec='seconds'))
    await orch._avisar_agentes(proj['id'])
    try:
        await broadcaster.broadcast(proj['id'], {'type': 'terminal_creada', 'project_id': proj['id'],
                                                 'terminal': term, 'agente_id': aid})
    except Exception:
        pass

    meta = {'tipo': 'delegacion', 'terminal_id': tid, 'terminal': term['nombre'], 'project_id': proj['id'],
            'proyecto': proj['nombre'], 'cli': cli, 'cli_nombre': NOMBRES_CLI[cli], 'tarea': tarea[:400],
            'estado': 'trabajando', 'motivo': '', 'esperando': esperar, 'inicio_epoch': inicio}
    m = A.guardar_mensaje(aid, 'aviso', _L(f'Le pasó la tarea a {term["nombre"]}',
                                           f'Handed the task to {term["nombre"]}'), meta=meta)
    await C._emit({'type': 'agente_mensaje', 'agente_id': aid, 'mensaje': m})
    await C._emit({'type': 'agente_delegacion', 'agente_id': aid, 'mensaje_id': m['id'], 'terminal_id': tid,
                   'project_id': proj['id'], 'estado': 'trabajando', 'motivo': ''})
    futuro = asyncio.get_running_loop().create_future() if esperar else None
    _pendientes[tid] = {'aid': aid, 'mensaje_id': m['id'], 'project_id': proj['id'], 'ruta': proj.get('ruta') or '',
                        'nombre': term['nombre'], 'proyecto': proj['nombre'], 'cli': cli, 'inicio': inicio,
                        'futuro': futuro}
    try:
        from plotspace.core import logs
        logs.evento('delegacion_agente', agente_id=aid, terminal_id=tid, project_id=proj['id'], cli=cli)
    except Exception:
        pass

    if not esperar:
        return (f'Le pasé la tarea a «{term["nombre"]}» ({NOMBRES_CLI[cli]}, terminal #{tid}) en '
                f'«{proj["nombre"]}». Trabaja sola; consultala con terminal_estado {{"terminal_id": {tid}}}.')
    try:
        return await asyncio.wait_for(asyncio.shield(futuro), timeout=tope)
    except asyncio.TimeoutError:
        return (f'«{term["nombre"]}» (terminal #{tid}) sigue trabajando después de {int(tope // 60)} min. '
                f'Consultala con terminal_estado {{"terminal_id": {tid}}}.')


async def on_evento(data: dict):
    """Listener del broadcaster: un cierre (sentinel → task_event) de una
    terminal a la que un agente le pasó una tarea."""
    if data.get('type') != 'task_event' or data.get('event') not in ESTADOS:
        return
    try:
        tid = int(data.get('terminal_id') or 0)
    except (TypeError, ValueError):
        return
    p = _pendientes.pop(tid, None)
    if p is None:
        p = await asyncio.to_thread(_buscar_marcador, tid)
    if p is None:
        return
    from plotspace.core import agentes_computadora as C
    estado = ESTADOS[data['event']]
    motivo = str(data.get('motivo') or '')[:300]
    commits = await asyncio.to_thread(_commits_desde, p.get('ruta') or '', p['inicio'])
    cola = await _cola_pane(tid)
    m = C.actualizar_meta(p['mensaje_id'], {'estado': estado, 'motivo': motivo, 'commits': commits[:5],
                                            'cerrada_ts': datetime.now().isoformat(timespec='seconds')})
    await C.mensaje_actualizado(p['aid'], m)
    await C._emit({'type': 'agente_delegacion', 'agente_id': p['aid'], 'mensaje_id': p['mensaje_id'],
                   'terminal_id': tid, 'project_id': p.get('project_id'), 'estado': estado, 'motivo': motivo})
    fut = p.get('futuro')
    if fut is not None and not fut.done():
        fut.set_result(resultado_texto(p['nombre'], p.get('cli') or '', tid, p.get('proyecto') or '',
                                       estado, motivo, commits, cola, archivos_de(tid)))


async def estado_texto(tid) -> str:
    try:
        tid = int(tid)
    except (TypeError, ValueError):
        return 'Falta el terminal_id (un número).'
    t = await asyncio.to_thread(_terminal, tid)
    if not t or not t.get('activa'):
        return f'No hay una terminal #{tid} abierta.'
    vivo = _estado_vivo(tid)
    p = _pendientes.get(tid)
    desde = datetime.fromtimestamp(p['inicio']).isoformat() if p else None
    cierre = await asyncio.to_thread(_ultimo_cierre, tid, desde)
    out = [f'Terminal #{tid} «{t["nombre"]}» ({t.get("tipo_ia") or "?"}) en «{t["proyecto"]}»: '
           f'{fase_legible(vivo["fase"], vivo["esperando"])}.']
    if cierre:
        out.append(f'Último cierre: {ESTADOS.get(cierre["event"], cierre["event"])} ({cierre["timestamp"][:19]})'
                   + (f' — {cierre["motivo"]}' if cierre.get('motivo') else '') + '.')
    elif p:
        out.append('Todavía no cerró la tarea que le pasaste.')
    cola = await _cola_pane(tid, 15)
    if cola:
        out.append('Últimas líneas:\n' + '\n'.join(f'  {l}' for l in cola))
    return '\n'.join(out)


# ─── Herramientas MCP ─────────────────────────────────────────────────────────

_MOTIVO = {'type': 'string', 'description': 'Por qué lo hacés, en una línea (se muestra si hay que pedir permiso).'}


def _t(nombre, descripcion, props=None, req=None):
    return {'name': nombre, 'description': descripcion,
            'inputSchema': {'type': 'object', 'properties': props or {}, 'required': req or []}}


HERRAMIENTAS = [
    _t('proyectos_ver', 'Lista los proyectos de la persona en Jarvis con sus terminales abiertas (id, CLI y si '
       'están trabajando o libres). Usalo antes de terminal_tarea.'),
    _t('terminal_tarea', 'Le pasa una tarea de código a una TERMINAL nueva de Jarvis (Claude Code, Codex, '
       'OpenCode…) en un proyecto de la persona. La terminal trabaja sola y cierra con un resumen; con '
       'esperar=true (por defecto) te devuelvo cómo cerró, qué archivos cambió y sus últimas líneas.',
       {'proyecto': {'type': 'string', 'description': 'Id o nombre del proyecto (vacío = el tuyo).'},
        'cli': {'type': 'string', 'enum': list(CLIS), 'description': 'Qué CLI corre la terminal (claude por defecto).'},
        'tarea': {'type': 'string', 'description': 'La tarea AUTOSUFICIENTE: objetivo, archivos que puede tocar y '
                  'criterio de éxito.'},
        'nombre': {'type': 'string', 'description': 'Nombre corto de la terminal (ej. "Backend").'},
        'archivos': {'type': 'array', 'items': {'type': 'string'},
                     'description': 'Archivos o carpetas que son SUYOS (los reclama para que nadie más los toque).'},
        'esperar': {'type': 'boolean', 'description': 'Esperar a que cierre (true) o volver enseguida (false).'},
        'minutos': {'type': 'number', 'description': 'Cuánto esperar como máximo (por defecto 50).'},
        'motivo': _MOTIVO}, ['tarea']),
    _t('terminal_estado', 'Cómo va una terminal de Jarvis: si trabaja o está libre, su último cierre y sus '
       'últimas líneas.', {'terminal_id': {'type': 'integer'}}, ['terminal_id']),
]
NOMBRES = {t['name'] for t in HERRAMIENTAS}


def _texto(t: str, error: bool = False) -> dict:
    r = {'content': [{'type': 'text', 'text': t}]}
    if error:
        r['isError'] = True
    return r


async def llamar(agente: dict, nombre: str, args: dict) -> dict:
    if nombre == 'proyectos_ver':
        mios = {p['id'] for p in await asyncio.to_thread(proyectos_de, agente)}
        lista = [p for p in await asyncio.to_thread(proyectos_con_terminales) if p['id'] in mios]
        instalados = await asyncio.to_thread(clis_instalados)
        return _texto(texto_proyectos(lista, agente.get('project_id'), instalados))
    if nombre == 'terminal_tarea':
        return _texto(await delegar(agente, args))
    if nombre == 'terminal_estado':
        return _texto(await estado_texto(args.get('terminal_id')))
    return _texto(f'Herramienta desconocida: {nombre}', True)


def catalogo(agente: dict) -> list:
    """Una terminal trabaja con todo el acceso de la persona: a un agente encerrado en su
    computadora no se le ofrece; al que tiene proyectos, sólo ahí (y siempre pregunta)."""
    from plotspace.core import agentes_aislado as I
    return [] if I.modo_de(agente) == 'computadora' else HERRAMIENTAS


def delegaciones(aid: int, n: int = 30) -> list:
    """Los marcadores de delegación de un agente (más nuevos primero), para la UI."""
    import json
    from plotspace.core.database import get_db
    conn = get_db()
    try:
        rows = conn.execute("SELECT id, ts, meta FROM agente_mensajes WHERE agente_id=? AND rol='aviso' "
                            "AND meta LIKE '%delegacion%' ORDER BY id DESC LIMIT ?", (int(aid), int(n))).fetchall()
    finally:
        conn.close()
    out = []
    for r in rows:
        try:
            m = json.loads(r['meta'] or '{}')
        except ValueError:
            continue
        if m.get('tipo') == 'delegacion':
            out.append({'mensaje_id': r['id'], 'ts': r['ts'], **{k: m.get(k) for k in (
                'terminal_id', 'terminal', 'project_id', 'proyecto', 'cli', 'cli_nombre', 'tarea', 'estado',
                'motivo', 'commits', 'cerrada_ts')}})
    return out
