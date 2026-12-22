"""What the top bar and the «Publicar» dialog run on: the state of a project
towards GitHub, the pull requests that belong to its current work, and the job
that publishes step by step.

State (`estado`) is local and cheap — it is THE poll of the top bar and of the
«Cambios» tab, every 10 s. Talking to GitHub happens only in `refrescar` (project
opened, every 10 min while visible, or on demand) and in `ver`.

Pull requests: the ones published from here (recorded in `data/publicar.json`,
because on the base branch nothing in the working tree says which PR it is) + the
PR of the branch you are on. A changed file that equals what an open PR of ours
already has is NOT pending: it is «in PR 12».

A publish is a `Trabajo`: a list of steps run in a thread. It survives a closed
tab, and a retry goes on from the step that failed.
"""
import json
import os
import threading
import time
import uuid
from typing import Callable, Dict, List, Optional, Tuple

from plotspace.core import git_estado, github
from plotspace.core import git_repo as G
from plotspace.core import publicar as P
from plotspace.core.datadir import ruta_data
from plotspace.core.idioma_ui import L
from plotspace.core.publicar import Traba

# ─── Recorded pull requests ──────────────────────────────────────────────────

_reg_lock = threading.RLock()


def _ruta_registro() -> str:
    return ruta_data('publicar.json')


def _leer_todo() -> dict:
    try:
        with open(_ruta_registro(), encoding='utf-8') as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def registro(pid) -> List[dict]:
    """[{rama, base, repo, sha, propia, numero, estado, vista}] newest first."""
    with _reg_lock:
        prs = (_leer_todo().get(str(pid)) or {}).get('prs')
    return [p for p in prs or [] if isinstance(p, dict) and p.get('rama')]


def _guardar(pid, prs: List[dict]) -> None:
    with _reg_lock:
        todo = _leer_todo()
        if prs:
            todo[str(pid)] = {'prs': prs[:20]}
        else:
            todo.pop(str(pid), None)
        ruta = _ruta_registro()
        os.makedirs(os.path.dirname(ruta), exist_ok=True)
        tmp = f'{ruta}.{uuid.uuid4().hex[:6]}.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(todo, f, ensure_ascii=False, indent=1)
        os.replace(tmp, ruta)


def anotar(pid, rama: str, **datos) -> None:
    with _reg_lock:
        prs = registro(pid)
        fila = next((p for p in prs if p['rama'] == rama), None)
        if fila is None:
            fila = {'rama': rama, 'creado': int(time.time())}
            prs.insert(0, fila)
        fila.update(datos)
        _guardar(pid, prs)


def olvidar(pid, cwd: str, rama: str) -> None:
    """Forget a finished PR; the side branch Jarvis made for it goes with it."""
    with _reg_lock:
        prs = registro(pid)
        fila = next((p for p in prs if p['rama'] == rama), None)
        _guardar(pid, [p for p in prs if p['rama'] != rama])
    if fila and fila.get('propia') and fila.get('estado') == 'MERGED' and G.rama_actual(cwd) != rama:
        s = G.sha(cwd, f'refs/heads/{rama}')
        if s:
            G.git(cwd, 'update-ref', '-d', f'refs/heads/{rama}', s)


# ─── The state ───────────────────────────────────────────────────────────────

_refs_cache: dict = {}         # cwd → (fingerprint, dict)
_en_pr_cache: dict = {}        # cwd → (key, {path: branch})


def _firma_refs(cwd: str):
    """Moves when HEAD, a branch, a remote ref, a tag or the config does."""
    d = os.path.join(G.lugar(cwd)[0], '.git')
    if not os.path.isdir(d):
        return None                    # a worktree: no cache
    out = []
    for rel in ('HEAD', 'config', 'packed-refs', 'FETCH_HEAD', 'refs/heads', 'refs/remotes'):
        full = os.path.join(d, rel)
        if rel.startswith('refs/'):
            for raiz, _, archivos in os.walk(full):
                for f in archivos:
                    try:
                        st = os.stat(os.path.join(raiz, f))
                        out.append((raiz, f, st.st_mtime_ns))
                    except OSError:
                        pass
        else:
            try:
                st = os.stat(full)
                out.append((rel, st.st_mtime_ns, st.st_size))
            except OSError:
                out.append((rel, 0, 0))
    return tuple(out)


def remoto_de(cwd: str, rem: str) -> Optional[dict]:
    """Where the project is hosted, with `gh_repo` = how `gh -R` names it."""
    r = github.analizar_remoto(G.url_remoto(cwd, rem)) if rem else None
    if not r:
        return None
    if r['tipo'] == 'otro' and github.conectado(r['host']):
        r['tipo'] = 'github'           # GitHub Enterprise, known to gh
    r['gh_repo'] = r['repo'] if r['host'] == 'github.com' else f"{r['host']}/{r['repo']}"
    return r


