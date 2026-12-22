#!/usr/bin/env python3
"""
jv commit: commit your own work in a folder several agents share.

`git add <file>` takes the whole file, with another agent's half-done lines in it,
and the git index is one for everybody. This:

  1. knows which agent you are by JARVIS_TERMINAL_ID (or the tmux session);
  2. asks Jarvis what text each agent wrote and picks the changed files that are
     yours (plus LIVE.md's, plus the paths you name);
  3. stages each one: whole if only you wrote in it, by HUNK if another agent also
     did (by content, never by line number), and says what it left out;
  4. serializes stage + commit with a lock in the repository's .git, and takes out of
     the shared index what somebody else had staged;
  5. commits with your message and nothing added to it (the project's hooks run).

The project can be a folder of a bigger repository: only what is under it goes in,
unless you name a path outside. If Jarvis doesn't answer it falls back to LIVE.md and
whole files, and says so.

Usage:  .jarvis/jv commit -m "fix(x): message" [path ...]

Standard library only.
"""
import argparse
import os
import subprocess
import sys
import time

# The lock that serializes stage+commit between agents. `fcntl` is Unix-only:
# on Windows it does not exist and importing it kept this script —and its
# test— from even loading. The mechanism is picked per system.
try:
    import fcntl
except ImportError:                       # Windows
    fcntl = None
    import msvcrt

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import guard_propiedad as gp


def _tomar_lock(archivo, espera=30.0):
    """Exclusive lock on the open file, in whichever way the system supports.

    Serializes stage+commit between agents: without it, two committing at the
    same time carry each other's files into their commit (the git index is
    shared). It is what protects other people's work, so if it cannot be
    acquired you must know about it, not silently move on.
    """
    limite = time.monotonic() + espera
    while True:
        try:
            if fcntl is not None:
                fcntl.flock(archivo, fcntl.LOCK_EX | fcntl.LOCK_NB)
            else:
                # Windows: locks one byte of the file. Same effect, another API.
                msvcrt.locking(archivo.fileno(), msvcrt.LK_NBLCK, 1)
            return
        except OSError:
            if time.monotonic() >= limite:
                raise RuntimeError(
                    'another agent has been committing for over 30s: try again in a moment')
            time.sleep(0.1)


def archivos_de_mi_seccion(texto_live, mi_tid):
    """ALL the paths listed under MY section of LIVE.md (with or without 🔒):
    they are the files live tracking saw me write."""
    mios, actual = [], None
    for linea in (texto_live or '').splitlines():
        m = gp._RE_AGENTE.match(linea)
        if m:
            actual = int(m.group(2))
            continue
        if linea.startswith('## '):
            actual = None
            continue
        if actual == mi_tid:
            mp = gp._RE_PATH.match(linea)
            if mp:
                mios.append(mp.group(1))
    return mios


def _git(cwd, *args, entrada=None, timeout=30):
    """(rc, stdout, stderr), bytes kept as they are: a patch of a CRLF or non-UTF-8
    file has to apply again."""
    r = subprocess.run(['git', *args], cwd=cwd, timeout=timeout, capture_output=True,
                       env=dict(os.environ, GIT_LITERAL_PATHSPECS='1'),
                       **({'stdin': subprocess.DEVNULL} if entrada is None
                          else {'input': entrada.encode('utf-8', 'surrogateescape')}))
    return (r.returncode, r.stdout.decode('utf-8', 'surrogateescape'),
            r.stderr.decode('utf-8', 'replace'))


def _dirty(raiz):
    """{changed path: path it was renamed from or None}, from the repository's root.
    One by one (-uall: a new folder would come as «src/» and match nobody's file) and
    unquoted (-z: accents and spaces)."""
    out, partes = {}, iter(_git(raiz, 'status', '--porcelain', '-uall', '-z')[1].split('\0'))
    for p in partes:
        if len(p) > 3:
            out[p[3:]] = next(partes, None) if 'R' in p[:2] or 'C' in p[:2] else None
    return out


def _untracked(raiz):
    return {p for p in _git(raiz, 'ls-files', '--others', '--exclude-standard', '-z')[1].split('\0') if p}


