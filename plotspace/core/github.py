"""GitHub through the `gh` CLI, and what can be done without it.

`gh` is optional: with no `gh` (or another host) everything that is plain git
still works and the pull request is finished in the person's browser
(`url_nuevo_pr`). Nothing here ever returns a token: whether there is a session
is asked with `gh auth token` and only its exit code is used.

Synchronous on purpose, like git: callers run it in a thread.
"""
import json
import os
import re
import shutil
import subprocess
import time
from datetime import datetime, timezone
from typing import List, Optional, Tuple
from urllib.parse import quote, urlsplit

from plotspace.core import git_repo as G
from plotspace.core.idioma_ui import L

TIMEOUT = 60

# Where installers leave `gh` when the server's PATH is older than the install.
_SITIOS = ('~/.local/bin', '~/.local/opt/gh/bin', '/opt/homebrew/bin', '/usr/local/bin',
           '/home/linuxbrew/.linuxbrew/bin', '~/bin')


def binario() -> str:
    """Path of `gh`, '' if it isn't installed."""
    b = shutil.which('gh')
    if b:
        return b
    return shutil.which('gh', path=os.pathsep.join(os.path.expanduser(p) for p in _SITIOS)) or ''


def gh(cwd: str, *args: str, timeout: int = TIMEOUT, entrada: Optional[str] = None) -> Tuple[int, str, str]:
    """(rc, stdout, stderr); rc -1 without gh or on timeout. Never prompts."""
    b = binario()
    if not b:
        return -1, '', 'gh not installed'
    env = G._entorno()
    env.update(GH_PROMPT_DISABLED='1', GH_NO_UPDATE_NOTIFIER='1', NO_COLOR='1', CLICOLOR='0', GH_PAGER='cat')
    env.pop('CLICOLOR_FORCE', None)
    try:
        r = subprocess.run([b, *args], cwd=cwd, input=(entrada or '').encode('utf-8', 'replace'),
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, timeout=timeout)
        return r.returncode, r.stdout.decode('utf-8', 'replace'), r.stderr.decode('utf-8', 'replace')
    except subprocess.TimeoutExpired:
        return -1, '', 'gh timeout'
    except OSError as e:
        return -1, '', str(e)


def gh_con(cwd: str, args: List[str], extra: List[str], **kw) -> Tuple[int, str, str]:
    """`gh args extra…`, and without `extra` when this gh is too old to know them
    (Ubuntu 22.04 ships 2.4)."""
    r = gh(cwd, *args, *extra, **kw)
    return gh(cwd, *args, **kw) if r[0] != 0 and 'unknown flag' in r[2] else r


_sesiones: dict = {}          # host → (monotonic, bool)
_SESION_TTL_S = 30


def conectado(host: str = 'github.com', fresco: bool = False) -> bool:
    """Is there a gh session for that host? Local check (no network)."""
    if not binario():
        return False
    hit = _sesiones.get(host)
    if hit and not fresco and time.monotonic() - hit[0] < _SESION_TTL_S:
        return hit[1]
    casa = os.path.expanduser('~')
    rc, _, err = gh(casa, 'auth', 'token', '--hostname', host, timeout=10)
    if rc != 0 and 'unknown command' in err:           # gh < 2.17
        rc = gh(casa, 'auth', 'status', '--hostname', host, timeout=15)[0]
    ok = rc == 0
    _sesiones[host] = (time.monotonic(), ok)
    return ok


# Run in a terminal, in sight of the person. Constants: nothing from the browser.
COMANDO_CONECTAR = 'gh auth login --hostname github.com --git-protocol https --web && gh auth setup-git'
_INSTALADORES = (
    ('brew', 'brew install gh'),
    ('apt-get', 'sudo apt-get update && sudo apt-get install -y gh'),
    ('dnf', 'sudo dnf install -y gh'),
    ('pacman', 'sudo pacman -S --noconfirm github-cli'),
    ('zypper', 'sudo zypper install -y gh'),
    ('apk', 'sudo apk add github-cli'),
)


def comando_instalar(existe=shutil.which) -> str:
    """The install line for THIS machine's package manager ('' if unknown)."""
    for prog, cmd in _INSTALADORES:
        if existe(prog):
            return cmd
    return ''


# ─── Where the repo lives ────────────────────────────────────────────────────

