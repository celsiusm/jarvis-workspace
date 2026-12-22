"""Past conversations of a project's folder, to pick one up in a new terminal.

Read on demand from what the CLIs keep: the head of each file (who ran it, the first message) and its tail (the title).
Those of a script (`claude -p`, `codex exec`, a sub-agent) are not the person's. Everything here blocks."""
import glob
import json
import os
import re
from datetime import datetime, timezone

from plotspace.core import codex_rollout
from plotspace.core.conversacion import vinculo
from plotspace.core.conversacion.lectores import LECTORES

LIMITE = 40
_CABEZA, _COLA = 200_000, 60_000
_MIRAR = 400                   # files looked at, newest first: a folder can have thousands
_TITULO = 90
_leidas: dict = {}             # path → (mtime, size, title or None)


def _corto(s) -> str:
    s = ' '.join(str(s or '').split())
    return s if len(s) <= _TITULO else s[:_TITULO - 1].rstrip() + '…'


def _filas(datos: bytes):
    for l in datos.splitlines():
        try:
            o = json.loads(l)
        except ValueError:
            continue
        if isinstance(o, dict):
            yield o


def _titulo(ruta: str, cli: str, nombres: dict):
    """The title of a session, or None if nobody talked in it or it was not the person's."""
    with open(ruta, 'rb') as f:
        cabeza = f.read(_CABEZA)
        f.seek(max(0, os.fstat(f.fileno()).st_size - _COLA))
        cola = f.read()
    lector, primero = LECTORES[cli](), ''
    for o in _filas(cabeza):
        if str(o.get('entrypoint') or '').startswith('sdk'):
            return None
        try:
            ops = lector.fila(o)
        except Exception:
            continue
        primero = next((op['item'].get('texto') for op in ops if (op.get('item') or {}).get('tipo') == 'persona'), '')
        if primero:
            break
    puesto = automatico = ultimo = ''
    if cli == 'claude':
        for o in _filas(cola):
            puesto = o.get('customTitle') or puesto
            automatico = o.get('aiTitle') or automatico
            ultimo = o.get('lastPrompt') or ultimo
    return _corto(puesto or nombres.get(ruta) or automatico or primero or ultimo) or None


def _con_titulo(ruta: str, cli: str, nombres: dict):
    e = os.stat(ruta)
    v = _leidas.get(ruta)
    if not v or v[:2] != (e.st_mtime, e.st_size):
        if len(_leidas) > 2000:
            _leidas.clear()
        v = _leidas[ruta] = (e.st_mtime, e.st_size, _titulo(ruta, cli, nombres))
    return v[2]


def _de_claude(proyecto: str) -> list:
    """[(id, path)] of the sessions Claude Code opened in that folder (it names the folder after the path)."""
    out = {}
    for r in {proyecto, os.path.realpath(proyecto)}:
        carpeta = os.path.join(vinculo.raiz_claude(), re.sub(r'[^A-Za-z0-9]', '-', r))
        for f in glob.glob(os.path.join(glob.escape(carpeta), '*.jsonl')):
            i = os.path.basename(f)[:-6]
            if vinculo.es_uuid(i):
                out[i] = f
    return list(out.items())


def home_codex() -> str:
    """The CODEX_HOME a new terminal gets: `codex resume` only finds what is in it."""
    from plotspace.core import cli_accounts
    return cli_accounts.codex_home_activo() or os.path.join(os.path.expanduser('~'), '.codex')


def en_home_codex(sesion) -> bool:
    return vinculo.es_uuid(sesion) and bool(glob.glob(os.path.join(
        glob.escape(home_codex()), 'sessions', '*', '*', '*', f'rollout-*{sesion}.jsonl')))


def _de_codex(proyecto: str) -> list:
    suyas = {proyecto, os.path.realpath(proyecto)}
    out = []
    for r in glob.glob(os.path.join(glob.escape(home_codex()), 'sessions', '*', '*', '*', 'rollout-*.jsonl')):
        m = codex_rollout.leer_meta(r)
        if m and m['cwd'] in suyas and m['origen'] in ('cli', 'vscode') and vinculo.es_uuid(m['id']):
            out.append((m['id'], r))
    return out


def _nombres_codex() -> dict:
    """{session id: the name Codex or the person gave it}. The last line of each one wins."""
    try:
        with open(os.path.join(home_codex(), 'session_index.jsonl'), 'rb') as f:
            return {o['id']: o['thread_name'] for o in _filas(f.read()) if o.get('id') and o.get('thread_name')}
    except OSError:
        return {}


def _abiertas() -> dict:
    """{session: terminal}. One that was just closed counts while its CLI is still running (it can be undone)."""
    from plotspace.core import liveness
    from plotspace.core.database import get_db
    vivas = liveness.panes_ahora(forzar=True) or {}
    conn = get_db()
    try:
        filas = conn.execute('SELECT id, session_uuid, activa FROM terminals WHERE session_uuid IS NOT NULL ORDER BY activa').fetchall()
    finally:
        conn.close()
    return {f['session_uuid']: f['id'] for f in filas if f['activa'] or f['id'] in vivas}


def listar(proyecto: str) -> list:
    """[{id, cli, titulo, ts, abierta?: terminal id}], newest first."""
    por_id = _nombres_codex()
    codex = _de_codex(proyecto)
    nombres = {r: por_id[i] for i, r in codex if i in por_id}
    todas = []
    for cli, lista in (('claude', _de_claude(proyecto)), ('codex', codex)):
        for i, r in lista:
            try:
                todas.append((os.stat(r).st_mtime, i, cli, r))
            except OSError:
                pass
    abiertas, out = _abiertas(), []
    for ts, i, cli, r in sorted(todas, reverse=True)[:_MIRAR]:
        try:
            titulo = _con_titulo(r, cli, nombres)
        except OSError:
            continue
        if titulo:
            out.append({'id': i, 'cli': cli, 'titulo': titulo, 'ts': datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec='seconds'),
                        **({'abierta': abiertas[i]} if i in abiertas else {})})
            if len(out) >= LIMITE:
                break
    return out


def se_puede_seguir(proyecto: str, cli: str, sesion: str) -> str:
    """'' if a new terminal of that CLI can pick up the session; `no_existe` or `abierta` if not."""
    lista = {'claude': _de_claude, 'codex': _de_codex}.get(cli)
    if not lista or not vinculo.es_uuid(sesion) or sesion not in dict(lista(proyecto)):
        return 'no_existe'
    return 'abierta' if sesion in _abiertas() else ''
