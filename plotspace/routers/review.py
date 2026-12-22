"""«Cambios» — what changed in the project's working tree, by who wrote it.

The dock tab and the Publicar dialog read `listar()`: the changed files (one row
each) grouped by the agent that wrote them, with their +N −M. The diff of a file
is asked for when it is opened. Discarding is always undoable (a snapshot is
taken first). Committing and everything that goes to GitHub lives in
routers/publicar.py.
"""
import asyncio
import os
import re

from fastapi import APIRouter, Body, HTTPException, Query

from plotspace.core import escritura, git_estado
from plotspace.core import git_repo
from plotspace.core import publicar as P
from plotspace.core.database import get_db
from plotspace.core.idioma_ui import L

router = APIRouter(prefix="/api", tags=["review"])
# The endpoints that run git are plain `def` (not async): FastAPI runs them in
# the threadpool, so a slow diff never freezes the event loop.

MAX_DIFF_BYTES = 400_000       # one file's diff is cut here for the UI
MAX_LEER_BYTES = 2_000_000     # a new file bigger than this isn't counted line by line


def _ruta_proyecto(project_id: int) -> str:
    conn = get_db()
    try:
        row = conn.execute('SELECT ruta FROM projects WHERE id = ?', (project_id,)).fetchone()
    finally:
        conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Proyecto no encontrado")
    return row['ruta']


def _git_full(cwd: str, *args: str, timeout: int = git_repo.TIMEOUT) -> tuple:
    return git_repo.git(cwd, *args, timeout=timeout)


def _git(cwd: str, *args: str) -> tuple:
    """(rc, stdout) — ONLY stdout, which is what gets parsed."""
    rc, out, _ = git_repo.git(cwd, *args)
    return rc, out


def _repo_o_400(cwd: str) -> None:
    if not git_repo.es_repo(cwd):
        raise HTTPException(status_code=400, detail=L("El proyecto no es un repo git", "The project is not a git repository"))


# ─── Whose file is it (pure: no git, no DB) ───────────────────────────────────

# A CLI prints './a.py' and git says 'a.py': one key for both.
_norm_path = P.norm


def duenos_desde_snapshot(snap: dict) -> list:
    """agent_live snapshot → [{'terminal_id','nombre','archivos':[path,...]}] with
    only the files each terminal OWNS (whoever wrote them first), not what it read."""
    out = []
    for a in snap.get('agentes', []):
        archivos = [f['path'] for f in a.get('archivos', []) if f.get('dueno')]
        out.append({'terminal_id': a['terminal_id'], 'nombre': a['nombre'],
                    'archivos': archivos})
    return out


def atribuir_cambios(archivos_cambiados: list, duenos: list) -> dict:
    """Changed files grouped by the terminal that owns each one.

    archivos_cambiados: opaque dicts, grouped by 'path' and kept as they are.
    duenos: [{'terminal_id','nombre','archivos':[path,...]}].
    → {'agentes': [{'terminal_id','nombre','archivos'}] in the order of `duenos`,
       only those with a changed file, 'sin_atribuir': the rest}."""
    indice = {}  # normalized path → terminal_id (the first owner wins)
    for d in duenos:
        for path in d.get('archivos', []):
            indice.setdefault(_norm_path(path), d['terminal_id'])

    buckets: dict = {}   # terminal_id → [file dict, ...]
    sin_atribuir = []
    for f in archivos_cambiados:
        tid = indice.get(_norm_path(f.get('path')))
        if tid is None:
            sin_atribuir.append(f)
        else:
            buckets.setdefault(tid, []).append(f)

    agentes = []
    emitidos = set()
    for d in duenos:
        tid = d['terminal_id']
        if tid in emitidos:
            continue
        emitidos.add(tid)
        archs = buckets.get(tid)
        if archs:
            agentes.append({'terminal_id': tid, 'nombre': d['nombre'],
                            'archivos': archs})
    return {'agentes': agentes, 'sin_atribuir': sin_atribuir}


