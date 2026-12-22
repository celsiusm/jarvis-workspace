# plotspace/ — what you need to know here

FastAPI + SQLite. `main.py` builds the app and starts the background pollers; `routers/` has one router per area; `core/` has the domain. Below: how each area really works and the rules that were paid for with a bug. Environment variables: [`docs/env.md`](../docs/env.md).

## Map
| Area | Files |
|---|---|
| Terminals | `routers/terminals.py`, `core/terminal_backend.py`, `control_mode.py`, `pane_capture.py`, `liveness.py`, `terminal_snapshot.py` |
| What agents are doing | `core/agent_watch.py` (working / finished / waiting), `bandeja.py` (questions on screen, pure), `atencion.py`, `actividad.py`, `sentinel.py` (task closure) |
| Coordination (`jv`) | `routers/live.py`, `core/agent_live.py` (ownership), `provenance.py`, `territorio.py`, `mailbox.py`, `briefing.py`, `hooks_cli.py`, `cli_adapters.py`, `codex_watch.py`, `autoria.py` |
| Jarvis chat | `routers/orchestrator.py`, `core/orq_cli.py` (`claude -p`), `orq_contexto.py` |
| Changes and publishing | `routers/review.py`, `routers/publicar.py`, `core/publicar.py`, `git_estado.py` (one 2 s `git status` per repo, shared) |
| Running the project | `routers/servicios.py`, `core/servicios.py`, `servicios_detectar.py` (reads manifests, runs nothing), `dev_detect.py` (ports) |
| Browser tab | `routers/browser.py`, `core/remote_browser.py` (Chromium on the server), `ssrf.py` |
| Persistent agents | `routers/agentes*.py`, `core/agentes.py` (chat, queue, turns), `agentes_motores.py` (claude / opencode), `agentes_flujo.py` (stream → chat, pure), `agentes_herramientas.py` + `agentes_mcp.py` (tools), `proveedores.py` |
| Their computer | `core/agentes_escritorio.py` (Xvfb desktop, capture), `agentes_pc.py` (its Chromium), `agentes_x11.py`, `agentes_vista.py` (who watches, who holds control), `agentes_paginas.py`, `agentes_red.py` (filtering proxy), `agentes_aislado.py` (what it can touch), `agentes_computadora.py` (what this machine offers, receipts) |
| Automations | `routers/rutinas.py`, `core/rutinas*.py`, `vigilancias.py` (mail, pages), `correo.py`, `cron.py` |
| Accounts and usage | `routers/cuentas.py`, `core/cli_accounts.py`, `cli_login.py`, `cuenta_watch.py`, `uso_suscripcion.py` |
| Project memory | `routers/memory.py`, `core/memoria_*.py`, `protocolo_proyecto.py` + `protocolos/jarvis.md` (the block Jarvis writes in each project) |
| Files | `routers/projects_files.py`, `core/texto_archivo.py` (bytes ↔ text: encoding and line endings kept), `escritura.py` (atomic writes), `subidas.py` (what is dropped on a terminal or chat, `data/subidas`, 7 days) |
| App itself | `routers/system.py` (update, version), `core/estaticos.py` (compressed, versioned files), `auth.py`, `events.py`, `idioma_ui.py`, `mantenimiento.py`, `fe_watch.py` |

## Rules for any backend code
- Blocking work (tmux, git, sqlite over a few ms, IMAP, Xvfb) runs in `asyncio.to_thread` with synchronous `subprocess.run` and a timeout; `Popen` only for long-lived processes. Never load an ML model in the server process: the GIL freezes the loop (`stt_proc.py` has its own).
- `orchestrator.py` ↔ `terminals.py` import each other: import inside the function.
- WebSocket events go through `core/events.py` `broadcaster` (per project, or global); grep `broadcaster.broadcast(` for the list. A module can listen to all of them with `broadcaster.escuchar(cb)`.
- Text the person will read is written with `idioma_ui.L(es, en)`.
- Anything from the browser is hostile: resolve paths inside the project, validate names, never build a shell string from it. `auth.py` lets in only this machine's own browser (loopback, asking for `localhost`, no proxy headers); anything else brings the token (`necesita_token`), and what changes something needs our Origin; `POST /hooks/{token}` is exempt on purpose, its URL is the credential.
- A file of the person (theirs, a CLI's settings) is written with `escritura.escribir_atomico`, and never when it couldn't be read.
- `CREATE TABLE` / new columns in `init_db`; never drop a column (people update in place).

## Terminals
- One tmux session per terminal, `jarvis_{id}`, that survives server restarts. The pane runs `set -m; <cli>; exec bash -l`: without job control an idle CLI looks crashed.
- A new pane inherits the tmux SERVER's environment, not ours: what it must have goes as `-e`, what it must not have (API keys, `CI`, `NO_COLOR`, Claude Code's session marks) is stripped with `env -u`.
- `control_mode.py` is the typing hot path: every command written gives exactly one `%begin/%end` block, so each has its entry in `_esperas`; all writes go through `_escribir` (a paste interleaved with keys loses chunks); targets are exact (`=jarvis_N:`), because a bare name matches `jarvis_N0`.
- Seeding an attach: turn the capture block into text with `captura_de_bloque` and drop from the queue only what came before its `%end`. A plain join shifts the screen one line.
- xterm.js never answers terminal queries: tmux already did, and the second answer arrives as typed text.
- A resize repaints the pane and is not work: `registrar_resize` opens a grace window.
- Pollers read panes through `pane_capture` (cached, joined lines, one tmux process for many). Never fork per terminal.
- Closing a terminal always goes through `teardown_terminal()`. 12 slots per project; background terminals (`segundo_plano`) don't use them and have their own cap.

