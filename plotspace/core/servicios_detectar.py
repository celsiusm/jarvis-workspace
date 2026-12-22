"""What can this project run? — the commands behind «Ejecutar» (pure, disk only).

Reads the files that already say it (package.json scripts, manage.py, a FastAPI
or Flask app, Makefile, docker compose, Procfile, Cargo.toml, go.mod, a plain
index.html) in the project root and in its immediate subfolders (monorepos),
bounded and cached by mtime. The most likely «run the app» comes first.

Only things that RUN are offered: tests, builds and linters are one-shot jobs
for a terminal, not services. «Otro comando…» covers the rest.
"""
import json
import os
import re
import shlex
import socket
import time
from typing import Optional

MAX_CARPETAS = 40        # folders looked at per project
MAX_COMANDOS = 12        # rows offered
TTL_S = 4.0              # the popover asks again while it is open
_TOPE_LECTURA = 256 * 1024

_IGNORAR = {'node_modules', 'bower_components', 'dist', 'build', 'out', 'target', 'vendor', 'venv',
            'env', '__pycache__', 'coverage', 'tmp', 'logs', 'docs', 'test', 'tests', 'data'}
_CONTENEDORES = ('apps', 'packages', 'services')     # monorepos keep their apps one level down

# ─── package.json ────────────────────────────────────────────────────────────

_LOCKS = (('pnpm-lock.yaml', 'pnpm'), ('yarn.lock', 'yarn'), ('bun.lockb', 'bun'), ('bun.lock', 'bun'),
          ('package-lock.json', 'npm'), ('npm-shrinkwrap.json', 'npm'))
_CORRE = {'dev', 'develop', 'start', 'serve', 'server', 'preview', 'watch', 'storybook', 'web', 'api',
          'client', 'app', 'worker', 'backend', 'frontend', 'electron', 'tauri', 'expo'}
_NO_CORRE = {'test', 'tests', 'e2e', 'build', 'lint', 'format', 'fmt', 'typecheck', 'types', 'check', 'clean',
             'prepare', 'install', 'postinstall', 'preinstall', 'release', 'publish', 'deploy', 'eject', 'ci',
             'coverage', 'generate', 'gen', 'codegen', 'migrate', 'migration', 'seed', 'db', 'studio', 'stop',
             'kill', 'husky', 'fix', 'setup', 'upgrade', 'analyze'}
_PESO_SCRIPT = {'dev': 100, 'develop': 98, 'start:dev': 97, 'dev:web': 92, 'start': 90, 'serve': 86,
                'server': 70, 'web': 68, 'app': 66, 'client': 64, 'frontend': 64, 'backend': 60, 'api': 60,
                'preview': 40, 'watch': 34, 'storybook': 30}


def _leer(ruta: str) -> str:
    try:
        with open(ruta, encoding='utf-8', errors='replace') as f:
            return f.read(_TOPE_LECTURA)
    except OSError:
        return ''


def gestor_paquetes(nombres: set, nombres_raiz: set, pkg: Optional[dict] = None) -> str:
    """npm | pnpm | yarn | bun, by the lockfile of the folder, else the root's,
    else package.json's `packageManager`. PURE."""
    for archivos in (nombres, nombres_raiz):
        for lock, gestor in _LOCKS:
            if lock in archivos:
                return gestor
    declarado = str((pkg or {}).get('packageManager') or '').split('@', 1)[0].strip().lower()
    return declarado if declarado in ('npm', 'pnpm', 'yarn', 'bun') else 'npm'


def comando_script(gestor: str, script: str) -> str:
    """`npm run dev`, `pnpm dev`, `npm start`… PURE."""
    s = shlex.quote(script)
    if gestor == 'npm':
        return 'npm start' if script == 'start' else f'npm run {s}'
    if gestor == 'bun':
        return f'bun run {s}'
    return f'{gestor} {s}'


