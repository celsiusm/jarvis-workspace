---
name: qa-browser-jarvis
description: How to verify Jarvis Workspace in a real browser (Playwright) and run all its tests. Use it before closing any frontend change.
---

# Browser QA for Jarvis Workspace

## Server
- Runs on `http://localhost:3000`. Check if it's alive BEFORE starting another:
  `curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/` → 200 = alive, use it and DON'T kill it.
- If you touched **backend** (Python): **DO NOT RESTART THE SERVER.** uvicorn runs WITHOUT
  --reload on purpose: the update is applied by the USER from the "Update now" banner in the UI
  (with a startup canary + automatic VERSION bump). Verify your change WITHOUT restarting:
  1. `python -m pytest plotspace/tests/ -q` — pytest imports the code from DISK
     (your change runs there, the server isn't needed).
  2. `python -c "import plotspace.main"` — startup smoke: catches SyntaxError,
     broken imports and missing deps (same as the updater canary checks).
  3. If you really need the live HTTP surface: ephemeral instance on a free port in 5000-5999
     (port rule), and kill it when done.
  **FORBIDDEN: `pkill -f uvicorn` + relaunch manually**, and likewise
  `scripts/reiniciar-server.sh` (it's a user tool, not an agent one).
- If you touched **frontend**: no restart needed — but DO bump the `?v=N` of the file
  in `frontend/shell/workspace.html`; monotonic rule: current value + 1.

## Playwright
- `playwright` lives in the venv. If Chromium can't launch, install the missing system
  libraries (e.g. `libnss3` on Debian/Ubuntu family) — the smoke test skips itself when
  Chromium is unavailable.
- In headless, WebGL goes through SwiftShader: low FPS during drags is an environment
  artifact, not real jank — verify the width follows the cursor synchronously.
- **MANDATORY observer mode when opening the workspace**: add `&qa=1` to the URL
  (`http://localhost:3000/workspace?id=N&qa=1`). With that flag terminals attach
  read-only + ignore-size (no `-d`): your page does NOT steal the user's attach, does NOT
  resize the tmux window to your headless viewport and cannot type. Without the flag, EVERY
  navigation of yours steals the session from the user and leaves terminals frozen / with
  shredded scrollback (the fifth layer of the tmux size-clamping note). If your QA needs to
  type in a terminal, don't do it through the browser: `tmux send-keys` directly.

## Tests (run ALL before declaring a change good)
```bash
for t in $(find frontend -path '*__tests__*' -name '*.test.js' | sort); do node "$t" || break; done
source venv/bin/activate && python -m pytest plotspace/tests/ -q
```
And `node --check <file>` for every JS touched.

## Key workspace selectors
- Sidebar: `#jw-strip` (Ctrl+B folds it to the rail: `body.jw-rail`); update row
  `#jw-strip-bottom`; active account `#sb2-cuenta`
- Top bar: `#jw-bar` · breadcrumb `#jw-crumb` · layout menu `#jw-layout-btn` · dock toggle `#jw-dock-toggle`
- Dock: `#jw-dock` + `.jw-tab[data-tab=preview|jarvis|review|files]` + `#jw-pane-<tab>` ·
  splitter `#jw-dock-splitter` · maximize `#jw-dock-max` (preview/jarvis only)
- Code editor: `#jw-editor` (`window.JarvisSlideEditor`); open a file at a line with
  `window.JarvisAbrirArchivo(path, line, col)`; «go to file» = Ctrl+Shift+P (`.ar-overlay`)
- New terminal picker: `Ctrl+\` → `.pal.qp`; rows `.qp-row`
- Settings page: `#jw-settings`, `JarvisSettings.open('voz'|'atajos'|'apariencia'|'cuentas'|'modelos'|'computadora'|'skills'|'memoria')`
- Persistent agent view: `#jw-agente-main`; `JarvisShell.abrirAgente(id)` / `JarvisShell.abrirProyecto(pid)`
- Appearance: `html[data-mode|data-accent|data-contrast]`; change via
  `JarvisThemes.aplicar({ modo: 'light'|'dark'|'system', acento: 'blue'|'sky'|'teal'|'green'|'orange'|'mono', contraste: 'std'|'high' })`
- JS API in console: `JarvisDock.open/setTab/close/notify`, `JarvisReview.verArchivo(path)`, `JarvisSettings.open/close`, `JarvisThemes.aplicar/actual`
- Golden rule: 0 red errors in console at the end of any walkthrough (warnings OK).
