"""JARVIS — la «computadora» de cada Agente: su navegador propio y la pantalla.

NAVEGADOR (siempre disponible)
  Cada agente tiene un Chromium headless con PERFIL PERSISTENTE en
  data/agentes/<id>/navegador: lo que inicia sesión queda iniciado (como los
  bots de OpenBot / Grok Bot). El agente lo maneja con herramientas MCP
  (`navegador_abrir/ver/click/escribir/tecla/scroll/atras`): `ver` devuelve
  una captura (≤1024 px) + la lista numerada de elementos con los que se puede
  interactuar ([3] botón «Iniciar sesión», ≤60) y ≤2000 caracteres de texto;
  cada ACCIÓN devuelve dónde quedó y ≤30 elementos renumerados (`texto_estado`),
  así no hace falta un `ver` por clic. `click`/`escribir` usan el número de la
  última lista. La persona lo mira en vivo (screencast CDP) y puede TOMAR EL
  CONTROL: mientras lo tiene, las acciones del agente ESPERAN (no se
  rechazan) hasta que lo devuelva — y si la persona cambió algo, el agente
  se entera de dónde quedó en vez de actuar a ciegas. El control vuelve solo
  tras 5 min sin tocar nada. Detecta lo que NECESITA a la persona (un diálogo
  de la página, un captcha / «¿sos humano?», un muro de login, una pestaña
  caída) y lo avisa (`computadoras.avisar` → tarjeta «Acción necesaria").

PANTALLA (opcional, apagada por defecto)
  Control de la computadora de la persona, si el agente tiene «computadora»
  encendida y hay un backend: WSL → powershell.exe (.NET, SendInput/SendKeys)
  o Linux X11 → xdotool + ImageMagick `import`. Las coordenadas que manda el
  modelo son las de la captura (achicada a ≤1568 px de lado largo) y se
  re-escalan. Mouse y teclado son UNO: un agente a la vez (turno con
  vencimiento), con un indicador visible mientras la usa y un freno de pánico
  (Esc Esc en WSL, o POST /api/computadora/parar) que la apaga por esa tarea.

Las capas puras (`teclas_sendkeys`, `script_*`, `escalar`, …) se testean sin
Chromium ni Windows.
"""
import asyncio
import base64
import os
import re
import shutil
import subprocess
import time
from typing import Optional
from urllib.parse import urlparse

from plotspace.core import ssrf
from plotspace.core.datadir import ruta_data

ANCHO, ALTO = 1280, 800
MAX_NAVEGADORES = 4
OCIOSO_S = 15 * 60            # se cierra el navegador tras 15 min sin uso ni espectadores
CONTROL_VUELVE_S = 5 * 60     # la persona suelta el control sola tras 5 min quieta
MAX_ANCHO_PANTALLA = 1568     # lado LARGO máximo de una captura (lo que mejor lee el modelo)
CALIDAD = 60
# Una acción del agente sobre el navegador que la persona tiene tomado ESPERA
# hasta este tope (después le dice que no se lo devolvieron).
ESPERA_CONTROL_S = float(os.environ.get('JARVIS_AGENTES_ESPERA_CONTROL', str(10 * 60)))
DIALOGO_VENCE_S = 10 * 60     # un diálogo de página que nadie responde se cancela solo
PAGINA_TIMEOUT_S = 20         # una página que no responde en esto queda «detenida»
LEASE_PANTALLA_S = 90         # un agente que dejó de usar la pantalla la suelta sola
ESPERA_PANTALLA_S = 120       # cuánto espera un agente a que otro suelte mouse y teclado

# Lo que el agente lee de la página, con DIETA (cada token de un `ver` se re-lee en
# todo el resto del turno): ≤MAX_ELEMENTOS elementos visibles — primero los campos,
# después botones y lo que tiene nombre, al final lo que no — en el orden de la
# página, y ≤MAX_TEXTO_VER caracteres de texto. `total` = cuántos había visibles.
_SNAPSHOT_JS = r"""
(o) => {
  const vis = (el) => {
    const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none'
      && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  };
  document.querySelectorAll('[data-jarvis-ref]').forEach((e) => e.removeAttribute('data-jarvis-ref'));
  const sel = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],'
    + '[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=option],[role=combobox],'
    + '[role=textbox],[role=searchbox],[contenteditable=""],[contenteditable=true],[onclick]';
  const ROL = { a: 'enlace', button: 'botón', select: 'lista', textarea: 'campo', summary: 'desplegable' };
  const cands = [];
  for (const el of document.querySelectorAll(sel)) {
    if (cands.length >= 500) break;
    if (!vis(el)) continue;
    const tag = el.tagName.toLowerCase();
    let rol = el.getAttribute('role') || ROL[tag] || tag;
    if (tag === 'input') rol = { checkbox: 'casilla', radio: 'opción', submit: 'botón', button: 'botón' }[el.type] || 'campo';
    const nombre = (el.getAttribute('aria-label') || el.innerText || el.placeholder || el.title
      || el.getAttribute('alt') || el.name || '').trim().replace(/\s+/g, ' ').slice(0, o.nombre);
    const valor = (tag === 'input' || tag === 'textarea') && el.type !== 'password' ? String(el.value || '').slice(0, 40) : '';
    const campo = rol === 'campo' || tag === 'select' || tag === 'textarea' || el.isContentEditable
      || /^(textbox|searchbox|combobox)$/.test(el.getAttribute('role') || '');
    const prio = campo ? 0 : !nombre ? 3 : tag === 'a' ? 2 : 1;
    cands.push({ el, rol, nombre, valor, prio, i: cands.length });
  }
  const elegidos = cands.slice().sort((a, b) => a.prio - b.prio || a.i - b.i).slice(0, o.max).sort((a, b) => a.i - b.i);
  const out = elegidos.map((c, k) => {
    c.el.setAttribute('data-jarvis-ref', String(k + 1));
    return { ref: k + 1, rol: c.rol, nombre: c.nombre, valor: c.valor };
  });
  const texto = o.texto ? (document.body ? document.body.innerText : '').replace(/\n{3,}/g, '\n\n').slice(0, o.texto) : '';
  const password = !!document.querySelector('input[type=password]');
  return { titulo: document.title, url: location.href, elementos: out, total: cands.length, texto, password };
}
"""
MAX_ELEMENTOS = 60            # en un navegador_ver
MAX_TEXTO_VER = 2000          # caracteres del texto visible en un navegador_ver
MAX_ELEMENTOS_ACCION = 30     # en el estado que devuelve una acción (click, escribir, …)
MAX_ANCHO_VER = 1024          # la captura de navegador_ver (JPEG): ≤ este ancho
CALIDAD_VER = 55
_OPC_VER = {'max': MAX_ELEMENTOS, 'texto': MAX_TEXTO_VER, 'nombre': 80}
_OPC_ACCION = {'max': MAX_ELEMENTOS_ACCION, 'texto': 0, 'nombre': 60}

# Lo mínimo para saber si la página necesita a la persona (al cargar).
_NECESIDAD_JS = r"""
() => ({ texto: (document.body ? document.body.innerText : '').slice(0, 2000),
         password: !!document.querySelector('input[type=password]') })
"""

# Referencias FUERTES a las tareas sueltas (el loop sólo guarda débiles: una
# tarea sin dueño puede desaparecer antes de terminar).
_tareas: set = set()


def _fondo(coro) -> asyncio.Task:
    t = asyncio.get_running_loop().create_task(coro)
    _tareas.add(t)
    t.add_done_callback(_tareas.discard)
    return t


# ─── Puras ────────────────────────────────────────────────────────────────────


def _lineas_elementos(snap: dict) -> list:
    out = []
    for e in snap.get('elementos') or []:
        nombre = f' «{e["nombre"]}»' if e.get('nombre') else ''
        valor = f' = "{e["valor"]}"' if e.get('valor') else ''
        out.append(f'[{e["ref"]}] {e.get("rol") or "?"}{nombre}{valor}')
    return out


def _cuantos(snap: dict) -> str:
    n, total = len(snap.get('elementos') or []), int(snap.get('total') or 0)
    return f' ({n} de {total} visibles; scrolleá o mirá con navegador_ver para ver más)' if total > n else ''


