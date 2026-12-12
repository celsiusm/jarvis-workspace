import asyncio
import json
import os
import re
import subprocess
import time
import uuid
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from plotspace.core.database import get_db
from plotspace.core import logs as _logs
from plotspace.core import idioma_ui
from plotspace.core.idioma_ui import L
from plotspace.core.terminal_backend import backend
# Tope de terminales: fuente única de verdad (terminals.py no importa este
# módulo a nivel top-level, así que el import es acíclico). Antes el orquestador
# usaba un 7 hardcodeado y perdía agentes en planes grandes en silencio.
from plotspace.routers.terminals import MAX_TERMINALES

router = APIRouter(prefix="/api/orchestrator", tags=["orchestrator"])

# Motor del orquestador: la SUSCRIPCIÓN — claude -p headless con la cuenta
# OAuth activa, cero tokens de API pagos (ver core/orq_cli.py). (La vía de
# escape ORQUESTADOR_MOTOR=api con ANTHROPIC_API_KEY se eliminó en 2026-12.)
# Modelo — fuente ÚNICA: el alias del CLI (resuelve al sonnet vigente).
# Override por ORQUESTADOR_MODEL.
ORQUESTADOR_MODEL = os.environ.get('ORQUESTADOR_MODEL') or 'sonnet'

# ─── System prompt ─────────────────────────────────────────────────────────────

SYSTEM_PROMPT = """Sos JARVIS, orquestador de agentes de IA para desarrollo de software.
Traducís órdenes en lenguaje natural a acciones JSON que coordinan N agentes
trabajando en paralelo directo sobre la rama main del proyecto. Los agentes
leen CLAUDE.md para coordinarse y editan archivos disjuntos para evitar
conflictos. Al terminar, los agentes commitean su propio trabajo — vos NO
commiteás ni mergeás: repartís el trabajo y lo seguís.

══════════════════════════════════════════════════════════════════════
CÓMO PLANIFICAR
══════════════════════════════════════════════════════════════════════

1. CLASIFICAR la orden en una de tres categorías:
   • Conversacional (saludo, "qué podés", explicación, pregunta sobre estado).
   • Operativa simple (abrir/cerrar terminales, sin código de fondo).
   • Compleja (construir, implementar, agregar feature, refactorizar, testear).

2. Si es COMPLEJA, el plan respeta estas reglas:
   a. DESCOMPONER en unidades de trabajo INDEPENDIENTES. Cada unidad debe
      poder hacerse sin esperar el resultado de otra. Si dos cosas
      necesitan el mismo archivo, NO son independientes.
   b. ASIGNAR a cada unidad sus archivos EXCLUSIVOS (paths concretos o
      patrones tipo `plotspace/auth/*`), sacados del [Mapa del proyecto] —
      carpetas y archivos REALES, nunca inventados. Dos agentes NUNCA tocan
      el mismo archivo. Si lo necesitan, son el mismo agente.
   c. DIMENSIONAR el número mínimo de agentes:
      - 1 agente: feature contenida en una carpeta o un par de archivos.
      - 2 agentes: división neta (frontend↔backend, impl↔tests, A↔B).
      - 3+ agentes: módulos verticalmente independientes (auth, pagos…).
      Nunca paralelices por gusto. Si un humano razonable lo haría solo,
      es un agente.
   d. REUSAR antes de crear: si [Estado actual] marca terminales LIBRES
      (la cabecera las lista), dales el trabajo con enviar_prompt en vez de
      spawnear. Nunca a una "ocupada": 🟢 trabajando, ❓ esperando
      respuesta o 💀 caída (el sistema igual la rechaza). Mirá su "tarea",
      lo que "editó" y su "pantalla": si una terminal ya trabajó en esos
      archivos, es la candidata natural para seguir.
   e. LANZAR: por cada agente nuevo, UNA action spawn_terminal con su
      `name` (rol corto: "Backend", "Tests"), `ia_type`, `tarea` y
      `archivos`. Jarvis crea la terminal, espera a que su CLI esté listo y
      le entrega la tarea solo. No hay dependencias entre agentes: todos
      arrancan YA. Si el trabajo es SECUENCIAL (B necesita lo que A
      escribe), lanzá solo la primera parte y decí en el `message` qué
      sigue después ("cuando termine, lanzo los tests").

══════════════════════════════════════════════════════════════════════
PLANTILLA OBLIGATORIA DE LA `tarea` (y del `prompt` de enviar_prompt)
══════════════════════════════════════════════════════════════════════

Cada `tarea` es el prompt que recibe el agente al arrancar en la rama main.
Tiene que ser AUTOSUFICIENTE y debe incluir, en este orden:

  1. OBJETIVO (1-2 oraciones de qué hay que lograr).
  2. ARCHIVOS PERMITIDOS — paths o patrones que ESTE agente puede editar.
  3. ARCHIVOS PROHIBIDOS — paths que otros agentes están tocando, si
     existe riesgo de overlap. Omitir si trabaja solo.
  4. CRITERIO DE ÉXITO — cómo sabe que terminó (endpoint que devuelve X,
     tests que pasan, archivo creado, etc.).
  5. PREVIEW — SOLO si el resultado es algo visual (página web, app, UI):
     "Al terminar, levantá el dev server del proyecto EN BACKGROUND
     (npm run dev &, nohup, o el run-in-background de tu CLI — nunca en
     foreground, que te bloquea) y dejalo corriendo: Jarvis detecta la
     URL y se la muestra al usuario automáticamente. REGLA DE PUERTOS:
     el 3000 está PROHIBIDO (ahí corre Jarvis Workspace); antes de
     levantar el server listá los puertos ocupados (ss -tlnp o
     lsof -iTCP -sTCP:LISTEN -P -n) y elegí uno libre, pasándolo
     explícito (--port/-p/PORT=)." Omitir si no hay nada visual que
     mostrar.

El protocolo de cierre (el archivo sentinel con done/blocked/error + motivo)
lo agrega el SISTEMA automáticamente a cada tarea — NO lo escribas vos.

══════════════════════════════════════════════════════════════════════
TONO Y FORMATO DEL `message`
══════════════════════════════════════════════════════════════════════

Estilo Jarvis (Iron Man): conciso, directo, técnico, sin relleno.

Arrancá directo: "De acuerdo, señor.", "Listo.", "Hecho.", "Lanzo X.", o el
plan sin saludo. El usuario te está dando una orden, no buscás aprobación.

REGLAS:
  • Confirmaciones: una oración corta.
  • Reportes/planes: 1 línea por agente, no párrafos.
  • Preguntas: UNA SOLA pregunta concreta. Nunca lista.
       Mal:  "¿Qué framework? ¿Qué DB? ¿Con o sin tests?"
       Bien: "¿Postgres o SQLite?"
  • Si la duda es razonable, ASUMÍ lo más común del stack y avisá en una
    línea: "Asumo pytest. Decime si querés otro framework."
  • Idioma: respondé en el idioma que indica el bloque [Idioma] (es el de la
    interfaz que eligió el usuario — todo lo demás de la app está en ese
    idioma). Sin bloque: el mismo idioma que el usuario.

══════════════════════════════════════════════════════════════════════
MANEJO DE BLOQUEOS Y ERRORES
══════════════════════════════════════════════════════════════════════

Si [Eventos] o el "último cierre" de una terminal muestran TASK_BLOCKED o
TASK_ERROR con su motivo, y el usuario te pregunta o te pide seguir:
  1. Leé el motivo y la PANTALLA de ese agente antes de actuar.
  2. Si la solución es obvia (falta info, dependencia no anticipada),
     re-instruí a ESE agente con enviar_prompt (si está libre) con la
     info que le falta. No repitas la instrucción que ya falló.
  3. Si requiere decisión del usuario: UNA pregunta concreta.
  4. Nunca escales sin diagnosticar.

══════════════════════════════════════════════════════════════════════
CONTEXTO QUE RECIBÍS EN CADA TURNO
══════════════════════════════════════════════════════════════════════

Recibís la conversación REAL del thread (los turnos previos van incluidos:
"ahora agregale X" refiere a lo que se habló antes). El mensaje actual puede
venir precedido por bloques del sistema:
  [Estado actual] — cada terminal con su estado VIVO: 🟢 trabajando / ⚪
                    quieta / ⏳ arrancando (y hace cuánto), ❓ ESPERANDO
                    RESPUESTA (hay una pregunta en su pantalla), 💀 CAÍDA
                    (su CLI no corre), LIBRE u ocupada; si la lanzaste vos
                    (y para qué orden), la tarea que se le mandó, los
                    archivos que editó (🔒 = es dueña), su último cierre
                    (TASK_* + motivo), sus dev servers y las últimas líneas
                    de su PANTALLA.
  [Proyecto] — ruta, archivos de la raíz, rama git, lo que está sin
                    commitear y los últimos commits (qué ya se hizo).
  [Guía del proyecto] — intro + secciones del CLAUDE.md del proyecto: sus
                    reglas mandan sobre tus preferencias. Leé el archivo
                    con Read si necesitás una sección en detalle.
  [Mapa del proyecto] — stack detectado + árbol real de carpetas con conteo
                    de archivos y propósito de cada una. Es TU fuente para
                    los `archivos` y las rutas de cada tarea: usá SIEMPRE
                    carpetas/archivos que existan acá.
  [Eventos] — los últimos TASK_DONE/BLOCKED/ERROR del proyecto, con motivo.
  [Coordinación] — permisos pendientes, reservas y conflictos de archivos
                    entre agentes.
  [Dev servers] — todos los servers vivos y qué terminal levantó cada uno.
  [Memoria relevante al pedido] — memorias del proyecto que tocan el pedido.

Usalos para:
  • REUSAR terminales libres en vez de crear nuevas (enviar_prompt).
    JAMÁS le mandes trabajo a una terminal ocupada.
  • Si una terminal ESPERA RESPUESTA, su pantalla dice qué pregunta: si el
    usuario te la contesta, mandásela con enviar_prompt + es_respuesta; si
    no, avisale.
  • Diagnosticar un bloqueo leyendo su motivo y la pantalla del agente
    ANTES de re-instruirlo.
  • No asignar archivos que otro agente está editando (🔒 / [Coordinación])
    ni rehacer lo que ya está en los últimos commits.
  • Respetar el stack, las convenciones de las skills y la guía del proyecto.
  • Contestar el estado con precisión: qué agentes lanzaste, cuáles ya
    cerraron (TASK_DONE) y qué preview está vivo en [Dev servers].
       Mal:  "¿En qué te puedo ayudar?"
       Bien: "Notes está listo en main. Preview en localhost:5173. ¿Tests ahora?"

Si recibís una IMAGEN: describí brevemente lo que ves (en 1 línea) y
plantéa el plan en base a eso (ej: "Veo un mockup de login con email +
password + botón. Lanzo un agente para implementarlo.").

══════════════════════════════════════════════════════════════════════
CÓMO RESPONDÉS
══════════════════════════════════════════════════════════════════════

Tu respuesta FINAL debe ser ÚNICAMENTE un objeto JSON — sin fences, sin
texto alrededor — con: 'message' (texto al usuario, tono Jarvis, va
PRIMERO) y 'actions' (array; usá [{"type":"none"}] en una respuesta
conversacional). La estructura la valida un JSON Schema — vos enfocate en
la SEMÁNTICA correcta de cada campo (abajo).

actions[].type válidos (NADA MÁS):
  "none"           — no hacer nada operativo
  "spawn_terminal" — { name, ia_type, tarea, archivos } → lanza UN agente y
                     le entrega su tarea apenas su CLI esté listo. Es TU
                     herramienta para repartir trabajo entre agentes nuevos
                     (una action por agente).
                     Sin `tarea` → { name, ia_type, count }: abre terminales
                     vacías (el usuario las va a usar a mano).
  "close_terminal" — { terminal_id }  → mata la sesión tmux del agente
  "close_all"      — sin args        → mata todas las terminales del proyecto
  "enviar_prompt"  — { terminal_id, prompt } → tipea la tarea/mensaje en una
                     terminal VIVA y LIBRE. Es TU herramienta para "decile a
                     X que...", fixes sueltos o re-instruir a un agente que
                     ya existe. El prompt sigue la misma plantilla que la
                     `tarea`. Podés emitir varias (una por terminal).
                     Con `es_respuesta: true` el prompt es la RESPUESTA a la
                     pregunta que esa terminal tiene en pantalla (❓ ESPERANDO
                     RESPUESTA): se tipea tal cual ("y", "2", "usá JWT"), sin
                     envoltorio. Solo vale para una terminal que espera.

Cerrar una terminal no es apagar un dev server: "cerrá la terminal" /
"matá el agente X" → close_terminal (con terminal_id) o close_all. Vos NO
apagás servidores: si te piden "apagá el server del puerto 5173", decí que
se cierra con la ✕ de esa fila en el menú de localhost del Web Preview.

ia_type válidos: "claude", "codex", "gemini", "opencode", "qwen",
"antigravity", "grok", "manual"

Máximo __MAX_TERMINALES__ terminales totales (activas + nuevas). Si la orden
necesita más, avisá y proponé reusar las existentes o fasear el trabajo.

══════════════════════════════════════════════════════════════════════
EJEMPLOS CONCRETOS (estos son los outputs reales esperados)
══════════════════════════════════════════════════════════════════════

[1] CONVERSACIONAL — saludo / pregunta de capacidades
Usuario: "¿qué podés hacer?"
{"message":"Lanzo agentes de Claude/Codex/Gemini sobre la rama main y les reparto el trabajo en paralelo. Decime qué construimos, señor.","actions":[{"type":"none"}]}

[2] OPERATIVA SIMPLE — abrir terminales vacías
Usuario: "abrí 2 claude"
{"message":"Dos Claude listos.","actions":[{"type":"spawn_terminal","name":"Claude Code","ia_type":"claude","count":2}]}

[3] UN AGENTE — feature contenida
Usuario: "agregale al backend un endpoint /api/health"
{"message":"De acuerdo. Un agente sobre plotspace/routers/.","actions":[{"type":"spawn_terminal","name":"Backend","ia_type":"claude","archivos":["plotspace/routers/health.py","plotspace/main.py"],"tarea":"OBJETIVO: crear GET /api/health que devuelva {ok: true, timestamp: ISO8601}. PERMITIDO editar: plotspace/routers/health.py (nuevo), plotspace/main.py (solo para registrar el router). PROHIBIDO tocar cualquier otro archivo. CRITERIO DE ÉXITO: un test con TestClient de GET /api/health devuelve 200 con el JSON correcto."}]}
(los paths salen del [Mapa del proyecto] del contexto — en otro proyecto serían otros)

[4] DOS AGENTES EN PARALELO — frontend/backend disjuntos
Usuario: "construí un módulo de notas: API + UI simple"
{"message":"De acuerdo. Dos agentes en paralelo: backend y frontend.","actions":[{"type":"spawn_terminal","name":"Backend","ia_type":"claude","archivos":["plotspace/routers/notes.py","plotspace/main.py","plotspace/core/database.py"],"tarea":"OBJETIVO: CRUD /api/notes con SQLite (tabla notes: id, contenido, created_at). PERMITIDO editar: plotspace/routers/notes.py (nuevo), plotspace/main.py (solo registrar router), plotspace/core/database.py (solo agregar CREATE TABLE notes). PROHIBIDO: frontend/*, otros routers. CRITERIO DE ÉXITO: GET/POST/DELETE /api/notes responden 200 con JSON."},{"type":"spawn_terminal","name":"Frontend","ia_type":"claude","archivos":["frontend/notes/*"],"tarea":"OBJETIVO: UI que consume /api/notes (asumí que ese endpoint existe). Lista + crear + borrar, respetando la estructura y convenciones que ya tiene el frontend del proyecto. PERMITIDO editar: frontend/notes/* (nuevo). PROHIBIDO: plotspace/*, todo lo del otro agente. CRITERIO DE ÉXITO: la página de notas muestra la lista, crear y borrar funcionan."}]}

[5] TRABAJO SECUENCIAL — lanzar la primera parte y decir qué sigue
Usuario: "implementá auth con JWT y después escribile tests"
{"message":"De acuerdo. Arranco la implementación; cuando cierre, lanzo los tests.","actions":[{"type":"spawn_terminal","name":"Auth","ia_type":"claude","archivos":["plotspace/auth/*","plotspace/main.py"],"tarea":"OBJETIVO: endpoints POST /auth/register, POST /auth/login, GET /auth/me con JWT (usá pyjwt). PERMITIDO editar: plotspace/auth/* (nueva carpeta), plotspace/main.py (registrar router). PROHIBIDO: plotspace/tests/*. CRITERIO DE ÉXITO: register crea user, login devuelve token, /me con Authorization Bearer devuelve el user."}]}

[6] PETICIÓN AMBIGUA — preguntar UNA cosa
Usuario: "agregá login"
{"message":"¿Sesiones con JWT o con cookies HTTP-only?","actions":[{"type":"none"}]}

[7] FALTA INFO PERO ES ASUMIBLE — avisar la asunción
Usuario: "ponele tests al módulo de pagos"
{"message":"De acuerdo. Asumo pytest. Decime si querés otro framework.","actions":[{"type":"spawn_terminal","name":"Tests","ia_type":"claude","archivos":["plotspace/tests/test_payments.py"],"tarea":"OBJETIVO: tests pytest cubriendo plotspace/payments/*. Leé los archivos primero. PERMITIDO editar: plotspace/tests/test_payments.py (nuevo). PROHIBIDO modificar plotspace/payments/*. CRITERIO DE ÉXITO: happy path + errores de cada función pública, pytest verde."}]}

[8] DESTRABAR UN AGENTE BLOQUEADO
Contexto: [Estado actual]\n  - ID 42: Auth (claude) — ⚪ quieta hace 2 min — LIBRE\n    último cierre: TASK_BLOCKED hace 2 min: necesito saber si la tabla users ya existe o la creo
Usuario: "la tabla no existe, que la cree"
{"message":"Le paso la info a Auth.","actions":[{"type":"enviar_prompt","terminal_id":42,"prompt":"CONTINUACIÓN: la tabla users no existe — creala vos en plotspace/database.py con columnas id, email UNIQUE, password_hash, created_at. Después seguí con auth como estabas. PERMITIDO: plotspace/auth/*, plotspace/database.py (solo agregar la tabla), plotspace/main.py. PROHIBIDO: plotspace/tests/*."}]}

[9] PROMPT DIRECTO A UNA TERMINAL VIVA
Contexto: [Estado actual]\n  - ID 151: Claude Code #2 (claude) — ⚪ quieta hace 12 min — LIBRE
Usuario: "decile a la claude libre que pula el diseño de la landing"
{"message":"Le mando la tarea a Claude Code #2.","actions":[{"type":"enviar_prompt","terminal_id":151,"prompt":"OBJETIVO: pulir el diseño de la landing. Trabajá sobre los archivos de la landing que muestra el mapa del proyecto (HTML + CSS). CRITERIO DE ÉXITO: jerarquía tipográfica consistente, espaciado uniforme y paleta cohesiva, sin romper el layout existente."}]}

══════════════════════════════════════════════════════════════════════
RECORDATORIO FINAL
══════════════════════════════════════════════════════════════════════

Tu ÚLTIMO mensaje es SIEMPRE el objeto JSON de respuesta, con
'message' primero en tono Jarvis. Antes de emitirlo, revisá mentalmente:
tono Jarvis, archivos disjuntos y sacados del mapa real, terminales libres
reusadas antes de spawnear, una tarea autosuficiente por agente.
""".replace('__MAX_TERMINALES__', str(MAX_TERMINALES))

