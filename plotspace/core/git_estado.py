"""ONE short-TTL cache of `git status` per repo.

Three pollers asked git the same question with no cache: the «Archivos» tree
(`/files/git-status`, every 4 s while visible), the sidebar's «Revisar cambios»
badge (`/review/conteo`, every 10 s) and Review (`/review` and
`/review/by-agent`, every 12 s while open). On a big repo each run costs
hundreds of ms. Now ONE `git status --porcelain -z` per repo serves them all
for `TTL_S` seconds.

Freshness:
  · the entry is keyed by a cheap fingerprint of `.git/index`, `.git/HEAD` and
    the current branch ref: a commit/add made from a terminal changes it, so
    the next read is fresh even inside the TTL;
  · whoever writes the tree through Jarvis (Review's commit/discard/undo, the
    file editor's save/create/delete) calls `invalidar()` /
    `invalidar_si_escribe()` — the UI re-reads right after and must see it;
  · plain edits by agents show up within the TTL.

The raw output is `-z` (paths verbatim, no C-quoting); `texto_v1()` rebuilds
the classic `XY path` / `XY old -> new` lines for consumers that parse those —
unquoted, so a path with spaces is usable as is.

subprocess.run (sync) on purpose — the project's rule for git; callers run it
in a thread/executor.
"""
import os
import subprocess
import threading
import time

TTL_S = 2.0
GIT_TIMEOUT = 10

_cache: dict = {}          # realpath → (monotonic, firma, rc, raw)
_lock = threading.Lock()
_locks: dict = {}          # realpath → Lock (one git run per repo at a time)

# Subcommands that only READ: running them never invalidates the cache.
_SOLO_LECTURA = frozenset({
    'status', 'diff', 'log', 'show', 'rev-parse', 'rev-list', 'ls-files', 'ls-tree',
    'symbolic-ref', 'blame', 'cat-file', 'merge-base', 'for-each-ref', 'config',
    'branch', 'describe', 'name-rev', 'shortlog', 'grep', 'check-ignore',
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
    try:
        r = subprocess.run(
            ['git', '--no-optional-locks', '-c', 'core.quotepath=false',
             'status', '--porcelain', '-z'],
            cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=GIT_TIMEOUT)
    except (OSError, subprocess.TimeoutExpired):
        return -1, ''
    if r.returncode != 0:
        return r.returncode, ''
    return 0, r.stdout.decode('utf-8', 'replace')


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


def _subcomando(args) -> str:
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
    if _subcomando(args) not in _SOLO_LECTURA:
        invalidar(cwd)


def _hay_cache(cwd: str) -> bool:
    return _clave(cwd) in _cache