def texto_snapshot(snap: dict) -> str:
    """La página como la lee el agente: título, url, elementos numerados, texto."""
    lineas = [f'Página: {snap.get("titulo") or "(sin título)"} — {snap.get("url") or ""}', '']
    els = _lineas_elementos(snap)
    if els:
        lineas.append('Elementos con los que podés interactuar (usá el número en navegador_click / '
                      f'navegador_escribir){_cuantos(snap)}:')
        lineas += els
    else:
        lineas.append('No hay elementos interactivos visibles.')
    texto = (snap.get('texto') or '').strip()
    if texto:
        lineas += ['', 'Texto visible:', texto]
    return '\n'.join(lineas)


def texto_estado(snap: dict, hecho: str) -> str:
    """Lo que devuelve una ACCIÓN (abrir, click, escribir, tecla, scroll, atrás): qué
    pasó + dónde quedó + los elementos (pocos, sin texto ni captura). Así el agente
    no necesita un navegador_ver después de cada acción; los números válidos son
    siempre los de la ÚLTIMA lista."""
    lineas = [f'{hecho} Ahora: {snap.get("url") or ""} — «{snap.get("titulo") or "(sin título)"}».']
    els = _lineas_elementos(snap)
    if els:
        lineas.append(f'Elementos (los números valen para la próxima acción){_cuantos(snap)}:')
        lineas += els
    else:
        lineas.append('No hay elementos interactivos visibles.')
    return '\n'.join(lineas)


def escala_ver(ancho: float) -> float:
    """La escala de la captura de navegador_ver para que no pase de MAX_ANCHO_VER."""
    return round(min(1.0, MAX_ANCHO_VER / max(1.0, float(ancho or 1))), 4)


def sitio_de(url: str) -> str:
    try:
        h = (urlparse(url).hostname or '').lower()
    except ValueError:
        return ''
    return h[4:] if h.startswith('www.') else h


_TECLAS_PW = {'enter': 'Enter', 'return': 'Enter', 'tab': 'Tab', 'esc': 'Escape', 'escape': 'Escape',
              'backspace': 'Backspace', 'delete': 'Delete', 'supr': 'Delete', 'space': 'Space',
              'up': 'ArrowUp', 'down': 'ArrowDown', 'left': 'ArrowLeft', 'right': 'ArrowRight',
              'arriba': 'ArrowUp', 'abajo': 'ArrowDown', 'izquierda': 'ArrowLeft', 'derecha': 'ArrowRight',
              'home': 'Home', 'end': 'End', 'pageup': 'PageUp', 'pagedown': 'PageDown',
              'ctrl': 'Control', 'control': 'Control', 'shift': 'Shift', 'alt': 'Alt',
              'cmd': 'Meta', 'meta': 'Meta', 'win': 'Meta', 'super': 'Meta'}


def tecla_playwright(combo: str) -> str:
    """'ctrl+a' → 'Control+a'; 'enter' → 'Enter'; 'f5' → 'F5'."""
    partes = [p.strip() for p in str(combo or '').split('+') if p.strip()]
    out = []
    for p in partes:
        lp = p.lower()
        if lp in _TECLAS_PW:
            out.append(_TECLAS_PW[lp])
        elif re.fullmatch(r'f\d{1,2}', lp):
            out.append(lp.upper())
        else:
            out.append(p if len(p) == 1 else p[:1].upper() + p[1:])
    return '+'.join(out)


def escalar(w: int, h: int, maximo: int = MAX_ANCHO_PANTALLA) -> tuple:
    """(factor, ancho, alto) de la captura que ve el modelo: el lado LARGO
    queda en ≤ `maximo` (1568 px, como OpenBot)."""
    k = min(1.0, maximo / max(1, w, h))
    return k, max(1, int(w * k)), max(1, int(h * k))


# ─── «Necesita a la persona» (heurísticas puras) ─────────────────────────────
# Lo que frena en silencio una tarea en el navegador: un captcha / «¿sos
# humano?», o un muro de login (el agente no tiene tus contraseñas). Se mira
# la url, el título y el comienzo del texto visible.
_VERIF_URL = ('captcha', '/sorry/index', 'challenges.cloudflare.com', '/cdn-cgi/challenge-platform',
              '__cf_chl', 'hcaptcha.com', 'arkoselabs', 'funcaptcha', 'perimeterx',
              '/checkpoint/challenge', 'captcha-delivery.com')
_VERIF_TITULO = ('just a moment', 'attention required', 'are you a robot', 'are you human',
                 'are you a human', 'verify you are human', 'verifying you are human',
                 'human verification', 'security check', 'captcha', 'robot check', 'un momento',
                 'sos humano', 'eres humano', 'comprobación de seguridad', 'verificación de seguridad',
                 'no soy un robot', "i'm not a robot")
_VERIF_TEXTO = ('verify you are human', "i'm not a robot", 'no soy un robot', 'unusual traffic',
                'tráfico inusual', 'checking your browser', 'checking if the site connection is secure',
                'press & hold', 'press and hold', 'complete the security check',
                'verificá que sos humano', 'verifica que eres humano', 'please complete the captcha')
_LOGIN_URL = ('/login', '/signin', '/sign-in', '/sign_in', '/log-in', '/sessions/new', '/session/new',
              '/accounts/login', '/auth/login', '/oauth', '/sso/', '/ingresar', '/iniciar-sesion')
_LOGIN_HOSTS = ('accounts.google.com', 'login.microsoftonline.com', 'login.live.com',
                'appleid.apple.com', 'id.atlassian.com', 'auth0.com', 'okta.com')
_LOGIN_TITULO = ('sign in', 'log in', 'login', 'iniciar sesión', 'inicia sesión', 'iniciá sesión',
                 'ingresá', 'ingresar', 'acceder', 'entrar a', 'anmelden', 'connexion')


def detectar_necesidad(url: str, titulo: str = '', texto: str = '', password: bool = False):
    """None, o {tipo: 'verificacion'|'login', motivo} si la página parece
    necesitar a la persona. PURA. Un muro de login necesita un campo de
    contraseña visible, o ser un proveedor de identidad conocido (el primer
    paso de Google pide sólo el mail)."""
    u = str(url or '').lower()
    t = str(titulo or '').strip().lower()
    x = str(texto or '')[:2000].lower()
    if not u.startswith(('http://', 'https://')):
        return None
    if any(p in u for p in _VERIF_URL) or any(p in t for p in _VERIF_TITULO) \
            or any(p in x for p in _VERIF_TEXTO):
        return {'tipo': 'verificacion', 'motivo': 'La página pide verificar que sos una persona.'}
    host = sitio_de(u)
    proveedor = any(host == h or host.endswith('.' + h) for h in _LOGIN_HOSTS)
    ruta = u.split('://', 1)[-1]
    ruta = ruta[ruta.find('/'):] if '/' in ruta else '/'
    parece_login = any(p in ruta for p in _LOGIN_URL) or any(p in t for p in _LOGIN_TITULO)
    if (parece_login and password) or proveedor:
        return {'tipo': 'login', 'motivo': f'Hay que iniciar sesión en {host}.'}
    return None


def a_real(x, y, geo: dict) -> tuple:
    """Coordenadas de la captura → pantalla real."""
    k = geo.get('k') or 1.0
    return (int(round(float(x) / k)) + int(geo.get('x0', 0)),
            int(round(float(y) / k)) + int(geo.get('y0', 0)))


_SK_ESPECIALES = set('+^%~(){}[]')
_SK_TECLAS = {'enter': '{ENTER}', 'return': '{ENTER}', 'tab': '{TAB}', 'esc': '{ESC}', 'escape': '{ESC}',
              'backspace': '{BACKSPACE}', 'delete': '{DELETE}', 'supr': '{DELETE}', 'space': ' ',
              'up': '{UP}', 'down': '{DOWN}', 'left': '{LEFT}', 'right': '{RIGHT}',
              'home': '{HOME}', 'end': '{END}', 'pageup': '{PGUP}', 'pagedown': '{PGDN}', 'insert': '{INSERT}',
              'plus': '{+}'}