def refs(cwd: str) -> dict:
    """Branch, base, remote and how far each side is ahead. Cached until a ref moves."""
    firma = _firma_refs(cwd)
    hit = _refs_cache.get(cwd)
    if firma is not None and hit and hit[0] == firma:
        return hit[1]
    rem = G.remoto(cwd)
    rama = G.rama_actual(cwd)
    base = G.rama_base(cwd, rem)
    head = G.sha(cwd, 'HEAD')
    d = {'rama': rama, 'base': base, 'head': head, 'remoto': rem, 'host': remoto_de(cwd, rem),
         'en_base': not rama or rama == base, 'suelta': bool(head) and not rama,
         'subir': 0, 'traer': 0, 'ultimo': G.limpio(G.salida(cwd, 'log', '-1', '--format=%s')) if head else ''}
    if rem and head:
        d['subir'] = G.contar(cwd, 'HEAD', '--not', f'--remotes={rem}')
        if rama and G.sha(cwd, f'refs/remotes/{rem}/{rama}'):
            d['traer'] = G.contar(cwd, f'HEAD..refs/remotes/{rem}/{rama}')
    if firma is not None:
        _refs_cache[cwd] = (firma, d)
    return d


def en_prs(cwd: str, filas: List[dict], prs: List[dict], huella: str) -> Dict[str, str]:
    """{path: branch} of the changed files whose content (or absence) on disk is
    exactly what a PR of ours already has (open, or merged and not brought yet)."""
    abiertos = [(p['rama'], G.sha(cwd, f"refs/heads/{p['rama']}") or p.get('sha') or '')
                for p in prs if p.get('propia') and p.get('estado') in ('OPEN', 'SUBIDA', 'MERGED')]
    abiertos = [a for a in abiertos if a[1]]
    if not abiertos or not filas:
        return {}
    clave = (huella, tuple(abiertos))
    hit = _en_pr_cache.get(cwd)
    if hit and hit[0] == clave:
        return hit[1]
    raiz, pre = G.lugar(cwd)
    paths = [pre + f['path'] for f in filas if not f['path'].endswith('/')]
    disco = G.blobs_disco(raiz, paths)
    out: dict = {}
    for rama, s in abiertos:
        arbol = G.entradas_arbol(raiz, s, paths)
        for p in paths:
            if p[len(pre):] not in out and disco.get(p) == arbol.get(p):
                out[p[len(pre):]] = rama
    _en_pr_cache[cwd] = (clave, out)
    return out


def abiertas(pid, cwd: str) -> List[dict]:
    """The side branches already on GitHub, with the project's files each one
    changes: a new change to one of those files belongs there."""
    raiz, pre = G.lugar(cwd)
    out = []
    for p in registro(pid):
        s = G.sha(cwd, f"refs/heads/{p['rama']}") if p.get('propia') and p.get('estado') in ('OPEN', 'SUBIDA') else ''
        if s:
            base = G.salida(cwd, 'merge-base', s, 'HEAD')
            suyos = [a[len(pre):] for a in G.cambiados_entre(raiz, base, s) if a.startswith(pre)] if base else []
            out.append({'rama': p['rama'], 'numero': p.get('numero'), 'propia': True, 'titulo': _vista(p)['titulo'],
                        'archivos': suyos[:2000]})
    return out


def gh_estado(fresco: bool = False) -> dict:
    hay = bool(github.binario())
    return {'instalado': hay, 'conectado': hay and github.conectado(fresco=fresco),
            'instalar': '' if hay else github.comando_instalar()}


def _vista(p: dict) -> dict:
    v = dict(p.get('vista') or {})
    v.update(rama=p['rama'], base=p.get('base') or v.get('base') or '', numero=p.get('numero') or v.get('numero'),
             estado=p.get('estado') or 'OPEN', propia=bool(p.get('propia')), url=v.get('url') or p.get('url') or '',
             titulo=v.get('titulo') or p.get('titulo') or '', resumen=v.get('resumen') or 'sin')
    return v


def _hay_algo(cwd: str) -> bool:
    """A folder without git: is anything in it besides what Jarvis writes?"""
    from plotspace.core import protocolo_proyecto as pp
    try:
        nombres = os.listdir(cwd)
    except OSError:
        return False
    return any(n not in ('.jarvis', '.workspace', '.DS_Store') and not (n in pp.ARCHIVOS and pp.es_de_jarvis(cwd, n)) for n in nombres)


