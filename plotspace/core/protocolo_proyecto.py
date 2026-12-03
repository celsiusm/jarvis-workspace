"""
protocolo_proyecto — el ÚNICO bloque que Jarvis escribe en el CLAUDE.md y el
AGENTS.md de cada proyecto.

Hasta 2026-12 eran SEIS bloques (skills/plugins + «INSTRUCCIÓN OBLIGATORIA»,
memoria, mailbox, puertos, LIVE/jv y lecciones): ~150 líneas cargadas en cada
sesión de cada agente. Ahora es uno de ~30 líneas (`protocolos/jarvis.md`):
memoria compartida, `jv`, la regla de puertos y la señal de cierre.

`asegurar(ruta)` es idempotente y compare-before-write: quita los bloques
viejos (por sus markers, solo si están completos — un START sin END es texto
del usuario y no se toca), refresca o agrega el bloque nuevo y no toca nada
fuera de los markers salvo los renglones en blanco pegados a un bloque quitado.
"""
import os

from plotspace import protocolos
from plotspace.core import memoria_categorias as mcat

MARKER_START = '<!-- JARVIS_START -->'
MARKER_END = '<!-- JARVIS_END -->'

# Los bloques que se generaban antes (se quitan en la próxima pasada).
BLOQUES_VIEJOS = ('SKILLS', 'MEMORY', 'MAILBOX', 'PUERTOS', 'LIVE', 'LECCIONES')

ARCHIVOS = ('CLAUDE.md', 'AGENTS.md')


def bloque() -> str:
    """El texto del bloque, con las categorías de memoria válidas puestas (salen
    de memoria_categorias, que es quien las valida: escritas a mano se
    desincronizarían)."""
    ids = ', '.join(f"`{c['id']}`" for c in mcat.CATEGORIAS)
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


def asegurar(project_path: str) -> list:
    """Deja el bloque al día en el CLAUDE.md y el AGENTS.md del proyecto (los
    crea si faltan: Codex/qwen/opencode leen AGENTS.md, no CLAUDE.md).
    Devuelve los archivos que cambió. Nunca tira."""
    texto = bloque()
    cambiados = []
    for nombre in ARCHIVOS:
        ruta = os.path.join(project_path, nombre)
        try:
            actual = ''
            if os.path.exists(ruta):
                with open(ruta, encoding='utf-8') as f:
                    actual = f.read()
            nuevo = con_bloque(actual, texto)
            if nuevo != actual:
                with open(ruta, 'w', encoding='utf-8') as f:
                    f.write(nuevo)
                cambiados.append(nombre)
        except Exception as e:
            print(f'[protocolo] No pude actualizar {ruta}: {e}')
    return cambiados
