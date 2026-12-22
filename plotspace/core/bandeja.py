"""What question a CLI has on its screen, and which keys answer it. PURE (no tmux, DB or
asyncio): core/estado_terminal.py marks the terminal with it and core/conversacion/envio.py
never types over one.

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
    y/n y el texto libre van con Enter. `mover:<n>` (menús SIN número, y las
    pantallas «Press Enter to continue» con n=0) = n flechas desde el cursor
    y Enter.
  · `pantalla_bloqueante(texto)`: ¿el CLI está en algo que NO es su prompt de
    entrada? (pantallas de primer arranque de Claude Code —tema, login,
    «¿confiás en esta carpeta?»—, menús con o sin número, «Press Enter to
    continue»). Un texto pegado ahí se pierde: el Enter elige la opción
    marcada (bug B1: la tarea elegía un tema y el trust quedaba en «No, exit»).
    Es la señal que usan es_libre (orquestador), el mailbox y la entrega de
    tareas.

Quién lo usa: GET /api/agentes (la pregunta de cada agente que espera),
POST /api/agentes/{id}/responder, agent_watch (estado `pantalla` de cada terminal) y el orquestador.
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
# Codex explains the command under its question («Reason: ¿Puedo…?»): not the question.
_ETIQUETA_RE = re.compile(r'(?:reason|environment|command):\s', re.I)
# Viñetas/glifos al principio de una línea de prosa («● ¿Sigo?», «?  Shell npm test»).
_VINETA_RE = re.compile(r'^[\s●⏺•◆◇☐☑✔✓✗✻*?›>▶❯\-]+')


def _limpiar(texto) -> list:
    """Líneas sin ANSI ni marcos, sin el blanco del final del pane."""
    return _limpiar_par(texto)[0]


def _limpiar_par(texto) -> tuple:
    """(limpias, crudas) alineadas índice a índice: las limpias como siempre
    (sin marcos, sin sangría) y las crudas sin ANSI ni control pero con su
    sangría y sus marcos — el menú sin número se reconoce por la COLUMNA de sus
    opciones y la caja del prompt de entrada por sus reglas horizontales."""
    t = _ANSI_RE.sub('', texto or '')
    crudas = [_CONTROL_RE.sub('', l).rstrip() for l in t.splitlines()]
    lineas = [_MARCO_RE.sub(' ', l).strip() for l in crudas]
    while lineas and not lineas[-1]:
        lineas.pop()
        crudas.pop()
    return lineas[-_LINEAS_COLA:], crudas[-_LINEAS_COLA:]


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
        # A command takes as many lines as it needs, and one that is cut has to look cut.
        todo = '\n'.join(entre)
        return todo if len(todo) <= _TOPE_CONTEXTO else todo[:_TOPE_CONTEXTO - 1] + '…'
    return _contexto(lineas, i_inicio)


def _piso_dialogo(lineas: list, crudas: list, desde: int) -> int:
    """First line of the dialog a menu belongs to. These CLIs open every dialog
    under a full-width rule: what is above it is the chat, never its title.
    0 when there is no rule (or nothing between it and the menu)."""
    for j in range(desde - 1, -1, -1):
        if _REGLA_PLENA_RE.match(crudas[j]):
            return j + 1 if any(_es_contenido(l) for l in lineas[j + 1:desde]) else 0
    return 0


def _pregunta_arriba(lineas: list, desde: int, piso: int = 0):
    """Busca hacia arriba de `desde` (sin pasar de `piso`) la línea que termina en «?».
    (texto, índice de su primera línea, índice de la última) o (None, None, None)."""
    vistas = 0
    j = desde - 1
    while j >= piso and vistas < _VENTANA_ARRIBA:
        l = lineas[j]
        if l:
            vistas += 1
            if (_es_contenido(l) and not _OPCION_RE.match(l) and _TERMINA_EN_PREGUNTA_RE.search(l)
                    and not _ETIQUETA_RE.match(l)):
                texto, inicio = _pregunta_en(lineas, j)
                return texto, inicio, j
        j -= 1
    return None, None, None


def _titulo_arriba(lineas: list, desde: int, piso: int = 0):
    """Sin «?»: el título del diálogo («Select model») o, si no se ve dónde
    empieza, la primera línea con contenido encima del menú."""
    if piso:
        j = next(k for k in range(piso, desde) if _es_contenido(lineas[k]))
        return _sin_vineta(lineas[j])[:_TOPE_PREGUNTA], j, j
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


# ─── Menús SIN número, prompt de entrada y pantallas de primer arranque ──────
# Claude Code 2.1 dibuja sus menús de arranque sin número:
#     ❯ No, exit
#       Yes, I trust this folder
#     enter to confirm · esc to cancel
# La opción marcada lleva el cursor; las demás empiezan en la MISMA columna que
# el texto de la marcada. Es lo que las separa del prompt de entrada («❯ » entre
# dos reglas horizontales, con lo que el usuario esté tipeando debajo).

# «❯ ✔ Auto (match terminal)» · «› No, exit» · «> Yes» — el ✔ marca la opción
# vigente (el tema actual), no es parte del texto.
_CURSOR_SEL_RE = re.compile(r'^(?P<sang>\s*)(?P<cur>[❯›▶►→>])\s+(?:(?P<marca>[✔✓])\s+)?(?P<t>\S.*)$')
_MARCA_RE = re.compile(r'^[✔✓]\s+')
# Una regla horizontal (el borde de la caja del prompt de entrada).
_REGLA_RE = re.compile(r'^\s*[╭╰┌└]?[─━═╌╍┄┅┈┉]{6,}[╮╯┐┘]?\s*$')
# The rule that opens a dialog (solid, the whole width; the dashed ones frame a command).
_REGLA_PLENA_RE = re.compile(r'^\s{0,3}[─━▔]{20,}\s*$')
_TECLA_RE = re.compile(r'(?:ctrl|alt|shift|esc|tab|enter)\b', re.I)
_CERRAR_RE = re.compile(r'\besc to (?:go back|close|exit|cancel|dismiss)\s*$', re.I)
# A dialog without options: what Enter does is only at its foot («enter to stay in auto mode · … ·
# esc to cancel»). «Enter to select» is the foot of a list: it says nothing about what is chosen.
_PIE_ENTER_RE = re.compile(r'^enter to (?!(?:select|confirm|choose|open|submit|search|view|change|toggle|apply|edit|expand)\b)'
                           r'([^·]{3,80}?)\s+·', re.I)
# The CLI's own status line while it works: Claude Code and Codex «esc to interrupt»,
# OpenCode «esc interrupt», Qwen «(esc to cancel, 3s)», Cursor «ctrl+c to stop».
_INTERRUMPIR_RE = re.compile(r'\besc(?: to)? interrupt\b|\(esc to cancel, \d|\bctrl\+c to stop\b', re.I)
_INTERRUMPIR_COLA = 6
# Codex's status line («GPT-5 medium · ~/projects/shop»): it is there while its box is.
_PIE_CODEX_RE = re.compile(r'^\S[^·]{1,60} · [~/]')
_SEL_MAX_OPCIONES = 12
_TOPE_SEL_LINEA = 120

# Pantallas de primer arranque / configuración de los CLIs. La marca sola no
# alcanza (un agente pudo imprimir ese texto): tiene que haber además FORMA de
# pantalla modal debajo — un menú, un «press enter», una pista de teclas.
_SETUP_MARCAS = (
    re.compile(r'choose the text style', re.I),                      # Claude: tema
    re.compile(r'select login method|sign in with chatgpt|'
               r'how would you like to authenticate|choose an? auth\w* method', re.I),
    re.compile(r'quick safety check|do you trust the files|trust this folder|'
               r'allow codex to work in this folder', re.I),         # trust
    re.compile(r'bypass permissions mode', re.I),                     # --dangerously-skip-permissions
    re.compile(r'security notes', re.I),                              # Claude: notas de seguridad
    re.compile(r'use claude code.s terminal setup', re.I),
    re.compile(r'browser didn.t open\?', re.I),                       # login OAuth
)
# Marca que ES la pantalla por sí sola (el campo del código OAuth, sin menú).
_SETUP_SOLO = re.compile(r'paste code here if prompted', re.I)
_PRESS_ENTER_RE = re.compile(r'press enter to (continue|confirm|proceed)', re.I)
_TRUST_SI_RE = re.compile(r'\b(yes,? i trust|yes, proceed)\b', re.I)
_SETUP_COLA = 26           # la marca, entre las últimas N líneas con contenido
_LADO_RE = re.compile(r'^lado:([0-9])$')
_MOVER_RE = re.compile(r'^mover:([+-]?(?:1[0-9]|[0-9]))$')   # |n| ≤ 19


def _es_regla(cruda: str) -> bool:
    return bool(_REGLA_RE.match(cruda.replace('│', ' ').replace('┃', ' ')))


def _al_pie_codex(lineas: list) -> bool:
    """Codex has no rules around its box: what tells it from a menu is its status line right under it."""
    return any(_PIE_CODEX_RE.match(l) for l in [l for l in lineas if l][-2:])


def _indice_prompt_entrada(lineas: list, crudas: list):
    """Índice del ÚLTIMO prompt de entrada del CLI, o None: «❯ …» / «> …» con
    una regla horizontal pegada arriba (la caja de Claude Code, Gemini, qwen),
    o solo entre líneas vacías. Un cursor con otra opción pegada debajo es un
    menú, no un prompt."""
    for i in range(len(lineas) - 1, -1, -1):
        if not _ENTRADA_RE.match(lineas[i]) or _OPCION_RE.match(lineas[i]):
            continue
        if i > 0 and _es_regla(crudas[i - 1]):
            return i
        if lineas[i][0] == '›' and _al_pie_codex(lineas[i + 1:]):
            return i
        # A dialog opens under a full-width rule: the bare «❯ …» above is what was said in the chat.
        if _CERRAR_RE.search(lineas[-1]) and any(_REGLA_PLENA_RE.match(c) for c in crudas[i + 1:]):
            return None
        arriba_vacia = i == 0 or not lineas[i - 1]
        abajo_vacia = i + 1 >= len(lineas) or not lineas[i + 1]
        if arriba_vacia and abajo_vacia:
            return i
    return None


def _fin_de_caja(lineas: list, crudas: list, i_prompt: int) -> int:
    """The first line under the prompt box that starts at `i_prompt`."""
    if i_prompt and _es_regla(crudas[i_prompt - 1]):
        return next((k + 1 for k in range(i_prompt + 1, len(crudas)) if _es_regla(crudas[k])), len(crudas))
    if lineas[i_prompt][0] == '›' and _al_pie_codex(lineas[i_prompt + 1:]):
        return len(crudas)
    return i_prompt + 1


def _seleccion(lineas: list, crudas: list):
    """(i_primera, i_ultima, opciones, i_cursor_en_opciones) del menú SIN número
    más cercano al final, o None.

    Reglas: una línea con cursor (❯ › > ▶ →) cuyo texto no es «N. algo» (eso es
    `_menu`), con al menos otra opción PEGADA arriba o abajo que empiece en la
    columna del texto marcado; nada de eso dentro de la caja del prompt de
    entrada (regla horizontal pegada arriba)."""
    no_vacias = [k for k, l in enumerate(lineas) if l]
    recientes = set(no_vacias[-_MENU_COLA:])
    for i in range(len(crudas) - 1, -1, -1):
        if i not in recientes:
            continue
        m = _CURSOR_SEL_RE.match(crudas[i].replace('│', ' ').replace('┃', ' '))
        if not m or _OPCION_RE.match(lineas[i]):
            continue
        col_t = m.start('t')
        cols = {col_t} | ({m.start('marca')} if m.group('marca') else set())

        def _opcion(j):
            if not (0 <= j < len(crudas)) or not lineas[j] or len(lineas[j]) > _TOPE_SEL_LINEA:
                return None
            c = crudas[j].replace('│', ' ').replace('┃', ' ')
            col = len(c) - len(c.lstrip())
            if col not in cols or _es_pista(lineas[j]) or _OPCION_RE.match(lineas[j]):
                return None
            return _MARCA_RE.sub('', c.strip())

        arriba = []
        j = i - 1
        while len(arriba) < _SEL_MAX_OPCIONES and (t := _opcion(j)):
            arriba.insert(0, t)
            j -= 1
        primera = j + 1
        abajo = []
        j = i + 1
        while len(abajo) < _SEL_MAX_OPCIONES and (t := _opcion(j)):
            abajo.append(t)
            j += 1
        if not arriba and not abajo:
            continue                    # una sola línea con cursor: es un prompt
        if primera > 0 and _es_regla(crudas[primera - 1]):
            continue                    # adentro de la caja del prompt de entrada
        marcada = _PISTA_OPCION_RE.sub('', m.group('t').strip())
        textos = arriba + [marcada] + abajo
        opciones = [{'tecla': f'mover:{k - len(arriba)}',
                     'texto': _PISTA_OPCION_RE.sub('', t).strip()[:_TOPE_OPCION]}
                    for k, t in enumerate(textos)]
        return primera, i + len(abajo), opciones, len(arriba)
    return None


def _barra(lineas: list):
    """(index, options) of a horizontal choice bar («Allow once   Allow always   Reject
    …  ⇆ select  enter confirm», OpenCode) near the end, or None. The first option is the
    highlighted one when the bar opens."""
    no_vacias = [k for k, l in enumerate(lineas) if l]
    for i in reversed(no_vacias[-_YN_COLA:]):
        izq, flechas, der = lineas[i].partition('⇆')
        if not flechas or not re.search(r'\benter\b', der, re.I):
            continue
        textos = [t for t in re.split(r'\s{2,}', izq.strip()) if t and not _TECLA_RE.match(t)]
        if len(textos) >= 2:
            return i, [{'tecla': f'lado:{n}', 'texto': t[:_TOPE_OPCION]} for n, t in enumerate(textos)]
    return None


def _pregunta_barra(lineas: list, barra) -> dict:
    i_barra, opciones = barra
    titulo, detalle = '', ''
    for j in range(i_barra - 1, -1, -1):
        if lineas[j].startswith('△'):
            titulo = lineas[j].lstrip('△ ').strip()
            detalle = next((l.lstrip('→← ').strip() for l in lineas[j + 1:i_barra] if l), '')
            break
    if not titulo:
        titulo = _titulo_arriba(lineas, i_barra)[0] or L('Elegí una opción', 'Choose an option')
    return {'pregunta': (f'{titulo}: {detalle}' if detalle else titulo)[:_TOPE_PREGUNTA],
            'opciones': opciones, 'yn': False, 'contexto': ''}


def _panel(lineas: list, crudas: list):
    """Title of a settings screen («/config», «/resume»: no menu, no prompt box, «esc to
    close» at the bottom), or None."""
    ultima = next((l for l in reversed(lineas) if l), '')
    if not _CERRAR_RE.search(ultima):
        return None
    for j in range(len(crudas) - 1, -1, -1):
        if _REGLA_PLENA_RE.match(crudas[j]):
            lineas = lineas[j + 1:]
            break
    return next((_sin_vineta(l)[:_TOPE_PREGUNTA] for l in lineas if _es_contenido(l)), None)


def _marcador_setup(lineas: list, excluir=()):
    """(índice, texto) del TÍTULO de una pantalla de primer arranque entre las
    últimas líneas con contenido, o None: la marca de más arriba (la de
    bypass repite «Bypass Permissions mode» en el cuerpo). `excluir` = índices
    de las opciones del menú («Yes, I trust this folder» no es un título)."""
    ventana = [i for i in _indices_contenido(lineas)[-_SETUP_COLA:] if i not in excluir]
    for i in ventana:
        if any(p.search(lineas[i]) for p in _SETUP_MARCAS):
            return i, lineas[i]
    for i in ventana:
        if _SETUP_SOLO.search(lineas[i]):
            return i, lineas[i]
    return None


def _pregunta_de_marca(linea: str) -> str:
    """La línea de la marca como pregunta: hasta el primer «?» (el trust de
    Claude sigue con un paréntesis largo), sin el «:» final."""
    t = _sin_vineta(linea)
    if '?' in t:
        t = t[:t.index('?') + 1]
    return t.rstrip(':').strip()[:_TOPE_PREGUNTA]


def _press_enter(lineas: list):
    """Índice de un «Press Enter to continue» entre las últimas líneas no
    vacías, o None (es una pista de teclas: no cuenta como contenido)."""
    no_vacias = [k for k, l in enumerate(lineas) if l]
    for i in reversed(no_vacias[-_YN_COLA:]):
        if _PRESS_ENTER_RE.search(lineas[i]):
            return i
    return None


def pantalla_bloqueante(texto):
    """¿El pane muestra algo que NO es el prompt de entrada del CLI?

    → None (está en su prompt, o no hay nada modal a la vista) o
      {'tipo', 'pregunta', 'opciones', 'yn', 'contexto', 'trust'} donde tipo es:
        'panel'     ajustes u otra pantalla sin nada que contestar (se cierra con Esc);
        'setup'     pantalla de primer arranque/configuración (tema, login,
                    trust, bypass, notas de seguridad) — la termina la persona;
        'seleccion' menú sin número (flechas + Enter);
        'menu'      menú numerado o pregunta y/n (se contesta tipeando);
        'continuar' «Press Enter to continue».
    `trust` = el «¿confiás en esta carpeta?» (lo único que Jarvis puede
    aceptar solo, para un agente que lanzó él). Pura."""
    lineas, crudas = _limpiar_par(texto)
    if not lineas:
        return None
    i_prompt = _indice_prompt_entrada(lineas, crudas)
    if i_prompt is not None:
        # What is above the box is past, and what is inside is the person's own text (a numbered list there
        # is not a menu): only what opened under it counts.
        i = _fin_de_caja(lineas, crudas, i_prompt)
        lineas, crudas = lineas[i:], crudas[i:]
        if not any(lineas):
            return None
    menu = _menu(lineas)
    yn = _yn(lineas)
    barra = None if menu else _barra(lineas)
    if barra:
        return dict(_pregunta_barra(lineas, barra), tipo='menu', trust=False)
    sel = _seleccion(lineas, crudas)
    enter = _press_enter(lineas)
    opciones_menu = set()
    for rango in (menu, sel):
        if rango:
            opciones_menu |= set(range(rango[0], rango[1] + 1))
    marca = _marcador_setup(lineas, opciones_menu)
    con_forma = bool(menu or yn or sel or enter is not None
                     or any(_es_pista(l) for l in lineas[-_YN_COLA:])
                     or any(_SETUP_SOLO.search(l) for l in lineas[-_YN_COLA:]))
    if marca and con_forma:
        _, linea = marca
        if menu:
            opciones = menu[2]
        elif sel:
            opciones = sel[2]
        elif enter is not None:
            opciones = [{'tecla': 'mover:0', 'texto': L('Continuar', 'Continue')}]
        else:
            opciones = []
        # Solo el trust de Claude Code: aceptar el de Codex sería darle
        # permiso de editar sin aprobación — eso lo decide la persona.
        trust = bool(any(_TRUST_SI_RE.search(o['texto']) for o in opciones)
                     and re.search(r'trust', linea, re.I))
        return {'tipo': 'setup', 'pregunta': _pregunta_de_marca(linea),
                'opciones': opciones, 'yn': False,
                'contexto': '', 'trust': trust}
    if menu or yn:
        p = extraer_pregunta('\n'.join(crudas))
        if p:
            return dict(p, tipo='menu', trust=False)
    if sel:
        p = _pregunta_seleccion(lineas, crudas, sel)
        return dict(p, tipo='seleccion', trust=False)
    if enter is not None:
        return {'tipo': 'continuar',
                'pregunta': _pregunta_continuar(lineas, enter),
                'opciones': [{'tecla': 'mover:0', 'texto': L('Continuar', 'Continue')}],
                'yn': False, 'contexto': '', 'trust': False}
    titulo = _panel(lineas, crudas) if i_prompt is None else None
    n_pie = next((n for n, l in enumerate(reversed(lineas)) if not l), 0)      # in a narrow terminal the foot takes two lines
    pie = _PIE_ENTER_RE.match(' '.join(lineas[-n_pie:])) if titulo else None
    if pie:
        i = next(k for k in range(_piso_dialogo(lineas, crudas, len(lineas) - 1), len(lineas)) if _es_contenido(lineas[k]))
        resto = [k for k in range(i + 1, len(lineas) - 1) if lineas[k]]
        return {'tipo': 'continuar', 'pregunta': titulo,
                'opciones': [{'tecla': 'mover:0', 'texto': pie[1][:1].upper() + pie[1][1:]}],
                'yn': False, 'contexto': ' '.join(lineas[k] for k in resto[:3])[:_TOPE_CONTEXTO], 'trust': False}
    if titulo:
        return {'tipo': 'panel', 'pregunta': titulo, 'opciones': [], 'yn': False,
                'contexto': '', 'trust': False}
    return None


def en_su_prompt(texto) -> bool:
    """Is the CLI's prompt box on screen, with nothing on top of it?"""
    lineas, crudas = _limpiar_par(texto)
    return _indice_prompt_entrada(lineas, crudas) is not None and pantalla_bloqueante(texto) is None