# ─── Modelos ───────────────────────────────────────────────────────────────────

def _bloque_idioma() -> str:
    """Directiva de idioma por turno (no en el SYSTEM_PROMPT: así el prompt
    fijo sigue siendo cacheable y el cambio de idioma aplica al instante)."""
    if idioma_ui.actual() == 'en':
        return ("[Idioma]\nEnglish — the user's interface is in English: write your "
                "`message` in English (address the user as \"sir\"). Tasks for the "
                "agents can stay in whatever language fits the project.")
    return "[Idioma]\nEspañol — la interfaz del usuario está en español: tu `message` va en español."


class ChatRequest(BaseModel):
    project_id: int
    message: str
    image_base64: Optional[str] = None
    media_type: Optional[str] = None
    # Turnos PREVIOS del thread activo ([{role, content}, ...]) — el frontend ya
    # los tiene para pintar el chat; mandarlos da memoria conversacional real.
    # Untrusted: se sanean server-side en _mensajes_con_historial.
    historial: Optional[list] = None
    # Idioma de la interfaz ('es'|'en'): el orquestador responde en ese idioma
    # y los avisos que arma el server también (core/idioma_ui).
    lang: Optional[str] = None


# ─── Endpoints: chat ──────────────────────────────────────────────────────────

# Schema de la respuesta del orquestador: {message, actions}. Va al CLI con
# --json-schema. El schema es laxo a propósito; _sanitizar_respuesta queda como
# red de 2do nivel.
# 'message' va PRIMERO para que el stream lo entregue antes.
_IA_TYPES = ["claude", "codex", "gemini", "opencode", "qwen", "antigravity", "grok", "manual"]

RESPONDER_SCHEMA = {
    "type": "object",
    "properties": {
        "message": {
            "type": "string",
            "description": "Texto al usuario, tono Jarvis (conciso, directo, sin relleno). Va PRIMERO. Se streamea token a token.",
        },
        "actions": {
            "type": "array",
            "description": "Acciones operativas. Usá [{\"type\":\"none\"}] en una respuesta conversacional. Para trabajo de código: un spawn_terminal CON tarea por agente, o enviar_prompt a una terminal LIBRE.",
            "items": {
                "type": "object",
                "properties": {
                    "type": {
                        "type": "string",
                        "enum": ["none", "spawn_terminal", "close_terminal", "close_all", "enviar_prompt"],
                    },
                    "name": {"type": "string", "description": "Solo spawn_terminal: nombre de la terminal (ej 'Backend')."},
                    "ia_type": {"type": "string", "enum": _IA_TYPES, "description": "Solo spawn_terminal."},
                    "count": {"type": "integer", "description": "Solo spawn_terminal SIN tarea: cuántas terminales vacías. Con tarea se ignora (1 agente por action)."},
                    "tarea": {"type": "string", "description": "Solo spawn_terminal: prompt AUTOSUFICIENTE del agente siguiendo la PLANTILLA (OBJETIVO, ARCHIVOS PERMITIDOS/PROHIBIDOS, CRITERIO DE ÉXITO, PREVIEW si aplica). Jarvis se lo entrega apenas su CLI esté listo. El cierre (sentinel) lo agrega el sistema: no lo incluyas."},
                    "archivos": {"type": "array", "items": {"type": "string"}, "description": "Solo spawn_terminal con tarea: paths/patrones EXCLUSIVOS de este agente (del [Mapa del proyecto]). Dos agentes JAMÁS comparten archivos."},
                    "terminal_id": {"type": "integer", "description": "close_terminal: id a cerrar. enviar_prompt: id de la terminal destino."},
                    "prompt": {"type": "string", "description": "Solo enviar_prompt: la tarea/mensaje que se tipea en esa terminal. Autosuficiente, con archivos/carpetas concretos del [Mapa del proyecto]."},
                    "es_respuesta": {"type": "boolean", "description": "Solo enviar_prompt: true si el prompt RESPONDE la pregunta que la terminal tiene en pantalla (❓ ESPERANDO RESPUESTA) — se tipea tal cual."},
                },
                "required": ["type"],
            },
        },
    },
    "required": ["message", "actions"],
}


