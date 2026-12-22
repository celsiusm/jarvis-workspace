# plotspace/ — map for agents

FastAPI + uvicorn. Organized by section in `routers/`.

```
plotspace/
├── main.py          # entrypoint: app, startup, mount /static, HTML routes. Command:
│                    #   python3 -m uvicorn plotspace.main:app --host 0.0.0.0 --port 3000 --loop asyncio
├── core/         # database, events, auth, ssrf, mantenimiento,
│                 # agent_live, agent_watch, dev_detect, fe_watch, mailbox,
│                 # puertos, stt_proc (STT worker in its own
│                 # process — NEVER load ML models in-proc: the GIL freezes the loop)
│   ├── orq_contexto.py # what the orchestrator sees each turn (terminals + pane, git, guide, events…);
│   │                # es_libre() = the ONE definition of a free terminal (needs st['pantalla'] None)
│   ├── bandeja.py   # PURE: the question on a pane (extraer_pregunta), pantalla_bloqueante (is the CLI
│   │                # NOT at its input prompt? unnumbered menus, first-run screens, «Press Enter»), plan_respuesta
│   ├── protocolo_proyecto.py # the ONE generated block in each project's CLAUDE.md/AGENTS.md
│   │                # (text: protocolos/jarvis.md — memory, jv, ports; the task closure rides only in
│   │                # Jarvis-launched tasks); strips the six old blocks idempotently; Jarvis's runtime
│   │                # files go to the project's .git/info/exclude (asegurar_exclusiones), never .gitignore
│   ├── agentes.py   # persistent Agents: identity, chat, FIFO queue, turns (claude or opencode), approvals, team
│   ├── agentes_motores.py # the engines: claude / opencode argv+env+inline config, model list, LectorOpenCode (pure)
│   ├── proveedores.py # AI companies the person connects (keys 0600, OpenCode sessions, local, compatible) → env/config per turn
│   ├── agentes_opencode_plugin.js # OpenCode plugin: tool.execute.before → Jarvis approval cards (ONE export)
│   ├── agentes_flujo.py / agentes_herramientas.py / agentes_mcp.py
│   │                # stream-json → chat (pure) · MCP tools · stdio MCP bridge (stdlib, run by path)
│   ├── agentes_escritorio.py  # an agent's computer: Xvfb + openbox + its Chromium/xterm, capture (-fbdir + numpy
│   │                # dirty rect → JPEG), escritorio_* tools; run dir /dev/shm/jarvis-<uid>-<data hash>-<id>
│   ├── agentes_pc.py          # its browser (inside that desktop, or headless without Xvfb): navegador_*, tabs on disk
│   ├── agentes_x11.py / agentes_vista.py # pure-Python X11 client (XTEST, clipboard) · viewers, backpressure, who has control
│   ├── agentes_paginas.py / agentes_red.py # inicio.jarvis + archivos.jarvis (answered in memory) · the filtering proxy
│   │                # (an isolated agent reaches the internet, never this machine's loopback)
│   ├── agentes_aislado.py     # what it can touch (computadora | proyectos | maquina): Claude sandbox settings, bwrap, env
│   ├── agentes_pr.py          # pull_requests tool: read-only, through the person's `gh`
│   ├── cron.py      # PURE 5-field cron: parse, next fire in an IANA zone (DST: gap skipped, fold runs once), words ES/EN
│   ├── rutinas.py   # agent Routines: horario/una_vez/webhook/correo/pagina; poller (15 s) ENQUEUES runs in the agent's
│   │                # FIFO (rol='rutina'), skips missed runs, coalesces, last 20 runs; Motor.observador closes runs
│   ├── rutinas_herramientas.py # MCP tools rutina_* (own routines) + correo_buscar/correo_leer (read-only, PEEK)
│   ├── correo.py    # IMAP mailboxes: providers, app password 0600 in data/conexiones/<id>/secreto (never in DB/API),
│   │                # EXAMINE + BODY.PEEK only (never marks read), pure FETCH/mail parsing + filters
│   ├── vigilancias.py # zero-token watcher engine: mail per connection (60 s) + page watches (public-only SSRF, hash diff);
│   │                # avisar (notice, no model) · agente (debounced wake) · si_importa (cheap filter first)
│   ├── agentes_computadora.py # what this machine can give (+ install command) and the two switches
│   │                # (data/agentes-computadora.json) that filter catalogo(), «Acción necesaria» cards,
│   │                # per-turn receipts (data/agentes/<id>/recibos), broadcaster listener
│   ├── agentes_delegar.py     # «Delegar a una terminal»: terminal_tarea/terminal_estado/proyectos_ver — spawns
│   │                # through orchestrator._spawn_terminales + _lanzar_agente_con_tarea, waits the sentinel
│   ├── orq_cli.py   # claude -p headless transport (prompt via stdin, stream-json parser)
│   ├── memoria_recall.py / memoria_lint.py / memoria_categorias.py / memoria_scan.py
│   │                # shared memory: zero-API recall (BM25) · health (+ auto-archive, opt-in) · the PROJECT's
│   │                # categories (generic default in protocolos/categorias.json, override .jarvis/categorias.json)
│   │                # · repo scan
│   ├── database.py  # SQLite WAL (DB_PATH → data/jarvis.db), get_db(), init_db(), purgar_task_events()
│   ├── events.py    # EventBroadcaster (WebSocket per project_id), singleton `broadcaster`
│   ├── autoria.py   # Review's DURABLE authorship of uncommitted changes (data/review-autoria.json):
│   │                # agent_live's ownership expires in 10 min and dies on restart; review/by-agent
│   │                # adds this one so agents keep their groups. Pruned by Review (committed = gone)
│   ├── escucha.py   # host/port THIS server listens on, resolved like uvicorn (LAST --host, UVICORN_HOST):
│   │                # the token gate, the panes' JARVIS_PORT (jv + CLI hooks) and dev_detect read it
│   ├── pane_capture.py # shared pane capture; captures requested together go out in ONE tmux process
│   │                # (TmuxBackend.capturar_varios, byte-identical to the single capture)
│   └── auth.py      # token-gate + host_permitido/origen_permitido (anti rebinding/CSWSH) + es_ruta_webhook
│                    #   (POST /hooks/{token} is EXEMPT from token+Host on purpose: the URL token is the credential)
├── routers/         # one router per area (18): orchestrator, terminals, agentes, rutinas,
│   │                # agentes_computadora, projects, projects_files, plugins (read-only: installed
│   │                # plugins + skills/detectadas), voice, workspace, memory, tasks (/api/agentes +
│   │                # /api/actividad for the sidebar), browser, review, live (/api/swarm/* for jv
│   │                # and the CLI hooks), system, cuentas, fs
│   ├── orchestrator.py   # /api/orchestrator/* chat + actions (spawn agents with tarea, enviar_prompt)
│   ├── agentes.py        # /api/bots/* persistent Agents + /ws/bots/{id}/pantalla + the agents' MCP bridge endpoints
│   ├── rutinas.py        # /api/bots/{id}/rutinas, /api/rutinas/*, /api/correo/*, POST /hooks/{token}
│   ├── agentes_computadora.py # /api/computadora (what there is, switches) + /api/bots/{id}
│   │                     # /navegador/dialogo|pestana, /recibos, /delegaciones (never a bare /api/bots/<word>: it
│   │                     # collides with /api/bots/{aid} — host-level things live under /api/computadora)
│   ├── terminals.py      # /api/terminals/* + tmux + task closure (_procesar_keyword_evento, called by the sentinel)
│   ├── projects.py       # /api/projects/*
│   ├── projects_files.py # «Archivos» tab + editor backend (tree/read/save/upload/git-status/git-diff, with safe-join)
│   └── ...
└── tests/           # pytest (config in pytest.ini) — each test also runs
                     # as a standalone script (__main__ block). `python -m pytest`
                     # or `python3 plotspace/tests/test_<x>.py` (isolated DB in tempfile).
```

