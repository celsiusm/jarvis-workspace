"""
protocolo_proyecto: the only text Jarvis writes in a project's instructions (one
short block, `protocolos/jarvis.md`) and the local ignore rules for what it
generates there.

Where the block goes (`destinos`): in the instruction file the project already
has. Some CLIs read only the first name they find (AGENTS.md before CLAUDE.md), so
creating an AGENTS.md next to somebody's CLAUDE.md would hide the project's own
rules from them. AGENTS.md is created only when there is nothing to hide, and
CLAUDE.md never.

`asegurar(path)` compares before writing: it removes the blocks older versions
wrote (only complete ones: a START without its END is the person's text), adds or
refreshes this one and leaves every other byte alone, line endings included.

`asegurar_exclusiones(path)`: Jarvis's runtime files (LIVE.md, signals, snapshots…)
go to the repository's `info/exclude`, local to this copy, never to the person's
`.gitignore`.

How a task launched by Jarvis is closed is not here: it travels only with those
tasks (orchestrator.CIERRE_TAREA).
"""
import os
import re
import subprocess

from plotspace import protocolos
from plotspace.core import gitutil
from plotspace.core.escritura import escribir_atomico

MARKER_START = '<!-- JARVIS_START -->'
MARKER_END = '<!-- JARVIS_END -->'

# Written by older versions; removed on the next pass.
BLOQUES_VIEJOS = ('SKILLS', 'MEMORY', 'MAILBOX', 'PUERTOS', 'LIVE', 'LECCIONES')

ARCHIVOS = ('AGENTS.md', 'CLAUDE.md')
IMPORTA_AGENTS = '@AGENTS.md\n'            # the CLAUDE.md older versions created


def bloque() -> str:
    return protocolos.leer('jarvis').rstrip('\n')


def _fin(md: str) -> str:
    return '\r\n' if '\r\n' in md else '\n'


def _quitar(md: str, inicio: str, fin: str) -> str:
    """Quita TODOS los bloques completos inicio…fin (markers incluidos) y junta
    lo de los costados con UNA línea en blanco. Un inicio sin fin no se toca."""
    while True:
        a = md.find(inicio)
        if a < 0:
            return md
        b = md.find(fin, a + len(inicio))
        if b < 0:
            return md
        izq = md[:a].rstrip('\r\n')
        der = md[b + len(fin):].lstrip('\r\n')
        salto = _fin(md)
        md = izq + (salto * 2 if izq and der else salto if izq else '') + der


def sin_bloques_viejos(md: str) -> str:
    for nombre in BLOQUES_VIEJOS:
        md = _quitar(md, f'<!-- JARVIS_{nombre}_START -->', f'<!-- JARVIS_{nombre}_END -->')
    return md


def con_bloque(md: str, texto: str = None) -> str:
    """The content of an instruction file with the block up to date, written with
    the file's own line endings. PURE."""
    md = sin_bloques_viejos(md or '')
    salto = _fin(md)
    texto = (bloque() if texto is None else texto).replace('\n', salto)
    a = md.find(MARKER_START)
    b = md.find(MARKER_END, a + len(MARKER_START)) if a >= 0 else -1
    if a >= 0 and b >= 0:
        return md[:a] + texto + md[b + len(MARKER_END):]
    hueco = '' if not md or md.endswith(('\n\n', '\n\r\n')) else salto if md.endswith('\n') else salto * 2
    return md + hueco + texto + salto


def sin_bloque(md: str) -> str:
    return _quitar(sin_bloques_viejos(md), MARKER_START, MARKER_END)


def solo_bloque(md: str) -> bool:
    """Nothing in it but what Jarvis wrote. PURE."""
    resto = sin_bloque(md or '')
    return resto != md and not resto.strip()


def importa_agents(md: str) -> bool:
    """True if a CLAUDE.md pulls in AGENTS.md with Claude Code's `@path` import
    (a mention, inline code or a fenced example is not an import). Pure."""
    sin_codigo = re.sub(r'`[^`\n]*`', '', re.sub(r'(?ms)^\s*```.*?^\s*```', '', md or ''))
    return re.search(r'(?<![\w@/.])@(?:\./)?AGENTS\.md\b', sin_codigo) is not None


