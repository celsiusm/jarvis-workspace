"""git plumbing shared by Review and Publicar (core/publicar.py).

Everything here is synchronous `subprocess.run` with an argument list and a
timeout (the project's rule for git); callers run it in a thread. Three things
matter:

  · paths are always LITERAL (`GIT_LITERAL_PATHSPECS=1`): `app/[id]/page.tsx`
    is a file, not a glob;
  · the output is decoded without newline translation, so a patch taken from a
    CRLF file still applies;
  · what is computed for a commit is built in a TEMPORARY index (`Indice`),
    never in the one every agent of the project shares.

A project can be a folder of a bigger repository. The plumbing here speaks the
language of the repository's root (some git commands do, some don't); whoever
knows the project calls `lugar(cwd)`, works from that root with prefixed paths
and turns them back with `de_proyecto`.
"""
import os
import re
import stat
import subprocess
import uuid
from typing import Dict, Iterable, List, Optional, Tuple

from plotspace.core import git_estado
from plotspace.core.gitutil import entorno_no_interactivo, ubicar
from plotspace.core.idioma_ui import L

TIMEOUT = 15            # local reads
TIMEOUT_COMMIT = 180    # hooks run here (guards, linters, tests)
TIMEOUT_RED = 180       # push / fetch

_VACIO = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'   # the empty tree


# These run the person's hooks: their own `git diff '*.js'` must keep globbing.
_CON_HOOKS = frozenset({'commit', 'push', 'merge', 'checkout'})


def literal(rel: str) -> str:
    """A pathspec for the commands in _CON_HOOKS (see `_entorno`)."""
    return ':(literal)' + rel


def _entorno(extra: Optional[dict] = None, literales: bool = True) -> dict:
    env = entorno_no_interactivo()
    # Messages in English (we classify them) without touching the file encoding.
    todo = env.pop('LC_ALL', None)
    if todo and not env.get('LC_CTYPE'):
        env['LC_CTYPE'] = todo
    env.update(LC_MESSAGES='C', LANGUAGE='en')
    if literales:
        env['GIT_LITERAL_PATHSPECS'] = '1'
    # Jarvis can be started from inside a git hook or an agent's shell.
    for k in ('GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX'):
        env.pop(k, None)
    if extra:
        env.update(extra)
    return env


def git(cwd: str, *args: str, env: Optional[dict] = None, timeout: int = TIMEOUT,
        entrada: Optional[str] = None, red: bool = False) -> Tuple[int, str, str]:
    """(rc, stdout, stderr). `red` = talks to the remote: it runs in its own
    session so ssh has no terminal to ask a passphrase on (it fails instead)."""
    try:
        r = subprocess.run(
            ['git', '--no-optional-locks', '-c', 'core.quotepath=false', *args], cwd=cwd,
            input=None if entrada is None else entrada.encode('utf-8', 'surrogateescape'),
            stdin=subprocess.DEVNULL if entrada is None else None,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            env=_entorno(env, git_estado.subcomando(args) not in _CON_HOOKS),
            timeout=timeout, start_new_session=red)
        return (r.returncode, _texto(r.stdout), _texto(r.stderr))
    except subprocess.TimeoutExpired:
        return -1, '', 'git timeout'
    except (OSError, ValueError) as e:
        return -1, '', str(e)
    finally:
        # The shared status cache must not serve the pre-write answer after this.
        git_estado.invalidar_si_escribe(cwd, args)


def _texto(b) -> str:
    if isinstance(b, str):          # tests patch subprocess.run
        return b
    return (b or b'').decode('utf-8', 'surrogateescape')


def salida(cwd: str, *args: str, **kw) -> str:
    """stdout stripped, '' when git fails."""
    rc, out, _ = git(cwd, *args, **kw)
    return out.strip() if rc == 0 else ''


def limpio(s: str) -> str:
    """Safe for JSON: bytes that were not UTF-8 become «�»."""
    return (s or '').encode('utf-8', 'surrogateescape').decode('utf-8', 'replace')


def es_repo(cwd: str) -> bool:
    """A repository holds this project (its own, or the one it is a folder of)."""
    return ubicar(cwd) is not None


