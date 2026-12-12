# CLAUDE.md

Guidance for AI coding agents working in this repository.

## What this project is
Local web workspace (localhost:3000) for running many AI coding agents in parallel: CLI agents (Claude Code, Codex, OpenCode, Qwen, Antigravity, Grok, Cursor, Pi) in tmux terminals per project, plus **persistent Agents** (chat, routines, watchers, their own browser/desktop). The «Jarvis» chat orchestrates terminals on the Claude SUBSCRIPTION (`claude -p` headless, `core/orq_cli.py`) — zero paid API tokens. **All agents work directly on the project's main branch** (here `main`; no worktrees, no feature branches): they coordinate through `.jarvis/jv` and by editing disjoint files.

> This file loads in EVERY session of EVERY agent: keep it short and actionable. Detail lives where it's needed and loads on demand: **`frontend/CLAUDE.md`** (shell, sections, design rules), **`plotspace/CLAUDE.md`** (backend subsystems, tmux engine, WS events, env vars), each folder's `AGENTS.md`, and the shared memory `.jarvis/memory/`. Before adding here, ask whether it belongs there.

## Way of working
Run requests **directly**: no spec, design doc or plan in `docs/`. Resolve design trade-offs yourself; ask the user ONLY when the decision is genuinely theirs (visible behavior, product choice). Quality is non-negotiable: TDD, run the WHOLE suite and verify before calling anything done.

## Commits
- Commit ONLY your files, explicitly: `git add <path…> && git commit -m "…"`, or `.jarvis/jv commit -m "…"` (only YOUR hunks). **Never `git add -A` / `git commit -am`** — every agent shares this working tree, and `git status` shows everyone's half-done work. A PreToolUse hook (`scripts/jarvis_ops_hook.py`) denies those and the other tree-wide destroyers (`stash`, `reset --hard`, `clean -f`, discarding `checkout`/`restore`).
- **Commit early and small**: only HEAD is safe in a shared tree.
- **Conventional Commits** with scope (`feat:` / `fix:` / `refactor:`): the in-app «Update available» list is built from commit subjects; `chore:`/`wip` are filtered out as noise.
- **Public repo**: never put a `Claude-Session:` line or any claude.ai session URL in commits, PRs or comments. A `Co-Authored-By:` trailer is fine.
- **Don't `git push`**: on the owner's box the server auto-pushes new commits (`AUTO_PUSH=on`).
- Before editing a file another agent may have touched: `git log --oneline -- <file>` and build on top of recent work. Going to edit a key file with no owner? `.jarvis/jv claim <file>` first.
- The pre-commit hook (`scripts/guard_propiedad.py`) blocks staging a file another agent owns in `LIVE.md`; if you have their OK, exempt only that file with `GUARD_OK="path" git commit …`. **Never `--no-verify`** (it also disables the secret scanner).

## Development commands

```bash
source venv/bin/activate
pip install -r plotspace/requirements.txt
# Start (from the repo root). --loop asyncio is MANDATORY (uvloop stalls ~400 ms periodically → typing hiccups)
python3 -m uvicorn plotspace.main:app --host 127.0.0.1 --port 3000 --loop asyncio --no-access-log

# Verify BACKEND changes without restarting — agents NEVER restart the server (the user applies updates
# from the sidebar's «Actualización lista · Ver»; never pkill uvicorn):
python -m pytest plotspace/tests/ -q
python -c "import plotspace.main"     # startup smoke (same as the updater's canary)

# Frontend: no build; bump ?v=N of the <script>/<link> you changed in frontend/shell/workspace.html.
# Run ALL tests before calling a change good:
for t in $(find frontend -path '*__tests__*' -name '*.test.js' | sort); do node "$t" || break; done
python -m pytest plotspace/tests/ -q
```

No build step, no linter. Tests: pure Node suites (native `assert`, UMD `_pure` pattern) + pytest. **Browser QA: always add `?qa=1`** (read-only observer that doesn't steal or resize the user's terminal attach); use a port other than 3000 for a sandbox server.

## Fixed stack — don't change without asking
- **Backend**: Python + FastAPI + uvicorn. **DB**: SQLite `data/jarvis.db` (WAL), tables created by `init_db`.
- **Frontend**: vanilla HTML/CSS/JS served by FastAPI at `/static` (no frameworks, no npm); vendored xterm.js 5.3 + Inter + JetBrains Mono (no CDN).
- **Terminals**: tmux sessions `jarvis_{terminal_id}` attached via tmux control-mode, xterm.js the only emulator.
- **Orchestrator**: subscription only (`claude -p`, model `sonnet`, read-only tools); no paid-API engine.
- **Voice**: local parakeet (onnx-asr) by default, Groq optional; the model runs in a worker process.
- **Platform**: Linux, macOS, Windows via WSL2. tmux required.

## Map
- `plotspace/` — backend: `main.py` (entrypoint + lifespan), `cli.py` (`jarvis` command), `core/` (domain), `routers/` (one per area), `protocolos/` (project protocol text, CLI list), `tests/`. Details: `plotspace/CLAUDE.md`.
- `frontend/` — `shell/` (`workspace.html` at `/workspace`, `workspace.js` glue, `modo.js`, `paleta.js`), `shared/` (design system, i18n, helpers), `sections/<x>/` (one per feature). Details: `frontend/CLAUDE.md`.
- `scripts/` — commit/guard/hook tooling (`jv.py`, `guard_propiedad.py`, `jarvis_ops_hook.py`, `scan_secretos.py`, `setup-hooks.sh`). Installers: `install.sh`, `install.ps1`, `docker/`, `docs/install/`.
- `data/` — local state, gitignored (`JARVIS_DATA_DIR` moves it).

