"""Bandeja: la pregunta que un agente tiene en pantalla y cómo contestarla.

La barra lateral (Agentes / Bandeja / Actividad) muestra, de TODOS los
proyectos, los agentes que esperan una respuesta — y deja contestarles sin ir
a su terminal. Este módulo es la parte PURA (sin tmux, DB ni asyncio):

  · `extraer_pregunta(texto)`: de la cola del pane de una CLI de IA (Claude
    Code, Codex, Gemini/Qwen, prompts y/n de shell) saca
    {pregunta, opciones, yn, contexto}. Reconoce menús numerados
    («❯ 1. Yes / 2. Yes, and don't ask again / 3. No (esc)»), prompts
    «(y/n)» / «[Y/n]» y, sin nada de eso, una pregunta suelta (línea que
    termina en «?») al final del pane. None si no hay nada con forma de
    pregunta.
  · `plan_respuesta(tecla, texto)`: las teclas a mandar al pane. Un dígito
    va SOLO (los menús de estas CLIs eligen con el dígito, sin Enter: un
    Enter de más confirmaría la opción por defecto de la pregunta siguiente);
    y/n y el texto libre van con Enter.

Quién lo usa: GET /api/agentes (la pregunta de cada agente que espera),
POST /api/agentes/{id}/responder y la línea de tiempo (core/actividad.py).
"""
import re

from plotspace.core.idioma_ui import L

# ─── Limpieza ─────────────────────────────────────────────────────────────────
_ANSI_RE = re.compile(r'\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]')
# Marcos de TUI: box-drawing (│╭╮╰╯─╌…) y bloques (▌ de Codex, █ del cursor).
_MARCO_RE = re.compile(r'[─-╿▀-▟]')
_CONTROL_RE = re.compile(r'[\x00-\x08\x0b-\x1f\x7f-\x9f]')

_LINEAS_COLA = 40          # cuánto del final del pane se mira
_MENU_COLA = 14            # la última opción del menú tiene que estar entre las
                           # últimas N líneas con contenido (uno viejo ya se contestó)
_YN_COLA = 4               # el prompt y/n, entre las últimas N con contenido
_LIBRE_COLA = 5            # la pregunta suelta, entre las últimas N con contenido
_HUECO_MAX = 4             # líneas de descripción permitidas entre dos opciones
_VENTANA_ARRIBA = 12       # cuánto se sube desde el menú buscando la pregunta
_TOPE_PREGUNTA = 300
_TOPE_OPCION = 160
_TOPE_CONTEXTO = 300
_TOPE_TEXTO_LIBRE = 2000

# «❯ 1. Yes» · «  2) No» · «› 1. Yes, proceed (y)» (Codex) · «● 1. Allow once» (Gemini)
_OPCION_RE = re.compile(r'^(?P<cur>[❯›>▶►●◉→]\s*)?(?P<n>[1-9])[.)]\s+(?P<t>\S.*)$')
# Pista de tecla al final de una opción: «(esc)», «(shift+tab)», «(y)».
_PISTA_OPCION_RE = re.compile(r'\s*\((?:esc|enter|tab|shift\+tab|ctrl\+\w|[a-z])\)\s*$', re.I)
# (y/n) · [Y/n] · [y/N] · (yes/no)
_YN_RE = re.compile(r'[(\[]\s*y(?:es)?\s*/\s*n(?:o)?\s*[)\]]', re.I)
# Líneas de ayuda de teclas («Esc to cancel», «Enter to confirm · Esc to exit»,
# «? for shortcuts», «⏵⏵ accept edits on (shift+tab to cycle)»).
_PISTA_RE = re.compile(r'\besc\b|\benter\b|↑|↓|\btab\b|ctrl\+|to cancel|to confirm|to select|'
                       r'to navigate|for shortcuts|to cycle|to exit', re.I)
# El prompt de entrada de la CLI (Claude «>»/«❯», Codex «›»): no es pregunta ni pista.
_ENTRADA_RE = re.compile(r'^[>›❯](\s|$)')
_TERMINA_EN_PREGUNTA_RE = re.compile(r'\?\s*["\')\]:]*\s*$')
# Viñetas/glifos al principio de una línea de prosa («● ¿Sigo?», «?  Shell npm test»).
_VINETA_RE = re.compile(r'^[\s●⏺•◆◇☐☑✔✓✗✻*?›>▶❯\-]+')


def _limpiar(texto) -> list:
    """Líneas sin ANSI ni marcos, sin el blanco del final del pane."""
    t = _ANSI_RE.sub('', texto or '')
    lineas = [_CONTROL_RE.sub('', _MARCO_RE.sub(' ', l)).strip() for l in t.splitlines()]
    while lineas and not lineas[-1]:
        lineas.pop()
    return lineas[-_LINEAS_COLA:]


