"""JARVIS — cron PURO para las Rutinas de los Agentes (sin dependencias).

Lo mismo que OpenBot hace con `croner`, en stdlib (`zoneinfo`):

  · `parsear(expr)`            5 campos (minuto hora día mes día-de-semana) o un apodo
                               (@hourly, @daily, @midnight, @weekly, @monthly,
                               @yearly, @annually). Sin segundos. Acepta `*`, listas,
                               rangos, pasos (`*/15`, `1-5/2`, `10/5`), nombres de
                               meses y días (jan…dec, sun…sat) y domingo como 0 o 7.
  · `siguiente(expr, zona, despues)`  el próximo disparo ESTRICTAMENTE después de
                               `despues`, en la zona IANA de la persona (devuelve UTC).
  · `describir(expr, idioma)`  «Días hábiles a las 8:00» / "Weekdays at 8:00"; lo que
                               no reconoce vuelve como el cron crudo (como OpenBot).
  · `instante_una_vez(en, zona)`  una rutina de una sola vez: hora local → UTC.

Cambios de hora (DST), decididos en la spec:
  · una hora local que NO existe (el salto de primavera) se SALTEA;
  · una hora local ambigua (la hora repetida de otoño) corre UNA sola vez, en la
    primera pasada (fold=0).

Día del mes y día de semana: como Vixie cron — si los dos están restringidos,
alcanza con que coincida cualquiera; un campo que empieza con `*` no restringe.
"""
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

APODOS = {
    '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *',
    '@weekly': '0 0 * * 0', '@daily': '0 0 * * *', '@midnight': '0 0 * * *',
    '@hourly': '0 * * * *',
}
_MESES = {n: i + 1 for i, n in enumerate(
    ('jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'))}
_DIAS = {n: i for i, n in enumerate(('sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'))}
# Hasta dónde se busca el próximo disparo: un 29 de febrero que cae en lunes
# puede tardar 28 años; más allá de 8 años lo damos por «nunca corre».
_DIAS_BUSQUEDA = 366 * 8 + 2


class CronInvalido(ValueError):
    """Un cron que no se entiende. `es` / `en` = el motivo para la persona."""

    def __init__(self, es: str, en: str):
        super().__init__(es)
        self.es = es
        self.en = en


@dataclass(frozen=True)
class Cron:
    expr: str                    # normalizada (los apodos ya expandidos)
    original: str
    minutos: tuple
    horas: tuple
    dias: frozenset
    meses: frozenset
    dsem: frozenset              # 0 = domingo … 6 = sábado
    dia_libre: bool              # el campo día-del-mes empieza con '*'
    dsem_libre: bool


_CAMPOS = (
    # (mínimo, máximo, nombres, etiqueta es, etiqueta en)
    (0, 59, None, 'minuto', 'minute'),
    (0, 23, None, 'hora', 'hour'),
    (1, 31, None, 'día del mes', 'day of month'),
    (1, 12, _MESES, 'mes', 'month'),
    (0, 7, _DIAS, 'día de la semana', 'day of week'),
)


def _numero(txt: str, nombres, et_es, et_en) -> int:
    t = txt.strip().lower()
    if nombres and t in nombres:
        return nombres[t]
    if not t.isdigit():
        raise CronInvalido(f'«{txt}» no es un valor válido para el {et_es}.',
                           f'“{txt}” is not a valid {et_en}.')
    return int(t)