**Removed by decision — don't reintroduce** (history in git): native Windows app / Rust engine / `desktop/` / any non-tmux terminal engine; the home page; Radio; Mobile Studio; Tasks monitor; workflow engine and kanban; Command Deck; swarm overlay; Discord; the 24 themes, Tonality, Liquid Glass, custom backgrounds; the Memory graph/overlay; launcher counters/layouts/templates; Monaco dock editor and `/editor`; iframe preview; the orchestrator's `api` engine; memory lessons/hardening/promotion; `.workspace/STATE.md`; per-terminal logs; the terminal History modal; the `brand/` logo kit (the app keeps the ORIGINAL Jarvis icon — sidebar mark, `shared/icons/jarvis-mark.png`, favicon — don't swap it); Monaco and its CDN loader (Review uses its text diff; no CDN dependencies at all); CORS (the UI is same-origin — re-adding it lets any local page read the API); the `/login` route; the global memory seed; faster-whisper as a default dependency.

## Critical implementation rules
- **tmux/git from Python**: always synchronous `subprocess.run` (inside `asyncio.to_thread` from async code). `asyncio.create_subprocess_exec` with `tmux new-session -d` hangs forever (inherited FDs). Same for Xvfb/xdotool/import/powershell; Popen only for long-lived processes.
- **Circular import** `routers/orchestrator.py` ↔ `routers/terminals.py`: import lazily inside the function body.
- **Design system (frontend)**: tokens only (`var(--ob-*)`… from `shared/tokens.css`) — never hardcoded hex/rgb/oklch; primitives from `shared/controls.css`; floats only via `shared/ui.js`; tooltips via `data-tip`; icons via `icon()`, never emojis; no gradients/glows/backdrop-filter in chrome; no violet/pink. Read `frontend/shared/DESIGN.md` before styling.
- **App zoom**: viewport units don't follow it — use `var(--jw-vh, 100vh)` / `var(--jw-vw, 100vw)`, never bare `vh`/`vw`; container queries for width-adaptive layout. Never animate panel width/height next to a live terminal.
- **i18n ES⇆EN**: new UI text goes into `shared/i18n-dict.js`; server-born text via `core/idioma_ui.L(es, en)`.
- **Paths**: `os.path.join()`. `ANTHROPIC_API_KEY` never reaches terminal panes (agents use their own credentials).
- **Cache busting**: bump `?v=N` in `workspace.html` for every JS/CSS you change.

## Anti-leak lock
API keys/tokens never go to the repo. `scripts/scan_secretos.py` (run by `.githooks` pre-commit and pre-push; enable after cloning with `bash scripts/setup-hooks.sh`) detects provider formats and the real values of local secrets (`.env`, `data/cli-accounts/`, `data/conexiones/*/secreto`, `data/proveedores.json`). In tests, build fake secrets by concatenation (`'sk-ant-' + …`). Local secrets live in `plotspace/.env` / `<data dir>/.env` — never commit them.

<!-- JARVIS_START -->
## Jarvis workspace (generated by Jarvis — edit outside these markers)

Other agents share this working tree with you. Three rules:

**1. Shared memory.** `.jarvis/memory/` holds what agents learned about this project. Before a task, grep the index for your topic (`grep -i "<topic>" .jarvis/memory/INDEX.md`) — don't read it whole — and open what matches. Learned something the next agent needs? Save ONE short note as `.jarvis/memory/<kebab-slug>.md` with frontmatter `titulo`, `tags: [...]`, `categoria` (one of `terminales`, `ui`, `swarm`, `diseno`, `preview`, `cuentas`, `voz`, `desktop`, `entorno`, `producto`), `resumen` (one line), `creado`, `actualizado`, `autor`, `estado: vigente`. Update an existing note instead of adding a twin; a removed feature's note gets `estado: lapida`. Never edit INDEX.md (Jarvis rebuilds it). When a note and the code disagree, the code wins — fix the note.

**2. Coordinate with `.jarvis/jv`** (don't read state files):

    .jarvis/jv estado                   who is touching what, and what arrived for you
    .jarvis/jv claim "<file|symbol>"    reserve your zone before editing (by name, not line)
    .jarvis/jv msg "<agent>" "<text>"   leave a note (does NOT wake them)
    .jarvis/jv ask "<agent>" "<text>"   ask and wait (wakes them; so does a msg starting HANDOFF)
    .jarvis/jv inbox                    your unread messages
    .jarvis/jv commit -m "<message>"    commit ONLY your hunks

Address agents by their exact terminal name. Never overwrite a whole file another agent is editing, never delete what someone else claimed, never `git add -A` / `git commit -am`, never wait for someone else's commit (`jv commit` takes only yours), and commit your finished work before closing the task.

**3. Ports.** 3000 is Jarvis — never use it. Check `ss -tlnp`, pick a free port (5000-5999 or 8081-8999) and pass it explicitly. Never kill a process on a port you didn't start.
<!-- JARVIS_END -->
