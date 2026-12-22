"""Shared by the Publicar tests: a real repo with a bare local «GitHub» and a fake
`gh` on PATH that records its calls and answers from a JSON file."""
import json
import os
import stat
import subprocess
import sys

GH_FALSO = r'''#!%s
import json, os, sys
base = os.environ['GH_FALSO_DIR']
args = sys.argv[1:]
entrada = sys.stdin.read() if not sys.stdin.isatty() else ''
with open(os.path.join(base, 'llamadas.jsonl'), 'a') as f:
    f.write(json.dumps({'args': args, 'entrada': entrada}) + '\n')
try:
    guion = json.load(open(os.path.join(base, 'guion.json')))
except OSError:
    guion = {}
clave = ' '.join(args[:2])
r = guion.get(clave)
if r is None:
    if clave == 'auth token':
        r = {'out': 'x'}
    elif clave == 'pr create':
        r = {'out': 'https://github.com/acme/tienda/pull/12\n'}
    elif clave == 'pr view':
        r = {'rc': 1, 'err': 'no pull requests found for branch'}
    else:
        r = {}
sys.stdout.write(r.get('out', ''))
sys.stderr.write(r.get('err', ''))
sys.exit(r.get('rc', 0))
''' % sys.executable

URL = 'https://github.com/acme/tienda.git'


def git(cwd, *args, entrada=None):
    return subprocess.run(['git', *args], cwd=cwd, check=True, input=entrada, capture_output=True, text=True).stdout