_RE_SCP = re.compile(r'^(?:[A-Za-z0-9._-]+@)?([A-Za-z0-9.-]+):(?!//)(.+)$')
_HOSTS = {'github.com': 'github', 'gitlab.com': 'gitlab', 'bitbucket.org': 'bitbucket'}


def analizar_remoto(url: str) -> Optional[dict]:
    """Remote URL → {host, tipo, dueno, nombre, repo, web} or None when it isn't
    a hosted repo (a local path). PURE. Credentials in the URL are dropped."""
    s = str(url or '').strip()
    if not s or '\n' in s:
        return None
    if '://' in s:
        try:
            u = urlsplit(s)
            host, ruta = (u.hostname or '').lower(), u.path
        except ValueError:
            return None
        if u.scheme not in ('https', 'http', 'ssh', 'git', 'git+ssh') or not host:
            return None
    else:
        m = _RE_SCP.match(s)
        if not m or s[1:3] == ':\\' or len(m.group(1)) < 2:
            return None
        host, ruta = m.group(1).lower(), m.group(2)
    host = host[4:] if host.startswith('www.') else host
    segs = [x for x in ruta.strip('/').split('/') if x]
    if len(segs) < 2:
        return None
    nombre = segs[-1][:-4] if segs[-1].endswith('.git') else segs[-1]
    dueno = '/'.join(segs[:-1])
    if not re.fullmatch(r'[\w.-]+', nombre) or not re.fullmatch(r'[\w./-]+', dueno):
        return None
    return {'host': host, 'tipo': _HOSTS.get(host, 'otro'), 'dueno': dueno, 'nombre': nombre,
            'repo': f'{dueno}/{nombre}', 'web': f'https://{host}/{dueno}/{nombre}'}


def url_nuevo_pr(rem: Optional[dict], base: str, rama: str, titulo: str = '', cuerpo: str = '') -> str:
    """The host's «new pull request» page with everything filled in, or ''. PURE."""
    if not rem or not rama:
        return ''
    r, b = quote(rama, safe='/'), quote(base or '', safe='/')
    if rem['tipo'] == 'github':
        url = f"{rem['web']}/compare/{b}...{r}?expand=1"
        if titulo:
            url += '&title=' + quote(titulo[:200])
        if cuerpo:
            url += '&body=' + quote(cuerpo[:3000])
        return url
    if rem['tipo'] == 'gitlab' or 'gitlab' in rem['host']:
        url = f"{rem['web']}/-/merge_requests/new?merge_request%5Bsource_branch%5D={quote(rama, safe='')}"
        if base:
            url += f"&merge_request%5Btarget_branch%5D={quote(base, safe='')}"
        if titulo:
            url += '&merge_request%5Btitle%5D=' + quote(titulo[:200])
        return url
    if rem['tipo'] == 'bitbucket':
        return f"{rem['web']}/pull-requests/new?source={quote(rama, safe='')}&dest={quote(base or '', safe='')}"
    return ''


# ─── Pull requests ───────────────────────────────────────────────────────────

CAMPOS_PR = ('number,title,url,state,isDraft,mergeable,mergeStateStatus,headRefName,headRefOid,'
             'baseRefName,reviewDecision,reviews,comments,additions,deletions,changedFiles,statusCheckRollup')
_RE_JOB = re.compile(r'/actions/runs/(\d+)(?:/job/(\d+))?')
_RE_URL_PR = re.compile(r'https://[^\s]+/pull/(\d+)')


def _epoch(ts) -> Optional[float]:
    try:
        d = datetime.fromisoformat(str(ts).replace('Z', '+00:00'))
    except ValueError:
        return None
    if d.year < 2000:                       # gh prints year 1 for «not yet»
        return None
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).timestamp()