def destinos(agents: str, claude: str, arriba: set = frozenset()) -> dict:
    """{file: True = carries the block, False = must not, None = an older version of
    Jarvis made it and it hides the other one: `_sobra` decides}. PURE.

    `agents`/`claude` = each file's text, None if it doesn't exist. `arriba` =
    names of the instruction files in the folders above, up to the repository's
    root: with only a CLAUDE.md there, a new AGENTS.md here would hide it too."""
    if agents is None and claude is None:
        return {} if 'CLAUDE.md' in arriba and 'AGENTS.md' not in arriba else {'AGENTS.md': True}
    if agents is None:
        return {'CLAUDE.md': True}
    if claude is None:
        return {'AGENTS.md': True}
    if importa_agents(claude):
        return {'AGENTS.md': True, 'CLAUDE.md': False}     # loaded twice otherwise
    if solo_bloque(claude):
        return {'AGENTS.md': True, 'CLAUDE.md': None}
    if solo_bloque(agents):
        return {'AGENTS.md': None, 'CLAUDE.md': True}
    return {'AGENTS.md': True, 'CLAUDE.md': True}


def _arriba(project_path: str) -> set:
    lugar = gitutil.ubicar(project_path)
    out = set()
    if lugar and lugar[1]:
        carpeta = lugar[0]
        for parte in [''] + lugar[1].rstrip('/').split('/')[:-1]:
            carpeta = os.path.join(carpeta, parte) if parte else carpeta
            out |= {n for n in ARCHIVOS if os.path.exists(os.path.join(carpeta, n))}
    return out


def _leer(ruta: str):
    try:
        with open(ruta, encoding='utf-8', newline='') as f:
            return f.read()
    except FileNotFoundError:
        return None


def _sobra(project_path: str, nombre: str) -> bool:
    """A file with nothing but the block, next to the one with the project's rules,
    goes away if git doesn't follow it: the CLIs that read only one of the two would
    never see the rules. One that git follows is the person's by now and stays."""
    if any(os.path.islink(os.path.join(project_path, n)) for n in ARCHIVOS):
        return False
    try:
        r = subprocess.run(['git', 'ls-files', '--error-unmatch', '--', nombre],
                           cwd=project_path, capture_output=True, timeout=5)
        return r.returncode == 1
    except Exception:
        return False


def asegurar(project_path: str) -> list:
    """The block up to date in the project's instructions and Jarvis's runtime files
    in the local exclude. Returns the files it changed. Never raises."""
    try:
        asegurar_exclusiones(project_path)
    except Exception as e:
        print(f'[protocolo] No pude actualizar el exclude de git de {project_path}: {e}')
    try:
        textos = {n: _leer(os.path.join(project_path, n)) for n in ARCHIVOS}
        plan = destinos(textos['AGENTS.md'], textos['CLAUDE.md'], _arriba(project_path))
    except Exception as e:
        # An instruction file that can't be read: touch none of them.
        print(f'[protocolo] No pude leer las instrucciones de {project_path}: {e}')
        return []
    cambiados = []
    for nombre, lleva in plan.items():
        ruta, actual = os.path.join(project_path, nombre), textos[nombre]
        try:
            if lleva is None and _sobra(project_path, nombre):
                os.unlink(ruta)
                cambiados.append(nombre)
                continue
            nuevo = sin_bloque(actual) if lleva is False else con_bloque(actual or '')
            if nuevo != actual:
                escribir_atomico(ruta, nuevo.encode('utf-8'))
                cambiados.append(nombre)
        except Exception as e:
            print(f'[protocolo] No pude actualizar {ruta}: {e}')
    return cambiados