def iniciar(cwd: str) -> Tuple[int, str, str]:
    """`git init`, on `main` unless the person's git says another name."""
    nombre = salida(cwd, 'config', '--get', 'init.defaultBranch') or 'main'
    r = git(cwd, 'init', '-q')
    if r[0] == 0 and not salida(cwd, 'rev-parse', '--verify', '--quiet', 'HEAD'):
        git(cwd, 'symbolic-ref', 'HEAD', f'refs/heads/{nombre}')
    return r


def quitar_repo_de_mas(cwd: str) -> bool:
    """Older versions ran `git init` and made an empty commit in a project that was a folder of
    a bigger repository: from then on git sees that one there, and everything looks new. If it
    holds nothing of the person's it goes to the bin (core/papelera). True if it went."""
    from plotspace.core import gitutil, papelera
    if not os.path.isdir(os.path.join(cwd, '.git')) or os.path.exists(os.path.join(cwd, '.git', 'worktrees')):
        return False
    refs = [r for r in salida(cwd, 'for-each-ref', '--format=%(refname)').split('\n') if not r.startswith('refs/jarvis/')]
    if (len(refs) != 1 or not refs[0].startswith('refs/heads/') or salida(cwd, 'remote')
            or salida(cwd, 'log', '-n', '2', '--format=%ae %P %T %s', 'HEAD') != f'jarvis@local  {_VACIO} init: JARVIS workspace'):
        return False
    padre, nombre = os.path.split(os.path.abspath(cwd))
    if not re.match(r'\d+ tree ', salida(padre, 'ls-tree', 'HEAD', '--', nombre)):
        return False                       # nobody above follows this folder: its repository is the project's
    papelera.tirar(0, cwd, '.git')
    gitutil.olvidar_ubicacion(cwd)
    git_estado.invalidar(cwd)
    print(f'[git] {cwd} is a folder of a bigger repository: the empty one an older Jarvis made inside went to the bin')
    return True


def lugar(cwd: str) -> Tuple[str, str]:
    """(root of the repository, prefix of the project inside it: '' or 'packages/web/')."""
    return ubicar(cwd) or (cwd, '')


def de_proyecto(pre: str, path: str) -> str:
    """A path from the repository's root as the project sees it; what is outside
    the project reads `../api/x.py`. PURE."""
    if not pre or path.startswith(pre):
        return path[len(pre):]
    return os.path.relpath(path, pre.rstrip('/'))


def sha(cwd: str, rev: str) -> str:
    """Commit id of `rev`, '' if it doesn't exist."""
    return salida(cwd, 'rev-parse', '--verify', '--quiet', rev + '^{commit}')


def rama_actual(cwd: str) -> str:
    """'' with a detached HEAD."""
    return salida(cwd, 'branch', '--show-current')


def dir_git(cwd: str) -> str:
    """The COMMON .git folder (in a worktree `.git` is a file): the commit lock
    shared with scripts/commit_propio.py lives there."""
    d = salida(cwd, 'rev-parse', '--git-common-dir')
    return os.path.normpath(os.path.join(cwd, d)) if d else os.path.join(cwd, '.git')


def es_ancestro(cwd: str, viejo: str, nuevo: str) -> bool:
    return bool(viejo and nuevo) and git(cwd, 'merge-base', '--is-ancestor', viejo, nuevo)[0] == 0


def contar(cwd: str, *rango: str) -> int:
    s = salida(cwd, 'rev-list', '--count', *rango)
    return int(s) if s.isdigit() else 0


def operacion_en_curso(cwd: str) -> str:
    """'merge' | 'rebase' | 'cherry-pick' | 'revert' | '' — a half-done operation
    of someone (an agent) that a commit from here would break."""
    d = salida(cwd, 'rev-parse', '--git-dir')
    d = os.path.join(cwd, d) if d else os.path.join(cwd, '.git')
    for archivo, nombre in (('MERGE_HEAD', 'merge'), ('rebase-merge', 'rebase'), ('rebase-apply', 'rebase'),
                            ('CHERRY_PICK_HEAD', 'cherry-pick'), ('REVERT_HEAD', 'revert')):
        if os.path.exists(os.path.join(d, archivo)):
            return nombre
    return ''


