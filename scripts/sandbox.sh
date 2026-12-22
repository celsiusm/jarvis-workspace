#!/usr/bin/env bash
# An isolated Jarvis for trying changes: its own HOME, data, tmux server and a
# demo git project. Never touches the person's instance (port 3000).
#
#   scripts/sandbox.sh [port]        foreground; Ctrl+C stops it and its terminals
#   SANDBOX_DIR=/path scripts/…      keep the state between runs (default: a new temp dir)
#
# API keys and CLI sessions of this machine are NOT visible inside. To exercise a
# CLI without spending anything set ANTHROPIC_BASE_URL to a local fake; agents take
# a fake engine with JARVIS_AGENTES_CLAUDE.
set -euo pipefail
PORT="${1:-5790}"
[ "$PORT" = 3000 ] && { echo "3000 is the person's Jarvis: use another port" >&2; exit 1; }
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PY="$REPO/venv/bin/python"; [ -x "$PY" ] || PY="$(command -v python3)"
NEW=""; [ -n "${SANDBOX_DIR:-}" ] || NEW=1
DIR="${SANDBOX_DIR:-$(mktemp -d "${TMPDIR:-/tmp}/jarvis-sandbox.XXXXXX")}"
TMUX_DIR="$(mktemp -d /tmp/jsb.XXXX)"      # short: tmux socket paths have a limit
DEMO="$DIR/home/projects/demo"
mkdir -p "$DIR/home" "$DIR/data"
if [ ! -d "$DEMO/.git" ]; then
  mkdir -p "$DEMO"
  printf '<!doctype html>\n<title>Demo</title>\n<h1>Hello</h1>\n' > "$DEMO/index.html"
  printf '# Demo\n' > "$DEMO/README.md"
  git -C "$DEMO" init -q -b main
  git -C "$DEMO" config user.name Demo; git -C "$DEMO" config user.email demo@example.com
  git -C "$DEMO" add index.html README.md; git -C "$DEMO" commit -qm "chore: start"
fi

limpiar() {
  TMUX_TMPDIR="$TMUX_DIR" tmux kill-server 2>/dev/null || true
  rm -rf "$TMUX_DIR"
  [ -z "$NEW" ] || rm -rf "$DIR"
}
trap limpiar EXIT
trap 'exit 130' INT TERM

cd "$REPO"
env -i PATH="$PATH" HOME="$DIR/home" LANG="${LANG:-C.UTF-8}" TERM=xterm-256color \
  TMUX_TMPDIR="$TMUX_DIR" JARVIS_DATA_DIR="$DIR/data" JARVIS_TOKEN=off \
  JARVIS_UPSTREAM_CHECK=off JARVIS_SELECTOR_NATIVO=off JARVIS_BROWSER_LOOPBACK=all \
  ${ANTHROPIC_BASE_URL:+ANTHROPIC_BASE_URL="$ANTHROPIC_BASE_URL"} \
  ${JARVIS_CHROMIUM:+JARVIS_CHROMIUM="$JARVIS_CHROMIUM"} \
  ${JARVIS_AGENTES_CLAUDE:+JARVIS_AGENTES_CLAUDE="$JARVIS_AGENTES_CLAUDE"} \
  "$PY" -m uvicorn plotspace.main:app --host 127.0.0.1 --port "$PORT" --loop asyncio --no-access-log &
SERVER=$!
for _ in $(seq 1 60); do
  curl -fs -o /dev/null "http://127.0.0.1:$PORT/workspace" && break
  kill -0 "$SERVER" 2>/dev/null || { wait "$SERVER"; exit 1; }
  sleep 0.5
done
ID="$(curl -fs -X POST "http://127.0.0.1:$PORT/api/projects" -H 'content-type: application/json' \
  -d "{\"nombre\":\"demo\",\"ruta\":\"$DEMO\"}" | sed -E 's/.*"id": ?([0-9]+).*/\1/' || true)"
echo "Sandbox ready: http://127.0.0.1:$PORT/workspace${ID:+?id=$ID}   (state in $DIR)"
wait "$SERVER"