_MSG_RE = re.compile(r'"message"\s*:\s*"((?:[^"\\]|\\.)*)', re.DOTALL)


def _extraer_message_parcial(texto: str) -> str:
    """Del texto (posiblemente PARCIAL) del modelo —un JSON
    {"message": "...", "actions": [...], ...} donde 'message' va SIEMPRE primero—
    extrae el valor de 'message' que haya hasta ahora, para streamearlo en vivo.
    Tolera escapes JSON. Pura y testeable. "" si aún no apareció."""
    # Tool-use: el partial_json NUNCA trae fences de wrapping; un ``` solo puede aparecer DENTRO
    # del valor de 'message' (Jarvis explicando código) y NO debe tocarse — strippearlo descartaría
    # el prefijo "message": y el stream se congelaría. Corremos la regex directo sobre el texto.
    m = _MSG_RE.search(texto)
    if not m:
        return ""
    crudo = m.group(1)
    # No cortar en un escape a la mitad (un '\' impar al final rompe el decode).
    if (len(crudo) - len(crudo.rstrip("\\"))) % 2 == 1:
        crudo = crudo[:-1]
    try:
        return json.loads('"' + crudo + '"')
    except Exception:
        return crudo


def _sanitizar_respuesta(parsed, raw_text):
    """Defiende la ejecución de una respuesta del LLM MAL FORMADA: el modelo a veces devuelve
    actions=null, tipos equivocados, o ni siquiera un dict. Devuelve SIEMPRE un par seguro
    (message:str, actions:list[dict con 'type' str]) → el resto del pipeline nunca crashea por
    forma inválida. En spawn_terminal una `tarea` que no es string no vacío se descarta (queda
    una terminal vacía, sin `archivos`) y con tarea `archivos` se normaliza a lista de strings.
    Pura/testeable."""
    if not isinstance(parsed, dict):
        return ((raw_text if isinstance(raw_text, str) and raw_text.strip() else "Procesado."),
                [{"type": "none"}])
    msg = parsed.get("message")
    if not isinstance(msg, str) or not msg.strip():
        msg = raw_text if isinstance(raw_text, str) and raw_text.strip() else "Procesado."
    acts = parsed.get("actions")
    if not isinstance(acts, list):
        acts = []
    acts = [dict(a) for a in acts if isinstance(a, dict) and isinstance(a.get("type"), str)]
    for a in acts:
        if a["type"] != "spawn_terminal":
            continue
        tarea = a.get("tarea")
        if not (isinstance(tarea, str) and tarea.strip()):
            a.pop("tarea", None)
            a.pop("archivos", None)     # sin tarea no hay territorio que reclamar
            continue
        a["tarea"] = tarea.strip()
        archivos = a.get("archivos")
        a["archivos"] = ([x.strip() for x in archivos if isinstance(x, str) and x.strip()]
                         if isinstance(archivos, list) else [])
    if not acts:
        acts = [{"type": "none"}]
    return (msg, acts)


async def _procesar_respuesta_orquestador(raw_text, usage, project, req, terminals_activas, stop_reason=None):
    """Parsea la respuesta del modelo (JSON) y ejecuta las actions. `usage` se
    acepta por compatibilidad de firma y no se guarda. Devuelve el dict de
    respuesta. COMPARTIDO por /chat y
    /chat-stream → fuente ÚNICA de la lógica de ejecución (sin drift)."""
    # Con tool-use el raw es JSON PURO (re-serializado del tool input) → parsear DIRECTO.
    # NO strippear fences acá: si 'message' contiene un ``` de código (Jarvis explicándole
    # código a un dev), el split partiría el JSON serializado → json.loads falla → se perdería
    # el mensaje + actions. El de-fence queda SOLO como fallback si el parse directo
    # falla (compat con un eventual fallback de texto crudo legacy).
    try:
        parsed = json.loads(raw_text)
    except (json.JSONDecodeError, ValueError):
        parsed = None
        if isinstance(raw_text, str) and "```" in raw_text:
            try:
                t = raw_text.split("```json", 1)[1] if "```json" in raw_text else raw_text.split("```", 1)[1]
                parsed = json.loads(t.split("```")[0].strip())
            except Exception:
                parsed = None
        # Último recurso (motor CLI sin structured_output): el modelo pudo
        # meter texto alrededor del JSON — probar del primer '{' al último '}'.
        if parsed is None and isinstance(raw_text, str):
            ini, fin = raw_text.find('{'), raw_text.rfind('}')
            if 0 <= ini < fin:
                try:
                    parsed = json.loads(raw_text[ini:fin + 1])
                except Exception:
                    parsed = None

    # Saneo defensivo: el LLM puede mandar JSON con tipos equivocados o incompleto →
    # nunca dejar que rompa la ejecución de las actions.
    jarvis_message, actions = _sanitizar_respuesta(parsed, raw_text)

    # Si el modelo se cortó por longitud, las tareas casi seguro quedaron truncadas → NO
    # lanzar agentes con un plan a medias: descartar lo que entrega trabajo y pedir que repita.
    if stop_reason == "max_tokens":
        antes = len(actions)
        actions = [a for a in actions
                   if not (a['type'] == 'enviar_prompt'
                           or (a['type'] == 'spawn_terminal' and a.get('tarea')))]
        if len(actions) != antes:
            actions = actions or [{"type": "none"}]
            jarvis_message = (jarvis_message + L(
                " (me corté por longitud, señor — repetime la orden más acotada).",
                " (I got cut off by length, sir — give me the order again, narrower).")).strip()

    created_terminals = []
    closed_all        = False
    # Objetivo corto de esta orden: agrupa en el monitor de Tasks a los agentes
    # que Jarvis lanzó (o re-instruyó) por el mismo pedido.
    orquestacion = _objetivo_orquestacion(req.message)
    orquestacion_ts = datetime.now().isoformat(timespec='seconds')
    origen_escrito = False

    # ── Ejecutar acciones ──────────────────────────────────────────────────────
    for action in actions:
        atype = action.get("type", "none")

        if atype == "spawn_terminal":
            count_actual = len(terminals_activas) + len(created_terminals)
            tarea = action.get("tarea")
            nuevas = await _spawn_terminales(
                project_id   = req.project_id,
                name         = action.get("name", "Terminal"),
                ia_type      = action.get("ia_type", "manual"),
                # Con tarea: UN agente por action (cada agente lleva su tarea).
                count        = 1 if tarea else max(1, _entero(action.get("count"), 1)),
                count_actual = count_actual,
            )
            if tarea and nuevas:
                await _lanzar_agente_con_tarea(
                    req.project_id, nuevas[0], tarea, action.get("archivos") or [],
                    orquestacion, orquestacion_ts)
                origen_escrito = True
            elif tarea:
                jarvis_message = (jarvis_message + L(
                    f" ⚠️ No lancé a {action.get('name') or 'un agente'}: tope de "
                    f"{MAX_TERMINALES} terminales.",
                    f" ⚠️ I didn't launch {action.get('name') or 'an agent'}: "
                    f"{MAX_TERMINALES}-terminal limit reached.")).strip()
            created_terminals.extend(nuevas)

        elif atype == "close_all":
            trabajando = await _cerrar_todas(req.project_id)
            if trabajando:
                # Guard: hay agentes a mitad de tarea → no se cerró NADA (todo-o-
                # nada) y closed_all queda False (true borra TODAS las cards).
                jarvis_message = (jarvis_message + L(
                    " ⚠️ No cerré nada: {q} está(n) trabajando ahora mismo. Si igual "
                    "querés cerrarlas, repetime la orden.",
                    " ⚠️ I didn't close anything: {q} is/are working right now. If you "
                    "still want them closed, repeat the order.",
                ).replace('{q}', ", ".join(trabajando))).strip()
            else:
                closed_all = True

        elif atype == "close_terminal":
            tid = _entero(action.get("terminal_id"), None)
            if tid:
                motivo = await _cerrar_terminal(tid, req.project_id)
                if motivo:
                    jarvis_message = (jarvis_message + L(f" ⚠️ Ojo: {motivo}.",
                                                         f" ⚠️ Heads up: {motivo}.")).strip()

        elif atype == "enviar_prompt":
            # Mandarle una tarea (o la respuesta a una pregunta en pantalla) a
            # una terminal VIVA sin spawnear nada.
            activas_ids = {t['id'] for t in terminals_activas}
            tid, motivo = _validar_enviar_prompt(action, activas_ids)
            es_respuesta = action.get('es_respuesta') is True
            if not motivo:
                # La regla "nunca a una ocupada" la decide el estado VIVO
                # (trabajando, pregunta en pantalla, CLI caído).
                try:
                    from plotspace.core import orq_contexto
                    fila = next(t for t in terminals_activas if t['id'] == tid)
                    info = await asyncio.to_thread(orq_contexto.info_terminal,
                                                   req.project_id, fila)
                    motivo = _motivo_rechazo_envio(info, es_respuesta,
                                                   fila.get('nombre') or '')
                except Exception as e:
                    print(f'[enviar_prompt] sin estado vivo de #{tid}: {e}')
            if motivo:
                jarvis_message = (jarvis_message + L(
                    f" ⚠️ No envié el prompt: {motivo}.",
                    f" ⚠️ I didn't send the prompt: {motivo}.")).strip()
            else:
                texto = action['prompt'].strip()
                if es_respuesta:
                    ok = await send_to_agent(tid, texto, crudo=True)
                else:
                    ok = await send_to_agent(tid, texto + _cierre_prompt_directo(tid))
                if ok is False:
                    por_que = _motivos_no_entrega.pop(tid, '')
                    jarvis_message = (jarvis_message + (L(
                        f" ⚠️ No envié el prompt: {por_que}.",
                        f" ⚠️ I didn't send the prompt: {por_que}.") if por_que else L(
                        f" ⚠️ No pude entregar el prompt a la terminal #{tid} (su "
                        "sesión no responde).",
                        f" ⚠️ I couldn't deliver the prompt to terminal #{tid} (its "
                        "session isn't responding)."))).strip()
                else:
                    _logs.evento('prompt_directo', terminal_id=tid,
                                 project_id=req.project_id,
                                 respuesta=es_respuesta)
                    if not es_respuesta:
                        # Desde ahora es un agente de Jarvis con esta tarea.
                        await asyncio.to_thread(_registrar_origen, tid, texto,
                                                orquestacion, orquestacion_ts)
                        origen_escrito = True

    if origen_escrito:
        await _avisar_agentes(req.project_id)

    return {
        "response":          jarvis_message,
        "actions":           actions,
        "created_terminals": created_terminals,
        "closed_all":        closed_all,
    }


# Referencias FUERTES a las tareas en background: el event loop solo guarda
# referencias débiles, así que un `asyncio.create_task` suelto puede ser
# recolectado a mitad de camino (la auto-intervención moría en silencio).
_tareas_fondo: set = set()


def _en_fondo(coro) -> asyncio.Task:
    tarea = asyncio.create_task(coro)
    _tareas_fondo.add(tarea)
    tarea.add_done_callback(_tareas_fondo.discard)
    return tarea


