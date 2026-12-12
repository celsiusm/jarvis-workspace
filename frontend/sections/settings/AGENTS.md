# sections/settings/ — Configuración

A full-screen PAGE (not a modal) over the workspace, opened from the sidebar's «Configuración» row, Ctrl+, or
`JarvisSettings.open(seccion)`. Redesign 2026-12 (`shared/DESIGN.md`, ade-diseno §8.7).

- **Files:** `settings.js`, `settings.css` (frame + Voz, Teclado, Apariencia, Cuentas),
  `uso-cuentas.js` (usage bars, pure + HTML), `modelos.js|css` (Modelos),
  `extensions.js|css` (Extensiones, read-only), `groq-setup.js|css` (voice setup dialog).
  Memoria is rendered by `sections/memory/` inside this page.
- **Served at:** `/static/sections/settings/`
- **Public global:** `window.JarvisSettings` = `init(pid)`, `onProjectChanged(pid)`,
  `open(seccion?)`, `close()`, `isOpen()`, `refrescar(seccion?)`, `onCuentaAgregada(data)`.

## Anatomy
- **Nav** (232 px, `--ob-bg-0`): «Volver» row (Esc) · search `.input--sm` (`/`) · section
  rows (`.row`, `aria-current="page"`, ↑ ↓ move) under «General» / «Proyecto» · the Jarvis
  version line at the bottom (`#sx-ver`, painted by `JarvisUpdater.mostrarVersion`).
  The deep search replaces the nav with results (`.row--2l`) while typing; Enter jumps
  to the setting (`data-key`) and flashes it.
- **Content** (`--ob-bg-1`, centered, 680–760 px): title 20/600 + one-line description,
  then **groups**: `<h3 class="group-title">` + `.group` of `.group-row`s (label + desc on
  the left, the control on the right). One level only — no cards inside cards. Built
  with `grupo()` / `fila()` / `sw()` in `settings.js`; `.seg` radiogroups via `_radios()`.
- Sections: **Voz** (talk key row with a kbd + «Cambiar», dictation switches, «Voz de
  Jarvis» → «Saludo hablado al abrir» (`jarvis.voz.saludo`, OFF by default), alerts:
  notifications, sound, tone `.seg`, volume range) · **Teclado** (configurable shortcuts
  with «Cambiar» + restore, then the fixed workspace shortcuts and mouse gestures as plain
  rows of `.kbd` chords) · **Apariencia** (Mode tiles, Accent swatches, Contrast, Language,
  App scale) · **Cuentas y uso** · **Modelos** · **Computadora** · **Extensiones** ·
  **Memoria**.
- `SECCIONES` / `SEC_META` / the render map in `_renderSeccion()` are the registration
  points: a new section adds ONE entry to each (keep the existing lines untouched so
  parallel additions merge cleanly).

## Bridges with the real engine (don't rename)
- The talk-key and shortcut «Cambiar» buttons **are `.set-keybind[data-id]`**; restore is
  `.set-keybind-reset`. The capture engine in `workspace.js` finds them by class and
  rewrites their `innerHTML` while capturing (`.settings-keybind-listening` / `-hint`,
  `.capturando`). In Voz, the mic key opens the voice setup dialog (`JarvisGroqSetup.abrir`).
- `.gq-btn` / `.gq-mouse` (voice setup) are in the engine's "UI that still takes left
  clicks" selector — keep them.
- Cuentas: one row per account (logo · name · CLI · plan · mini usage bars · «En uso» dot
  or «Usar»); the row toggles its detail. The engine is unchanged: `/api/cuentas`,
  `/uso`, `/rotacion`, `/diagnostico/{tipo}`, the single 4 s loop (generation counter), and
  the account-linking dialog with its **4 flows** (manual, device-code, paste code,
  callback) + abort on close. That dialog uses the shared `.dialog-scrim/.dialog` and keeps
  `.cta-alta-overlay` on the scrim.
- **Don't touch «Usar» in QA**: it switches the CLI's active account for real (mock the
  routes, see the QA notes in the redesign report).
- Extensiones (`window.JarvisExtensiones.montar(el, {projectId})` / `desmontar()`) is
  **read-only**: what each AI reads (`GET /api/projects/{id}/skills/detectadas`, a row
  opens the file in a dialog via `/skills/detectadas/contenido`; user-scope `~/` files show
  only their summary) + installed Claude Code plugins (`GET /api/plugins/instalados`).
  No marketplace, no skill editor, no toggles: plugins are managed with `/plugin`.
- Computadora (`computadora.js|css`, `window.JarvisComputadora.montar(sheet)`): «Esta
  computadora» row + «Diagnosticar» (`GET /api/computadora/diagnostico`), one row per part
  the agents can use (own browser · your screen · virtual desktop · Jarvis terminals) with
  its switch (`PUT /api/computadora`), what is missing + the install command to copy, and
  «Parar» while an agent holds your screen (`POST /api/computadora/parar`). Pure helpers
  in `__tests__/computadora.test.js`; its data attribute is `data-cmp` (never `data-c`:
  the sheet is shared with Modelos).
- Memoria: `JarvisMemory.montar(sheet, {projectId})`; Settings forwards every keydown to
  `JarvisMemory.tecla(e)` first (Esc cancels an edit, `/` focuses its search).
- Esc closes Settings unless a sub-surface owns it: account dialog (`.cta-alta-overlay`),
  confirm/prompt (`.ob-confirm-overlay`), voice setup (`.gq-ov`), an open `ui.menu/popover`,
  a shortcut capture in progress (`.set-keybind.capturando`) or the search with text.

## Rules
- Tokens and shared primitives only (`shared/DESIGN.md`); no gradients, blur, glow or
  decorative animation (the only keyframe is the search-jump flash). Light rules as
  `:root[data-mode="light"] …`. Text never below `--ob-fg-3`.
- Icon-only buttons carry `data-tip` (+ `data-tip-kbd`).
- New texts go to `shared/i18n-dict.js` (block "Overlays redesign 2026-12").
- **Language switch**: the page is painted with `_t()` (English is baked in and the
  i18n engine can't turn it back), so on `jarvis:lang` Settings repaints itself — after
  `window._idiomaReportado` (the shell's POST of the new language) so server-born text
  (Computadora, Modelos) comes back in the new language too.
- **Teclado capture**: `shell/ptt-captura.js decisionTecla` decides each keydown — the
  modifier of «Ctrl + Y» keeps listening, chords the workspace/editing use (Ctrl K/B/T/
  P/J/E/./,/1–9, C/V/X/Z/A/W/R) and typing keys as the voice key are refused with a
  toast. Keep `_CTRL_OCUPADO` in sync with `_ATAJOS_FIJOS`. While a capture listens,
  and while any `.dialog-scrim` is open, the global shortcuts stand down.
- Cuentas: an account without a label is titled by its masked email (`q•••@x.com`).

## Verification
Sandbox server + `?qa=1`: open each section with `JarvisSettings.open(id)`, search a
setting and check the jump, change mode/accent/contrast, open an account's detail (mocked
`/api/cuentas*`), open an Extensiones row. Bump the `?v=N` of every touched file in
`shell/workspace.html`. Tests: all `frontend/**/__tests__` suites + `pytest plotspace/tests/`.