def estado(pid, cwd: str) -> dict:
    """The poll. Never talks to the network."""
    repo = G.es_repo(cwd)
    rc, filas = P.cambios(cwd) if repo else (1, [])
    if rc != 0:
        # `nuevo` = nothing was ever saved here (not when git just failed to answer);
        # `n` = is there anything of the person's to save?
        nuevo = not repo and os.path.isdir(cwd)
        return {'git': False, 'n': int(nuevo and _hay_algo(cwd)), 'nuevo': nuevo, 'prs': [], 'huella': 'sin-git'}
    r = refs(cwd)
    prs = registro(pid)
    for p in list(prs):
        # A merged PR is over once its merge is here.
        if p.get('estado') == 'MERGED' and p['rama'] != r['rama'] and not r['traer']:
            olvidar(pid, cwd, p['rama'])
            prs.remove(p)
    huella = git_estado.huella(cwd, filas)
    dentro = en_prs(cwd, filas, prs, huella)
    # A new file that by its name holds keys starts out of the dialog: it is not «something to save».
    pendientes = [f for f in filas if f['clase'] != 'artefacto' and f['path'] not in dentro
                  and not (f['nuevo'] and P.nombre_secreto(f['path']))]
    mezclado = next((p for p in prs if p.get('estado') == 'MERGED'), None)
    traer = r['traer']
    if mezclado and mezclado['rama'] == r['rama'] and r['base']:
        traer = G.contar(cwd, f"HEAD..refs/remotes/{r['remoto']}/{r['base']}") or 1
    host = r['host']
    return {
        'git': True, 'n': len(pendientes), 'nuevo': not r['head'],
        'huella': f"{huella}-{(r['head'] or '')[:8]}-{len(dentro)}",
        'rama': r['rama'], 'base': r['base'], 'en_base': r['en_base'], 'suelta': r['suelta'], 'ultimo': r['ultimo'],
        'subir': r['subir'], 'traer': traer, 'mezclado': _vista(mezclado) if mezclado else None,
        'remoto': {'web': host['web'], 'tipo': host['tipo'], 'repo': host['repo']} if host else
                  ({'web': '', 'tipo': 'otro', 'repo': r['remoto']} if r['remoto'] else None),
        'prs': [_vista(p) for p in prs if p.get('estado') == 'OPEN' and p.get('numero')],
        'trabajo': bool(_trabajos.get(str(pid)) and _trabajos[str(pid)].estado == 'corriendo'),
    }


# ─── Asking GitHub ───────────────────────────────────────────────────────────

_red: dict = {}                # cwd → {'fetch': monotonic, 'error': str}
_CADA_S = 60                   # at most one automatic fetch per minute


def destino_pr(cwd: str, r: Optional[dict] = None) -> Tuple[str, str]:
    """(repo that receives the PR, prefix of the head branch). With a remote
    called `upstream` you work on a fork: the PR goes there, from `you:branch`."""
    r = r or refs(cwd)
    host = r['host']
    if not host:
        return '', ''
    if r['remoto'] != 'upstream':
        arriba = remoto_de(cwd, 'upstream') if G.url_remoto(cwd, 'upstream') else None
        if arriba and arriba['tipo'] == 'github' and arriba['repo'] != host['repo']:
            return arriba['gh_repo'], host['dueno'] + ':'
    return host['gh_repo'], ''


def puede_gh(r: dict) -> bool:
    h = r['host']
    return bool(h and h['tipo'] == 'github' and github.conectado(h['host']))


def _leer_pr(pid, cwd: str, r: dict, rama: str, numero=None) -> Tuple[Optional[dict], str]:
    """Ask GitHub for the PR of that branch and record what it says."""
    repo, prefijo = destino_pr(cwd, r)
    pr, error = github.ver_pr(cwd, repo, str(numero) if numero else prefijo + rama)
    if error:
        return None, error
    fila = next((p for p in registro(pid) if p['rama'] == rama), None)
    if pr is None:                             # none — or GitHub doesn't list a brand-new one yet
        return None, ''
    if pr['estado'] == 'CLOSED':
        if fila:
            olvidar(pid, cwd, rama)            # closed without merging: its files are pending again
        return None, ''
    if pr['estado'] == 'MERGED' and not fila:
        return None, ''                        # an old PR of a reused branch name
    anotar(pid, rama, numero=pr['numero'], estado=pr['estado'], base=pr['base'], vista=pr)
    return pr, ''


def refrescar(pid, cwd: str, forzar: bool = False) -> dict:
    """Fetch + the state of the PRs. → {error} (never raises)."""
    r = refs(cwd)
    if not r['remoto']:
        return {'error': ''}
    mio = _red.setdefault(cwd, {'fetch': -1e9, 'error': '', 'prs': -1e9})
    ahora = time.monotonic()
    if forzar or ahora - mio['fetch'] > _CADA_S:
        mio['fetch'] = ahora
        mio['error'] = P.bajar(cwd, r['remoto'])
    if puede_gh(r) and (forzar or ahora - mio['prs'] > _CADA_S):
        mio['prs'] = ahora
        ramas = {p['rama']: p.get('numero') for p in registro(pid) if p.get('estado') != 'MERGED'}
        if r['rama'] and not r['en_base'] and r['rama'] not in ramas \
                and G.sha(cwd, f"refs/remotes/{r['remoto']}/{r['rama']}"):
            ramas[r['rama']] = None
        for rama, numero in list(ramas.items())[:6]:
            pr, _ = _leer_pr(pid, cwd, r, rama, numero)
            if pr and pr['estado'] == 'MERGED':
                P.bajar(cwd, r['remoto'])
    return {'error': P.explicar(mio['error']).texto if mio['error'] else ''}


