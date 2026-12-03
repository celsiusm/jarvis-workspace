"""JARVIS — correo por IMAP para las Vigilancias de los Agentes (sin tokens de modelo).

Una «conexión» es una bandeja de la persona (Gmail, iCloud, Yahoo, Fastmail,
Proton Bridge o cualquier IMAP) con una contraseña de APLICACIÓN. Varias
rutinas y agentes la comparten (core/vigilancias.py la revisa cada 60 s).

Reglas que no se negocian:
  · La contraseña vive en data/conexiones/<id>/secreto con modo 0600: nunca en
    la DB, nunca en una respuesta de la API (sólo una pista «••••ab»), nunca en
    un log. scripts/scan_secretos.py la conoce.
  · La bandeja se abre con EXAMINE (sólo lectura) y todo se pide con
    BODY.PEEK: Jarvis NUNCA marca nada como leído, ni mueve, ni borra.
  · imaplib es bloqueante: todo lo de acá corre en `asyncio.to_thread`.
  · Primera revisión (o UIDVALIDITY nuevo): lo que ya estaba cuenta como visto
    (cursor = el último UID), así nada inunda.

Capa pura (testeable sin red): `parsear_fetch`, `resumen_correo`,
`fragmento_de`, `recortar_citas`, `html_a_texto`, `es_masivo`, `pasa_filtros`.
"""
import email
import email.policy
import email.utils
import html.parser
import imaplib
import ipaddress
import json
import os
import re
import secrets
import shutil
import socket
import ssl
import threading
from datetime import datetime, timezone

from plotspace.core.database import get_db
from plotspace.core.idioma_ui import L

# ─── Proveedores (lo que anda localmente sin OAuth) ───────────────────────────
PROVEEDORES = {
    'gmail': {
        'nombre': 'Gmail', 'servidor': 'imap.gmail.com', 'puerto': 993, 'seguridad': 'tls',
        'url_clave': 'https://myaccount.google.com/apppasswords', 'soportado': True,
        'ayuda_es': 'Activá la verificación en 2 pasos, creá una contraseña de aplicación en '
                    'myaccount.google.com/apppasswords y pegala acá. (Google Workspace no permite '
                    'contraseñas de aplicación desde mayo de 2025.)',
        'ayuda_en': 'Turn on 2-Step Verification, create an app password at '
                    'myaccount.google.com/apppasswords and paste it here. (Google Workspace stopped '
                    'allowing app passwords in May 2025.)'},
    'icloud': {
        'nombre': 'iCloud Mail', 'servidor': 'imap.mail.me.com', 'puerto': 993, 'seguridad': 'tls',
        'url_clave': 'https://account.apple.com', 'soportado': True,
        'ayuda_es': 'Creá una contraseña específica para apps en account.apple.com → Inicio de sesión y seguridad.',
        'ayuda_en': 'Create an app-specific password at account.apple.com → Sign-In and Security.'},
    'yahoo': {
        'nombre': 'Yahoo Mail', 'servidor': 'imap.mail.yahoo.com', 'puerto': 993, 'seguridad': 'tls',
        'url_clave': 'https://login.yahoo.com/account/security', 'soportado': True,
        'ayuda_es': 'Generá una contraseña de aplicación en Seguridad de la cuenta de Yahoo.',
        'ayuda_en': 'Generate an app password in your Yahoo account security settings.'},
    'aol': {
        'nombre': 'AOL Mail', 'servidor': 'imap.aol.com', 'puerto': 993, 'seguridad': 'tls',
        'url_clave': 'https://login.aol.com/account/security', 'soportado': True,
        'ayuda_es': 'Generá una contraseña de aplicación en la seguridad de tu cuenta AOL.',
        'ayuda_en': 'Generate an app password in your AOL account security settings.'},
    'fastmail': {
        'nombre': 'Fastmail', 'servidor': 'imap.fastmail.com', 'puerto': 993, 'seguridad': 'tls',
        'url_clave': 'https://app.fastmail.com/settings/security/apps', 'soportado': True,
        'ayuda_es': 'Creá una contraseña de aplicación con acceso IMAP en Ajustes → Privacidad y seguridad.',
        'ayuda_en': 'Create an app password with IMAP access in Settings → Privacy & Security.'},
    'outlook': {
        'nombre': 'Outlook / Hotmail', 'servidor': 'outlook.office365.com', 'puerto': 993, 'seguridad': 'tls',
        'url_clave': '', 'soportado': False,
        'ayuda_es': 'Microsoft dejó de aceptar contraseñas para IMAP (sólo OAuth). Reenviá tu correo a una '
                    'bandeja con IMAP (Gmail, Fastmail…) y conectá esa.',
        'ayuda_en': 'Microsoft no longer accepts passwords for IMAP (OAuth only). Forward your mail to an '
                    'IMAP mailbox (Gmail, Fastmail…) and connect that one.'},
    'proton_bridge': {
        'nombre': 'Proton Mail (Bridge)', 'servidor': '127.0.0.1', 'puerto': 1143, 'seguridad': 'starttls',
        'url_clave': 'https://proton.me/mail/bridge', 'soportado': True,
        'ayuda_es': 'Abrí Proton Mail Bridge y copiá el usuario y la contraseña IMAP que te muestra.',
        'ayuda_en': 'Open Proton Mail Bridge and copy the IMAP user name and password it shows.'},
    'imap': {
        'nombre': 'IMAP', 'servidor': '', 'puerto': 993, 'seguridad': 'tls',
        'url_clave': '', 'soportado': True,
        'ayuda_es': 'El servidor, el puerto y la contraseña (mejor una de aplicación) de tu proveedor.',
        'ayuda_en': "Your provider's server, port and password (an app password if it offers one)."},
}
SEGURIDADES = ('tls', 'starttls', 'ninguna')
TIMEOUT_S = 30
MAX_POR_REVISION = 50
MAX_FRAGMENTO = 600
MAX_LEER = 8000
INTERVALO_MIN, INTERVALO_MAX, INTERVALO_DEF = 30, 900, 60
_RE_ID = re.compile(r'^mail_[a-z0-9]{4,20}$')
_RE_DIRECCION = re.compile(r'^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$')
_CABECERAS = ('FROM SUBJECT DATE MESSAGE-ID LIST-ID LIST-UNSUBSCRIBE PRECEDENCE AUTO-SUBMITTED '
              'CONTENT-TYPE CONTENT-TRANSFER-ENCODING')