def sumar_autoria(vivos: list, autores: dict, activas: dict = None) -> list:
    """Pure. Live owners + the durable authorship (core/autoria) of the files nobody
    owns now: ownership expires and the live book is lost on a restart. Live ones
    go first (the first owner wins). `activas` = {tid: name}: only those terminals."""
    out = [{'terminal_id': d['terminal_id'], 'nombre': d['nombre'],
            'archivos': list(d.get('archivos') or [])} for d in vivos]
    por_tid = {d['terminal_id']: d for d in out}
    ya = {_norm_path(p) for d in out for p in d['archivos']}
    for path, a in sorted((autores or {}).items(), key=lambda kv: kv[1].get('ts', 0)):
        if _norm_path(path) in ya or (activas is not None and a['tid'] not in activas):
            continue
        g = por_tid.get(a['tid'])
        if g is None:
            nombre = (activas or {}).get(a['tid']) or a.get('nombre') or ''
            g = por_tid[a['tid']] = {'terminal_id': a['tid'], 'nombre': nombre, 'archivos': []}
            out.append(g)
        g['archivos'].append(path)
        ya.add(_norm_path(path))
    return out


def duenos_con_libro(vivos: list, libro: list, activas: dict) -> list:
    """Pure. Live owners (agent_live) + the FIRST writer of every other file in
    the provenance ledger, as long as that terminal is still active.

    Live ownership is the anti-collision lock and expires 10 min after the last
    touch, so an agent that had FINISHED — the moment you review — lost its
    group and all its files fell into «sin atribuir». The ledger keeps who
    wrote what (in memory: it doesn't survive a server restart).
    `activas` = {terminal_id: nombre}. Order: live owners, then by first edit."""
    out = [{'terminal_id': d['terminal_id'], 'nombre': d['nombre'],
            'archivos': list(d.get('archivos') or [])} for d in vivos]
    tomados = {_norm_path(p) for d in out for p in d['archivos']}
    por_tid = {d['terminal_id']: d for d in out}
    for e in sorted(libro, key=lambda r: r.get('ts') or 0):
        p, tid = _norm_path(e.get('path')), e.get('tid')
        if not p or p in tomados or tid not in activas:
            continue
        tomados.add(p)
        d = por_tid.get(tid)
        if d is None:
            d = por_tid[tid] = {'terminal_id': tid, 'nombre': activas[tid] or e.get('nombre') or '',
                                'archivos': []}
            out.append(d)
        d['archivos'].append(p)
    return out


def _duenos_para(project_id: int) -> list:
    """Who owns which files: live ownership, then the ledger for what expired, then the
    durable authorship for what the ledger lost in a restart."""
    from plotspace.core import agent_live, autoria, provenance
    rows = agent_live._rows_de(project_id)
    snap = agent_live.snapshot(project_id, rows)
    activas = {r['tid']: r['tnombre'] for r in rows}
    out = duenos_con_libro(duenos_desde_snapshot(snap), provenance.ediciones(pid=project_id), activas)
    try:
        autores = autoria.autores(project_id)
    except Exception:
        autores = {}
    return sumar_autoria(out, autores, activas)


def _path_relativo_seguro(base: str, rel: str):
    """The clean relative path if it stays inside the project (links included), or None."""
    rel = (rel or '').replace('\\', '/').lstrip('/')
    if not rel or '\0' in rel:
        return None
    full = os.path.normpath(os.path.join(base, rel))
    base_norm = os.path.normpath(base)
    if full != base_norm and not full.startswith(base_norm + os.sep):
        return None
    real_full = os.path.realpath(full)
    real_base = os.path.realpath(base)
    if real_full != real_base and not real_full.startswith(real_base + os.sep):
        return None
    return os.path.relpath(full, base_norm)


# ─── The list ─────────────────────────────────────────────────────────────────

def _nombre_agente(pid, tid) -> str:
    from plotspace.core import provenance
    for e in reversed(provenance.ediciones(pid=pid, tid=tid)):
        if e.get('nombre'):
            return e['nombre']
    return _terminales({tid}).get(tid, {}).get('nombre') or ''


def _terminales(tids) -> dict:
    """{terminal id: {nombre, tipo_ia}}."""
    tids = [int(t) for t in tids if t is not None]
    if not tids:
        return {}
    try:
        conn = get_db()
        try:
            filas = conn.execute(f"SELECT id, nombre, tipo_ia FROM terminals WHERE id IN ({','.join('?' * len(tids))})", tids).fetchall()
        finally:
            conn.close()
        return {f['id']: {'nombre': f['nombre'], 'tipo_ia': f['tipo_ia']} for f in filas}
    except Exception:
        return {}