def se_puede_interrumpir(texto) -> bool:
    """Does the CLI itself say it is working (its «esc to interrupt» status line)?"""
    lineas = [l for l in _limpiar(texto) if l]
    return any(_INTERRUMPIR_RE.search(l) for l in lineas[-_INTERRUMPIR_COLA:])


def _pregunta_seleccion(lineas: list, crudas: list, sel) -> dict:
    i_primera, _, opciones, _ = sel
    piso = _piso_dialogo(lineas, crudas, i_primera)
    marca = _marcador_setup(lineas[:i_primera])
    if marca:
        pregunta, i_preg, i_fin = _pregunta_de_marca(marca[1]), marca[0], marca[0]
    else:
        pregunta, i_preg, i_fin = _pregunta_arriba(lineas, i_primera, piso)
        if not pregunta:
            pregunta, i_preg, i_fin = _titulo_arriba(lineas, i_primera, piso)
    return {
        'pregunta': pregunta or L('Elegí una opción', 'Choose an option'),
        'opciones': opciones,
        'yn': False,
        'contexto': (_contexto_menu(lineas, i_preg, i_fin, i_primera)
                     if i_preg is not None else ''),
    }


def _pregunta_continuar(lineas: list, i_enter: int) -> str:
    """Para «Press Enter to continue»: el título de la pantalla (la primera
    línea con contenido del bloque de arriba) o la propia línea."""
    titulo, _, _ = _titulo_arriba(lineas, i_enter)
    return (titulo or lineas[i_enter]).rstrip(':').strip()[:_TOPE_PREGUNTA]


