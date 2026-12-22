#!/usr/bin/env python3
# Claude Code SessionStart hook for Jarvis.
#
# /clear, /resume and /branch move the terminal to ANOTHER session (another
# <uuid>.jsonl; compacting keeps the same one). This hook, which claude fires on
# every one of them, tells Jarvis the live session id: `--resume` after a reboot
# and the Chat view of the terminal follow the conversation the person is in.
#
# Claude passes a JSON over stdin: {session_id, transcript_path, cwd, source, ...}.
# The hook only acts if it runs inside a Jarvis terminal (JARVIS_TERMINAL_ID
# in the env, which Jarvis sets in the tmux session; fallback: a tmux session
# named jarvis_<id>). Outside Jarvis the installed command's shell guard exits
# before python starts. ABSOLUTE best-effort: any error is swallowed silently —
# a hook must never break claude's startup.
import json
import os
import sys


def main() -> None:
    try:
        from jarvis_ops_hook import sesion_de_script, tid_de_jarvis    # same folder
        tid = None if sesion_de_script() else tid_de_jarvis()
    except Exception:
        tid = os.environ.get("JARVIS_TERMINAL_ID")
    if not tid:
        return  # normal claude outside Jarvis → no-op
    try:
        payload = json.load(sys.stdin)
    except Exception:
        return
    session_id = (payload or {}).get("session_id")
    if not session_id:
        return

    puerto = os.environ.get("JARVIS_PORT", "3000")

    try:
        import urllib.request
        req = urllib.request.Request(
            f"http://127.0.0.1:{puerto}/api/terminals/{tid}/session-uuid",
            data=json.dumps({"session_uuid": session_id}).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        urllib.request.urlopen(req, timeout=2).read()
    except Exception:
        pass  # the engine may be restarting; the next start will retry


if __name__ == "__main__":
    main()