# ─── Names that come from the browser ────────────────────────────────────────

def rama_valida(cwd: str, nombre: str) -> bool:
    n = str(nombre or '')
    if not n or len(n) > 120 or n.startswith('-') or n.upper() == 'HEAD':
        return False
    return git(cwd, 'check-ref-format', '--branch', n)[0] == 0


def ruta_segura(base: str, rel: str) -> Optional[str]:
    """The CLEAN relative path when it stays inside the project (lexically and
    through symlinks), else None. A symlink itself is fine; what it points to
    is not followed for its last component."""
    rel = (rel or '').replace('\\', '/').lstrip('/')
    if not rel or '\0' in rel or '\n' in rel:
        return None
    full = os.path.normpath(os.path.join(base, rel))
    base_norm = os.path.normpath(base)
    if full == base_norm or not full.startswith(base_norm + os.sep):
        return None
    padre = os.path.realpath(os.path.dirname(full))
    real_base = os.path.realpath(base)
    if padre != real_base and not padre.startswith(real_base + os.sep):
        return None
    limpia = os.path.relpath(full, base_norm)
    if limpia == '.git' or limpia.startswith('.git/'):
        return None
    return limpia


# ─── Remote and base branch ──────────────────────────────────────────────────

def remoto(cwd: str) -> str:
    """'origin', or the only remote there is, or ''."""
    nombres = [n for n in salida(cwd, 'remote').split('\n') if n]
    if 'origin' in nombres:
        return 'origin'
    return nombres[0] if len(nombres) == 1 else ''


def url_remoto(cwd: str, nombre: str) -> str:
    """The URL as written in the config (insteadOf not applied)."""
    return salida(cwd, 'config', '--get', f'remote.{nombre}.url') if nombre else ''


def rama_base(cwd: str, nombre_remoto: Optional[str] = None) -> str:
    """The branch everything is merged into: the remote's default, else
    main/master if they exist, else (no remote, one trunk) the current one."""
    rem = remoto(cwd) if nombre_remoto is None else nombre_remoto
    if rem:
        r = salida(cwd, 'symbolic-ref', '--quiet', '--short', f'refs/remotes/{rem}/HEAD')
        if r:
            return r.split('/', 1)[-1]
    for cand in ('main', 'master'):
        for ref in ([f'refs/remotes/{rem}/{cand}'] if rem else []) + [f'refs/heads/{cand}']:
            if git(cwd, 'rev-parse', '--verify', '--quiet', ref)[0] == 0:
                return cand
    return '' if rem else rama_actual(cwd)


# ─── Errors a person can act on ──────────────────────────────────────────────

_SIN_IDENTIDAD = re.compile(r'Author identity unknown|Please tell me who you are|empty ident|'
                            r'unable to auto-detect email address', re.I)


def error_git(out: str, err: str, defecto: str = 'git') -> str:
    return limpio((err.strip() + '\n' + out.strip()).strip()) or defecto


def sin_identidad(texto: str) -> bool:
    return bool(_SIN_IDENTIDAD.search(texto or ''))


def texto_sin_identidad() -> str:
    return L('Git todavía no sabe quién sos: cada versión guardada lleva un nombre y un email.',
             "Git doesn't know who you are yet: every saved version carries a name and an email.")


# ─── Content of files (disk vs commits) ──────────────────────────────────────

_blobs: dict = {}      # (cwd, rel) → (fingerprint, (mode, sha))
_BLOBS_MAX = 20000


def _tandas(xs: List[str], n: int = 400) -> Iterable[List[str]]:
    for i in range(0, len(xs), n):
        yield xs[i:i + n]


def _hash_symlink(cwd: str, full: str) -> str:
    return salida(cwd, 'hash-object', '--stdin', entrada=os.readlink(full))


