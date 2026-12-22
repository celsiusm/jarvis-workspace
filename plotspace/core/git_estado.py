"""ONE short-TTL cache of `git status` per repo.

Several pollers ask git the same question: the «Archivos» tree
(`/files/git-status`, every 4 s while visible) and the top bar + «Cambios»
(`/publicar/estado`, every 10 s).
On a big repo each run costs hundreds of ms. ONE `git status --porcelain -z`
per repo serves them all for `TTL_S` seconds.

`cambios()` is the same answer as a list of FILES (a new folder is one row for
git): the number in the bar, the list in «Cambios» and what the Publicar dialog
offers all come from it, so they always agree.

Freshness:
  · the entry is keyed by a cheap fingerprint of `.git/index`, `.git/HEAD` and
    the current branch ref: a commit/add made from a terminal changes it, so
    the next read is fresh even inside the TTL;
  · whoever writes the tree through Jarvis (Review's commit/discard/undo, the
    file editor's save/create/delete) calls `invalidar()` /
    `invalidar_si_escribe()` — the UI re-reads right after and must see it;
  · plain edits by agents show up within the TTL.

Paths are relative to the folder asked about. A project that is a folder of a
bigger repository sees only what is under it (core/gitutil.ubicar).

The raw output is `-z` (paths verbatim, no C-quoting); `texto_v1()` rebuilds
the classic `XY path` / `XY old -> new` lines for consumers that parse those —
unquoted, so a path with spaces is usable as is.

subprocess.run (sync) on purpose — the project's rule for git; callers run it
in a thread/executor.
"""
import hashlib
import os
import subprocess
import threading
import time

from plotspace.core import gitutil, politica_commit

TTL_S = 2.0
GIT_TIMEOUT = 10

_cache: dict = {}          # realpath → (monotonic, firma, rc, raw)
_lock = threading.Lock()
_locks: dict = {}          # realpath → Lock (one git run per repo at a time)

# Subcommands that only READ: running them never invalidates the cache.
_SOLO_LECTURA = frozenset({
    'status', 'diff', 'log', 'show', 'rev-parse', 'rev-list', 'ls-files', 'ls-tree',
    'symbolic-ref', 'blame', 'cat-file', 'merge-base', 'for-each-ref', 'config',
    'branch', 'describe', 'name-rev', 'shortlog', 'grep', 'check-ignore', 'check-ref-format',
    'hash-object', 'diff-tree', 'write-tree', 'commit-tree', 'merge-file', 'remote', 'var',
})


def _clave(cwd: str) -> str:
    return os.path.realpath(cwd or '.')


def _stat(ruta: str):
    try:
        st = os.stat(ruta)
        return (st.st_mtime_ns, st.st_size)
    except OSError:
        return None


def _firma(cwd: str):
    """(index, HEAD, branch ref, packed-refs) stats — changes on any commit,
    add, reset or checkout. A `.git` FILE (worktree/submodule) → None: the
    TTL and the explicit invalidation still apply."""
    git_dir = os.path.join(cwd, '.git')
    if not os.path.isdir(git_dir):
        return None
    head = os.path.join(git_dir, 'HEAD')
    rama = None
    try:
        with open(head, encoding='utf-8') as f:
            linea = f.read().strip()
        if linea.startswith('ref: '):
            rama = _stat(os.path.join(git_dir, *linea[5:].split('/')))
    except OSError:
        pass
    return (_stat(os.path.join(git_dir, 'index')), _stat(head), rama,
            _stat(os.path.join(git_dir, 'packed-refs')))


def _correr_status(cwd: str):
    """(rc, raw) of `git status --porcelain -z`. rc -1 on timeout / no git."""
    lugar = gitutil.ubicar(cwd)
    pre = lugar[1] if lugar else ''
    rc, raw = _status(cwd, ['.'] if pre else [])
    if rc != 0 or not pre:
        return rc, raw
    if any(xy == '??' and pre.startswith(p) for xy, p, _ in entradas(raw)):
        # The whole project is new to that repository: one row, its own folder.
        try:
            dentro = os.listdir(cwd)
        except OSError:
            dentro = []
        rc, raw = _status(cwd, dentro) if dentro else (0, '')
    return rc, sin_prefijo(raw, pre)