def _es_pista(linea: str) -> bool:
    return (bool(linea) and len(linea) < 120 and not _OPCION_RE.match(linea)
            and not _TERMINA_EN_PREGUNTA_RE.search(linea) and bool(_PISTA_RE.search(linea)))


def _es_contenido(linea: str) -> bool:
    """Línea con texto que cuenta (no vacía, no pista de teclas, no prompt de entrada)."""
    if not linea:
        return False
    if _OPCION_RE.match(linea):
        return True
    return not _es_pista(linea) and not _ENTRADA_RE.match(linea)


def _sin_vineta(linea: str) -> str:
    return _VINETA_RE.sub('', linea).strip()


def _indices_contenido(lineas: list) -> list:
    return [i for i, l in enumerate(lineas) if _es_contenido(l)]


# ─── Piezas ───────────────────────────────────────────────────────────────────

def _menu(lineas: list):
    """(i_primera, i_ultima, opciones) del menú numerado del final, o None."""
    opc = [(i, m) for i, l in enumerate(lineas) if (m := _OPCION_RE.match(l))]
    if not opc:
        return None
    bloque = [opc[-1]]
    for i, m in reversed(opc[:-1]):
        i_prev, m_prev = bloque[-1]
        if int(m['n']) != int(m_prev['n']) - 1:
            break
        if sum(1 for l in lineas[i + 1:i_prev] if l) > _HUECO_MAX:
            break
        bloque.append((i, m))
    if int(bloque[-1][1]['n']) != 1:
        return None
    bloque.reverse()
    con_cursor = any(m['cur'] for _, m in bloque)
    i_ultima = bloque[-1][0]
    if not con_cursor and len(bloque) < 2:
        return None
    # Una lista numerada de PROSA no es un menú: debajo viene el prompt de
    # entrada (u otra salida). Un menú interactivo tiene cursor o, debajo,
    # solo las pistas de teclas.
    despues = [l for l in lineas[i_ultima + 1:] if l]
    if not con_cursor and not all(_es_pista(l) for l in despues):
        return None
    contenido = _indices_contenido(lineas)
    if i_ultima not in contenido[-_MENU_COLA:]:
        return None
    opciones = []
    for _, m in bloque:
        t = _PISTA_OPCION_RE.sub('', m['t']).strip()[:_TOPE_OPCION]
        opciones.append({'tecla': m['n'], 'texto': t})
    return bloque[0][0], i_ultima, opciones


def _pregunta_en(lineas: list, i: int) -> tuple:
    """(texto, índice de su primera línea): la línea i como pregunta, sin
    viñeta y, si está cortada por el ancho del pane (empieza en minúscula),
    pegada a la(s) de arriba."""
    partes = [_sin_vineta(lineas[i])]
    j = i
    while len(partes) < 3 and j > 0:
        arriba = lineas[j - 1]
        primera = partes[0]
        continua = bool(primera) and not primera[0].isupper() and primera[0] not in '¿¡'
        if (not continua or not _es_contenido(arriba) or _OPCION_RE.match(arriba)
                or re.search(r'[.!?:]\s*$', arriba)):
            break
        partes.insert(0, _sin_vineta(arriba))
        j -= 1
    return ' '.join(p for p in partes if p)[:_TOPE_PREGUNTA], j


def _contexto(lineas: list, i_pregunta: int) -> str:
    """Hasta 3 líneas contiguas justo encima de la pregunta (el comando del
    permiso de Bash, el archivo a editar…)."""
    j = i_pregunta - 1
    while j >= 0 and not lineas[j]:
        j -= 1
    bloque = []
    while j >= 0 and lineas[j] and len(bloque) < 3:
        if _es_contenido(lineas[j]) and not _OPCION_RE.match(lineas[j]):
            bloque.insert(0, _sin_vineta(lineas[j]) or lineas[j])
        j -= 1
    return '\n'.join(bloque)[:_TOPE_CONTEXTO]


def _contexto_menu(lineas: list, i_inicio: int, i_fin: int, i_primera: int) -> str:
    """Contexto de un menú: lo que hay ENTRE la pregunta y las opciones (Codex
    pone ahí el comando, el trust prompt la carpeta) o, si no hay nada, lo de
    encima de la pregunta (Claude Code pone el comando arriba)."""
    entre = [_sin_vineta(l) or l for l in lineas[i_fin + 1:i_primera]
             if _es_contenido(l) and not _OPCION_RE.match(l)]
    if entre:
        return '\n'.join(entre[:3])[:_TOPE_CONTEXTO]
    return _contexto(lineas, i_inicio)


def _pregunta_arriba(lineas: list, desde: int):
    """Busca hacia arriba de `desde` la línea que termina en «?».
    (texto, índice de su primera línea, índice de la última) o (None, None, None)."""
    vistas = 0
    j = desde - 1
    while j >= 0 and vistas < _VENTANA_ARRIBA:
        l = lineas[j]
        if l:
            vistas += 1
            if _es_contenido(l) and not _OPCION_RE.match(l) and _TERMINA_EN_PREGUNTA_RE.search(l):
                texto, inicio = _pregunta_en(lineas, j)
                return texto, inicio, j
        j -= 1
    return None, None, None