def ver(pid, cwd: str, numero: int) -> dict:
    """One PR, fresh from GitHub (the chip's poll while checks run, the panel)."""
    fila = next((p for p in registro(pid) if p.get('numero') == numero), None)
    if fila is None:
        raise Traba('sin_pr', L('Ese pull request ya no está abierto.', 'That pull request is no longer open.'))
    r = refs(cwd)
    pr, error = _leer_pr(pid, cwd, r, fila['rama'], numero)
    if error:
        raise P.explicar(error, gh_instalado=bool(github.binario()))
    if pr is None:
        if any(p.get('numero') == numero for p in registro(pid)):
            raise Traba('red', L('GitHub todavía no lo muestra. Probá en unos segundos.', "GitHub doesn't show it yet. Try again in a few seconds."))
        raise Traba('sin_pr', L('Ese pull request se cerró en GitHub.', 'That pull request was closed on GitHub.'))
    if pr['estado'] == 'MERGED':
        P.bajar(cwd, r['remoto'])
    fila = next(p for p in registro(pid) if p.get('numero') == numero)
    return _vista(fila)


def mezclar(pid, cwd: str, numero: int, sha: str) -> dict:
    """Merge on GitHub exactly what the person was looking at (`sha`)."""
    fila = next((p for p in registro(pid) if p.get('numero') == numero), None)
    if fila is None:
        raise Traba('sin_pr', L('Ese pull request ya no está abierto.', 'That pull request is no longer open.'))
    r = refs(cwd)
    repo, _ = destino_pr(cwd, r)
    metodo = github.metodo_mezcla(github.info_repo(cwd, repo))
    exacto = ['--match-head-commit', sha] if len(str(sha)) == 40 and all(c in '0123456789abcdef' for c in str(sha)) else []
    rc, out, err = github.gh_con(cwd, ['pr', 'merge', str(numero), '-R', repo, f'--{metodo}'], exacto)
    if rc != 0:
        s = G.error_git(out, err, 'gh pr merge')
        if 'head branch was modified' in s.lower() or 'head sha' in s.lower():
            raise Traba('cambio', L('El pull request cambió mientras lo mirabas.', 'The pull request changed while you were looking at it.'),
                        L('Actualizalo, miralo de nuevo y mezclá.', 'Refresh it, look again and merge.'), salida=s)
        t = P.explicar(s, gh_instalado=True)
        if t.codigo in ('otro', 'protegida'):
            t = Traba('no_mezclo', L('GitHub no dejó mezclar el pull request.', 'GitHub did not let the pull request be merged.'),
                      L('Abajo está el motivo.', 'The reason is below.'), salida=s)
        raise t
    if fila.get('propia') and not destino_pr(cwd, r)[1]:
        G.git(cwd, 'push', '--no-verify', '--delete', '--', r['remoto'], f"refs/heads/{fila['rama']}",
              timeout=G.TIMEOUT_RED, red=True)
    anotar(pid, fila['rama'], estado='MERGED')
    P.bajar(cwd, r['remoto'])
    # Bring it too, unless it would step on something not saved: then «Traer» stays there.
    try:
        traidos = traer(pid, cwd)['traidos']
    except Traba:
        traidos = None
    return {'numero': numero, 'traidos': traidos, 'estado': estado(pid, cwd)}


def traer(pid, cwd: str) -> dict:
    """«Traer N» / «Traer lo mezclado»: see core/publicar.traer."""
    r = refs(cwd)
    if not r['remoto']:
        raise Traba('sin_remoto', L('Este proyecto no está en GitHub.', 'This project is not on GitHub.'))
    if not r['rama']:
        raise Traba('suelta', L('Esta copia no está en ninguna rama.', 'This copy is not on any branch.'),
                    L('Volvé a una rama en una terminal y probá otra vez.', 'Go back to a branch in a terminal and try again.'))
    error = P.bajar(cwd, r['remoto'])
    if error:
        raise P.explicar(error, gh_instalado=bool(github.binario()))
    prs = registro(pid)
    fusionados = [p for p in prs if p.get('estado') == 'MERGED']
    salvadas = [s for p in fusionados for s in ((p.get('vista') or {}).get('sha'), p.get('sha')) if s]
    mio = next((p for p in fusionados if p['rama'] == r['rama']), None)
    if mio and r['base'] and r['base'] != r['rama']:
        # HEAD only counts as merged if GitHub's PR had it.
        res = P.traer(cwd, f"{r['remoto']}/{r['base']}", salvadas, cambiar_a=r['base'])
        res['rama'] = r['base']
    else:
        res = P.traer(cwd, f"{r['remoto']}/{r['rama']}", salvadas)
    for p in fusionados:
        olvidar(pid, cwd, p['rama'])
    return res


# ─── The job ─────────────────────────────────────────────────────────────────

_trabajos: Dict[str, 'Trabajo'] = {}
_trabajos_lock = threading.Lock()


