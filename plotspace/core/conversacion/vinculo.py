"""Which transcript belongs to which terminal.

Claude Code says it itself: its hooks carry the session id, and `~/.claude/sessions/<pid>.json` names the tmux session
it runs in (undocumented, so it only corrects or completes the first). Codex keeps its rollout open while it lives:
the process tree of the pane answers without hooks. Everything here blocks: call it from a thread."""
import glob
import json
import os
import re
import time

from plotspace.core.database import get_db

_UUID = re.compile(r'^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$', re.I)
_ROLLOUT = re.compile(r'rollout-.*-([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.jsonl$', re.I)

_rutas: dict = {}              # session id → path, once the file exists


def es_uuid(s) -> bool:
    return bool(_UUID.match(s or ''))


def raiz_claude() -> str:
    return os.path.join(os.path.expanduser('~'), '.claude', 'projects')


def homes_codex() -> list:
    """Every CODEX_HOME a terminal of ours can use: the person's and one per account."""
    homes = {os.path.join(os.path.expanduser('~'), '.codex')}
    try:
        from plotspace.core import cli_accounts
        activo = cli_accounts.codex_home_activo()
        if activo:
            homes.add(activo)
    except Exception:
        pass
    return sorted(h for h in homes if os.path.isdir(os.path.join(h, 'sessions')))


# ─── Session ↔ terminal ──────────────────────────────────────────────────────

def guardar(terminal_id: int, sesion: str) -> bool:
    """Keeps the live session of a terminal (its CLI resumes THAT one after a reboot). True if it changed."""
    if not es_uuid(sesion):
        return False
    conn = get_db()
    try:
        n = conn.execute("UPDATE terminals SET session_uuid = ? WHERE id = ? AND COALESCE(session_uuid, '') <> ?",
                         (sesion, terminal_id, sesion)).rowcount
        conn.commit()
        return n > 0
    finally:
        conn.close()


def ficha(terminal_id: int):
    """{cli, sesion, ruta_proyecto, project_id, nombre} of an active terminal, or None."""
    conn = get_db()
    try:
        f = conn.execute('SELECT t.nombre, t.tipo_ia, t.session_uuid, t.project_id, p.ruta FROM terminals t '
                         'JOIN projects p ON p.id = t.project_id WHERE t.id = ? AND t.activa = 1',
                         (terminal_id,)).fetchone()
    finally:
        conn.close()
    if not f:
        return None
    return {'cli': (f['tipo_ia'] or '').lower(), 'sesion': f['session_uuid'], 'ruta_proyecto': f['ruta'],
            'project_id': f['project_id'], 'nombre': f['nombre']}


def ruta_de(cli: str, sesion):
    """The transcript of a session, or None while its CLI hasn't written it (nothing was said yet)."""
    if not es_uuid(sesion):
        return None
    r = _rutas.get(sesion)
    if r and os.path.exists(r):
        return r
    if cli == 'claude':
        encontrados = glob.glob(os.path.join(raiz_claude(), '*', sesion + '.jsonl'))
    elif cli == 'codex':
        encontrados = [r for h in homes_codex()
                       for r in glob.glob(os.path.join(h, 'sessions', '*', '*', '*', f'rollout-*{sesion}.jsonl'))]
    else:
        return None
    if not encontrados:
        return None
    if len(_rutas) > 500:
        _rutas.clear()
    _rutas[sesion] = max(encontrados, key=lambda x: os.stat(x).st_mtime)
    return _rutas[sesion]


# ─── Processes ───────────────────────────────────────────────────────────────

_arbol = (0.0, {})


def _hijos() -> dict:
    """{ppid: [pid]} of the machine (Linux). {} where there is no /proc."""
    global _arbol
    if _arbol[1] and time.monotonic() - _arbol[0] < 2.0:
        return _arbol[1]
    m = {}
    try:
        for n in os.listdir('/proc'):
            if n.isdigit():
                try:
                    with open(f'/proc/{n}/stat', 'rb') as f:
                        m.setdefault(int(f.read().rsplit(b')', 1)[1].split()[1]), []).append(int(n))
                except (OSError, IndexError, ValueError):
                    pass
    except OSError:
        pass
    _arbol = (time.monotonic(), m)
    return m


def descendientes(pid) -> list:
    """The process and everything under it."""
    if not pid:
        return []
    m, out, cola = _hijos(), [], [pid]
    while cola and len(out) < 400:
        p = cola.pop()
        out.append(p)
        cola += m.get(p, [])
    return out


