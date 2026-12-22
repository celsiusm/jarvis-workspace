# Jarvis Workspace

A local web app (localhost:3000) for running many AI coding CLIs at once on your own projects: Claude Code, Codex, OpenCode, Qwen, Antigravity, Grok, Cursor, Pi. Each one is real, in a tmux terminal: **terminals are the heart**. Chat is a second view of the same session, for who prefers it. Around them: what each one changed, saving and publishing it, running the project, a browser, the Jarvis chat that splits work among terminals, and persistent Agents with their own computer. The person may know nothing about git or code: simple beats complete.

**Before you touch a folder read its `AGENTS.md`**: [`frontend/`](frontend/AGENTS.md), [`plotspace/`](plotspace/AGENTS.md), `frontend/sections/<name>/`. Before styling, [`frontend/shared/DESIGN.md`](frontend/shared/DESIGN.md). Environment variables: [`docs/env.md`](docs/env.md). Each `CLAUDE.md` only imports the `AGENTS.md` beside it. Every session pays for this file: a line stays only if removing it causes mistakes.

## Commands
```bash
source venv/bin/activate
scripts/sandbox.sh 5790                  # your own Jarvis with a demo project; Ctrl+C removes it
python -m pytest plotspace/tests/ -q
for t in $(find frontend -path '*__tests__*' -name '*.test.js' | sort); do node "$t" || break; done
python -c "import plotspace.main"        # startup smoke, the check the updater runs
```
No build step, no linter. **Port 3000 is the person's running Jarvis**: never restart it, kill it or test on it (to look, add `?qa=1`: read-only).

## How to work
- Do the work directly: no spec or plan documents. Settle trade-offs yourself; ask only when the choice is the person's (visible behavior, product).
- Done means: tests first where there is logic, the whole suite green, and what you built used in a browser (skill `qa-browser-jarvis`).
- The screen says one thing once. Before adding a control, a counter or a label, look for the default that makes it unnecessary.
- UI text is Spanish (rioplatense, plain words) with its English translation. Code, comments, commits and docs: short English; a comment says why, not what changed.
- Name the CLIs Jarvis runs and nothing else: no other product of this kind in code, comments, docs or commits.

## Commits
- Small and by path: `git add <path…> && git commit -m "…"`. Never `add -A`, `commit -a`, `stash`, `reset --hard`, `clean -f`: others may have half-done work in this tree.
- **The person is the only author**: no `Co-Authored-By`, «Generated with», session links or tool names in commits, pull requests or files, whatever your CLI does by default.
- Conventional Commits with scope. People read the `feat:` and `fix:` subjects as update notes: write them for a person.
- Never `--no-verify` (it scans for secrets). Public repo: no names, emails or keys; tests build fake secrets by concatenation (`'sk-ant-' + …`).
- On the owner's machine: `main`, no branches, no push (the server pushes). In a fork: a branch and a pull request ([`CONTRIBUTING.md`](CONTRIBUTING.md)).

## Rules that break things when ignored
- **tmux, git, gh, Xvfb, xdotool from Python**: synchronous `subprocess.run` with a timeout, inside `asyncio.to_thread` from async code. `asyncio.create_subprocess_exec` with tmux hangs forever. uvicorn always with `--loop asyncio`.
- **Fixed stack**: FastAPI + SQLite; vanilla HTML/CSS/JS from `/static` (no framework, npm or CDN); tmux control mode + xterm.js as the only terminal engine; the Jarvis chat runs on the person's Claude subscription (`claude -p`), never a paid API key.
- **Never type into a terminal without looking at its screen**: an Enter on a question answers it for the person.
- **Design**: tokens and primitives only; no violet, pink, gradients, glow or glass; the Jarvis mark is not redrawn.
- **Secrets** stay in `data/` (0600) or `.env`: never in the browser, a terminal or git.
- **Removed on purpose, don't bring back**: status bar, counters of agents, inbox, a worktree per agent, native app, home page, kanban/workflows/task monitor, theme gallery, extensions viewer, Activity page, split browser, memory graph, spoken welcome, control of the person's own screen, CORS, `/login`.

`plotspace/protocolos/` is text Jarvis gives to agents in other people's projects: change it as carefully as code.

<!-- JARVIS_START -->
## Working inside Jarvis (generated: edit outside these markers)

Only for agents in a Jarvis terminal (`$JARVIS_TERMINAL_ID` is set). Otherwise skip this section.

- **Commit and push only when asked.** The person reviews your changes in Jarvis and publishes them.
- **Port `$JARVIS_PORT` is Jarvis.** Start servers on another one and stop only those you started.
- **Notes from earlier sessions** are in `.jarvis/memory/`: grep `INDEX.md` for your topic. Learned something the code doesn't show? Write or fix one short note there: `# Title`, one sentence with the fact, then details.

`.jarvis/jv status` (run it from the project's folder) lists the agents open right now. If there are others, they are editing these same files:

- Stay on this branch: don't switch, stash, reset or rebase.
- Edit the files they touch, never rewrite them. `.jarvis/jv claim "<path or name>"` keeps one for you, `jv ask "<agent>" "<question>"` waits for an answer, `jv msg` leaves a note.
- Asked to commit? `.jarvis/jv commit -m "<message>"` takes only your changes; `git add -A` takes everybody's.
<!-- JARVIS_END -->