def _titulo_arriba(lineas: list, desde: int):
    """Sin «?»: la primera línea con contenido encima del menú («Select model»)."""
    for j in range(desde - 1, max(-1, desde - 1 - _VENTANA_ARRIBA), -1):
        if _es_contenido(lineas[j]) and not _OPCION_RE.match(lineas[j]):
            return _sin_vineta(lineas[j])[:_TOPE_PREGUNTA], j, j
    return None, None, None


def _yn(lineas: list):
    """(índice, pregunta, índice de la pregunta) del prompt y/n de la cola, o None."""
    candidatas = [i for i, l in enumerate(lineas) if _es_contenido(l) or (l and _YN_RE.search(l))]
    for i in reversed(candidatas[-_YN_COLA:]):
        m = _YN_RE.search(lineas[i])
        if not m:
            continue
        if re.fullmatch(r'(?i)y(es)?|no?', lineas[i][m.end():].strip().lstrip(':').strip()):
            continue          # «Proceed? [Y/n] y»: ya se contestó
        resto = (lineas[i][:m.start()] + ' ' + lineas[i][m.end():]).strip().rstrip(':').strip()
        if re.search(r'\w', resto):
            return i, _sin_vineta(resto)[:_TOPE_PREGUNTA], i
        texto, inicio, _ = _pregunta_arriba(lineas, i)
        return i, texto, inicio
    return None


# ─── API ──────────────────────────────────────────────────────────────────────

def extraer_pregunta(texto):
    """La pregunta que la cola del pane le está haciendo al usuario.

    → {'pregunta': str, 'opciones': [{'tecla': '1', 'texto': 'Yes'}, ...],
       'yn': bool, 'contexto': str} o None.
    `opciones` solo trae algo para menús interactivos (el dígito los contesta)
    y prompts y/n; una pregunta suelta se contesta con texto libre."""
    lineas = _limpiar(texto)
    if not lineas:
        return None
    menu = _menu(lineas)
    yn = _yn(lineas)

    if yn and (not menu or yn[0] > menu[1]):
        _, pregunta, i_preg = yn
        return {
            'pregunta': pregunta or L('¿Confirmás?', 'Confirm?'),
            'opciones': [{'tecla': 'y', 'texto': L('Sí', 'Yes')},
                         {'tecla': 'n', 'texto': 'No'}],
            'yn': True,
            'contexto': _contexto(lineas, i_preg) if i_preg is not None else '',
        }

    if menu:
        i_primera, _, opciones = menu
        pregunta, i_preg, i_fin = _pregunta_arriba(lineas, i_primera)
        if not pregunta:
            pregunta, i_preg, i_fin = _titulo_arriba(lineas, i_primera)
        return {
            'pregunta': pregunta or L('Elegí una opción', 'Choose an option'),
            'opciones': opciones,
            'yn': False,
            'contexto': (_contexto_menu(lineas, i_preg, i_fin, i_primera)
                         if i_preg is not None else ''),
        }

    # Pregunta suelta al final («¿Actualizo también el README?» + el prompt).
    for i in reversed(_indices_contenido(lineas)[-_LIBRE_COLA:]):
        if _TERMINA_EN_PREGUNTA_RE.search(lineas[i]) and not _OPCION_RE.match(lineas[i]):
            pregunta, i_preg = _pregunta_en(lineas, i)
            if not re.search(r'\w', pregunta):
                continue
            return {'pregunta': pregunta, 'opciones': [], 'yn': False,
                    'contexto': _contexto(lineas, i_preg)}
    return None


def plan_respuesta(tecla=None, texto=None):
    """Las teclas para contestar, como [('texto', s) | ('tecla', nombre), ...].

    · dígito 1-9 → [('texto', '2')]  (el menú elige con el dígito, SIN Enter)
    · y / n      → [('texto', 'y'), ('tecla', 'Enter')]
    · texto      → saneado (sin caracteres de control, saltos → espacio,
                   máx. 2000) + Enter
    · otra tecla, o nada → None"""
    t = '' if tecla is None else str(tecla).strip()
    if t:
        if len(t) == 1 and t in '123456789':
            return [('texto', t)]
        if t.lower() in ('y', 'n'):
            return [('texto', t.lower()), ('tecla', 'Enter')]
        return None
    if texto is None:
        return None
    s = re.sub(r'[\r\n\t]+', ' ', str(texto))
    s = _CONTROL_RE.sub('', s).strip()[:_TOPE_TEXTO_LIBRE].rstrip()
    if not s:
        return None
    return [('texto', s), ('tecla', 'Enter')]
