"""JARVIS — Agents: the PURE layer of a turn. It turns what the headless CLI prints (`claude -p --output-format
stream-json`) into the events the chat paints, and decides what asks for permission. No I/O: all of it is tested
with recorded lines of the real CLI.

  eventos(linea)           a line of stream-json → chat events
  paso_de(nombre, ent)     a tool → {tipo, titulo, detalle} people can read
  categoria(nombre)        which permission a tool belongs to
  decidir(permisos, cat)   'permitir' | 'preguntar'
"""
import json
import re

from plotspace.core.idioma_ui import L

# ─── Permissions ──────────────────────────────────────────────────────────────
# What the person chooses per agent: 'preguntar' or 'permitir'. Looking never asks. WHERE it can touch is
# another thing (agentes_aislado): a new agent is confined to its folder and doesn't ask in there.
CATEGORIAS = ('comandos', 'archivos', 'navegador', 'web')
PERMISOS_DEFECTO = {
    'comandos': 'preguntar',
    'archivos': 'preguntar',
    'navegador': 'preguntar',
    'web': 'permitir',
}
PERMISOS_AISLADO = {**PERMISOS_DEFECTO, 'comandos': 'permitir', 'archivos': 'permitir'}
# Of the browser, only what ACTS on the page asks (per site).
_NAV_ACTUA = {'navegador_click', 'navegador_escribir', 'navegador_tecla', 'navegador_dialogo'}
# Jarvis tools that run a program or start an agent: like Bash.
_COMO_COMANDO = {'terminal_tarea', 'escritorio_abrir_app'}
# What GROWS the agent's automatic work (new or changed automations, requests to another agent): it doesn't
# ask in the person's turns, it does in the ones an untrusted third party started. A mail can't leave an
# automation «every 5 minutes» nor wake other agents.
AUTOMATIZACION = 'automatizacion'
_AUTOMATIZA = {'rutina_crear', 'rutina_editar', 'rutina_borrar', 'pedir_a_agente'}

_ARCHIVOS = {'Write', 'Edit', 'MultiEdit', 'NotebookEdit'}
_LECTURA = {'Read', 'Glob', 'Grep', 'LS', 'TodoWrite', 'Task', 'TaskCreate',
            'TaskUpdate', 'TaskList', 'TaskGet', 'ToolSearch'}
_WEB = {'WebFetch', 'WebSearch'}
PREFIJO_MCP = 'mcp__jarvis__'


def herramienta_corta(nombre: str) -> str:
    """`mcp__jarvis__navegador_abrir` → `navegador_abrir`."""
    n = str(nombre or '')
    return n[len(PREFIJO_MCP):] if n.startswith(PREFIJO_MCP) else n


def categoria(nombre: str) -> str:
    n = str(nombre or '')
    corta = herramienta_corta(n)
    if n in ('Bash', 'BashOutput', 'KillShell', 'KillBash'):
        return 'comandos'
    if n in _ARCHIVOS:
        return 'archivos'
    if n in _WEB:
        return 'web'
    if corta in _NAV_ACTUA:
        return 'navegador'
    if corta.startswith('navegador_'):
        return 'lectura'
    if corta in _COMO_COMANDO:
        return 'comandos'
    if corta == 'escritorio_ver':
        return 'lectura'
    if corta.startswith('escritorio_'):  # over a terminal it is a command: Motor.permiso sees to it
        return 'navegador'
    if corta in ('proyectos_ver', 'terminal_estado', 'pull_requests'):
        return 'lectura'
    if corta in _AUTOMATIZA:
        return AUTOMATIZACION
    if n in _LECTURA or corta in ('recordar', 'olvidar'):
        return 'lectura'
    if corta.startswith(('rutina_', 'correo_')):  # listing/pausing automations and reading its mail: no approval
        return 'lectura'
    return 'otro'


