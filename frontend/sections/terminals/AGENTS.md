# sections/terminals/ — terminal grid

Rendering of the terminals (xterm.js) + dashboard-like layout engine.

- **Files:**
  - `terminal.js` — render/attach of one terminal (WebSocket + xterm), its right-click
    menu (`ui.menu`), `pegarEnTerminal(id, text)` (paste without Enter) and
    `subirImagenTerminal(file, id, name)` → path. Mouse selection is ALWAYS local
    (copy with Ctrl+C, no copy-on-select) via 3 instance patches to xterm 5.3 — read the
    shared memory notes on mouse selection before touching it. A terminal that was at its
    last line stays there after a refit. QA handle: `window.terminalesXterm`.
  - `terminal-tarjeta.js` — `window.JarvisTarjetas`: the CARD. Header = CLI logo with its
    state (spinner working · amber needs you · red error · blue just finished; the words
    are in `.t-aviso` and in the logo's tooltip) · the person's NAME for it
    (`shared/nombre-terminal.js`) · what it is doing, muted. Fed by ONE source: the row of
    `/api/agentes` (`niveles()`, from `jw-agentes-vivos`) plus the WS edges (`evento()`).
    Rename (double click on the name / ⋯ → `PATCH /api/terminals/{id}`), ⋯ menu, close,
    «Pasar a segundo plano». `card.dataset.estado` drives the CSS.
  - `terminal-vista.js` — `window.JarvisVista`: «Mosaico | Foco» (`#jw-vista`). Foco = one
    terminal at full size, the rest as tabs (`.t-tabs`). Remembered per project in
    localStorage `jarvis.terminales.vista.<pid>`. Ctrl+Shift+F toggles, Ctrl+Shift+←/→ moves.
    It is what «maximize» used to be: there is no other maximize.
  - `terminal-layout.js` — the tiling engine (UMD: pure logic + DOM). Two regimes:
    automatic (as few rows as it takes for every card to be readable, `LEGIBLE_W/H`) or the
    person's (a distribution of «Disposición», a drag, a moved wall). When the person's
    arrangement would leave a card under `ESTRECHO_W` (180 px) a temporary one shows,
    never persisted, and the button's tooltip says so. Hidden cards are `display:none`
    and keep their size (no resize to garbage).
  - `quick-picker.js` — «Nueva terminal» (Ctrl+\): one optional field, «¿Qué tiene que
    hacer?», over the list of CLIs. ↑/↓ choose while you type, Enter opens; empty field →
    1–9. The task travels in `terminals/batch` (`tarea`) and the SERVER hands it over when
    the CLI is ready (WS `terminal_tarea`; a shell gets it typed, without Enter).
    `nombreInicial` names the terminal after its task. Last AI: `jarvis.nueva.ia`.
  - `arranque.js` — the empty project (`#terminals-empty`): the same idea without a dialog.
  - `terminal-paste.js` — **pure UMD module**: paste decisions (Ctrl+V):
    text wins over image; image → upload to `/upload-image` and paste the path
    (never `\x16`: it forced the CLI to read Windows clipboard via WSL/powershell
    interop, 3.5s+ → endless "Pasting..."; `\x16` is only the fallback if the
    upload fails). See the shared memory notes (`.jarvis/memory/`) on Ctrl+V paste.
  - `terminal-flow.js` — **pure UMD module**: ack counter of the flow control
    PTY→WS→xterm (seventh layer of the tmux size-clamping note). The browser acks
    bytes ALREADY PARSED (`term.write` callback → `{'type':'ack','bytes':N}`)
    and the backend stops reading the PTY past 1MB unacked — so xterm's queue
    never reaches the 50MB where it DROPS data on hidden tabs (visual corruption
    until F5). terminal.js only declares `&fc=1` in the WS URL if this module loaded.
  - `__tests__/` — Node tests of every pure part.
- **Served at:** `/static/sections/terminals/`
- **Styles:** the card chrome, overlays, dividers and the layout picker live in
  `terminals.css`. Rules:
  NO `backdrop-filter`, gradients or glows over/next to the xterm canvas; never animate
  width. The light-mode terminal stays graphite by default (dark CLI themes paint
  white text); «Terminal clara» (`html[data-terminal="clara"]`) is opt-in.

## Verification
- Pure logic: `for t in frontend/sections/terminals/__tests__/*.test.js; do node $t; done`
- DOM: manual smoke at `localhost:3000` (open/move/resize terminals, Ctrl+\\).
- Bump `?v=N` of `terminal.js` in `shell/workspace.html` after each change.
