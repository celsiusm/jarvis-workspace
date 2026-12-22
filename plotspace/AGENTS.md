# plotspace/ — what you need to know here

`main.py` builds the app and starts the background pollers; `routers/` has one router per area; `core/` has the domain. Every rule below was paid for with a bug.

## Map (`core/`, plus the router with the same name)
| Area | Files |
|---|---|
| Terminals | `routers/terminals.py`, `terminal_backend.py`, `control_mode.py`, `pane_capture.py`, `cierre.py` (close, undo) |
| How each one is | `agent_watch.py` reads the screens → `estado_terminal.py` decides the mark (`espera` · `error` · `trabajando` · `fin` · '') → `GET /api/agentes` (`routers/tasks.py`) and WS `terminal_estado`. `bandeja.py`: what question a screen shows (pure) |
| Chat of a terminal | `conversacion/` (its `__init__` says what each module does) |
| Agents sharing a folder | `routers/live.py`, `agent_live.py` (ownership), `provenance.py`, `territorio.py`, `mailbox.py`, `briefing.py`, `hooks_cli.py`, `codex_watch.py`; `scripts/jv.py` is their command |
| Jarvis chat | `routers/orchestrator.py`, `orq_*.py` (`orq_turno`: an answer outlives the page) |
| Changes, publishing | `routers/review.py`, `publicar*.py`, `git_repo.py`, `git_estado.py` (one 2 s `git status` per repo, shared), `autoria.py` |
| Files | `routers/projects_files.py` (tree, read, save, upload), `routers/archivos.py` (move, delete, search), `texto_archivo.py` |
| Run, browser | `servicios*.py`, `dev_detect.py` (ports); `remote_browser.py` (Chromium on the server), `ssrf.py` |
| Persistent Agents | `agentes.py` (chat, queue, turns), `agentes_*.py`, `proveedores.py`; automations: `rutinas*.py`, `vigilancias.py` (mail, pages) |
| Accounts | `routers/cuentas.py`, `cli_accounts.py`, `rotacion_cuentas.py`, `uso_suscripcion.py` |
| Project memory | `memoria_*.py`; the block in people's projects: `protocolo_proyecto.py` |

## Any backend code
- Blocking work (sqlite over a few ms, IMAP and X11 too) runs in `asyncio.to_thread`; `Popen` only for long-lived processes. No ML model in the server process: the GIL freezes the loop (`stt_proc.py`).
- `orchestrator.py` ↔ `terminals.py` import each other: import inside the function.
- WebSocket events go through `events.broadcaster`. Text the person will read is written with `idioma_ui.L(es, en)`.
- Anything from the browser is hostile: resolve paths inside the project, validate names, never build a shell string from it. `auth.py` lets in only this machine's own browser (loopback, asking for `localhost`, no proxy headers); anything else brings the token (`necesita_token`; people type it at `POST /acceso`), and what changes something needs our Origin. `POST /hooks/{token}` is exempt on purpose: its URL is the credential.
- A file of the person (theirs, a CLI's settings) is written with `escritura.escribir_atomico`, and never when it couldn't be read.
- `CREATE TABLE` / new columns in `init_db`; never drop a column (people update in place).
- **A project can be one folder of a bigger repository**, a worktree or a submodule: ask `gitutil.ubicar(path)` → (root, prefix) or None, never look for `.git` yourself. Git that must speak from the root starts with `git_repo.lugar(cwd)`. In a project Jarvis never commits by itself nor adds anything to a message.

## Terminals
- One tmux session per terminal, `jarvis_{id}`, that survives server restarts. In a new one the CLI is typed in a login shell; what the Jarvis chat launches or a restart resumes (and Qwen) is the pane's program: `set -m; <cli>; exec bash -l` (without job control an idle CLI looks crashed).
- A new pane inherits the tmux SERVER's environment, not ours: what it must have goes as `-e` (`entorno_sesion`), what it must not have (API keys, `CI`, `NO_COLOR`, Claude Code's session marks) is stripped with `env -u`.
- `control_mode.py` is the typing hot path: every command written gives exactly one `%begin/%end` block, so each has its entry in `_esperas`; all writes go through `_escribir` (a paste interleaved with keys loses chunks); targets are exact (`=jarvis_N:`), because a bare name matches `jarvis_N0`.
- Seeding an attach: turn the capture block into text with `captura_de_bloque` and drop from the queue only what came before its `%end`. A plain join shifts the screen one line.
- xterm.js never answers terminal queries: tmux already did, and the second answer arrives as typed text.
- A resize repaints the pane and is not work: `registrar_resize` opens a grace window.
- Pollers read panes through `pane_capture` (cached, one tmux process for many). Never fork per terminal.
- Closing goes through `cierre.cerrar()`: the session lives 15 s more, so «Deshacer» loses nothing. 12 terminals per project; hidden ones and services (`segundo_plano`) have their own 12.
- «Finished» comes late on purpose (~8 s of quiet, unless the CLI's `Stop` hook or `jv done` says it): a false one is worse.

## Typing into someone's terminal
- **`conversacion/envio.py` is the only door**: `enviar` (Chat, comments), `send_to_agent` (tasks; `registrar=False` when it isn't the terminal's task), `responder` (a question on screen), `interrumpir`. It looks at the screen, pastes, looks again, sends ONE Enter and waits for the receipt: a second Enter «just in case» answers whatever question opened meanwhile.
- With the CLI off its prompt box it refuses, with a reason the person can read. An answer carries the `firma` of the question it is for; if another one is there now, 409. Folder trust is accepted by choosing «Yes, I trust» by its text.
- A task launched by Jarvis waits up to 10 minutes for the person to clear a blocking screen, and says so if it couldn't be delivered.

## Reading a conversation
- `lectores.py` turns a transcript into neutral items (shapes: [`sections/composer/AGENTS.md`](../frontend/sections/composer/AGENTS.md)); Claude Code and Codex only. The formats are undocumented: a row nobody knows is skipped, never an error.
- Nothing runs for a terminal without an open Chat: `sala.py` starts with the first viewer and stops with the last. Its hooks (`PermissionRequest`, `MessageDisplay`) are two shell tests unless `data/vivo/<terminal>` exists.
- `terminals.session_uuid` holds the Claude Code or Codex session; `vinculo.py` keeps it right.

## Hooks and quota
- Never install a hook the installed Claude Code doesn't know: it opens a warning screen at every start (`hooks_cli.eventos_chat` has the versions). Codex gets none (they need the person's trust): `codex_watch` reads its logs.
- Hooks live in the person's global settings: each starts with a shell test, so a session outside Jarvis never starts Python.
- What Jarvis tells an agent is short English, only when it changed, and nothing when it is alone. The block in projects goes in the instruction file they already have; `AGENTS.md` is created only when there is none, `CLAUDE.md` never.
- With 2 or more agents in a folder, Claude Code's hook refuses the git commands that take or move everybody's work (`motivos_git` in `scripts/jarvis_ops_hook.py`).
- The Jarvis chat's fixed prompt stays under 8 KB. It gets file paths, not contents.