def carpeta_del_proyecto():
    """The project this agent works in: where its `.jarvis/jv` is, or the closest
    folder above with a `.jarvis/`, or the current one."""
    jv = os.environ.get('JARVIS_JV')
    if jv:
        return os.path.dirname(os.path.dirname(os.path.abspath(jv)))
    d = os.getcwd()
    while not os.path.isdir(os.path.join(d, '.jarvis')):
        arriba = os.path.dirname(d)
        if arriba == d:
            return os.getcwd()
        d = arriba
    return d


def rutas_nombradas(raiz, extras, dirty, cwd=None):
    """The paths typed after the message (from wherever the agent is) as the
    repository names them; a folder is its changed files. → (paths, outside)."""
    raiz, cwd = os.path.realpath(raiz), os.path.realpath(cwd or os.getcwd())
    dentro, fuera = [], []
    for e in extras:
        full = os.path.normpath(os.path.join(cwd, e))
        rel = os.path.relpath(full, raiz).replace(os.sep, '/')
        if rel == '..' or rel.startswith('../'):
            fuera.append(e)
        elif os.path.isdir(full) and not os.path.islink(full):
            dentro += [d for d in dirty if rel == '.' or d.startswith(rel + '/')]
        else:
            dentro.append(rel)
    return list(dict.fromkeys(dentro)), fuera


# ─── Stage by HUNK (real provenance, no line heuristic) ───────────────────────

def elegir_candidatos(dirty, archivos_prov, mios_live, extras):
    """Which files go into the commit: the CHANGED ones that provenance or LIVE.md
    say I wrote, plus the ones I named. By exact path: with «ends with», my
    README.md would take somebody else's docs/README.md along."""
    mios = {gp._quitar_prefijo_rel(m) for m in list(archivos_prov) + list(mios_live)}
    out = [f for f in dirty if f in mios]
    return out + [e for e in extras if e not in out]


def clasificar_archivos(candidatos, untracked, ajenos, extras):
    """How to stage each file:
      'archivo' → whole file: no one else wrote there, or it is new, or you asked.
      'hunk'    → by hunks: another agent also has uncommitted text there,
                  and staging the whole file would drag it along."""
    return {f: 'hunk' if (ajenos or {}).get(f) and f not in untracked and f not in extras else 'archivo'
            for f in candidatos}


def _fragmentos_de_jarvis(mi_tid):
    """{mios, ajenos, archivos} from the server, or None if Jarvis does not answer."""
    import json
    import urllib.request
    puerto = os.environ.get('JARVIS_PORT', '3000')
    try:
        req = urllib.request.Request(
            f'http://127.0.0.1:{puerto}/api/swarm/fragmentos/{mi_tid}')
        with urllib.request.urlopen(req, timeout=4) as r:
            return json.loads(r.read().decode('utf-8', errors='replace'))
    except Exception:
        return None


def _stage_por_hunk(raiz, archivo, mios, ajenos):
    """Applies to the index ONLY my hunks of `archivo`.
    Returns (ok, reason_if_not)."""
    import hunks_propios as hp
    _, diff, _ = _git(raiz, 'diff', '-U0', '--no-color', '--no-ext-diff', '--', archivo)
    if not diff.strip():
        return False, 'no unstaged changes'
    parche = hp.filtrar_parche(diff, mios, ajenos)
    if not parche:
        return False, ('no change here is surely yours (are they next to the lines of the '
                       'other agent?)')
    rc, _, err = _git(raiz, 'apply', '--cached', '--unidiff-zero', '-', entrada=parche)
    return (True, '') if rc == 0 else (False, f'git apply failed: {err.strip()[:200]}')


def _stage_entero(raiz, archivo):
    """(ok, reason_if_not) of the file as it is on disk; one that is gone is removed."""
    if os.path.lexists(os.path.join(raiz, archivo)):
        rc, _, err = _git(raiz, 'add', '--', archivo)
    else:
        rc, _, err = _git(raiz, 'rm', '--cached', '-q', '--ignore-unmatch', '--', archivo)
    return rc == 0, err.strip()[:120]