class Trabajo:
    """Steps [(id, text, fn(ctx) → detail)] run one after another in a thread."""

    def __init__(self, pid, cwd: str, tipo: str, ctx: dict, pasos: List[Tuple[str, str, Callable]]):
        self.id = uuid.uuid4().hex[:12]
        self.pid, self.cwd, self.tipo, self.ctx = pid, cwd, tipo, ctx
        self.pasos = [{'id': i, 'texto': t, 'estado': 'espera', 'detalle': ''} for i, t, _ in pasos]
        self.fns = [f for _, _, f in pasos]
        self.estado = 'corriendo'
        self.error: Optional[dict] = None
        self.resultado: dict = {}

    def dict(self) -> dict:
        return {'id': self.id, 'tipo': self.tipo, 'estado': self.estado, 'pasos': self.pasos,
                'error': self.error, 'resultado': self.resultado, 'destino': self.ctx.get('destino', '')}

    def correr(self) -> None:
        self.estado, self.error = 'corriendo', None
        for paso, fn in zip(self.pasos, self.fns):
            if paso['estado'] == 'ok':
                continue
            paso['estado'] = 'corriendo'
            try:
                paso['detalle'] = fn(self.ctx) or ''
                paso['estado'] = 'ok'
            except Traba as t:
                paso['estado'], self.error, self.estado = 'error', t.dict(), 'error'
                return
            except Exception as e:                      # a bug must not leave it spinning
                print(f'[publicar] {type(e).__name__}: {e}')
                paso['estado'], self.estado = 'error', 'error'
                self.error = P.explicar(str(e)).dict()
                return
        self.resultado = self.ctx.get('resultado', {})
        self.estado = 'listo'


def lanzar(t: Trabajo) -> Trabajo:
    with _trabajos_lock:
        previo = _trabajos.get(str(t.pid))
        if previo and previo.estado == 'corriendo':
            raise Traba('ocupado', L('Ya hay una publicación en marcha en este proyecto.',
                                     'Something is already being published in this project.'))
        _trabajos[str(t.pid)] = t
    threading.Thread(target=t.correr, name=f'publicar-{t.pid}', daemon=True).start()
    return t


def trabajo(pid) -> Optional[Trabajo]:
    return _trabajos.get(str(pid))


def reintentar(pid, cambios: Optional[dict] = None) -> Trabajo:
    """Go on from the step that failed (what already happened isn't repeated)."""
    with _trabajos_lock:
        t = _trabajos.get(str(pid))
        if t is None or t.estado != 'error':
            raise Traba('nada', L('No hay nada para reintentar.', 'There is nothing to retry.'))
        t.estado = 'corriendo'
    if cambios:
        t.ctx.update(cambios)
    threading.Thread(target=t.correr, name=f'publicar-{pid}', daemon=True).start()
    return t


# ─── Publishing ──────────────────────────────────────────────────────────────

def _paso_revisar(ctx) -> str:
    if ctx.get('sin_revisar'):
        return ''
    claves = P.buscar_claves(ctx['cwd'], P.expandir(ctx['cwd'], ctx['rels']), ctx['remoto'] if ctx['destino'] != 'commit' else '')
    if claves:
        donde = ', '.join(dict.fromkeys(c['path'] + (f":{c['linea']}" if c['linea'] else '') for c in claves))
        raise Traba('clave', L(f'Esto parece una clave o contraseña: {donde}.', f'This looks like a key or password: {donde}.'),
                    L('Lo que se publica queda en la historia aunque después lo borres.',
                      'Whatever is published stays in the history even if you delete it later.'),
                    'sacar', archivos=list(dict.fromkeys(c['path'] for c in claves)))
    return ''


def _paso_guardar(ctx) -> str:
    d = P.commitear(ctx['cwd'], ctx['pid'], ctx['rels'], ctx['mensaje'], ctx['excluir'])
    ctx['resultado'].update(commit=d['commit'], omitidos=d['omitidos'])
    return d['commit']


def _paso_rama(ctx) -> str:
    if ctx.get('sumar'):
        P.bajar(ctx['cwd'], ctx['remoto'])         # someone may have pushed to it on GitHub
        d = P.sumar_a_rama(ctx['cwd'], ctx['pid'], ctx['rama'], ctx['remoto'], ctx['rels'], ctx['mensaje'],
                           ctx['excluir'])
    else:
        d = P.crear_rama(ctx['cwd'], ctx['pid'], ctx['rama'], ctx['rels'], ctx['mensaje'], ctx['excluir'])
        anotar(ctx['pid'], ctx['rama'], base=ctx['base'], propia=True, sha=d['commit'], estado='LOCAL')
    anotar(ctx['pid'], ctx['rama'], sha=d['commit'])
    ctx['resultado'].update(rama=ctx['rama'], commit=d['commit'][:9], omitidos=d['omitidos'])
    return ctx['rama']