def categoria_de(nombre: str, entrada=None) -> str:
    """Like `categoria`, looking at the input too: RESUMING an automation turns automatic work on again, so
    in a third party's turn it asks as creating one does. Pausing doesn't."""
    if herramienta_corta(nombre) == 'rutina_pausar' and isinstance(entrada, dict) \
            and entrada.get('pausada') is False:
        return AUTOMATIZACION
    return categoria(nombre)


def permisos_normalizados(p) -> dict:
    """What is stored over the defaults; odd values → the default. `sitios` = hosts where the browser may
    act without asking."""
    base = dict(PERMISOS_DEFECTO)
    base['sitios'] = []
    if isinstance(p, str):
        try:
            p = json.loads(p)
        except ValueError:
            p = {}
    if isinstance(p, dict):
        for k in CATEGORIAS:
            if p.get(k) in ('preguntar', 'permitir'):
                base[k] = p[k]
        sitios = p.get('sitios')
        if isinstance(sitios, list):
            base['sitios'] = sorted({str(x).strip().lower() for x in sitios
                                     if isinstance(x, str) and x.strip()})[:100]
    return base


def decidir(permisos, cat: str, sitio: str = '') -> str:
    """'permitir' or 'preguntar'. Reading and tools without a category don't bother the person."""
    if cat not in CATEGORIAS:
        return 'permitir'
    p = permisos_normalizados(permisos)
    if cat == 'navegador' and sitio and sitio.lower() in p['sitios']:
        return 'permitir'
    return p[cat]


# ─── Pasos legibles ───────────────────────────────────────────────────────────

def _corto(v, n=160) -> str:
    s = str(v or '').strip().replace('\n', ' ⏎ ')
    return s if len(s) <= n else s[:n - 1] + '…'


def motivo_de(entrada: dict) -> str:
    """The reason the agent gave in the call (`description` in Bash, `motivo` in Jarvis' tools)."""
    e = entrada if isinstance(entrada, dict) else {}
    return _corto(e.get('motivo') or e.get('description') or '', 200)


