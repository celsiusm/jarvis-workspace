<div align="center">

# Jarvis Workspace

Run AI coding agents in parallel, see what they change and ship it. On your machine, with your own accounts.

[![License](https://img.shields.io/badge/license-MIT-22c55e.svg)](LICENSE)
![Python](https://img.shields.io/badge/python-3.11+-3b82f6.svg)
![Platforms](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20WSL2-64748b.svg)

**[Install · Linux / macOS](#linux--macos)** &nbsp;·&nbsp; **[Install · Windows](#windows)**

</div>

Jarvis is a web app that runs on `localhost`. You open a project and get live terminals
side by side: Claude Code, Codex, OpenCode, Qwen Code, Antigravity, Grok Build, Cursor,
Pi or a plain shell, each in its own tmux session. All of them work on the project's
current branch. Jarvis keeps track of who edits what, runs your project next to them, and
takes the result to GitHub: commit, pull request, checks, merge and release, from one button.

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
  <img src="docs/images/workspace.png" alt="Jarvis with several agents working in terminals and the Changes panel showing what each one wrote" width="920">
</p>

## What's inside

- **Terminals.** Up to 12 per project, tiled to fill the window, or one at a time in Focus
  view. Say what you want done, pick who does it and the task reaches the agent when it is
  ready. They are tmux sessions, so they survive a browser reload or a server restart.
- **Run.** Jarvis finds how your project starts (npm, uv, make, docker compose…) and runs it in
  the background, without taking a terminal's place. When it's up, its port is one click away.
- **Browser.** A real Chromium running on the server, shown in a panel: your project or any
  site, in desktop, tablet and phone sizes. Something looks wrong? Send the agent a screenshot
  with the page's errors.
- **Changes.** What changed in the project, grouped by the agent that wrote it. Comment on a
  line and the comments go back to that agent.
- **Publish.** Choose what goes in, let Jarvis suggest the message, and save it, push it or
  open a pull request. The pull request is made without switching branches, so nobody's
  work in progress moves. Watch its checks, hand a failing one to an agent, merge, and
  publish a version with its notes. It uses the GitHub CLI if you have it.
- **Coordination between agents.** Each project gets a short protocol in its `AGENTS.md`: a
  shared memory folder, a helper (`.jarvis/jv`) to claim files and leave messages for other
  agents, and a way to say "done". Jarvis warns when two agents touch the same file.
- **The Jarvis chat.** Describe what you want and Jarvis plans it, opens terminals and
  hands each agent its task. It runs on your Claude subscription through Claude Code
  (`claude -p`), so it needs Claude Code installed and logged in.
- **Agents.** Persistent assistants with their own chat, memory and **computer**: a browser, a
  terminal and files on a separate screen that you can watch and take over. By default they
  only touch their own computer, not yours. Automate them: at a time, when a mail arrives,
  when a page changes, or when a URL is called. They run on Claude Code or OpenCode with the
  AI companies you connect (subscriptions, API keys, OpenCode's free models, or local models
  via Ollama or LM Studio).
- **Inbox.** Everything that is waiting for you, in one list you can answer from, and what
  each agent finished.
- **Accounts.** Several logins per CLI, switch between them without logging in again,
  usage bars, and automatic rotation to the next account when one hits its rate limit.
- **Voice.** Hold a key (Left Alt by default) and talk: the text goes to the terminal or
  chat you are pointing at.
- **Files and editor.** A file tree with git status and a code editor next to the
  terminals. `file:line` links in terminal output open there.

<p align="center">
  <img src="docs/images/preview.png" alt="The project running in the browser panel next to the terminals" width="920">
</p>

<p align="center">
  <img src="docs/images/agents.png" alt="A persistent agent, its chat and its own computer" width="920">
</p>

## Requirements

- Linux, macOS, or Windows 10/11 with WSL2
- Python 3.11 or newer, tmux, git
- ffmpeg, for voice dictation
- For the browser panel and the Agents' computer, Playwright's Chromium:
  `python -m playwright install chromium` inside Jarvis's virtual environment. On Linux the
  Agents' computer also uses Xvfb, openbox and bubblewrap (Settings → Agents tells you what is
  missing and how to install it)
- [GitHub CLI](https://cli.github.com) (optional), to open and merge pull requests from Jarvis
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
2. **Add a project**: open a folder on your computer, paste a GitHub link or start from scratch.
3. **Say what you want done** and choose who does it. If that CLI isn't installed, Jarvis
   shows the install command. Or ask the Jarvis chat (`Ctrl+J`) to split the work for you.
4. **Run** the project to see it, and open **Changes** to see what each agent wrote.
5. **Publish**.

Your CLI logins are detected automatically. Settings → Accounts and models lets you add more
accounts per CLI and see where Jarvis looked if one is missing.

## Keyboard

| Shortcut | Action |
|---|---|
| `Ctrl+K` | Command palette: projects, agents, terminals, actions |
| `Ctrl+\` | New terminal |
| `Ctrl+T` | New project |
| `Ctrl+J` | Jarvis chat |
| `Ctrl+P` | Show or hide the side panel (Browser, Changes, Files, Jarvis) |
| `Ctrl+E` | Files and editor |
| `Ctrl+Shift+F` | One terminal in full size, or all of them |
| `Ctrl+Shift+←` / `→` | Previous or next terminal |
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

- one block, between `<!-- JARVIS_START -->` and `<!-- JARVIS_END -->`, in `AGENTS.md`, and in
  `CLAUDE.md` if it doesn't import `AGENTS.md` (both created if missing). Everything outside
  the markers is left alone.
- a `.jarvis/` folder (the `jv` helper, shared memory notes, coordination files) and a
  `.workspace/` folder (terminal snapshots)
- the runtime files among those to the project's `.git/info/exclude` (your `.gitignore` isn't
  touched)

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
- GitHub, through `git` and the GitHub CLI, when you publish or while a pull request is open
- Google Translate, only when you turn on "translate dictation to English"

Everything else is the CLIs and Agents you run talking to their own providers, the pages
you open in the browser panel, and the mailboxes or pages you ask an Agent to watch.

## Security

Jarvis runs commands on your computer, so anyone who can reach it can too.

- It listens on `127.0.0.1` only. `--host 0.0.0.0` opens it to your network, on purpose.
- Whatever comes from outside this computer needs an access token (stored in
  `data/acceso-token`): another device, a tunnel or a reverse proxy. This computer's own
  browser doesn't. How to do it safely: [docs/env.md](docs/env.md#access-from-outside).
- Requests that change something, and every WebSocket, must come from Jarvis's own page.
  Other sites, and pages on other local ports, can't drive it or read its API.
- Agents that the Jarvis chat launches run Claude Code with
  `--dangerously-skip-permissions`, because nobody is there to approve each step. The
  terminals you open yourself use each CLI's normal permission prompts.
- Agents work inside their own computer unless you give them more. Settings → Agents says
  honestly when this machine lacks what it takes to isolate them; then they ask before each
  command.

See [SECURITY.md](SECURITY.md) to report a vulnerability.

## Voice

Dictation runs locally by default with the
[parakeet-tdt-0.6b-v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) model (int8,
CPU), downloaded the first time you use it. With a free [Groq](https://console.groq.com)
key (Settings → Voice) dictation goes to Groq's Whisper instead: faster, and no local CPU
use. Engines and keys can also be set in the
environment: see [docs/env.md](docs/env.md).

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

`scripts/sandbox.sh` starts an isolated copy to try your changes. [CONTRIBUTING.md](CONTRIBUTING.md)
has the rest; `AGENTS.md` has the rules and the map for the agents that work on this repository.

## License

[MIT](LICENSE) © 2026 Jarvis Workspace contributors