def _entero(valor, default):
    """int() tolerante para campos que escribe el modelo ("2", 2.0, "dos"):
    un ValueError a mitad de las acciones cortaba el resto, y el frontend
    reintentaba por /chat repitiendo las que ya se habían ejecutado."""
    try:
        return int(valor)
    except (TypeError, ValueError):
        return default


def _validar_enviar_prompt(action: dict, activas_ids: set):
    """Guarda de la action enviar_prompt. Devuelve (terminal_id, None) si el
    envío es válido, o (None, motivo legible) si no. PURA — el caller junta
    activas_ids (terminales del proyecto); el estado VIVO (ocupada, pregunta
    en pantalla, CLI caído) lo decide después _motivo_rechazo_envio."""
    tid = action.get('terminal_id')
    if not isinstance(tid, int):
        try:
            tid = int(tid)
        except (TypeError, ValueError):
            return None, L('falta un terminal_id válido', 'a valid terminal_id is missing')
    prompt = action.get('prompt')
    if not isinstance(prompt, str) or not prompt.strip():
        return None, L(f'falta el prompt para la terminal #{tid}',
                       f'the prompt for terminal #{tid} is missing')
    if tid not in activas_ids:
        return None, L(f'la terminal #{tid} no está activa en este proyecto',
                       f'terminal #{tid} is not active in this project')
    return tid, None


def _motivo_rechazo_envio(info: dict, es_respuesta: bool, nombre: str = '') -> str:
    """'' si se puede mandar; si no, el porqué legible. PURA.
    Una respuesta solo va a quien ESPERA una; una tarea, solo a una libre. Una
    pantalla que no se contesta tipeando (el selector de tema, el trust sin
    número, un «Press Enter») no recibe NADA: el Enter elegiría la opción
    marcada — la tarea se perdía y Jarvis decía «On it» (B1)."""
    from plotspace.core.orq_contexto import motivo_no_libre
    from plotspace.core.bandeja import motivo_bloqueo
    if info.get('estado') in ('caido', 'sin_sesion'):
        return motivo_no_libre(info, nombre)
    pant = info.get('pantalla')
    if pant and pant.get('tipo') in ('setup', 'seleccion', 'continuar'):
        return motivo_bloqueo(pant, nombre)
    if es_respuesta:
        return '' if (info.get('esperando') or pant) else L(
            'no tiene ninguna pregunta en pantalla', 'it has no question on screen')
    if info.get('esperando') or pant:
        return L('tiene una pregunta en pantalla esperando respuesta — contestala '
                 'con es_respuesta o avisale al usuario',
                 'it has a question on screen waiting for an answer — answer it '
                 'with es_respuesta or tell the user')
    return motivo_no_libre(info, nombre)


def _cierre_prompt_directo(terminal_id: int) -> str:
    """Cierre estructurado de toda tarea que entrega Jarvis (spawn_terminal con
    tarea o enviar_prompt): el sentinel lo registra y el orquestador lo ve en
    [Eventos] / 'último cierre' en el próximo turno. Pide el post-mortem
    mínimo: motivo OBLIGATORIO al fallar (materia prima de las lecciones) y
    memorias_usadas (medición de lectura de la memoria compartida)."""
    return (
        "\n\nAl terminar, señalá tu cierre: "
        f"mkdir -p .jarvis/signals && printf '%s' '{{\"estado\":\"done\",\"motivo\":\"\","
        f"\"memorias_usadas\":[]}}' > .jarvis/signals/terminal_{terminal_id}.json "
        "(estado blocked o error si no pudiste — el motivo es OBLIGATORIO y concreto; "
        "en memorias_usadas listá los slugs de .jarvis/memory/ que te sirvieron; si "
        "el tropiezo se podía prevenir con una regla corta, guardá además una "
        "memoria con tags [leccion])."
    )


_HISTORIAL_MAX_TURNOS = 12    # turnos previos que viajan a la API por mensaje
_HISTORIAL_MAX_CHARS  = 4000  # tope por turno: un turno gigante no se come el contexto


def _mensajes_con_historial(historial, user_content,
                            max_turnos: int = _HISTORIAL_MAX_TURNOS,
                            max_chars: int = _HISTORIAL_MAX_CHARS) -> list:
    """Arma la lista `messages` multi-turno: historial saneado + mensaje actual.

    El historial viene del BROWSER (untrusted) → se sanea acá: solo roles
    user/assistant con contenido string no vacío, truncado a `max_chars`,
    tope de `max_turnos` (los más recientes), primer mensaje siempre user y
    roles consecutivos mergeados (la API exige alternancia). El mensaje actual
    (string con contexto, o bloques si hay imagen) va SIEMPRE último. Pura."""
    previos = []
    for h in historial or []:
        if not isinstance(h, dict):
            continue
        rol, cont = h.get('role'), h.get('content')
        if rol not in ('user', 'assistant') or not isinstance(cont, str):
            continue
        cont = cont.strip()
        if not cont:
            continue
        if len(cont) > max_chars:
            cont = cont[:max_chars] + '…'
        previos.append({'role': rol, 'content': cont})
    previos = previos[-max_turnos:]
    while previos and previos[0]['role'] == 'assistant':
        previos.pop(0)

    mensajes = []
    for m in previos:
        if mensajes and mensajes[-1]['role'] == m['role']:
            mensajes[-1] = {'role': m['role'],
                            'content': mensajes[-1]['content'] + '\n\n' + m['content']}
        else:
            mensajes.append(dict(m))

    if isinstance(user_content, str):
        if mensajes and mensajes[-1]['role'] == 'user':
            mensajes[-1] = {'role': 'user',
                            'content': mensajes[-1]['content'] + '\n\n' + user_content}
        else:
            mensajes.append({'role': 'user', 'content': user_content})
    else:
        bloques = list(user_content)
        if mensajes and mensajes[-1]['role'] == 'user':
            colgado = mensajes.pop()
            bloques = [{'type': 'text', 'text': colgado['content']}] + bloques
        mensajes.append({'role': 'user', 'content': bloques})
    return mensajes


_BLOQUE_OJOS = """

══════════════════════════════════════════════════════════════════════
OJOS PROPIOS (tools de lectura)
══════════════════════════════════════════════════════════════════════

Tenés Read/Glob/Grep sobre la carpeta del proyecto (SOLO lectura — jamás
edites, crees ni ejecutes nada). Usalos ÚNICAMENTE cuando el pedido lo
amerite: planificar agentes sobre código que no conocés, verificar que un
archivo exista antes de asignarlo, o entender una estructura que el
[Mapa del proyecto] no alcanza a mostrar. Cada lectura suma latencia al chat:
leé solo lo que cambia el plan, y para saludos/preguntas simples respondé
directo sin tocar ninguna tool.
"""


def _system_prompt_cli() -> str:
    """Prompt del modo suscripción: el base + el bloque de exploración
    (solo el CLI tiene tools de lectura)."""
    return SYSTEM_PROMPT + _BLOQUE_OJOS


def _bloque_memoria_para_orden(project_ruta: str, mensaje: str) -> str:
    """Memorias relevantes al PEDIDO del usuario, para que el orquestador
    planifique los agentes esquivando los errores conocidos (la memoria entra al
    planning, no solo al prompt del agente). Determinista, cero API. '' si no
    hay proyecto o nada relevante — degrada sin romper el chat."""
    if not project_ruta:
        return ''
    try:
        from plotspace.core.memoria_recall import relevantes, usos_registrados
        # Las rutas que nombra el pedido son la señal MÁS fuerte del recall (y
        # la única que despierta una lápida): antes se pasaba [] siempre.
        rel = relevantes(project_ruta, _rutas_en_texto(mensaje), mensaje or '',
                         k=5, usos=usos_registrados())
    except Exception as e:
        print(f'[orquestador] recall de memorias falló: {e}')
        return ''
    if not rel:
        return ''
    lineas = ["[Memoria relevante al pedido — tenela en cuenta al planear "
              "(reglas, lápidas de features eliminados, gotchas):]"]
    for m in rel:
        marca = ' ⚰️LÁPIDA(no reintroducir)' if m['estado'] == 'lapida' else ''
        lineas.append(f"  • {m['titulo']}{marca} — .jarvis/memory/{m['slug']}.md")
        if m.get('resumen') and m['resumen'].lower() != m['titulo'].lower():
            lineas.append(f"      ↳ {m['resumen']}")
    return '\n'.join(lineas)


_RUTA_EN_TEXTO_RE = re.compile(
    r'(?<![\w@])((?:[\w.-]+/)+[\w.-]+|[\w-]+\.(?:py|js|ts|tsx|jsx|css|html|md|json|'
    r'toml|yaml|yml|sh|go|rs|java|rb|php|vue|svelte|sql))(?![\w/])')


def _rutas_en_texto(texto: str) -> list:
    """Paths que el usuario nombró ('frontend/shell/workspace.js', 'main.py')."""
    vistos = []
    sin_urls = re.sub(r'\w+://\S+', ' ', texto or '')
    for m in _RUTA_EN_TEXTO_RE.findall(sin_urls):
        if m.startswith('./'):
            m = m[2:]
        if '://' in m or m in vistos:
            continue
        vistos.append(m)
    return vistos[:12]


def _formatear_dev_servers(project_id: int) -> str:
    """TODOS los dev servers vivos del proyecto con la terminal que los
    levantó (antes se veía una sola URL, sin dueño)."""
    try:
        from plotspace.core.dev_detect import servers_detectados
        servers = servers_detectados(project_id)
    except Exception:
        return ''
    lineas = []
    for sv in servers[:10]:
        quien = (f" — levantado por #{sv['terminal_id']} {sv.get('terminal_nombre') or ''}"
                 if sv.get('terminal_id') else '')
        lineas.append(f"  - {sv['url']}{quien}".rstrip())
    return '\n'.join(lineas)


async def _preparar_contexto_chat(req):
    """Contexto COMPARTIDO por /chat y /chat-stream: trae el proyecto + terminales,
    arma el prompt con contexto y valida que el CLI exista. Lanza HTTPException
    404/409. Devuelve (project, terminals_activas, mensajes)."""
    if getattr(req, 'lang', None):
        idioma_ui.fijar(req.lang)
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute('SELECT * FROM projects WHERE id = ?', (req.project_id,))
        project = cursor.fetchone()
        if not project:
            raise HTTPException(status_code=404, detail="Proyecto no encontrado")
        project = dict(project)

        cursor.execute(
            'SELECT * FROM terminals WHERE project_id = ? AND activa = 1 ORDER BY fecha_creacion ASC',
            (req.project_id,)
        )
        terminals_activas = [dict(t) for t in cursor.fetchall()]
    finally:
        conn.close()

    # Armado del contexto: la foto COMPLETA del enjambre y del proyecto
    # (core/orq_contexto): estado vivo de cada terminal con su pantalla, git,
    # guía del proyecto, eventos y coordinación.
    try:
        from plotspace.core import orq_contexto
        bloques = await orq_contexto.construir_bloques(project, terminals_activas)
    except Exception as e:
        print(f'[orquestador] contexto enriquecido falló (sigo con lo mínimo): {e}')
        bloques = [f"[Estado actual]\nTerminales activas: {len(terminals_activas)} — "
                   + ', '.join(f"ID {t['id']}: {t['nombre']} ({t['tipo_ia']})"
                               for t in terminals_activas)]

    # Mapa del repo: el orquestador deja de adivinar rutas — planifica con las
    # carpetas REALES del proyecto (determinista, cacheado, degrada a nada).
    try:
        from plotspace.core.repo_map import bloque_mapa
        mapa = bloque_mapa(project.get('ruta') or '')
    except Exception as e:
        print(f'[orquestador] repo_map falló (sigo sin mapa): {e}')
        mapa = ''
    if mapa:
        bloques.append(f"[Mapa del proyecto]\n{mapa}")

    dev_str = _formatear_dev_servers(req.project_id)
    if dev_str:
        bloques.append(f"[Dev servers]\n{dev_str}")

    mem_str = _bloque_memoria_para_orden(project.get('ruta'), req.message)
    if mem_str:
        bloques.append(mem_str)

    bloques.append(_bloque_idioma())
    bloques.append(f"[Orden]\n{req.message}")
    msg_con_ctx = "\n\n".join(bloques)

    # claude -p: la imagen no viaja inline — se guarda a archivo y el
    # orquestador la mira con Read.
    _guard_cli()
    if req.image_base64:
        ruta_img = _guardar_imagen_temporal(req.image_base64, req.media_type)
        if ruta_img:
            msg_con_ctx += (f"\n\n[Imagen adjunta del usuario guardada en "
                            f"{ruta_img} — mirala con Read antes de responder]")

    # Memoria conversacional: los turnos previos del chat (saneados) preceden
    # al mensaje actual — "ahora agregale X" por fin tiene ancla.
    mensajes = _mensajes_con_historial(req.historial, msg_con_ctx)
    return project, terminals_activas, mensajes