def es_de_jarvis(project_path: str, rel: str) -> bool:
    """The change in this file is only Jarvis's (its block came in, was refreshed or
    went away): nothing of the person's to save. Notes in `.jarvis/memory/` are
    somebody's work and answer False."""
    if rel not in ARCHIVOS:
        return False
    try:
        disco = _leer(os.path.join(project_path, rel))
        r = subprocess.run(['git', '--no-optional-locks', 'cat-file', 'blob', f'HEAD:./{rel}'],
                           cwd=project_path, capture_output=True, timeout=5)
        head = r.stdout.decode('utf-8') if r.returncode == 0 else None
    except Exception:
        return False
    if head is None and disco == IMPORTA_AGENTS and rel == 'CLAUDE.md':
        return solo_bloque(_leer(os.path.join(project_path, 'AGENTS.md')) or '')       # older versions made both
    if (disco is None and not solo_bloque(head)) or (head is None and not solo_bloque(disco)):
        return False                       # the person added or deleted the file itself

    def suyo(md):                          # line endings and the blank line before the block don't count
        return sin_bloque(md or '').replace('\r\n', '\n').rstrip('\n')
    return suyo(disco) == suyo(head)


# ─── Runtime de Jarvis fuera de git, sin tocar el .gitignore de la persona ───

# Lo que Jarvis genera en el proyecto y no es de nadie: estado vivo, mensajes,
# señales, snapshots, el CLI `jv`, y las dos notas que escribe él mismo (el
# INDEX derivado y el scan del stack). Las notas que escriben los AGENTES no
# van: son trabajo, y se ven en Review como cualquier otro.
EXCLUSIONES = (
    '/.jarvis/LIVE.md',
    '/.jarvis/MAILBOX.md',
    '/.jarvis/MAILBOX-archivo.md',
    '/.jarvis/mailbox-pendientes.json',
    '/.jarvis/jv',
    '/.jarvis/jv.cmd',
    '/.jarvis/signals/',
    '/.jarvis/memory/INDEX.md',
    '/.jarvis/memory/stack-y-comandos.md',
    '/.workspace/',
)
MARCA_EXCLUDE = '# Jarvis runtime files (written by Jarvis; local to this clone)'


def exclusiones(pre: str = '') -> list:
    """EXCLUSIONES for a project that lives in the folder `pre` of its repository
    (`app/[id]/` is a folder there, not a pattern). PURE."""
    carpeta = re.sub(r'([\\*?\[\] ])', r'\\\1', pre)
    return ['/' + carpeta + e[1:] for e in EXCLUSIONES]


def con_exclusiones(texto: str, pre: str = '') -> str:
    """El contenido de un `info/exclude` con las EXCLUSIONES que falten
    agregadas al final, bajo la marca. No reescribe ni reordena lo que ya está
    (una línea igual ya puesta por la persona cuenta). Pura."""
    texto = texto or ''
    ya = {l.strip() for l in texto.splitlines()}
    # «.jarvis/LIVE.md» (sin barra) también la cubre.
    faltan = [e for e in exclusiones(pre) if e not in ya and e.lstrip('/') not in ya]
    if not faltan:
        return texto
    sep = '' if (not texto or texto.endswith('\n')) else '\n'
    cuerpo = ([MARCA_EXCLUDE] if MARCA_EXCLUDE not in ya else []) + faltan
    return texto + sep + ('\n' if texto.strip() and MARCA_EXCLUDE not in ya else '') \
        + '\n'.join(cuerpo) + '\n'


def ruta_exclude(project_path: str):
    """El `info/exclude` del repo del proyecto (bien resuelto en un worktree, un
    submódulo o una carpeta de un repo más grande), o None si no hay repo."""
    if gitutil.ubicar(project_path) is None:
        return None
    try:
        r = subprocess.run(['git', 'rev-parse', '--git-path', 'info/exclude'],
                           cwd=project_path, capture_output=True, text=True, timeout=5)
    except Exception:
        return None
    ruta = (r.stdout or '').strip()
    if r.returncode != 0 or not ruta:
        return None
    return ruta if os.path.isabs(ruta) else os.path.join(project_path, ruta)


def asegurar_exclusiones(project_path: str) -> bool:
    """Agrega las EXCLUSIONES al `info/exclude` del repo del proyecto. True si
    escribió. Sin repo git, no hace nada (Jarvis le hace `git init` antes)."""
    ruta = ruta_exclude(project_path)
    if not ruta:
        return False
    actual = _leer(ruta) or ''
    nuevo = con_exclusiones(actual, gitutil.ubicar(project_path)[1])
    if nuevo == actual:
        return False
    escribir_atomico(ruta, nuevo.encode('utf-8'))
    return True