## Typing into someone's terminal
- **Never type into a CLI that isn't at its input prompt.** `bandeja.pantalla_bloqueante` knows menus, first-run and login screens; `es_libre`, `enviar_prompt`, the mailbox and `send_to_agent` refuse with a reason the person can read. Folder trust is accepted by choosing the «Yes, I trust» option by its text, never by a blind Enter.
- A task launched by Jarvis waits up to 10 minutes for the CLI and says so if it couldn't be delivered. Use `send_to_agent(..., registrar=False)` for anything that isn't the terminal's task.
- «Finished» = the pane was quiet ~4 s and stayed the same 4 s more, or the CLI's own `Stop` hook, or the sentinel file `.jarvis/signals/terminal_<id>.json`. The delay is deliberate: a false «finished» is worse than a late one.

## Every byte here is paid by someone's quota
- What Jarvis injects is short English and only when it changed. The project block has three rules (~1.9 KB); a CLAUDE.md that imports AGENTS.md doesn't get it twice.
- The swarm briefing is re-sent only when it changed for that CLI session. Mailbox digests wake a terminal only for `ask` / `HANDOFF`.
- The orchestrator's fixed prompt stays under 8 KB. It gets file paths, not contents.
- CLI hooks start with a shell test, so a session outside Jarvis never starts Python.

## Accounts
- Several logins per CLI, 0600 in `data/cli-accounts/<id>/`; never in the DB, git or a response. Codex accounts use separate homes, or OpenAI revokes them.
- When an account hits its limit `agent_watch` rotates to the next healthy one (10 min cooldown). A running CLI reads the new credential on its next message; nothing restarts. «Seguir solo» (opt-in) types one «continue» line, only at an idle prompt.
- Usage reads never refresh a token, and are cached 5 minutes.

## Persistent agents
The rules live in [`frontend/sections/agentes/AGENTS.md`](../frontend/sections/agentes/AGENTS.md) (behavior) and here (engine):
- One turn at a time per agent from a FIFO queue. Automations are ENQUEUED (`rol='rutina'`), never run on the side; the person's messages go first; missed runs are skipped, not replayed. Caps: every 5 min at most, 12 automatic runs per hour and 100 per day.
- Only the person's turns resume the chat session. Everything else runs in a fresh one, and the person's next message carries a short summary of it (`prefacio_puente`).
- Text from mail, web pages and webhooks reaches the agent wrapped as DATA, and in those turns acting tools ask for approval.
- «Solo si importa» first asks a cheap model without tools and wakes the agent only if it matters.
- The CLI talks to Jarvis only through `core/agentes_mcp.py` (stdio, stdlib only, run by path) with a per-agent token. Turns never inherit a pane's marks (`JARVIS_TERMINAL_ID`, `TMUX`).
- **What an agent can touch** (`toca`: `computadora` · `proyectos` · `maquina`) is enforced by the system (bubblewrap through Claude Code's sandbox, plus a proxy that never lets it reach this machine's loopback), not by the prompt. When it can't be enforced (`agentes_aislado.disponible()` is False, or OpenCode) every command asks, and «Siempre» is never offered.
- Each agent has ONE computer: a virtual desktop with its browser, a terminal and its files. Whatever starts one of its processes must die with it: `limpiar_restos()` at boot, `turno.json` for the turn's CLI. Everything X11 blocks: `asyncio.to_thread`.
- While the person holds the computer, acting tools WAIT (`Control.esperar`); they never fail. New acting tools go through `con_recibo` and belong to a switch that `catalogo()` filters AND `llamar()` checks again.
- Mail is read-only: `readonly=True`, `BODY.PEEK`, never `STORE`. Page watches reach public IPs only.
- OpenCode needs `--dir` (it ignores the cwd). A provider key is passed as an environment variable of that turn only.

## Updating
- «Actualización lista» = HEAD moved since boot; «Actualización disponible» = the upstream is ahead (`git pull --ff-only`). Restarting imports `plotspace.main` in a subprocess first: if it fails the old server stays. Only the person applies updates.
- `VERSION` is written by the owner's server (`AUTO_PUSH=on`), never by hand. The browser reloads only when `boot_id` changes.

## Tests
`python -m pytest plotspace/tests/ -q`. Temporary dirs, no network, no real CLI; anything that starts tmux uses its own `TMUX_TMPDIR`. Screens of real CLIs live in `tests/fixtures/panes/`: when a CLI changes its interface, add a fixture first.
