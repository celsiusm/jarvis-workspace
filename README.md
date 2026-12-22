<div align="center">

# Jarvis Workspace

Run many AI coding tools at once on your own projects, see what each one changed, and publish it.<br>
It runs on your computer, in your browser, with the accounts you already have.

[![License](https://img.shields.io/badge/license-MIT-22c55e.svg)](LICENSE)
![Python](https://img.shields.io/badge/python-3.11+-3b82f6.svg)
![Platforms](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20WSL2-64748b.svg)

**[Install on Linux / macOS](#linux--macos)** &nbsp;·&nbsp; **[Install on Windows](#windows)** &nbsp;·&nbsp; **[Docker](docs/install/docker.md)**

</div>

You open a project (a folder) and get real terminals side by side: Claude Code, Codex, OpenCode,
Qwen Code, Antigravity, Grok Build, Cursor, Pi or a plain shell. Jarvis doesn't include any of
those tools or any AI model: you install the ones you want and sign in with your own accounts.

## Install

### Linux / macOS

macOS needs [Homebrew](https://brew.sh).

```bash
curl -fsSL https://raw.githubusercontent.com/celsiusm/jarvis-workspace/main/install.sh | bash
```

It clones this repository to `~/jarvis-workspace`, installs what it needs, adds a `jarvis` command
in `~/.local/bin` and opens `http://127.0.0.1:3000`. Options: `--dir PATH`, `--no-start`,
`--dry-run`. Details: [Linux](docs/install/linux.md) · [macOS](docs/install/macos.md).

### Windows

In PowerShell:

```powershell
irm https://raw.githubusercontent.com/celsiusm/jarvis-workspace/main/install.ps1 | iex
```

Jarvis runs inside WSL2. The script installs WSL and Ubuntu if they are missing (one reboot) and
leaves a `Jarvis.bat` on your Desktop. Keep your projects in the Linux filesystem (`~/…`), not
under `/mnt/c`. Details: [Windows](docs/install/windows.md).

<p align="center">
  <img src="docs/images/workspace.png" alt="A project with several terminals, and the Changes panel with what each one wrote" width="920">
</p>

## First run

1. Run `jarvis`. Your browser opens it.
2. **Open a project**: a folder of your computer, a GitHub link, or an empty one.
3. **Say what you want done** and choose who does it. If that tool isn't installed, Jarvis offers
   to install it. Leave the text empty to just open a terminal.
4. When it ends, **Changes** (the panel on the right) shows what it wrote. **Run**, in the title
   bar, starts your project.
5. **Save** keeps a version on your computer; with a GitHub repository the button says **Publish**.

The first time, Jarvis speaks your browser's language (English or Spanish). Settings → General
changes it.

## What you can do

**Work with several AIs at once.** Up to 12 terminals per project, all in view or one at a time.
Each one tells you, on its header and in the list on the left, when it is working, when it ended
and when it needs you. They keep running if you close the browser or restart Jarvis, and a
terminal you close by mistake comes back.

**Terminal or Chat.** Claude Code and Codex can be read in two ways, and you switch whenever you
want: the terminal as it is, or the same session as a conversation with a text box. Nothing
restarts, and their earlier conversations can be picked up again. With the other tools the text box
sits under the terminal.

**See and save the changes.** Changes are grouped by who wrote them. Comment on a line and the
comment goes to that terminal. Discard a file and you can undo it for a week. **Save** and
**Publish** say in plain words what is going to happen: a version, a pull request, or a release.
A pull request is made without switching branches, so nobody's work in progress moves.

**Run your project.** Jarvis finds how it starts (npm, uv, make, docker compose…), runs it in the
background and opens it in the built-in browser, a real Chromium. If something looks wrong, send
a screenshot with the page's errors to a terminal.

**Jarvis, the chat.** Say what has to be done and Jarvis splits it among terminals and opens the
ones it needs. It uses your Claude subscription through Claude Code, so it needs Claude Code
installed and signed in.

**Agents.** Assistants that stay: each one has its own chat, its memory and its own computer (a
screen with a browser, a terminal and files) that you can watch and take over. They can work
alone: at a time, when a mail arrives, when a page changes or when a URL is called. They run on
Claude Code or on OpenCode with the companies you connect (API keys, free models, or local ones
with Ollama or LM Studio).

**Also:** files with search and an editor · several accounts per tool, with how much is used and
an automatic switch when one reaches its limit · dictation, on your computer by default.

<p align="center">
  <img src="docs/images/preview.png" alt="The project running in the built-in browser, next to the terminals" width="920">
</p>

<p align="center">
  <img src="docs/images/agents.png" alt="An agent: its conversation, and its automations and computer in the panel" width="920">
</p>

## Keyboard

They work with a terminal focused too. On a Mac, `⌘` works as `Ctrl`.

| Shortcut | What it does |
|---|---|
| `Ctrl+K` | Search: projects, terminals, agents, actions |
| `Ctrl+P` | Go to a file |
| `Ctrl+\` | New terminal (you can change this key) |
| `Ctrl+Shift+F` | All the terminals, or one |
| `Ctrl+Shift+←` / `→` | Previous or next terminal |
| `Ctrl+Shift+G` | Find in the terminal |
| `Ctrl+Shift+E` | Show or hide the panel |
| `Ctrl+Shift+B` | Fold or unfold the list |
| `Ctrl+Shift+J` | Talk to Jarvis |
| `Ctrl+Shift+O` | Open a project |
| `Ctrl+1` … `Ctrl+9` | Go to a project of the list |
| `Ctrl+.` | From the project to the last agent, and back |
| `Ctrl+,` | Settings |
| Hold `Left Alt` | Dictate (turn it on in Settings → Alerts and voice; you can change the key) |

## What Jarvis writes

**In each project**, when you open its first terminal

- One short block, between `<!-- JARVIS_START -->` and `<!-- JARVIS_END -->`, in the instruction
  file the project already has (`AGENTS.md`, or `CLAUDE.md`). If it has none, Jarvis creates an
  `AGENTS.md`. The rest of the file is left alone. It tells the AIs how to share the folder, and
  only applies inside Jarvis. Git will show it as a change: save it or not, as you prefer.
- A `.jarvis/` folder (the `jv` command the AIs use to coordinate, and their notes about the
  project) and a `.workspace/` folder. Git ignores them in your copy only (`.git/info/exclude`),
  except the notes.
- A Git repository, only if the folder isn't in one, and safety copies of unsaved work under
  `refs/jarvis/`, which are never pushed.

Jarvis never commits by itself, and adds no signature to your commits.

**In the settings of your CLIs**, so it knows who edits each file and when each one ends:

| CLI | File |
|---|---|
| Claude Code | hooks in `~/.claude/settings.json` |
| OpenCode | a plugin, `~/.config/opencode/plugin/jarvis-swarm.js` |
| Qwen Code | hooks in `~/.qwen/settings.json` |
| Antigravity | a hook in `~/.gemini/config/hooks.json` |
| Codex | nothing: Jarvis reads its session logs |

They do nothing outside a Jarvis terminal. With two or more AIs in a project, Claude Code's hook
also refuses Git commands that would take or move the others' work (`git stash`,
`reset --hard`, `add -A`, changing branch…); `JARVIS_GIT_GUARD=off`
[turns that off](docs/env.md#terminals-and-coordination). To remove the hooks, delete the
entries that point at your Jarvis folder.

**On your computer:** its own data (database, accounts, keys, logs) in `data/` inside the Jarvis
folder, never in Git; the Agents' files in `~/Jarvis/agentes`; a copy of the database every 30
minutes in `~/.jarvis-backups`.

## Opening it from another device

Jarvis has terminals, so whoever gets in can run commands on your computer.

- `jarvis` listens on this computer only; `jarvis --host 0.0.0.0` opens it to your network. The
  Docker image and, on Windows, `Jarvis.bat` listen on every address.
- This computer's own browser gets in freely. Everything else (another device, a tunnel, a reverse
  proxy) has to type an **access token** once. It is in `data/acceso-token`.
- Other web pages can't drive Jarvis or read its data from your browser.

How to do it safely, step by step: [Access from outside](docs/env.md#access-from-outside).
To report a vulnerability: [SECURITY.md](SECURITY.md).

## Permissions

- The terminals you open use each tool's normal permission prompts.
- The ones the Jarvis chat opens run Claude Code with `--dangerously-skip-permissions`, because
  nobody is there to approve each step.
- An Agent only touches its own computer unless you give it more. If this machine can't isolate
  it, Settings → Agents says what is missing, and meanwhile the Agent asks before each command.

## Privacy

There is no Jarvis server and no telemetry. Jarvis itself only connects to:

- this GitHub repository, to look for updates
- each company, to ask how much of your own accounts is used
- GitHub, when you publish or while a pull request is open
- Hugging Face, once, to download the voice model if you turn on dictation; or Groq, if you
  choose it to transcribe

The rest is what you run: the AI tools and Agents talk to their own companies, and the browser, the
mailboxes and the pages you ask an Agent to watch go where you send them.

## Requirements

Linux, macOS, or Windows 10/11 with WSL2 · Python 3.11 or newer, tmux, git and ffmpeg (the installer
adds them) · the AI tools you want to use. Optional: [GitHub CLI](https://cli.github.com), for pull
requests from Jarvis.

From a clone, without the installer:

```bash
git clone https://github.com/celsiusm/jarvis-workspace && cd jarvis-workspace
python3 -m venv venv && source venv/bin/activate
pip install -r plotspace/requirements.txt && pip install -e .
python -m playwright install chromium   # the built-in browser and the Agents' computer
jarvis
```

Jarvis runs from its folder and updates itself with Git, so keep the clone.

## Updating

When there is a new version, **Update Jarvis** appears at the foot of the list. It shows what is new,
downloads it and restarts; your terminals keep running. The new version is tried first: if it
doesn't start, the one you have stays. If you changed Jarvis's own files, it touches nothing and
says so.

## Contributing

Python (FastAPI) and plain HTML, CSS and JavaScript: no build step and no npm. Start with
[CONTRIBUTING.md](CONTRIBUTING.md). Every setting: [docs/env.md](docs/env.md).

## License

[MIT](LICENSE) © 2026 Jarvis Workspace contributors