def _lineas_de(cwd: str, rel: str):
    """Lines of a new file (int), None for a binary/huge one or a folder."""
    full = os.path.join(cwd, rel)
    try:
        if os.path.islink(full) or not os.path.isfile(full) or os.path.getsize(full) > MAX_LEER_BYTES:
            return None
        with open(full, 'rb') as f:
            datos = f.read()
    except OSError:
        return None
    if b'\0' in datos[:8000]:
        return None
    return datos.count(b'\n') + (1 if datos and not datos.endswith(b'\n') else 0)


def _numstat(cwd: str) -> dict:
    """{path: (added, removed)} of the tracked changes; (None, None) = binary. A
    rename (`-z`: «+ − ∅ old new») counts under its new path."""
    _, txt = _git(cwd, 'diff', 'HEAD', '-M', '--relative', '--numstat', '-z')
    regs, out, i = txt.split('\0'), {}, 0
    while i < len(regs):
        p = regs[i].split('\t', 2)
        i += 1
        if len(p) != 3:
            continue
        path = p[2]
        if not path:
            path, i = (regs[i + 1] if i + 1 < len(regs) else ''), i + 2
        out[path] = (int(p[0]) if p[0].isdigit() else None, int(p[1]) if p[1].isdigit() else None)
    return out


def listar(project_id: int, cwd: str) -> dict:
    """{git, grupos, n, mas, menos}. Groups, in order: one per agent with changes
    ({terminal_id, nombre, tipo_ia}), 'otros' (nobody known wrote them), one per
    open PR of ours whose content they already are ({pr, rama}), and 'gen' (tool
    output). n/mas/menos count what is still to publish."""
    from plotspace.core import autoria, publicar_flujo
    rc, filas = P.cambios(cwd) if git_repo.es_repo(cwd) else (1, [])
    if rc != 0:
        return {'git': False, 'grupos': [], 'n': 0, 'mas': 0, 'menos': 0}
    # Authorship of what is no longer changed goes away — only with git answering
    # well: with a broken one the list would be empty and wipe the whole book.
    _, porcelain = git_estado.porcelain_v1(cwd)
    try:
        autoria.podar_proyecto(project_id, {P.norm(l[3:].split(' -> ')[-1]) for l in porcelain.splitlines() if len(l) > 3})
    except Exception:
        pass
    duenos = _duenos_para(project_id)
    stats = _numstat(cwd) if any(not f['nuevo'] for f in filas) else {}
    archivos = []
    for f in filas:
        a = {k: f[k] for k in ('path', 'estado', 'clase', 'origen', 'n') if f.get(k) is not None}
        mas, menos = stats.get(f['path'], (None, None))
        if f['nuevo']:
            mas, menos = (None, None) if f['path'].endswith('/') else (_lineas_de(cwd, f['path']), 0)
        a.update(mas=mas, menos=menos if mas is not None else None, tambien=[])
        if P.nombre_secreto(f['path']):
            a['secreto'] = True
        archivos.append(a)

    prs = publicar_flujo.registro(project_id)
    dentro = publicar_flujo.en_prs(cwd, filas, prs, git_estado.huella(cwd, filas))
    gen = [a for a in archivos if a['clase'] == 'artefacto']
    vivos = [a for a in archivos if a['clase'] != 'artefacto' and a['path'] not in dentro]
    res = atribuir_cambios(vivos, duenos)
    # Files where ANOTHER agent also wrote: the row says so.
    try:
        frags = P.fragmentos(project_id, [a['path'] for a in vivos])
        nombres = {d['terminal_id']: d['nombre'] for d in duenos}
        grupos_de = [(g['terminal_id'], g['archivos']) for g in res['agentes']] + [(None, res['sin_atribuir'])]
        for dueno, suyos in grupos_de:
            for a in suyos:
                a['tambien'] = [{'terminal_id': t, 'nombre': nombres.get(t) or _nombre_agente(project_id, t) or f'terminal {t}'}
                                for t in frags.get(P.norm(a['path']), {}) if t != dueno]
    except Exception:
        pass
    tipos = _terminales([g['terminal_id'] for g in res['agentes']])
    grupos = [{'id': f"ag{g['terminal_id']}", 'terminal_id': g['terminal_id'],
               'nombre': g['nombre'], 'tipo_ia': tipos.get(g['terminal_id'], {}).get('tipo_ia') or '',
               'archivos': g['archivos']} for g in res['agentes']]
    if res['sin_atribuir']:
        grupos.append({'id': 'otros', 'archivos': res['sin_atribuir']})
    for p in prs:
        suyos = [a for a in archivos if dentro.get(a['path']) == p['rama']]
        if suyos:
            grupos.append({'id': 'pr:' + p['rama'], 'rama': p['rama'], 'pr': p.get('numero'), 'archivos': suyos})
    if gen:
        grupos.append({'id': 'gen', 'archivos': gen})
    return {'git': True, 'grupos': grupos, 'n': len(vivos), 'mas': sum(a['mas'] or 0 for a in vivos),
            'menos': sum(a['menos'] or 0 for a in vivos)}


