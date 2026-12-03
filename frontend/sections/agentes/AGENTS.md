# sections/agentes/ — persistent Agents (OpenBot / Grok Bot style)

A full-screen view over the workspace (`window.JarvisAgentes`), opened from the
sidebar's «Agentes» or `?agente=<id>`. Backend: `plotspace/routers/agentes.py`
(`/api/bots`, `/ws/bots/{id}/pantalla`) and `plotspace/core/agentes*.py`.

- **Files:**
  - `agentes-avatar.js` — **pure UMD**: the living avatar as an SVG string
    (`svg(agente, {size, animo, quieto})`). 12 soft shapes from a radius function
    r(θ) (32 points → Catmull-Rom → Bézier) + the antenna character; contour «b»
    for the breathing morph; 12 identity colors (same list as `core/agentes.py`).
  - `agentes-pure.js` — **pure UMD**: mood (`animo`), list sections, row preview
    and chip, transcript items (time separators, folded steps, requests, notices),
    step summary («N pasos en X s»), live label, approval card content, safe
    markdown (`md`: escapes everything, then code blocks, `code`, **bold**, *italic*, http links).
  - `agentes.js` — the DOM: list, chat, live row (repainted in four parts — a
    pending approval card is NEVER repainted, it would eat the click), details
    panel, settings page, «Nuevo agente» modal, live browser view with
    «Tomar el control», mic dictation, WS events (`evento(d)`, forwarded by
    `shell/workspace.js` for `TIPOS_WS`).
  - `agentes.css` — neutral surfaces with `--ob-*` (works in all 24 themes); the
    only own palette is the 12 identity colors `--ag-<color>`; mood animations;
    no `backdrop-filter`.
  - `__tests__/agentes.test.js` — Node tests of the two pure modules.
- **Rules:** user/agent text always under `data-i18n-skip` and through `P.esc`/`P.md`;
  new texts go to `shared/i18n-dict.js` (block «Sección «Agentes»»). Step titles are
  born on the server (`core/agentes_flujo.paso_de`) and translated here with `t()`.
- **Verification:** `node frontend/sections/agentes/__tests__/agentes.test.js` +
  `python -m pytest plotspace/tests/test_agentes*.py -q` (a fake `claude` CLI and a
  real Chromium). Browser QA with `?qa=1` and `JARVIS_AGENTES_CLAUDE=<fake>`.