def _paso_repo(ctx) -> str:
    cwd, repo = ctx['cwd'], ctx['repo']
    if ctx.get('remoto'):
        return ''
    rc, out, err = github.gh(cwd, 'repo', 'create', repo['nombre'], '--private' if repo['privado'] else '--public',
                             '--source', cwd, '--remote', 'origin', timeout=90)
    if rc != 0:
        s = G.error_git(out, err, 'gh repo create')
        if 'already exists' in s.lower():
            raise Traba('repo_existe', L(f"Ya tenés un repositorio «{repo['nombre']}» en GitHub.",
                                         f"You already have a repository called «{repo['nombre']}» on GitHub."),
                        L('Elegí otro nombre.', 'Choose another name.'), 'nombre', salida=s)
        raise P.explicar(s, gh_instalado=True)
    ctx['remoto'] = G.remoto(cwd) or 'origin'
    host = remoto_de(cwd, ctx['remoto'])
    ctx['resultado']['repo_url'] = host['web'] if host else ''
    ctx['repo_nuevo'] = True
    return host['repo'] if host else repo['nombre']


def _paso_subir(ctx) -> str:
    cwd, rama = ctx['cwd'], ctx['rama']
    P.empujar(cwd, ctx['remoto'], f'refs/heads/{rama}:refs/heads/{rama}', seguir=not ctx['aparte'])
    if ctx.get('repo_nuevo'):
        G.git(cwd, 'remote', 'set-head', ctx['remoto'], rama)
    if ctx['aparte']:
        anotar(ctx['pid'], rama, estado=next((p.get('estado') for p in registro(ctx['pid'])
                                              if p['rama'] == rama and p.get('numero')), None) or 'SUBIDA')
    host = remoto_de(cwd, ctx['remoto'])
    if host:
        s = G.sha(cwd, f'refs/heads/{rama}')
        ctx['resultado'].update(repo_url=host['web'], commit_url=f"{host['web']}/commit/{s}" if host['tipo'] == 'github' else '')
    return ''


def _paso_pr(ctx) -> str:
    cwd, pid, rama = ctx['cwd'], ctx['pid'], ctx['rama']
    _refs_cache.pop(cwd, None)
    r = refs(cwd)
    asunto, _, cuerpo = ctx['mensaje'].strip().partition('\n')
    cuerpo = cuerpo.strip()
    res = ctx['resultado']
    if not puede_gh(r):
        res['abrir_url'] = github.url_nuevo_pr(r['host'], ctx['base'], rama, asunto, cuerpo)
        res['sin_gh'] = bool(r['host'] and r['host']['tipo'] == 'github')
        return ''
    repo, prefijo = destino_pr(cwd, r)
    if ctx.get('sumar') or not ctx['aparte']:
        pr, error = _leer_pr(pid, cwd, r, rama)
        if error:
            raise P.explicar(error, gh_instalado=True)
        if pr and pr['estado'] == 'OPEN':
            res.update(numero=pr['numero'], url=pr['url'], existente=True)
            return f"PR {pr['numero']}"
    rc, out, err = github.gh(cwd, 'pr', 'create', '-R', repo, '--base', ctx['base'], '--head', prefijo + rama,
                             '--title', asunto[:250], '--body-file', '-', entrada=cuerpo or '')
    url, numero = github.numero_de_url(out + '\n' + err)
    if rc != 0 and not ('already exists' in err and url):
        t = P.explicar(G.error_git(out, err, 'gh pr create'), rama, True)
        if 'no commits between' in err.lower():
            t = Traba('nada', L(f"{ctx['base']} ya tiene todo lo de esta rama: no hay nada para revisar.",
                                f"{ctx['base']} already has everything in this branch: there is nothing to review."), salida=err)
        raise t
    anotar(pid, rama, numero=numero, estado='OPEN', base=ctx['base'], url=url, titulo=asunto,
           propia=bool(ctx['aparte']), vista={'url': url, 'numero': numero, 'titulo': asunto, 'resumen': 'sin'})
    res.update(numero=numero, url=url)
    _leer_pr(pid, cwd, r, rama, numero)
    return f'PR {numero}' if numero else ''


