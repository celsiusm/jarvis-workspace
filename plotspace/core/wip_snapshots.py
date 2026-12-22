"""Copies of uncommitted work in a folder that several agents share: somebody else's
`git add -A`, stash or checkout can take it away.

A copy is a commit on an internal ref (`refs/jarvis/wip/<ts>`), built with a TEMPORARY
index: the real one belongs to the agents and is never touched, and no branch moves.
The janitor takes one per project every 30 min; core/descartes.py, before a discard.

    git for-each-ref refs/jarvis/wip            # the copies
    git show <ref>:<path>                       # one file of one of them
"""
import os
import subprocess
from datetime import datetime

KEEP = 12            # about 6 h of copies
TIMEOUT_ADD_S = 300  # `add -A` hashes everything that changed: the expensive step


def _git(repo, *args, env=None, timeout=60, entrada=None):
    e = dict(os.environ)
    if env:
        e.update(env)
    r = subprocess.run(['git', '--no-optional-locks', *args], cwd=repo, env=e, input=entrada,
                       capture_output=True, text=True, timeout=timeout)
    return r.returncode, r.stdout.strip()


# Why the last copy didn't come out. «Nothing to copy» and «it always breaks» have to
# look different: nobody notices a safety net that is not there.
_fallo: dict = {'motivo': ''}


def ultimo_fallo() -> str:
    """Why the last snapshot_wip failed ('' if it was fine)."""
    return _fallo['motivo']


def _fallar(motivo: str):
    _fallo['motivo'] = motivo
    print(f'[wip] copy NOT taken: {motivo}')
    return None


def _limpiar_lock(idx: str):
    """Remove the .lock of OUR temporary index if a run died half way: every later
    attempt would fail on it. Safe without looking at the clock, because nothing else
    uses that file. Never `.git/index.lock`: that one is the agents'."""
    try:
        os.remove(idx + '.lock')
        print('[wip] an orphan lock of a previous run was removed')
    except OSError:
        pass


_JARVIS_IDENT = {'GIT_AUTHOR_NAME': 'Jarvis', 'GIT_AUTHOR_EMAIL': 'jarvis@localhost',
                 'GIT_COMMITTER_NAME': 'Jarvis', 'GIT_COMMITTER_EMAIL': 'jarvis@localhost'}


def _identidad_si_falta(repo: str):
    """An internal ref is nobody's history: without user.name/email it is signed as
    Jarvis instead of failing (with them, git's own identity is used)."""
    rc, _ = _git(repo, 'var', 'GIT_COMMITTER_IDENT')
    return None if rc == 0 else dict(_JARVIS_IDENT)


class SinCopia(Exception):
    """The copy couldn't be made; the message says why."""


def sacar_foto(repo: str, mensaje: str, indice: str = None):
    """The whole working tree, uncommitted work included, as a loose commit → its sha.
    None = there is nothing uncommitted. SinCopia = it failed. `indice`: where to build it;
    two copies at once must not share it, or one comes out empty."""
    rc, sucio = _git(repo, 'status', '--porcelain')
    if rc != 0:
        raise SinCopia(f'git status failed in {repo}')
    if not sucio.strip():
        return None
    # In a linked worktree or a submodule `.git` is a file, and a project that is
    # a folder of a bigger repository has none: ask git where it lives.
    rc, dir_git = _git(repo, 'rev-parse', '--git-dir')
    if rc != 0:
        raise SinCopia(f'no .git for {repo}')
    idx = indice or os.path.join(os.path.abspath(os.path.join(repo, dir_git)), 'jarvis-wip-index')
    env = {'GIT_INDEX_FILE': idx}
    _limpiar_lock(idx)
    try:
        # Seeded from HEAD, with the whole tree on top. Before the first commit it
        # starts empty and the copy has no parent.
        rc, head = _git(repo, 'rev-parse', '--verify', '--quiet', 'HEAD')
        if _git(repo, 'read-tree', 'HEAD' if rc == 0 else '--empty', env=env)[0] != 0:
            raise SinCopia(f'read-tree failed in {repo}')
        if _git(repo, 'add', '-A', env=env, timeout=TIMEOUT_ADD_S)[0] != 0:
            raise SinCopia(f'add -A failed in {repo}')
        rc, tree = _git(repo, 'write-tree', env=env)
        if rc != 0:
            raise SinCopia(f'write-tree failed in {repo}')
        rc, commit = _git(repo, 'commit-tree', tree, *(['-p', head] if head else []), '-F', '-',
                          env=_identidad_si_falta(repo), entrada=mensaje)
        if rc != 0 or not commit:
            raise SinCopia(f'commit-tree failed in {repo}')
        return commit
    finally:
        try:
            os.remove(idx)
        except OSError:
            pass
        _limpiar_lock(idx)


def snapshot_wip(repo: str, keep: int = KEEP):
    """A copy on refs/jarvis/wip/<ts>, keeping the last `keep` → the ref, or None."""
    try:
        commit = sacar_foto(repo, 'wip snapshot (Jarvis)')
        ref = f"refs/jarvis/wip/{datetime.now().strftime('%Y%m%d-%H%M%S')}"
        if commit and _git(repo, 'update-ref', ref, commit)[0] != 0:
            raise SinCopia(f'update-ref failed in {repo}')
    except SinCopia as e:
        return _fallar(str(e))
    except Exception as e:
        return _fallar(f'{type(e).__name__} in {repo}: {e}')
    _fallo['motivo'] = ''
    if not commit:
        return None
    _podar(repo, keep)
    return ref


def _podar(repo: str, keep: int):
    """Only the last `keep` stay (the name, YYYYmmdd-HHMMSS, sorts them)."""
    rc, out = _git(repo, 'for-each-ref', '--format=%(refname)', 'refs/jarvis/wip')
    if rc != 0:
        return
    refs = sorted(l for l in out.splitlines() if l.strip())
    for ref in refs[:-keep] if keep else refs:
        _git(repo, 'update-ref', '-d', ref)


def snapshots_todos() -> dict:
    """The janitor's round: a copy per project with uncommitted work →
    {fotos, fallos, motivos}. The failures count as much as the copies."""
    resumen = {'fotos': 0, 'fallos': 0, 'motivos': []}
    try:
        from plotspace.core.database import get_db
        conn = get_db()
        try:
            rutas = [r['ruta'] for r in conn.execute('SELECT ruta FROM projects').fetchall()]
        finally:
            conn.close()
    except Exception as e:
        resumen['fallos'] += 1
        resumen['motivos'].append(f'could not list the projects: {e}')
        return resumen
    # Two projects can be folders of the same repository: one snapshot covers both.
    from plotspace.core import gitutil
    lugares = [gitutil.ubicar(ruta) for ruta in rutas if ruta and os.path.isdir(ruta)]
    for ruta in dict.fromkeys(l[0] for l in lugares if l):
        try:
            if snapshot_wip(ruta):
                resumen['fotos'] += 1
            elif ultimo_fallo():
                resumen['fallos'] += 1
                resumen['motivos'].append(ultimo_fallo())
        except Exception as e:
            resumen['fallos'] += 1
            resumen['motivos'].append(f'{ruta}: {e}')
    return resumen
