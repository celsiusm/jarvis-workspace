"""
protocolo_proyecto — el ÚNICO bloque que Jarvis escribe en las instrucciones
de cada proyecto (AGENTS.md, y CLAUDE.md si no importa a AGENTS.md).

Hasta 2026-12 eran SEIS bloques (skills/plugins + «INSTRUCCIÓN OBLIGATORIA»,
memoria, mailbox, puertos, LIVE/jv y lecciones): ~150 líneas cargadas en cada
sesión de cada agente. Ahora es uno corto (`protocolos/jarvis.md`): memoria
compartida, `jv` y la regla de puertos. La señal de cierre (sentinel) NO va
acá: viaja solo dentro de las tareas que lanza Jarvis
(orchestrator._cierre_prompt_directo) — una tarea pegada a mano no la paga.

`asegurar(ruta)` es idempotente y compare-before-write: quita los bloques
viejos (por sus markers, solo si están completos — un START sin END es texto
del usuario y no se toca), refresca o agrega el bloque nuevo y no toca nada
fuera de los markers salvo los renglones en blanco pegados a un bloque quitado.
La lista de categorías del bloque es la del PROYECTO (memoria_categorias).

One source: Codex, qwen, OpenCode, Cursor… read AGENTS.md; Claude Code reads
CLAUDE.md and expands `@AGENTS.md`. A project without a CLAUDE.md gets one that
only imports AGENTS.md, and a CLAUDE.md that imports it never carries the block
(Claude would load it twice, on every session).

`asegurar_exclusiones(ruta)`: los archivos de runtime de Jarvis (LIVE.md,
MAILBOX, señales, snapshots de `.workspace/`, el INDEX generado…) van al
`.git/info/exclude` del proyecto — local, fuera del árbol — y no al
`.gitignore` de la persona, que antes aparecía modificado al abrir el
proyecto (junto con `.jarvis/`: Review arrancaba con 4 cambios).
"""
import os
import re
import subprocess

from plotspace import protocolos
from plotspace.core import memoria_categorias as mcat

MARKER_START = '<!-- JARVIS_START -->'
MARKER_END = '<!-- JARVIS_END -->'

# Los bloques que se generaban antes (se quitan en la próxima pasada).
BLOQUES_VIEJOS = ('SKILLS', 'MEMORY', 'MAILBOX', 'PUERTOS', 'LIVE', 'LECCIONES')

ARCHIVOS = ('AGENTS.md', 'CLAUDE.md')
IMPORTA_AGENTS = '@AGENTS.md\n'


def bloque(project_path: str = None) -> str:
    """El texto del bloque, con las categorías de memoria del proyecto puestas
    (salen de memoria_categorias, que es quien las valida: escritas a mano se
    desincronizarían)."""
    ids = ', '.join(f"`{cid}`" for cid in mcat.ids(project_path))
    return protocolos.leer('jarvis').replace('{CATEGORIAS}', ids).rstrip('\n')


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
        izq = md[:a].rstrip('\n')
        der = md[b + len(fin):].lstrip('\n')
        if izq and der:
            md = izq + '\n\n' + der
        else:
            md = izq + ('\n' if izq else '') + der


def sin_bloques_viejos(md: str) -> str:
    for nombre in BLOQUES_VIEJOS:
        md = _quitar(md, f'<!-- JARVIS_{nombre}_START -->', f'<!-- JARVIS_{nombre}_END -->')
    return md


def con_bloque(md: str, texto: str = None) -> str:
    """El contenido de un CLAUDE.md/AGENTS.md con el bloque al día. Pura."""
    texto = bloque() if texto is None else texto
    md = sin_bloques_viejos(md or '')
    a = md.find(MARKER_START)
    b = md.find(MARKER_END, a + len(MARKER_START)) if a >= 0 else -1
    if a >= 0 and b >= 0:
        return md[:a] + texto + md[b + len(MARKER_END):]
    md = md.rstrip('\n')
    return (md + '\n\n' if md else '') + texto + '\n'


def importa_agents(md: str) -> bool:
    """True if a CLAUDE.md pulls in AGENTS.md with Claude Code's `@path` import
    (a mention, inline code or a fenced example is not an import). Pure."""
    sin_codigo = re.sub(r'`[^`\n]*`', '', re.sub(r'(?ms)^\s*```.*?^\s*```', '', md or ''))
    return re.search(r'(?<![\w@/.])@(?:\./)?AGENTS\.md\b', sin_codigo) is not None


def asegurar(project_path: str) -> list:
    """Deja el bloque al día en las instrucciones del proyecto (crea los
    archivos si faltan) y los archivos de runtime de Jarvis en su
    `.git/info/exclude`. Devuelve los archivos que cambió. Nunca tira."""
    try:
        asegurar_exclusiones(project_path)
    except Exception as e:
        print(f'[protocolo] No pude actualizar el exclude de git de {project_path}: {e}')
    texto = bloque(project_path)
    cambiados = []
    for nombre in ARCHIVOS:
        ruta = os.path.join(project_path, nombre)
        try:
            actual = None
            if os.path.exists(ruta):
                with open(ruta, encoding='utf-8') as f:
                    actual = f.read()
            if nombre != 'CLAUDE.md':
                nuevo = con_bloque(actual or '', texto)
            elif actual is None:
                nuevo = IMPORTA_AGENTS
            elif importa_agents(actual):
                nuevo = _quitar(sin_bloques_viejos(actual), MARKER_START, MARKER_END)
            else:
                nuevo = con_bloque(actual, texto)
            if nuevo != actual:
                with open(ruta, 'w', encoding='utf-8') as f:
                    f.write(nuevo)
                cambiados.append(nombre)
        except Exception as e:
            print(f'[protocolo] No pude actualizar {ruta}: {e}')
    return cambiados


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


def con_exclusiones(texto: str) -> str:
    """El contenido de un `info/exclude` con las EXCLUSIONES que falten
    agregadas al final, bajo la marca. No reescribe ni reordena lo que ya está
    (una línea igual ya puesta por la persona cuenta). Pura."""
    texto = texto or ''
    ya = {l.strip() for l in texto.splitlines()}
    # «.jarvis/LIVE.md» (sin barra) también la cubre.
    faltan = [e for e in EXCLUSIONES if e not in ya and e.lstrip('/') not in ya]
    if not faltan:
        return texto
    sep = '' if (not texto or texto.endswith('\n')) else '\n'
    cuerpo = ([MARCA_EXCLUDE] if MARCA_EXCLUDE not in ya else []) + faltan
    return texto + sep + ('\n' if texto.strip() and MARCA_EXCLUDE not in ya else '') \
        + '\n'.join(cuerpo) + '\n'


def ruta_exclude(project_path: str):
    """El `info/exclude` del repo del proyecto (bien resuelto en un worktree o
    un submódulo, donde `.git` es un archivo), o None si no es un repo git."""
    if not os.path.exists(os.path.join(project_path, '.git')):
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
    """Agrega las EXCLUSIONES al `info/exclude` del proyecto. True si escribió.
    Sin repo git, no hace nada (Jarvis le hace `git init` antes)."""
    ruta = ruta_exclude(project_path)
    if not ruta:
        return False
    try:
        with open(ruta, encoding='utf-8') as f:
            actual = f.read()
    except FileNotFoundError:
        actual = ''
    nuevo = con_exclusiones(actual)
    if nuevo == actual:
        return False
    os.makedirs(os.path.dirname(ruta), exist_ok=True)
    with open(ruta, 'w', encoding='utf-8') as f:
        f.write(nuevo)
    return True