CAMPOS = f'(UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS ({_CABECERAS})] BODY.PEEK[TEXT]<0.4096>)'
CAMPOS_GMAIL = CAMPOS[:-1] + ' X-GM-LABELS)'


class ErrorCorreo(Exception):
    """Un problema para mostrarle a la persona. `estado` ∈ credencial | error."""

    def __init__(self, estado: str, detalle: str):
        super().__init__(detalle)
        self.estado = estado
        self.detalle = detalle


# ─── Capa pura: parseo ────────────────────────────────────────────────────────

class _ATexto(html.parser.HTMLParser):
    """HTML → texto visible (sin script/style), con un selector simple opcional:
    `tag`, `#id`, `.clase`, `tag.clase` o `tag#id` (para las vigilancias de página)."""
    _BLOQUES = {'p', 'div', 'br', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section',
                'article', 'header', 'footer', 'table', 'ul', 'ol', 'blockquote', 'pre', 'hr', 'td', 'th'}
    _VACIOS = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param',
               'source', 'track', 'wbr'}
    _OCULTOS = {'script', 'style', 'head', 'noscript', 'template', 'svg'}

    def __init__(self, selector: str = ''):
        super().__init__(convert_charrefs=True)
        self.partes = []
        self.pila = []          # [(tag, captura)]
        self.ocultos = 0
        self.dentro = 0         # profundidad dentro de elementos que coinciden
        self.sel = self._parse_sel(selector)

    @staticmethod
    def _parse_sel(s):
        s = str(s or '').strip()
        if not s:
            return None
        m = re.match(r'^([a-zA-Z][a-zA-Z0-9-]*)?(?:([#.])([\w-]+))?$', s)
        if not m or not (m.group(1) or m.group(3)):
            return None
        return (m.group(1) or '').lower(), m.group(2) or '', m.group(3) or ''

    def _coincide(self, tag, attrs):
        if not self.sel:
            return False
        t, tipo, nombre = self.sel
        if t and t != tag:
            return False
        if tipo == '#':
            return dict(attrs).get('id') == nombre
        if tipo == '.':
            return nombre in (dict(attrs).get('class') or '').split()
        return True

    def handle_starttag(self, tag, attrs):
        if tag in self._BLOQUES:
            self.partes.append(('\n', self.dentro > 0))
        if tag in self._VACIOS:
            return
        captura = self._coincide(tag, attrs)
        if captura:
            self.dentro += 1
        if tag in self._OCULTOS:
            self.ocultos += 1
        self.pila.append((tag, captura))

    def handle_endtag(self, tag):
        if tag in self._BLOQUES:
            self.partes.append(('\n', self.dentro > 0))
        if not any(t == tag for t, _ in self.pila):
            return
        while self.pila:
            t, captura = self.pila.pop()
            if captura:
                self.dentro -= 1
            if t in self._OCULTOS:
                self.ocultos -= 1
            if t == tag:
                break

    def handle_data(self, data):
        if self.ocultos <= 0:
            self.partes.append((data, self.dentro > 0))

    def texto(self) -> str:
        if self.sel:
            return ''.join(p for p, adentro in self.partes if adentro)
        return ''.join(p for p, _ in self.partes)


def html_a_texto(contenido: str, selector: str = '') -> str:
    p = _ATexto(selector)
    try:
        p.feed(str(contenido or ''))
        p.close()
    except Exception:
        pass
    lineas = [re.sub(r'[ \t\r\f\v ]+', ' ', x).strip() for x in p.texto().split('\n')]
    return '\n'.join(x for x in lineas if x)


_ATRIBUCION = re.compile(r'(?:\bwrote|\bescribi[oó]|\ba [ée]crit)\s*:\s*$', re.I)
_INICIO_ATRIB = re.compile(r'^\s*(?:On|El|Le)\s', re.I)
_SEPARADOR = re.compile(r'^\s*(?:-{2,}\s*(?:Original Message|Mensaje original|Forwarded message|'
                        r'Mensaje reenviado|Message transféré)\s*-{2,}|_{8,})\s*$', re.I)
_DE = re.compile(r'^\s*(?:From|De):\s', re.I)
_ENVIADO = re.compile(r'^\s*(?:Sent|Enviado|Date|Fecha):\s', re.I)


