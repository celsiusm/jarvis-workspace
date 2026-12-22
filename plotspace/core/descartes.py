"""What the person discards in «Cambios» can come back for a week.

Before touching anything a copy of the whole tree goes to `refs/jarvis/descarte/<id>`.
The commit's message carries what was discarded and who had written it, so the list
needs no other file, survives a restart and goes away with the repository."""
import json
import os
import re
import secrets
import subprocess
import tempfile
from datetime import datetime
from typing import List, Optional

from plotspace.core import autoria, git_estado, wip_snapshots
from plotspace.core import git_repo as G
from plotspace.core.wip_snapshots import SinCopia

ESPACIO = 'refs/jarvis/descarte/'
DIAS, MAX = 7, 20
_ID = re.compile(r'^\d{8}-\d{6}-[0-9a-f]{4}$')


def guardar(cwd: str, pid: int, rels: List[str], autores: dict) -> Optional[str]:
    """Copy first → the id of this discard. None = there is nothing uncommitted. When the
    copy couldn't be made or kept: SinCopia, and nothing may be discarded.
    `autores` = {path: {tid, nombre}}."""
    datos = json.dumps({'proyecto': int(pid), 'archivos': rels, 'autores': autores})
    try:
        with tempfile.TemporaryDirectory(prefix='jarvis-') as tmp:
            commit = wip_snapshots.sacar_foto(cwd, f'discarded in Jarvis\n\n{datos}\n', os.path.join(tmp, 'index'))
        if not commit:
            return None
        ident = f"{datetime.now().strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(2)}"
        rc, out, err = G.git(cwd, 'update-ref', ESPACIO + ident, commit)
        if rc != 0:
            raise SinCopia(G.error_git(out, err, 'git update-ref'))
    except (OSError, subprocess.SubprocessError) as e:
        raise SinCopia(f'{type(e).__name__}: {e}') from None
    _podar(cwd)
    return ident


def _todos(cwd: str) -> List[dict]:
    txt = G.git(cwd, 'for-each-ref', '--sort=-refname', '--format=%(refname:lstrip=3)%1f%(committerdate:unix)%1f%(contents:body)%1e', ESPACIO)[1]
    out = []
    for reg in txt.split('\x1e'):
        partes = reg.strip('\n').split('\x1f')
        if len(partes) != 3 or not _ID.match(partes[0]):
            continue
        try:
            d = json.loads(partes[2])
            out.append({'id': partes[0], 'ts': int(partes[1]), 'proyecto': d['proyecto'],
                        'archivos': [str(a) for a in d['archivos']], 'autores': d.get('autores') or {}})
        except (ValueError, KeyError, TypeError):
            continue
    return out


def _podar(cwd: str) -> None:
    limite = datetime.now().timestamp() - DIAS * 86400
    for i, d in enumerate(_todos(cwd)):
        if i >= MAX or d['ts'] < limite:
            G.git(cwd, 'update-ref', '-d', ESPACIO + d['id'])


def ultimo(cwd: str, pid: int) -> Optional[dict]:
    """The last discard of this project that is still undoable."""
    limite = datetime.now().timestamp() - DIAS * 86400
    return next((d for d in _todos(cwd) if d['proyecto'] == int(pid) and d['ts'] >= limite), None)


def buscar(cwd: str, pid: int, ident: str) -> Optional[dict]:
    return next((d for d in _todos(cwd) if d['id'] == ident and d['proyecto'] == int(pid)), None)


def cambiados_despues(cwd: str, d: dict) -> List[str]:
    """Discarded files that somebody changed again since: undoing would step on them."""
    git_estado.invalidar(cwd)
    ahora = {f['path'] for f in git_estado.cambios(cwd)[1]}
    return [a for a in d['archivos'] if a.rstrip('/') in ahora or any(p.startswith(a.rstrip('/') + '/') for p in ahora)]


def restaurar(cwd: str, pid: int, d: dict) -> List[str]:
    """Puts the discarded files back, with their authors → the paths. RuntimeError with
    git's words if it couldn't."""
    ref = ESPACIO + d['id']
    # A path that isn't in the copy (one that had been deleted) would make the whole restore fail.
    _, listado, _ = G.git(cwd, 'ls-tree', '-r', '-z', '--name-only', ref, '--', *d['archivos'])
    estan = [p for p in listado.split('\0') if p]
    volver = [a for a in d['archivos'] if any(p == a.rstrip('/') or p.startswith(a.rstrip('/') + '/') for p in estan)]
    borrar = [a for a in d['archivos'] if a not in volver]
    if volver:
        rc, out, err = G.git(cwd, 'restore', f'--source={ref}', '--worktree', '--', *volver)
        if rc != 0:
            raise RuntimeError(G.error_git(out, err, 'git restore'))
    for a in borrar:                                   # what was discarded was a deletion
        full = os.path.join(cwd, a)
        if os.path.isfile(full) or os.path.islink(full):
            os.remove(full)
    for path, a in d['autores'].items():
        try:
            autoria.registrar(pid, path, int(a['tid']), str(a.get('nombre') or ''))
        except (KeyError, TypeError, ValueError):
            continue
    G.git(cwd, 'update-ref', '-d', ref)
    git_estado.invalidar(cwd)
    return volver + borrar


def soltar(cwd: str, d: dict) -> None:
    """Not offered any more; the copy joins the rolling ones, just in case."""
    ref = ESPACIO + d['id']
    sha = G.sha(cwd, ref)
    if sha:
        G.git(cwd, 'update-ref', 'refs/jarvis/wip/' + d['id'], sha)
        G.git(cwd, 'update-ref', '-d', ref)
