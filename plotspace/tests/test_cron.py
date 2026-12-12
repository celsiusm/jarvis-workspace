# plotspace/tests/test_cron.py
"""core/cron.py — el cron puro de las Rutinas: parseo, próximo disparo en la
zona de la persona (con DST), descripción en palabras y rutinas de una vez."""
import os
import sys
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest

from plotspace.core import cron as C

UTC = timezone.utc
BA = 'America/Argentina/Buenos_Aires'      # UTC-3, sin horario de verano
NY = 'America/New_York'


def u(*a):
    return datetime(*a, tzinfo=UTC)


# ─── Parseo ───────────────────────────────────────────────────────────────────

def test_parsea_campos_listas_rangos_pasos_y_nombres():
    c = C.parsear('*/15 8-10,14 1,15 jan-mar mon-fri')
    assert c.minutos == (0, 15, 30, 45)
    assert c.horas == (8, 9, 10, 14)
    assert c.dias == {1, 15} and c.meses == {1, 2, 3} and c.dsem == {1, 2, 3, 4, 5}
    assert not c.dia_libre and not c.dsem_libre
    assert C.parsear('10/20 * * * *').minutos == (10, 30, 50)
    assert C.parsear('1-10/3 * * * *').minutos == (1, 4, 7, 10)
    assert C.parsear('0 0 * * 7').dsem == {0}                 # domingo como 7
    assert C.parsear('0 0 * * fri-sun').dsem == {5, 6, 0}
    assert C.parsear('0 0 * * SAT,sun').dsem == {6, 0}


def test_apodos():
    assert C.parsear('@daily').expr == '0 0 * * *'
    assert C.parsear('@midnight').expr == '0 0 * * *'
    assert C.parsear('@hourly').expr == '0 * * * *'
    assert C.parsear('@weekly').expr == '0 0 * * 0'
    assert C.parsear('@monthly').expr == '0 0 1 * *'
    assert C.parsear('@yearly').expr == C.parsear('@annually').expr == '0 0 1 1 *'


@pytest.mark.parametrize('malo', [
    '', '* * * *', '* * * * * *', '60 * * * *', '* 24 * * *', '* * 0 * *', '* * 32 * *',
    '* * * 13 *', '* * * * 8', '*/0 * * * *', '5-1 * * * *', 'a * * * *', '1,,2 * * * *',
    '@nunca', '* * * foo *',
])
def test_crones_invalidos(malo):
    with pytest.raises(C.CronInvalido) as e:
        C.parsear(malo)
    assert e.value.es and e.value.en
    assert not C.valido(malo)


# ─── Próximo disparo ──────────────────────────────────────────────────────────

def test_siguiente_es_estrictamente_despues():
    assert C.siguiente('0 8 * * *', 'UTC', u(2026, 12, 3, 7, 59)) == u(2026, 12, 3, 8, 0)
    assert C.siguiente('0 8 * * *', 'UTC', u(2026, 12, 3, 8, 0)) == u(2026, 12, 4, 8, 0)
    assert C.siguiente('* * * * *', 'UTC', u(2026, 12, 3, 8, 0, 30)) == u(2026, 12, 3, 8, 1)
    assert C.siguiente('*/15 * * * *', 'UTC', u(2026, 12, 3, 8, 14)) == u(2026, 12, 3, 8, 15)


def test_siguiente_en_la_zona_de_la_persona():
    # 8:00 en Buenos Aires = 11:00 UTC
    assert C.siguiente('0 8 * * *', BA, u(2026, 12, 3, 10, 0)) == u(2026, 12, 3, 11, 0)
    assert C.siguiente('0 8 * * *', BA, u(2026, 12, 3, 11, 0)) == u(2026, 12, 4, 11, 0)
    # Días hábiles: el jueves 3/12/2026 a las 12:00 UTC → el viernes 4 a las 8 de BA
    assert C.siguiente('0 8 * * 1-5', BA, u(2026, 12, 3, 12, 0)) == u(2026, 12, 4, 11, 0)
    # …y el viernes después de las 8 salta al lunes 7
    assert C.siguiente('0 8 * * 1-5', BA, u(2026, 12, 4, 12, 0)) == u(2026, 12, 7, 11, 0)
    # Un despues naive se toma como UTC
    assert C.siguiente('0 8 * * *', BA, datetime(2026, 12, 3, 10, 0)) == u(2026, 12, 3, 11, 0)