def recortar_citas(texto: str) -> str:
    """Saca la historia citada de una respuesta («El … escribió:», «On … wrote:»,
    «-----Original Message-----», el bloque From:/Sent: de Outlook, líneas con
    «>» y la firma tras «-- »). Queda lo nuevo."""
    lineas = str(texto or '').replace('\r\n', '\n').split('\n')
    out = []
    for i, l in enumerate(lineas):
        if _SEPARADOR.match(l) or l.rstrip() == '--':
            break
        if _ATRIBUCION.search(l):
            if _INICIO_ATRIB.match(l):
                break
            if out and _INICIO_ATRIB.match(out[-1]):
                out.pop()
                break
        if _DE.match(l) and any(_ENVIADO.match(x) for x in lineas[i + 1:i + 4]):
            break
        if l.lstrip().startswith('>'):
            continue
        out.append(l)
    return '\n'.join(out).strip()


def _colapsar(texto: str) -> str:
    return re.sub(r'\s+', ' ', str(texto or '')).strip()


def es_masivo(cab) -> bool:
    """Newsletters y automáticos: List-Id / List-Unsubscribe, Precedence
    bulk|list|junk, Auto-Submitted distinto de «no»."""
    def g(k):
        try:
            return str(cab.get(k) or '').strip().lower()
        except Exception:
            return ''
    if g('List-Id') or g('List-Unsubscribe'):
        return True
    if g('Precedence') in ('bulk', 'list', 'junk'):
        return True
    auto = g('Auto-Submitted')
    return bool(auto) and auto != 'no'


def fragmento_de(cabeceras: bytes, cuerpo: bytes, n: int = MAX_FRAGMENTO) -> str:
    """Las primeras líneas en texto plano (HTML convertido, citas fuera)."""
    texto = ''
    try:
        msg = email.message_from_bytes((cabeceras or b'').rstrip(b'\r\n') + b'\r\n\r\n' + (cuerpo or b''),
                                       policy=email.policy.default)
        parte = msg.get_body(preferencelist=('plain', 'html'))
        if parte is not None:
            contenido = parte.get_content()
            texto = html_a_texto(contenido) if parte.get_content_subtype() == 'html' else str(contenido)
    except Exception:
        texto = ''
    if not texto:
        crudo = (cuerpo or b'').decode('utf-8', 'replace')
        texto = '\n'.join(x for x in crudo.splitlines()
                          if not re.match(r'^\s*(--[\w=.-]+|Content-[\w-]+:|MIME-Version:)', x, re.I))
        if '<' in texto and '>' in texto:
            texto = html_a_texto(texto)
    return _colapsar(recortar_citas(texto))[:n]


_RE_INICIO = re.compile(rb'^\d+ \(')
_RE_UID = re.compile(rb'\bUID (\d+)')
_RE_FLAGS = re.compile(rb'\bFLAGS \(([^)]*)\)')
_RE_LABELS = re.compile(rb'X-GM-LABELS \(((?:[^()"]|"(?:[^"\\]|\\.)*")*)\)')
_RE_FECHA = re.compile(rb'INTERNALDATE "([^"]+)"')
_RE_SECCION = re.compile(rb'BODY\[([^\]]*)\](?:<\d+>)?\s*\{\d+\}\s*$')


def parsear_fetch(data) -> list:
    """La respuesta de `imaplib … FETCH` (tuplas prefijo+literal y bytes sueltos)
    → [{uid, flags, labels, fecha_interna, cabeceras, cuerpo, completo}]."""
    msgs = []
    cur = None

    def nuevo():
        m = {'uid': None, 'flags': [], 'labels': b'', 'fecha_interna': '', 'cabeceras': b'',
             'cuerpo': b'', 'completo': b''}
        msgs.append(m)
        return m

    def meta(b: bytes):
        if cur is None:
            return
        m = _RE_UID.search(b)
        if m:
            cur['uid'] = int(m.group(1))
        m = _RE_FLAGS.search(b)
        if m:
            cur['flags'] = [f.decode('utf-8', 'replace') for f in m.group(1).split()]
        m = _RE_LABELS.search(b)
        if m:
            cur['labels'] = m.group(1)
        m = _RE_FECHA.search(b)
        if m:
            cur['fecha_interna'] = m.group(1).decode('ascii', 'replace')

    for item in data or []:
        if isinstance(item, tuple) and len(item) >= 2:
            pref, literal = item[0] or b'', item[1] or b''
            if cur is None or _RE_INICIO.match(pref):
                cur = nuevo()
            meta(pref)
            s = _RE_SECCION.search(pref)
            if s:
                sec = s.group(1).upper()
                if b'HEADER' in sec:
                    cur['cabeceras'] = literal
                elif sec == b'':
                    cur['completo'] = literal
                elif b'TEXT' in sec:
                    cur['cuerpo'] = literal
        elif isinstance(item, (bytes, bytearray)):
            if _RE_INICIO.match(item):
                cur = nuevo()
            meta(bytes(item))
    return [m for m in msgs if m['uid'] is not None]


def _cab(msg, k) -> str:
    try:
        return _colapsar(str(msg.get(k) or ''))
    except Exception:
        return ''