## Critical rules (see CLAUDE.md for the detail)
- **tmux/git control:** use `subprocess.run` (synchronous), NOT asyncio (hangs).
- **Circular import** orchestrator ↔ terminals: resolve with lazy import inside the function.
- **core imports:** `from plotspace.core.database import get_db`, `from plotspace.core.events import broadcaster`.
- **Paths:** always `os.path.join`. The `ANTHROPIC_API_KEY` is excluded from the PTY environment.
- **Agents' computer:** a new group of agent tools belongs to a PART of `agentes_computadora.PARTES`
  (`catalogo()` filters it AND `llamar()` re-checks at call time). Acting tools wait while the person
  holds control (`Control.esperar`), never refuse; they go through `agentes_computadora.con_recibo`
  (receipts). Everything X11 is blocking: `asyncio.to_thread`; Popen only for Xvfb, openbox and the apps.
  Whatever starts a process of an agent must die with it: run dir marker + `limpiar_restos()` at boot,
  `turno.json` for a turn's CLI (`cortar_turnos_huerfanos()`).
- **What an agent can touch** is enforced by the system (bubblewrap), not by the prompt. When it can't be
  (`agentes_aislado.disponible()` is False, or OpenCode), every command asks: never offer «Siempre» there.

## Terminals: attach, capture, liveness (rules)
- **Seed of an attach** (`terminals._sesion_control` + `core/control_mode`): a control-mode capture is a
  `%begin/%end` block — turn it into text with `captura_de_bloque` (every row ends in `\n`, the empty cursor
  row too; a plain `'\n'.join` drops a row and the seed lands one line off). After the capture, drop from the
  WS queue only what came before its `%end` (`comando_con_respuesta(..., con_marca=True)` +
  `descartar_capturado`): output in the same chunk after `%end` must still be sent.
