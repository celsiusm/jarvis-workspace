"""JARVIS — Las COMPAÑÍAS de modelos que la persona conecta para sus agentes.

No es una lista de modelos: es «conectá tu cuenta de X y sus modelos aparecen».
  · gratis       OpenCode Zen: modelos gratis sin clave (DeepSeek Flash, GLM, MiMo…)
  · suscripción  ChatGPT Plus/Pro y GitHub Copilot (inicio de sesión de OpenCode). La de
                 Claude no va acá: es una cuenta de ⚙ → Cuentas y modelos, con su propio motor
  · clave        Anthropic, OpenAI, Google, xAI, DeepSeek, OpenRouter, Groq, Mistral…
  · local        Ollama y LM Studio en esta máquina
  · compatible   cualquier servicio compatible con OpenAI (URL + clave opcional)

Todas corren con OpenCode: sin él instalado, una compañía agregada NO está conectada
(`falta: 'opencode'`). En cada turno Jarvis le pasa las
claves guardadas como variables de entorno (las que OpenCode ya conoce por compañía)
y los proveedores locales/compatibles en la config inline. Las claves viven en
`data/proveedores.json` (0600) y NUNCA salen hacia el navegador: sólo «…abcd».
"""
import hashlib
import json
import os
import re
import tempfile
import threading
import time
import urllib.error
import urllib.request

from plotspace.core.datadir import ruta_data