def publicar(pid, cwd: str, datos: dict) -> Trabajo:
    """Validate what the dialog sent, build the steps and start."""
    destino = datos.get('destino')
    if destino not in ('commit', 'subir', 'pr'):
        raise Traba('destino', L('Falta elegir qué hacer con los cambios.', 'Choose what to do with the changes.'))
    rels = P.rels_validos(cwd, datos.get('archivos') or [])
    mensaje = str(datos.get('mensaje') or '').strip()[:8000]
    try:
        excluir = [int(x) for x in datos.get('excluir') or []][:50]
    except (TypeError, ValueError):
        raise Traba('ruta', L('La selección no es válida.', 'The selection is not valid.'))
    r = refs(cwd)
    if not r['head']:
        raise Traba('sin_versiones', L('Este proyecto todavía no guarda versiones.', 'This project does not save versions yet.'))
    if G.operacion_en_curso(cwd) and rels:
        raise P.traba_en_curso(cwd)
    if rels and not mensaje:
        raise Traba('mensaje', L('Contá en una línea qué cambia.', 'Say in one line what changes.'))
    if not rels and (destino == 'commit' or not (r['subir'] or datos.get('repo'))):
        if not (destino == 'pr' and not r['en_base']):
            raise Traba('nada', L('No hay nada elegido para publicar.', 'There is nothing selected to publish.'))
    if r['suelta'] and destino != 'pr':
        raise Traba('suelta', L('Esta copia no está en ninguna rama.', 'This copy is not on any branch.'),
                    L('Elegí «Pull request»: Jarvis crea la rama por vos.', 'Choose «Pull request»: Jarvis creates the branch for you.'))
    if rels and not P.tiene_identidad(cwd):
        raise Traba('identidad', G.texto_sin_identidad(), accion='identidad')

    ctx = {'pid': pid, 'cwd': cwd, 'destino': destino, 'rels': rels, 'mensaje': mensaje, 'excluir': excluir,
           'remoto': r['remoto'], 'rama': r['rama'], 'base': r['base'], 'aparte': False,
           'sin_revisar': datos.get('sin_revisar') is True, 'resultado': {}}
    pasos: list = [('revisar', L('Revisar que no salga ninguna clave', 'Check that no key gets out'), _paso_revisar)]
    guardar = ('guardar', L('Guardar los cambios', 'Save the changes'), _paso_guardar)

    if destino == 'commit':
        return lanzar(Trabajo(pid, cwd, 'publicar', ctx, pasos + [guardar]))

    if not r['remoto']:
        repo = datos.get('repo') if isinstance(datos.get('repo'), dict) else None
        nombre = str((repo or {}).get('nombre') or '').strip()
        if destino == 'pr' or not repo:
            raise Traba('sin_remoto', L('Este proyecto todavía no está en GitHub.', 'This project is not on GitHub yet.'))
        P.solo_raiz(cwd, L('Subirlo a GitHub sube todo el repositorio, no solo esta carpeta.',
                           'Putting it on GitHub uploads the whole repository, not just this folder.'))
        if not nombre_repo_valido(nombre):
            raise Traba('nombre', L('El nombre solo puede llevar letras, números, puntos y guiones.',
                                    'The name can only have letters, numbers, dots and dashes.'), accion='nombre')
        ctx['repo'] = {'nombre': nombre, 'privado': repo.get('privado') is not False}
        if rels:
            pasos.append(guardar)
        pasos.append(('repo', L('Crear el repositorio en GitHub', 'Create the repository on GitHub'), _paso_repo))
        pasos.append(('subir', L('Subir los archivos', 'Upload the files'), _paso_subir))
        return lanzar(Trabajo(pid, cwd, 'publicar', ctx, pasos))

    subir = ('subir', L('Subir a GitHub', 'Push to GitHub'), _paso_subir)
    abrir_pr = L('Abrir el pull request', 'Open the pull request') if puede_gh(r) else L('Preparar el pull request', 'Prepare the pull request')
    if destino == 'subir' or not r['en_base'] and not datos.get('sumar'):
        if rels:
            pasos.append(guardar)
        pasos.append(subir)
        if destino == 'pr':
            pasos.append(('pr', abrir_pr, _paso_pr))
        return lanzar(Trabajo(pid, cwd, 'publicar', ctx, pasos))

    # A PR from the base branch (or adding to one): on a side branch.
    ctx['aparte'] = True
    for p in registro(pid):                    # a try that never reached GitHub leaves nothing behind
        if p.get('estado') == 'LOCAL':
            s = G.sha(cwd, f"refs/heads/{p['rama']}")
            if s:
                G.git(cwd, 'update-ref', '-d', f"refs/heads/{p['rama']}", s)
            olvidar(pid, cwd, p['rama'])
    sumar = str(datos.get('sumar') or '')
    if not mensaje:
        ctx['mensaje'] = r['ultimo'] or 'Update'
    if sumar:
        if not any(p['rama'] == sumar for p in registro(pid)):
            raise Traba('sin_pr', L('Ese pull request ya no está abierto.', 'That pull request is no longer open.'))
        ctx.update(rama=sumar, sumar=True)
        pasos.append(('rama', L(f'Sumar los cambios a la rama {sumar}', f'Add the changes to the branch {sumar}'), _paso_rama))
    else:
        rama = str(datos.get('rama') or '') or P.slug_rama(ctx['mensaje'])
        if not G.rama_valida(cwd, rama):
            raise Traba('rama', L('Ese nombre de rama no es válido.', 'That branch name is not valid.'))
        ctx['rama'] = P.rama_libre(cwd, rama, r['remoto'])
        pasos.append(('rama', L(f"Crear la rama {ctx['rama']}", f"Create the branch {ctx['rama']}"), _paso_rama))
    pasos.append(subir)
    pasos.append(('pr', L('Actualizar el pull request', 'Update the pull request') if sumar
                  else abrir_pr, _paso_pr))
    return lanzar(Trabajo(pid, cwd, 'publicar', ctx, pasos))


def nombre_repo_valido(nombre: str) -> bool:
    import re
    return bool(re.fullmatch(r'(?:[A-Za-z0-9][A-Za-z0-9-]{0,38}/)?[A-Za-z0-9_.][A-Za-z0-9_.-]{0,99}', nombre or '')) \
        and nombre.split('/')[-1] not in ('.', '..')


