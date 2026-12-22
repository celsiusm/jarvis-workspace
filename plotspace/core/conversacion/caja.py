"""What a CLI's screen says about its prompt box, its permission mode and its status line. Pure text in, data out."""
import hashlib
import re

_REGLA = re.compile(r'^\s*[╭╰┌└]?[─━]{20,}')  # may carry the session's name at the right end
_ENTRADA = re.compile(r'^\s*[❯›>!]\s?(.*)$')
# Placeholder and ghost text: dim, with the cursor (inverse) on its first letter. It is not a draft.
_FANTASMA = re.compile(r'\x1b\[7m[^\x1b]\x1b\[0;2m[^\x1b]*|\x1b\[(?:0;)?2m[^\x1b]*')
_ANSI = re.compile(r'\x1b\[[0-9;?:]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]')
_CONTROL = re.compile(r'[\x00-\x08\x0b-\x1f\x7f-\x9f]')

# Claude Code folds a paste of 4+ lines or 800+ characters into «[Pasted text]» and hands it to the model as quoted
# material, not as what the person said. In pieces under that size it stays plain text.
MAX_SALTOS, MAX_CARACTERES = 2, 600


def limpia(pantalla: str) -> str:
    return _ANSI.sub('', pantalla or '')


def _lineas(pantalla: str) -> list:
    return limpia('\n'.join(_FANTASMA.sub('', x) for x in (pantalla or '').split('\n'))).rstrip().splitlines()


def cortada(pantalla: str) -> bool:
    """The pane is so short that it ends at the top rule of the box: there is a prompt, but not in sight."""
    l = _lineas(pantalla)
    return bool(l) and bool(_REGLA.match(l[-1]))


_SGR = re.compile(r'\x1b\[([0-9;:]*)m')


def _pintura(pantalla: str) -> list:
    """[(background, dim) of the first cell of each line]: a capture carries them from one line to the next."""
    fondo, tenue, out = None, False, []
    for linea in (pantalla or '').split('\n'):
        primera, pos = None, 0
        for m in _SGR.finditer(linea):
            if primera is None and m.start() > pos:
                primera = (fondo, tenue)
            pos, p = m.end(), re.split('[;:]', m[1] or '0')
            while p:
                n = p.pop(0)
                if n in ('38', '48'):
                    color, p = (p[:4], p[4:]) if p[:1] == ['2'] else (p[:2], p[2:])
                    fondo = tuple(color) if n == '48' else fondo
                elif n in ('', '0', '49'):
                    fondo, tenue = None, tenue and n == '49'
                elif n in ('2', '22'):
                    tenue = n == '2'
        out.append(primera or (fondo, tenue))
    return out


def _caja_pintada(pantalla: str):
    """Codex draws its box as a block of another colour, without rules, when it can ask the terminal for its own.
    What the person said before looks the same, with its arrow dimmed."""
    l, pint = _lineas(pantalla), _pintura(pantalla)
    i = next((k for k in range(len(l) - 1, -1, -1) if l[k].startswith('›')), None)
    if i is None or pint[i][0] is None or pint[i][1]:
        return None
    f = next((k for k in range(i + 1, len(l)) if pint[k][0] != pint[i][0]), len(l))
    return '\n'.join([l[i][1:].strip()] + [x.strip() for x in l[i + 1:f]]).strip() if len(l) - f <= 6 else None