# id = el de OpenCode / models.dev (así OpenCode reconoce la clave sin más config).
CATALOGO = [
    {'id': 'opencode', 'nombre': 'OpenCode Zen', 'tipo': 'gratis', 'formas': ['gratis', 'clave'],
     'env': ['OPENCODE_API_KEY'], 'url_clave': 'https://opencode.ai/auth',
     'nota': 'Modelos gratis, sin clave.'},
    {'id': 'anthropic', 'nombre': 'Anthropic', 'tipo': 'clave', 'formas': ['clave'],
     'env': ['ANTHROPIC_API_KEY'], 'url_clave': 'https://console.anthropic.com/settings/keys',
     'nota': 'Claude con una clave de API (tu suscripción va arriba).',
     'prueba': ('https://api.anthropic.com/v1/models', 'anthropic')},
    {'id': 'openai', 'nombre': 'OpenAI', 'tipo': 'clave', 'formas': ['login', 'clave'],
     'env': ['OPENAI_API_KEY'], 'url_clave': 'https://platform.openai.com/api-keys',
     'nota': 'GPT con tu ChatGPT Plus o Pro, o con una clave de API.',
     'prueba': ('https://api.openai.com/v1/models', 'bearer')},
    {'id': 'google', 'nombre': 'Google', 'tipo': 'clave', 'formas': ['clave'],
     'env': ['GOOGLE_GENERATIVE_AI_API_KEY'], 'url_clave': 'https://aistudio.google.com/apikey',
     'nota': 'Gemini. La clave de AI Studio tiene una capa gratis.',
     'prueba': ('https://generativelanguage.googleapis.com/v1beta/models', 'google')},
    {'id': 'xai', 'nombre': 'xAI', 'tipo': 'clave', 'formas': ['clave'],
     'env': ['XAI_API_KEY'], 'url_clave': 'https://console.x.ai',
     'nota': 'Grok.', 'prueba': ('https://api.x.ai/v1/models', 'bearer')},
    {'id': 'deepseek', 'nombre': 'DeepSeek', 'tipo': 'clave', 'formas': ['clave'],
     'env': ['DEEPSEEK_API_KEY'], 'url_clave': 'https://platform.deepseek.com/api_keys',
     'nota': 'DeepSeek directo, muy barato.', 'prueba': ('https://api.deepseek.com/models', 'bearer')},
    {'id': 'openrouter', 'nombre': 'OpenRouter', 'tipo': 'clave', 'formas': ['clave'],
     'env': ['OPENROUTER_API_KEY'], 'url_clave': 'https://openrouter.ai/keys',
     'nota': 'Cientos de modelos con una sola clave, varios gratis.',
     'prueba': ('https://openrouter.ai/api/v1/key', 'bearer')},
    {'id': 'github-copilot', 'nombre': 'GitHub Copilot', 'tipo': 'suscripcion', 'formas': ['login'],
     'env': [], 'nota': 'Los modelos de tu plan de Copilot.'},
    {'id': 'groq', 'nombre': 'Groq', 'tipo': 'clave', 'formas': ['clave'],
     'env': ['GROQ_API_KEY'], 'url_clave': 'https://console.groq.com/keys',
     'nota': 'Modelos abiertos muy rápidos, con capa gratis.',
     'prueba': ('https://api.groq.com/openai/v1/models', 'bearer')},
    {'id': 'mistral', 'nombre': 'Mistral', 'tipo': 'clave', 'formas': ['clave'],
     'env': ['MISTRAL_API_KEY'], 'url_clave': 'https://console.mistral.ai/api-keys',
     'nota': 'Mistral y Codestral.', 'prueba': ('https://api.mistral.ai/v1/models', 'bearer')},
    {'id': 'moonshotai', 'nombre': 'Moonshot', 'tipo': 'clave', 'formas': ['clave'],
     'env': ['MOONSHOT_API_KEY'], 'url_clave': 'https://platform.moonshot.ai/console/api-keys',
     'nota': 'Kimi.', 'prueba': ('https://api.moonshot.ai/v1/models', 'bearer')},
    {'id': 'zai', 'nombre': 'Z.AI', 'tipo': 'clave', 'formas': ['clave'],
     'env': ['ZHIPU_API_KEY'], 'url_clave': 'https://z.ai/manage-apikey/apikey-list', 'nota': 'GLM.'},
    {'id': 'togetherai', 'nombre': 'Together AI', 'tipo': 'clave', 'formas': ['clave'],
     'env': ['TOGETHER_API_KEY'], 'url_clave': 'https://api.together.ai/settings/api-keys',
     'nota': 'Modelos abiertos.', 'prueba': ('https://api.together.xyz/v1/models', 'bearer')},
    {'id': 'fireworks-ai', 'nombre': 'Fireworks', 'tipo': 'clave', 'formas': ['clave'],
     'env': ['FIREWORKS_API_KEY'], 'url_clave': 'https://fireworks.ai/account/api-keys',
     'nota': 'Modelos abiertos.', 'prueba': ('https://api.fireworks.ai/inference/v1/models', 'bearer')},
    {'id': 'cerebras', 'nombre': 'Cerebras', 'tipo': 'clave', 'formas': ['clave'],
     'env': ['CEREBRAS_API_KEY'], 'url_clave': 'https://cloud.cerebras.ai',
     'nota': 'Modelos abiertos a máxima velocidad.', 'prueba': ('https://api.cerebras.ai/v1/models', 'bearer')},
    {'id': 'ollama', 'nombre': 'Ollama', 'tipo': 'local', 'formas': ['url'], 'env': [],
     'base_url': 'http://127.0.0.1:11434/v1', 'nota': 'Modelos que corren en esta máquina.'},
    {'id': 'lmstudio', 'nombre': 'LM Studio', 'tipo': 'local', 'formas': ['url'], 'env': [],
     'base_url': 'http://127.0.0.1:1234/v1', 'nota': 'Modelos que corren en esta máquina.'},
]
POR_ID = {p['id']: p for p in CATALOGO}
# Las que entran por «iniciar sesión» de OpenCode (`opencode auth login`).
LOGIN = ('openai', 'github-copilot', 'anthropic')
# El server de Jarvis la saca a propósito del entorno de los agentes (la suscripción,
# nunca la API paga): una ANTHROPIC_API_KEY del entorno NO cuenta como conectada.
_ENV_IGNORADAS = {'ANTHROPIC_API_KEY'}

_RE_ID_PROPIO = re.compile(r'^custom-[a-z0-9][a-z0-9-]{0,30}$')
_RE_MODELO_LOCAL = re.compile(r'^[A-Za-z0-9._:/@+\-]{1,120}$')
_lock = threading.Lock()