def _status(cwd: str, rutas: list):
    try:
        r = subprocess.run(
            ['git', '--no-optional-locks', '-c', 'core.quotepath=false',
             'status', '--porcelain', '-z', *(['--', *rutas] if rutas else [])],
            cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=GIT_TIMEOUT,
            **({'env': dict(os.environ, GIT_LITERAL_PATHSPECS='1')} if rutas else {}))
    except (OSError, subprocess.TimeoutExpired):
        return -1, ''
    if r.returncode != 0:
        return r.returncode, ''
    return 0, r.stdout.decode('utf-8', 'replace')


def sin_prefijo(raw: str, pre: str) -> str:
    """`status -z` with its paths (always from the repository's root) made relative
    to the folder `pre`; what is outside is left out. PURE."""
    out = []
    for xy, path, origen in entradas(raw):
        if not path.startswith(pre):
            continue
        if origen is not None and not origen.startswith(pre):
            xy, origen = 'A ', None                    # it came from outside the project
        out.append(f'{xy} {path[len(pre):]}\0' + (f'{origen[len(pre):]}\0' if origen else ''))
    return ''.join(out)


def status_z(cwd: str):
    """(rc, raw -z output) — cached per repo for TTL_S, or fresh when the
    repo's fingerprint moved or someone invalidated it."""
    k = _clave(cwd)
    firma = _firma(k)
    ahora = time.monotonic()
    hit = _cache.get(k)
    if hit and ahora - hit[0] < TTL_S and hit[1] == firma:
        return hit[2], hit[3]
    with _lock:
        lk = _locks.setdefault(k, threading.Lock())
    with lk:   # anti-stampede: the second caller waits and reuses the result
        hit = _cache.get(k)
        if hit and time.monotonic() - hit[0] < TTL_S and hit[1] == _firma(k):
            return hit[2], hit[3]
        rc, raw = _correr_status(cwd)
        _cache[k] = (time.monotonic(), _firma(k), rc, raw)
        return rc, raw


def entradas(raw: str) -> list:
    """[(xy, path, origen|None)] from `status --porcelain -z`. A rename/copy
    takes TWO records (new path, then the origin). PURE."""
    out = []
    regs = (raw or '').split('\0')
    i = 0
    while i < len(regs):
        rec = regs[i]
        i += 1
        if len(rec) < 4:
            continue
        xy, path = rec[:2], rec[3:]
        origen = None
        if 'R' in xy or 'C' in xy:
            origen = regs[i] if i < len(regs) else None
            i += 1
        out.append((xy, path, origen))
    return out


def texto_v1(raw: str) -> str:
    """The classic porcelain v1 text (`XY path`, renames as `XY old -> new`),
    one line per entry, WITHOUT C-quoting. PURE."""
    lineas = []
    for xy, path, origen in entradas(raw):
        lineas.append(f'{xy} {origen} -> {path}' if origen else f'{xy} {path}')
    return ''.join(l + '\n' for l in lineas)


def porcelain_v1(cwd: str):
    """(rc, text) — the cached status as porcelain v1 lines."""
    rc, raw = status_z(cwd)
    return rc, (texto_v1(raw) if rc == 0 else '')


def invalidar(cwd: str = None) -> None:
    """Drop the cached status of `cwd` (or of every repo)."""
    if cwd is None:
        _cache.clear()
    else:
        _cache.pop(_clave(cwd), None)


def subcomando(args) -> str:
    """The git subcommand in `args`, skipping global options (`-c k=v`, `-C dir`)."""
    it = iter(args or ())
    for a in it:
        if a in ('-c', '-C', '--git-dir', '--work-tree'):
            next(it, None)
            continue
        if a.startswith('-'):
            continue
        return a
    return ''


