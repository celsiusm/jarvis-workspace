# plotspace/routers/live.py
# The swarm's API, for the CLI hooks and `jv` (the state lives in core/agent_live):
#   POST /api/swarm/op    (PostToolUse) — provenance real de cada edición
#   POST /api/swarm/check (PreToolUse)  — guarda ANTES de escribir
# Doctrina de las dos: NUNCA tirar error y NUNCA frenar de más. Un 500 acá
# ensucia el pane de todos los agentes, y una guarda con falso positivo los
# bloquea a todos — por eso `check` falla ABIERTO ante cualquier duda.

import asyncio
import time
from typing import Optional

from fastapi import APIRouter
from pydantic import BaseModel

from plotspace.core import agent_live, provenance
from plotspace.core.database import get_db

router = APIRouter(prefix="/api", tags=["live"])


# ─── API del enjambre (la consume el hook del CLI) ────────────────────────────

# Ventana en la que una escritura ajena hace sospechosa una sobrescritura total.
VENTANA_SOBRESCRITURA_S = 900     # 15 min


class MensajeSwarm(BaseModel):
    terminal_id: int
    para: str
    msg: str
    espera: bool = False       # `jv ask`: el que pregunta queda bloqueado esperando


@router.post("/swarm/msg")
async def swarm_msg(body: MensajeSwarm):
    """Mandar un mensaje a otro agente, con acuse REAL de resolución.

    Antes, un destinatario ambiguo ("@Claude Code" con dos vivos) o una
    terminal muerta hacían que el mensaje se descartara con un print en el
    stdout del server: 16 de 112 mensajes (14%) murieron así, sin que el que
    escribió se enterara nunca. Ahora se contesta al instante y con
    sugerencias."""
    from plotspace.core import swarm_cli
    return await swarm_cli.enviar(body.terminal_id, body.para, body.msg,
                                  espera=body.espera)


@router.get("/swarm/inbox/{terminal_id}")
def swarm_inbox(terminal_id: int, marcar: bool = True, de: str = None):
    """SOLO mis mensajes no leídos (y los marca leídos). El reemplazo de releer
    los 46 KB del MAILBOX.md, que no tiene cursor por agente. `de` filtra por
    remitente y marca SOLO esos — es lo que usa el poll de `jv ask` para no
    consumir mensajes de terceros durante la espera."""
    from plotspace.core import swarm_cli
    return swarm_cli.inbox(terminal_id, marcar=marcar, de=de)


@router.get("/swarm/presentes/{terminal_id}")
def swarm_presentes(terminal_id: int):
    """Who else is working in this agent's project (the git guard asks before refusing)."""
    from plotspace.core import swarm_cli
    return swarm_cli.presentes(terminal_id)


@router.get("/swarm/estado/{terminal_id}")
def swarm_estado(terminal_id: int):
    """Qué necesito saber AHORA: qué toqué yo, qué tocan los otros, qué me
    llegó. Bajo demanda, en vez de 30K tokens de protocolo en cada sesión."""
    from plotspace.core import swarm_cli
    return swarm_cli.estado(terminal_id)


@router.get("/swarm/fragmentos/{terminal_id}")
def swarm_fragmentos(terminal_id: int):
    """Qué texto escribió CADA agente en los archivos que tocó este agente.

    Lo consume `scripts/commit_propio.py` para stagear por HUNK en vez de por
    archivo: en este árbol compartido `git add <archivo>` arrastra el trabajo
    sin commitear del otro que vive en el mismo archivo. Con esto el filtro se
    hace con datos (quién escribió qué) y no con heurísticas de número de línea
    — que ya se llevaron puesta una función ajena."""
    row = agent_live._row_terminal(terminal_id)
    if not row:
        return {'mios': {}, 'ajenos': {}, 'archivos': []}
    pid = row['pid']
    mios, ajenos = {}, {}
    mis_paths = {e['path'] for e in provenance.ediciones(pid=pid, tid=terminal_id)}
    for e in provenance.ediciones(pid=pid):
        if e['path'] not in mis_paths:
            continue                       # solo los archivos que YO toqué
        destino = mios if e['tid'] == terminal_id else ajenos
        frags = destino.setdefault(e['path'], [])
        for t in (e['despues'], e['antes']):
            if t and t not in frags:
                frags.append(t)
    return {'mios': mios, 'ajenos': ajenos, 'archivos': sorted(mis_paths)}