def normalizar_checks(rollup, ahora: Optional[float] = None) -> List[dict]:
    """gh's statusCheckRollup (check runs + commit statuses) → one shape:
    {id, nombre, grupo, estado: corriendo|ok|fallo|omitido, segundos, url, run, job},
    failing first. A re-run replaces the older result of the same check. PURE."""
    ahora = time.time() if ahora is None else ahora
    ultimos: dict = {}
    for c in rollup or []:
        if not isinstance(c, dict):
            continue
        if 'context' in c or c.get('__typename') == 'StatusContext':
            nombre, grupo = c.get('context') or 'status', ''
            estado = {'SUCCESS': 'ok', 'FAILURE': 'fallo', 'ERROR': 'fallo'}.get(c.get('state'), 'corriendo')
            url, ini, fin = c.get('targetUrl') or '', _epoch(c.get('startedAt')), None
        else:
            nombre, grupo = c.get('name') or 'check', c.get('workflowName') or ''
            if c.get('status') != 'COMPLETED':
                estado = 'corriendo'
            else:
                estado = {'SUCCESS': 'ok', 'NEUTRAL': 'ok', 'SKIPPED': 'omitido'}.get(c.get('conclusion'), 'fallo')
            url, ini, fin = c.get('detailsUrl') or '', _epoch(c.get('startedAt')), _epoch(c.get('completedAt'))
        seg = None
        if ini and estado != 'omitido':
            seg = max(0, int((fin if fin else ahora) - ini)) if (fin or estado == 'corriendo') else None
        m = _RE_JOB.search(url)
        fila = {'id': f'{grupo}/{nombre}', 'nombre': nombre, 'grupo': grupo, 'estado': estado, 'segundos': seg,
                'url': url if url.startswith('https://') else '', 'run': m.group(1) if m else None,
                'job': m.group(2) if m else None, '_ini': ini or 0}
        previo = ultimos.get(fila['id'])
        if previo is None or fila['_ini'] >= previo['_ini']:
            ultimos[fila['id']] = fila
    orden = {'fallo': 0, 'corriendo': 1, 'ok': 2, 'omitido': 3}
    out = sorted(ultimos.values(), key=lambda f: (orden[f['estado']], f['nombre'].lower()))
    for f in out:
        f.pop('_ini')
    return out


def resumen_checks(checks: List[dict]) -> str:
    """'fallo' | 'corriendo' | 'ok' | 'sin' for the whole PR. PURE."""
    estados = {c['estado'] for c in checks}
    for e in ('fallo', 'corriendo', 'ok'):
        if e in estados:
            return e
    return 'ok' if estados else 'sin'


def por_que_no_mezclar(d: dict, resumen: str) -> Tuple[str, str]:
    """(code, reason) — ('', '') when GitHub would accept the merge now. PURE."""
    base = d.get('baseRefName') or 'main'
    if d.get('state') != 'OPEN':
        return 'cerrado', L('Este pull request ya no está abierto.', 'This pull request is no longer open.')
    if d.get('isDraft'):
        return 'borrador', L('Es un borrador: marcalo como listo en GitHub.', 'It is a draft: mark it as ready on GitHub.')
    if d.get('mergeable') == 'CONFLICTING' or d.get('mergeStateStatus') == 'DIRTY':
        return 'conflicto', L(f'Choca con cambios que ya están en {base}. Traé lo nuevo, y sumá tus cambios al PR otra vez.',
                              f'It clashes with changes already in {base}. Get the latest, then add your changes to the PR again.')
    if d.get('mergeable') == 'UNKNOWN':
        return 'calculando', L('GitHub todavía está calculando si se puede mezclar.',
                               'GitHub is still working out whether it can be merged.')
    if d.get('mergeStateStatus') == 'BLOCKED':
        rev = d.get('reviewDecision')
        if rev == 'CHANGES_REQUESTED':
            return 'revision', L('Alguien pidió cambios en la revisión.', 'A reviewer asked for changes.')
        if rev == 'REVIEW_REQUIRED':
            return 'revision', L('Falta que alguien lo apruebe en GitHub.', 'Someone has to approve it on GitHub first.')
        if resumen == 'corriendo':
            return 'checks', L('Esperando que terminen los checks obligatorios.', 'Waiting for the required checks to finish.')
        if resumen == 'fallo':
            return 'checks', L('Falla un check obligatorio.', 'A required check is failing.')
        return 'reglas', L('Las reglas del repositorio todavía no lo permiten.', "The repository's rules don't allow it yet.")
    if d.get('mergeStateStatus') == 'BEHIND':
        return 'atras', L(f'{base} avanzó: actualizá la rama desde GitHub.', f'{base} moved on: update the branch on GitHub.')
    return '', ''