def paso_de(nombre: str, entrada: dict) -> dict:
    """{tipo, titulo, detalle} of a tool, for its line in the chat. The front translates `titulo`."""
    e = entrada if isinstance(entrada, dict) else {}
    corta = herramienta_corta(nombre)
    if nombre == 'Bash':
        return {'tipo': 'comando', 'titulo': 'Ejecutó un comando', 'detalle': _corto(e.get('command'), 300)}
    if nombre == 'Read':
        return {'tipo': 'leer', 'titulo': 'Leyó un archivo', 'detalle': _corto(e.get('file_path'))}
    if nombre == 'Write':
        return {'tipo': 'crear', 'titulo': 'Escribió un archivo', 'detalle': _corto(e.get('file_path'))}
    if nombre in ('Edit', 'MultiEdit', 'NotebookEdit'):
        return {'tipo': 'editar', 'titulo': 'Editó un archivo',
                'detalle': _corto(e.get('file_path') or e.get('notebook_path'))}
    if nombre in ('Glob', 'Grep', 'LS'):
        return {'tipo': 'buscar', 'titulo': 'Buscó en los archivos',
                'detalle': _corto(e.get('pattern') or e.get('path'))}
    if nombre == 'WebSearch':
        return {'tipo': 'web', 'titulo': 'Buscó en la web', 'detalle': _corto(e.get('query'))}
    if nombre == 'WebFetch':
        return {'tipo': 'web', 'titulo': 'Leyó una página', 'detalle': _corto(e.get('url'))}
    if corta == 'navegador_abrir':
        return {'tipo': 'navegador', 'titulo': 'Abrió una página', 'detalle': _corto(e.get('url'))}
    if corta == 'navegador_ver':
        return {'tipo': 'navegador', 'titulo': 'Miró el navegador', 'detalle': ''}
    if corta == 'navegador_click':
        ref = e.get('ref')
        return {'tipo': 'navegador', 'titulo': 'Hizo clic en el navegador',
                'detalle': f'[{ref}]' if ref not in (None, '') else _corto(f'{e.get("x")}, {e.get("y")}')}
    if corta == 'navegador_escribir':
        return {'tipo': 'navegador', 'titulo': 'Escribió en el navegador', 'detalle': _corto(e.get('texto'), 80)}
    if corta == 'navegador_dialogo':
        return {'tipo': 'navegador', 'titulo': 'Respondió un diálogo de la página', 'detalle': _corto(e.get('accion'))}
    if corta == 'navegador_pestanas':
        return {'tipo': 'navegador', 'titulo': 'Miró sus pestañas', 'detalle': ''}
    if corta.startswith('navegador_'):
        return {'tipo': 'navegador', 'titulo': 'Usó el navegador', 'detalle': _corto(e.get('tecla') or e.get('direccion') or '')}
    if corta == 'escritorio_ver':
        return {'tipo': 'escritorio', 'titulo': 'Miró su pantalla', 'detalle': ''}
    if corta == 'escritorio_abrir_app':
        return {'tipo': 'escritorio', 'titulo': 'Abrió un programa', 'detalle': _corto(e.get('comando'), 200)}
    if corta.startswith('escritorio_'):
        return {'tipo': 'escritorio', 'titulo': 'Usó su pantalla',
                'detalle': _corto(e.get('texto') or e.get('tecla') or
                                  (f'{e.get("x")}, {e.get("y")}' if 'x' in e else ''), 80)}
    if corta == 'terminal_tarea':
        partes = [x for x in (e.get('cli') or 'claude', e.get('proyecto')) if x]
        return {'tipo': 'terminal', 'titulo': 'Le pasó una tarea a una terminal',
                'detalle': _corto(' · '.join(str(x) for x in partes) + ': ' + str(e.get('tarea') or ''), 240)}
    if corta == 'terminal_estado':
        return {'tipo': 'terminal', 'titulo': 'Miró cómo va una terminal', 'detalle': _corto(f'#{e.get("terminal_id")}')}
    if corta == 'proyectos_ver':
        return {'tipo': 'terminal', 'titulo': 'Miró los proyectos y sus terminales', 'detalle': ''}
    if corta == 'pull_requests':
        return {'tipo': 'pr', 'titulo': 'Miró los pull requests', 'detalle': _corto(f'#{e["numero"]}' if e.get('numero') else '')}
    if corta == 'pedir_a_agente':
        return {'tipo': 'agente', 'titulo': 'Le pidió algo a otro agente', 'detalle': _corto(e.get('agente'))}
    if corta == 'recordar':
        return {'tipo': 'memoria', 'titulo': 'Guardó un recuerdo', 'detalle': _corto(e.get('texto'))}
    if corta == 'olvidar':
        return {'tipo': 'memoria', 'titulo': 'Olvidó un recuerdo', 'detalle': ''}
    if corta.startswith('rutina_'):
        titulos = {'rutina_crear': 'Creó una automatización', 'rutina_listar': 'Listó sus automatizaciones',
                   'rutina_editar': 'Editó una automatización', 'rutina_borrar': 'Borró una automatización',
                   'rutina_pausar': 'Pausó una automatización' if e.get('pausada') else 'Reanudó una automatización'}
        return {'tipo': 'rutina', 'titulo': titulos.get(corta, 'Usó sus automatizaciones'),
                'detalle': _corto(e.get('nombre') or e.get('id') or '')}
    if corta == 'correo_buscar':
        return {'tipo': 'correo', 'titulo': 'Leyó el correo', 'detalle': _corto(e.get('consulta'))}
    if corta == 'correo_leer':
        return {'tipo': 'correo', 'titulo': 'Abrió un correo', 'detalle': ''}
    if nombre in ('TodoWrite', 'TaskCreate', 'TaskUpdate'):
        return {'tipo': 'plan', 'titulo': 'Actualizó su plan', 'detalle': ''}
    if nombre == 'Task':
        return {'tipo': 'agente', 'titulo': 'Delegó una subtarea', 'detalle': _corto(e.get('description'))}
    return {'tipo': 'otro', 'titulo': 'Usó una herramienta', 'detalle': _corto(corta)}