_SK_MODS = {'ctrl': '^', 'control': '^', 'shift': '+', 'alt': '%'}


def texto_sendkeys(texto: str) -> str:
    """Escapa texto literal para SendKeys ({+} {^} …; saltos de línea → {ENTER})."""
    out = []
    for ch in str(texto or ''):
        if ch in _SK_ESPECIALES:
            out.append('{' + ch + '}')
        elif ch == '\n':
            out.append('{ENTER}')
        elif ch == '\r':
            continue
        else:
            out.append(ch)
    return ''.join(out)


def teclas_sendkeys(combo: str) -> str:
    """'ctrl+shift+t' → '^+t'; 'alt+f4' → '%{F4}'; 'enter' → '{ENTER}'."""
    partes = [p.strip().lower() for p in str(combo or '').split('+') if p.strip()]
    if not partes:
        raise ValueError('Tecla vacía.')
    mods = ''.join(_SK_MODS[p] for p in partes[:-1] if p in _SK_MODS)
    k = partes[-1]
    if k in _SK_TECLAS:
        base = _SK_TECLAS[k]
    elif re.fullmatch(r'f\d{1,2}', k):
        base = '{' + k.upper() + '}'
    elif len(k) == 1:
        base = texto_sendkeys(k)
    else:
        raise ValueError(f'Tecla desconocida: {combo}')
    return mods + base


_XDO = {'enter': 'Return', 'return': 'Return', 'tab': 'Tab', 'esc': 'Escape', 'escape': 'Escape',
        'backspace': 'BackSpace', 'delete': 'Delete', 'supr': 'Delete', 'space': 'space',
        'up': 'Up', 'down': 'Down', 'left': 'Left', 'right': 'Right', 'home': 'Home', 'end': 'End',
        'pageup': 'Prior', 'pagedown': 'Next', 'ctrl': 'ctrl', 'control': 'ctrl', 'shift': 'shift',
        'alt': 'alt', 'win': 'super', 'super': 'super', 'cmd': 'super'}


def teclas_xdotool(combo: str) -> str:
    partes = [p.strip() for p in str(combo or '').split('+') if p.strip()]
    if not partes:
        raise ValueError('Tecla vacía.')
    out = []
    for p in partes:
        lp = p.lower()
        out.append(_XDO.get(lp) or (lp.upper() if re.fullmatch(r'f\d{1,2}', lp) else p))
    return '+'.join(out)


_PS_USER32 = ('Add-Type -MemberDefinition \'[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
              '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);'
              '[DllImport("user32.dll")] public static extern void mouse_event(int f,int dx,int dy,int d,int e);\''
              ' -Name U -Namespace JarvisPc; [JarvisPc.U]::SetProcessDPIAware() | Out-Null;')


def script_captura(maximo: int = MAX_ANCHO_PANTALLA, calidad: int = CALIDAD) -> str:
    """PowerShell: captura de TODO el escritorio, achicada; imprime
    'x0,y0,w,h,ws,hs' y en la línea siguiente el JPEG en base64."""
    return (_PS_USER32 +
            'Add-Type -AssemblyName System.Windows.Forms,System.Drawing;'
            '$b=[System.Windows.Forms.SystemInformation]::VirtualScreen;'
            '$bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height;'
            '$g=[System.Drawing.Graphics]::FromImage($bmp);'
            '$g.CopyFromScreen($b.Left,$b.Top,0,0,$bmp.Size);'
            f'$k=[Math]::Min(1.0,{int(maximo)}/[Math]::Max($b.Width,$b.Height));'
            '$w=[int]($b.Width*$k);$h=[int]($b.Height*$k);'
            '$s=New-Object System.Drawing.Bitmap $bmp,$w,$h;'
            '$ms=New-Object System.IO.MemoryStream;'
            "$c=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|?{$_.MimeType -eq 'image/jpeg'};"
            '$ep=New-Object System.Drawing.Imaging.EncoderParameters 1;'
            f'$ep.Param[0]=New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality),([long]{int(calidad)});'
            '$s.Save($ms,$c,$ep);'
            'Write-Output "$($b.Left),$($b.Top),$($b.Width),$($b.Height),$w,$h";'
            'Write-Output ([Convert]::ToBase64String($ms.ToArray()))')


_BOTONES = {'izquierdo': (0x02, 0x04), 'left': (0x02, 0x04), 'derecho': (0x08, 0x10),
            'right': (0x08, 0x10), 'medio': (0x20, 0x40), 'middle': (0x20, 0x40)}


def script_click(x: int, y: int, boton: str = 'izquierdo', doble: bool = False) -> str:
    down, up = _BOTONES.get(str(boton or 'izquierdo').lower(), _BOTONES['izquierdo'])
    un = f'[JarvisPc.U]::mouse_event({down},0,0,0,0);[JarvisPc.U]::mouse_event({up},0,0,0,0);'
    return (_PS_USER32 + f'[JarvisPc.U]::SetCursorPos({int(x)},{int(y)}) | Out-Null;'
            'Start-Sleep -Milliseconds 40;' + un + ('Start-Sleep -Milliseconds 60;' + un if doble else ''))


def script_scroll(x: int, y: int, cantidad: int) -> str:
    """cantidad > 0 = hacia abajo (como el resto de las herramientas)."""
    delta = -120 * int(cantidad)
    return (_PS_USER32 + f'[JarvisPc.U]::SetCursorPos({int(x)},{int(y)}) | Out-Null;'
            f'[JarvisPc.U]::mouse_event(0x0800,0,0,{delta},0);')


def script_sendkeys(secuencia: str) -> str:
    b64 = base64.b64encode(secuencia.encode('utf-8')).decode('ascii')
    return ('Add-Type -AssemblyName System.Windows.Forms;'
            f"$t=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{b64}'));"
            '[System.Windows.Forms.SendKeys]::SendWait($t)')


def script_indicador(texto: str) -> str:
    """PowerShell: una ventanita SIEMPRE ADELANTE abajo a la derecha («Jarvis ·
    Ana está usando tu pantalla — Esc Esc para parar») con un botón «Parar».
    Esc dos veces (en cualquier app: GetAsyncKeyState, sin hooks) o el botón
    imprimen `PARAR` y la cierran. Se cierra sola cuando Jarvis le cierra el
    stdin (la lectura asíncrona termina) — el agente soltó la pantalla."""
    b64 = base64.b64encode(str(texto or '').encode('utf-8')).decode('ascii')
    return ('Add-Type -AssemblyName System.Windows.Forms,System.Drawing;'
            'Add-Type -MemberDefinition \'[DllImport("user32.dll")] public static extern short GetAsyncKeyState(int k);\''
            ' -Name K -Namespace JarvisInd;'
            f"$t=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{b64}'));"
            '$f=New-Object System.Windows.Forms.Form;$f.FormBorderStyle=\'None\';$f.TopMost=$true;'
            '$f.ShowInTaskbar=$false;$f.StartPosition=\'Manual\';$f.Opacity=0.92;'
            '$f.BackColor=[System.Drawing.Color]::FromArgb(30,30,36);$f.Size=New-Object System.Drawing.Size(430,46);'
            '$a=[System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea;'
            '$f.Location=New-Object System.Drawing.Point(($a.Right-440),($a.Bottom-56));'
            '$l=New-Object System.Windows.Forms.Label;$l.Text=$t;$l.ForeColor=[System.Drawing.Color]::White;'
            '$l.AutoSize=$false;$l.Size=New-Object System.Drawing.Size(340,46);$l.TextAlign=\'MiddleLeft\';'
            '$l.Padding=New-Object System.Windows.Forms.Padding(10,0,0,0);$f.Controls.Add($l);'
            '$b=New-Object System.Windows.Forms.Button;$b.Text=\'Parar\';$b.Size=New-Object System.Drawing.Size(76,30);'
            '$b.Location=New-Object System.Drawing.Point(346,8);$b.ForeColor=[System.Drawing.Color]::White;'
            '$b.FlatStyle=\'Flat\';$f.Controls.Add($b);'
            '$script:fin=$false;'
            'function Parar{if(-not $script:fin){$script:fin=$true;[Console]::Out.WriteLine(\'PARAR\');'
            '[Console]::Out.Flush()};$f.Close()};$b.Add_Click({Parar});'
            '$in=[Console]::OpenStandardInput();$buf=New-Object byte[] 1;$ar=$in.BeginRead($buf,0,1,$null,$null);'
            '$script:prev=$false;$script:ult=[DateTime]::MinValue;'
            '$tm=New-Object System.Windows.Forms.Timer;$tm.Interval=40;$tm.Add_Tick({'
            'if($ar.IsCompleted){$script:fin=$true;$f.Close();return};'
            '$d=([JarvisInd.K]::GetAsyncKeyState(0x1B) -band 0x8000) -ne 0;'
            'if($d -and -not $script:prev){$n=[DateTime]::Now;'
            'if(($n-$script:ult).TotalMilliseconds -lt 700){Parar};$script:ult=$n};$script:prev=$d});'
            '$tm.Start();[void]$f.ShowDialog()')