def blobs_disco(cwd: str, rels: Iterable[str]) -> Dict[str, Optional[tuple]]:
    """{path: (mode, blob id)} of what is on DISK right now (clean filters
    applied, like `git add` would); None = there is no such file. Cached by
    mtime+size, so asking again for unchanged files forks nothing."""
    out: dict = {}
    falta: list = []
    fmode = None
    for rel in dict.fromkeys(rels):
        full = os.path.join(cwd, rel)
        try:
            st = os.lstat(full)
        except OSError:
            out[rel] = None
            continue
        if stat.S_ISDIR(st.st_mode):
            out[rel] = ('040000', '')
            continue
        firma = (st.st_mtime_ns, st.st_size, st.st_mode, st.st_ino)
        hit = _blobs.get((cwd, rel))
        if hit and hit[0] == firma:
            out[rel] = hit[1]
            continue
        if stat.S_ISLNK(st.st_mode):
            out[rel] = ('120000', _hash_symlink(cwd, full))
            _blobs[(cwd, rel)] = (firma, out[rel])
            continue
        if fmode is None:
            fmode = salida(cwd, 'config', '--get', 'core.filemode').lower() != 'false'
        falta.append((rel, firma, '100755' if (fmode and st.st_mode & 0o100) else '100644'))
    if len(_blobs) > _BLOBS_MAX:
        _blobs.clear()
    for tanda in _tandas(falta):
        simples = [t for t in tanda if not t[0].startswith('"')]
        rc, salio, _ = git(cwd, 'hash-object', '--stdin-paths', timeout=60,
                           entrada=''.join(t[0] + '\n' for t in simples))
        ids = salio.split('\n')[:-1] if rc == 0 else []
        if len(ids) != len(simples):       # one unreadable file: ask one by one
            ids = [salida(cwd, 'hash-object', '--', t[0]) for t in simples]
        pares = list(zip(simples, ids)) + [(t, salida(cwd, 'hash-object', '--', t[0]))
                                           for t in tanda if t[0].startswith('"')]
        for (rel, firma, modo), oid in pares:
            out[rel] = (modo, oid)
            if oid:
                _blobs[(cwd, rel)] = (firma, out[rel])
    return out


def entradas_arbol(cwd: str, rev: str, rels: Iterable[str]) -> Dict[str, tuple]:
    """{path: (mode, blob id)} of those paths in a commit (absent = not there)."""
    out: dict = {}
    for tanda in _tandas(list(dict.fromkeys(rels))):
        _, txt, _ = git(cwd, 'ls-tree', '-r', '-z', rev, '--', *tanda, timeout=60)
        for reg in txt.split('\0'):
            meta, _, path = reg.partition('\t')
            partes = meta.split()
            if len(partes) == 3 and path:
                out[path] = (partes[0], partes[2])
    return out


def cambiados_entre(cwd: str, a: str, b: str) -> Dict[str, tuple]:
    """{path: (status A/M/D/T, mode in b, blob in b)} from commit/tree a to b."""
    _, txt, _ = git(cwd, 'diff-tree', '-r', '-z', '--raw', '--no-renames', '--no-commit-id', a, b, timeout=60)
    regs = txt.split('\0')
    out = {}
    for meta, path in zip(regs[::2], regs[1::2]):
        p = meta.lstrip(':').split()
        if len(p) == 5 and path:
            out[path] = (p[4][0], p[1], p[3])
    return out


# ─── A temporary index ───────────────────────────────────────────────────────