def _pid_del_pane(terminal_id: int):
    from plotspace.core.terminal_backend import backend
    try:
        return backend().pid_de_terminal(terminal_id)
    except Exception:
        return None


def rollouts_abiertos(terminal_id: int) -> list:
    """[(session id, path)] of the rollouts that the Codex of this terminal holds open, oldest first: the person's
    session, then those it opened itself (a review, a sub-agent)."""
    vistos = set()
    for pid in descendientes(_pid_del_pane(terminal_id)):
        try:
            fds = os.listdir(f'/proc/{pid}/fd')
        except OSError:
            continue
        for fd in fds:
            try:
                r = os.readlink(f'/proc/{pid}/fd/{fd}')
            except OSError:
                continue
            m = _ROLLOUT.search(r)
            if m:
                vistos.add((os.path.basename(r), m.group(1), r))
    return [v[1:] for v in sorted(vistos)]


def rollout_abierto(terminal_id: int):
    return next(iter(rollouts_abiertos(terminal_id)), None)


def estado_de(archivo):
    """idle | busy | waiting, from Claude Code's file about its own process; None = it doesn't say."""
    if not archivo:
        return None
    try:
        with open(archivo, encoding='utf-8') as f:
            e = json.load(f).get('status')
        return e if e in ('idle', 'busy', 'waiting') else None
    except (OSError, ValueError, AttributeError):
        return None


def sesion_viva_claude(terminal_id: int):
    """(session id, path of the file where Claude Code describes the live process of this terminal), or None."""
    from plotspace.core.terminal_backend import backend
    marca = backend().nombre_sesion(terminal_id) + ':'
    mejor = None
    for r in glob.glob(os.path.join(os.path.expanduser('~'), '.claude', 'sessions', '*.json')):
        try:
            with open(r, encoding='utf-8') as f:
                d = json.load(f)
        except (OSError, ValueError):
            continue
        if not isinstance(d, dict) or not str(d.get('tmux') or '').startswith(marca) or not es_uuid(d.get('sessionId')):
            continue
        if str(d.get('entrypoint') or '').startswith('sdk'):       # a `claude -p` that the agent runs in its own pane
            continue
        if mejor is None or (d.get('startedAt') or 0) > (mejor[0].get('startedAt') or 0):
            mejor = (d, r)
    if not mejor:
        return None
    arbol = descendientes(_pid_del_pane(terminal_id))
    if len(arbol) > 1 and mejor[0].get('pid') not in arbol:    # a file left by a process that is gone
        return None
    return mejor[0]['sessionId'], mejor[1]


def actual(terminal_id: int, cli: str, sesion_guardada=None) -> dict:
    """{sesion, ruta, archivo} of a terminal right now, saving the session if it moved. `ruta` None = nothing was
    said yet; `archivo` is where Claude Code tells what it is doing."""
    viva, ruta, archivo = None, None, None
    if cli == 'claude':
        viva, archivo = sesion_viva_claude(terminal_id) or (None, None)
    elif cli == 'codex':
        viva, ruta = rollout_abierto(terminal_id) or (None, None)
    if viva and viva != sesion_guardada:
        guardar(terminal_id, viva)
    sesion = viva or sesion_guardada
    return {'sesion': sesion, 'ruta': ruta or ruta_de(cli, sesion), 'archivo': archivo}


# ─── A witness for the sender ────────────────────────────────────────────────

def testigo(terminal_id: int, cli: str):
    """→ f() → True once the transcript has a message from the person written after now (a CLI without hooks)."""
    from plotspace.core.conversacion.lectores import LECTORES
    guardada = (ficha(terminal_id) or {}).get('sesion')
    st = {'t': 0.0, 'ruta': None, 'pos': 0, 'lector': LECTORES[cli]()}
    a = actual(terminal_id, cli, guardada)
    if a['ruta']:
        st['ruta'], st['pos'] = a['ruta'], os.path.getsize(a['ruta'])

    def hay() -> bool:
        if not st['ruta']:
            if time.monotonic() - st['t'] < 0.5:
                return False
            st['t'] = time.monotonic()
            st['ruta'] = actual(terminal_id, cli, guardada)['ruta']
            if not st['ruta']:
                return False
        try:
            with open(st['ruta'], 'rb') as fh:
                fh.seek(st['pos'])
                datos = fh.read()
        except OSError:
            return False
        fin = datos.rfind(b'\n') + 1
        st['pos'] += fin
        for l in datos[:fin].splitlines():
            try:
                ops = st['lector'].fila(json.loads(l))
            except Exception:
                continue
            if any((op.get('item') or {}).get('tipo') == 'persona' for op in ops):
                return True
        return False
    return hay