def argv_notify(texto: str) -> list:
    """X11: el aviso de escritorio (notify-send) cuando un agente toma la pantalla."""
    return ['notify-send', '-a', 'Jarvis', '-u', 'normal', '-t', '8000', 'Jarvis', str(texto or '')]


def es_wsl() -> bool:
    if os.environ.get('WSL_DISTRO_NAME'):
        return True
    try:
        with open('/proc/version') as f:
            return 'microsoft' in f.read().lower()
    except OSError:
        return False


def backend_pantalla() -> Optional[str]:
    """'wsl' | 'x11' | None — qué puede manejar la pantalla en esta máquina."""
    if os.environ.get('JARVIS_AGENTES_PANTALLA') == 'off':
        return None
    if es_wsl() and shutil.which('powershell.exe'):
        return 'wsl'
    if (os.environ.get('DISPLAY') and shutil.which('xdotool')
            and shutil.which('import')):
        return 'x11'
    return None


def procesos_con_perfil(perfil: str, procesos) -> list:
    """PIDs cuyo argv usa EXACTAMENTE ese --user-data-dir (puro: `procesos` es
    [(pid, [argv…])]). Sólo Chromium de un agente de Jarvis: el perfil vive en
    data/agentes/<id>/navegador, nadie más lo usa."""
    flag = f'--user-data-dir={os.path.realpath(perfil)}'
    alt = f'--user-data-dir={perfil}'
    return [pid for pid, argv in procesos if any(a in (flag, alt) for a in argv)]


def _procesos() -> list:
    out = []
    if os.path.isdir('/proc'):
        for d in os.listdir('/proc'):
            if not d.isdigit():
                continue
            try:
                with open(f'/proc/{d}/cmdline', 'rb') as f:
                    out.append((int(d), [a.decode('utf-8', 'replace') for a in f.read().split(b'\0') if a]))
            except OSError:
                continue
        return out
    try:
        import psutil
        for p in psutil.process_iter(['pid', 'cmdline']):
            out.append((p.info['pid'], p.info['cmdline'] or []))
    except Exception:
        pass
    return out


def matar_huerfanos(perfil: str) -> int:
    """Mata los Chromium que retienen ese perfil (huérfanos de un Jarvis
    anterior). Devuelve cuántos mató."""
    import signal
    n = 0
    for pid in procesos_con_perfil(perfil, _procesos()):
        if pid == os.getpid():
            continue
        try:
            os.kill(pid, signal.SIGKILL)
            n += 1
        except OSError:
            pass
    return n


# ─── Pantalla (impura) ────────────────────────────────────────────────────────