def _texto_resultado(contenido) -> str:
    if isinstance(contenido, str):
        return contenido
    if isinstance(contenido, list):
        partes = []
        for b in contenido:
            if isinstance(b, dict):
                if b.get('type') == 'text':
                    partes.append(b.get('text') or '')
                elif b.get('type') == 'image':
                    partes.append('[imagen]')
        return '\n'.join(partes)
    return ''


# ─── The stream-json parser ───────────────────────────────────────────────────

def eventos(linea: str):
    """Eventos del chat a partir de UNA línea del CLI:
      {'t': 'sesion', 'id'}                         init: id de sesión para --resume
      {'t': 'delta', 'texto'}                       texto en vivo
      {'t': 'texto', 'texto'}                       bloque de texto completo
      {'t': 'paso', 'id', 'herramienta', 'tipo', 'titulo', 'detalle', 'categoria'}
      {'t': 'paso_fin', 'id', 'ok', 'resumen'}
      {'t': 'fin', 'ok', 'texto', 'sesion', 'turnos', 'subtipo', 'ms'}
    Líneas que no son JSON o no interesan → nada."""
    linea = (linea or '').strip()
    if not linea or linea[0] != '{':
        return
    try:
        d = json.loads(linea)
    except ValueError:
        return
    t = d.get('type')
    if t == 'system' and d.get('subtype') == 'init':
        if d.get('session_id'):
            yield {'t': 'sesion', 'id': d['session_id']}
    elif t == 'stream_event':
        ev = d.get('event') or {}
        if d.get('parent_tool_use_id'):
            return  # a subagent's text isn't the answer
        if ev.get('type') == 'content_block_delta':
            delta = ev.get('delta') or {}
            if delta.get('type') == 'text_delta' and delta.get('text'):
                yield {'t': 'delta', 'texto': delta['text']}
    elif t == 'assistant':
        if d.get('parent_tool_use_id'):
            return
        for b in ((d.get('message') or {}).get('content') or []):
            if not isinstance(b, dict):
                continue
            if b.get('type') == 'text' and (b.get('text') or '').strip():
                yield {'t': 'texto', 'texto': b['text']}
            elif b.get('type') == 'tool_use':
                nombre = b.get('name') or '?'
                p = paso_de(nombre, b.get('input') or {})
                yield {'t': 'paso', 'id': b.get('id') or '', 'herramienta': herramienta_corta(nombre),
                       'categoria': categoria(nombre), **p}
    elif t == 'user':
        if d.get('parent_tool_use_id'):
            return
        contenido = (d.get('message') or {}).get('content')
        if not isinstance(contenido, list):
            return
        for b in contenido:
            if isinstance(b, dict) and b.get('type') == 'tool_result':
                texto = _texto_resultado(b.get('content'))
                yield {'t': 'paso_fin', 'id': b.get('tool_use_id') or '',
                       'ok': not b.get('is_error'), 'resumen': _corto(texto, 400)}
    elif t == 'result':
        yield {'t': 'fin', 'ok': not d.get('is_error'),
               'texto': d.get('result') or ' · '.join(str(x) for x in d.get('errors') or []),
               'sesion': d.get('session_id') or '', 'turnos': d.get('num_turns') or 0,
               'subtipo': d.get('subtype') or '', 'ms': d.get('duration_ms') or 0}


# ─── The agent's message, as it grows ─────────────────────────────────────────

def nuevo_turno() -> dict:
    return {'texto': '', 'pasos': [], 'vivo': ''}