def _campo(texto: str, lo: int, hi: int, nombres, et_es: str, et_en: str) -> set:
    if not texto:
        raise CronInvalido(f'Falta el {et_es}.', f'The {et_en} is missing.')
    out = set()
    for parte in texto.split(','):
        if not parte:
            raise CronInvalido(f'Hay una coma de más en el {et_es}.', f'Extra comma in the {et_en}.')
        paso = 1
        base = parte
        if '/' in parte:
            base, p = parte.split('/', 1)
            if not p.isdigit() or int(p) < 1:
                raise CronInvalido(f'El paso «/{p}» del {et_es} tiene que ser un número mayor que 0.',
                                   f'The step “/{p}” in the {et_en} must be a number above 0.')
            paso = int(p)
        if base == '*':
            a, b = lo, hi
        elif '-' in base:
            x, y = base.split('-', 1)
            a, b = _numero(x, nombres, et_es, et_en), _numero(y, nombres, et_es, et_en)
            if hi == 7 and b == 0 and a > 0:     # «fri-sun»: el domingo como 7
                b = 7
            if a > b:
                raise CronInvalido(f'El rango «{base}» del {et_es} está al revés.',
                                   f'The range “{base}” in the {et_en} is backwards.')
        else:
            a = _numero(base, nombres, et_es, et_en)
            b = hi if '/' in parte else a
        if a < lo or b > hi:
            raise CronInvalido(f'El {et_es} va de {lo} a {hi} («{parte}» se pasa).',
                               f'The {et_en} goes from {lo} to {hi} (“{parte}” is out of range).')
        out.update(range(a, b + 1, paso))
    return out


def parsear(expr: str) -> Cron:
    original = str(expr or '').strip()
    texto = APODOS.get(original.lower(), original)
    if texto.startswith('@'):
        raise CronInvalido(f'No conozco el apodo «{original}».', f'Unknown nickname “{original}”.')
    partes = texto.split()
    if len(partes) != 5:
        raise CronInvalido('El cron tiene 5 campos: minuto hora día mes día-de-semana '
                           '(«0 8 * * 1-5» = días hábiles a las 8:00).',
                           'A cron has 5 fields: minute hour day month weekday '
                           '(“0 8 * * 1-5” = weekdays at 8:00).')
    valores = [_campo(p, *c) for p, c in zip(partes, _CAMPOS)]
    dsem = frozenset(0 if d == 7 else d for d in valores[4])
    return Cron(expr=' '.join(partes), original=original,
                minutos=tuple(sorted(valores[0])), horas=tuple(sorted(valores[1])),
                dias=frozenset(valores[2]), meses=frozenset(valores[3]), dsem=dsem,
                dia_libre=partes[2].startswith('*'), dsem_libre=partes[4].startswith('*'))


def valido(expr: str) -> bool:
    try:
        parsear(expr)
        return True
    except CronInvalido:
        return False


# ─── Zonas ────────────────────────────────────────────────────────────────────

def zona_info(zona: str) -> ZoneInfo:
    """La ZoneInfo de un nombre IANA; ValueError si no existe."""
    try:
        if not zona or not isinstance(zona, str) or len(zona) > 64:
            raise ValueError
        return ZoneInfo(zona)
    except (ZoneInfoNotFoundError, ValueError, TypeError, OSError):
        raise ValueError(f'zona horaria desconocida: {zona!r}')


def zona_valida(zona: str) -> bool:
    try:
        zona_info(zona)
        return True
    except ValueError:
        return False


def ciudad(zona: str) -> str:
    """'America/Argentina/Buenos_Aires' → 'Buenos Aires' (como el hint de OpenBot)."""
    z = str(zona or '')
    return z.rsplit('/', 1)[-1].replace('_', ' ') if z else ''


def _utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _a_utc(ingenua: datetime, z: ZoneInfo):
    """Hora local de pared → UTC. None si esa hora no existe (salto de DST).
    Una hora ambigua toma la primera pasada (fold=0)."""
    u = ingenua.replace(tzinfo=z, fold=0).astimezone(timezone.utc)
    if u.astimezone(z).replace(tzinfo=None) != ingenua:
        return None
    return u


def _dia_ok(c: Cron, d: date) -> bool:
    if d.month not in c.meses:
        return False
    dom = d.day in c.dias
    dow = (d.isoweekday() % 7) in c.dsem
    if c.dia_libre and c.dsem_libre:
        return True
    if c.dia_libre:
        return dow
    if c.dsem_libre:
        return dom
    return dom or dow