class Pantalla:
    """Captura y manejo del escritorio de la persona. Una acción a la vez, y
    mouse + teclado de UN agente a la vez (`adquirir`: el turno vence solo tras
    LEASE_PANTALLA_S sin usarla). Mientras un agente la tiene, un indicador
    visible lo dice; el freno de pánico (`parar`) se la saca por esa tarea."""

    def __init__(self):
        self.lock = asyncio.Lock()
        self.geo = {'k': 1.0, 'x0': 0, 'y0': 0}
        self.ultima: Optional[str] = None      # último JPEG (base64) para la vista en vivo
        self.dueno: Optional[int] = None       # agente que tiene mouse y teclado
        self.dueno_nombre = ''
        self.dueno_ts = 0.0                    # monotonic de su última acción
        self.paradas: set = set()              # agentes frenados por la persona hasta que termine su tarea
        self.indicador = None                  # Popen de la ventanita (WSL)
        self.on_cambio = None                  # async (dueno_id|None, nombre) — lo pone agentes_computadora
        self.on_parar = None                   # async () — Esc Esc en el indicador

    # ── turno de mouse y teclado ──
    def en_uso_por(self) -> Optional[dict]:
        if self.dueno is not None and time.monotonic() - self.dueno_ts <= LEASE_PANTALLA_S:
            return {'id': self.dueno, 'nombre': self.dueno_nombre}
        return None

    def parada(self, aid) -> bool:
        return int(aid) in self.paradas

    async def adquirir(self, aid, nombre: str = '', espera: float = None) -> None:
        """Toma mouse y teclado para `aid` (o renueva su turno). Si otro agente
        los está usando, espera hasta `espera` s y después falla con su nombre."""
        aid = int(aid)
        fin = time.monotonic() + (ESPERA_PANTALLA_S if espera is None else espera)
        while True:
            otro = self.en_uso_por()
            if otro is None or otro['id'] == aid:
                nuevo = self.dueno != aid or otro is None
                self.dueno, self.dueno_nombre, self.dueno_ts = aid, nombre or self.dueno_nombre, time.monotonic()
                if nuevo:
                    self._indicador(nombre)
                    await self._cambio()
                return
            if time.monotonic() >= fin:
                raise RuntimeError(f'«{otro["nombre"]}» está usando la pantalla de la persona. '
                                   'Probá de nuevo en un rato.')
            await asyncio.sleep(0.3)

    async def soltar(self, aid=None) -> bool:
        """Suelta el turno (de `aid`, o de quien sea si es None)."""
        if self.dueno is None or (aid is not None and self.dueno != int(aid)):
            return False
        self.dueno, self.dueno_nombre, self.dueno_ts = None, '', 0.0
        self._sin_indicador()
        await self._cambio()
        return True

    async def parar(self, aids=()) -> list:
        """Freno de pánico: quien tenga la pantalla (y los `aids`) no la usan
        más en esta tarea. Devuelve a quiénes frenó."""
        frenados = {int(a) for a in aids}
        if self.dueno is not None:
            frenados.add(self.dueno)
        self.paradas |= frenados
        await self.soltar()
        self._sin_indicador()
        return sorted(frenados)

    async def fin_de_tarea(self, aid) -> None:
        """El turno del agente terminó: suelta la pantalla y se le levanta el freno."""
        self.paradas.discard(int(aid))
        await self.soltar(aid)

    async def _cambio(self):
        if self.on_cambio:
            try:
                await self.on_cambio(self.dueno, self.dueno_nombre)
            except Exception:
                pass

    # ── indicador visible ──
    def _indicador(self, nombre: str):
        if os.environ.get('JARVIS_AGENTES_INDICADOR') == 'off':
            return
        try:
            from plotspace.core.idioma_ui import L
            texto = L(f'Jarvis · {nombre or "Un agente"} está usando tu pantalla — Esc Esc para parar',
                      f'Jarvis · {nombre or "An agent"} is using your screen — Esc Esc to stop')
            b = backend_pantalla()
            if b == 'x11' and shutil.which('notify-send'):
                subprocess.Popen(argv_notify(texto), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                 start_new_session=True)
            elif b == 'wsl':
                self._sin_indicador()
                cod = base64.b64encode(script_indicador(texto).encode('utf-16-le')).decode('ascii')
                p = subprocess.Popen(['powershell.exe', '-NoProfile', '-STA', '-EncodedCommand', cod],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
                self.indicador = p
                self._leer_indicador(p)
        except Exception as e:
            print(f'[agentes] indicador de pantalla: {e}')

    def _leer_indicador(self, p):
        """Hilo que espera el PARAR del indicador (Esc Esc o el botón)."""
        import threading
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return

        def leer():
            try:
                for linea in p.stdout:
                    if b'PARAR' in linea and self.on_parar:
                        loop.call_soon_threadsafe(lambda: asyncio.ensure_future(self.on_parar()))
                        break
            except Exception:
                pass
        threading.Thread(target=leer, daemon=True).start()

    def _sin_indicador(self):
        p, self.indicador = self.indicador, None
        if p and p.poll() is None:
            try:
                p.stdin.close()             # el indicador lo nota y se cierra solo
            except Exception:
                pass
            import threading

            def rematar():                  # sin bloquear el loop: si no se fue en 3 s, se mata
                try:
                    p.wait(timeout=3)
                except Exception:
                    try:
                        p.kill()
                    except Exception:
                        pass
            threading.Thread(target=rematar, daemon=True).start()

    @staticmethod
    def _ps(script: str, timeout: float = 30) -> str:
        cod = base64.b64encode(script.encode('utf-16-le')).decode('ascii')
        r = subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-EncodedCommand', cod],
                           capture_output=True, text=True, timeout=timeout)
        if r.returncode != 0:
            raise RuntimeError((r.stderr or r.stdout or 'powershell falló').strip()[:300])
        return r.stdout

    @staticmethod
    def _run(argv: list, timeout: float = 20, binario: bool = False):
        r = subprocess.run(argv, capture_output=True, timeout=timeout, text=not binario)
        if r.returncode != 0:
            err = r.stderr if not binario else r.stderr.decode('utf-8', 'replace')
            raise RuntimeError((err or 'falló').strip()[:300])
        return r.stdout

    def _capturar(self, backend: str) -> tuple:
        if backend == 'wsl':
            out = self._ps(script_captura()).strip().splitlines()
            x0, y0, w, h, ws, hs = [int(v) for v in out[0].split(',')]
            self.geo = {'k': ws / max(1, w), 'x0': x0, 'y0': y0}
            return out[1].strip(), ws, hs
        w, h = [int(v) for v in self._run(['xdotool', 'getdisplaygeometry']).split()[:2]]
        k, ws, hs = escalar(w, h)
        jpg = self._run(['import', '-window', 'root', '-resize', f'{ws}x{hs}!', '-quality', str(CALIDAD),
                         'jpeg:-'], binario=True)
        self.geo = {'k': k, 'x0': 0, 'y0': 0}
        return base64.b64encode(jpg).decode('ascii'), ws, hs

    async def capturar(self) -> tuple:
        b = backend_pantalla()
        if not b:
            raise RuntimeError('No hay cómo manejar la pantalla en esta máquina.')
        async with self.lock:
            img, w, h = await asyncio.to_thread(self._capturar, b)
            self.ultima = img
            return img, w, h

    async def accion(self, tipo: str, args: dict) -> str:
        b = backend_pantalla()
        if not b:
            raise RuntimeError('No hay cómo manejar la pantalla en esta máquina.')
        async with self.lock:
            return await asyncio.to_thread(self._accion, b, tipo, args)

    def _accion(self, b: str, tipo: str, a: dict) -> str:
        if tipo in ('click', 'scroll'):
            x, y = a_real(a.get('x', 0), a.get('y', 0), self.geo)
        if tipo == 'click':
            boton = str(a.get('boton') or 'izquierdo')
            doble = bool(a.get('doble'))
            if b == 'wsl':
                self._ps(script_click(x, y, boton, doble))
            else:
                n = {'derecho': '3', 'right': '3', 'medio': '2', 'middle': '2'}.get(boton.lower(), '1')
                self._run(['xdotool', 'mousemove', str(x), str(y), 'click', *(['--repeat', '2'] if doble else []), n])
            return f'Clic en ({a.get("x")}, {a.get("y")}).'
        if tipo == 'escribir':
            texto = str(a.get('texto') or '')
            if b == 'wsl':
                self._ps(script_sendkeys(texto_sendkeys(texto)))
            else:
                self._run(['xdotool', 'type', '--delay', '12', '--', texto], timeout=60)
            return f'Escribí {len(texto)} caracteres.'
        if tipo == 'tecla':
            combo = str(a.get('tecla') or '')
            if b == 'wsl':
                self._ps(script_sendkeys(teclas_sendkeys(combo)))
            else:
                self._run(['xdotool', 'key', teclas_xdotool(combo)])
            return f'Tecla {combo}.'
        if tipo == 'scroll':
            cant = int(a.get('cantidad') or 3) * (1 if str(a.get('direccion') or 'abajo') == 'abajo' else -1)
            if b == 'wsl':
                self._ps(script_scroll(x, y, cant))
            else:
                self._run(['xdotool', 'mousemove', str(x), str(y), 'click', '--repeat', str(abs(cant)),
                           '5' if cant > 0 else '4'])
            return 'Scroll hecho.'
        raise ValueError(f'acción desconocida: {tipo}')


# ─── Navegador (impuro) ───────────────────────────────────────────────────────

