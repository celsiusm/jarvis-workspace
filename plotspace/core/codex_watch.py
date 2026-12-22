# plotspace/core/codex_watch.py
"""Follows what the Codex of each terminal writes, so its edits count like anyone's (ownership, collisions, LIVE.md).

Codex edits with `apply_patch`, which no hook reports, but it writes every edit in the rollout of its session (see
codex_rollout.py). This poller reads the new lines and sends each edit through the same `swarm_op` as the other CLIs.

WHICH ROLLOUT IS WHOSE. A Codex process keeps its rollout open while it lives, so the process tree of the pane says it
exactly, and that session id is saved: after a reboot the terminal comes back with ITS conversation. Where that can't
be read (no /proc, or a background Codex shared by all the terminals), folder + time is the best guess.
That shared process also gives every terminal the environment of the first one, so Jarvis asks for one per terminal
(`con_opciones`) in the versions that have it.

State lives in memory. Off with CODEX_WATCH=off.
"""
import asyncio
import glob
import os
import re
import shutil
import subprocess
import time

from plotspace.core import codex_rollout as cr
from plotspace.core.database import get_db

INTERVALO_S = 4
CODEX_WATCH_ENV = 'CODEX_WATCH'


# ─── Pura: correlación rollout↔terminal ──────────────────────────────────────

def asignar_rollouts(rollouts, terminales):
    """{rollout_path: tid}. Empareja por cwd; desempata por cercanía temporal
    (|rollout.ts - terminal.creada_ts|); one-to-one (cada rollout a un terminal,
    cada terminal a su sesión ACTUAL — la más cercana a su creación). Puro."""
    pares = []
    for r in rollouts or ():
        rc, rp, rts = r.get('cwd'), r.get('path'), r.get('ts') or 0
        if not rc or not rp:
            continue
        for t in terminales or ():
            if t.get('cwd') == rc:
                pares.append((abs(rts - (t.get('creada_ts') or 0)), rp, t['tid']))
    pares.sort(key=lambda x: x[0])
    asign, usados = {}, set()
    for _, rp, tid in pares:
        if rp in asign or tid in usados:
            continue
        asign[rp] = tid
        usados.add(tid)
    return asign


def ops_nuevas_de_rollout(path, offset):
    """(ops, nuevo_offset). ops = [(ruta, antes, despues, sobrescritura)] de las
    ediciones nuevas desde `offset` (bytes). Lee SOLO líneas completas (hasta
    el último '\\n'); binario + errors='replace' — una línea a medias o un seek a
    mitad de un char multibyte no rompe el ciclo (misma lección que el mailbox)."""
    try:
        with open(path, 'rb') as f:
            f.seek(offset)
            data = f.read()
    except OSError:
        return [], offset
    fin = data.rfind(b'\n')
    if fin < 0:
        return [], offset
    completo = data[:fin + 1]
    ops = []
    for linea in completo.decode('utf-8', errors='replace').splitlines():
        ch = cr.patch_changes(cr.parse_linea(linea))
        if not ch:
            continue
        for o in cr.changes_a_ops(ch):
            ops.append((o['path'], o['antes'], o['despues'], o['sobrescritura']))
    return ops, offset + len(completo)


# ─── One Codex per terminal ──────────────────────────────────────────────────

_SIN_SERVICIO = '--disable daemon_auto_start'
_conocidos: dict = {}          # (binary, mtime) → does it have that option? An unknown one makes Codex exit


def con_opciones(comando, env=None, path=None):
    """The command that opens Codex, with the option that keeps it to its own terminal when its version has it."""
    if not comando or _SIN_SERVICIO in comando or not re.search(r'(^|; )codex\b', comando):
        return comando
    binario = shutil.which('codex', path=path)
    if not binario or not _tiene_servicio(os.path.realpath(binario), {**os.environ, **(env or {}), **({'PATH': path} if path else {})}):
        return comando
    return re.sub(r'(^|; )codex\b', lambda m: f'{m[1]}codex {_SIN_SERVICIO}', comando, count=1)


def _tiene_servicio(binario: str, env: dict) -> bool:
    try:
        clave = (binario, os.path.getmtime(binario))
        if clave not in _conocidos:
            r = subprocess.run([binario, 'features', 'list'], capture_output=True, text=True, errors='replace', timeout=5,
                               stdin=subprocess.DEVNULL, env=env)
            _conocidos[clave] = r.returncode == 0 and bool(re.search(r'^daemon_auto_start\s', r.stdout, re.M))
        return _conocidos[clave]
    except (OSError, subprocess.SubprocessError):
        return False