@router.get("/swarm/briefing/{terminal_id}")
def swarm_briefing(terminal_id: int, solo_si_cambio: bool = False,
                   sesion: Optional[str] = None):
    """Lo que este agente tiene que saber ANTES de empezar: quién más está vivo,
    qué toca cada uno, qué territorio no puede pisar, qué herencia quedó de un
    agente que se fue y cuántos mensajes tiene sin leer.

    Lo pide el hook `UserPromptSubmit` — así el contexto del enjambre deja de
    depender de que el agente se acuerde de correr `jv estado`. `sesion` (el
    session_id del CLI) deduplica: lo idéntico no se repite en la misma sesión
    (ver briefing.py). `solo_si_cambio=True` es el canal de piggyback.

    Devuelve SIEMPRE 200 con `texto` (vacío si no hay nada que decir): este
    endpoint cuelga del prompt de un agente y un error acá le arruinaría el turno."""
    from plotspace.core import briefing
    if sesion and not solo_si_cambio:
        _entro_un_prompt(terminal_id, sesion)
    return briefing.briefing_para(terminal_id, solo_si_cambio=solo_si_cambio,
                                  sesion=(sesion or '')[:80] or None)


def _entro_un_prompt(terminal_id: int, sesion: str) -> None:
    """The UserPromptSubmit hook runs when the CLI has just taken a prompt: the receipt the sender waits for, and
    the exact start of a turn. Never lets an error reach the agent's prompt."""
    try:
        from plotspace.core import agent_watch
        from plotspace.core.conversacion import envio, sala
        envio.registrar_prompt(terminal_id)
        s = sala.de(terminal_id)
        if s and (not s.ruta or sesion != s.sesion):
            s.pedir_revinculo()
        agent_watch.turno_empezo(terminal_id)
    except Exception as e:
        print(f'[swarm] prompt de la terminal {terminal_id}: {type(e).__name__}')


class HookOp(BaseModel):
    """Payload del hook. Todo opcional salvo terminal_id: el contrato del CLI
    cambia entre versiones y el endpoint tiene que sobrevivir a eso."""
    terminal_id: int
    tool_name: Optional[str] = None
    tool_input: Optional[dict] = None
    cwd: Optional[str] = None
    session_id: Optional[str] = None
    # True = el CLI que llama tiene hook de prompt (UserPromptSubmit: Claude
    # Code, qwen) → no se le pega el briefing a sus ediciones. Lo manda
    # jarvis_ops_hook; Antigravity y el plugin de opencode no.
    prompt_hook: Optional[bool] = None


def quiere_piggyback(prompt_hook, tipo_ia) -> bool:
    """¿Esta edición lleva el briefing pegado? Solo para CLIs SIN hook de
    prompt (Antigravity, opencode): los que lo tienen ya lo reciben al empezar
    cada tarea, y re-inyectarlo a mitad de tarea en cada cambio del enjambre
    era contexto pagado de más. PURA."""
    from plotspace.core.briefing import CLIS_CON_HOOK_DE_PROMPT
    if prompt_hook is True:
        return False
    return (tipo_ia or '').strip().lower() not in CLIS_CON_HOOK_DE_PROMPT


class HookFin(BaseModel):
    terminal_id: int


def _fila_terminal(tid: int):
    conn = get_db()
    try:
        c = conn.cursor()
        c.execute('SELECT id, project_id, nombre FROM terminals WHERE id = ? AND activa = 1', (tid,))
        r = c.fetchone()
        return dict(r) if r else None
    finally:
        conn.close()


@router.post("/swarm/fin")
async def swarm_fin(body: HookFin):
    """Hook `Stop` del CLI: el agente ACABA de terminar de responder.

    Es la señal exacta (el heurístico de quietud del pane tarda ~16 s): se emite
    `agente_termino` YA — el frontend suena la campanita — y se le avisa a
    agent_watch para que no repita ese mismo final. Nunca tira error (un 500 acá
    ensuciaría el pane del agente)."""
    try:
        fila = await asyncio.to_thread(_fila_terminal, body.terminal_id)
        if not fila:
            return {'ok': False}
        from plotspace.core import agent_watch
        from plotspace.core.events import broadcaster
        agent_watch.registrar_fin_hook(fila['id'])
        await broadcaster.broadcast(fila['project_id'], {
            'type': 'agente_termino',
            'terminal_id': fila['id'],
            'terminal_nombre': fila['nombre'],
        })
        return {'ok': True}
    except Exception:
        return {'ok': False}