def motivo_bloqueo(pantalla, nombre: str = '') -> str:
    """Por qué no se le puede pegar nada a esta terminal, para el chat y el
    mailbox («Claude Code #2 está en su pantalla de configuración…»). '' si
    `pantalla` es None. Pura."""
    if not pantalla:
        return ''
    quien = nombre or L('la terminal', 'the terminal')
    preg = (pantalla.get('pregunta') or '').strip()
    cita = f' («{preg[:80]}{"…" if len(preg) > 80 else ""}»)' if preg else ''
    tipo = pantalla.get('tipo')
    if tipo == 'setup':
        return L(f'{quien} está en su pantalla de configuración{cita} — terminala ahí primero',
                 f'{quien} is on its setup screen{cita} — finish it there first')
    if tipo == 'panel':
        return L(f'{quien} tiene una pantalla abierta{cita} — cerrala ahí primero (Esc)',
                 f'{quien} has a screen open{cita} — close it there first (Esc)')
    if tipo == 'continuar':
        return L(f'{quien} espera un Enter{cita} — seguí en esa terminal primero',
                 f'{quien} is waiting for Enter{cita} — continue in that terminal first')
    return L(f'{quien} tiene un menú en pantalla esperando una elección{cita}',
             f'{quien} has a menu on screen waiting for a choice{cita}')