- **Pane text for pollers** (`pane_capture`) is captured with `-J` (`capturar_async(unir=True)`): wrapped
  lines come back whole (Bandeja questions, URLs, limits). The seed keeps the raw grid (no `-J`).
- **Resize ≠ work:** every WS resize/attach calls `agent_watch.registrar_resize`; for `RESIZE_GRACIA_S` the
  pane's new screen is the baseline (no «trabajando», a pending «terminé» re-bases).
- **Pane programs run with job control:** `set -m; <cli>; exec bash -l` (resumes, `limpio`, qwen, Jarvis
  agents) — without it tmux reports `bash` and an idle CLI looks crashed.
- `wip_snapshots` signs its internal commit as Jarvis when git has no identity (new machines); Review's
  commit unstages what it staged if git refuses the commit.

## Verification
`python3 -c "import plotspace.main"` + run the suite: `python -m pytest`
(or `for t in plotspace/tests/test_*.py; do python3 "$t"; done`).

## Swarm delivery (rules)
- **Never type into a CLI that is not at its input prompt.** `agent_watch` keeps `st['pantalla']`
  (`bandeja.pantalla_bloqueante`, recomputed only when the pane changes); `es_libre`, `enviar_prompt`
  (also `es_respuesta` for setup/unnumbered screens), the mailbox idle delivery and `send_to_agent` itself
  (fresh capture) refuse with a reason (`bandeja.motivo_bloqueo`, left in `orchestrator._motivos_no_entrega`).
  A Jarvis-launched task waits `ESPERA_PANTALLA_S` for the person and says so in the chat. Only Claude
  Code's folder trust is auto-accepted, by picking the «Yes, I trust» option (`plan_aceptar_trust`) —
  never a blind Enter (2.1.3xx preselects «No, exit»). Pane fixtures: `tests/fixtures/panes/`.
- `send_to_agent(..., registrar=False)` for anything that is not the terminal's task (mailbox digests).
- Swarm briefing: UserPromptSubmit only when it changed for that CLI session (`briefing.briefing_para(sesion=)`);
  edit-time piggyback only for CLIs without a prompt hook (`live.quiere_piggyback`); the signature ignores
  peers' working/idle state.
- Global CLI hooks (`hooks_cli`) start with `GUARDIA_FUERA_DE_JARVIS` (pure shell) so non-Jarvis sessions
  never start python; every pane carries `JARVIS_TERMINAL_ID` (tmux `-e`).
- Shell terminals count as working only with a foreground program that is not the shell, a log viewer, or
  a terminal with a live dev server (`agent_watch.puede_trabajar`, B11).

## Agent routines & watchers (rules)
- A routine run is ALWAYS enqueued through `agentes.motor.enviar(..., rol='rutina', meta={fuente, ejecucion_id, …})` —
  never run a turn on the side. The person's messages jump ahead of queued automated entries; nothing interrupts
  the running turn. Missed runs are `saltada`, never replayed.
- **Only the person's turns resume the chat session.** Every other turn (routine, watcher, webhook, another agent's
  `pedir_a_agente`) runs in a FRESH engine session (`_turno` `aparte`: no `--resume` / `--session`, its session id is
  never saved) with the same identity + memory + instructions (+ `AVISO_APARTE` in the system prompt); its answer is
  saved with `meta.aparte = {fuente, nombre}`. The person's next message gets `prefacio_puente` (≤3 runs, ≤1200
  chars each, newest last; `meta.puente` on that message = how far it covered) — stdin only, the chat keeps their text.