@router.post("/swarm/op")
async def swarm_op(body: HookOp):
    """PostToolUse: el agente YA escribió. Registra la provenance real.

    Reemplaza al parseo de panes de agent_live, que quedó ciego cuando el CLI
    pasó a resúmenes colapsados sin nombre de archivo. De acá salen la
    propiedad, las alertas de conflicto y el libro que habilita el commit por
    hunk."""
    # Canario de contrato: si la herramienta era de escritura y el payload no
    # entregó lo que debería, el CLI cambió el formato. Se canta en la PRIMERA
    # edición — la vez pasada estuvimos ciegos horas sin enterarnos.
    sospecha = provenance.formato_sospechoso(body.tool_name, body.tool_input)
    if sospecha:
        provenance.contar_formato_raro(body.tool_name, sospecha)
        print(f'[swarm] ⚠ formato de payload desconocido — {sospecha}')
        try:
            from plotspace.core import logs
            logs.evento('provenance_formato_desconocido', nivel='warn',
                        terminal_id=body.terminal_id, motivo=sospecha[:300])
        except Exception:
            pass

    ops = provenance.normalizar_payload(body.tool_name, body.tool_input)
    if not ops:
        return {'ops': []}
    sobre = provenance.es_sobrescritura_total(body.tool_name, body.tool_input)
    resultados = []
    for i, o in enumerate(ops):
        try:
            r = await agent_live.registrar_op_externa(
                body.terminal_id, o['op'], o['path'],
                antes=o['antes'], despues=o['despues'],
                sobrescritura=sobre and o['op'] == 'write',
                # Publicar UNA vez por request: cada publicación reescribe
                # LIVE.md y hace broadcast, y un Edit múltiple traería N.
                publicar=(i == len(ops) - 1))
        except Exception as e:                      # nunca romper el pane
            print(f'[swarm] op de terminal {body.terminal_id} falló: {e}')
            r = {'estado': 'error'}
        resultados.append(r)

    # Ampliación automática del territorio: el agente se queda con los símbolos
    # que acaba de declarar y que no tengan dueño. Silencioso — es lo que hace
    # que la prevención no se vuelva una cárcel de permisos.
    try:
        from plotspace.core import territorio
        for r, o in zip(resultados, ops):
            if o['op'] == 'write' and r.get('pid') and r.get('path'):
                territorio.registrar_escritura(r['pid'], body.terminal_id,
                                               r.get('nombre') or '', r['path'],
                                               o['antes'], o['despues'])
    except Exception as e:
        print(f'[swarm] auto-reclamo falló: {e}')

    # Colisión por FUNCIONALIDAD: ¿esta edición borró algo que otro agente usa?
    # Se responde en el acto y el hook se lo inyecta al agente junto al
    # resultado de su propia herramienta — cero ida y vuelta por el mailbox.
    avisos = []
    pid = None
    try:
        pid = next((r.get('pid') for r in resultados if r.get('pid')), None)
        if pid is not None:
            for o in ops:
                if o['op'] != 'write':
                    continue
                perdidos = provenance.simbolos_perdidos(o['antes'], o['despues'])
                if not perdidos:
                    continue
                avisos += provenance.colisiones_por_simbolos(
                    perdidos, provenance.ediciones(pid=pid),
                    tid_propio=body.terminal_id)
        if avisos:
            provenance.contar_aviso_colision()
            await _avisar_colision(pid, body.terminal_id, avisos)
    except Exception as e:
        print(f'[swarm] chequeo de colisión falló: {e}')

    # Briefing de PIGGYBACK: los CLIs sin hook de prompt (Antigravity, opencode)
    # no tienen otro canal para enterarse del enjambre. Viaja acá, pegado al
    # resultado de su propia herramienta, y SOLO cuando el estado cambió — el
    # dedup por firma vive en briefing.py, así que no repite lo mismo en cada
    # edición. Claude Code y qwen NO (ver quiere_piggyback). Nunca puede romper
    # el registro de la op: va en su propio try.
    brief = ''
    try:
        tipo_ia = None
        if not body.prompt_hook:
            fila = await asyncio.to_thread(agent_live._row_terminal, body.terminal_id)
            tipo_ia = (fila or {}).get('tipo_ia')
        if not quiere_piggyback(body.prompt_hook, tipo_ia):
            raise _SinPiggyback
        from plotspace.core import briefing
        # A un THREAD sí o sí: armar el briefing forkea tmux (liveness) y corre
        # `git status` (herencia), y este endpoint está en el camino caliente de
        # CADA edición de CADA agente. Bloquear el loop acá se ve como cortes en
        # el eco del tipeo de todas las terminales.
        brief = (await asyncio.to_thread(
            briefing.briefing_para, body.terminal_id,
            solo_si_cambio=True)).get('texto') or ''
    except _SinPiggyback:
        pass
    except Exception as e:
        print(f'[swarm] briefing de piggyback falló: {e}')

    return {'ops': resultados, 'avisos': avisos,
            'aviso_texto': provenance.texto_aviso_colision(avisos),
            'briefing': brief}