def test_dia_del_mes_o_dia_de_semana_como_vixie():
    # Los dos restringidos → alcanza cualquiera: el 13 (domingo) o un viernes
    c = '0 0 13 * 5'
    t = C.siguiente(c, 'UTC', u(2026, 12, 1, 0, 0))
    assert t == u(2026, 12, 4, 0, 0)                     # viernes 4
    assert C.siguiente(c, 'UTC', u(2026, 12, 11, 1, 0)) == u(2026, 12, 13, 0, 0)   # domingo 13
    # Uno con '*' → solo cuenta el otro
    assert C.siguiente('0 0 * * 5', 'UTC', u(2026, 12, 1)) == u(2026, 12, 4)
    assert C.siguiente('0 0 13 * *', 'UTC', u(2026, 12, 1)) == u(2026, 12, 13)


@pytest.mark.parametrize('expr, minutos', [
    ('* * * * *', 1), ('*/2 * * * *', 2), ('*/5 * * * *', 5), ('0,2 * * * *', 2), ('*/15 * * * *', 15),
    ('0 * * * *', 60), ('0 */2 * * *', 120), ('0 8 * * *', 1440), ('30 8 * * 1-5', 1440), ('@hourly', 60),
    ('0,58 0,23 * * *', 2),                  # 23:58 → 0:00 del día siguiente
    ('0,59 0,23 * * 1', 59),                 # sólo lunes: de 23:59 al otro día no hay disparo
    ('59 23 * * 1,2', 1440), ('0 0 29 2 *', 1440),
])
def test_intervalo_minimo(expr, minutos):
    assert C.intervalo_minimo(expr) == minutos


def test_nunca_corre_y_bisiesto():
    assert C.siguiente('0 0 31 2 *', 'UTC', u(2026, 1, 1)) is None
    assert C.siguiente('0 0 30 2 *', 'UTC', u(2026, 1, 1)) is None
    assert C.siguiente('0 0 29 2 *', 'UTC', u(2026, 3, 1)) == u(2028, 2, 29)


def test_dst_hora_que_no_existe_se_saltea():
    # Nueva York, 8 de marzo de 2026: 2:00 → 3:00. «30 2 * * *» no existe ese día.
    t = C.siguiente('30 2 * * *', NY, u(2026, 3, 8, 5, 0))   # 0:00 local del 8
    assert t == u(2026, 3, 9, 6, 30)                          # 2:30 EDT del 9 (UTC-4)
    # Cada 30 minutos cruzando el salto: 1:30 EST → 3:00 EDT (sin 2:00 ni 2:30)
    ts = C.proximas('*/30 * * * *', NY, u(2026, 3, 8, 6, 15), 3)   # 1:15 EST
    assert ts == [u(2026, 3, 8, 6, 30), u(2026, 3, 8, 7, 0), u(2026, 3, 8, 7, 30)]
    loc = [t.astimezone(C.zona_info(NY)).strftime('%H:%M') for t in ts]
    assert loc == ['01:30', '03:00', '03:30']


def test_dst_hora_ambigua_corre_una_sola_vez():
    # Nueva York, 1 de noviembre de 2026: 2:00 EDT → 1:00 EST (la 1:30 pasa dos veces)
    primera = C.siguiente('30 1 * * *', NY, u(2026, 11, 1, 4, 0))    # 0:00 EDT
    assert primera == u(2026, 11, 1, 5, 30)                           # 1:30 EDT (fold=0)
    # Después de la primera pasada, la próxima es la del otro día (no la 1:30 EST)
    assert C.siguiente('30 1 * * *', NY, primera) == u(2026, 11, 2, 6, 30)
    # Y una hora fija antes del cambio sigue siendo diaria
    assert C.siguiente('0 9 * * *', NY, u(2026, 11, 1, 12, 0)) == u(2026, 11, 1, 14, 0)