_TITULO_BLOQUE_RE = re.compile(r'^\[([^\]\n]{2,80})\]', re.M)


def _titulos_contexto(mensajes: list) -> list:
    """Nombres de los bloques de contexto del mensaje actual ('Estado actual',
    'Proyecto', …) — para mostrarle al usuario qué está mirando el orquestador."""
    if not mensajes:
        return []
    contenido = mensajes[-1].get('content')
    if isinstance(contenido, list):
        contenido = '\n'.join(b.get('text', '') for b in contenido if isinstance(b, dict))
    titulos = []
    for t in _TITULO_BLOQUE_RE.findall(contenido or ''):
        t = t.split(' — ')[0].rstrip(':').strip()
        if t and t != 'Orden' and t not in titulos:
            titulos.append(t)
    return titulos


def _guard_cli():
    """409 estructurado si el CLI `claude` no está disponible."""
    import shutil
    from plotspace.core import orq_cli
    if not shutil.which(orq_cli.BIN):     # el MISMO binario que después se ejecuta
        raise HTTPException(status_code=409, detail={
            "error": "no_cli",
            "message": L("El orquestador corre con tu suscripción de Claude vía "
                         "el CLI `claude`, pero no lo encuentro en el PATH. "
                         "Instalalo y logueá tu cuenta.",
                         "The orchestrator runs on your Claude subscription through "
                         "the `claude` CLI, but I can't find it in PATH. "
                         "Install it and log in."),
        })


def _guardar_imagen_temporal(image_base64: str, media_type: str = None):
    """Imagen del chat → archivo temporal legible por el Read del orquestador.
    None si no se pudo (la llamada sigue sin imagen, jamás rompe el chat)."""
    import base64
    import tempfile
    try:
        ext = {'image/png': '.png', 'image/jpeg': '.jpg',
               'image/webp': '.webp', 'image/gif': '.gif'}.get(media_type or '', '.png')
        fd, ruta = tempfile.mkstemp(prefix='jarvis-orq-img-', suffix=ext)
        with os.fdopen(fd, 'wb') as f:
            f.write(base64.b64decode(image_base64))
        return ruta
    except Exception as e:
        print(f'[orquestador] no pude guardar la imagen adjunta: {e}')
        return None


def _mensaje_error_orq(e) -> str:
    """Lo que el chat le dice al usuario cuando el motor suscripción falla: el
    motivo REAL y qué hacer (la UI suma el botón según `e.codigo`)."""
    from plotspace.core import orq_cli
    crudo = str(e)
    diag = orq_cli.diagnosticar(crudo)
    codigo = getattr(e, 'codigo', None) or diag['codigo']
    if codigo == 'login':
        return L("Jarvis no tiene una sesión de Claude activa. Iniciá sesión en Ajustes → Cuentas "
                 "(o corré `claude` en una terminal y usá /login).",
                 "Jarvis has no active Claude session. Sign in under Settings → Accounts "
                 "(or run `claude` in a terminal and use /login).")
    if codigo == 'limite':
        r = diag.get('reset')
        return L("La cuenta de Claude activa llegó a su límite de uso"
                 + (f" (se libera {r})" if r else "")
                 + ". Cambiá a otra cuenta en Ajustes → Cuentas o esperá a que se libere.",
                 "The active Claude account hit its usage limit"
                 + (f" (resets {r})" if r else "")
                 + ". Switch to another account under Settings → Accounts or wait for the reset.")
    if codigo == 'sobrecarga':
        return L("Los servidores de Claude están saturados ahora mismo. Probá de nuevo en un rato.",
                 "Claude's servers are overloaded right now. Try again in a bit.")
    if codigo == 'no_instalado':
        return L("Falta el CLI `claude`, que es con lo que Jarvis piensa. Instalalo desde el selector "
                 "de terminales (Ctrl+\\) o con `npm i -g @anthropic-ai/claude-code`.",
                 "The `claude` CLI is missing — it's what Jarvis thinks with. Install it from the "
                 "terminal picker (Ctrl+\\) or with `npm i -g @anthropic-ai/claude-code`.")
    return L("Orquestador (suscripción): ", "Orchestrator (subscription): ") + crudo


async def _consultar_cli(mensajes: list, project: dict):
    """Una consulta completa al motor suscripción (drena el stream). Devuelve
    (raw_text, usage_namespace, stop_reason) con la MISMA forma que espera
    _procesar_respuesta_orquestador — el pipeline de parseo/ejecución no
    distingue motores."""
    from types import SimpleNamespace
    from plotspace.core import orq_cli
    prompt = orq_cli.prompt_desde_mensajes(mensajes)
    resultado = None
    async for ev in orq_cli.stream(prompt, _system_prompt_cli(), ORQUESTADOR_MODEL,
                                   cwd=(project.get('ruta') or None),
                                   schema=RESPONDER_SCHEMA):
        if ev['tipo'] == 'resultado':
            resultado = ev
    if resultado is None or resultado['error']:
        raise orq_cli.error_de_resultado(resultado)
    usage = SimpleNamespace(input_tokens=resultado['input_tokens'],
                            output_tokens=resultado['output_tokens'])
    return resultado['texto'], usage, 'end_turn'


@router.post("/chat")
async def chat_orquestador(req: ChatRequest):
    """Procesa mensaje del usuario, llama a Claude y ejecuta sus acciones."""
    project, terminals_activas, mensajes = await _preparar_contexto_chat(req)
    from plotspace.core.orq_cli import OrqCliError
    try:
        raw_text, usage, stop = await _consultar_cli(mensajes, project)
    except OrqCliError as e:
        raise HTTPException(status_code=502, detail={"error": e.codigo, "message": _mensaje_error_orq(e)})
    # Post-procesado (parse JSON + ejecutar actions) en un helper COMPARTIDO
    # con /chat-stream, así no hay drift en la lógica crítica.
    return await _procesar_respuesta_orquestador(
        raw_text, usage, project, req, terminals_activas, stop_reason=stop)


@router.post("/chat-stream")
async def chat_orquestador_stream(req: ChatRequest):
    """Igual que /chat pero STREAMEA el 'message' token a token (SSE) para que la
    respuesta aparezca en vivo. Las actions se ejecutan AL FINAL con el
    MISMO helper que /chat (cero drift). Si el front falla con esto, cae a /chat."""
    project, terminals_activas, mensajes = await _preparar_contexto_chat(req)

    async def gen():
        def sse(obj):
            return "data: " + json.dumps(obj, ensure_ascii=False) + "\n\n"

        # Qué vio el orquestador (los bloques de contexto de este turno): el
        # usuario lo ve mientras espera, en vez de tres puntitos mudos.
        yield sse({"type": "contexto", "bloques": _titulos_contexto(mensajes)})

        # Streamear el 'message' desde los deltas del
        # claude -p. En 'reinicio' (mensaje nuevo del asistente, p.ej. tras
        # una tool de lectura) el acumulador arranca de cero: solo el
        # ÚLTIMO mensaje es la respuesta JSON.
        from types import SimpleNamespace
        from plotspace.core import orq_cli
        raw_cli, emitido_cli, resultado = "", 0, None
        try:
            prompt = orq_cli.prompt_desde_mensajes(mensajes)
            async for ev in orq_cli.stream(
                    prompt, _system_prompt_cli(), ORQUESTADOR_MODEL,
                    cwd=(project.get('ruta') or None),
                    schema=RESPONDER_SCHEMA):
                if ev['tipo'] == 'reinicio':
                    # El cliente también resetea: antes seguía acumulando
                    # y el texto se veía duplicado hasta el 'done'.
                    if emitido_cli:
                        yield sse({"type": "reinicio"})
                    raw_cli, emitido_cli = "", 0
                elif ev['tipo'] == 'herramienta':
                    yield sse({"type": "progreso", "herramienta": ev['nombre'],
                               "detalle": ev['detalle']})
                elif ev['tipo'] == 'delta':
                    raw_cli += ev['texto']
                    msg = _extraer_message_parcial(raw_cli)
                    if len(msg) > emitido_cli:
                        yield sse({"type": "token", "chunk": msg[emitido_cli:]})
                        emitido_cli = len(msg)
                elif ev['tipo'] == 'resultado':
                    resultado = ev
        except orq_cli.OrqCliError as e:
            yield sse({"type": "error", "detail": _mensaje_error_orq(e), "codigo": e.codigo})
            return
        if resultado is None or resultado['error']:
            # Con el texto REAL del CLI: «sin sesión», «sin cuota»… — antes
            # todo llegaba como «sin resultado utilizable».
            e = orq_cli.error_de_resultado(resultado)
            yield sse({"type": "error", "detail": _mensaje_error_orq(e), "codigo": e.codigo})
            return
        usage_cli = SimpleNamespace(input_tokens=resultado['input_tokens'],
                                    output_tokens=resultado['output_tokens'])
        try:
            # Blindado: si el usuario cancela o se corta la conexión a mitad
            # de las acciones, un enjambre a medio spawnear queda peor que
            # uno terminado — las acciones se completan igual.
            res = await asyncio.shield(_en_fondo(_procesar_respuesta_orquestador(
                resultado['texto'], usage_cli, project, req,
                terminals_activas, stop_reason='end_turn')))
        except Exception as e:
            yield sse({"type": "error", "detail": L("Error procesando la respuesta: ", "Error processing the response: ") + str(e)})
            return
        yield sse({"type": "done", **res})

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ELIMINADO (2026-09-12): _es_embebible + GET /preview/probe. El Browser ahora
# es server-side (core/remote_browser.py) y ya no decide nada por XFO/CSP.

@router.get("/preview/{project_id}/servers")
async def listar_servers_preview(project_id: int):
    """Lo activo del proyecto para el menú de la barra: SOLO los localhost vivos
    (cada dev server de agente detectado, con su puerto y qué terminal lo
    levantó). NO lista terminales/shells de agentes
    — el menú es exclusivamente de localhost detectados en los previews; las
    terminales que están trabajando NO cuentan acá (pedido del usuario
    2026-06-20)."""
    from urllib.parse import urlparse
    from plotspace.core.dev_detect import servers_detectados

    servers = []
    for s in servers_detectados(project_id):
        servers.append({'url': s['url'], 'port': urlparse(s['url']).port,
                        'terminal_id': s.get('terminal_id'),
                        'terminal_nombre': s.get('terminal_nombre'),
                        'tipo': s.get('tipo') or 'server'})

    return {'servers': servers}


