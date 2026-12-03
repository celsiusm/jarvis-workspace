# sections/panel/ — right dock + updater

The single right dock (`window.JarvisDock`) and the in-app updater. The left
sidebar lives in `sections/sidebar/`; the project list itself is painted by
`shell/workspace.js` (`renderSidebar`).

- **Files:**
  - `panel.js` — dock engine: tabs (preview · jarvis · review · files · mobile),
    splitter, maximize, badges, persistence. Default 360px (min 300) — the user's
    persisted width wins. In agent mode (`JarvisShell.modo() === 'agente'`) the tabs
    hide and the dock shows `#jw-agente-dock` (the agent's context, owned by the
    agents module); `JarvisShell.dock(open?)` drives it.
    Exposes `window.JarvisDock` with `open/close/setTab/notify/isOpen/activeTab`
    (+ `revealTab` — programmatic jump that opens a tab WITHOUT persisting base
    or creating per-agent override; used by card-maximize to show the agent's
    localhost). The «Archivos» tab (`files`) has its OWN width
    (`jarvis.dock.fwidth.<pid>`, default 260, min 180; under 240 the dock gets
    `.compacto`) — pure helpers `clampWidth/anchoDe/minDe/esCompacto`.
  - `panel.css` — dock styles (flat header on the shared `.tabs`, no glass/gradients)
    + the calm update row.
  - `updater.js` — `JarvisUpdater`: a small «Actualización lista · Ver» row in
    `#jw-strip-bottom` (no banner, no glow; it never hides while agents work), the
    restart dialog, and the version line in ⚙'s rail (`mostrarVersion` → `#sx-ver`).
  - `strip.js` — pure toggle of the sidebar rail (`JarvisStrip.nextStripHidden`).
  - `launcher-state.js` — pure constants/helpers shared by «Nuevo agente» and
    «Nuevo proyecto»: `MAX_TERMINALES`, `CLI_ORDEN`, `CLI_LABELS`,
    `loteDesdeContadores`, `planSelector`, `pistaEspera`.
  - `__tests__/` — Node tests of each pure module.
- **Served at:** `/static/sections/panel/`

## Creating projects and agents
Ctrl+T / the `+` of Proyectos open «Nuevo proyecto» (`sections/proyecto-nuevo/`,
folder on your PC or GitHub link). Ctrl+\\ / «Nuevo agente» open the CLI list
(`QuickPicker`, `sections/terminals/quick-picker.js`). The old launcher modal with
counters/layouts/templates was REMOVED — don't bring it back.

## Verification
- Pure logic: `for t in frontend/sections/panel/__tests__/*.test.js; do node "$t"; done`
- DOM: `?qa=1` smoke (open/close dock, switch tabs, resize splitter incl. «Archivos»
  down to 180px, maximize preview/jarvis).
- Bump `?v=N` of `panel.js`/`.css` in `shell/workspace.html` after each change.