## Accounts
- Several logins per CLI, 0600 in `data/cli-accounts/<id>/`; never in the DB, git or a response. Codex accounts use separate homes, or OpenAI revokes them.
- When an account hits its limit Jarvis switches to the next healthy one (10 min cooldown per terminal). A running CLI reads the new credential on its next message; nothing restarts.
- Usage reads never refresh a token.

## Persistent Agents
On screen: [`sections/agentes/AGENTS.md`](../frontend/sections/agentes/AGENTS.md). The engine:
- One turn at a time per agent from a FIFO queue. Automations are ENQUEUED (`rol='rutina'`); the person's messages go first; missed runs are skipped, not replayed. Caps: every 5 min at most, 12 automatic runs per hour and 100 per day.
- Only the person's turns resume the chat session. Everything else runs in a fresh one, and the person's next message carries a short summary of it (`prefacio_puente`).
- Text from mail, web pages and webhooks is wrapped as DATA, and in those turns acting tools ask for approval.
- The CLI talks to Jarvis only through `agentes_mcp.py` (stdio, stdlib only) with a per-agent token. Turns never inherit a pane's marks (`JARVIS_TERMINAL_ID`, `TMUX`).
- **What an agent can touch** (`toca`: `computadora` · `proyectos` · `maquina`) is enforced by the system (bubblewrap through Claude Code's sandbox, plus a proxy that never lets it reach this machine's loopback), not by the prompt. When it can't be enforced (`agentes_aislado.disponible()` is False, or OpenCode) every command asks, and «Siempre» is never offered.
- Whatever starts one of its processes must die with it: `limpiar_restos()` at boot, `turno.json` for the turn's CLI.
- While the person holds the computer, acting tools WAIT (`Control.esperar`); they never fail. New acting tools go through `con_recibo` and belong to a switch that `catalogo()` filters AND `llamar()` checks again.
- Mail is read-only: `readonly=True`, `BODY.PEEK`, never `STORE`. Page watches reach public IPs only.
- OpenCode needs `--dir` (it ignores the cwd). A provider key is an environment variable of that turn only.

## Updating
- Restarting imports `plotspace.main` in a subprocess first: if it fails the old server stays. Only the person applies updates. `VERSION` is written by the owner's server (`AUTO_PUSH=on`), never by hand.

## Tests
Temporary dirs, no network, no real CLI; anything that starts tmux uses its own `TMUX_TMPDIR`. Screens and transcripts of real CLIs live in `tests/fixtures/`: when a CLI changes its interface, add a fixture first.