def siguiente(cron, zona: str, despues: datetime):
    """El próximo disparo (datetime UTC aware) estrictamente después de `despues`,
    o None si nunca corre (p. ej. «0 0 31 2 *»)."""
    c = cron if isinstance(cron, Cron) else parsear(cron)
    z = zona_info(zona)
    desde = _utc(despues)
    local = desde.astimezone(z).replace(tzinfo=None)
    # Holgura de unas horas para atrás: alrededor de un cambio de hora la hora
    # local de pared puede ir «para atrás»; lo que no supera a `desde` se descarta.
    piso = local - timedelta(hours=3)
    dia = piso.date()
    for _ in range(_DIAS_BUSQUEDA):
        if _dia_ok(c, dia):
            for h in c.horas:
                if datetime(dia.year, dia.month, dia.day, h, 59) < piso:
                    continue
                for m in c.minutos:
                    t = _a_utc(datetime(dia.year, dia.month, dia.day, h, m), z)
                    if t is not None and t > desde:
                        return t
        dia += timedelta(days=1)
    return None


def intervalo_minimo(cron) -> int:
    """Los minutos más cortos entre dos disparos seguidos, en hora de pared (1440 =
    como mucho una vez por día). Lo usa el tope de frecuencia de las rutinas. El
    salto de un día al siguiente (23:58 → 0:00) cuenta sólo si hay dos días
    seguidos en los que corre."""
    c = cron if isinstance(cron, Cron) else parsear(cron)
    tiempos = sorted({h * 60 + m for h in c.horas for m in c.minutos})
    if len(tiempos) < 2:
        return 24 * 60
    huecos = [b - a for a, b in zip(tiempos, tiempos[1:])]
    dia = date(2024, 1, 1)                  # dos años (uno bisiesto): cualquier combinación de días
    for _ in range(731):
        if _dia_ok(c, dia) and _dia_ok(c, dia + timedelta(days=1)):
            huecos.append(tiempos[0] + 24 * 60 - tiempos[-1])
            break
        dia += timedelta(days=1)
    return min(huecos)


def proximas(cron, zona: str, despues: datetime, n: int = 3) -> list:
    out = []
    t = despues
    for _ in range(max(0, int(n))):
        t = siguiente(cron, zona, t)
        if t is None:
            break
        out.append(t)
    return out


def instante_una_vez(en: str, zona: str) -> datetime:
    """'2026-12-24T09:00' (hora local de la persona) → datetime UTC. Si trae su
    propio offset ('…Z', '…-03:00') se respeta. ValueError si no se entiende."""
    s = str(en or '').strip()
    if not s:
        raise ValueError('falta la fecha')
    if s.endswith('Z') or s.endswith('z'):
        s = s[:-1] + '+00:00'
    dt = datetime.fromisoformat(s)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=zona_info(zona), fold=0)
    return dt.astimezone(timezone.utc)


# ─── En palabras ──────────────────────────────────────────────────────────────

_NOMBRES_DIA = {
    'es': ('domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'),
    'en': ('Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'),
}
_PLURAL_DIA = {
    'es': ('domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'),
    'en': ('Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'),
}
_NOMBRES_MES = {
    'es': ('enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
           'septiembre', 'octubre', 'noviembre', 'diciembre'),
    'en': ('January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
           'September', 'October', 'November', 'December'),
}
_CORTO_DIA = {'es': ('dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'),
              'en': ('Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat')}
_CORTO_MES = {'es': ('ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'),
              'en': ('Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec')}


def _lista(items: list, idioma: str) -> str:
    if len(items) == 1:
        return items[0]
    y = ' y ' if idioma == 'es' else ' and '
    return ', '.join(items[:-1]) + y + items[-1]


def _paso(campo: str):
    """'*/15' → 15; otra cosa → None."""
    if campo.startswith('*/') and campo[2:].isdigit() and int(campo[2:]) > 0:
        return int(campo[2:])
    return None


def _numeros(campo: str):
    """'8' / '8,14' → [8, 14]; otra cosa (rangos, pasos, *) → None."""
    partes = campo.split(',')
    if all(p.isdigit() for p in partes):
        return sorted({int(p) for p in partes})
    return None