class Indice:
    """A private index file: read a tree into it, change entries, write the
    result as a tree. The project's own index and files are never touched."""

    def __init__(self, cwd: str, desde: str = ''):
        self.cwd = cwd
        self.ruta = os.path.join(dir_git(cwd), f'jarvis-publicar-{uuid.uuid4().hex[:12]}.index')
        self.env = {'GIT_INDEX_FILE': self.ruta}
        self.desde = desde

    def __enter__(self):
        if self.desde:
            self._ok('read-tree', self.desde)
        return self

    def __exit__(self, *_):
        for f in (self.ruta, self.ruta + '.lock'):
            try:
                os.unlink(f)
            except OSError:
                pass

    def git(self, *args, **kw):
        return git(self.cwd, *args, env=self.env, timeout=kw.pop('timeout', 60), **kw)

    def _ok(self, *args, **kw):
        rc, out, err = self.git(*args, **kw)
        if rc != 0:
            raise RuntimeError(error_git(out, err, f'git {args[0]}'))
        return out

    def poner_del_disco(self, rels: List[str]) -> None:
        """The files as they are on disk; one that is gone is removed."""
        if rels:
            self._ok('update-index', '--add', '--remove', '--replace', '-z', '--stdin',
                     entrada=''.join(r + '\0' for r in rels))

    def poner(self, entradas: Dict[str, Optional[tuple]]) -> None:
        """{path: (mode, blob)} → those entries; None removes the path."""
        if not entradas:
            return
        lineas = []
        for path, e in entradas.items():
            lineas.append(f'0 {"0" * 40}\t{path}\0' if e is None else f'{e[0]} {e[1]}\t{path}\0')
        self._ok('update-index', '-z', '--index-info', entrada=''.join(lineas))

    def arbol(self) -> str:
        return self._ok('write-tree').strip()

    def fusionar(self, base: str, nuestro: str, suyo: str) -> List[str]:
        """Three-way merge of three commits INTO this index (contents too, with
        `git merge-file`). Returns the paths that conflict; those keep `nuestro`."""
        self._ok('read-tree', '-i', '-m', '--aggressive', base or _VACIO, nuestro, suyo)
        etapas: dict = {}
        for reg in self._ok('ls-files', '-u', '-z').split('\0'):
            meta, _, path = reg.partition('\t')
            p = meta.split()
            if len(p) == 3 and path:
                etapas.setdefault(path, {})[p[2]] = (p[0], p[1])
        conflictos, resueltas = [], {}
        for path, e in etapas.items():
            mezcla = self._mezclar_blobs(e) if len(e) == 3 else None
            if mezcla is None:
                conflictos.append(path)
                mezcla = e.get('2')
            resueltas[path] = mezcla
        # Clear the stages first: an entry at stage 0 can't sit next to them.
        self.poner({p: None for p in resueltas})
        self.poner({p: e for p, e in resueltas.items() if e is not None})
        return sorted(conflictos)

    def _mezclar_blobs(self, e: dict) -> Optional[tuple]:
        import tempfile
        if any(e[k][0] not in ('100644', '100755') for k in '123'):
            return None
        with tempfile.TemporaryDirectory(prefix='jarvis-merge-') as d:
            rutas = []
            for k in '213':
                ruta = os.path.join(d, k)
                with open(ruta, 'wb') as f:
                    r = subprocess.run(['git', 'cat-file', 'blob', e[k][1]], cwd=self.cwd,
                                       stdout=f, stderr=subprocess.DEVNULL, timeout=TIMEOUT)
                if r.returncode != 0:
                    return None
                rutas.append(ruta)
            if git(self.cwd, 'merge-file', '-q', *rutas)[0] != 0:
                return None
            oid = salida(self.cwd, 'hash-object', '-w', '--no-filters', '--', rutas[0])
        modo = e['3'][0] if e['3'][0] != e['1'][0] else e['2'][0]
        return (modo, oid) if oid else None


def crear_commit(cwd: str, arbol: str, padres: List[str], mensaje: str) -> str:
    """commit-tree, signed when the person's git signs. Raises RuntimeError with
    git's words when it can't (no identity, no key)."""
    args = ['commit-tree']
    if salida(cwd, 'config', '--type=bool', '--get', 'commit.gpgsign') == 'true':
        args.append('-S')
    args.append(arbol)
    for p in padres:
        args += ['-p', p]
    rc, out, err = git(cwd, *args, '-F', '-', entrada=mensaje.strip() + '\n', timeout=60)
    if rc != 0 or not out.strip():
        raise RuntimeError(error_git(out, err, 'git commit-tree'))
    return out.strip()


def arbol_de(cwd: str, rev: str) -> str:
    return salida(cwd, 'rev-parse', '--verify', '--quiet', rev + '^{tree}')
