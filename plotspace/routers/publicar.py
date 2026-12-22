"""«Publicar»: from the changed files to GitHub (core/publicar_flujo.py).

Every answer is 200 with `ok`; a refusal carries `error` = {codigo, texto, hacer,
accion, archivos, salida} (core/publicar.Traba) so the dialog can say what
happened and offer the way out. The handlers that run git/gh are plain `def`:
FastAPI runs them in the threadpool.
"""
import asyncio
import os
import re
from functools import wraps

from fastapi import APIRouter, Body, HTTPException, Query

from plotspace.core import agentes_motores, github
from plotspace.core import git_repo as G
from plotspace.core import pedir_agente
from plotspace.core import publicar as P
from plotspace.core import publicar_flujo as F
from plotspace.core.idioma_ui import L, actual
from plotspace.core.publicar import Traba
from plotspace.routers import review

router = APIRouter(prefix='/api/projects/{project_id}/publicar', tags=['publicar'])


def _con_trabas(fn):
    @wraps(fn)
    def envuelta(*a, **kw):
        try:
            return {'ok': True, **(fn(*a, **kw) or {})}
        except Traba as t:
            return {'ok': False, 'error': t.dict()}
    return envuelta


def _cuerpo(body) -> dict:
    return body if isinstance(body, dict) else {}


@router.get('/estado')
def ver_estado(project_id: int):
    """The top bar's and «Cambios»'s poll (10 s): local, no network."""
    return F.estado(project_id, review._ruta_proyecto(project_id))


@router.post('/refrescar')
def refrescar(project_id: int, body: dict = Body(default=None)):
    """git fetch + the state of the pull requests (at most once a minute unless
    `forzar`), then the state."""
    cwd = review._ruta_proyecto(project_id)
    if not G.es_repo(cwd):
        return F.estado(project_id, cwd)
    r = F.refrescar(project_id, cwd, _cuerpo(body).get('forzar') is True)
    return {**F.estado(project_id, cwd), 'error_red': r['error']}


@router.get('/preparar')
def preparar(project_id: int):
    """Everything the dialog shows when it opens."""
    cwd = review._ruta_proyecto(project_id)
    est = F.estado(project_id, cwd)
    carpeta = os.path.basename(cwd.rstrip('/')) or 'proyecto'
    base = {'estado': est, 'gh': F.gh_estado(fresco=True), 'identidad': P.tiene_identidad(cwd),
            'repo_sugerido': re.sub(r'[^A-Za-z0-9._-]+', '-', carpeta).strip('-') or 'proyecto'}
    if not est['git'] or est.get('nuevo') or P.sin_versiones(cwd):
        return {**base, 'sin_versiones': True, 'tiene_ignore': os.path.exists(os.path.join(cwd, '.gitignore'))}
    r = F.refs(cwd)
    commits = []
    if r['remoto']:
        txt = G.salida(cwd, 'log', '-n', '30', '--format=%h%x1f%s', 'HEAD', '--not', f"--remotes={r['remoto']}")
        commits = [dict(zip(('sha', 'asunto'), G.limpio(l).split('\x1f', 1))) for l in txt.split('\n') if '\x1f' in l]
    ramas = G.salida(cwd, 'for-each-ref', '--format=%(refname)', 'refs/heads', f"refs/remotes/{r['remoto'] or 'origin'}").split('\n')
    quitar = ('refs/heads/', f"refs/remotes/{r['remoto'] or 'origin'}/")
    nombres = {n[len(q):] for n in ramas for q in quitar if n.startswith(q)} - {'HEAD'}
    asuntos = [a for a in G.salida(cwd, 'log', '-n', '10', '--no-merges', '--format=%s').split('\n') if a]
    info = github._infos.get(r['host']['gh_repo'])[1] if r['host'] and r['host']['gh_repo'] in github._infos else {}
    raiz, pre = G.lugar(cwd)
    locales = G.cambiados_entre(raiz, G.salida(cwd, 'merge-base', 'HEAD', f"refs/remotes/{r['remoto']}/{r['base']}") or 'HEAD', 'HEAD') \
        if commits else {}
    locales = [a[len(pre):] for a in locales if a.startswith(pre)]
    return {**base, 'grupos': review.listar(project_id, cwd)['grupos'], 'commits': commits, 'archivos_locales': locales[:2000],
            'prs': F.abiertas(project_id, cwd), 'ramas': sorted(nombres)[:2000], 'en_curso': G.operacion_en_curso(cwd),
            'publico': info.get('publico'), 'con_claude': agentes_motores.instalado('claude'),
            # How this project writes its messages: the language, and «feat: …» or plain words.
            'mensajes': {'es': P.en_espanol(asuntos, actual() == 'es'), 'tipos': P.con_tipos(asuntos)}}