# ─── Guardado (0600, nunca al navegador) ──────────────────────────────────────

def _ruta() -> str:
    return ruta_data('proveedores.json')


def leer() -> dict:
    try:
        with open(_ruta(), encoding='utf-8') as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _escribir(datos: dict):
    ruta = _ruta()
    os.makedirs(os.path.dirname(ruta), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(ruta), prefix='.proveedores-')
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            json.dump(datos, f, ensure_ascii=False, indent=1)
        os.replace(tmp, ruta)
        os.chmod(ruta, 0o600)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    olvidar_cache()


def pista(clave: str) -> str:
    c = str(clave or '')
    return f'…{c[-4:]}' if len(c) >= 8 else ('…' if c else '')


def validar_url(url: str) -> str:
    u = str(url or '').strip().rstrip('/')
    if not re.match(r'^https?://[^\s/@]+(:\d{1,5})?(/[^\s]*)?$', u):
        raise ValueError('La dirección tiene que empezar con http:// o https://')
    return u


def slug_propio(nombre: str) -> str:
    s = re.sub(r'[^a-z0-9]+', '-', str(nombre or '').lower()).strip('-')[:30] or 'servicio'
    return f'custom-{s}'


def guardar(pid: str, datos: dict) -> dict:
    """Conecta (o actualiza) una compañía. `datos`: clave · base_url · nombre (propio) ·
    modelos (local/propio). Devuelve su estado (sin la clave)."""
    datos = datos if isinstance(datos, dict) else {}
    cat = POR_ID.get(pid)
    propio = bool(_RE_ID_PROPIO.match(pid or ''))
    if not cat and not propio:
        raise ValueError('Compañía desconocida.')
    with _lock:
        todo = leer()
        prev = dict(todo.get(pid) or {})
        if 'clave' in datos:
            clave = str(datos.get('clave') or '').strip()
            if clave and (len(clave) > 400 or re.search(r'\s', clave)):
                raise ValueError('Esa clave no parece válida.')
            if clave:
                prev['clave'] = clave
            else:
                prev.pop('clave', None)
        if propio or (cat and cat['tipo'] == 'local'):
            base = datos.get('base_url', prev.get('base_url') or (cat or {}).get('base_url'))
            prev['base_url'] = validar_url(base)
            if propio:
                nombre = str(datos.get('nombre', prev.get('nombre')) or '').strip()[:40]
                if not nombre:
                    raise ValueError('Ponele un nombre.')
                prev['nombre'] = nombre
            if 'modelos' in datos:
                prev['modelos'] = [m for m in (str(x).strip() for x in (datos.get('modelos') or []))
                                   if _RE_MODELO_LOCAL.match(m)][:200]
        elif not prev.get('clave'):
            raise ValueError('Falta la clave.')
        prev['ts'] = int(time.time())
        todo[pid] = prev
        _escribir(todo)
    return estado_de(pid)


def borrar(pid: str) -> bool:
    with _lock:
        todo = leer()
        if pid not in todo:
            return False
        todo.pop(pid)
        _escribir(todo)
    return True


# ─── Qué está conectado (sin leer valores ajenos) ─────────────────────────────

def ruta_auth_opencode() -> str:
    base = os.environ.get('XDG_DATA_HOME') or os.path.join(os.path.expanduser('~'), '.local', 'share')
    return os.path.join(base, 'opencode', 'auth.json')


def sesiones_opencode() -> dict:
    """{proveedor: 'oauth'|'api'|…} de `opencode auth login` — sólo el TIPO, nunca el token."""
    try:
        with open(ruta_auth_opencode(), encoding='utf-8') as f:
            d = json.load(f)
    except (OSError, ValueError):
        return {}
    if not isinstance(d, dict):
        return {}
    return {k: str((v or {}).get('type') or 'api') for k, v in d.items() if isinstance(v, dict)}