def script_corre(nombre: str) -> bool:
    """Is this script something that stays running (not a one-shot job)? PURE."""
    partes = [p for p in re.split(r'[:\-_./\s]+', (nombre or '').lower()) if p]
    if not partes or partes[0] in ('pre', 'post') or any(p in _NO_CORRE for p in partes):
        return False
    return any(p in _CORRE for p in partes)


def _de_package(texto: str, nombres: set, nombres_raiz: set) -> list:
    try:
        pkg = json.loads(texto)
    except ValueError:
        return []
    if not isinstance(pkg, dict) or not isinstance(pkg.get('scripts'), dict):
        return []
    gestor = gestor_paquetes(nombres, nombres_raiz, pkg)
    # First run of a cloned project: without node_modules every script fails with
    # «vite: not found», so the command shown (and run) installs first.
    hay_deps = bool(pkg.get('dependencies') or pkg.get('devDependencies'))
    instalado = not hay_deps or any('node_modules' in n or '.pnp.cjs' in n for n in (nombres, nombres_raiz))
    previo = '' if instalado else f'{gestor} install && '
    out = []
    for script, cuerpo in pkg['scripts'].items():
        if not isinstance(cuerpo, str) or not script_corre(script):
            continue
        clave = 'dev' if script in ('dev', 'develop', 'start:dev') else 'start' if script in ('start', 'serve') else ''
        out.append({'comando': previo + comando_script(gestor, script), 'clave': clave, 'nombre': script,
                    'origen': 'package.json', 'peso': _PESO_SCRIPT.get(script, 50)})
    return out


# ─── Python ──────────────────────────────────────────────────────────────────

_ASGI_RE = re.compile(r'^(\w+)\s*(?::[^=\n]+)?=\s*(?:\w+\.)?(FastAPI|Starlette|Quart|Litestar)\(', re.M)
_FLASK_RE = re.compile(r'^(\w+)\s*(?::[^=\n]+)?=\s*(?:\w+\.)?Flask\(', re.M)
_STREAMLIT_RE = re.compile(r'^\s*(?:import streamlit|from streamlit)', re.M)
_PY_ENTRADAS = ('main.py', 'app.py', 'server.py', 'api.py', 'asgi.py', 'wsgi.py', 'streamlit_app.py',
                'app/main.py', 'src/main.py', 'src/app.py')      # packages: run from the folder above


def interprete(nombres: set, existe, arriba: str = '') -> str:
    """How to call python here: the folder's own venv, the project's (`arriba` =
    the way up to it), uv/poetry, else python3. `existe(rel)` tells whether a
    relative path exists. PURE."""
    for base in ('', arriba) if arriba else ('',):
        for venv in ('.venv', 'venv'):
            if existe(f'{base}{venv}/bin/python'):
                return f'{base}{venv}/bin/python'
    if 'uv.lock' in nombres:
        return 'uv run python'
    if 'poetry.lock' in nombres:
        return 'poetry run python'
    return 'python3'


def _de_python(carpeta: str, nombres: set, arriba: str = '') -> list:
    py = interprete(nombres, lambda rel: os.path.exists(os.path.join(carpeta, rel)), arriba)
    if 'manage.py' in nombres:
        return [{'comando': f'{py} manage.py runserver', 'clave': 'django', 'nombre': 'Django',
                 'origen': 'manage.py', 'peso': 88}]
    for rel in _PY_ENTRADAS:
        cabeza, _, _ = rel.partition('/')
        if cabeza not in nombres:
            continue
        texto = _leer(os.path.join(carpeta, rel))
        if not texto:
            continue
        modulo = rel[:-3].replace('/', '.')
        m = _ASGI_RE.search(texto)
        if m:
            return [{'comando': f'{py} -m uvicorn {modulo}:{m.group(1)} --reload', 'clave': 'asgi',
                     'nombre': m.group(2), 'origen': rel, 'peso': 87}]
        m = _FLASK_RE.search(texto)
        if m:
            return [{'comando': f'{py} -m flask --app {modulo} run --debug', 'clave': 'flask',
                     'nombre': 'Flask', 'origen': rel, 'peso': 86}]
        if _STREAMLIT_RE.search(texto):
            return [{'comando': f'{py} -m streamlit run {rel}', 'clave': 'streamlit',
                     'nombre': 'Streamlit', 'origen': rel, 'peso': 85}]
    return []