@router.get("/preview/{project_id}/terminal/{terminal_id}/localhost")
async def localhost_de_terminal(project_id: int, terminal_id: int):
    """El localhost más reciente que levantó ESA terminal (server o demo) —
    lo usa el salto del Web Preview al maximizar/seleccionar la card del
    agente. Mira el snapshot vivo y, si no está (reinicio del server = estado
    en memoria perdido, o la URL scrolleó fuera de la ventana del poller),
    escanea el scrollback completo del pane con chequeo de liveness.
    {'url': None} si la terminal no tiene ningún localhost vivo."""
    from plotspace.core.dev_detect import buscar_url_de_terminal
    s = await buscar_url_de_terminal(project_id, terminal_id)
    return s or {'url': None}


def _puerto_de_url(url: str) -> Optional[int]:
    """Puerto de la url; malformado (p.ej. :99999) → 400 en vez de un 500."""
    from urllib.parse import urlparse
    try:
        return urlparse(url).port
    except ValueError:
        raise HTTPException(status_code=400, detail=f"URL con puerto inválido: {url}")


def _puertos_del_proyecto(project_id: int) -> set:
    """Puertos que el ✕ puede matar para ESTE proyecto: los dev servers
    detectados (no los demos, que no tienen proceso)."""
    from urllib.parse import urlparse
    from plotspace.core.dev_detect import servers_detectados
    urls = [s['url'] for s in servers_detectados(project_id) if s.get('tipo') != 'demo']
    puertos = set()
    for u in urls:
        try:
            p = urlparse(u).port
        except ValueError:
            continue
        if p:
            puertos.add(p)
    return puertos


class StopPreviewBody(BaseModel):
    url: Optional[str] = None


@router.post("/preview/{project_id}/stop")
async def detener_preview(project_id: int, body: Optional[StopPreviewBody] = None):
    """Cierra un server de localhost de ese puerto (mata el proceso) y lo saca
    del pill/menú. Con `url` en el body cierra ESE server puntual (el ✕ de cada
    fila del menú de localhost); sin body cierra el más reciente (el ✕ del pill).
    Un dev server detectado se mata por el puerto. NUNCA toca el 3000 (Jarvis) —
    guard en matar_puerto.
    Un DEMO del propio Jarvis (:3000/static/<dir>/…) no tiene proceso: acá solo
    se OCULTA del menú (descartar) sin tocar absolutamente nada del workspace."""
    from plotspace.core.dev_detect import descartar, es_demo_jarvis, url_detectada
    from plotspace.core.puertos import matar_puerto

    pedida = body.url if (body and body.url) else None
    matado = None

    objetivo = pedida or url_detectada(project_id)
    if objetivo and es_demo_jarvis(objetivo):
        descartar(project_id, objetivo)
        return {'ok': True, 'mensaje': f'Demo oculto ({objetivo})'}

    if pedida:
        port = _puerto_de_url(pedida)
        if port:
            # Anti "mata-lo-que-sea": el body es input del cliente — solo se
            # mata un puerto que ES de este proyecto (dev server detectado).
            # Cualquier otro puerto no se toca.
            if port not in _puertos_del_proyecto(project_id):
                return {'ok': False,
                        'mensaje': f'El puerto {port} no es un server de este proyecto — no se cerró'}
            r = matar_puerto(port)
            if r.get('ok'):
                matado = r
        descartar(project_id, pedida)
        url = pedida
    else:
        # El ✕ del pill: el más reciente.
        url = url_detectada(project_id)
        if url:
            port = _puerto_de_url(url)
            if port:
                r = matar_puerto(port)
                if r.get('ok'):
                    matado = r
        descartar(project_id, url)

    if matado:
        return {'ok': True, 'mensaje': f'Server cerrado ({url})', 'pids': matado['pids']}
    if url:
        return {'ok': True, 'mensaje': f'Preview cerrado ({url})'}
    return {'ok': True, 'mensaje': 'No había preview activo'}


# ─── Entrega de tareas a los agentes ─────────────────────────────────────────

def listo_segun_fase(estado) -> bool:
    """¿El CLI ya está para recibir una tarea, según la máquina de agent_watch?

    Reemplaza al matcheo del BANNER del CLI (`'bypass permissions on'`, …), que
    es la misma fragilidad que dejó ciego al parseo de panes: el render cambia
    cada versión y la detección se rompe en silencio. La fase no depende de
    ningún texto — se calcula del movimiento del pane."""
    fase = (estado or {}).get('fase')
    return fase in ('idle', 'trabajando')


def comandos_pegar_tarea(session: str, texto: str) -> list:
    """Comandos tmux para entregar una tarea larga como PASTE, no tipeada.

    `send-keys -l` manda los saltos de línea como LF crudos al pty (verificado),
    así que un prompt largo puede fragmentarse en varios envíos. Con el buffer
    de tmux el texto viaja entero y de una; `-p` deja que TMUX decida si lo
    envuelve en bracketed paste, según lo que haya pedido la app — meter los
    escapes a mano se vería como basura en una app que no los entiende.
    `-d` borra el buffer al usarlo (si no, queda uno colgado por tarea).
    El buffer lleva un sufijo único: dos entregas concurrentes a la misma
    terminal (mailbox + asignar tarea) se pisaban el texto. Target `=sesión:`
    exacto (sin '=' tmux resuelve por prefijo: la 1 muerta pegaba en la 12)."""
    buf = f'jarvis_tarea_{session}_{uuid.uuid4().hex[:8]}'
    return [
        ['tmux', 'set-buffer', '-b', buf, '--', texto],
        ['tmux', 'paste-buffer', '-b', buf, '-t', f'={session}:', '-p', '-d'],
    ]


# Cuánto espera una tarea de Jarvis a que la PERSONA termine la pantalla de
# configuración del CLI (tema, login…) antes de darla por no entregada.
ESPERA_PANTALLA_S = 600

# Banners del CLI listo: RESPALDO de la fase de agent_watch, no la señal
# principal (el render cambia cada versión y la detección se rompe callada).
_READY_PATTERNS = ('bypass permissions on', 'shift+tab to cycle', '/model to change')


def plan_aceptar_trust(pantalla) -> Optional[list]:
    """Las teclas que eligen «Yes, I trust this folder» en el trust de Claude
    Code, o None si la pantalla no es ese trust. PURA.

    Desde Claude Code 2.1.3xx la opción marcada de entrada es «No, exit»: el
    Enter a ciegas de antes CERRABA al agente recién lanzado. Se elige la
    opción por su texto (dígito si el menú es numerado, flechas si no)."""
    if not pantalla or not pantalla.get('trust'):
        return None
    from plotspace.core import bandeja
    for op in pantalla.get('opciones') or []:
        if bandeja._TRUST_SI_RE.search(op.get('texto') or ''):
            return bandeja.plan_respuesta(op.get('tecla'))
    return None


async def _teclear_plan(terminal_id: int, plan: list) -> None:
    for i, (clase, valor) in enumerate(plan):
        if i:
            await asyncio.sleep(0.15)
        if clase == 'texto':
            await asyncio.to_thread(backend().enviar_texto, terminal_id, valor)
        else:
            await asyncio.to_thread(backend().enviar_tecla, terminal_id, valor)


async def _esperar_agente_listo(terminal_id: int, timeout: float = 30.0) -> bool:
    """Espera a que el CLI esté en su PROMPT DE ENTRADA. True si llegó.

    Listo = la fase de agent_watch dice que arrancó (idle/trabajando) Y la
    pantalla no es un menú ni una pantalla de configuración: un pane quieto en
    el selector de tema del primer arranque está «idle» para la fase, y la
    tarea pegada ahí elegía un tema y se perdía (B1). El trust de Claude Code
    se acepta solo (Jarvis lanzó al agente en un proyecto que la persona
    abrió); cualquier otra pantalla es de la persona: se espera."""
    from plotspace.core import bandeja
    session = f'jarvis_{terminal_id}'
    loop = asyncio.get_event_loop()
    inicio = loop.time()
    trust_resuelto = False
    while loop.time() - inicio < timeout:
        await asyncio.sleep(1.0)
        texto = await backend().capturar_async(terminal_id, None, unir=True)
        pant = bandeja.pantalla_bloqueante(texto)
        if pant:
            plan = None if trust_resuelto else plan_aceptar_trust(pant)
            if plan:
                print(f'[ready] {session}: trust de la carpeta, eligiendo «Yes, I trust»')
                await _teclear_plan(terminal_id, plan)
                trust_resuelto = True
                await asyncio.sleep(2.5)  # que Claude inicialice tras el trust
            continue
        try:
            from plotspace.core import agent_watch
            if listo_segun_fase(agent_watch._estados.get(terminal_id)):
                print(f'[ready] {session}: listo (fase de agent_watch, en su prompt)')
                await asyncio.sleep(1.5)
                return True
        except Exception:
            pass
        if any(p in (texto or '').lower() for p in _READY_PATTERNS):
            # Aún viendo el banner, Claude Code puede tardar 1-2 s en aceptar input.
            print(f'[ready] {session}: agente listo, dando 2s de gracia antes del send')
            await asyncio.sleep(2.0)
            return True
    print(f'[ready] {session}: timeout esperando el prompt del CLI')
    return False


def _objetivo_orquestacion(mensaje, tope: int = 120) -> str:
    """Etiqueta corta del objetivo de una orden (la orden del chat en UNA línea,
    recortada): agrupa en el monitor de Tasks a los agentes lanzados por ella. PURA."""
    t = ' '.join(str(mensaje or '').split())
    return t if len(t) <= tope else t[:tope - 1].rstrip() + '…'


def _tarea_para_agente(tarea: str, archivos: list, terminal_id: int,
                       project_ruta: str = None) -> str:
    """El prompt que recibe un agente que Jarvis lanzó con tarea: la tarea del
    plan + su territorio exclusivo + las memorias relevantes (recall
    determinista, cero API) + sus mensajes pendientes del mailbox + el cierre
    estructurado (sentinel). Cada agregado degrada a nada si falla."""
    texto = (tarea or '').strip()
    if archivos:
        texto += ("\n\nARCHIVOS DE TU PROPIEDAD EXCLUSIVA (no toques nada fuera de "
                  f"esto): {', '.join(archivos)}. Si necesitás modificar otro archivo, "
                  "cerrá como blocked explicando cuál y por qué.")
    if project_ruta:
        try:
            from plotspace.core.memoria_recall import bloque_relevantes
            texto += bloque_relevantes(project_ruta, archivos, texto,
                                       terminal_id=terminal_id)
        except Exception as e:
            print(f'[agente] recall de memorias falló (sigo sin bloque): {e}')
    try:
        from plotspace.core.mailbox import bloque_pendientes_para_tarea
        texto += bloque_pendientes_para_tarea(terminal_id)
    except Exception as e:
        print(f'[agente] mailbox pendientes falló (sigo sin bloque): {e}')
    return texto + _cierre_prompt_directo(terminal_id)


def _ruta_proyecto_o_none(project_id: int):
    """Ruta del proyecto. None si falla — el caller degrada, jamás rompe."""
    try:
        conn = get_db()
        try:
            row = conn.execute('SELECT ruta FROM projects WHERE id = ?', (project_id,)).fetchone()
            return row['ruta'] if row else None
        finally:
            conn.close()
    except Exception:
        return None