# ─── API ──────────────────────────────────────────────────────────────────────

def extraer_pregunta(texto):
    """La pregunta que la cola del pane le está haciendo al usuario.

    → {'pregunta': str, 'opciones': [{'tecla': '1', 'texto': 'Yes'}, ...],
       'yn': bool, 'contexto': str} o None.
    `opciones` solo trae algo para menús interactivos (el dígito los contesta;
    en los menús sin número, `mover:<n>`), prompts y/n y pantallas «Press
    Enter»; una pregunta suelta se contesta con texto libre."""
    lineas, crudas = _limpiar_par(texto)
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
        piso = _piso_dialogo(lineas, crudas, i_primera)
        pregunta, i_preg, i_fin = _pregunta_arriba(lineas, i_primera, piso)
        if not pregunta:
            pregunta, i_preg, i_fin = _titulo_arriba(lineas, i_primera, piso)
        return {
            'pregunta': pregunta or L('Elegí una opción', 'Choose an option'),
            'opciones': opciones,
            'yn': False,
            'contexto': (_contexto_menu(lineas, i_preg, i_fin, i_primera)
                         if i_preg is not None else ''),
        }

    # Menú SIN número, pantalla de primer arranque o «Press Enter»: antes
    # quedaban como «Esperando tu respuesta» sin texto, y un «Responder…»
    # + Enter elegía la opción marcada (el «No, exit» del trust).
    pant = pantalla_bloqueante(texto)
    if pant and (pant['tipo'] in ('seleccion', 'setup', 'continuar') or pant['opciones']):
        return {k: pant[k] for k in ('pregunta', 'opciones', 'yn', 'contexto')}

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
    · lado:<n>   → n × Right + Enter: the n-th option of a horizontal bar
    · mover:<n>  → n × Down (o Up si n < 0) + Enter: la opción n-ésima de un
                   menú sin número, contada desde el cursor (mover:0 = Enter)
    · texto      → saneado (sin caracteres de control, saltos → espacio,
                   máx. 2000) + Enter
    · otra tecla, o nada → None"""
    t = '' if tecla is None else str(tecla).strip()
    if t:
        if len(t) == 1 and t in '123456789':
            return [('texto', t)]
        if t.lower() in ('y', 'n'):
            return [('texto', t.lower()), ('tecla', 'Enter')]
        m = _MOVER_RE.match(t)
        if m:
            n = int(m.group(1))
            return [('tecla', 'Down' if n > 0 else 'Up')] * abs(n) + [('tecla', 'Enter')]
        m = _LADO_RE.match(t)
        if m:
            return [('tecla', 'Right')] * int(m.group(1)) + [('tecla', 'Enter')]
        return None
    if texto is None:
        return None
    s = re.sub(r'[\r\n\t]+', ' ', str(texto))
    s = _CONTROL_RE.sub('', s).strip()[:_TOPE_TEXTO_LIBRE].rstrip()
    if not s:
        return None
    return [('texto', s), ('tecla', 'Enter')]