def _env_presente(cat: dict, entorno=None) -> bool:
    entorno = os.environ if entorno is None else entorno
    return any(entorno.get(k) for k in cat.get('env') or [] if k not in _ENV_IGNORADAS)


def _hay_opencode() -> bool:
    from plotspace.core import agentes_motores      # it imports this module
    return agentes_motores.instalado('opencode')


def estado_de(pid: str, guardado: dict = None, sesiones: dict = None, entorno=None, opencode: bool = None) -> dict:
    """`agregada` = the person gave it something to connect with (or it is the free one);
    `conectado` = it can be used right now; `falta` = what stops it ('opencode' or '')."""
    guardado = leer() if guardado is None else guardado
    sesiones = sesiones_opencode() if sesiones is None else sesiones
    g = guardado.get(pid) or {}
    cat = POR_ID.get(pid) or {'id': pid, 'nombre': g.get('nombre') or pid, 'tipo': 'compatible',
                               'formas': ['url', 'clave'], 'env': [], 'nota': 'Servicio compatible con OpenAI.'}
    fuente = None
    if g.get('clave') or (cat['tipo'] in ('local', 'compatible') and g.get('base_url')):
        fuente = 'jarvis'
    elif pid in sesiones:
        fuente = 'sesion' if sesiones[pid] == 'oauth' else 'opencode'
    elif _env_presente(cat, entorno):
        fuente = 'entorno'
    opencode = _hay_opencode() if opencode is None else opencode
    agregada = bool(fuente) or cat['tipo'] == 'gratis'
    out = {
        'id': pid, 'nombre': cat['nombre'], 'tipo': cat['tipo'], 'formas': list(cat.get('formas') or []),
        'nota': cat.get('nota') or '', 'url_clave': cat.get('url_clave') or '',
        'agregada': agregada, 'conectado': agregada and opencode,
        'falta': 'opencode' if agregada and not opencode else '', 'fuente': fuente,
        'pista': pista(g.get('clave')), 'probable': bool(cat.get('prueba')) or cat['tipo'] in ('local', 'compatible'),
    }
    if cat['tipo'] in ('local', 'compatible'):
        out['base_url'] = g.get('base_url') or cat.get('base_url') or ''
        out['modelos'] = list(g.get('modelos') or [])
    if 'login' in out['formas'] or pid in LOGIN:
        out['sesion'] = sesiones.get(pid) == 'oauth'
    return out


def estado() -> list:
    guardado, sesiones, opencode = leer(), sesiones_opencode(), _hay_opencode()
    ids = [p['id'] for p in CATALOGO] + sorted(k for k in guardado if _RE_ID_PROPIO.match(k))
    return [estado_de(pid, guardado, sesiones, opencode=opencode) for pid in ids]


# ─── Lo que recibe cada turno de OpenCode ─────────────────────────────────────

def env_turno(guardado: dict = None) -> dict:
    """Las claves guardadas en Jarvis, con el nombre de variable que OpenCode ya conoce."""
    guardado = leer() if guardado is None else guardado
    env = {}
    for pid, g in guardado.items():
        cat = POR_ID.get(pid)
        if cat and g.get('clave') and cat.get('env'):
            env[cat['env'][0]] = g['clave']
    return env


def config_turno(guardado: dict = None) -> dict:
    """Bloque `provider` de la config de OpenCode para lo local y lo compatible."""
    guardado = leer() if guardado is None else guardado
    prov = {}
    for pid, g in guardado.items():
        cat = POR_ID.get(pid)
        tipo = cat['tipo'] if cat else ('compatible' if _RE_ID_PROPIO.match(pid) else None)
        if tipo not in ('local', 'compatible') or not g.get('base_url'):
            continue
        opciones = {'baseURL': g['base_url']}
        if g.get('clave'):
            opciones['apiKey'] = g['clave']
        prov[pid] = {'npm': '@ai-sdk/openai-compatible', 'name': (cat or {}).get('nombre') or g.get('nombre') or pid,
                     'options': opciones,
                     'models': {m: {'name': m, 'tool_call': True} for m in (g.get('modelos') or [])}}
    return prov