def resumen_correo(m: dict, uidvalidity) -> dict:
    """Un mensaje de `parsear_fetch` → lo que se guarda y se le muestra (nunca el cuerpo entero)."""
    raw_cab = m.get('cabeceras') or b''
    cuerpo = m.get('cuerpo') or b''
    if m.get('completo') and not raw_cab:
        raw_cab, _, cuerpo = m['completo'].partition(b'\r\n\r\n')
    try:
        cab = email.message_from_bytes(raw_cab + b'\r\n\r\n', policy=email.policy.default)
    except Exception:
        cab = email.message_from_bytes(b'\r\n')
    nombre, direccion = email.utils.parseaddr(_cab(cab, 'From'))
    fecha = ''
    try:
        d = email.utils.parsedate_to_datetime(_cab(cab, 'Date'))
        if d.tzinfo is None:
            d = d.replace(tzinfo=timezone.utc)
        fecha = d.astimezone(timezone.utc).isoformat(timespec='seconds')
    except Exception:
        try:
            d = datetime.strptime(m.get('fecha_interna') or '', '%d-%b-%Y %H:%M:%S %z')
            fecha = d.astimezone(timezone.utc).isoformat(timespec='seconds')
        except ValueError:
            fecha = ''
    mid = _cab(cab, 'Message-ID').strip('<>').lower()
    labels = m.get('labels') or b''
    return {
        'uid': int(m['uid']),
        'clave': mid or f'{uidvalidity}:{m["uid"]}',
        'uidvalidity': str(uidvalidity),
        'de': (direccion or '').lower(),
        'de_nombre': nombre or '',
        'asunto': _cab(cab, 'Subject')[:300],
        'fecha': fecha,
        'fragmento': fragmento_de(raw_cab, cuerpo),
        'masivo': es_masivo(cab),
        'leido': '\\Seen' in (m.get('flags') or []),
        'importante': (b'\\Important' in labels or b'\\\\Important' in labels) if labels else None,
        'principal': None,
    }


def remitente_coincide(remitente: str, patron: str) -> bool:
    """'ana@x.com' exacto; '@x.com' o 'x.com' = ese dominio (y sus subdominios)."""
    r = str(remitente or '').strip().lower()
    p = str(patron or '').strip().lower()
    if not r or not p:
        return False
    if '@' in p and not p.startswith('@'):
        return r == p
    dominio = p.lstrip('@')
    return r.endswith('@' + dominio) or r.endswith('.' + dominio)


def pasa_filtros(item: dict, cfg: dict) -> bool:
    """El filtro determinista (cero tokens) de una rutina de correo."""
    cfg = cfg or {}
    if cfg.get('ignorar_leidos', True) and item.get('leido'):
        return False
    if cfg.get('ignorar_masivos', True) and item.get('masivo'):
        return False
    solo = cfg.get('solo_de') or []
    if solo and not any(remitente_coincide(item.get('de'), p) for p in solo):
        return False
    if any(remitente_coincide(item.get('de'), p) for p in (cfg.get('nunca_de') or [])):
        return False
    if cfg.get('solo_principal') and item.get('principal') is False:
        return False
    if cfg.get('solo_importantes') and item.get('importante') is False:
        return False
    return True


def _citar(s: str) -> str:
    return '"' + str(s).replace('\\', '\\\\').replace('"', '\\"') + '"'


def carpeta_imap(carpeta: str) -> str:
    c = str(carpeta or 'INBOX')
    return _citar(c) if re.search(r'[\s"\\()%*{]', c) or not c.isascii() else c


# ─── Persistencia de las conexiones ───────────────────────────────────────────

def _ahora_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def _dir(cid: str) -> str:
    if not _RE_ID.match(str(cid or '')):
        raise ValueError('id de conexión inválido')
    from plotspace.core.datadir import ruta_data
    return ruta_data('conexiones', cid)


