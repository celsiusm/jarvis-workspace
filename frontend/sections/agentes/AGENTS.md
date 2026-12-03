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
    markdown (`md`: escapes everything, then code blocks, `code`, **bold**, *italic*, http links),
    engines/models (`NOMBRE_MOTOR`, `etiquetaModelo`, `esGratis`, `filtrarModelos` — free first)
    and the team (`equipoDe`, `jefesDe`).
  - `agentes.js` — the DOM: list, chat, live row (repainted in four parts — a
    pending approval card is NEVER repainted, it would eat the click), details
    panel, settings page, «Nuevo agente» modal, live browser view with
    «Tomar el control», mic dictation, WS events (`evento(d)`, forwarded by
    `shell/workspace.js` for `TIPOS_WS`).
  - `agentes.css` — neutral surfaces with `--ob-*` (light and dark modes); the
    only own palette is the 12 identity colors `--ag-<color>`, which now live in
    `shared/tokens.css` (20% less chroma, 2026-12); mood animations; no `backdrop-filter`.
  - `__tests__/agentes.test.js` — Node tests of the two pure modules.
- **Model:** ONE chooser (`_htmlModelos(cli, modelo, ctx)`) serves the «Nuevo agente»
  modal (`ctx 'n'`), the settings page (`'aj'`) and the header menu (`'menu'`): search + the
  models the person CAN use grouped by company from `GET /api/bots/modelos/todos` (Claude
  subscription, OpenCode Zen free ones, each connected company) — each button carries
  `data-cli`, so picking a model picks the engine; «Conectar compañías» opens ⚙ → Modelos;
  «u otro: proveedor/modelo» (`P.motorDeModelo`). The header keeps the name and the
  model from shrinking (half a pixel already ellipsizes them): only the folder pill gives way.
- **Team:** «Equipo» in settings/modal (checkbox/chips), «Orquesta a N» chip in the header,
  «Su equipo» / «Trabaja para» rows in the panel (click = open that agent).
- **Rules:** user/agent text always under `data-i18n-skip` and through `P.esc`/`P.md`;
  new texts go to `shared/i18n-dict.js` (block «Sección «Agentes»»). Step titles are
  born on the server (`core/agentes_flujo.paso_de`) and translated here with `t()`.
- **Verification:** `node frontend/sections/agentes/__tests__/agentes.test.js` +
  `python -m pytest plotspace/tests/test_agentes*.py -q` (a fake `claude` CLI, a fake
  `opencode` and a real Chromium) + `node frontend/sections/agentes/__tests__/opencode-plugin.test.js`. Browser QA with `?qa=1` and `JARVIS_AGENTES_CLAUDE=<fake>` (`JARVIS_AGENTES_OPENCODE=<binary>` +
  an OpenAI-compatible fake provider in the sandbox HOME's opencode config to drive the real OpenCode offline).
