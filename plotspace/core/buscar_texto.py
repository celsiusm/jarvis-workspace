"""Text inside the files of a project, for the search field of «Archivos».

`git grep` does it, with or without a repository (`--no-index`): fast, skips binaries
and what .gitignore leaves out. It is read as it comes and stopped at the limit, so a
word that is everywhere costs the same as a rare one.
"""
import os
import subprocess
import threading

MAX_LINEAS = 200
MAX_POR_ARCHIVO = 20
MAX_TEXTO = 200
LIMITE_S = 6


def _recortar(texto: str, consulta: str) -> tuple:
    """(line with the match in sight, where it starts in it)."""
    texto = texto.rstrip('\r\n').replace('\t', '  ')
    sin = texto.lstrip()
    i = sin.lower().find(consulta.lower())
    if i < 0:
        return sin[:MAX_TEXTO], -1
    desde = max(0, i - 60) if len(sin) > MAX_TEXTO else 0
    return ('…' if desde else '') + sin[desde:desde + MAX_TEXTO], i - desde + (1 if desde else 0)


def buscar(base: str, consulta: str, en_repo: bool, ignorar=(), servible=lambda full: True) -> dict:
    """{resultados: [{path, linea, texto, ini}], mas: bool}. `ignorar` = folder names
    to stay out of; `servible(absolute path)` = may its content be shown?"""
    donde = ('--untracked',) if en_repo else ('--no-index', '--exclude-standard')
    fuera = [f':(exclude,glob)**/{d}/**' for d in ignorar]
    orden = ['git', '--no-optional-locks', '-c', 'core.quotepath=false', 'grep', '-n', '-I', '-i', '-F', '-z',
             '--no-color', *donde, '-e', consulta, '--', '.', *fuera]
    p = subprocess.Popen(orden, cwd=base, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    reloj = threading.Timer(LIMITE_S, p.kill)
    reloj.start()
    out, por_archivo, permitido, mas = [], {}, {}, False
    try:
        for cruda in p.stdout:
            # path \0 line \0 text
            partes = cruda.decode('utf-8', 'replace').split('\0', 2)
            if len(partes) != 3 or not partes[1].isdigit():
                continue
            path = partes[0]
            if path not in permitido:
                permitido[path] = servible(os.path.join(base, path))
            if not permitido[path]:
                continue
            por_archivo[path] = por_archivo.get(path, 0) + 1
            if por_archivo[path] > MAX_POR_ARCHIVO:
                mas = True
                continue
            if len(out) >= MAX_LINEAS:
                mas = True
                break
            texto, ini = _recortar(partes[2], consulta)
            out.append({'path': path, 'linea': int(partes[1]), 'texto': texto, 'ini': ini})
    finally:
        reloj.cancel()
        p.kill()
        p.stdout.close()
        p.wait()
    return {'resultados': out, 'mas': mas or p.returncode < 0}      # < 0: it ran out of time