@router.get("/projects/{project_id}/review")
def ver_cambios(project_id: int):
    cwd = _ruta_proyecto(project_id)
    d = listar(project_id, cwd)
    if d['git']:
        from plotspace.core import publicar_flujo
        r = publicar_flujo.refs(cwd)
        d.update(rama=r['rama'], base=r['base'], descarte=_descarte(cwd, project_id))
    return d


@router.get("/projects/{project_id}/review/diff")
def ver_diff(project_id: int, path: str = Query(...)):
    """The unified diff of ONE file (working tree vs HEAD). It returns content, so
    the files API's guard for secrets applies here too: `protegido`."""
    cwd = _ruta_proyecto(project_id)
    rel = _path_relativo_seguro(cwd, path)
    if rel is None:
        raise HTTPException(status_code=400, detail=L('Esa ruta está fuera del proyecto', 'That path is outside the project'))
    from plotspace.routers.projects_files import _es_servible
    if not _es_servible(os.path.join(cwd, rel)) or P.nombre_secreto(rel):
        return {'path': rel, 'diff': '', 'protegido': True}
    _repo_o_400(cwd)
    base = ('diff', '--no-color', '--no-ext-diff', '--relative')
    fila = next((f for f in git_estado.cambios(cwd)[1] if f['path'] == rel), {})
    if _git(cwd, 'cat-file', '-e', f'HEAD:./{rel}')[0] == 0 or fila.get('origen'):
        _, diff = _git(cwd, *base, '-M', 'HEAD', '--', *[p for p in (fila.get('origen'), rel) if p])
    else:
        _, diff = _git(cwd, *base, '--no-index', '--', '/dev/null', rel)
    truncado = len(diff) > MAX_DIFF_BYTES
    if truncado:
        diff = diff[:MAX_DIFF_BYTES].rsplit('\n', 1)[0]
    binario = bool(re.search(r'^Binary files .* differ$', diff, re.M)) and '\n@@' not in diff
    return {'path': rel, 'diff': '' if binario else git_repo.limpio(diff), 'binario': binario, 'truncado': truncado}


@router.post("/projects/{project_id}/review/comentar")
async def comentar(project_id: int, body: dict = Body(default=None)):
    """Line comments → ONE message to an agent. body: {terminal_id, comentarios:
    [{path, linea, lado: nuevo|viejo, texto, comentario}]}. Never typed into a CLI
    that isn't at its prompt: then ok=false with the reason."""
    from plotspace.core import pedir_agente
    b = body or {}
    cwd = await asyncio.to_thread(_ruta_proyecto, project_id)
    try:
        items = pedir_agente.comentarios_validos(b.get('comentarios'), lambda p: git_repo.ruta_segura(cwd, p))
        tid = int(b.get('terminal_id'))
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=L("Faltan los comentarios o el destinatario", "The comments or the recipient are missing"))
    ok, nombre, motivo = await pedir_agente.enviar(project_id, tid, pedir_agente.prompt_comentarios(items))
    return {'ok': ok, 'terminal': nombre, 'motivo': motivo, 'n': len(items)}


# ─── Discard (with undo) ─────────────────────────────────────────────────────

def _rels_seguros(cwd: str, archivos) -> list:
    """The paths of the body, all inside the project. A rename ('old -> new') is both."""
    if not isinstance(archivos, list) or not archivos:
        raise HTTPException(status_code=400, detail=L('Faltan los archivos', 'The files are missing'))
    rels = []
    for raw in archivos:
        for parte in str(raw).split(' -> '):
            rel = _path_relativo_seguro(cwd, parte)
            if rel is None:
                raise HTTPException(status_code=400,
                                    detail=L(f'Esa ruta está fuera del proyecto: {raw}', f'That path is outside the project: {raw}'))
            if rel not in rels:
                rels.append(rel)
    return rels