@router.get('/visibilidad')
def visibilidad(project_id: int):
    """Is the GitHub repo public? (asks GitHub; the dialog fills it in later)."""
    cwd = review._ruta_proyecto(project_id)
    r = F.refs(cwd)
    if not F.puede_gh(r):
        return {'publico': None}
    return {'publico': github.info_repo(cwd, r['host']['gh_repo']).get('publico')}


@router.post('/sugerir')
async def sugerir(project_id: int, body: dict = Body(default=None)):
    """A commit message from the real diff. Only on click: it spends a little of the
    Claude subscription (one short tool-less call to the small model). → {mensaje}"""
    cwd = await asyncio.to_thread(review._ruta_proyecto, project_id)

    def armar():
        rels = P.rels_validos(cwd, _cuerpo(body).get('archivos') or [])
        if not rels:
            raise Traba('nada', L('Elegí al menos un archivo.', 'Choose at least one file.'))
        asuntos = G.salida(cwd, 'log', '-n', '10', '--no-merges', '--format=%s').split('\n')
        return P.prompt_mensaje(cwd, rels, P.en_espanol(asuntos, actual() == 'es'))

    try:
        prompt = await asyncio.to_thread(armar)
    except Traba as t:
        return {'ok': False, 'error': t.dict()}
    from plotspace.core import agentes
    try:
        r = await agentes.consulta_breve({'id': 0, 'cli': 'claude'}, P.SISTEMA_MENSAJE, prompt, timeout=60)
    except Exception as e:
        r = {'ok': False, 'error': str(e)}
    texto = P.limpiar_mensaje(r.get('texto')) if r.get('ok') else ''
    if texto:
        return {'ok': True, 'mensaje': texto}
    print(f"[publicar] no message from Claude: {r.get('error') or 'empty answer'}")
    return {'ok': False, 'error': Traba('sin_ia', L('Claude no pudo escribirlo.', "Claude couldn't write it."),
                                        L('Quedó el mensaje que había.', 'The message stays as it was.')).dict()}


@router.post('')
def publicar(project_id: int, body: dict = Body(default=None)):
    """Start publishing. body: {destino: commit|subir|pr, archivos, excluir: [terminal
    ids whose changes stay out], mensaje, rama?, sumar?: branch of an open PR,
    repo?: {nombre, privado}, sin_revisar?}. → the job (poll /trabajo)."""
    cwd = review._ruta_proyecto(project_id)
    try:
        return {'ok': True, 'trabajo': F.publicar(project_id, cwd, _cuerpo(body)).dict()}
    except Traba as t:
        return {'ok': False, 'error': t.dict()}


@router.get('/trabajo')
def ver_trabajo(project_id: int):
    t = F.trabajo(project_id)
    return {'trabajo': t.dict() if t else None}