def huella(guardado: dict = None) -> str:
    """Cambia cuando cambia QUÉ está conectado (para invalidar la lista de modelos)."""
    guardado = leer() if guardado is None else guardado
    base = json.dumps({k: [bool(v.get('clave')), v.get('base_url'), v.get('modelos')] for k, v in sorted(guardado.items())},
                      sort_keys=True) + json.dumps(sesiones_opencode(), sort_keys=True)
    return hashlib.sha1(base.encode()).hexdigest()[:12]


_oyentes = []


def al_cambiar(cb):
    _oyentes.append(cb)


def olvidar_cache():
    for cb in list(_oyentes):
        try:
            cb()
        except Exception:
            pass


# ─── Probar una conexión ──────────────────────────────────────────────────────

def _get(url: str, headers: dict, timeout: float = 8) -> tuple:
    req = urllib.request.Request(url, headers={'User-Agent': 'jarvis-workspace', **headers})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read(400_000)
    except urllib.error.HTTPError as e:
        return e.code, b''


def _ids_modelos(cuerpo: bytes) -> list:
    try:
        d = json.loads(cuerpo or b'{}')
    except ValueError:
        return []
    lista = d.get('data') if isinstance(d, dict) else d
    if isinstance(d, dict) and not lista:
        lista = d.get('models')
    out = []
    for m in lista or []:
        mid = m.get('id') or m.get('name') if isinstance(m, dict) else m
        if isinstance(mid, str) and _RE_MODELO_LOCAL.match(mid):
            out.append(mid)
    return out[:200]


def probar(pid: str, clave: str = None, base_url: str = None) -> dict:
    """{'estado': ok|clave_invalida|sin_respuesta|sin_prueba, 'detalle', 'modelos'?}.
    Con la clave dada o la guardada; nunca devuelve la clave."""
    g = leer().get(pid) or {}
    cat = POR_ID.get(pid) or {'tipo': 'compatible'}
    clave = (clave if clave is not None else g.get('clave')) or ''
    try:
        if cat['tipo'] in ('local', 'compatible'):
            base = validar_url(base_url or g.get('base_url') or cat.get('base_url'))
            h = {'Authorization': f'Bearer {clave}'} if clave else {}
            st, cuerpo = _get(base + '/models', h, timeout=4)
            if st == 200:
                mods = _ids_modelos(cuerpo)
                return {'estado': 'ok', 'detalle': f'{len(mods)} modelos', 'modelos': mods}
            return {'estado': 'clave_invalida' if st in (401, 403) else 'sin_respuesta', 'detalle': f'HTTP {st}'}
        prueba = cat.get('prueba')
        if not prueba:
            return {'estado': 'sin_prueba', 'detalle': ''}
        if not clave:
            return {'estado': 'clave_invalida', 'detalle': 'Falta la clave.'}
        url, modo = prueba
        h = ({'x-api-key': clave, 'anthropic-version': '2023-06-01'} if modo == 'anthropic'
             else {'x-goog-api-key': clave} if modo == 'google' else {'Authorization': f'Bearer {clave}'})
        st, _ = _get(url, h)
        if st == 200:
            return {'estado': 'ok', 'detalle': ''}
        if st in (401, 403):
            return {'estado': 'clave_invalida', 'detalle': f'HTTP {st}'}
        return {'estado': 'sin_respuesta', 'detalle': f'HTTP {st}'}
    except ValueError as e:
        return {'estado': 'sin_respuesta', 'detalle': str(e)}
    except Exception as e:      # sin red, DNS, timeout, proxy
        return {'estado': 'sin_respuesta', 'detalle': str(e)[:160]}


def detectar_locales() -> dict:
    """¿Hay un Ollama / LM Studio vivo en esta máquina? {id: [modelos]} (rápido)."""
    out = {}
    for pid in ('ollama', 'lmstudio'):
        r = probar(pid, clave='', base_url=POR_ID[pid]['base_url'])
        if r['estado'] == 'ok':
            out[pid] = r.get('modelos') or []
    return out
