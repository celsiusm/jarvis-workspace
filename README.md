<div align="center">

# Jarvis Workspace

A local cockpit for running AI coding agents in parallel, on your machine, with your own accounts.

[![License](https://img.shields.io/badge/license-MIT-22c55e.svg)](LICENSE)
![Python](https://img.shields.io/badge/python-3.11+-3b82f6.svg)
![Platforms](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20WSL2-64748b.svg)

**[Install · Linux / macOS](#linux--macos)** &nbsp;·&nbsp; **[Install · Windows](#windows)**

</div>

Jarvis is a web app that runs on `localhost`. You open a project and get live terminals
side by side: Claude Code, Codex, OpenCode, Qwen Code, Antigravity, Grok Build, Cursor,
Pi or a plain shell, each in its own tmux session. All of them work on the project's
current branch. Jarvis keeps track of who edits what, shows every change grouped by the
agent that made it, and lets you commit one agent's work at a time.

Jarvis does not ship any AI model or CLI. You install the CLIs you want and log in with
your own accounts; Jarvis runs them.

## Install

### Linux / macOS

macOS needs [Homebrew](https://brew.sh).

```bash
curl -fsSL https://raw.githubusercontent.com/celsiusm/jarvis-workspace/main/install.sh | bash
```

This clones the repository to `~/jarvis-workspace`, creates a virtual environment,
installs the dependencies, puts a `jarvis` command in `~/.local/bin` and opens
`http://127.0.0.1:3000`. Options: `--dir PATH`, `--no-start`, `--dry-run`.
Details: [Linux](docs/install/linux.md) · [macOS](docs/install/macos.md).

### Windows

In PowerShell:

```powershell
irm https://raw.githubusercontent.com/celsiusm/jarvis-workspace/main/install.ps1 | iex
```

Jarvis runs inside WSL2. The script installs WSL and Ubuntu if needed (one reboot), runs
the Linux installer inside it and leaves a `Jarvis.bat` launcher on your Desktop. Keep your
projects in the Linux filesystem (`~/…`), not under `/mnt/c`.
Details: [Windows](docs/install/windows.md).

<p align="center">
  <img src="docs/images/workspace.png" alt="Jarvis with three terminals (a dev server, a test run and git log) and the Review panel showing a diff" width="920">
</p>

## What's inside

- **Terminals.** Up to 12 per project, tiled to fill the window. They are tmux sessions,
  so they survive a browser reload or a server restart. **New terminal** (`Ctrl+\`)
  lists the supported CLIs; the ones you don't have yet show their install command.
- **Coordination between agents.** Each project gets a small protocol in its `CLAUDE.md`
  and `AGENTS.md`: a shared memory folder, a helper (`.jarvis/jv`) to claim files and leave
  messages for other agents, and a way to say "done". Jarvis warns when two agents touch
  the same file.
- **Review.** What changed in the project, grouped by the agent that wrote it, with a diff
  per file. Commit a whole group or a selection; a commit for one agent takes only that
  agent's hunks.
- **Files and editor.** A file tree with git status and a code editor next to the
  terminals. `file:line` links in terminal output open there.
- **Web Preview.** A real Chromium running on the server, shown in a panel: it loads any
  site, and the dev servers your agents start are detected and opened with one click.
  Desktop, tablet and phone sizes, up to four tabs side by side.
- **The Jarvis chat.** Describe what you want and Jarvis plans it, opens terminals and
  hands each agent its task. It runs on your Claude subscription through Claude Code
  (`claude -p`), so it needs Claude Code installed and logged in.
- **Agents.** Persistent assistants with their own chat and memory. They can run on
  Claude Code or OpenCode with the AI providers you connect in Settings → Models
  (subscriptions, API keys, OpenCode's free models or local models via Ollama or
  LM Studio). Give them routines (a schedule, a one-off time or a webhook), have them
  watch a mailbox or a web page, and let them use their own browser, a virtual desktop
  (Linux) and, only if you allow it, your screen. They ask before running commands or
  changing files, unless you tell them not to.
- **Accounts.** Several logins per CLI, switch between them without logging in again,
  usage bars, and automatic rotation to the next account when one hits its rate limit.
- **Voice.** Hold a key (Left Alt by default) and talk: the text goes to the terminal or
  chat you are working in.
- **Inbox and Activity.** Every terminal or agent that is waiting for you, in one list
  you can answer from, plus a timeline of finished tasks, errors and commits.

<p align="center">
  <img src="docs/images/preview.png" alt="The Web Preview panel showing a local dev server next to the terminals" width="920">
</p>

<p align="center">
  <img src="docs/images/agents.png" alt="A persistent agent with two routines: a weekday schedule and a webhook" width="920">
</p>

## Requirements

- Linux, macOS, or Windows 10/11 with WSL2
- Python 3.11 or newer, tmux, git
- ffmpeg, for voice dictation
- For the Web Preview and the Agents' browser, Playwright's Chromium:
  `python -m playwright install chromium` inside Jarvis's virtual environment
  (Settings → Computer → Diagnose tells you what is missing)
- The agent CLIs you want to use, installed and logged in

## Other ways to install

**A server, NAS or Unraid:** use the [Docker image](docs/install/docker.md).

**From a clone:**

```bash
git clone https://github.com/celsiusm/jarvis-workspace && cd jarvis-workspace
python3 -m venv venv && source venv/bin/activate
pip install -r plotspace/requirements.txt
pip install -e .        # the `jarvis` command
jarvis
```

Jarvis runs from its git checkout (it serves `frontend/` and the hook scripts from
there and updates itself with git), so install it with `pip install -e .`, not as a
regular package.

## First run

1. Run `jarvis`. It opens `http://127.0.0.1:3000` in your browser.
2. **Add a project**: pick a folder on your computer or paste a GitHub link to clone it.
3. **Open a terminal** (`Ctrl+\`) and pick a CLI. If it isn't installed, the list shows
   the install command.
4. Give each agent its task, or ask the Jarvis chat (`Ctrl+J`) to split the work for you.
5. Open **Review** to see what changed and commit it.

Your CLI logins are detected automatically. Settings → Accounts & usage lets you add more
accounts per CLI and see where Jarvis looked if one is missing.

## Keyboard

| Shortcut | Action |
|---|---|
| `Ctrl+K` | Command palette: projects, agents, terminals, actions |
| `Ctrl+\` | New terminal |
| `Ctrl+T` | New project |
| `Ctrl+J` | Jarvis chat |
| `Ctrl+P` | Show or hide the side panel (Browser, Jarvis, Review, Files) |
| `Ctrl+E` | Files and editor |
| `Ctrl+Shift+P` | Go to file |
| `Ctrl+.` | Switch between the project and your Agents |
| `Ctrl+B` | Collapse the sidebar |
| `Ctrl+,` | Settings |
| `Ctrl+1` … `Ctrl+9` | Jump to project 1–9 |
| Hold `Left Alt` | Dictate (change the key in Settings → Voice) |

Port 3000 belongs to Jarvis. Have your dev servers use another one (5000–5999 or 8081–8999).

## What Jarvis writes on your machine

**Its own data** lives in `data/` inside the checkout (or in `JARVIS_DATA_DIR`): the
SQLite database, CLI account snapshots and API keys you add (files with mode 0600), the
Agents' folders and browser profiles, and logs. Nothing in `data/` is committed. Every 30
minutes the database is backed up to `~/.jarvis-backups`.

**In each project you add**, Jarvis writes:

- one block, between `<!-- JARVIS_START -->` and `<!-- JARVIS_END -->`, in `CLAUDE.md` and
  `AGENTS.md` (created if missing). Everything outside the markers is left alone.
- a `.jarvis/` folder (the `jv` helper, shared memory notes, coordination files) and a
  `.workspace/` folder (terminal snapshots)
- the runtime files among those to the project's `.gitignore`

**Hooks in your CLI settings.** To know which files each agent edits and when it finishes,
Jarvis installs hooks for the CLIs it supports when it starts:

| CLI | File |
|---|---|
| Claude Code | `~/.claude/settings.json` (SessionStart, PreToolUse, PostToolUse, Stop) |
| OpenCode | a plugin in `~/.config/opencode/plugin/` |
| Qwen Code | `~/.qwen/settings.json` |
| Antigravity | `~/.gemini/config/hooks.json` |

The hooks call scripts in your Jarvis checkout and do nothing when the CLI runs outside a
Jarvis terminal. Codex gets no hook: Jarvis reads its session logs in `~/.codex/sessions`.
To remove the hooks, delete the entries that point at your Jarvis checkout from those
files.

**Network.** Jarvis itself only reaches out for:

- updates, from this GitHub repository
- the local speech model (from Hugging Face) the first time you dictate, or Groq if you
  add a Groq key
- your linked accounts' usage numbers, from each provider's own endpoints
- the optional spoken greeting (Microsoft Edge text-to-speech)
- Google Translate, only when you turn on "translate dictation to English"

Everything else is the CLIs and Agents you run talking to their own providers, the pages
you open in the Web Preview, and the mailboxes or pages you ask an Agent to watch.

## Security

Jarvis runs commands on your computer, so anyone who can reach it can too.

- It listens on `127.0.0.1` only. `--host 0.0.0.0` opens it to your network, on purpose.
- Requests from another machine need an access token (printed at startup, stored in
  `data/acceso-token`). Requests from the same machine don't.
- Requests that change something, and every WebSocket, must come from Jarvis's own page.
  Other sites, and pages on other local ports, can't drive it or read its API.
- Agents that the Jarvis chat launches run Claude Code with
  `--dangerously-skip-permissions`, because nobody is there to approve each step. The
  terminals you open yourself use each CLI's normal permission prompts.

See [SECURITY.md](SECURITY.md) to report a vulnerability.

## Voice

Dictation runs locally by default with the
[parakeet-tdt-0.6b-v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) model (int8,
CPU), downloaded the first time you use it. With a free [Groq](https://console.groq.com)
key (Settings → Voice) dictation goes to Groq's Whisper instead: faster, and no local CPU
use. Engines and keys are set with `STT_MOTOR` and `GROQ_API_KEY`; see `.env.example`.

## Updating

Jarvis checks this GitHub repository a few minutes after it starts and then every 6 hours.
When a new version is available, an **Update available** row appears at the bottom of the
sidebar. Clicking it fast-forwards your checkout (`git pull --ff-only`; it refuses and touches
nothing if you have local changes) and restarts Jarvis in place. The new code is
started once as a test first; if it fails, the running version stays and you see the
error. Your terminals keep running through the restart.

## Development

The backend is Python (FastAPI + uvicorn), the frontend is plain HTML, CSS and JavaScript
served as static files: no build step and no npm. Run the tests with:

```bash
source venv/bin/activate
python -m pytest plotspace/tests/ -q
for t in $(find frontend -path '*__tests__*' -name '*.test.js' | sort); do node "$t" || break; done
```

[CONTRIBUTING.md](CONTRIBUTING.md) has the rest. `CLAUDE.md` maps the architecture for the
agents that work on this repository.

## License

[MIT](LICENSE) © 2026 Jarvis Workspace contributors