# ─── The poller's state ──────────────────────────────────────────────────────

_offsets = {}                  # rollout → bytes already read
_arranque = time.time()


def _terminales_codex():
    """[{'tid','cwd','creada_ts'}] de las terminales codex activas (DB síncrona)."""
    from datetime import datetime
    conn = get_db()
    try:
        filas = conn.execute(
            "SELECT t.id AS tid, p.ruta AS cwd, t.fecha_creacion AS creada "
            "FROM terminals t JOIN projects p ON p.id = t.project_id "
            "WHERE t.activa = 1 AND t.tipo_ia = 'codex'").fetchall()
    finally:
        conn.close()
    out = []
    for f in filas:
        try:
            ts = datetime.fromisoformat(str(f['creada'])).timestamp()
        except (ValueError, TypeError):
            ts = 0.0
        out.append({'tid': f['tid'], 'cwd': f['cwd'], 'creada_ts': ts})
    return out


def _rollouts_bajo(homes):
    """[{'path','cwd','ts'}] of the rollouts of those homes."""
    out = []
    for h in homes:
        for path in glob.glob(os.path.join(h, 'sessions', '**', 'rollout-*.jsonl'), recursive=True):
            m = cr.leer_meta(path)
            if m:
                out.append({'path': path, 'cwd': m['cwd'], 'ts': m['inicio']})
    return out


def _asignar(terminales) -> dict:
    """{rollout: (tid, exact)}: what each process holds open; for the rest, folder and time."""
    from plotspace.core.conversacion import vinculo
    asign, sin = {}, []
    for t in terminales:
        abiertos = vinculo.rollouts_abiertos(t['tid'])
        if abiertos:
            vinculo.guardar(t['tid'], abiertos[0][0])
            asign.update({ruta: (t['tid'], True) for _, ruta in abiertos})
        else:
            sin.append(t)
    if sin:
        libres = [r for r in _rollouts_bajo(vinculo.homes_codex()) if os.path.realpath(r['path']) not in asign]
        asign.update({ruta: (tid, False) for ruta, tid in asignar_rollouts(libres, sin).items()})
    return asign


def _desde(path, exacto: bool) -> int:
    """Where to start reading a rollout seen for the first time: whole if it is certainly this terminal's and was born
    with Jarvis running; otherwise what it already has isn't told again."""
    m = cr.leer_meta(path) if exacto else None
    try:
        return 0 if m and m['inicio'] > _arranque else os.path.getsize(path)
    except OSError:
        return 0


async def _procesar(path, tid, exacto=False):
    """Sends the new edits of `path` through swarm_op."""
    if path not in _offsets:
        _offsets[path] = await asyncio.to_thread(_desde, path, exacto)
    ops, _offsets[path] = await asyncio.to_thread(ops_nuevas_de_rollout, path, _offsets[path])
    if not ops:
        return
    from plotspace.routers import live
    for ruta, antes, despues, _sobre in ops:
        try:
            await live.swarm_op(live.HookOp(
                terminal_id=tid, tool_name='apply_patch',
                tool_input={'file_path': ruta, 'old_string': antes, 'new_string': despues}))
        except Exception as e:
            print(f'[codex-watch] op de terminal {tid} falló: {e}')


async def _ciclo():
    terminales = await asyncio.to_thread(_terminales_codex)
    if not terminales:
        return                                  # sin Codex activo: nada que tailear
    asign = await asyncio.to_thread(_asignar, terminales)
    for path in list(_offsets):                 # olvida offsets de rollouts sin asignar
        if path not in asign:
            _offsets.pop(path, None)
    for path, (tid, exacto) in asign.items():
        await _procesar(path, tid, exacto)


async def poller_codex():
    """Background task: nunca crashea el servidor (patrón agent_watch/STATE.md)."""
    if os.getenv(CODEX_WATCH_ENV, 'on').strip().lower() == 'off':
        print('[codex-watch] desactivado (CODEX_WATCH=off)')
        return
    while True:
        await asyncio.sleep(INTERVALO_S)
        try:
            await _ciclo()
        except Exception as e:
            print(f'[codex-watch] error en ciclo: {e}')


def reset():
    """Solo para tests."""
    _offsets.clear()
    cr._metas.clear()
