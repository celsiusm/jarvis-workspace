# sections/composer/ — the entry box, and the Chat view of a terminal

Two things: `JarvisComposer`, the one control for telling an AI what to do (empty project, «Nueva terminal», Chat, Agents, the Jarvis tab), and `JarvisConversacion`, a terminal's session read as a conversation.

- `composer.js` — its header is the contract: read it before using or changing the box. It knows nothing about CLIs: who uses it passes `enviar`, `controles`, `adjuntar`, `menciones`, `comandos`, `preguntar`. `composer-pure.js`: history, drafts, what the button does.
- `conversacion.js` — the Chat of one terminal. `conversacion-pure.js`: items → turns → the blocks on screen, and an open question → what the box asks. `conversacion.css` is also the look of the Agents' chat and the Jarvis tab (`JarvisConversacion.persona()` / `.ia()`).
- Loading: groups `composer` and `conversacion` (`@composer` inside). `JarvisConversacion.soporte(tipo)` answers without loading, from its stand-in in `workspace.html`: `completo` (Claude Code, Codex) · `pie` (other CLIs: only the box, under the visible terminal) · null (a plain shell).

## Rules
- **Same session, two views.** Switching restarts nothing: the terminal stays connected underneath. Never keep state in the Chat that the CLI doesn't have.
- **It never types.** Everything goes through `POST /api/terminals/{id}/conversacion/{mensaje,interrumpir,responder,modo,modelo}` (server: `core/conversacion/envio.py`). A refused message comes back to the box with the reason; nothing the person wrote is lost.
- A question of the CLI takes the place of the text (`c.preguntar`). It may be answered in the terminal meanwhile: `responder` → 409, and the next `pendiente` message says how things are.
- Your message shows at once (`local`) and gives way when the transcript has it. Reading back, what is added above never moves the line you are on.
- No poll: `/ws/conversacion/{id}` while the Chat is on screen, nothing when it isn't.
- Changing model or effort in the Chat runs `/model` and `/effort`: in Claude Code that is also the default for new sessions.
- An Agent, the Jarvis tab and the Chat share `localStorage` `jarvis.borradores` (drafts by `lugar`, the 40 newest). View of each terminal: `jarvis.terminal.vista.<id>`; of new ones: `jarvis.vista.nueva` (Ajustes changes it; event `jw-vista-nueva`).
- Another window event: `jw-voz` (dictation started or ended: the mic button shows it).

## What the socket says
`inicio` {soporte, cli, items, antes, estado, pendiente, actividad, vivo} · `ops` · `vivo` {texto} (what it is saying, before it is in the transcript) · `actividad` {fase: `trabajando` · `esperando` · `libre` · `cerrado`, texto, desde} · `pendiente` (or null).

`ops`: `{op: 'poner', item}` (insert, or replace the same `id`) · `{op: 'quitar', ids}` (the person rewound) · `{op: 'estado', estado}` (a part of modelo, esfuerzo, modo, contexto, tareas, turno, titulo).

| `item.tipo` | Fields besides `id`, `ts` |
|---|---|
| `persona` | texto, imagenes (how many), entrega: `enviado` · `en_cola` |
| `texto` | md |
| `pensamiento` | texto, ms |
| `paso` | clase: `leer` · `buscar` · `web` · `editar` · `comando` · `agente` · `mcp` · `otro`; herramienta, archivo, detalle, que, estado: `corriendo` · `ok` · `error` · `denegado` · `interrumpido`; mas, menos, nuevo, orden, salida, ref (the whole of it: `GET …/conversacion/paso?ref=pos,length`) |
| `plan` | md, archivo, estado |
| `pregunta` | preguntas, respuestas, estado |
| `comando` | texto, salida |
| `aviso` | nivel: `info` · `aviso` · `error`; clave, texto |
| `compactado` | auto |

A new CLI = a reader in `core/conversacion/lectores.py` that gives these items; nothing changes here.