class _SinPiggyback(Exception):
    """Este CLI tiene hook de prompt: su edición no lleva briefing."""


async def _avisar_colision(pid, tid, avisos):
    """Deja constancia de la colisión: actividad de Agents Live (LIVE.md) +
    log. El agente ya se entera por la respuesta del hook."""
    for c in avisos:
        agent_live._registrar_actividad(
            pid, f"⚠ colisión: `{c['simbolo']}` lo usa {c['nombre']} "
                 f"en {c['path']}", 'alerta')
    # Nombre del ACTOR (el que borró). Defensivo: si no se puede resolver, ''.
    try:
        nombre = (agent_live._row_terminal(tid) or {}).get('tnombre', '')
    except Exception:
        nombre = ''
    # Constancia para el panel: antes la colisión era un aviso efímero al agente
    # y una línea de log — el usuario no la veía nunca.
    try:
        provenance.registrar_colision(pid, tid, nombre,
                                      avisos[0].get('path', ''), avisos)
    except Exception:
        pass
    try:
        from plotspace.core import logs
        logs.evento('colision_funcional', nivel='warn', terminal_id=tid,
                    project_id=pid,
                    simbolos=[c['simbolo'] for c in avisos][:10])
    except Exception:
        pass


@router.post("/swarm/check")
async def swarm_check(body: HookOp):
    """PreToolUse: el agente está por escribir. Devuelve {permitir, motivo}.

    Hoy frena UNA cosa, la única que destruye trabajo en silencio: la
    SOBRESCRITURA TOTAL de un archivo que otro agente tocó recién. Editar por
    zona un archivo ajeno NO se frena — está medido que dos ediciones en zonas
    distintas conviven, y frenar eso es exactamente el ruido que hizo que el
    32% del tráfico entre agentes fuera negociación de permisos."""
    try:
        ops = provenance.normalizar_payload(body.tool_name, body.tool_input)
        escrituras = [o for o in ops if o['op'] == 'write']
        if not escrituras:
            return {'permitir': True}
        row = await asyncio.to_thread(agent_live._row_terminal, body.terminal_id)
        if not row:
            return {'permitir': True}          # falla ABIERTO: no sé quién sos
        pid, tid = row['pid'], body.terminal_id
        sobre = provenance.es_sobrescritura_total(body.tool_name, body.tool_input)

        from plotspace.core import territorio
        for o in escrituras:
            path = agent_live.relativo_al_proyecto(o['path'], row['ruta'])

            # 1. Sobrescritura total de un archivo que otro tocó recién: es la
            #    ÚNICA operación que destruye trabajo ajeno en silencio.
            if sobre:
                otro = provenance.ultimo_escritor(
                    pid, path, excluir_tid=tid, ventana_s=VENTANA_SOBRESCRITURA_S)
                if otro:
                    hace_min = max(1, int((time.time() - otro['ts']) // 60))
                    return {'permitir': False, 'dueno': otro['nombre'], 'motivo': (
                        f"This rewrites the whole `{path}`, and {otro['nombre']} edited it "
                        f"{hace_min} min ago: their change would be lost. Read it again and "
                        f"edit only your part.")}

            # 2. Territorio ajeno: borrar/renombrar un símbolo de otro, o
            #    escribir dentro de una ruta que otro reclamó explícitamente.
            v = territorio.chequear(pid, tid, path, o['antes'], o['despues'])
            if v:
                return {'permitir': False, 'motivo': v['motivo'],
                        'dueno': v['dueno'], 'patron': v.get('patron')}
        return {'permitir': True}
    except Exception as e:
        print(f'[swarm] check de terminal {body.terminal_id} falló: {e}')
        return {'permitir': True}              # ante cualquier error, dejar pasar


class ReclamoSwarm(BaseModel):
    terminal_id: int
    patrones: list = []
    soltar: bool = False


@router.post("/swarm/claim")
async def swarm_claim(body: ReclamoSwarm):
    """Reclamar territorio por NOMBRE (símbolo, archivo o carpeta).

    Nunca por número de línea: las líneas se mueven y en este repo eso ya costó
    una función borrada. Lo libre se concede al instante; lo ajeno se informa
    con su dueño, jamás se roba."""
    from plotspace.core import territorio
    row = await asyncio.to_thread(agent_live._row_terminal, body.terminal_id)
    if not row:
        return {'ok': False, 'error': 'this terminal is not open in Jarvis any more'}
    if body.soltar:
        territorio.soltar(row['pid'], body.terminal_id, body.patrones)
        return {'ok': True, 'soltados': body.patrones}
    r = territorio.reclamar(row['pid'], body.terminal_id, row['tnombre'],
                            body.patrones)
    return {'ok': True, **r}