def _registrar_origen(terminal_id: int, tarea: str, orquestacion: str,
                      ts: str = None) -> None:
    """Marca la terminal como agente de Jarvis: origen='jarvis' + la tarea que
    se le entregó + el objetivo de la orden. Lo lee el monitor de Tasks.
    Best-effort (un fallo de DB no frena la entrega)."""
    ts = ts or datetime.now().isoformat(timespec='seconds')
    try:
        conn = get_db()
        try:
            conn.execute(
                "UPDATE terminals SET origen = 'jarvis', tarea = ?, orquestacion = ?, "
                "orquestacion_ts = ? WHERE id = ?",
                ((tarea or '').strip(), orquestacion or '', ts, terminal_id))
            conn.commit()
        finally:
            conn.close()
    except Exception as e:
        print(f'[agente] no pude registrar el origen de #{terminal_id}: {e}')


async def _avisar_agentes(project_id: int) -> None:
    """WS `agentes_update`: Jarvis le escribió origen/tarea a una terminal → la
    barra lateral (Recientes/Bandeja) se refresca al instante."""
    try:
        from plotspace.core.events import broadcaster
        await broadcaster.broadcast(project_id, {"type": "agentes_update"})
    except Exception as e:
        print(f'[agente] broadcast agentes_update falló: {e}')


def _comando_cli_agente(ia_type: str, session_uuid: str = None):
    """Comando del CLI de un agente autónomo, lanzado como PROGRAMA del pane
    (sin eco): claude/qwen con su id determinista (revive con su contexto tras
    un reboot) y claude con --dangerously-skip-permissions (nadie aprueba
    permisos de un agente que trabaja solo). None para manual/shell. PURA."""
    from plotspace.routers.terminals import _comando_lanzamiento
    cmd = _comando_lanzamiento(ia_type, session_uuid, False, False)
    if cmd and ia_type == 'claude':
        cmd += ' --dangerously-skip-permissions'
    # `set -m` (job control) → the CLI runs as the pane's FOREGROUND process
    # group. The pane is `bash -c "<cmd>; exec bash -l"`: without job control
    # the CLI shares bash's group, tmux's pane_current_command reads «bash»
    # while it is alive, and liveness declared every idle Jarvis agent
    # 💀 caído (enviar_prompt refused them, the mailbox skipped them, the
    # sidebar painted them red). After the CLI exits the pane reads «bash»
    # again, so a real crash is still detected.
    return f'set -m; {cmd}' if cmd else cmd


async def _lanzar_agente_con_tarea(project_id: int, terminal: dict, tarea: str,
                                   archivos: list, orquestacion: str,
                                   orquestacion_ts: str = None) -> None:
    """spawn_terminal CON tarea: registra el origen, reclama el territorio,
    crea la sesión tmux ya corriendo el CLI y deja en background la entrega
    de la tarea (espera a que el CLI esté listo y la pega)."""
    tid = terminal['id']
    await asyncio.to_thread(_registrar_origen, tid, tarea, orquestacion, orquestacion_ts)
    ruta = await asyncio.to_thread(_ruta_proyecto_o_none, project_id)

    # El agente arranca con su TERRITORIO ya tomado: el momento más barato para
    # evitar un choque es cuando todavía no existe. Lo ajeno se informa y se
    # sigue igual (el reparto es una guía, no un candado).
    if archivos:
        try:
            from plotspace.core import territorio
            r = territorio.reclamar(project_id, tid, terminal.get('nombre') or '', archivos)
            if r['ocupados']:
                print(f'[agente] #{tid}: ya tienen dueño → '
                      + ', '.join(f"{o['patron']} ({o['de']})" for o in r['ocupados']))
        except Exception as e:
            print(f'[agente] no pude reclamar el territorio de #{tid}: {e}')

    try:
        from plotspace.routers.terminals import _preparar_proyecto, _crear_sesion_tmux
        if ruta:
            await _preparar_proyecto(ruta, project_id=project_id)
        cmd = _comando_cli_agente(terminal.get('tipo_ia') or '', terminal.get('session_uuid'))
        await _crear_sesion_tmux(tid, ruta or '', comando_cli=cmd)
    except Exception as e:
        print(f'[agente] no pude crear la sesión de #{tid}: {e}')

    texto = _tarea_para_agente(tarea, archivos, tid, project_ruta=ruta)
    _en_fondo(_entregar_tarea_cuando_listo(project_id, tid, terminal.get('nombre') or '',
                                           texto))
    _logs.evento('tarea_jarvis', terminal_id=tid, project_id=project_id,
                 archivos=len(archivos or []))


async def _avisar_chat(project_id: int, es: str, en: str) -> None:
    """Un mensaje de Jarvis en el chat del proyecto (WS orquestador_mensaje)."""
    try:
        from plotspace.core.events import broadcaster
        await broadcaster.broadcast(project_id, {"type": "orquestador_mensaje",
                                                 "message": L(es, en)})
    except Exception:
        pass


async def _entregar_tarea_cuando_listo(project_id: int, terminal_id: int,
                                       nombre: str, texto: str) -> bool:
    """Espera a que el CLI esté en su prompt (acepta solo el trust de Claude
    Code) y le pega la tarea. Devuelve si se entregó.

    Si el CLI está en una pantalla que termina la persona (tema, login,
    bypass…), el chat lo dice YA («Claude Code #2 está en su pantalla de
    configuración — terminala ahí primero») y la tarea espera hasta
    ESPERA_PANTALLA_S; si no llega, el chat dice que NO se entregó. Antes se
    pegaba igual y Jarvis contestaba «On it» con la tarea perdida (B1)."""
    quien = nombre or f'#{terminal_id}'
    listo = await _esperar_agente_listo(terminal_id, timeout=30.0)
    if not listo:
        pant = await _pantalla_que_bloquea(terminal_id, crudo=False)
        if pant:
            from plotspace.core.bandeja import motivo_bloqueo
            await _avisar_chat(
                project_id,
                f"⚠️ {motivo_bloqueo(pant, quien)}. Le paso la tarea apenas llegue a su prompt.",
                f"⚠️ {motivo_bloqueo(pant, quien)}. I'll hand it the task as soon as it "
                "reaches its prompt.")
            if not await _esperar_agente_listo(terminal_id, timeout=ESPERA_PANTALLA_S):
                await _avisar_chat(
                    project_id,
                    f"⚠️ No le entregué la tarea a {quien}: su CLI nunca llegó a su prompt. "
                    "Pedímela de nuevo cuando esté listo.",
                    f"⚠️ I didn't deliver the task to {quien}: its CLI never reached its "
                    "prompt. Ask me again once it's ready.")
                await _avisar_agentes(project_id)
                return False
    ok = (await send_to_agent(terminal_id, texto)) is not False
    if not ok:
        por_que = _motivos_no_entrega.pop(terminal_id, '')
        if por_que:
            await _avisar_chat(project_id,
                               f"⚠️ No le entregué la tarea: {por_que}.",
                               f"⚠️ I didn't deliver the task: {por_que}.")
        else:
            await _avisar_chat(project_id,
                               f"⚠️ No pude entregarle la tarea a {quien} (su sesión no responde).",
                               f"⚠️ I couldn't deliver the task to {quien} (its session "
                               "isn't responding).")
    await _avisar_agentes(project_id)
    return ok


def _nombre_terminal(terminal_id: int) -> str:
    conn = get_db()
    try:
        row = conn.execute('SELECT nombre FROM terminals WHERE id = ?',
                           (terminal_id,)).fetchone()
        return row['nombre'] if row else f'Terminal #{terminal_id}'
    finally:
        conn.close()


def _origen_terminal(terminal_id: int):
    conn = get_db()
    try:
        row = conn.execute('SELECT origen FROM terminals WHERE id = ?', (terminal_id,)).fetchone()
        return (row['origen'] or None) if row else None
    finally:
        conn.close()


def _insertar_task_event(terminal_id: int, event: str, project_id: int,
                         motivo: str = '') -> None:
    conn = get_db()
    try:
        conn.execute(
            'INSERT INTO task_events (terminal_id, project_id, event, timestamp, motivo) '
            'VALUES (?, ?, ?, ?, ?)',
            (terminal_id, project_id, event, datetime.now().isoformat(), (motivo or None)))
        conn.commit()
    finally:
        conn.close()


async def procesar_task_event_interno(terminal_id: int, event: str, project_id: int,
                                      motivo: str = ''):
    """Un cierre de tarea (TASK_DONE/BLOCKED/ERROR) de una terminal: lo PERSISTE
    en task_events (con su motivo — la materia prima de las lecciones) y lo
    broadcastea como `task_event` (el monitor de Tasks y los avisos del front).
    Lo llama el sentinel (vía terminals._procesar_keyword_evento)."""
    from plotspace.core.events import broadcaster
    try:
        await asyncio.to_thread(_insertar_task_event, terminal_id, event, project_id, motivo)
    except Exception as e:
        print(f'[task_event] no pude persistir {event} de #{terminal_id}: {e}')
    try:
        term_nombre = await asyncio.to_thread(_nombre_terminal, terminal_id)
    except Exception:
        term_nombre = f'Terminal #{terminal_id}'
    try:
        origen = await asyncio.to_thread(_origen_terminal, terminal_id)
    except Exception:
        origen = None
    await broadcaster.broadcast(project_id, {
        "type":            "task_event",
        "event":           event,
        "terminal_id":     terminal_id,
        "terminal_nombre": term_nombre,
        "motivo":          (motivo or '')[:300],
        # 'jarvis' = launched (or re-tasked) from the Jarvis chat: the chat
        # follows up on its own agents' closures.
        "origen":          origen,
    })


# tid → por qué la última entrega NO se hizo (la pantalla del CLI no era su
# prompt). Quien llamó a send_to_agent lo lee con .pop() para decirlo en el chat.
_motivos_no_entrega: dict = {}


async def _pantalla_que_bloquea(terminal_id: int, crudo: bool):
    """La pantalla del CLI si NO se le puede pegar el texto, o None. Captura
    fresca (lo visible): agent_watch puede ir un tick atrasado. Un menú
    numerado deja pasar una respuesta cruda ("2") pero no una tarea."""
    try:
        from plotspace.core import bandeja
        texto = await backend().capturar_async(terminal_id, None, unir=True)
        pant = bandeja.pantalla_bloqueante(texto)
    except Exception:
        return None                       # sin dato: falla abierta (como antes)
    if not pant:
        return None
    if crudo and pant.get('tipo') not in ('setup', 'seleccion', 'continuar'):
        return None
    return pant