class NavegadorAgente:
    def __init__(self, aid: int):
        self.aid = int(aid)
        self.ctx = None
        self.page = None
        self.cdp = None
        self.lock = asyncio.Lock()
        self.espectadores: set = set()      # asyncio.Queue de cada vista en vivo
        self.control = 'agente'             # 'agente' | 'persona'
        self.control_ts = 0.0
        self.ultimo_uso = time.time()
        self._screencast = False
        self.acciones_persona = 0           # cuántas cosas hizo la persona con el control
        self.esperando_control = False      # una acción del agente espera que se lo devuelvan
        self.dialogo: Optional[dict] = None  # diálogo de página abierto (alert/confirm/prompt)
        self.caida = False                  # la pestaña se colgó o crasheó
        self.necesita: Optional[dict] = None  # {tipo: verificacion|login, motivo} de la página actual
        self._enganchadas: set = set()      # id() de las páginas con sus eventos ya puestos
        self._escala = escala_ver(ANCHO)    # la de la última captura de navegador_ver (x, y del modelo)

    @property
    def dir_perfil(self) -> str:
        return ruta_data('agentes', str(self.aid), 'navegador')

    @property
    def abierto(self) -> bool:
        return self.ctx is not None and self.page is not None and not self.page.is_closed()

    async def asegurar(self):
        if self.abierto and not self.caida:
            return
        async with self.lock:            # dos llamadas a la vez no abren dos Chromium
            if self.abierto and not self.caida:
                return
            if self.ctx is not None:
                # El Chromium sigue vivo: se cerró la pestaña del agente o se colgó.
                # Se sigue en otra (o en una nueva) — relanzar chocaría con su propio perfil.
                try:
                    await self._recuperar_pestana()
                    return
                except Exception:
                    await self.cerrar()
            try:
                await self._lanzar()
            except Exception as e:
                # Un Chromium HUÉRFANO de un Jarvis anterior (re-exec de «Actualizar»,
                # un kill) sigue con el perfil tomado: se cierra y se reintenta.
                if 'ProcessSingleton' not in str(e) and 'already in use' not in str(e):
                    raise
                if not await asyncio.to_thread(matar_huerfanos, self.dir_perfil):
                    raise
                await asyncio.sleep(0.5)
                await self._lanzar()

    async def _recuperar_pestana(self):
        vieja = self.page
        vivas = [p for p in self.ctx.pages if not p.is_closed() and p is not vieja]
        if self.caida or not vivas:
            nueva = await self.ctx.new_page()
        else:
            nueva = vivas[-1]
        self.caida = False
        await self._adoptar(nueva)
        if vieja is not None and not vieja.is_closed():
            try:
                await asyncio.wait_for(vieja.close(), 5)
            except Exception:
                pass
        computadoras.avisar(self.aid, 'navegador', 'detenida', None)

    async def _lanzar(self):
        from plotspace.core import remote_browser as rb
        os.makedirs(self.dir_perfil, exist_ok=True)
        pw = await rb._pool.playwright()
        opciones = dict(headless=True, args=rb._args_chromium(), viewport={'width': ANCHO, 'height': ALTO},
                        user_agent=rb._UA, locale='es-AR', device_scale_factor=1)
        exe = os.environ.get('JARVIS_CHROMIUM')      # un Chromium propio (otra versión de Playwright)
        if exe:
            self.ctx = await pw.chromium.launch_persistent_context(self.dir_perfil, executable_path=exe, **opciones)
        else:
            try:
                self.ctx = await pw.chromium.launch_persistent_context(self.dir_perfil, channel=rb._CHANNEL, **opciones)
            except Exception:
                self.ctx = await pw.chromium.launch_persistent_context(self.dir_perfil, **opciones)
        self._enganchadas = set()
        self.caida, self.dialogo, self.necesita = False, None, None
        await self.ctx.route('**/*', rb._guard)
        self.ctx.on('page', lambda p: _fondo(self._adoptar(p)))
        page = self.ctx.pages[0] if self.ctx.pages else await self.ctx.new_page()
        await self._adoptar(page)

    async def _adoptar(self, page):
        """El agente sigue a la página más nueva (un link que abre pestaña)."""
        if page is self.page and self.cdp is not None:
            return
        vieja_cdp, era_cast = self.cdp, self._screencast
        self.page = page
        if vieja_cdp is not None and era_cast:
            try:
                await vieja_cdp.send('Page.stopScreencast')
            except Exception:
                pass
        try:
            self.cdp = await self.ctx.new_cdp_session(page)
        except Exception:
            self.cdp = None
        if id(page) not in self._enganchadas:
            self._enganchadas.add(id(page))
            page.on('framenavigated', lambda fr, pg=page: _fondo(self._nav(fr, pg)))
            page.on('dialog', lambda d, pg=page: self._on_dialogo(d, pg))
            page.on('crash', lambda *_a, pg=page: self._on_caida(pg))
            page.on('load', lambda *_a, pg=page: _fondo(self._revisar_pagina(pg)))
        self._screencast = False
        self.necesita = None
        if self.espectadores:
            await self._iniciar_screencast()
            self._push({'t': 'pestanas', 'pestanas': await self.pestanas()})

    async def _nav(self, frame, page=None):
        try:
            if (page is None or page is self.page) and frame == self.page.main_frame:
                self._push({'t': 'nav', 'url': self.page.url, 'titulo': await self.page.title()})
        except Exception:
            pass

    # ── lo que necesita a la persona ──
    def _on_dialogo(self, d, page):
        if getattr(d, 'type', '') == 'beforeunload':     # «¿salir de la página?»: sí
            _fondo(self._seguro(d.accept()))
            return
        if page is not self.page:                         # otra pestaña: no frena al agente
            _fondo(self._seguro(d.dismiss()))
            return
        self.dialogo = {'tipo': getattr(d, 'type', 'alert'), 'mensaje': str(getattr(d, 'message', '') or '')[:500],
                        'defecto': str(getattr(d, 'default_value', '') or '')[:200], 'ts': time.time(), 'obj': d}
        self._push({'t': 'dialogo', 'dialogo': self.dialogo_publico()})
        computadoras.avisar(self.aid, 'navegador', 'dialogo', {
            'tipo': 'dialogo', 'motivo': f'{self.dialogo["tipo"]}: {self.dialogo["mensaje"]}',
            'url': self._url(), 'sitio': self.sitio(), 'dialogo': self.dialogo_publico()})
        _fondo(self._vencer_dialogo(d))

    @staticmethod
    async def _seguro(coro):
        try:
            await coro
        except Exception:
            pass

    async def _vencer_dialogo(self, d):
        await asyncio.sleep(DIALOGO_VENCE_S)
        if self.dialogo and self.dialogo.get('obj') is d:
            try:
                await self.responder_dialogo('cancelar')
            except Exception:
                pass

    def dialogo_publico(self) -> Optional[dict]:
        d = self.dialogo
        return {k: d[k] for k in ('tipo', 'mensaje', 'defecto')} if d else None

    async def responder_dialogo(self, accion: str, texto: str = None) -> str:
        d = self.dialogo
        if not d:
            raise RuntimeError('No hay ningún diálogo abierto en la página.')
        self.dialogo = None
        aceptar = str(accion or '').lower() in ('aceptar', 'accept', 'ok', 'si', 'sí')
        try:
            if aceptar:
                if d['tipo'] == 'prompt':
                    await d['obj'].accept(d['defecto'] if texto is None else str(texto))
                else:
                    await d['obj'].accept()
            else:
                await d['obj'].dismiss()
        finally:
            self._push({'t': 'dialogo', 'dialogo': None})
            computadoras.avisar(self.aid, 'navegador', 'dialogo', None)
        await asyncio.sleep(0.3)
        return f'Diálogo {"aceptado" if aceptar else "cancelado"}. Ahora: {self._url()}.'

    def _on_caida(self, page):
        if page is not self.page:
            return
        self.caida = True
        self._push({'t': 'necesita', 'necesita': {'tipo': 'detenida'}})
        computadoras.avisar(self.aid, 'navegador', 'detenida', {
            'tipo': 'detenida', 'motivo': 'La pestaña del navegador se cayó.', 'url': self._url(),
            'sitio': self.sitio()})

    async def _revisar_pagina(self, page=None):
        """Al cargar: ¿la página necesita a la persona? (captcha, login)."""
        if page is not None and page is not self.page:
            return
        if self.page is None or self.dialogo or self.caida:
            return
        try:
            info = await asyncio.wait_for(self.page.evaluate(_NECESIDAD_JS), 5)
            titulo = await asyncio.wait_for(self.page.title(), 5)
        except Exception:
            return
        self._marcar_necesidad(self.page.url, titulo, info.get('texto') or '', bool(info.get('password')))

    def _marcar_necesidad(self, url, titulo, texto, password):
        nec = detectar_necesidad(url, titulo, texto, password)
        previa = self.necesita
        if nec is None and previa is None:
            return
        if nec and previa and nec['tipo'] == previa['tipo'] and previa.get('url') == url:
            return
        self.necesita = dict(nec, url=url) if nec else None
        self._push({'t': 'necesita', 'necesita': self.necesita})
        computadoras.avisar(self.aid, 'navegador', 'pagina',
                            dict(nec, url=url, titulo=titulo, sitio=sitio_de(url)) if nec else None)

    def _url(self) -> str:
        try:
            return self.page.url if self.page is not None else ''
        except Exception:
            return ''

    # ── pestañas ──
    async def pestanas(self) -> list:
        if not self.abierto:
            return []
        out = []
        for i, p in enumerate(self.ctx.pages):
            try:
                titulo = await asyncio.wait_for(p.title(), 2)
            except Exception:
                titulo = ''
            activa = p is self.page
            nec = None
            if activa:
                nec = 'dialogo' if self.dialogo else 'detenida' if self.caida else (self.necesita or {}).get('tipo')
            out.append({'n': i, 'url': p.url, 'titulo': titulo, 'activa': activa, 'necesita': nec})
        return out

    async def usar_pestana(self, n: int) -> str:
        await self.asegurar()
        pages = self.ctx.pages
        n = int(n)
        if not 0 <= n < len(pages):
            raise RuntimeError(f'No hay pestaña {n}: hay {len(pages)}.')
        await self._adoptar(pages[n])
        try:
            await pages[n].bring_to_front()
        except Exception:
            pass
        return f'Ahora usás la pestaña {n}: {self.page.url} — «{await self.page.title()}».'

    async def cerrar_pestana(self, n: int) -> str:
        await self.asegurar()
        pages = self.ctx.pages
        n = int(n)
        if not 0 <= n < len(pages):
            raise RuntimeError(f'No hay pestaña {n}: hay {len(pages)}.')
        if len(pages) == 1:
            raise RuntimeError('Es tu única pestaña: abrí otra página en vez de cerrarla.')
        era_activa = pages[n] is self.page
        await pages[n].close()
        if era_activa:
            await self._adoptar([p for p in self.ctx.pages if not p.is_closed()][-1])
        return f'Cerré la pestaña {n}. Ahora: {self.page.url}.'

    async def cerrar(self):
        ctx, self.ctx, self.page, self.cdp = self.ctx, None, None, None
        self._screencast = False
        self._enganchadas = set()
        self.dialogo, self.caida, self.necesita = None, False, None
        if ctx:
            try:
                await asyncio.wait_for(ctx.close(), timeout=10)
            except Exception:
                pass

    # ── vista en vivo ──
    def _push(self, item: dict):
        if item.get('t') == 'frame':
            item = dict(item, fuente='navegador')
        for q in list(self.espectadores):
            try:
                q.put_nowait(item)
            except asyncio.QueueFull:
                try:
                    q.get_nowait()
                    q.put_nowait(item)
                except Exception:
                    pass

    async def _iniciar_screencast(self):
        if self._screencast or not self.cdp:
            return
        cdp = self.cdp

        def on_frame(params):
            try:
                asyncio.create_task(cdp.send('Page.screencastFrameAck', {'sessionId': params['sessionId']}))
            except Exception:
                pass
            if cdp is self.cdp:              # frames de una pestaña que ya no es la activa: no
                self._push({'t': 'frame', 'data': params.get('data', '')})

        cdp.on('Page.screencastFrame', on_frame)
        try:
            await cdp.send('Page.startScreencast', {'format': 'jpeg', 'quality': CALIDAD,
                                                    'maxWidth': ANCHO, 'maxHeight': ALTO})
            self._screencast = True
        except Exception:
            pass

    async def mirar(self, cola: asyncio.Queue):
        self.espectadores.add(cola)
        await self.asegurar()
        await self._iniciar_screencast()
        self._push(self.estado_control())
        try:
            self._push({'t': 'nav', 'url': self.page.url, 'titulo': await self.page.title()})
            self._push({'t': 'pestanas', 'pestanas': await self.pestanas()})
            if self.dialogo:
                self._push({'t': 'dialogo', 'dialogo': self.dialogo_publico()})
            if self.necesita or self.caida:
                self._push({'t': 'necesita', 'necesita': {'tipo': 'detenida'} if self.caida else self.necesita})
            # Un frame de arranque aunque la página esté quieta.
            if not self.dialogo:
                img = await asyncio.wait_for(self.page.screenshot(type='jpeg', quality=CALIDAD), 10)
                cola.put_nowait({'t': 'frame', 'fuente': 'navegador', 'data': base64.b64encode(img).decode('ascii')})
        except Exception:
            pass

    async def dejar_de_mirar(self, cola):
        self.espectadores.discard(cola)
        if not self.espectadores and self._screencast and self.cdp:
            try:
                await self.cdp.send('Page.stopScreencast')
            except Exception:
                pass
            self._screencast = False

    # ── control ──
    def estado_control(self) -> dict:
        return {'t': 'control', 'quien': self.control, 'esperando': self.esperando_control}

    def tomar(self):
        self.control, self.control_ts = 'persona', time.time()
        self._push(self.estado_control())

    def devolver(self):
        self.control = 'agente'
        self._push(self.estado_control())

    def persona_tiene_control(self) -> bool:
        if self.control == 'persona' and time.time() - self.control_ts > CONTROL_VUELVE_S:
            self.devolver()
        return self.control == 'persona'

    async def esperar_control(self, tope: float = None) -> dict:
        """Una acción del agente con el navegador tomado: ESPERA a que la
        persona lo devuelva (o a `tope` s). Devuelve {sigue} si no lo
        devolvió, o {sigue: False, cambio, url, titulo} — `cambio` = la persona
        hizo algo (el agente tiene que mirar de nuevo antes de actuar)."""
        tope = ESPERA_CONTROL_S if tope is None else tope
        antes = (self.acciones_persona, self._url())
        fin = time.monotonic() + tope
        self.esperando_control = True
        self._push(self.estado_control())
        try:
            while self.persona_tiene_control():
                if time.monotonic() >= fin:
                    return {'sigue': True}
                await asyncio.sleep(0.25)
        finally:
            self.esperando_control = False
            self._push(self.estado_control())
        url = self._url()
        titulo = ''
        try:
            titulo = await asyncio.wait_for(self.page.title(), 3) if self.page is not None else ''
        except Exception:
            pass
        return {'sigue': False, 'cambio': self.acciones_persona != antes[0] or url != antes[1],
                'url': url, 'titulo': titulo}

    async def input_persona(self, msg: dict):
        """Mouse/teclado de la persona (sólo con el control tomado)."""
        if self.control != 'persona' or not self.cdp:
            return
        self.control_ts = time.time()
        from plotspace.core import remote_browser as rb
        t = msg.get('t')
        if t in ('wheel', 'nav', 'back', 'reload') or (t in ('mouse', 'key') and msg.get('a') == 'down'):
            self.acciones_persona += 1
        try:
            if t == 'mouse':
                tipo = {'move': 'mouseMoved', 'down': 'mousePressed', 'up': 'mouseReleased'}.get(msg.get('a'))
                if tipo:
                    ev = {'type': tipo, 'x': msg.get('x', 0), 'y': msg.get('y', 0)}
                    if tipo != 'mouseMoved':
                        ev.update(button=msg.get('b') or 'left', clickCount=1)
                    await self.cdp.send('Input.dispatchMouseEvent', ev)
            elif t == 'wheel':
                await self.cdp.send('Input.dispatchMouseEvent', {
                    'type': 'mouseWheel', 'x': msg.get('x', 0), 'y': msg.get('y', 0),
                    'deltaX': msg.get('dx', 0), 'deltaY': msg.get('dy', 0)})
            elif t == 'key':
                await self.cdp.send('Input.dispatchKeyEvent', rb._evento_tecla(
                    'keyUp' if msg.get('a') == 'up' else 'keyDown', msg.get('key'), msg.get('code'),
                    int(msg.get('mods') or 0)))
            elif t == 'nav' and msg.get('url'):
                await self.abrir(msg['url'])
            elif t in ('back', 'reload'):
                await (self.page.go_back if t == 'back' else self.page.reload)(timeout=15000)
            elif t == 'pestana' and msg.get('n') is not None:
                await self.usar_pestana(int(msg['n']))
        except Exception as e:
            self._push({'t': 'err', 'msg': str(e)[:200]})

    # ── acciones del agente ──
    def texto_dialogo(self) -> str:
        d = self.dialogo or {}
        return (f'La página abrió un diálogo ({d.get("tipo")}: «{d.get("mensaje")}»). Respondelo con '
                'navegador_dialogo (aceptar o cancelar) antes de seguir.')

    async def _accion(self, coro):
        """Corre una acción de Playwright; si la página abre un diálogo en el
        medio (la acción queda colgada hasta que alguien lo responda), vuelve
        enseguida con None: el que llama le cuenta al agente del diálogo."""
        tarea = asyncio.ensure_future(coro)
        while not tarea.done():
            if self.dialogo:
                tarea.add_done_callback(lambda t: t.cancelled() or t.exception())
                return None
            await asyncio.wait({tarea}, timeout=0.1)
        return tarea.result()

    async def abrir(self, url: str) -> str:
        from plotspace.core import remote_browser as rb
        url = str(url or '').strip()
        if url and '://' not in url:
            url = 'https://' + url
        ok, motivo = await asyncio.to_thread(ssrf.url_destino_segura, url, rb._puertos_loopback())
        if not ok:
            raise RuntimeError(f'URL no permitida: {motivo}')
        await self.asegurar()
        if await self._accion(self.page.goto(url, wait_until='domcontentloaded', timeout=30000)) is None \
                and self.dialogo:
            return self.texto_dialogo()
        await self._calma()
        return await self._estado('Abrí la página.')

    async def _calma(self):
        try:
            await self.page.wait_for_load_state('domcontentloaded', timeout=5000)
        except Exception:
            pass
        await asyncio.sleep(0.35)

    def _nota_necesidad(self) -> str:
        n = self.necesita
        if not n:
            return ''
        if n['tipo'] == 'verificacion':
            return ('\n⚠ Esta página parece una verificación «¿sos humano?» (captcha). No intentes '
                    'resolverla: ya le avisé a la persona en el chat para que tome el control. Esperá o '
                    'seguí con otra cosa.')
        return ('\n⚠ Esta página pide iniciar sesión y vos no tenés las credenciales: ya le avisé a la '
                'persona en el chat para que tome el control e inicie sesión. No inventes datos.')

    async def _estado(self, hecho: str) -> str:
        """El estado corto tras una acción (texto_estado): url, título y ≤30
        elementos renumerados. Si la página no contesta, sólo lo hecho."""
        if self.dialogo:
            return self.texto_dialogo()
        try:
            snap = await asyncio.wait_for(self.page.evaluate(_SNAPSHOT_JS, _OPC_ACCION), 8)
        except Exception:
            if self.dialogo:
                return self.texto_dialogo()
            return f'{hecho} Ahora: {self._url()}. Mirá con navegador_ver.'
        return texto_estado(snap, hecho) + self._nota_necesidad()

    async def _captura_ver(self) -> tuple:
        """(jpeg base64, ancho, alto) de lo visible, achicado a ≤MAX_ANCHO_VER de ancho
        (CDP con `clip.scale`; el clip va en coordenadas del documento). Las x, y
        que mande el modelo se re-escalan con `self._escala` en click."""
        cdp = await self.page.context.new_cdp_session(self.page)
        try:
            vv = (await cdp.send('Page.getLayoutMetrics'))['cssVisualViewport']
            w, h = float(vv['clientWidth']), float(vv['clientHeight'])
            esc = escala_ver(w)
            r = await cdp.send('Page.captureScreenshot', {
                'format': 'jpeg', 'quality': CALIDAD_VER,
                'clip': {'x': vv['pageX'], 'y': vv['pageY'], 'width': w, 'height': h, 'scale': esc}})
        finally:
            try:
                await cdp.detach()
            except Exception:
                pass
        self._escala = esc
        return r['data'], round(w * esc), round(h * esc)

    async def ver(self) -> tuple:
        """(jpeg_b64 | None, texto). Con un diálogo abierto no se puede mirar
        la página: devuelve sólo el texto del diálogo."""
        await self.asegurar()
        if self.dialogo:
            return None, self.texto_dialogo()
        try:
            snap = await asyncio.wait_for(self.page.evaluate(_SNAPSHOT_JS, _OPC_VER), PAGINA_TIMEOUT_S)
            img, w, h = await asyncio.wait_for(self._captura_ver(), PAGINA_TIMEOUT_S)
        except asyncio.TimeoutError:
            if self.dialogo:
                return None, self.texto_dialogo()
            self._on_caida(self.page)
            raise RuntimeError('La página no responde: la marqué como detenida (la próxima acción abre '
                               'una pestaña nueva) y le avisé a la persona.')
        self._marcar_necesidad(snap.get('url') or self._url(), snap.get('titulo') or '',
                               snap.get('texto') or '', bool(snap.get('password')))
        return img, (texto_snapshot(snap) + f'\n\nCaptura de {w}×{h}: las x, y de navegador_click son las de '
                     'esta captura.' + self._nota_necesidad())

    async def captura(self) -> Optional[str]:
        """Una captura rápida para los recibos (None si no se puede ahora)."""
        if not self.abierto or self.dialogo or self.caida:
            return None
        try:
            img = await asyncio.wait_for(self.page.screenshot(type='jpeg', quality=50), 5)
            return base64.b64encode(img).decode('ascii')
        except Exception:
            return None

    def _ref(self, ref):
        return self.page.locator(f'[data-jarvis-ref="{int(ref)}"]').first

    async def click(self, ref=None, x=None, y=None, doble=False) -> str:
        await self.asegurar()
        if ref not in (None, ''):
            loc = self._ref(ref)
            if await loc.count() == 0:
                raise RuntimeError(f'El elemento [{ref}] ya no está: mirá de nuevo con navegador_ver.')
            hecho = await self._accion((loc.dblclick if doble else loc.click)(timeout=8000))
        elif x is not None and y is not None:
            k = self._escala or 1.0                 # de la captura (achicada) a la página
            hecho = await self._accion(self.page.mouse.click(float(x) / k, float(y) / k,
                                                              click_count=2 if doble else 1))
        else:
            raise RuntimeError('Falta el número del elemento (ref) o las coordenadas x, y.')
        if hecho is None and self.dialogo:
            return self.texto_dialogo()
        await self._calma()
        return await self._estado('Clic hecho.')

    async def escribir(self, texto: str, ref=None, enter=False) -> str:
        await self.asegurar()
        texto = str(texto or '')
        if ref not in (None, ''):
            loc = self._ref(ref)
            if await loc.count() == 0:
                raise RuntimeError(f'El elemento [{ref}] ya no está: mirá de nuevo con navegador_ver.')
            try:
                await loc.fill(texto, timeout=8000)
            except Exception:
                await loc.click(timeout=8000)
                await self.page.keyboard.type(texto, delay=15)
        else:
            await self.page.keyboard.type(texto, delay=15)
        if enter and await self._accion(self.page.keyboard.press('Enter')) is None and self.dialogo:
            return self.texto_dialogo()
        await self._calma()
        return await self._estado(f'Escribí {len(texto)} caracteres{" y apreté Enter" if enter else ""}.')

    async def tecla(self, combo: str) -> str:
        await self.asegurar()
        if await self._accion(self.page.keyboard.press(tecla_playwright(combo))) is None and self.dialogo:
            return self.texto_dialogo()
        await self._calma()
        return await self._estado(f'Apreté {combo}.')

    async def scroll(self, direccion: str = 'abajo', cantidad: int = 1) -> str:
        await self.asegurar()
        dy = 600 * max(1, min(int(cantidad or 1), 10)) * (-1 if direccion == 'arriba' else 1)
        await self.page.mouse.move(ANCHO / 2, ALTO / 2)
        await self.page.mouse.wheel(0, dy)
        await asyncio.sleep(0.3)
        return await self._estado('Scroll hecho.')

    async def atras(self) -> str:
        await self.asegurar()
        if await self._accion(self.page.go_back(wait_until='domcontentloaded', timeout=15000)) is None \
                and self.dialogo:
            return self.texto_dialogo()
        return await self._estado('Volví atrás.')

    def sitio(self) -> str:
        try:
            return sitio_de(self.page.url) if self.abierto else ''
        except Exception:
            return ''


