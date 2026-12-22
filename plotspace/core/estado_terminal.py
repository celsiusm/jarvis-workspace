"""How a terminal is: the ONE source of what its header and its row say.

  'espera'      a question is on its screen (`pregunta`, `porque` = the question)
  'error'       it failed: its program died at work, TASK_ERROR/BLOCKED, no quota left
  'trabajando'  it is working
  'fin'         it finished and nobody looked yet
  ''            nothing to say

plus `cerrada`: the CLI ended and only a shell is left (not an error by itself).

core/agent_watch.py reads the screens and calls `publicar()` on every tick; GET /api/agentes
serves `de()`; every change goes out once, to every open window, as the WS event
`terminal_estado`. «Finished» is a debt with the person: it is kept in the database, so an
update in the middle doesn't lose it, and only `visto()` or more work clears it.
"""
import asyncio
import re

from plotspace.core import bandeja
from plotspace.core.database import get_db
from plotspace.core.events import broadcaster
from plotspace.core.idioma_ui import L

NADA = {'marca': '', 'porque': '', 'cerrada': False, 'pregunta': None}

_publicado: dict = {}      # tid → {'marca', 'porque', 'cerrada', 'pregunta', 'pid', 'nombre'}
_fin: set = set()          # terminals that finished and nobody looked at


def reiniciar() -> None:
    _publicado.clear()
    _fin.clear()


# ─── What the screen says (pure) ──────────────────────────────────────────────

# Programs that show text without asking anything, and shells: a «(y/n)» there is content.
_NO_PREGUNTAN = frozenset({'bash', 'sh', 'zsh', 'fish', 'dash', 'ash', 'tail', 'less', 'more', 'man', 'watch', 'top',
                           'htop', 'btop', 'journalctl', 'multitail', 'lnav', 'vim', 'vi', 'nvim', 'nano', 'emacs', 'tmux'})
# Questions without a menu, read on the last lines. Weak: they only count on a still screen
# that has no prompt box.
_PREGUNTAS_SUELTAS = (
    re.compile(r'\bdo you want\b.*\?\s*$', re.I),
    re.compile(r'\b(?:continue|proceed|continuar)\?\s*$', re.I),
    re.compile(r'\ballow\b.*\?\s*$', re.I),
    re.compile(r'(?:password|passphrase|contraseña|clave|passcode|PIN)\b[^:\n]{0,80}:\s*$', re.I),
)
_COLA_SUELTA = 3


def leer_pantalla(texto) -> dict:
    """{'pantalla': bandeja.pantalla_bloqueante, 'suelta': weak question or '', 'trabaja': the
    CLI's own «esc to interrupt», 'prompt': its prompt box is there}. Pure and not cheap
    (~1 ms): the caller keeps it while the screen doesn't change."""
    try:
        pantalla = bandeja.pantalla_bloqueante(texto)
        prompt = pantalla is None and bandeja.en_su_prompt(texto)
        lineas = [] if pantalla or prompt else [l for l in bandeja._limpiar(texto) if l][-_COLA_SUELTA:]
        suelta = next((l for l in reversed(lineas) if any(p.search(l) for p in _PREGUNTAS_SUELTAS)), '')
        return {'pantalla': pantalla, 'suelta': suelta, 'prompt': prompt,
                'trabaja': pantalla is None and bandeja.se_puede_interrumpir(texto)}
    except Exception:
        return {'pantalla': None, 'suelta': '', 'prompt': False, 'trabaja': False}


def pregunta_de(lectura: dict, ia: bool, programa, iguales: int):
    """The question to report from a reading, or None. `programa` = what runs in the foreground
    (None = unknown), `iguales` = for how many ticks the screen has been the same. Pure."""
    if not ia and (programa is None or programa in _NO_PREGUNTAN):
        return None
    p = lectura['pantalla']
    if p:
        return None if p['tipo'] == 'panel' else {k: p[k] for k in ('pregunta', 'opciones', 'yn', 'contexto')}
    if lectura['suelta'] and iguales >= 3 and not lectura['trabaja']:
        return {'pregunta': lectura['suelta'], 'opciones': [], 'yn': False, 'contexto': ''}
    return None