@router.post('/trabajo/reintentar')
@_con_trabas
def reintentar(project_id: int, body: dict = Body(default=None)):
    """Go on from the failed step. body: {sin_revisar?, repo?: {nombre, privado}}."""
    b, cambios = _cuerpo(body), {}
    if b.get('sin_revisar') is True:
        cambios['sin_revisar'] = True
    if isinstance(b.get('repo'), dict):
        nombre = str(b['repo'].get('nombre') or '').strip()
        if not F.nombre_repo_valido(nombre):
            raise Traba('nombre', L('El nombre solo puede llevar letras, números, puntos y guiones.',
                                    'The name can only have letters, numbers, dots and dashes.'), accion='nombre')
        cambios['repo'] = {'nombre': nombre, 'privado': b['repo'].get('privado') is not False}
    return {'trabajo': F.reintentar(project_id, cambios).dict()}


@router.post('/traer')
@_con_trabas
def traer(project_id: int):
    """Bring what GitHub has, keeping everyone's uncommitted files."""
    cwd = review._ruta_proyecto(project_id)
    r = F.traer(project_id, cwd)
    return {**r, 'estado': F.estado(project_id, cwd)}


@router.get('/pr/{numero}')
@_con_trabas
def ver_pr(project_id: int, numero: int):
    cwd = review._ruta_proyecto(project_id)
    return {'pr': F.ver(project_id, cwd, numero), 'estado': F.estado(project_id, cwd)}


@router.post('/pr/{numero}/mezclar')
@_con_trabas
def mezclar(project_id: int, numero: int, body: dict = Body(default=None)):
    return F.mezclar(project_id, review._ruta_proyecto(project_id), numero, str(_cuerpo(body).get('sha') or ''))


@router.post('/pedir')
async def pedir(project_id: int, body: dict = Body(default=None)):
    """Hand a problem to an agent. body: {motivo: check|conflicto, pr?, check?,
    archivos?, terminal_id | cli}. The log of the check is fetched here."""
    b = _cuerpo(body)
    cwd = await asyncio.to_thread(review._ruta_proyecto, project_id)

    def armar():
        r = F.refs(cwd)
        if b.get('motivo') == 'conflicto':
            # The clash can be outside the project's folder: they come as `../api/x.py`.
            raiz, pre = G.lugar(cwd)
            crudos = b.get('archivos') if isinstance(b.get('archivos'), list) else []
            archivos = [G.de_proyecto(pre, a) for a in P.rels_validos(raiz, [os.path.normpath(pre + str(a)) for a in crudos])]
            return pedir_agente.prompt_conflicto(f"{r['remoto']}/{r['rama']}", archivos), L('Juntar lo nuevo', 'Merge the latest')
        fila = next((p for p in F.registro(project_id) if p.get('numero') == b.get('pr')), None)
        check = next((c for c in ((fila or {}).get('vista') or {}).get('checks') or [] if c['id'] == b.get('check')), None)
        if not check:
            raise Traba('sin_check', L('Ese check ya no está.', 'That check is gone.'))
        repo, _ = F.destino_pr(cwd, r)
        return (pedir_agente.prompt_check(F._vista(fila), check, github.log_de_check(cwd, repo, check), r['en_base']),
                L(f"Arreglar {check['nombre']}", f"Fix {check['nombre']}")[:40])

    try:
        texto, nombre = await asyncio.to_thread(armar)
    except Traba as t:
        return {'ok': False, 'error': t.dict()}
    if b.get('cli'):
        term, motivo = await pedir_agente.abrir_con_tarea(project_id, str(b['cli']), nombre, texto)
        ok, quien = bool(term), (term or {}).get('nombre') or ''
    else:
        try:
            tid = int(b.get('terminal_id'))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail='terminal_id')
        ok, quien, motivo = await pedir_agente.enviar(project_id, tid, texto)
    return {'ok': ok, 'terminal': quien, **({} if ok else {'error': Traba('no_entregado', motivo).dict()})}