# ─── Everything else ─────────────────────────────────────────────────────────

_MAKE_RE = re.compile(r'^([A-Za-z0-9][\w.-]*)\s*:(?!=)', re.M)
_MAKE_PESO = {'dev': 80, 'run': 79, 'start': 78, 'serve': 77, 'up': 62, 'server': 60, 'watch': 34}
_PROC_RE = re.compile(r'^([A-Za-z0-9_-]+)\s*:\s*(\S.*)$', re.M)
_COMPOSE = ('compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml')


def _de_makefile(texto: str) -> list:
    vistos, out = set(), []
    for m in _MAKE_RE.finditer(texto):
        t = m.group(1)
        if t in _MAKE_PESO and t not in vistos:
            vistos.add(t)
            out.append({'comando': f'make {t}', 'clave': '', 'nombre': f'make {t}',
                        'origen': 'Makefile', 'peso': _MAKE_PESO[t]})
    return out


def _de_procfile(texto: str, origen: str) -> list:
    out = []
    for m in _PROC_RE.finditer(texto):
        nombre, cmd = m.group(1), m.group(2).strip()
        if nombre == 'release':
            continue
        if '$PORT' in cmd or '${PORT' in cmd:
            cmd = f'export PORT=5000 && {cmd}'      # Heroku gives it; here nobody does
        out.append({'comando': cmd, 'clave': '', 'nombre': nombre, 'origen': origen,
                    'peso': (84 if nombre == 'web' else 56) + (4 if origen.endswith('.dev') else 0)})
    return out


def _de_go(carpeta: str, nombres: set) -> list:
    if 'main.go' in nombres:
        return [{'comando': 'go run .', 'clave': 'go', 'nombre': 'Go', 'origen': 'go.mod', 'peso': 65}]
    out = []
    try:
        for d in sorted(os.listdir(os.path.join(carpeta, 'cmd')))[:4]:
            if os.path.isfile(os.path.join(carpeta, 'cmd', d, 'main.go')):
                out.append({'comando': f'go run ./cmd/{shlex.quote(d)}', 'clave': '', 'nombre': d,
                            'origen': 'go.mod', 'peso': 63})
    except OSError:
        pass
    return out


def comandos_de_carpeta(carpeta: str, nombres: set, nombres_raiz: set, arriba: str = '') -> list:
    """Everything ONE folder can run: [{comando, clave, nombre, origen, peso}]."""
    out = []
    if 'package.json' in nombres:
        out += _de_package(_leer(os.path.join(carpeta, 'package.json')), nombres, nombres_raiz)
    out += _de_python(carpeta, nombres, arriba)
    for mk in ('Makefile', 'makefile', 'GNUmakefile'):
        if mk in nombres:
            out += _de_makefile(_leer(os.path.join(carpeta, mk)))
            break
    for pf in ('Procfile.dev', 'Procfile'):
        if pf in nombres:
            out += _de_procfile(_leer(os.path.join(carpeta, pf)), pf)
            break
    if any(c in nombres for c in _COMPOSE):
        out.append({'comando': 'docker compose up', 'clave': 'compose', 'nombre': 'Docker Compose',
                    'origen': next(c for c in _COMPOSE if c in nombres), 'peso': 72})
    if 'Cargo.toml' in nombres and os.path.isfile(os.path.join(carpeta, 'src', 'main.rs')):
        out.append({'comando': 'cargo run', 'clave': 'cargo', 'nombre': 'Cargo', 'origen': 'Cargo.toml', 'peso': 65})
    if 'go.mod' in nombres:
        out += _de_go(carpeta, nombres)
    if 'index.html' in nombres and not out:
        out.append({'comando': '', 'clave': 'estatica', 'nombre': 'index.html', 'origen': 'index.html', 'peso': 50})
    return out


