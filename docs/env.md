# Environment variables

Everything works without setting any of these. Put them in `plotspace/.env` or in `<data dir>/.env` (both stay out of git) and restart Jarvis. Default in parentheses.

## Server
| Variable | What it does |
|---|---|
| `JARVIS_HOST` / `JARVIS_PORT` (`127.0.0.1` / `3000`) | Where the `jarvis` command listens |
| `JARVIS_TOKEN` (automatic) | Whoever comes from outside this computer needs the token in `data/acceso-token`: another device, a tunnel, a reverse proxy. This computer's own browser never does. A value pins it (16 characters or more); `off` frees the devices of your own network, never the internet. See [Access from outside](#access-from-outside) |
| `JARVIS_ALLOWED_HOSTS` | Names Jarvis is also opened by, comma separated (`x.example.com`, `tower`). Needed when a proxy rewrites the `Host`; they always ask for the token, except LAN names with `JARVIS_TOKEN=off` |
| `JARVIS_DATA_DIR` (`data/`) | Where local state lives |
| `JARVIS_BACKUP_ESPEJO` | A second folder for the database backups |
| `JARVIS_MAX_BODY_MB` (256) / `JARVIS_MAX_VIDEO_MB` (200) | Upload limits |
| `JARVIS_UPSTREAM_CHECK` (on) | Look for new versions of Jarvis |
| `JARVIS_SELECTOR_NATIVO` | `off` = never open the system's folder dialog |
| `AUTO_PUSH` (off) | The server pushes new commits and bumps `VERSION` (the maintainer's machine) |

### Access from outside
Jarvis has terminals, so anyone who gets in can run commands on this computer. A request is free only when it comes straight from this computer: from loopback, asking for `localhost` or `127.0.0.1`, and with no proxy headers (`X-Forwarded-*`, `Forwarded`, `Via`, `X-Real-IP`, `CF-Connecting-IP`…). The rest gets a page to type the token, once per browser; scripts send it as `X-Jarvis-Token: <token>`.

- **A tunnel or a reverse proxy** (cloudflared, ngrok, Tailscale, Caddy, nginx, Traefik) in front of `127.0.0.1:3000` works without setting anything: open its address and type the token. It must pass WebSockets and either the original `Host` or an `X-Forwarded-For`; nginx passes neither unless you write `proxy_set_header Host $host;`. If your proxy already asks who you are, it can add the `X-Jarvis-Token` header itself.
- **A raw TCP forward** (`ssh -R`, a TCP tunnel, a port opened in the router towards loopback) looks exactly like this computer: Jarvis can't tell it apart. Don't expose Jarvis that way.
- **`JARVIS_TOKEN=off`** only counts for devices with a private address (LAN, Docker's bridge, a VPN) that talk to Jarvis directly by a private address or a LAN name in `JARVIS_ALLOWED_HOSTS` (`tower`, `jarvis.lan`). Through a proxy, by a public name or from a public address, the token is still required.

## Terminals and coordination
| Variable | What it does |
|---|---|
| `TERMINALES_ARRANQUE` (`shell`) | `shell`: a terminal opens as your login shell and the CLI is typed in it. `limpio`: the CLI is the program |
| `JARVIS_CLAUDE_FULLSCREEN` (on) · `JARVIS_CLAUDE_FULL_REPAINT` (on) · `JARVIS_PROMPT_SUGGESTIONS` (off) | How Claude Code draws inside Jarvis |
| `AUTO_ROTACION` (on) | Switch account when one hits its limit. The switch in Settings wins |
| `SENTINEL` (on) · `CODEX_WATCH` (on) · `MAILBOX_ENTREGA_IDLE` (on) | Task closure file · what Codex edits · deliver messages to idle agents |
| `ORQUESTADOR_MODEL` (`sonnet`) · `ORQ_CLI_TIMEOUT` (240) | The Jarvis chat's model and its limit in seconds |
| `MEMORIA_AUTOARCHIVO` (off) · `MEMORIA_CUARENTENA_DIAS` (60) | Archive project notes nobody reads |

## Agents and browser
| Variable | What it does |
|---|---|
| `JARVIS_CHROMIUM` | Which Chromium to use |
| `JARVIS_BROWSER_LOOPBACK` | `all` = the browser tab opens any local port, not only the servers Jarvis detected |
| `JARVIS_AGENTE_TIMEOUT` (3600) · `JARVIS_DELEGAR_TIMEOUT` (3000) | Longest turn of an agent, and of a task it hands to a terminal, in seconds |
| `JARVIS_AGENTES_ESPERA_CONTROL` (600) | How long an agent waits while you hold its computer |
| `JARVIS_AGENTES_RECIBOS` (on) | Keep a record of what each turn did |
| `JARVIS_AGENTES_CLAUDE` / `JARVIS_AGENTES_OPENCODE` | Another binary for the agents' engine (tests use fakes) |

## Voice
| Variable | What it does |
|---|---|
| `STT_MOTOR` (`parakeet`) | `parakeet` on this computer · `groq` (needs `GROQ_API_KEY`) · `whisper` (needs `pip install faster-whisper`) |
| `GROQ_STT_MODEL` (`whisper-large-v3-turbo`) | Groq's model |
| `WHISPER_IDLE_UNLOAD` (600) | Seconds without dictation before the model leaves memory; `0` never |
| `WHISPER_PRELOAD` (off) · `WHISPER_MODEL` (`small`) · `WHISPER_COMPUTE` (`float32`) | Whisper details. `turbo` needs 3 GB; `int8` is slower on CPUs without VNNI |
| `STT_WORKER` (on) | The model runs in its own process. `off` freezes the app while it loads |

## Debugging
`JARVIS_ACCESS_LOG` (uvicorn's access log) · `JARVIS_DIAG_STALL` (stack dumps when the event loop stalls, in `data/diag_stall.log`) · `QA_UA_OBSERVER` (on: a headless browser only watches).