def _untracked(cwd: str) -> set:
    """Untracked paths at BOTH granularities: the porcelain rows (a new folder as
    «web», without the '/') and every untracked file inside them («web/index.html»)
    — Review lists either one, and a file inside a new folder is not in HEAD
    (restoring it failed with «pathspec did not match»)."""
    git_estado.invalidar(cwd)
    _, raw = git_estado.status_z(cwd)
    filas = {p.rstrip('/') for xy, p, _ in git_estado.entradas(raw) if xy == '??'}
    if any(os.path.isdir(os.path.join(cwd, f)) for f in filas):
        _, todos = _git(cwd, 'ls-files', '--others', '--exclude-standard', '-z')
        filas |= {p for p in todos.split('\0') if p}
    return filas


@router.post("/projects/{project_id}/review/ignorar")
def ignorar(project_id: int, body: dict = Body(default=None)):
    """«No publicarlo nunca»: a NEW file (a .env, a key) goes to .gitignore."""
    cwd = _ruta_proyecto(project_id)
    rel = git_repo.ruta_segura(cwd, str((body or {}).get('path') or ''))
    if rel is None or rel.rstrip('/') not in _untracked(cwd):
        raise HTTPException(status_code=400, detail=L("Solo se puede con un archivo nuevo", "Only a new file can be ignored"))
    ruta = os.path.join(cwd, '.gitignore')
    if os.path.islink(ruta):
        raise HTTPException(status_code=400, detail=".gitignore")
    try:
        with open(ruta, 'rb') as f:
            antes = f.read()
    except FileNotFoundError:
        antes = b''
    patron = '/' + re.sub(r'([\\*?\[\]#! ])', r'\\\1', rel)
    escritura.escribir_atomico(ruta, antes + (b'' if not antes or antes.endswith(b'\n') else b'\n') + os.fsencode(patron) + b'\n')
    git_estado.invalidar(cwd)
    return {"ok": True}


def _autores_de(project_id: int, rels: list) -> dict:
    """{path: {tid, nombre}} of what is about to be discarded."""
    out = {}
    for d in _duenos_para(project_id):
        for p in d['archivos']:
            if any(p == r.rstrip('/') or p.startswith(r.rstrip('/') + '/') for r in rels):
                out.setdefault(p, {'tid': d['terminal_id'], 'nombre': d['nombre']})
    return out


@router.post("/projects/{project_id}/review/revert")
def revertir_archivos(project_id: int, body: dict = Body(default=None)):
    """Discard the changes of ONLY those files: as in HEAD, and the new ones go away.
    A copy is saved first (core/descartes); without it nothing is discarded.
    → {ok, descarte: {id, ts, n, archivo}}."""
    cwd = _ruta_proyecto(project_id)
    _repo_o_400(cwd)
    rels = _rels_seguros(cwd, (body or {}).get('archivos'))

    from plotspace.core import descartes
    try:
        if not descartes.guardar(cwd, project_id, rels, _autores_de(project_id, rels)):
            return {"ok": False, "error": L("Esos archivos ya no tienen cambios", "Those files have no changes any more")}
    except descartes.SinCopia as e:
        return {"ok": False,
                "error": L("No pude guardar una copia antes de descartar, así que no descarté nada: ",
                           "I couldn't save a copy before discarding, so I discarded nothing: ") + str(e)}

    nuevos = _untracked(cwd)
    limpiar = [r for r in rels if r.rstrip('/') in nuevos]
    restaurar = [r for r in rels if r.rstrip('/') not in nuevos]
    rc, out, err = 0, '', ''
    if restaurar and git_repo.sha(cwd, 'HEAD'):
        rc, out, err = _git_full(cwd, 'restore', '--source=HEAD', '--staged', '--worktree', '--', *restaurar)
    elif restaurar:                            # nothing was ever saved: «as it was» is not being there
        rc, out, err = _git_full(cwd, 'rm', '-r', '-q', '-f', '--', *restaurar)
    if rc != 0:
        return {"ok": False, "error": git_repo.error_git(out, err, "git restore")}
    if limpiar:
        rc, out, err = _git_full(cwd, 'clean', '-f', '-d', '-q', '--', *limpiar)
        if rc != 0:
            return {"ok": False, "error": git_repo.error_git(out, err, "git clean")}
    return {"ok": True, "descarte": _descarte(cwd, project_id)}


def _descarte(cwd: str, project_id: int):
    """The last discard that can be undone, for the line at the top of the list."""
    from plotspace.core import descartes
    d = descartes.ultimo(cwd, project_id)
    return {'id': d['id'], 'ts': d['ts'], 'n': len(d['archivos']), 'archivo': d['archivos'][0]} if d else None


