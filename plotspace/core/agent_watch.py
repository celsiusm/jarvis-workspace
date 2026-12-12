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
TTL_CAPTURA_PROPIA = 0.9    # < INTERVALO_S SIEMPRE: la máquina de estados compara
                            # pane contra pane ENTRE ticks — un cache ≥ tick le
                            # devolvería el mismo texto tick por medio y el conteo
                            # de cambios consecutivos no llegaría nunca al umbral.
                            # Este poller es el CAPTURADOR fresco del sistema; los
                            # de 2s (agent_live/dev_detect) reusan su captura
                            # vía el TTL default más largo de pane_capture.
POLLS_PARA_TRABAJANDO = 4   # ≥4 polls seguidos con cambios = trabajando (~4s);
                            # filtra comandos manuales y tipeo breve. Las CLIs
                            # reales redibujan su spinner cada ~1s: nunca fallan.
POLLS_PARA_QUIETO = 4       # 4 polls sin cambios = quieto (~4s) → el sonido de
                            # "terminé" sale 4-5s después del último output
                            # (antes era 6-9s con polls de 3s y umbral 2)
SUPRESION_S = 10            # keyword TASK_* hace <10s → no duplicar sonido
GRACIA_ARRANQUE_S = 60      # terminal joven (<60s para el poller) → no emitir:
                            # el boot de las CLIs es multifase (banner → quieto
                            # → ráfaga final) y dispara falsos "terminé"
CONFIRMACION_FIN_S = 4      # Tras la quietud (evaluar), el "terminé" NO suena al
                            # toque: se confirma que el pane sigue IGUAL estos
                            # segundos. Un turno que termina y el agente RETOMA
                            # poco después (típico: commitea una parte y sigue) NO
                            # es "terminó de verdad" — si el pane vuelve a cambiar
                            # dentro de la ventana, el fin se CANCELA (no suena).
                            # 'agente_espera' (prompt a la vista) sigue inmediato.

_ANSI_RE = re.compile(r'\x1b\[[0-9;]*[mGKHFJA-Z]')

# Prompts interactivos de las CLIs (Claude Code, Codex, Gemini, y/n genérico).
# Se evalúan solo sobre la COLA del pane (últimas _LINEAS_COLA líneas con
# contenido): una pregunta vieja que quedó arriba ya fue respondida.
_LINEAS_COLA = 12
_PATRONES_PREGUNTA = [
    re.compile(r'do you want', re.I),
    re.compile(r'\[y/n\]', re.I),
    re.compile(r'\(y/n\)', re.I),
    re.compile(r'^\W*1[.)]\s+\S', re.M),      # menú numerado (❯ 1. Yes / 1) Sí)
    re.compile(r'esc to cancel', re.I),
    re.compile(r'press enter', re.I),
    re.compile(r'(continue|proceed|continuar)\?', re.I),
    re.compile(r'\ballow\b.*\?', re.I),
]