def describir(expr: str, idioma: str = 'es') -> str:
    """El cron en palabras, como `describeCron` de OpenBot. Lo que no reconoce
    vuelve tal cual (el cron crudo)."""
    idioma = 'en' if str(idioma).lower().startswith('en') else 'es'
    es = idioma == 'es'
    try:
        c = parsear(expr)
    except CronInvalido:
        return str(expr or '')
    mi, ho, dm, me, ds = c.expr.split()
    todo_dia = dm == '*' and me == '*' and ds == '*'

    if todo_dia and ho == '*':
        if mi == '*':
            return 'Cada minuto' if es else 'Every minute'
        n = _paso(mi)
        if n:
            return (f'Cada {n} minutos' if es else f'Every {n} minutes') if n > 1 else \
                ('Cada minuto' if es else 'Every minute')
        mins = _numeros(mi)
        if mins and len(mins) == 1:
            if mins[0] == 0:
                return 'Cada hora' if es else 'Every hour'
            return f'Cada hora, a los :{mins[0]:02d}' if es else f'Every hour at :{mins[0]:02d}'
        return c.original
    mins = _numeros(mi)
    if todo_dia and mins and len(mins) == 1:
        n = _paso(ho)
        if n:
            base = ((f'Cada {n} horas' if es else f'Every {n} hours') if n > 1
                    else ('Cada hora' if es else 'Every hour'))
            if mins[0]:
                base += f', a los :{mins[0]:02d}' if es else f' at :{mins[0]:02d}'
            return base
    horas = _numeros(ho)
    if not (mins and len(mins) == 1 and horas):
        return c.original
    a_las = _lista([f'{h}:{mins[0]:02d}' for h in horas], idioma)
    if todo_dia:
        return f'Cada día a las {a_las}' if es else f'Every day at {a_las}'
    if dm == '*' and me == '*':
        dias = sorted(c.dsem)
        if dias == [1, 2, 3, 4, 5]:
            return f'Días hábiles a las {a_las}' if es else f'Weekdays at {a_las}'
        if dias == [0, 6]:
            return f'Fines de semana a las {a_las}' if es else f'Weekends at {a_las}'
        # Lunes primero (como se lee una semana), el domingo al final.
        orden = sorted(dias, key=lambda d: (d == 0, d))
        nombres = [_PLURAL_DIA[idioma][d] for d in orden]
        if es:
            return f'Los {_lista(nombres, idioma)} a las {a_las}'
        return f'{_lista(nombres, idioma)} at {a_las}'
    dias_mes = _numeros(dm)
    if ds == '*' and dias_mes and len(dias_mes) == 1:
        d = dias_mes[0]
        if me == '*':
            return (f'El día {d} de cada mes a las {a_las}' if es
                    else f'On day {d} of every month at {a_las}')
        meses = _numeros(me)
        if meses and len(meses) == 1:
            mes = _NOMBRES_MES[idioma][meses[0] - 1]
            return (f'Cada {d} de {mes} a las {a_las}' if es else f'Every {mes} {d} at {a_las}')
    return c.original


def fecha_corta(t: datetime, zona: str, idioma: str = 'es') -> str:
    """'mar 24 dic, 9:00' / 'Tue Dec 24, 9:00' en la zona de la persona."""
    idioma = 'en' if str(idioma).lower().startswith('en') else 'es'
    loc = _utc(t).astimezone(zona_info(zona))
    dia = _CORTO_DIA[idioma][loc.isoweekday() % 7]
    mes = _CORTO_MES[idioma][loc.month - 1]
    if idioma == 'es':
        return f'{dia} {loc.day} {mes}, {loc.hour}:{loc.minute:02d}'
    return f'{dia} {mes} {loc.day}, {loc.hour}:{loc.minute:02d}'


def describir_una_vez(t: datetime, zona: str, idioma: str = 'es') -> str:
    f = fecha_corta(t, zona, idioma)
    return f'Una vez: {f}' if not str(idioma).lower().startswith('en') else f'Once: {f}'