def invalidar_si_escribe(cwd: str, args) -> None:
    """After running `git <args>` in `cwd`: drop the cache unless it was a
    read-only subcommand (status, diff, log…)."""
    if subcomando(args) not in _SOLO_LECTURA:
        invalidar(cwd)


def _hay_cache(cwd: str) -> bool:
    return _clave(cwd) in _cache


# ─── The changed files, one by one ───────────────────────────────────────────

MAX_POR_CARPETA = 200      # a new folder with more files than this stays one row
_cambios: dict = {}        # realpath → (raw status, monotonic, list)


def _nuevos_de(cwd: str, carpetas: list) -> dict:
    """{folder: [its untracked files]} with ONE git run (respects .gitignore)."""
    out = {c: [] for c in carpetas}
    if not carpetas:
        return out
    env = dict(os.environ, GIT_LITERAL_PATHSPECS='1')
    try:
        r = subprocess.run(
            ['git', '--no-optional-locks', '-c', 'core.quotepath=false', 'ls-files',
             '--others', '--exclude-standard', '-z', '--', *carpetas],
            cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env, timeout=GIT_TIMEOUT)
    except (OSError, subprocess.TimeoutExpired):
        return out
    for path in r.stdout.decode('utf-8', 'replace').split('\0'):
        for c in carpetas:
            if path.startswith(c):
                out[c].append(path)
                break
    return out


def cambios(cwd: str):
    """(rc, [{path, estado, nuevo, clase, origen?, n?}]) — working tree vs HEAD.

    `estado`: M modified · A new · D deleted · R renamed · U conflict.
    `nuevo` = untracked. `clase` = politica_commit's (real/artefacto/scratch).
    A new folder becomes its files, except tool output (`dist/`, `node_modules/`)
    and huge folders: those stay one row with `n` = files inside. A folder that
    is another git repo is left out: it can't be published from here."""
    rc, raw = status_z(cwd)
    if rc != 0:
        return rc, []
    k = _clave(cwd)
    hit = _cambios.get(k)
    if hit and hit[0] == raw and time.monotonic() - hit[1] < TTL_S:
        return 0, hit[2]
    filas = []
    for xy, path, origen in entradas(raw):
        if xy == '??':
            filas.append({'path': path, 'estado': 'A', 'nuevo': True})
        elif xy == 'AD':
            continue                                  # added, then deleted: nothing left
        elif 'U' in xy or xy in ('AA', 'DD'):
            filas.append({'path': path, 'estado': 'U', 'nuevo': False})
        elif 'D' in xy and not os.path.lexists(os.path.join(cwd, path)):
            filas.append({'path': path, 'estado': 'D', 'nuevo': False})
        elif 'R' in xy and origen:
            filas.append({'path': path, 'estado': 'R', 'nuevo': False, 'origen': origen})
        else:
            filas.append({'path': path, 'estado': 'A' if 'A' in xy else 'M', 'nuevo': False})
    for f in filas:
        f['clase'] = politica_commit.clasificar(f['path'])
    carpetas = [f['path'] for f in filas if f['path'].endswith('/') and f['clase'] == politica_commit.REAL]
    dentro = _nuevos_de(cwd, carpetas)
    out = []
    for f in filas:
        if f['path'] not in dentro:
            out.append(f)
            continue
        suyos = [p for p in dentro[f['path']] if not p.endswith('/')]
        if len(suyos) > MAX_POR_CARPETA:
            out.append(dict(f, n=len(suyos)))
        else:
            out.extend({'path': p, 'estado': 'A', 'nuevo': True, 'clase': politica_commit.clasificar(p)}
                       for p in suyos)
    _cambios[k] = (raw, time.monotonic(), out)
    return 0, out


def huella(cwd: str, filas: list) -> str:
    """Changes when any changed file changes again (mtime + size, no reads)."""
    h = hashlib.sha1()
    for f in filas:
        h.update(f"{f['estado']}{f['path']}{_stat(os.path.join(cwd, f['path']))}\n".encode('utf-8', 'replace'))
    return h.hexdigest()[:16]