def aplicar(turno: dict, ev: dict, ahora: float) -> dict:
    """Adds an event to the turn, in place. `texto` = what was said, by blocks; `vivo` = the text arriving
    now, cleared when its block closes."""
    t = ev.get('t')
    if t == 'delta':
        turno['vivo'] += ev['texto']
    elif t == 'texto':
        turno['vivo'] = ''
        sep = '\n\n' if turno['texto'] else ''
        turno['texto'] += sep + ev['texto'].strip()
    elif t == 'paso':
        turno['vivo'] = ''
        turno['pasos'].append({'id': ev['id'], 'herramienta': ev['herramienta'],
                               'tipo': ev['tipo'], 'titulo': ev['titulo'], 'detalle': ev['detalle'],
                               'categoria': ev['categoria'], 'estado': 'corriendo',
                               'inicio': ahora, 'fin': None, 'resumen': ''})
    elif t == 'paso_fin':
        for p in turno['pasos']:
            if p['id'] == ev['id']:
                p['estado'] = 'ok' if ev['ok'] else 'error'
                # The person didn't allow it (Motor.permiso notes the tool): it didn't «fail».
                neg = turno.get('denegados') or []
                if not ev['ok'] and p.get('herramienta') in neg:
                    neg.remove(p['herramienta'])
                    p['estado'] = 'denegado'
                p['fin'] = ahora
                p['resumen'] = ev['resumen']
                break
    elif t == 'fin':
        turno['vivo'] = ''
        if not turno['texto'] and ev.get('texto'):
            turno['texto'] = ev['texto'].strip()
        for p in turno['pasos']:
            if p['estado'] == 'corriendo':
                p['estado'] = 'ok' if ev.get('ok') else 'error'
                p['fin'] = ahora
    return turno


# ─── What went wrong, in the person's words ───────────────────────────────────
_SIN_RED = re.compile(r'ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|EAI_AGAIN|connection (?:error|refused)|'
                      r'unable to connect|fetch failed|network error', re.I)
_CAIDO = re.compile(r'\b50[0-4]\b|internal server error|api_error|server-side', re.I)


def error_claro(crudo: str, cli: str = 'claude') -> dict:
    """The CLI's error text → {codigo, error, detalle}: a sentence the person can act on, and the
    original apart (the chat keeps it one click away)."""
    from plotspace.core.orq_cli import diagnosticar
    crudo = str(crudo or '').strip()
    d = diagnosticar(crudo)
    codigo = d['codigo']
    quien = 'Claude' if cli == 'claude' else 'OpenCode'
    if codigo == 'otro':
        codigo = 'sin_red' if _SIN_RED.search(crudo) else 'sobrecarga' if _CAIDO.search(crudo) else 'otro'
    if codigo == 'limite':
        vuelve = L(f' Vuelve: {d["reset"]}.', f' Resets {d["reset"]}.') if d.get('reset') else ''
        error = L(f'Se terminó el uso de tu cuenta de {quien}.{vuelve}', f'Your {quien} account reached its limit.{vuelve}')
    elif codigo == 'login':
        error = L(f'Tu cuenta de {quien} pide que inicies sesión de nuevo.', f'Your {quien} account needs you to sign in again.')
    elif codigo == 'sobrecarga':
        error = L(f'{quien} no está respondiendo bien. Probá de nuevo en unos minutos.',
                  f"{quien} isn't responding well. Try again in a few minutes.")
    elif codigo == 'sin_red':
        error = L(f'No pude conectarme con {quien}. Revisá tu conexión a internet.',
                  f"I couldn't reach {quien}. Check your internet connection.")
    elif codigo == 'no_instalado':
        error = L(f'{quien} no está instalado en esta máquina.', f"{quien} isn't installed on this machine.")
    else:
        error = L(f'{quien} se cortó antes de terminar. Escribile «seguí» para que lo retome.',
                  f'{quien} stopped before finishing. Write “go on” to pick it up.')
    return {'codigo': codigo, 'error': error, 'detalle': crudo[:600]}


def sin_repetir_error(texto: str, error: str) -> str:
    """What the agent wrote, without the error the CLI repeats as if it were its answer."""
    texto, error = str(texto or '').strip(), str(error or '').strip()
    return texto[:-len(error)].strip() if error and texto.endswith(error) else texto