def normalizar_pr(d: dict, ahora: Optional[float] = None) -> dict:
    """gh's PR JSON → what the panel shows. PURE."""
    checks = normalizar_checks(d.get('statusCheckRollup'), ahora)
    resumen = resumen_checks(checks)
    codigo, motivo = por_que_no_mezclar(d, resumen)
    url = str(d.get('url') or '')
    return {
        'numero': d.get('number'), 'titulo': d.get('title') or '', 'url': url if url.startswith('https://') else '',
        'estado': d.get('state') or 'OPEN', 'rama': d.get('headRefName') or '', 'base': d.get('baseRefName') or '',
        'sha': d.get('headRefOid') or '', 'mas': d.get('additions') or 0, 'menos': d.get('deletions') or 0,
        'archivos': d.get('changedFiles') or 0, 'comentarios': len(d.get('comments') or []),
        'revisiones': len([r for r in d.get('reviews') or [] if (r or {}).get('state') != 'PENDING']),
        'aprobado': d.get('reviewDecision') == 'APPROVED', 'pidieron_cambios': d.get('reviewDecision') == 'CHANGES_REQUESTED',
        'checks': checks, 'resumen': resumen, 'mezclable': not codigo, 'por_que': motivo, 'por_que_codigo': codigo,
    }


def ver_pr(cwd: str, repo: str, cual: str) -> Tuple[Optional[dict], str]:
    """(PR, error) by number or branch. (None, '') = there is none."""
    rc, out, err = gh(cwd, 'pr', 'view', str(cual), '-R', repo, '--json', CAMPOS_PR)
    if rc != 0:
        if 'no pull requests found' in err.lower() or 'could not resolve to a pullrequest' in err.lower():
            return None, ''
        return None, err.strip() or 'gh pr view'
    try:
        return normalizar_pr(json.loads(out)), ''
    except (ValueError, TypeError):
        return None, 'gh: unreadable answer'


_infos: dict = {}           # repo → (monotonic, dict)


def info_repo(cwd: str, repo: str) -> dict:
    """{publico, merge, squash, rebase} (cached 10 min); {} when unknown."""
    hit = _infos.get(repo)
    if hit and time.monotonic() - hit[0] < 600:
        return hit[1]
    rc, out, _ = gh(cwd, 'repo', 'view', repo, '--json',
                    'visibility,mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed', timeout=20)
    try:
        d = json.loads(out) if rc == 0 else None
    except ValueError:
        d = None
    if not isinstance(d, dict):
        return {}
    info = {'publico': str(d.get('visibility') or '').upper() == 'PUBLIC', 'merge': d.get('mergeCommitAllowed', True),
            'squash': d.get('squashMergeAllowed', True), 'rebase': d.get('rebaseMergeAllowed', True)}
    _infos[repo] = (time.monotonic(), info)
    return info


def metodo_mezcla(info: dict) -> str:
    """A merge commit; only if the repo forbids it, what it does allow. PURE."""
    for m in ('merge', 'squash', 'rebase'):
        if info.get(m, m == 'merge'):
            return m
    return 'merge'


def numero_de_url(texto: str) -> Tuple[str, Optional[int]]:
    m = _RE_URL_PR.search(texto or '')
    return (m.group(0), int(m.group(1))) if m else ('', None)


# ─── The log of a failing check ──────────────────────────────────────────────

_ANSI = re.compile(r'\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07')
_TS = re.compile(r'^\ufeff?\d{4}-\d\d-\d\dT[\d:.]+Z ?')


def recortar_log(crudo: str, lineas: int = 60, tope: int = 6000) -> str:
    """The last lines of `gh run view --log-failed` without its «job ⇥ step ⇥
    timestamp» prefix, colors and runner markers. PURE."""
    out = []
    for l in _ANSI.sub('', crudo or '').replace('\r', '').split('\n'):
        partes = l.split('\t', 2)
        l = _TS.sub('', partes[2] if len(partes) == 3 else l).rstrip()
        if l.startswith(('##[group]', '##[endgroup]', '##[debug]')):
            continue
        out.append(l.replace('##[error]', 'error: '))
    while out and not out[-1].strip():
        out.pop()
    texto = '\n'.join(out[-lineas:])
    return texto[-tope:] if len(texto) > tope else texto


def log_de_check(cwd: str, repo: str, check: dict) -> str:
    """'' when the check isn't a GitHub Action (or its log is gone)."""
    if check.get('job'):
        args = ('run', 'view', '--job', check['job'])
    elif check.get('run'):
        args = ('run', 'view', check['run'])
    else:
        return ''
    rc, out, _ = gh(cwd, *args, '-R', repo, '--log-failed', timeout=60)
    return recortar_log(out) if rc == 0 else ''