@router.get('/version')
@_con_trabas
def ver_version(project_id: int):
    cwd = review._ruta_proyecto(project_id)
    P.solo_raiz(cwd, L('Una versión marca todo el repositorio, no solo esta carpeta.',
                       'A version tags the whole repository, not just this folder.'))
    r = F.refs(cwd)
    info = P.version_info(cwd)
    vieja = P.partir_version(info['ultimo'])
    cambia, sucios = P.archivos_version(cwd, '.'.join(map(str, vieja[1:])), '0.0.0') if vieja else ({}, [])
    return {**info, 'archivos': list(cambia), 'sucios': sucios, 'estado': F.estado(project_id, cwd),
            'gh': F.gh_estado(), 'publico': github.info_repo(cwd, r['host']['gh_repo']).get('publico') if F.puede_gh(r) else None}


@router.post('/version')
@_con_trabas
def publicar_version(project_id: int, body: dict = Body(default=None)):
    return {'trabajo': F.publicar_version(project_id, review._ruta_proyecto(project_id), _cuerpo(body)).dict()}


@router.post('/iniciar')
@_con_trabas
def iniciar(project_id: int):
    """«Empezar a guardar versiones»: git init, .gitignore, first commit."""
    cwd = review._ruta_proyecto(project_id)
    return {**P.empezar(cwd), 'estado': F.estado(project_id, cwd)}


@router.post('/identidad')
@_con_trabas
def identidad(project_id: int, body: dict = Body(default=None)):
    b = _cuerpo(body)
    P.fijar_identidad(review._ruta_proyecto(project_id), b.get('nombre'), b.get('email'))


@router.post('/remoto')
@_con_trabas
def enlazar_remoto(project_id: int, body: dict = Body(default=None)):
    """Connect a repository that already exists (pasted link)."""
    from plotspace.core import git_clonar
    cwd = review._ruta_proyecto(project_id)
    url = git_clonar.url_clonable(_cuerpo(body).get('url'))
    if not url:
        raise Traba('link', L('Ese link no parece de un repositorio.', "That link doesn't look like a repository."))
    if G.remoto(cwd):
        raise Traba('link', L('Este proyecto ya está conectado a un repositorio.', 'This project is already connected to a repository.'))
    P.solo_raiz(cwd, L('Conectarlo a GitHub conecta todo el repositorio, no solo esta carpeta.',
                       'Connecting it to GitHub connects the whole repository, not just this folder.'))
    rc, out, err = G.git(cwd, 'remote', 'add', '--', 'origin', url)
    if rc != 0:
        raise P.explicar(G.error_git(out, err, 'git remote add'))
    P.bajar(cwd, 'origin')
    return {'estado': F.estado(project_id, cwd)}


@router.post('/conectar')
async def conectar(project_id: int):
    """Open a terminal that installs `gh` if it's missing and signs in to GitHub.
    The command is built here: the browser never sends one."""
    from plotspace.routers import terminals
    est = await asyncio.to_thread(F.gh_estado, True)
    comando = github.COMANDO_CONECTAR
    if not est['instalado']:
        if not est['instalar']:
            return {'ok': False, 'url': 'https://cli.github.com',
                    'error': Traba('instalar_gh', L('No sé cómo instalar GitHub CLI en esta computadora.',
                                                    "I don't know how to install GitHub CLI on this computer."),
                                   L('Bajalo de cli.github.com y volvé a intentar.', 'Get it from cli.github.com and try again.')).dict()}
        comando = f"{est['instalar']} && {comando}"
    lote = terminals.TerminalBatchCreate(
        terminales=[terminals.TerminalBatchItem(nombre=L('Conectar GitHub', 'Connect GitHub'), tipo_ia='manual')], comando=comando)
    try:
        filas = await terminals.crear_terminales_batch(project_id, lote)
    except HTTPException as e:
        return {'ok': False, 'error': Traba('terminal', str(e.detail)).dict()}
    return {'ok': True, 'terminal': filas[0]}


@router.get('/gh')
def ver_gh(project_id: int, fresco: bool = Query(default=False)):
    """Is GitHub connected on this computer? (polled only after «Conectar»)."""
    return F.gh_estado(fresco)