class Mundo:
    """repo (main, 3 files) · origin bare (named as a github.com URL, redirected
    with insteadOf) · fake gh."""

    def __init__(self, tmp, monkeypatch, con_origin=True, con_gh=True):
        self.tmp, self.mp = str(tmp), monkeypatch
        self.d = os.path.join(self.tmp, 'tienda')
        self.origin = os.path.join(self.tmp, 'origin.git')
        os.makedirs(self.d)
        for k, v in (('GIT_CONFIG_GLOBAL', os.path.join(self.tmp, 'gitconfig')), ('GIT_CONFIG_NOSYSTEM', '1'),
                     ('HOME', self.tmp)):
            monkeypatch.setenv(k, v)
        git(self.d, 'init', '-q', '-b', 'main')
        git(self.d, 'config', '--global', 'user.name', 'Test')
        git(self.d, 'config', '--global', 'user.email', 'test@jarvis.local')
        for rel, txt in (('app.js', 'uno\ndos\ntres\n'), ('index.html', '<h1>hola</h1>\n'), ('viejo.txt', 'chau\n')):
            self.escribir(rel, txt)
        git(self.d, 'add', '.')
        git(self.d, 'commit', '-q', '-m', 'feat: primera versión de la tienda')
        if con_origin:
            git(self.tmp, 'init', '-q', '--bare', '-b', 'main', self.origin)
            git(self.d, 'config', f'url.{self.origin}.insteadOf', URL)
            git(self.d, 'remote', 'add', 'origin', URL)
            git(self.d, 'push', '-q', '-u', 'origin', 'main')
            git(self.d, 'remote', 'set-head', 'origin', 'main')
        self.gh_dir = os.path.join(self.tmp, 'gh')
        os.makedirs(self.gh_dir)
        monkeypatch.setenv('GH_FALSO_DIR', self.gh_dir)
        self._bin = os.path.join(self.tmp, 'bin')
        os.makedirs(self._bin)
        from plotspace.core import github, publicar_flujo as F
        monkeypatch.setattr(github, '_SITIOS', ())
        # Only git/sh are reachable: a real `gh` of this machine never is.
        for prog in ('git', 'sh', 'env', 'cat', 'bash', 'sed', 'grep', 'basename', 'dirname', 'uname'):
            real = next((os.path.join(p, prog) for p in os.environ['PATH'].split(':') if os.path.exists(os.path.join(p, prog))), None)
            if real:
                os.symlink(real, os.path.join(self._bin, prog))
        monkeypatch.setenv('PATH', self._bin)
        if con_gh:
            gh = os.path.join(self._bin, 'gh')
            with open(gh, 'w') as f:
                f.write(GH_FALSO)
            os.chmod(gh, os.stat(gh).st_mode | stat.S_IXUSR)
        monkeypatch.setattr(F, '_ruta_registro', lambda: os.path.join(self.tmp, 'publicar.json'))
        for cache in (github._sesiones, github._infos, F._refs_cache, F._en_pr_cache, F._red, F._trabajos):
            cache.clear()

    # files
    def escribir(self, rel, txt):
        full = os.path.join(self.d, rel)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, 'w', encoding='utf-8', newline='') as f:
            f.write(txt)

    def leer(self, rel):
        with open(os.path.join(self.d, rel), encoding='utf-8', newline='') as f:
            return f.read()

    def foto(self):
        """Everything that must stay byte-identical: index, HEAD, files + mtimes."""
        out = {}
        for raiz, dirs, archivos in os.walk(self.d):
            if '.git' in dirs:
                dirs.remove('.git')
            for a in archivos:
                full = os.path.join(raiz, a)
                st = os.lstat(full)
                with open(full, 'rb') as f:
                    out[os.path.relpath(full, self.d)] = (st.st_mtime_ns, st.st_mode, f.read())
        with open(os.path.join(self.d, '.git', 'index'), 'rb') as f:
            out['index'] = f.read()
        out['HEAD'] = git(self.d, 'rev-parse', 'HEAD') + git(self.d, 'symbolic-ref', 'HEAD')
        return out

    # gh
    def guion(self, **respuestas):
        with open(os.path.join(self.gh_dir, 'guion.json'), 'w') as f:
            json.dump({k.replace('_', ' '): v for k, v in respuestas.items()}, f)

    def llamadas(self, prefijo=''):
        try:
            with open(os.path.join(self.gh_dir, 'llamadas.jsonl')) as f:
                todas = [json.loads(l) for l in f]
        except OSError:
            return []
        return [c for c in todas if ' '.join(c['args']).startswith(prefijo)]

    # git shortcuts
    def git(self, *args, **kw):
        return git(self.d, *args, **kw)

    def en_origin(self, ref, rel=None):
        return git(self.origin, 'show', f'{ref}:{rel}') if rel else git(self.origin, 'rev-parse', ref).strip()

    def commit_en_origin(self, cambios, mensaje='fix: desde otra computadora', rama='main', merge=None):
        """Someone else pushes (or merges `merge`) from another clone."""
        otro = os.path.join(self.tmp, f'otro-{len(os.listdir(self.tmp))}')
        git(self.tmp, 'clone', '-q', '-b', rama, self.origin, otro)
        if merge:
            git(otro, 'merge', '-q', '--no-ff', '-m', f'Merge {merge}', f'origin/{merge}')
        for rel, txt in (cambios or {}).items():
            full = os.path.join(otro, rel)
            if txt is None:
                os.unlink(full)
            else:
                os.makedirs(os.path.dirname(full), exist_ok=True)
                with open(full, 'w') as f:
                    f.write(txt)
        if cambios:
            git(otro, 'add', '-A')
            git(otro, 'commit', '-q', '-m', mensaje)
        git(otro, 'push', '-q', 'origin', rama)
        return git(otro, 'rev-parse', 'HEAD').strip()


def pr_json(numero=12, estado='OPEN', rama='agrega-carrito', checks=(), **mas):
    return json.dumps({'number': numero, 'title': 'feat: agrega carrito', 'url': f'https://github.com/acme/tienda/pull/{numero}',
                       'state': estado, 'isDraft': False, 'mergeable': 'MERGEABLE', 'mergeStateStatus': 'CLEAN',
                       'headRefName': rama, 'headRefOid': 'a' * 40, 'baseRefName': 'main', 'reviewDecision': '',
                       'reviews': [], 'comments': [], 'additions': 3, 'deletions': 1, 'changedFiles': 2,
                       'statusCheckRollup': list(checks), **mas})
