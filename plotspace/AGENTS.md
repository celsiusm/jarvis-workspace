# plotspace/ — map for agents

FastAPI + uvicorn. Organized by section in `routers/`.

```
plotspace/
├── main.py          # entrypoint: app, startup, mount /static, HTML routes. Command:
│                    #   python3 -m uvicorn plotspace.main:app --host 0.0.0.0 --port 3000
├── core/         # database, events, auth, ssrf, mantenimiento,
│                 # agent_live, agent_watch, dev_detect, fe_watch, mailbox,
│                 # puertos, stt_proc (STT worker in its own
│                 # process — NEVER load ML models in-proc: the GIL freezes the loop)
│   ├── orq_contexto.py # what the orchestrator sees each turn (terminals + pane, git, guide, events…)
│   ├── protocolo_proyecto.py # the ONE generated block in each project's CLAUDE.md/AGENTS.md
│   │                # (text: protocolos/jarvis.md — memory, jv, ports, task closure); strips the
│   │                # six old blocks (SKILLS/MEMORY/MAILBOX/PUERTOS/LIVE/LECCIONES) idempotently
│   ├── agentes.py   # persistent Agents: identity, chat, FIFO queue, turns (claude or opencode), approvals, team
│   ├── agentes_motores.py # the engines: claude / opencode argv+env+inline config, model list, LectorOpenCode (pure)
│   ├── agentes_opencode_plugin.js # OpenCode plugin: tool.execute.before → Jarvis approval cards (ONE export)
│   ├── agentes_flujo.py / agentes_herramientas.py / agentes_pc.py / agentes_mcp.py
│   │                # stream-json → chat (pure) · MCP tools · its browser + desktop · stdio MCP bridge (stdlib, run by path)
│   ├── orq_cli.py   # claude -p headless transport (prompt via stdin, stream-json parser)
│   ├── database.py  # SQLite WAL (DB_PATH → data/jarvis.db), get_db(), init_db(), purgar_task_events()
│   ├── events.py    # EventBroadcaster (WebSocket per project_id), singleton `broadcaster`
│   └── auth.py      # token-gate + host_permitido/origen_permitido (anti rebinding/CSWSH)
├── routers/         # one router per section (19): orchestrator, terminals, agentes,
│   │                # projects, projects_files, plugins, voice, workspace,
│   │                # memory, tasks (/api/agentes + /api/actividad for the sidebar), browser,
│   │                # review, live, system, cuentas, fs, fondo
│   ├── orchestrator.py   # /api/orchestrator/* chat + actions (spawn agents with tarea, enviar_prompt)
│   ├── agentes.py        # /api/bots/* persistent Agents + /ws/bots/{id}/pantalla + the agents' MCP bridge endpoints
│   ├── terminals.py      # /api/terminals/* + tmux + task closure (_procesar_keyword_evento, called by the sentinel)
│   ├── projects.py       # /api/projects/*
│   ├── fondo.py          # /api/fondo: the custom Glass-mode background image (validated by magic bytes, data/fondo/)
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

## Verification
`python3 -c "import plotspace.main"` + run the suite: `python -m pytest`
(or `for t in plotspace/tests/test_*.py; do python3 "$t"; done`).