class Computadoras:
    """Los navegadores de todos los agentes + la pantalla compartida."""

    def __init__(self):
        self.navs: dict = {}
        self.pantalla = Pantalla()
        self._janitor = None
        # async (aid, fuente, grupo, necesidad|None): lo pone agentes_computadora
        # (tarjeta «Acción necesaria» en el chat; None = ya se resolvió).
        self.on_aviso = None

    def avisar(self, aid, fuente: str, grupo: str, necesidad: Optional[dict]):
        cb = self.on_aviso
        if not cb:
            return
        try:
            _fondo(cb(int(aid), fuente, grupo, necesidad))
        except RuntimeError:
            pass

    def nav(self, aid) -> NavegadorAgente:
        aid = int(aid)
        if aid not in self.navs:
            self.navs[aid] = NavegadorAgente(aid)
        n = self.navs[aid]
        n.ultimo_uso = time.time()
        if self._janitor is None or self._janitor.done():
            try:
                self._janitor = asyncio.get_running_loop().create_task(self._limpiar())
            except RuntimeError:
                pass
        return n

    async def reservar(self, aid):
        """Antes de abrir un navegador: si hay demasiados, cierra el más ocioso."""
        abiertos = [n for n in self.navs.values() if n.abierto and n.aid != int(aid)]
        if len(abiertos) >= MAX_NAVEGADORES:
            libres = sorted((n for n in abiertos if not n.espectadores), key=lambda n: n.ultimo_uso)
            if libres:
                await libres[0].cerrar()

    async def _limpiar(self):
        while any(n.abierto for n in self.navs.values()):
            await asyncio.sleep(60)
            for n in list(self.navs.values()):
                if n.abierto and not n.espectadores and time.time() - n.ultimo_uso > OCIOSO_S:
                    await n.cerrar()

    async def cerrar_todo(self):
        for n in list(self.navs.values()):
            await n.cerrar()

    async def olvidar(self, aid):
        n = self.navs.pop(int(aid), None)
        if n:
            await n.cerrar()
        shutil.rmtree(ruta_data('agentes', str(int(aid))), ignore_errors=True)


computadoras = Computadoras()