def _listar(carpeta: str) -> Optional[tuple]:
    """(names, mtime_ns) of a folder, None when it can't be read."""
    try:
        return set(os.listdir(carpeta)), os.stat(carpeta).st_mtime_ns
    except OSError:
        return None


def _subcarpetas(raiz: str, nombres: set) -> list:
    out = []
    for n in sorted(nombres):
        if n.startswith('.') or n.lower() in _IGNORAR or not os.path.isdir(os.path.join(raiz, n)):
            continue
        if n in _CONTENEDORES:
            dentro = _listar(os.path.join(raiz, n))
            out += [f'{n}/{x}' for x in sorted(dentro[0] if dentro else ())
                    if not x.startswith('.') and x not in _IGNORAR and os.path.isdir(os.path.join(raiz, n, x))]
        else:
            out.append(n)
    return out[:MAX_CARPETAS]


_MARCAS = ('package.json', 'manage.py', 'Makefile', 'makefile', 'GNUmakefile', 'Procfile', 'Procfile.dev',
           'Cargo.toml', 'go.mod', 'index.html', *_COMPOSE,
           *(e for e in _PY_ENTRADAS if '/' not in e))
_cache: dict = {}          # root → (signature, [commands], monotonic)


def _firma(raiz: str, carpetas: dict) -> tuple:
    """Changes when a folder gains/loses files or a file we read is edited."""
    out = []
    for rel, (nombres, mtime) in carpetas.items():
        out.append((rel, mtime))
        for m in _MARCAS:
            if m in nombres:
                try:
                    out.append((rel, m, os.stat(os.path.join(raiz, rel, m)).st_mtime_ns))
                except OSError:
                    pass
    return tuple(out)


def detectar(raiz: str) -> list:
    """The project's run commands, best first:
    [{comando, carpeta, clave, nombre, origen, peso}] (carpeta '' = the root)."""
    raiz = os.path.realpath(raiz or '')
    previo = _cache.get(raiz)
    if previo and time.monotonic() - previo[2] < TTL_S:
        return [dict(c) for c in previo[1]]
    base = _listar(raiz)
    if base is None:
        return []
    carpetas = {'': base}
    for rel in _subcarpetas(raiz, base[0]):
        lst = _listar(os.path.join(raiz, rel))
        if lst:
            carpetas[rel] = lst
    firma = _firma(raiz, carpetas)
    if previo and previo[0] == firma:
        _cache[raiz] = (firma, previo[1], time.monotonic())
        return [dict(c) for c in previo[1]]
    out, vistos = [], set()
    for rel, (nombres, _m) in carpetas.items():
        arriba = '../' * (rel.count('/') + 1) if rel else ''
        for c in comandos_de_carpeta(os.path.join(raiz, rel) if rel else raiz, nombres, base[0], arriba):
            if rel in ('app', 'src') and any(x['origen'] == f"{rel}/{c['origen']}" for x in out):
                continue                      # the root already runs that same file
            c['carpeta'] = rel
            c['peso'] -= 20 if rel else 0
            clave = (rel, c['comando'])
            if clave in vistos:
                continue
            vistos.add(clave)
            out.append(c)
    # A static page in a subfolder of a project that has something real to run
    # (public/, a coverage report…) is noise.
    if any(c['clave'] != 'estatica' for c in out):
        out = [c for c in out if c['clave'] != 'estatica']
    out.sort(key=lambda c: (-c['peso'], c['carpeta'], c['comando']))
    out = out[:MAX_COMANDOS]
    if len(_cache) > 64:
        _cache.clear()
    _cache[raiz] = (firma, out, time.monotonic())
    return [dict(c) for c in out]


def puerto_libre(desde: int = 5500, excluidos=()) -> int:
    """First free loopback port from `desde` (for the static page's server)."""
    for p in range(desde, desde + 60):
        if p in excluidos:
            continue
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)     # one just stopped is free (TIME_WAIT)
            try:
                s.bind(('127.0.0.1', p))
                return p
            except OSError:
                continue
    return desde


def comando_estatico(puerto: int) -> str:
    return f'python3 -m http.server {puerto} --bind 127.0.0.1'