def guardar_secreto(cid: str, clave: str) -> None:
    d = _dir(cid)
    os.makedirs(d, mode=0o700, exist_ok=True)
    os.chmod(d, 0o700)
    ruta = os.path.join(d, 'secreto')
    fd = os.open(ruta, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w', encoding='utf-8') as f:
        f.write(clave)
    os.chmod(ruta, 0o600)


def leer_secreto(cid: str) -> str:
    try:
        with open(os.path.join(_dir(cid), 'secreto'), encoding='utf-8') as f:
            return f.read()
    except (OSError, ValueError):
        return ''


def _borrar_secreto(cid: str) -> None:
    try:
        shutil.rmtree(_dir(cid), ignore_errors=True)
    except ValueError:
        pass


def _fila(row) -> dict:
    d = dict(row)
    try:
        d['cursor'] = json.loads(d.get('cursor') or '{}')
    except ValueError:
        d['cursor'] = {}
    return d


def obtener_conexion(cid) -> dict:
    conn = get_db()
    try:
        r = conn.execute('SELECT * FROM conexiones_correo WHERE id=?', (str(cid or ''),)).fetchone()
        return _fila(r) if r else None
    finally:
        conn.close()


def listar_conexiones() -> list:
    conn = get_db()
    try:
        return [_fila(r) for r in conn.execute('SELECT * FROM conexiones_correo ORDER BY creado').fetchall()]
    finally:
        conn.close()


def set_conexion(cid, **campos) -> None:
    if 'cursor' in campos and not isinstance(campos['cursor'], str):
        campos['cursor'] = json.dumps(campos['cursor'])
    conn = get_db()
    try:
        sets = ', '.join(f'{k}=?' for k in campos)
        conn.execute(f'UPDATE conexiones_correo SET {sets} WHERE id=?', (*campos.values(), str(cid)))
        conn.commit()
    finally:
        conn.close()


def _es_loopback(host: str) -> bool:
    h = str(host or '').strip('[]').lower()
    if h == 'localhost':
        return True
    try:
        return ipaddress.ip_address(h).is_loopback
    except ValueError:
        return False


def validar_conexion(datos: dict, actual: dict = None) -> dict:
    """Columnas limpias (+ `_clave` si vino una). ValueError legible."""
    datos = datos if isinstance(datos, dict) else {}
    parcial = actual is not None
    out = {}
    prov = (actual or {}).get('proveedor') if parcial and 'proveedor' not in datos else \
        str(datos.get('proveedor') or 'imap').strip().lower()
    if prov not in PROVEEDORES:
        raise ValueError(L(f'Proveedor desconocido: {prov}.', f'Unknown provider: {prov}.'))
    base = PROVEEDORES[prov]
    if not parcial or 'proveedor' in datos:
        out['proveedor'] = prov
    if 'direccion' in datos or not parcial:
        direccion = str(datos.get('direccion') or '').strip()
        if not _RE_DIRECCION.match(direccion) or len(direccion) > 254:
            raise ValueError(L('Esa dirección de correo no parece válida.', "That email address doesn't look valid."))
        out['direccion'] = direccion
    if 'usuario' in datos or not parcial:
        out['usuario'] = (str(datos.get('usuario') or '').strip()
                          or out.get('direccion') or (actual or {}).get('direccion', ''))[:254]
    if 'nombre' in datos or not parcial:
        out['nombre'] = (str(datos.get('nombre') or '').strip() or out.get('direccion')
                         or (actual or {}).get('direccion', ''))[:80]
    if 'servidor' in datos or 'proveedor' in datos or not parcial:
        servidor = str(datos.get('servidor') or '').strip() or base['servidor']
        if not servidor or not re.match(r'^[A-Za-z0-9.\-:\[\]]{1,253}$', servidor):
            raise ValueError(L('Falta el servidor IMAP (p. ej. imap.tuproveedor.com).',
                               'The IMAP server is missing (e.g. imap.yourprovider.com).'))
        out['servidor'] = servidor
    if 'puerto' in datos or 'proveedor' in datos or not parcial:
        try:
            puerto = int(datos.get('puerto') or base['puerto'])
        except (TypeError, ValueError):
            puerto = 0
        if not 0 < puerto < 65536:
            raise ValueError(L('Puerto inválido.', 'Invalid port.'))
        out['puerto'] = puerto
    if 'seguridad' in datos or 'proveedor' in datos or not parcial:
        seg = str(datos.get('seguridad') or base['seguridad']).strip().lower()
        if seg not in SEGURIDADES:
            raise ValueError(L('Seguridad: tls, starttls o ninguna.', 'Security: tls, starttls or ninguna.'))
        servidor = out.get('servidor') or (actual or {}).get('servidor')
        if seg == 'ninguna' and not _es_loopback(servidor):
            raise ValueError(L('Sin cifrado sólo se permite contra esta misma computadora (p. ej. Proton Bridge).',
                               'Unencrypted IMAP is only allowed to this same computer (e.g. Proton Bridge).'))
        out['seguridad'] = seg
    if 'carpeta' in datos or not parcial:
        carpeta = str(datos.get('carpeta') or 'INBOX').strip() or 'INBOX'
        if len(carpeta) > 200 or any(c in carpeta for c in '\r\n\x00'):
            raise ValueError(L('Nombre de carpeta inválido.', 'Invalid folder name.'))
        out['carpeta'] = carpeta
    if 'intervalo' in datos:
        try:
            iv = int(datos.get('intervalo'))
        except (TypeError, ValueError):
            iv = INTERVALO_DEF
        out['intervalo'] = max(INTERVALO_MIN, min(INTERVALO_MAX, iv))
    if 'clave' in datos:
        clave = str(datos.get('clave') or '')
        if clave.strip():
            if len(clave) > 512 or any(c in clave for c in '\r\n\x00'):
                raise ValueError(L('Contraseña inválida.', 'Invalid password.'))
            out['_clave'] = clave.strip()
    if not parcial and not out.get('_clave'):
        raise ValueError(L('Falta la contraseña de aplicación.', 'The app password is missing.'))
    return out


def crear_conexion(datos: dict) -> dict:
    v = validar_conexion(datos)
    clave = v.pop('_clave')
    cid = 'mail_' + secrets.token_hex(5)
    v.update(id=cid, creado=_ahora_iso(), estado='ok', detalle='', cursor='{}')
    v.setdefault('intervalo', INTERVALO_DEF)
    guardar_secreto(cid, clave)
    conn = get_db()
    try:
        conn.execute(f'INSERT INTO conexiones_correo ({", ".join(v)}) VALUES ({", ".join("?" * len(v))})',
                     tuple(v.values()))
        conn.commit()
    finally:
        conn.close()
    return obtener_conexion(cid)


def actualizar_conexion(cid, datos: dict) -> dict:
    actual = obtener_conexion(cid)
    if not actual:
        raise LookupError(L('No existe esa conexión.', 'No such connection.'))
    v = validar_conexion(datos, actual)
    clave = v.pop('_clave', None)
    if clave:
        guardar_secreto(cid, clave)
    # Cambió adónde se conecta o la clave: se vuelve a probar de cero (se reanuda).
    if clave or any(k in v and v[k] != actual.get(k) for k in ('servidor', 'puerto', 'usuario', 'carpeta', 'seguridad')):
        v.update(estado='ok', detalle='', fallas=0)
        if any(k in v and v[k] != actual.get(k) for k in ('servidor', 'usuario', 'carpeta')):
            v['cursor'] = '{}'
        cerrar_sesion(cid)
    if v:
        set_conexion(cid, **v)
    return obtener_conexion(cid)


def borrar_conexion(cid) -> bool:
    cerrar_sesion(cid)
    conn = get_db()
    try:
        cur = conn.execute('DELETE FROM conexiones_correo WHERE id=?', (str(cid),))
        conn.commit()
    finally:
        conn.close()
    if cur.rowcount:
        _borrar_secreto(str(cid))
    return cur.rowcount > 0


def rutinas_de_conexion(cid) -> list:
    conn = get_db()
    try:
        rows = conn.execute("SELECT id, nombre, agente_id, config, activa FROM agente_rutinas "
                            "WHERE disparador='correo'").fetchall()
    finally:
        conn.close()
    out = []
    for r in rows:
        try:
            cfg = json.loads(r['config'] or '{}')
        except ValueError:
            cfg = {}
        if cfg.get('conexion_id') == cid:
            out.append({'id': r['id'], 'nombre': r['nombre'], 'agente_id': r['agente_id'],
                        'activa': bool(r['activa'])})
    return out


def dto_conexion(c: dict) -> dict:
    """Lo que ve la UI: NUNCA la contraseña — sólo si hay una y sus 2 últimos caracteres."""
    clave = leer_secreto(c['id'])
    prov = PROVEEDORES.get(c['proveedor'], PROVEEDORES['imap'])
    return {
        'id': c['id'], 'nombre': c['nombre'], 'proveedor': c['proveedor'], 'proveedor_nombre': prov['nombre'],
        'direccion': c['direccion'], 'usuario': c['usuario'], 'servidor': c['servidor'],
        'puerto': c['puerto'], 'seguridad': c['seguridad'], 'carpeta': c['carpeta'],
        'intervalo': c['intervalo'], 'estado': c['estado'], 'detalle': c['detalle'],
        'ultimo_chequeo': c.get('ultimo_chequeo'), 'creado': c['creado'],
        'tiene_clave': bool(clave), 'clave_pista': ('••••' + clave[-2:]) if len(clave) >= 6 else ('••••' if clave else ''),
        'rutinas': rutinas_de_conexion(c['id']),
    }


def proveedores_publicos() -> list:
    return [{'id': k, 'nombre': v['nombre'], 'servidor': v['servidor'], 'puerto': v['puerto'],
             'seguridad': v['seguridad'], 'url_clave': v['url_clave'], 'soportado': v['soportado'],
             'ayuda': {'es': v['ayuda_es'], 'en': v['ayuda_en']}}
            for k, v in PROVEEDORES.items()]


# ─── IMAP (bloqueante: siempre en asyncio.to_thread) ──────────────────────────

def _abrir_imap(servidor: str, puerto: int, seguridad: str, timeout: float):
    """La conexión TCP/TLS. Los tests la reemplazan por un IMAP falso."""
    ctx = ssl.create_default_context()
    if _es_loopback(servidor):
        # Proton Bridge y similares: certificado autofirmado y el tráfico nunca
        # sale de esta máquina.
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
    if seguridad == 'tls':
        return imaplib.IMAP4_SSL(servidor, puerto, ssl_context=ctx, timeout=timeout)
    im = imaplib.IMAP4(servidor, puerto, timeout=timeout)
    if seguridad == 'starttls':
        im.starttls(ssl_context=ctx)
    return im


_FRASES_CREDENCIAL = ('authenticationfailed', 'authentication failed', 'invalid credentials', 'login failed',
                      'application-specific password', 'web login required', 'invalid password',
                      'login incorrect', 'authenticate failed', 'bad credentials', 'logindisabled',
                      '[auth]', 'not authenticated')


def clasificar(e: Exception, con: dict) -> ErrorCorreo:
    """Una excepción de imaplib/socket → un motivo humano."""
    if isinstance(e, ErrorCorreo):
        return e
    servidor = f'{con.get("servidor")}:{con.get("puerto")}'
    texto = str(e).lower()
    if isinstance(e, imaplib.IMAP4.error) and not isinstance(e, imaplib.IMAP4.abort) \
            and any(f in texto for f in _FRASES_CREDENCIAL):
        if con.get('proveedor') == 'gmail':
            return ErrorCorreo('credencial', L(
                'Gmail rechazó la contraseña de aplicación. Creá una nueva en myaccount.google.com/apppasswords '
                '(necesita la verificación en 2 pasos).',
                'Gmail rejected the app password. Create a new one at myaccount.google.com/apppasswords '
                '(it needs 2-Step Verification).'))
        if con.get('proveedor') == 'outlook':
            return ErrorCorreo('credencial', L(
                'Microsoft no acepta contraseñas por IMAP: reenviá el correo a otra bandeja.',
                "Microsoft doesn't accept passwords over IMAP: forward your mail to another mailbox."))
        return ErrorCorreo('credencial', L(f'El servidor rechazó el usuario o la contraseña ({servidor}).',
                                           f'The server rejected the user name or password ({servidor}).'))
    if isinstance(e, socket.gaierror):
        return ErrorCorreo('error', L(f'No encuentro el servidor {con.get("servidor")}.',
                                      f"I can't find the server {con.get('servidor')}."))
    if isinstance(e, ssl.SSLError):
        return ErrorCorreo('error', L(f'Falló la conexión segura con {servidor}.',
                                      f'The secure connection to {servidor} failed.'))
    if isinstance(e, (TimeoutError, socket.timeout)):
        return ErrorCorreo('error', L(f'{servidor} no respondió a tiempo.', f'{servidor} did not answer in time.'))
    if isinstance(e, imaplib.IMAP4.abort):
        return ErrorCorreo('error', L('El servidor cortó la conexión.', 'The server dropped the connection.'))
    if isinstance(e, OSError):
        return ErrorCorreo('error', L(f'No pude conectar con {servidor}.', f"I couldn't connect to {servidor}."))
    return ErrorCorreo('error', str(e)[:200] or type(e).__name__)


def _ok(typ, data, que: str):
    if typ != 'OK':
        detalle = b' '.join(x for x in (data or []) if isinstance(x, bytes)).decode('utf-8', 'replace')[:200]
        raise imaplib.IMAP4.error(f'{que}: {detalle}')
    return data


class _Sesion:
    def __init__(self, imap, uidvalidity, uidnext, cantidad):
        self.imap = imap
        self.uidvalidity = uidvalidity
        self.uidnext = uidnext
        self.cantidad = cantidad


def _int_resp(imap, codigo):
    try:
        _typ, val = imap.response(codigo)
        v = (val or [None])[-1]
        return int(v) if v is not None else None
    except (TypeError, ValueError, AttributeError):
        return None


def abrir_sesion(con: dict, clave: str = None) -> _Sesion:
    """Conecta, inicia sesión y EXAMINA (sólo lectura) la carpeta."""
    clave = clave if clave is not None else leer_secreto(con['id'])
    if not clave:
        raise ErrorCorreo('credencial', L('No hay una contraseña guardada para este correo.',
                                          'There is no saved password for this mailbox.'))
    imap = _abrir_imap(con['servidor'], int(con['puerto']), con.get('seguridad') or 'tls', TIMEOUT_S)
    try:
        imap.login(con['usuario'], clave)
        data = _ok(*imap.select(carpeta_imap(con.get('carpeta')), readonly=True), 'EXAMINE')
        try:
            cantidad = int((data or [b'0'])[0] or 0)
        except (TypeError, ValueError):
            cantidad = 0
        return _Sesion(imap, _int_resp(imap, 'UIDVALIDITY'), _int_resp(imap, 'UIDNEXT'), cantidad)
    except Exception:
        _cerrar_imap(imap)
        raise


def _cerrar_imap(imap):
    try:
        imap.logout()
    except Exception:
        pass


def _ultimo_uid(s: _Sesion) -> int:
    if s.uidnext:
        return max(0, s.uidnext - 1)
    if not s.cantidad:
        return 0
    data = _ok(*s.imap.fetch('*', '(UID)'), 'FETCH')
    for x in data or []:
        b = x[0] if isinstance(x, tuple) else x
        m = _RE_UID.search(b or b'')
        if m:
            return int(m.group(1))
    return 0


def _uids_desde(s: _Sesion, desde: int) -> list:
    data = _ok(*s.imap.uid('SEARCH', 'UID', f'{int(desde) + 1}:*'), 'SEARCH')
    uids = []
    for x in data or []:
        if isinstance(x, (bytes, bytearray)):
            uids += [int(u) for u in x.split() if u.isdigit()]
    return sorted(u for u in set(uids) if u > int(desde))


def _traer(s: _Sesion, uids: list, gmail: bool) -> list:
    if not uids:
        return []
    data = _ok(*s.imap.uid('FETCH', ','.join(str(u) for u in uids), CAMPOS_GMAIL if gmail else CAMPOS), 'FETCH')
    return [resumen_correo(m, s.uidvalidity) for m in parsear_fetch(data)]


def _principales(s: _Sesion, uids: list) -> set:
    if not uids:
        return set()
    try:
        data = _ok(*s.imap.uid('SEARCH', 'X-GM-RAW', '"category:primary"',
                               'UID', ','.join(str(u) for u in uids)), 'SEARCH')
    except Exception:
        return set(uids)        # si Gmail no responde esto, no filtramos
    out = set()
    for x in data or []:
        if isinstance(x, (bytes, bytearray)):
            out |= {int(u) for u in x.split() if u.isdigit()}
    return out


_sesiones: dict = {}          # cid -> _Sesion (UNA sesión IMAP persistente por bandeja)
_locks: dict = {}
_lock_global = threading.Lock()


def _lock(cid) -> threading.Lock:
    with _lock_global:
        return _locks.setdefault(cid, threading.Lock())


def cerrar_sesion(cid) -> None:
    with _lock(cid):
        s = _sesiones.pop(cid, None)
        if s:
            _cerrar_imap(s.imap)


def revisar(con: dict, quiere_principal: bool = False) -> tuple:
    """(correos nuevos, cursor nuevo, omitidos). SÍNCRONO (imaplib): desde async,
    en to_thread. Lanza ErrorCorreo."""
    cid = con['id']
    cursor = dict(con.get('cursor') or {})
    with _lock(cid):
        intentos = 2 if cid in _sesiones else 1
        for intento in range(intentos):
            s = _sesiones.get(cid)
            reusada = s is not None
            try:
                if s is None:
                    s = abrir_sesion(con)
                    _sesiones[cid] = s
                else:
                    _ok(*s.imap.noop(), 'NOOP')
                if s.uidvalidity is None or str(cursor.get('uidvalidity')) != str(s.uidvalidity) \
                        or cursor.get('ultimo_uid') is None:
                    # Primera vez (o la bandeja se renumeró): lo que hay cuenta como visto.
                    return [], {'uidvalidity': str(s.uidvalidity), 'ultimo_uid': _ultimo_uid(s)}, 0
                desde = int(cursor['ultimo_uid'])
                uids = _uids_desde(s, desde)
                if not uids:
                    return [], cursor, 0
                omitidos = max(0, len(uids) - MAX_POR_REVISION)
                uids = uids[-MAX_POR_REVISION:]
                gmail = con.get('proveedor') == 'gmail'
                items = _traer(s, uids, gmail)
                if gmail and quiere_principal:
                    prim = _principales(s, uids)
                    for it in items:
                        it['principal'] = it['uid'] in prim
                cursor = {'uidvalidity': str(s.uidvalidity), 'ultimo_uid': max(uids)}
                return items, cursor, omitidos
            except Exception as e:
                _sesiones.pop(cid, None)
                if s is not None:
                    _cerrar_imap(s.imap)
                # Una sesión vieja que el servidor cerró: un reintento con una nueva.
                if reusada and intento + 1 < intentos and not isinstance(e, ErrorCorreo):
                    continue
                raise clasificar(e, con)
    return [], cursor, 0


def probar(con: dict, clave: str = None) -> dict:
    """«Probar conexión»: login + EXAMINE + cuántos mensajes hay. Nunca lanza."""
    try:
        s = abrir_sesion(con, clave)
    except Exception as e:
        err = clasificar(e, con)
        return {'ok': False, 'estado': err.estado, 'detalle': err.detalle, 'mensajes': None,
                'carpeta': con.get('carpeta') or 'INBOX'}
    try:
        return {'ok': True, 'estado': 'ok', 'detalle': '', 'mensajes': s.cantidad,
                'carpeta': con.get('carpeta') or 'INBOX'}
    finally:
        _cerrar_imap(s.imap)


def _consulta(s: _Sesion, consulta: str, gmail: bool) -> list:
    q = str(consulta or '').strip()[:200]
    if q.isascii():
        args = ('X-GM-RAW', _citar(q)) if gmail else ('TEXT', _citar(q))
        data = _ok(*s.imap.uid('SEARCH', *args), 'SEARCH')
    else:
        s.imap.literal = q.encode('utf-8')
        data = _ok(*s.imap.uid('SEARCH', 'CHARSET', 'UTF-8', 'X-GM-RAW' if gmail else 'TEXT'), 'SEARCH')
    uids = []
    for x in data or []:
        if isinstance(x, (bytes, bytearray)):
            uids += [int(u) for u in x.split() if u.isdigit()]
    return sorted(set(uids))


def ultimos(con: dict, n: int = 5, consulta: str = '') -> list:
    """Los últimos `n` correos (o los que coinciden con `consulta`), sin marcar
    nada como leído. SÍNCRONO. Lanza ErrorCorreo."""
    n = max(1, min(int(n or 5), 20))
    try:
        s = abrir_sesion(con)
    except Exception as e:
        raise clasificar(e, con)
    try:
        gmail = con.get('proveedor') == 'gmail'
        if consulta:
            uids = _consulta(s, consulta, gmail)[-n:]
        else:
            fin = _ultimo_uid(s)
            uids = _uids_desde(s, max(0, fin - 400))[-n:] if fin else []
        items = _traer(s, uids, gmail)
        return sorted(items, key=lambda x: x['uid'], reverse=True)
    except Exception as e:
        raise clasificar(e, con)
    finally:
        _cerrar_imap(s.imap)


def leer(con: dict, uidvalidity: str, uid: int) -> dict:
    """Un correo completo (texto, hasta MAX_LEER caracteres), con BODY.PEEK. SÍNCRONO."""
    try:
        s = abrir_sesion(con)
    except Exception as e:
        raise clasificar(e, con)
    try:
        if str(s.uidvalidity) != str(uidvalidity):
            raise ErrorCorreo('error', L('Ese correo ya no se puede ubicar (la bandeja se renumeró).',
                                         "That message can't be found anymore (the mailbox was renumbered)."))
        data = _ok(*s.imap.uid('FETCH', str(int(uid)), '(UID FLAGS BODY.PEEK[]<0.200000>)'), 'FETCH')
        msgs = parsear_fetch(data)
        if not msgs:
            raise ErrorCorreo('error', L('No encontré ese correo.', "I couldn't find that message."))
        m = msgs[0]
        res = resumen_correo(m, s.uidvalidity)
        texto = ''
        try:
            msg = email.message_from_bytes(m['completo'] or (m['cabeceras'] + b'\r\n\r\n' + m['cuerpo']),
                                           policy=email.policy.default)
            parte = msg.get_body(preferencelist=('plain', 'html'))
            if parte is not None:
                c = parte.get_content()
                texto = html_a_texto(c) if parte.get_content_subtype() == 'html' else str(c)
            res['para'] = _cab(msg, 'To')[:300]
        except Exception:
            texto = res['fragmento']
        res['texto'] = re.sub(r'\n{3,}', '\n\n', texto.replace('\r\n', '\n')).strip()[:MAX_LEER]
        return res
    except ErrorCorreo:
        raise
    except Exception as e:
        raise clasificar(e, con)
    finally:
        _cerrar_imap(s.imap)
