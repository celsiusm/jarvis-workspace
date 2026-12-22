# Install on Linux

One command (full app: Python venv, tmux, ffmpeg, every Jarvis feature):

```bash
curl -fsSL https://raw.githubusercontent.com/celsiusm/jarvis-workspace/main/install.sh | bash
```

That clones to `~/jarvis-workspace`, puts `jarvis` on your PATH (`~/.local/bin`), and opens `http://127.0.0.1:3000`. Next time: `jarvis`.

Already cloned? `./install.sh` from the repo root. `--no-start` skips launching the server. `--dry-run` prints the plan.

No `.deb` / AppImage yet. Terminals are **tmux** sessions.

## Native (from source, manual)

```bash
git clone https://github.com/celsiusm/jarvis-workspace
cd jarvis-workspace

sudo apt update
sudo apt install -y python3 python3-venv python3-pip tmux git curl ffmpeg
# Fedora: sudo dnf install python3 python3-pip tmux git curl ffmpeg
# Arch:   sudo pacman -S python python-pip tmux git curl ffmpeg

# Optional, for the system's own folder dialog in "Open project" (GNOME/GTK: zenity,
# KDE: kdialog). Without either, Jarvis uses its built-in folder browser.
# For the Agents' computer: sudo apt install -y xvfb openbox xterm bubblewrap socat
sudo apt install -y zenity

python3 -m venv venv
source venv/bin/activate
pip install -r plotspace/requirements.txt
pip install -e .                 # registers the `jarvis` command
python -m playwright install chromium   # the browser panel and the Agents' computer

bash scripts/setup-hooks.sh      # optional: anti-secret pre-commit/pre-push
```

### Run

```bash
source venv/bin/activate
jarvis
# or, without the `jarvis` command:
# python3 -m uvicorn plotspace.main:app --host 127.0.0.1 --port 3000 --loop asyncio
```

Open `http://127.0.0.1:3000`.

Use `--host 0.0.0.0` only if you intentionally want LAN access.

## What you need besides the app

**Your own agent CLIs** (Claude Code, Codex, opencode, …), installed and logged
in. Jarvis detects the logins; Settings → **Accounts and models** adds more accounts per
CLI. Jarvis runs them; it does not ship those products.

**tmux** and **git** are required — every terminal is a tmux session.

Voice dictation runs locally by default (the model downloads on first use). Optional: a
free Groq key (Settings → Alerts and voice, or `GROQ_API_KEY` in `plotspace/.env`) sends it to Groq
instead.

## Where data lives

| | |
|---|---|
| Default (dev checkout) | `<repo>/data` |
| App-style / relocated | `JARVIS_DATA_DIR` — recommended: `~/.local/share/jarvis` |

Example:

```bash
mkdir -p ~/.local/share/jarvis
export JARVIS_DATA_DIR=~/.local/share/jarvis
jarvis
# or: jarvis --datos ~/.local/share/jarvis
```

That directory holds the database, CLI account snapshots, API keys, the Agents' browser
profiles and logs. Never commit it. The Agents' files are in `~/Jarvis/agentes`.

## Docker (optional)

See [`docker.md`](docker.md). Set `PROYECTOS_DIR` in `.env` to the host folder that
should appear as `/proyectos` inside the container.