def derivar(*, pregunta, murio, aviso, trabajando, fin) -> tuple:
    """(mark, reason). `aviso` = what core/atencion has pending ({motivo, detalle}). Pure."""
    if pregunta:
        return 'espera', pregunta.get('pregunta') or ''
    if murio:
        return 'error', L('Su programa se cerró de golpe', 'Its program closed unexpectedly')
    motivo = (aviso or {}).get('motivo')
    if motivo in ('limite', 'bloqueado', 'error'):
        return 'error', {
            'limite': L('Se quedó sin cuota y no hay otra cuenta a la que pasar', 'It ran out of quota and there is no other account to switch to'),
        }.get(motivo) or aviso.get('detalle') or (
            L('Se trabó', 'It got stuck') if motivo == 'bloqueado' else L('Terminó con error', 'It ended with an error'))
    if trabajando:
        return 'trabajando', ''
    return ('fin', '') if fin else ('', '')


# ─── The published state ──────────────────────────────────────────────────────

def de(tid) -> dict:
    """{'marca', 'porque', 'cerrada', 'pregunta'} of a terminal, as last published."""
    p = _publicado.get(tid)
    return {k: p[k] for k in NADA} if p else dict(NADA)


def termino(tid) -> bool:
    return tid in _fin


async def publicar(tid: int, pid: int, nombre: str, *, pregunta, murio, aviso, trabajando, cerrada) -> dict:
    """Decides the mark and, if anything changed, tells every open window."""
    if pregunta or trabajando:
        await marcar_fin(tid, False)
    marca, porque = derivar(pregunta=pregunta, murio=murio, aviso=aviso, trabajando=trabajando, fin=tid in _fin)
    nuevo = {'marca': marca, 'porque': porque, 'cerrada': bool(cerrada), 'pregunta': pregunta}
    previo = _publicado.get(tid)
    _publicado[tid] = dict(nuevo, pid=pid, nombre=nombre)
    if {k: (previo or NADA)[k] for k in ('marca', 'porque', 'cerrada')} != {k: nuevo[k] for k in ('marca', 'porque', 'cerrada')}:
        await broadcaster.broadcast_global({
            'type': 'terminal_estado', 'terminal_id': tid, 'project_id': pid, 'terminal_nombre': nombre,
            'marca': marca, 'porque': porque, 'cerrada': bool(cerrada)})
    return nuevo


async def marcar_fin(tid: int, si: bool) -> None:
    if (tid in _fin) == si:
        return
    (_fin.add if si else _fin.discard)(tid)
    await asyncio.to_thread(_guardar_fin, tid, si)


async def visto(tid: int) -> bool:
    """The person looked at it: «finished» is no longer news. True if it was."""
    if tid not in _fin:
        return False
    await marcar_fin(tid, False)
    p = _publicado.get(tid)
    if p and p['marca'] == 'fin':
        p['marca'] = ''
        await broadcaster.broadcast_global({
            'type': 'terminal_estado', 'terminal_id': tid, 'project_id': p['pid'], 'terminal_nombre': p['nombre'],
            'marca': '', 'porque': '', 'cerrada': p['cerrada']})
    return True


def olvidar(tid: int) -> None:
    _publicado.pop(tid, None)
    _fin.discard(tid)


def _guardar_fin(tid: int, si: bool) -> None:
    conn = get_db()
    try:
        conn.execute('UPDATE terminals SET fin_sin_ver = ? WHERE id = ?', (int(si), tid))
        conn.commit()
    finally:
        conn.close()


def cargar() -> None:
    """At startup: what finished before the server restarted and nobody has seen."""
    conn = get_db()
    try:
        for r in conn.execute('SELECT id, project_id, nombre FROM terminals WHERE activa = 1 AND fin_sin_ver = 1'):
            _fin.add(r['id'])
            # Already told before the restart: as a change it would ring again in the browser.
            _publicado[r['id']] = dict(NADA, marca='fin', pid=r['project_id'], nombre=r['nombre'])
    finally:
        conn.close()