def _descarte_o_404(cwd: str, project_id: int, body: dict) -> dict:
    from plotspace.core import descartes
    d = descartes.buscar(cwd, project_id, str((body or {}).get('id') or ''))
    if not d:
        raise HTTPException(status_code=404, detail=L("Esa copia ya no está", "That copy is gone"))
    return d


@router.post("/projects/{project_id}/review/deshacer")
def deshacer_descarte(project_id: int, body: dict = Body(default=None)):
    """Undo a discard. body: {id, igual?}. If somebody changed one of those files since,
    nothing is touched and `pisaria` names them; `igual` goes ahead (with a copy)."""
    from plotspace.core import descartes, wip_snapshots
    cwd = _ruta_proyecto(project_id)
    d = _descarte_o_404(cwd, project_id, body)
    pisaria = descartes.cambiados_despues(cwd, d)
    if pisaria and (body or {}).get('igual') is not True:
        return {"ok": False, "pisaria": pisaria}
    if pisaria and not wip_snapshots.snapshot_wip(cwd):
        return {"ok": False, "error": L("No pude guardar una copia de lo que hay ahora, así que no toqué nada: ",
                                        "I couldn't save a copy of what is there now, so I touched nothing: ") + wip_snapshots.ultimo_fallo()}
    try:
        return {"ok": True, "restaurados": descartes.restaurar(cwd, project_id, d)}
    except (RuntimeError, OSError) as e:
        return {"ok": False, "error": str(e)}


@router.post("/projects/{project_id}/review/olvidar")
def olvidar_descarte(project_id: int, body: dict = Body(default=None)):
    """The person closed the «You discarded…» line."""
    from plotspace.core import descartes
    cwd = _ruta_proyecto(project_id)
    descartes.soltar(cwd, _descarte_o_404(cwd, project_id, body))
    return {"ok": True}


# ─── The editor's margin: which lines changed ─────────────────────────────────

def _parse_diff_hunks(diff: str) -> list:
    """`git diff --unified=0` → ranges of the NEW file: [{'start','end','type': add|mod|del}].
    Pure."""
    hunks = []
    cur = None

    def cerrar(h):
        start = int(h['start']); count = int(h['count'])
        if count <= 0:
            ln = max(1, start)          # only removed lines: the one that took their place
            return {'start': ln, 'end': ln, 'type': 'del'}
        tipo = 'add' if (h['mas'] and not h['menos']) else 'mod'
        return {'start': start, 'end': start + count - 1, 'type': tipo}

    for ln in diff.split('\n'):
        if ln.startswith('@@'):
            if cur:
                hunks.append(cerrar(cur))
            m = re.match(r'^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@', ln)
            cur = ({'start': int(m.group(1)), 'count': int(m.group(2) or 1),
                    'mas': 0, 'menos': 0} if m else None)
        elif cur is not None and ln[:1] in ('+', '-'):
            cur['mas' if ln[0] == '+' else 'menos'] += 1
    if cur:
        hunks.append(cerrar(cur))
    return hunks


@router.get("/projects/{project_id}/files/git-diff")
def git_diff_archivo(project_id: int, path: str = Query(...)):
    """Which lines of a file changed since the last version."""
    cwd = _ruta_proyecto(project_id)
    rel = _path_relativo_seguro(cwd, path)
    if rel is None:
        raise HTTPException(status_code=400, detail=L('Esa ruta está fuera del proyecto', 'That path is outside the project'))
    if not git_repo.es_repo(cwd):
        return {'git': False, 'hunks': []}

    rc_track, _ = _git(cwd, 'ls-files', '--error-unmatch', '--', rel)
    if rc_track != 0:   # git doesn't know it: all of it is new
        full = os.path.join(cwd, rel)
        if os.path.isfile(full):
            try:
                with open(full, 'r', encoding='utf-8', errors='replace') as f:
                    n = sum(1 for _ in f)
            except OSError:
                n = 0
            return {'git': True, 'hunks': [{'start': 1, 'end': max(1, n), 'type': 'add'}]}
        return {'git': True, 'hunks': []}

    _, diff = _git(cwd, '-c', 'core.quotepath=false',
                   'diff', '--unified=0', '--no-color', 'HEAD', '--', rel)
    return {'git': True, 'hunks': _parse_diff_hunks(diff)}