def caja(pantalla: str):
    """The text in the prompt box: '' = empty, None = there is no prompt box on screen (a menu, another program).
    `pantalla` is a capture WITH colors: they are what tells a placeholder from a draft."""
    pintada = _caja_pintada(pantalla)
    if pintada is not None:
        return pintada
    l = _lineas(pantalla)
    r = [i for i, x in enumerate(l) if _REGLA.match(x)]
    if not r:
        return None
    dentro = [x.strip().strip('│┃') for x in l[r[-2] + 1:r[-1]]] if len(r) > 1 else []
    m = _ENTRADA.match(dentro[0]) if dentro else None
    if not m and r[-1] + 1 < len(l) and l[r[-1] + 1].lstrip()[:1] in ('❯', '›'):       # a short pane: its lower rule is cut off
        dentro = l[r[-1] + 1:]
        m = _ENTRADA.match(dentro[0])
    elif not dentro:                             # a prompt taller than the pane: its top rule scrolled away
        return '\n'.join(x.strip() for x in l[:r[-1]]).strip() or None if 0 < len(l) - 1 - r[-1] < 6 else None
    elif len(l) - r[-1] > 6:
        return None
    if not m:
        return None
    return '\n'.join([m.group(1)] + [x.strip() for x in dentro[1:]]).strip()


def preparar(texto: str, comando: bool = False) -> str:
    """What is really pasted. A message that starts with / or ! gets a space (else the CLI takes it as a command or
    a shell line), and one that ends in a backslash too (else Enter adds a line instead of sending)."""
    t = (texto or '').replace('\r\n', '\n').replace('\r', '\n').replace('\t', '    ')
    t = _CONTROL.sub('', t).strip('\n')
    if comando:
        return ' '.join(t.split('\n')).strip()
    if t[:1] in ('/', '!'):
        t = ' ' + t
    return t + ' ' if t.endswith('\\') else t


def trozos(texto: str) -> list:
    out, cur, saltos = [], '', 0
    for ch in texto:
        cur += ch
        saltos += ch == '\n'
        if saltos >= MAX_SALTOS or len(cur) >= MAX_CARACTERES:
            out.append(cur)
            cur, saltos = '', 0
    return out + ([cur] if cur else [])


def sigue_en_caja(en_caja, texto: str) -> bool:
    """Is what the box holds the end of what we just pasted (so the Enter did not send it)?"""
    if not en_caja:
        return False
    def cola(t):
        return ''.join(t.split())[-20:]
    return bool(cola(texto)) and (cola(en_caja) == cola(texto) or en_caja.startswith('[Pasted'))


# ─── Claude Code's footer ────────────────────────────────────────────────────

MODOS = {'manual mode on': 'default', 'accept edits on': 'acceptEdits', 'plan mode on': 'plan', 'auto mode on': 'auto',
         'bypass permissions on': 'bypassPermissions', "don't ask on": 'dontAsk'}


def modo(pantalla: str):
    """The permission mode in the footer, or None when it isn't in sight."""
    pie = '\n'.join(limpia(pantalla).rstrip().splitlines()[-4:]).replace('’', "'").lower()
    for texto, m in MODOS.items():
        if texto in pie:
            return m
    return 'default' if '? for shortcuts' in pie else None


# ─── Status line (what the transcript doesn't tell: API retries) ─────────────

_REINTENTO = re.compile(r'^\s*\S{1,2}\s+(.{1,80}?)\s+·\s+retrying in (\d+)\s*s\s+·\s+attempt (\d+)/(\d+)', re.I | re.M)


def reintento(pantalla: str):
    """{motivo, en, n, de} while the CLI waits to try its request again, or None."""
    m = None
    for m in _REINTENTO.finditer('\n'.join(limpia(pantalla).splitlines()[-30:])):
        pass
    return {'motivo': m[1], 'en': int(m[2]), 'n': int(m[3]), 'de': int(m[4])} if m else None


# ─── The question on screen ──────────────────────────────────────────────────

def firma(pregunta) -> str:
    """Short id of a question on screen: two questions that differ in anything a person reads differ here. So does the
    same menu with its cursor elsewhere: without numbers, the key of an option is counted from it."""
    p = pregunta or {}
    opciones = [f"{o.get('tecla') or ''} {o.get('texto') or ''}" for o in p.get('opciones') or []]
    partes = [p.get('pregunta') or '', (p.get('contexto') or '') if opciones else ''] + opciones
    return hashlib.sha1('\x1f'.join(partes).encode('utf-8', 'replace')).hexdigest()[:12]