- Claude records the first request's system prompt (`--system-prompt-snapshot`, on by default) and `--resume`
  replays it. `data/agentes/<id>/sesion.json` keeps the hash of what the chat session started with; when the
  agent's identity text changed (memory, instructions, team, other agents) the turn passes
  `--system-prompt-snapshot off` for the rest of that session — only if `agentes_motores.soporta()` finds the
  option in the installed CLI's `--help`.
- «Solo si importa» never wakes the agent directly: `rutinas.filtrar` runs `agentes.consulta_breve` in the
  background (Claude: `--model haiku --safe-mode --tools ''`, no MCP, no session, neutral cwd
  `data/agentes/<id>/filtro`; OpenCode: the agent's model, every tool off) on a bounded batch (`lote_triaje`:
  6 KB total, 900 chars per mail). NADA → the `nada_importante` marker only; it matters → `disparar(...,
  ejecucion=e, importa=line)` (same run record); the filter failed → the old full turn with `TRIAJE`.
- Runaway guards: a schedule fires at most every 5 min (`MIN_INTERVALO_MIN`, `cron.intervalo_minimo`, checked by
  `validar`, the editor preview and `rutina_crear/editar`); per agent 12 automatic runs/hour and 100/day
  (`MAX_AUTOMATICAS_HORA/DIA`, in memory; over → `omitida` with the reason; «Ejecutar ahora» doesn't count).
  In a turn TRIGGERED by an untrusted mail/page/webhook, `rutina_crear/editar/borrar` and `pedir_a_agente`
  (category `automatizacion`) need approval; the person's own turns never ask for them.
- Queue order in the chat: when the worker pops an entry that waited, `agentes.marcar_envio` stamps
  `meta.tras` (the last message id at that moment) and emits `agente_mensaje_actualizado`; the UI orders by it
  and hides ids still in `cola`. Stop (`motor.parar(aid, devolver=True)`) DELETES the entries that never ran and
  emits `agente_cola` with `quitados` + `devolver` (the UI hands the person's text back to the composer).
- An acting tool waiting for the person to hand back the browser/desktop goes through `motor.espera_control(aid,
  fuente, esperando)`: the agent's `estado` is `esperando` and `agente_estado` carries `control` (fila ámbar,
  Bandeja, «Devolver el control»). A denied tool is noted in `turno['denegados']` → its step is `denegado`.
- «Silenciar 1 h» is server-side: `POST /api/rutinas/{rid}/silenciar {minutos}` pauses it with
  `cursor.silencio_hasta`; `vigilancias.tick` → `rutinas.reanudar_silenciadas` resumes it; DTO `silenciada_hasta`.
- Third-party text (webhook body, mail, page) reaches the agent wrapped as DATA (`<webhook-payload>`,
  `<correos-nuevos>`, `<cambio-de-pagina>`, `<datos>` for the filter, closing tags escaped) and those turns force
  approval for acting tools (`turno['terceros']`); approvals in unattended turns expire after 30 min
  (`EXPIRA_DESATENDIDO_S`).
- Agent turns never inherit a Jarvis pane's markers (`agentes._ENV_FUERA`: `JARVIS_TERMINAL_ID`, `TMUX*`, Claude
  Code session vars) — the swarm hooks must not fire inside them.
- Browser tool diet (`agentes_pc`): `navegador_ver` ≤60 elements (fields first), ≤2000 chars of text, a JPEG
  ≤1024 px wide (CDP `clip.scale`; x, y clicks are scaled back by `_escala`); acting tools return `texto_estado`
  (url, title, ≤30 renumbered elements) — the numbers valid are always the LAST list's.
- ⚙ → Computadora: «Tu pantalla» ships OFF (`_DEFECTO`); a key already saved in `agentes-computadora.json` wins.
- Mail: never `select()` without `readonly=True`, never fetch without `BODY.PEEK`, never `STORE`. imaplib/httpx in
  `asyncio.to_thread`. Page watches only reach PUBLIC IPs (stricter than core/ssrf: no LAN either).
- Secrets: the app password lives only in `data/conexiones/<id>/secreto` (0600, dir 0700); DTOs expose `clave_pista`.
  The webhook token is stored as sha256 only; the URL is returned once (create / regenerate).
- Tests: `test_cron.py`, `test_rutinas.py`, `test_vigilancias.py` (fake IMAP server class), `test_rutinas_api.py`.