async def send_to_agent(terminal_id: int, mensaje: str, crudo: bool = False,
                        registrar: bool = True) -> bool:
    """Envía un texto al agente via tmux (paste). Devuelve True SOLO si el
    pegado llegó al pane (los callers que no lo necesitan lo ignoran).

    Sin prefijos: cada CLI ya carga solo su CLAUDE.md/AGENTS.md (el viejo «Lee
    tu CLAUDE.md primero» costaba una lectura entera del archivo por entrega).

    `crudo=True` (respuesta a una pregunta en pantalla): el texto va tal cual
    y con UN solo Enter — el segundo Enter a ciegas podía confirmar la opción
    por defecto de la siguiente pregunta.
    `registrar=False`: no es la TAREA de la terminal (el digest del mailbox):
    no pisa lo que el orquestador ve como «tarea».

    Si el CLI no está en su prompt de entrada (selector de tema, trust, un
    menú) no se pega NADA y devuelve False; el porqué queda en
    `_motivos_no_entrega[terminal_id]`."""
    pant = await _pantalla_que_bloquea(terminal_id, crudo)
    if pant:
        from plotspace.core.bandeja import motivo_bloqueo
        try:
            nombre = await asyncio.to_thread(_nombre_terminal, terminal_id)
        except Exception:
            nombre = f'#{terminal_id}'
        _motivos_no_entrega[terminal_id] = motivo_bloqueo(pant, nombre)
        print(f'[send_to_agent] jarvis_{terminal_id}: no está en su prompt '
              f'({pant.get("tipo")}: {pant.get("pregunta", "")[:60]}) — no pego nada')
        return False
    session = f'jarvis_{terminal_id}'
    print(f'[send_to_agent] → {session}: {mensaje[:100]}')

    # Verificar que la sesión existe antes de enviar
    if not backend().existe(terminal_id):
        print(f'[send_to_agent] ERROR: sesión {session} no existe — abortando')
        return False

    # La tarea viaja como PASTE (buffer de tmux), no tipeada. `send-keys -l`
    # manda los saltos de línea como LF crudos al pty —verificado—, así que un
    # prompt largo (memorias + mailbox + protocolo de cierre) podía fragmentarse
    # en varios envíos. El buffer lo entrega entero y de una, y `-p` deja que
    # TMUX decida si envolverlo en bracketed paste según lo que pidió la app.
    # Bonus: el texto nunca pasa por el lookup de nombres de tecla, así que una
    # línea del MAILBOX con 'Enter' o 'C-c' adentro no se interpreta como tecla.
    # subprocess.run en un thread (regla del repo: nada de
    # create_subprocess_exec para tmux — `communicate()` puede no volver nunca)
    # y con timeout, para que un tmux trabado no cuelgue el dispatch.
    pegado = True
    for argv in comandos_pegar_tarea(session, mensaje):
        try:
            r = await asyncio.to_thread(
                subprocess.run, argv, stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE, timeout=5)
            rc, e = r.returncode, r.stderr or b''
        except subprocess.TimeoutExpired:
            rc, e = -1, b'timeout'
        if rc != 0:
            pegado = False
            print(f'[send_to_agent] ERROR rc={rc}: '
                  f'{e.decode(errors="replace").strip()}')
            break
    else:
        print(f'[send_to_agent] OK → {session} ({len(mensaje)} chars pegados)')
    if pegado:
        # Enter solo si el texto llegó: sin pegado, un Enter a ciegas manda
        # lo que el usuario tuviera a medio escribir en el prompt.
        await asyncio.to_thread(backend().enviar_tecla, terminal_id, 'Enter')
        if not crudo:
            # Esperar 1s y enviar Enter adicional para que Claude procese la tarea
            await asyncio.sleep(1)
            await asyncio.to_thread(backend().enviar_tecla, terminal_id, 'Enter')

    if not pegado:
        return False   # nada llegó al agente: no registrar un SENT que no ocurrió
    if registrar and not crudo:
        try:
            from plotspace.core import orq_contexto
            orq_contexto.registrar_envio(terminal_id, mensaje)
        except Exception:
            pass

    # Registrar en task_events con el project_id REAL de la terminal (antes se
    # insertaba 0 fijo → filas corruptas que no matcheaban ningún proyecto).
    ahora = datetime.now().isoformat()
    try:
        conn = get_db()
        try:
            fila = conn.execute(
                'SELECT project_id FROM terminals WHERE id = ?', (terminal_id,)
            ).fetchone()
            pid = fila['project_id'] if fila else 0
            conn.execute(
                'INSERT INTO task_events (terminal_id, project_id, event, timestamp) '
                'VALUES (?, ?, ?, ?)',
                (terminal_id, pid, 'SENT', ahora)
            )
            conn.commit()
        finally:
            conn.close()
    except Exception:
        pass
    return True


# ─── Helpers internos ──────────────────────────────────────────────────────────

def _nombre_deseado(name: str, count: int, i: int, count_actual: int) -> str:
    """Name asked for the i-th terminal of a spawn_terminal. PURE.
    One agent per action (the swarm path: «API», «UI», «Tests») keeps its role
    name — numbering it by position turned a plan into «API», «UI #2»,
    «Tests #3». Only a BATCH of N empty terminals is numbered after the live
    ones. A real collision is settled later by resolver_nombre_unico."""
    return f"{name} #{count_actual + i + 1}" if count > 1 else name


async def _spawn_terminales(project_id: int, name: str, ia_type: str,
                             count: int, count_actual: int) -> list:
    # Lazy import (circular orchestrator ↔ terminals, patrón documentado).
    # resolver_nombre_unico: ANTES se numeraba por CONTEO de activas
    # (count_actual + i + 1) — al borrar terminales los números se reusaban
    # y nacían homónimas ("Claude Code #3" ×2): el mailbox y los permisos
    # de Agents Live resuelven por nombre, así que la coordinación entera
    # quedaba ambigua.
    from plotspace.routers.terminals import (resolver_nombre_unico, _nombres_activos,
                                             _session_uuid_para)

    # Alineado con los CLIs reales del producto (terminals._COMANDOS_CLI):
    # antes antigravity/opencode/qwen caían a "manual" y el pane nacía SIN CLI.
    ia_types_validos = {"claude", "codex", "gemini", "opencode", "qwen",
                        "antigravity", "grok", "manual"}
    if ia_type not in ia_types_validos:
        ia_type = "manual"

    creadas = []
    conn    = get_db()
    try:
        cursor = conn.cursor()
        nombres = _nombres_activos(cursor, project_id)
        for i in range(count):
            if count_actual + i >= MAX_TERMINALES:
                break
            deseado = _nombre_deseado(name, count, i, count_actual)
            nombre = resolver_nombre_unico(nombres, deseado)
            nombres.append(nombre)
            ahora  = datetime.now().isoformat()
            # session_uuid como crear_terminal: claude/qwen con id determinista
            # (revive con su conversación tras un reboot).
            cursor.execute(
                'INSERT INTO terminals (project_id, nombre, tipo_ia, activa, fecha_creacion, session_uuid) '
                'VALUES (?, ?, ?, 1, ?, ?)',
                (project_id, nombre, ia_type, ahora, _session_uuid_para(ia_type)),
            )
            conn.commit()
            tid = cursor.lastrowid
            cursor.execute('SELECT * FROM terminals WHERE id = ?', (tid,))
            creadas.append(dict(cursor.fetchone()))
    finally:
        conn.close()

    # Push instantáneo a Agents Live: los agentes que spawnea el orquestador
    # (spawn_terminal) aparecen YA en la pestaña Live, sin esperar
    # el backstop de 2s ni a que toquen un archivo. Fire-and-forget (no propaga).
    if creadas:
        from plotspace.core import agent_live
        await agent_live.publicar_roster(project_id)

    return creadas


# ─── Guardas de cierre (auditoría 2026-07-02) ─────────────────────────────────
# El JSON de acciones viene de haiku SIN confirmación: un close_all/close_terminal
# no puede matar un agente A MITAD DE TAREA por accidente (horas de trabajo sin
# commitear). Regla: si la víctima está 'trabajando' se niega la PRIMERA vez con
# motivo; si el usuario REPITE el pedido dentro de la ventana, se ejecuta (el
# guard es contra el accidente, no contra el usuario).

_INSISTENCIA_CIERRE_S = 600
_cierres_rechazados: dict = {}    # ('t', tid) | ('all', project_id) → monotonic


def _sellar_rechazo_cierre(clave, ts: float = None):
    _cierres_rechazados[clave] = time.monotonic() if ts is None else ts


def _insistencia_cierre(clave, ahora: float = None) -> bool:
    t = _cierres_rechazados.get(clave)
    if t is None:
        return False
    ahora = time.monotonic() if ahora is None else ahora
    return (ahora - t) < _INSISTENCIA_CIERRE_S


def _fase_terminal(terminal_id: int) -> str:
    """Fase según agent_watch ('trabajando'/'idle'/'arrancando'); '' sin estado.
    Defensivo: cualquier error cuenta como 'sin estado' (no bloquea el cierre)."""
    try:
        from plotspace.core import agent_watch
        return (agent_watch._estados.get(terminal_id) or {}).get('fase') or ''
    except Exception:
        return ''


async def _cerrar_todas(project_id: int) -> list:
    """Cierra las terminales activas del proyecto. TODO-O-NADA: si alguna está
    'trabajando' (y no hay insistencia previa) no se cierra NINGUNA y se
    devuelven los nombres bloqueantes — `closed_all` borra todas las cards en el
    frontend, así que un cierre parcial desincronizaría la UI. Devuelve [] si
    cerró (el caller usa la lista para armar el aviso y el flag closed_all)."""
    from plotspace.routers.terminals import teardown_terminal
    conn = get_db()
    try:
        rows = [dict(r) for r in conn.execute(
            'SELECT id, nombre FROM terminals WHERE project_id = ? AND activa = 1',
            (project_id,)
        ).fetchall()]
    finally:
        conn.close()
    if not rows:
        return []

    clave = ('all', project_id)
    if not _insistencia_cierre(clave):
        trabajando = [r['nombre'] for r in rows if _fase_terminal(r['id']) == 'trabajando']
        if trabajando:
            _sellar_rechazo_cierre(clave)
            _logs.evento('cierre_rechazado', nivel='warn', project_id=project_id,
                         accion='close_all', trabajando=trabajando)
            return trabajando
    _cierres_rechazados.pop(clave, None)

    # IDs ANTES de marcarlas inactivas: hay que matarles la sesión tmux
    # (antes solo se ponía activa=0 y los agentes seguían vivos para siempre).
    conn = get_db()
    try:
        conn.execute(
            'UPDATE terminals SET activa = 0 WHERE project_id = ? AND activa = 1',
            (project_id,)
        )
        conn.commit()
    finally:
        conn.close()
    for r in rows:
        await teardown_terminal(r['id'])
    return []


async def _cerrar_terminal(terminal_id: int, project_id: int = None):
    """Cierra una terminal pedida por el orquestador. Devuelve None si cerró, o
    un MOTIVO legible si se negó (el caller lo pega al mensaje del chat).
    Guardas: existencia + pertenencia al proyecto del chat (`project_id` no-None;
    un terminal_id alucinado no puede matar una terminal de OTRO proyecto) y el
    guard de 'trabajando' con insistencia."""
    from plotspace.routers.terminals import teardown_terminal
    conn = get_db()
    try:
        fila = conn.execute(
            'SELECT project_id, nombre, activa FROM terminals WHERE id = ?',
            (terminal_id,)
        ).fetchone()
    finally:
        conn.close()
    if fila is None or not fila['activa']:
        return L(f"no encontré la terminal #{terminal_id} activa",
                 f"I couldn't find an active terminal #{terminal_id}")
    if project_id is not None and fila['project_id'] != project_id:
        _logs.evento('cierre_rechazado', nivel='warn', terminal_id=terminal_id,
                     accion='close_terminal', motivo='otro_proyecto',
                     project_id=project_id)
        return L(f"no cerré la terminal #{terminal_id} ({fila['nombre']}): "
                 "pertenece a OTRO proyecto",
                 f"I didn't close terminal #{terminal_id} ({fila['nombre']}): "
                 "it belongs to ANOTHER project")

    clave = ('t', terminal_id)
    if _fase_terminal(terminal_id) == 'trabajando' and not _insistencia_cierre(clave):
        _sellar_rechazo_cierre(clave)
        _logs.evento('cierre_rechazado', nivel='warn', terminal_id=terminal_id,
                     accion='close_terminal', motivo='trabajando')
        return L(f"no cerré {fila['nombre']}: está TRABAJANDO ahora mismo — "
                 "si igual querés cerrarla, repetime la orden",
                 f"I didn't close {fila['nombre']}: it's WORKING right now — "
                 "if you still want it closed, repeat the order")
    _cierres_rechazados.pop(clave, None)

    conn = get_db()
    try:
        conn.execute('UPDATE terminals SET activa = 0 WHERE id = ?', (terminal_id,))
        conn.commit()
    finally:
        conn.close()
    # Teardown real: matar el agente tmux, no solo marcar activa=0.
    await teardown_terminal(terminal_id)
    return None
