# plotspace/core/politica_commit.py
"""What each changed file is, by its path (no AI): what «Cambios» counts as work.

  artefacto  build output, screenshots, binaries, runtime state: never worth
             publishing, shown apart.
  scratch    prototypes, mock-ups, demos, harnesses: maybe tomorrow.
  real       everything else: code, tests, notes, config.

The bias is on purpose: when in doubt, `real`. Hiding something that mattered is a
silent loss; showing one file too many is not. That is why there is no rule by image
extension: a .png can be an icon of the product. Screenshots are known by WHERE they
live.
"""

ARTEFACTO, SCRATCH, REAL = 'artefacto', 'scratch', 'real'

# Carpetas cuyo contenido es SIEMPRE salida de una herramienta.
_DIRS_ARTEFACTO = (
    'desktop/dist/', '.jarvis/qa-shots/', '.workspace/', 'data/',
    'node_modules/', '__pycache__/', '.pytest_cache/', '.superpowers/',
    'venv/', '.venv/', 'coverage/',
)
# Sufijos de carpeta (matchean a cualquier profundidad): salida de build.
_SUFIJOS_DIR_ARTEFACTO = ('/dist/', '/build/', '/target/', '/node_modules/',
                          '/__pycache__/')
# Archivos que son estado de runtime o binarios distribuibles.
_EXT_ARTEFACTO = ('.exe', '.msi', '.dmg', '.appimage', '.wsl', '.vhdx',
                  '.pid', '.log', '.pyc', '.lnk', '.db', '.db-wal', '.db-shm')

# Prototipos: el patrón real de este repo. `preview-x/` y `x-redesign/` son
# galerías de exploración; `sections/preview/` (sin guion) es la sección del
# producto y NO entra acá.
_PREFIJOS_SCRATCH = ('preview-', 'demo-', 'proto-')
_SUFIJOS_SCRATCH = ('-redesign', '-studio', '-mockup', '-harness', '-proto')
_PALABRAS_SCRATCH = ('mockup', 'harness', 'scratchpad')
# En el NOMBRE del archivo el criterio es más estricto que en el directorio:
# 'harness' y 'scratchpad' ya están cubiertos por las reglas de ruta, y como
# palabras sueltas se llevaban puestos `plotspace/tests/_harness.py` y
# `test_harness_smoke.py`, que son producto.
_PALABRAS_SCRATCH_NOMBRE = ('mockup',)

# Carpetas que son trabajo real SIEMPRE, corte. Un test es producto: da igual
# cómo se llame el archivo.
_DIRS_SIEMPRE_REAL = ('tests', 'test', '__tests__')


def _normalizar(path) -> str:
    """Ruta comparable: separadores unix, sin './' inicial, en minúsculas."""
    if not isinstance(path, str):
        return ''
    p = path.strip().replace('\\', '/').strip('"\'')
    while p.startswith('./'):
        p = p[2:]
    return p.lower()


def clasificar(path) -> str:
    """'artefacto' | 'scratch' | 'real'. Ante cualquier duda (o basura), 'real'."""
    p = _normalizar(path)
    if not p:
        return REAL

    if p.startswith('/tmp/') or '/scratchpad/' in p:
        return SCRATCH

    for d in _DIRS_ARTEFACTO:
        if p.startswith(d) or f'/{d}' in p:
            return ARTEFACTO
    for d in _SUFIJOS_DIR_ARTEFACTO:
        # '/dist/' a cualquier profundidad, incluida la raíz ('dist/app.js').
        if d in p or p.startswith(d[1:]):
            return ARTEFACTO
    if p.endswith(_EXT_ARTEFACTO):
        return ARTEFACTO

    partes = p.split('/')
    if any(d in _DIRS_SIEMPRE_REAL for d in partes[:-1]):
        return REAL                       # un test es producto, se llame como se llame

    # Scratch se decide por el nombre de alguno de los DIRECTORIOS del camino:
    # así `frontend/preview-settings/index.html` es scratch pero
    # `frontend/sections/preview/preview.js` (el producto) no lo es.
    for parte in partes[:-1]:
        if parte.startswith(_PREFIJOS_SCRATCH) or parte.endswith(_SUFIJOS_SCRATCH):
            return SCRATCH
        if any(w in parte for w in _PALABRAS_SCRATCH):
            return SCRATCH
    if any(w in partes[-1] for w in _PALABRAS_SCRATCH_NOMBRE):
        return SCRATCH

    return REAL


def hay_que_commitear(path) -> bool:
    """Is it somebody's work (neither build output nor scratch)?"""
    return clasificar(path) == REAL