def test_proximas_y_zonas():
    assert len(C.proximas('0 8 * * *', BA, u(2026, 12, 3), 5)) == 5
    assert C.proximas('0 0 31 2 *', 'UTC', u(2026, 1, 1), 3) == []
    assert C.zona_valida(BA) and C.zona_valida('UTC')
    assert not C.zona_valida('Marte/Olympus') and not C.zona_valida('') and not C.zona_valida(None)
    assert not C.zona_valida('../../etc/passwd')
    assert C.ciudad(BA) == 'Buenos Aires' and C.ciudad('UTC') == 'UTC'
    with pytest.raises(ValueError):
        C.siguiente('0 8 * * *', 'Nada/Nada', u(2026, 1, 1))


# ─── Una vez ──────────────────────────────────────────────────────────────────

def test_instante_una_vez():
    assert C.instante_una_vez('2026-12-24T09:00', BA) == u(2026, 12, 24, 12, 0)
    assert C.instante_una_vez('2026-12-24T09:00:00Z', BA) == u(2026, 12, 24, 9, 0)
    assert C.instante_una_vez('2026-12-24T09:00-05:00', BA) == u(2026, 12, 24, 14, 0)
    with pytest.raises(ValueError):
        C.instante_una_vez('mañana', BA)
    with pytest.raises(ValueError):
        C.instante_una_vez('', BA)


# ─── En palabras ──────────────────────────────────────────────────────────────

@pytest.mark.parametrize('expr,es,en', [
    ('* * * * *', 'Cada minuto', 'Every minute'),
    ('*/15 * * * *', 'Cada 15 minutos', 'Every 15 minutes'),
    ('0 * * * *', 'Cada hora', 'Every hour'),
    ('@hourly', 'Cada hora', 'Every hour'),
    ('5 * * * *', 'Cada hora, a los :05', 'Every hour at :05'),
    ('0 */2 * * *', 'Cada 2 horas', 'Every 2 hours'),
    ('30 */6 * * *', 'Cada 6 horas, a los :30', 'Every 6 hours at :30'),
    ('0 8 * * *', 'Cada día a las 8:00', 'Every day at 8:00'),
    ('@daily', 'Cada día a las 0:00', 'Every day at 0:00'),
    ('0 8,14 * * *', 'Cada día a las 8:00 y 14:00', 'Every day at 8:00 and 14:00'),
    ('0 8 * * 1-5', 'Días hábiles a las 8:00', 'Weekdays at 8:00'),
    ('30 10 * * 0,6', 'Fines de semana a las 10:30', 'Weekends at 10:30'),
    ('0 9 * * 5', 'Los viernes a las 9:00', 'Fridays at 9:00'),
    ('0 9 * * 0,1,3', 'Los lunes, miércoles y domingos a las 9:00', 'Mondays, Wednesdays and Sundays at 9:00'),
    ('0 7 1 * *', 'El día 1 de cada mes a las 7:00', 'On day 1 of every month at 7:00'),
    ('0 0 1 1 *', 'Cada 1 de enero a las 0:00', 'Every January 1 at 0:00'),
    ('0 8 1-7 * 1', '0 8 1-7 * 1', '0 8 1-7 * 1'),          # raro → el cron crudo
])
def test_describir(expr, es, en):
    assert C.describir(expr, 'es') == es
    assert C.describir(expr, 'en') == en


def test_describir_una_vez_y_fecha_corta():
    t = u(2026, 12, 24, 12, 0)
    assert C.describir_una_vez(t, BA, 'es') == 'Una vez: jue 24 dic, 9:00'
    assert C.describir_una_vez(t, BA, 'en') == 'Once: Thu Dec 24, 9:00'
    assert C.describir('cualquier cosa', 'es') == 'cualquier cosa'


if __name__ == '__main__':
    sys.exit(pytest.main([__file__, '-q']))
