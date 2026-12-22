"""
memoria_lint — lo que Jarvis lee de las notas de .jarvis/memory/ sin gastar un token.

  · auto_archivar: el janitor (core/mantenimiento.py, apagado por defecto) pasa a
    `estado: archivo` una nota vieja que nadie refrescó ni leyó. Reversible.
  · similares: al crear una nota, las vigentes que ya cubren ese tema.
  · los tokens, las rutas citadas y el frontmatter que comparte con memoria_recall.

Stdlib pura y sin imports de routers (la capa router la consume, no al revés).
"""
import os
import re
from datetime import date

# Tokenización compartida (la usa también memoria_recall para BM25): tokens
# de 3+
# chars (incluye 'pty', 'wsl', 'oom'), minúsculas, sin palabras-función.
_TOKEN_RE = re.compile(r'[a-zá-úñ0-9]{3,}')
_STOP = {
    'que', 'los', 'las', 'una', 'unos', 'unas', 'del', 'con', 'por', 'para',
    'como', 'mas', 'pero', 'sus', 'este', 'esta', 'esto', 'esos', 'esas',
    'nada', 'todo', 'toda', 'todos', 'todas', 'ver', 'ser', 'son', 'hay',
    'muy', 'sin', 'sobre', 'entre', 'cuando', 'donde', 'porque', 'aunque',
    'desde', 'hasta', 'segun', 'tras', 'ante', 'bajo', 'cada', 'algo',
    'otro', 'otra', 'otros', 'otras', 'mismo', 'misma', 'ese', 'esa',
    'the', 'and', 'for', 'you', 'era', 'fue', 'sea',
}


def _tokens_sig(texto: str) -> set:
    return {t for t in _TOKEN_RE.findall((texto or '').lower()) if t not in _STOP}
_ESTADO_RE   = re.compile(r'^estado:\s*(\S+)', re.MULTILINE)
_FRONT_RE    = re.compile(r'^---\s*\n(.*?)\n---\s*\n?', re.DOTALL)
_TITULO_RE   = re.compile(r'^titulo:\s*(.+)$', re.MULTILINE)
_FECHA_RE    = re.compile(r'^(?:creado|actualizado|fecha):\s*(\d{4}-\d{2}-\d{2})', re.MULTILINE)

# Vieja, sin refresco ni uso registrado → el janitor puede archivarla.
def _dias_cuarentena() -> int:
    try:
        return max(1, int(os.environ.get('MEMORIA_CUARENTENA_DIAS', '60')))
    except ValueError:
        return 60
# Ruta relativa tipo `plotspace/core/x.py` (2+ segmentos, extensión de código/doc)
_PATH_RE = re.compile(
    r'(?<![\w/])([A-Za-z0-9_.\-]+(?:/[A-Za-z0-9_.\-]+)+\.'
    r'(?:py|js|mjs|ts|css|html|md|sh|rs|json|yml|yaml|toml))\b')


def titulo_del_cuerpo(cuerpo: str) -> str:
    """The `# Title` of a note without frontmatter ('' if there is none)."""
    m = re.search(r'^#\s+(.+?)\s*#*$', cuerpo or '', re.MULTILINE)
    return m.group(1) if m else ''


def _meta_de(src: str) -> dict:
    """Lo que hace falta del frontmatter: estado, título y la fecha más nueva."""
    m = _FRONT_RE.match(src)
    front = m.group(1) if m else ''
    me = _ESTADO_RE.search(front)
    mti = _TITULO_RE.search(front)
    fechas = _FECHA_RE.findall(front)
    cuerpo = src[m.end():] if m else src
    return {
        'estado': (me.group(1).strip().lower() if me else 'vigente'),
        'titulo': (mti.group(1).strip().strip('"\'') if mti else titulo_del_cuerpo(cuerpo)),
        'fecha': max(fechas) if fechas else '',
        'cuerpo': cuerpo,
    }


def auto_archivar(project_path: str, hoy: str = None, usados: set = None,
                  dias_extra: int = 30) -> list:
    """Salud que EJECUTA (solo lo reversible): una vigente más vieja que
    cuarentena+gracia, sin refresco NI uso registrado, pasa sola a
    `estado: archivo` (con marca `archivado-auto:`). Reversible con un
    edit; el que la buscaba la encuentra igual (el archivo queda).
    Devuelve los slugs archivados."""
    d = os.path.join(project_path, '.jarvis', 'memory')
    if not os.path.isdir(d):
        return []
    usados = usados or set()
    try:
        ref = date.fromisoformat(hoy) if hoy else date.today()
    except ValueError:
        ref = date.today()
    umbral = _dias_cuarentena() + max(0, dias_extra)
    archivadas = []
    for nombre in sorted(os.listdir(d)):
        if not nombre.endswith('.md') or nombre in ('INDEX.md', 'lecciones-del-enjambre.md'):
            continue
        slug = nombre[:-3]
        if slug in usados:
            continue
        path = os.path.join(d, nombre)
        try:
            with open(path, encoding='utf-8', errors='replace') as f:
                src = f.read()
        except OSError:
            continue
        meta = _meta_de(src)
        if meta['estado'] != 'vigente' or not meta['fecha']:
            continue
        try:
            edad = (ref - date.fromisoformat(meta['fecha'])).days
        except ValueError:
            continue
        if edad <= umbral:
            continue
        m = _FRONT_RE.match(src)
        if not m:
            continue
        front = m.group(1)
        if _ESTADO_RE.search(front):
            front_nuevo = _ESTADO_RE.sub('estado: archivo', front, count=1)
        else:
            front_nuevo = front + '\nestado: archivo'
        front_nuevo += f'\narchivado-auto: {ref.isoformat()} (cuarentena vencida sin uso)'
        try:
            with open(path, 'w', encoding='utf-8') as f:
                f.write(src[:m.start(1)] + front_nuevo + src[m.end(1):])
            archivadas.append(slug)
        except OSError:
            continue
    return archivadas


def similares(project_path: str, texto: str, k: int = 3, umbral: float = 0.35) -> list:
    """Slugs de memorias VIGENTES que ya cubren (parte de) este texto — la
    señal de reconciliación al escribir: si hay una similar, lo correcto es
    actualizarla, no crear otra. Containment del texto nuevo (|∩|/|nuevo|):
    a diferencia del Jaccard, no castiga que la memoria existente sea larga."""
    toks = _tokens_sig(texto)
    if not toks:
        return []
    d = os.path.join(project_path, '.jarvis', 'memory')
    if not os.path.isdir(d):
        return []
    puntuadas = []
    for nombre in sorted(os.listdir(d)):
        if not nombre.endswith('.md') or nombre == 'INDEX.md':
            continue
        try:
            with open(os.path.join(d, nombre), encoding='utf-8', errors='replace') as f:
                src = f.read()
        except OSError:
            continue
        meta = _meta_de(src)
        if meta['estado'] != 'vigente':
            continue
        cont = len(toks & _tokens_sig(meta['titulo'] + ' ' + meta['cuerpo'])) / len(toks)
        if cont >= umbral:
            puntuadas.append((cont, nombre[:-3]))
    puntuadas.sort(key=lambda x: (-x[0], x[1]))
    return [slug for _, slug in puntuadas[:k]]
