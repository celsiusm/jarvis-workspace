"""Detección de "terminó" / "espera respuesta" de agentes, sin keywords.

Poller background (patrón dev_detect): cada 1s captura las últimas líneas del
pane tmux de cada terminal activa y corre una máquina de estados por terminal.
Una terminal recién vista arranca en 'arrancando': el churn del boot de la CLI
(banner/loading) no cuenta como trabajo — la máquina se arma recién cuando el
pane se observó estable una vez (sin esto, crear una terminal sonaba "terminé").
Cuando un agente que venía trabajando (output cambiando ≥4 polls seguidos) se
queda quieto 4 polls (~4s), clasifica el final del pane:

  - prompt interactivo visible → WS agente_espera  → sonido "necesito respuesta"
  - sin prompt                 → WS agente_termino → sonido "terminé"

Eventos WS por el broadcaster del proyecto:
  - agente_espera     {terminal_id, terminal_nombre}
  - agente_termino    {terminal_id, terminal_nombre}
  - agente_trabajando {terminal_id, terminal_nombre} — la máquina se armó
    (idle→trabajando): el frontend apaga el aura de notificación de esa card.

El sentinel (core/sentinel.py) registra acá cada cierre TASK_* vía
registrar_keyword(); si hubo uno hace <SUPRESION_S para esa terminal, el poller
no emite (ese sonido ya sonó por la vía del protocolo).
"""

import asyncio
import os
import re
import time

from plotspace.core.database import get_db
from plotspace.core.datadir import ruta_data
from plotspace.core.events import broadcaster
from plotspace.core import logs as _logs
from plotspace.core import pane_capture
from plotspace.core import cli_accounts

INTERVALO_S = 1
TTL_CAPTURA_PROPIA = 0.9
POLLS_PARA_TRABAJANDO = 4
POLLS_PARA_QUIETO = 4
SUPRESION_S = 10
GRACIA_ARRANQUE_S = 60
CONFIRMACION_FIN_S = 4

# FULL_RESTORE_IN_PROGRESS - truncated intentionally for size test only - DO NOT KEEP