def main():
    ap = argparse.ArgumentParser(prog='jv commit', description='Commit only your own work')
    ap.add_argument('-m', '--message', '--mensaje', dest='mensaje', required=True)
    ap.add_argument('extras', nargs='*', metavar='path', help='files to include even if Jarvis did not see you edit them')
    args = ap.parse_args()

    mi_tid = gp.detectar_terminal_id()
    if mi_tid is None:
        print('jv commit: you are not in a Jarvis terminal. Commit as usual: '
              'git add <paths> && git commit.')
        return 1
    proyecto = carpeta_del_proyecto()
    rc, salida, _ = _git(proyecto, 'rev-parse', '--show-toplevel', '--show-prefix')
    raiz, _, pre = salida.rstrip('\n').partition('\n')
    if rc != 0 or not raiz:
        print('jv commit: this project has no git repository.')
        return 1
    try:
        with open(os.path.join(proyecto, '.jarvis', 'LIVE.md'), encoding='utf-8') as f:
            live = f.read()
    except OSError:
        live = ''

    prov = _fragmentos_de_jarvis(mi_tid)
    if prov is None:
        print('jv commit: Jarvis is not answering: going by the files it had listed as '
              'yours, whole. Check the commit with `git show --stat`.')
        prov = {'mios': {}, 'ajenos': {}, 'archivos': []}

    # Jarvis names files from the project's folder; git, from the repository's root.
    def de_raiz(paths):
        return [pre + gp._quitar_prefijo_rel(p) for p in paths if not os.path.isabs(p)]

    mios, ajenos = ({pre + k: v for k, v in (prov.get(c) or {}).items() if not os.path.isabs(k)}
                    for c in ('mios', 'ajenos'))
    dirty = _dirty(raiz)
    extras, fuera = rutas_nombradas(raiz, args.extras, dirty)
    for e in fuera:
        print(f'jv commit: {e} is outside this repository, left out.')
    candidatos = elegir_candidatos(dirty, de_raiz(prov.get('archivos') or []),
                                   de_raiz(archivos_de_mi_seccion(live, mi_tid)), extras)
    candidatos += [dirty[f] for f in candidatos if dirty.get(f) and dirty[f] not in candidatos]
    if not candidatos:
        print('jv commit: none of the changed files is recorded as yours. If you edited '
              'some, name them after the message.')
        return 1

    modo = clasificar_archivos(candidatos, _untracked(raiz), ajenos, extras)

    comun = _git(raiz, 'rev-parse', '--git-common-dir')[1].strip()
    staged, saltados = [], []
    with open(os.path.join(raiz, comun, 'jarvis-commit.lock'), 'w') as lock:
        _tomar_lock(lock)                         # closing the file releases it

        # The index is SHARED: whatever another one left staged would ride in MY
        # commit. It is taken out before starting (it stays in their files).
        ya = _git(raiz, 'diff', '--cached', '--name-only', '--no-renames', '-z')[1].split('\0')
        ajeno_staged = [f for f in ya if f and f not in candidatos]
        if ajeno_staged:
            _git(raiz, 'reset', '-q', '--', *ajeno_staged)
            print('jv commit: unstaged what is not yours: ' + ', '.join(ajeno_staged[:6]))
        # A shared file that somebody staged whole goes back too, to pick its lines again.
        enteros = [f for f in ya if modo.get(f) == 'hunk']
        if enteros:
            _git(raiz, 'reset', '-q', '--', *enteros)
            nuevos = _untracked(raiz)
            modo.update({f: 'archivo' for f in enteros if f in nuevos})

        for f in candidatos:
            ok, motivo = (_stage_entero(raiz, f) if modo[f] == 'archivo'
                          else _stage_por_hunk(raiz, f, mios.get(f, []), ajenos.get(f, [])))
            if ok:
                staged.append(f)
            else:
                saltados.append((f, motivo))

        if not staged:
            for f, m in saltados:
                print(f'jv commit: {f}: {m}')
            print('jv commit: nothing of yours was left to commit.')
            return 1

        r = subprocess.run(['git', 'commit', '-q', '-m', args.mensaje], cwd=raiz, timeout=600)
        if r.returncode != 0:
            # A hook of the project said no: leave the shared index clean for the next one.
            _git(raiz, 'reset', '-q', '--', *staged)
            return r.returncode

    por_hunk = [f for f in staged if modo.get(f) == 'hunk']
    print(f'jv commit: committed {len(staged)} file(s): '
          + ', '.join(staged[:8]) + (' …' if len(staged) > 8 else ''))
    if por_hunk:
        print('  only your changes from: ' + ', '.join(por_hunk))
    for f, m in saltados:
        print(f'  left out: {f} ({m})')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except subprocess.TimeoutExpired as e:
        sys.exit(f'jv commit: git took too long ({e.cmd[1]}). Nothing was committed.')
    except RuntimeError as e:
        sys.exit(f'jv commit: {e}')