# ─── A new version ───────────────────────────────────────────────────────────

def _paso_numero(ctx) -> str:
    c = P.subir_version(ctx['cwd'], ctx['ultimo'], ctx['version'])
    return c or ''


def _paso_etiquetar(ctx) -> str:
    """Tag + push of the base branch and the tag, together: if GitHub refuses,
    the tag is taken back so a retry (or another number) starts clean."""
    cwd, tag, rama = ctx['cwd'], ctx['version'], ctx['rama']
    texto = f"{tag}\n\n{ctx['notas']}".strip()
    rc, out, err = G.git(cwd, 'tag', '-a', '--cleanup=whitespace', '-F', '-', '--', tag, 'HEAD', entrada=texto + '\n', timeout=60)
    if rc != 0:
        raise P.explicar(G.error_git(out, err, 'git tag'))
    try:
        P.empujar(cwd, ctx['remoto'], f'refs/heads/{rama}:refs/heads/{rama}', f'refs/tags/{tag}:refs/tags/{tag}', atomico=True)
    except Traba:
        G.git(cwd, 'tag', '-d', '--', tag)
        raise
    ctx['resultado'].update(version=tag, repo_url=(ctx['host'] or {}).get('web') or '')
    return tag


def _paso_release(ctx) -> str:
    cwd, tag, host = ctx['cwd'], ctx['version'], ctx['host']
    if not host or host['tipo'] != 'github':
        return ''
    if not github.conectado(host['host']):
        from urllib.parse import quote
        ctx['resultado']['abrir_url'] = f"{host['web']}/releases/new?tag={quote(tag)}&title={quote(tag)}&body={quote(ctx['notas'][:3000])}"
        return ''
    rc, out, err = github.gh_con(cwd, ['release', 'create', tag, '-R', host['gh_repo'], '--title', tag, '--notes-file', '-'],
                                 ['--verify-tag'], entrada=ctx['notas'] or tag)
    if rc != 0 and 'already exists' not in err:
        raise P.explicar(G.error_git(out, err, 'gh release create'), gh_instalado=True)
    ctx['resultado']['url'] = f"{host['web']}/releases/tag/{tag}"
    return ''


def publicar_version(pid, cwd: str, datos: dict) -> Trabajo:
    version = str(datos.get('version') or '').strip()
    if not P.partir_version(version):
        raise Traba('version', L('La versión tiene que ser como v1.2.3.', 'The version has to look like v1.2.3.'))
    P.solo_raiz(cwd, L('Una versión marca todo el repositorio, no solo esta carpeta.',
                       'A version tags the whole repository, not just this folder.'))
    r = refs(cwd)
    if not r['head'] or not r['remoto']:
        raise Traba('sin_remoto', L('Este proyecto todavía no está en GitHub.', 'This project is not on GitHub yet.'))
    if r['rama'] != r['base']:
        raise Traba('rama', L(f"Las versiones salen de {r['base']} y ahora estás en {r['rama'] or '—'}.",
                              f"Versions come out of {r['base']} and you are on {r['rama'] or '—'} now."))
    if G.salida(cwd, 'tag', '--list', version):
        raise Traba('version', L(f'La versión {version} ya existe.', f'Version {version} already exists.'))
    if r['traer']:
        raise Traba('atras', L('GitHub tiene cambios que esta computadora no tiene.', 'GitHub has changes this computer does not have.'),
                    L('Traelos primero.', 'Get them first.'), 'traer')
    if G.operacion_en_curso(cwd):
        raise P.traba_en_curso(cwd)
    if not P.tiene_identidad(cwd):
        raise Traba('identidad', G.texto_sin_identidad(), accion='identidad')
    ultimo = P.ultima_version(cwd)
    ctx = {'pid': pid, 'cwd': cwd, 'destino': 'version', 'rels': [], 'remoto': r['remoto'], 'rama': r['rama'], 'host': r['host'],
           'version': version, 'ultimo': ultimo, 'notas': str(datos.get('notas') or '').strip()[:20000],
           'sin_revisar': datos.get('sin_revisar') is True, 'resultado': {}}
    pasos: list = [('revisar', L('Revisar que no salga ninguna clave', 'Check that no key gets out'), _paso_revisar)]
    vieja, nueva = P.partir_version(ultimo), P.partir_version(version)
    if vieja:
        cambia, _ = P.archivos_version(cwd, '.'.join(map(str, vieja[1:])), '.'.join(map(str, nueva[1:])))
        if cambia:
            pasos.append(('numero', L(f"Cambiar la versión en {', '.join(cambia)}", f"Update the version in {', '.join(cambia)}"), _paso_numero))
    pasos.append(('etiqueta', L(f'Marcar {version} y subirla', f'Tag {version} and push it'), _paso_etiquetar))
    if r['host'] and r['host']['tipo'] == 'github':
        pasos.append(('release', L('Publicar la versión en GitHub', 'Publish the release on GitHub'), _paso_release))
    return lanzar(Trabajo(pid, cwd, 'version', ctx, pasos))
