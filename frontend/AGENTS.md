# frontend/ — map for agents

Vanilla frontend (HTML/CSS/JS, no frameworks, no build). Organized **by section**:
everything of a section lives in its folder, with its `.js` and `.css` together.

```
frontend/
├── shell/              # workspace shell (NOT a section)
│   ├── workspace.html  # served on GET /workspace
│   ├── workspace.js    # "glue": boots everything, WebSockets, navigation, TTS
│   ├── shell.css       # the frame: top bar + breadcrumb, content, agent hosts, empty states, voice HUD, palette
│   ├── modo.js         # window.JarvisShell — code ⇄ agents mode switch (Ctrl+.), ?id=/?agente= URLs, breadcrumb, dock
│   ├── paleta.js       # window.JarvisPaleta — Ctrl+K command palette (projects, agents, terminals, actions, «/» files)
│   └── voice-target.js foco-hover.js voice-field.js ptt-*.js   # the mouse points the terminal + push-to-talk (pure, tested)
├── shared/
│   ├── DESIGN.md       # ★ THE design-system guide: tokens, type, primitives, do/don't — read it first
│   ├── tokens.css      # ★ tokens (--ob-*, type, space, radii, elevation, motion) + @font-face
│   ├── controls.css    # ★ primitives: .btn .btn-icon .input .seg .switch .tab .row .group .badge .kbd .dot .menu .tip, toast, dialog
│   ├── tip.js          # ★ the one tooltip engine (data-tip; auto-upgrades button titles)
│   ├── ui.js           # ★ icon() / toast() / confirmar() / pedirTexto() / dialogo() / menu() / popover() / cliLogo() (also window.ui)
│   ├── themes.js       # ★ Mode × Accent × Contrast (html[data-mode|data-accent|data-contrast], localStorage jarvis.apariencia)
│   ├── icons/          # vendored CLI logos (lobehub 1.91.0): claude, codex, opencode… + the ORIGINAL Jarvis mark (jarvis-*.png — keep it)
│   ├── base.css        # reset + base layout (shell chrome lives in shell/shell.css, cards in terminals/terminals.css)
│   ├── i18n.js i18n-dict.js escala.js sonido-fin.js abrir-rapido.js monaco.js cli-instalar.js notify.js …
│   │                   #   ES⇆EN · app zoom · alert tones · Ctrl+Shift+P · Monaco loader (Review diff) · «Instalar» · «finished» notices
│   └── __tests__/      # Node suites (themes, tip, i18n, …)
├── vendor/
│   ├── fonts/          # Inter Variable (opsz) + JetBrains Mono Variable, SIL OFL (license files inside)
│   └── xterm/
└── sections/
    ├── sidebar/        # the ONE permanent sidebar: brand, nav, Proyectos (with nested live terminals), Agentes (GET /api/bots rows),
    │                   #   Bandeja/Actividad flyouts, account footer + calm update row (sidebar.js + sidebar-pure.js)
    ├── agentes/        # «Agentes»: persistent agents — chat, approvals, settings (agentes.js + -pure + -avatar),
    │                   #   routines/watchers (agentes-rutinas.js + -pure), computer live view/receipts (agentes-compu.js)
    ├── terminals/      # terminal grid (terminal.js, terminal-layout.js, card chrome in terminals.css) + «Nueva terminal» (quick-picker.js, Ctrl+\\)
    ├── proyecto-nuevo/ # «Nuevo proyecto»: folder on your PC or GitHub link
    ├── panel/          # right dock (panel.js) + the updater row «Actualización lista/disponible · Ver» (updater.js)
    ├── files/          # dock tab «Archivos» (files.js — tree with git marks)
    ├── editor-slide/   # code editor docked right of the terminals (editor-slide.js)
    ├── orchestrator/   # the Jarvis chat — dock tab «jarvis» (orchestrator.js + .css)
    ├── settings/       # ⚙ full-screen page (Voz · Teclado · Apariencia · Cuentas y uso · Modelos · Computadora · Extensiones · Memoria)
    ├── memory/         # Memoria — rendered INSIDE Settings (no overlay)
    └── review/ browser/ servicios/ # Review · Web Preview (one page at a time) · «Servicios» (run the project, top bar)
```

## Polling budget (an idle visible tab ≈ 23 requests/min)

- **ONE level poll for «who is working»**: the sidebar's `GET /api/agentes` (4 s, and
  debounced on every WS agent event) fires `jw-agentes-vivos`; the shell paints card
  titles, the working spinner, project rings, counts and attention from it
  (`_aplicarNivelesVivos`, pure `JarvisSidebarPure.nivelesVivos/fusionarTrabajo`). Don't
  add another poll for the same answer — listen to that event or to the WS edges.
- `review/conteo` 10 s, `/api/bots` 30 s (only while the agents module has no list),
  accounts + usage 5 min (usage is scraped from vendors; the server caches 5 min too),
  `/api/system/version` 120 s. Hidden tab: 0.
- Nothing on load touches the mic, the STT model or a speech service: the mic opens and
  `/api/voice/prewarm` fires only on the voice key; the spoken welcome is opt-in.

## Serving (important)
All of `frontend/` is mounted at `/static`. A section is served under
`/static/sections/<name>/<file>`. When you change JS or CSS, **bump the `?v=N`**
of its `<link>`/`<script>` in `shell/workspace.html`. There is no separate home page: `GET /`
redirects to the last opened project's workspace, or to `/workspace?launcher=nuevo` (welcome +
«Nuevo proyecto») when there are none (`plotspace/main.py` `destino_inicio`).

## Design system (MANDATORY) — `shared/DESIGN.md`

Neutral "Codex-family" UI (redesign 2026-12). `shared/tokens.css` is the only source of
tokens; `shared/controls.css` the only primitives. Read `shared/DESIGN.md` before styling.
Hard rules:

- **Colors**: ALWAYS tokens (`var(--ob-*)`). Never hex/rgb/oklch outside `tokens.css`.
  Per-mode rules use `:root[data-mode="light"] …` (the old `data-theme` names are gone).
  Legacy aliases (`--bg-app`, `--sb-*`, `--hc-*`, `--violet`…) and the deprecated shim
  (`--lg-*`, `--ob-glass*`, glow/aurora/serif tokens) exist one more release: don't use them.
- **Color is information**: chrome is neutral. The accent only marks switches, checks,
  focus borders of text inputs, selection, links, the unseen dot and drop targets —
  **primary buttons are ink** (`.btn--primary`), never accent. Status colors only for
  state (`--ob-run` done · `--ob-work` needs you · `--ob-err` error · `--ob-info` info);
  "working" is the neutral `.spinner`. No violet/pink/magenta look anywhere.
- **Banned in chrome**: gradients (linear/radial/conic as decoration), glows, gloss, inner
  bevels, `backdrop-filter`, decorative or infinite `@keyframes` (the spinner is the only
  infinite animation; entrances are 100–200 ms fades). Only floats get a shadow
  (`--shadow-pop` / `--shadow-dialog`); fixed chrome is a 1 px line + a lightness step.
- **Type**: Inter (UI) + JetBrains Mono (code/terminal), vendored in `vendor/fonts/` — no
  CDN fonts. Sizes from `--text-*` with `--leading-*`; weights 400/500/600; sentence case;
  no uppercase mono labels, no letter-spaced caps, no serif display.
- **Text floor** `--ob-fg-3`; `--ob-fg-4` only placeholder/disabled.
- **Focus**: no ring for mouse users; text inputs = accent border; keyboard users get
  `--focus-ring` only under `html[data-kbd]` (set on Tab by `ui.js`).
- **Tooltips**: `data-tip` (+ `data-tip-kbd`) via `shared/tip.js`; every icon-only button
  has one. Native `title` on buttons is upgraded automatically (`data-tip-skip` opts out).
- **Menus/popovers/dialogs/toasts**: `ui.menu()`, `ui.popover()`, `ui.dialogo()` /
  `confirmar()` / `pedirTexto()`, `toast()` — never a local dropdown/modal/alert.
- **Performance (live xterm.js)**: nothing blurred or animated next to a terminal; never
  animate panel width/height. Full-screen overlays: plain scrim (`--ob-overlay`), no blur.
- **Forbidden**: emojis as icons (use `icon()`), native `alert()`/`confirm()`/`prompt()`,
  sci-fi fonts, scanlines, clip-path on scrolling containers.
- Legacy utilities still in `tokens.css` (`.ob-glass`, `.ob-edge`, `.ob-pip`, `.ob-label`,
  `.ob-icon-btn`, `.skeleton`, `.ob-spinner`) are flattened; prefer the primitives.

## Appearance and logos

- **`shared/themes.js`** exposes `window.JarvisThemes`: `actual()` →
  `{ modo: system|light|dark, acento: blue|sky|teal|green|orange|mono, contraste: std|high }`,
  `aplicar(partial)`, `modoEfectivo()`, `init()` and the pure `normalizar/migrarTema/arrancar/
  resolverModo/atributos` (tested in `shared/__tests__/themes.test.js`). It writes
  `html[data-mode]` (always), `[data-accent]` (non-blue) and `[data-contrast="high"]`, updates
  `<meta name="theme-color">` and fires `theme-changed`. Old `jarvis.theme` values migrate
  once (violet/pink themes → neutral + Blue); `jarvis.tinte/.glass/.fondo` are deleted.
- The 24 themes, Tonalidad, Liquid Glass and the custom background were REMOVED (2026-12) —
  don't reintroduce them.
- **`shared/icons/`** — CLI SVGs (lobehub 1.91.0). **`window.cliLogo(tipo, size)`** returns
  the `<img>` (dark-glyph logos get `.cli-logo-inv`, which light mode undoes).

## Language (i18n ES⇆EN)

The UI is authored in Spanish; `shared/i18n.js` translates the DOM at runtime against
`shared/i18n-dict.js` (+ `JarvisI18n.agregar({...})` tables a module registers itself).
Every new visible text needs its entry — with English on, nothing may stay in Spanish.
- Text nodes and `title`/`placeholder`/`aria-label`/`data-tip` are matched whole (whitespace
  collapsed). Dynamic texts use **templates**: `"hace {t}": "{t} ago"` matches
  "hace 5 min". Same markers on both sides (`shared/__tests__/i18n-dict.test.js` checks
  it). A template with <6 fixed chars only matches when every captured value has a digit
  (so "hace {t}" never rewrites user text like "hace falta…").
- The engine never sees: xterm content (`term.write`), `.monaco-editor`, textarea
  content, canvas, `[data-i18n-skip]`, `document.title`, OS notifications, TTS, text
  sent to the backend. There, call `JarvisI18n.t('frase {x}').replace('{x}', v)`.
- Text born on the SERVER and shown as-is (chat notices, orchestrator
  reply) is localized there with `plotspace.core.idioma_ui.L(es, en)`; the frontend
  reports the UI language (`POST /api/system/idioma` on boot and on
  `jarvis:lang`, + each chat request). Plain error `detail`s
  just need a dict entry.

## Rules
- No frameworks, npm or node as runtime dependency.
- Each section exposes one global and consumes only the public surface of the others
  (see the `AGENTS.md` of each folder). Don't touch another section's internals.
- `workspace.js` (shell) wires sections together; it's the only one that knows all of them.

## Shell: code ⇄ agents (`shell/modo.js`, `window.JarvisShell`)
One permanent sidebar; the main column shows either the project (terminals +
editor + dock) or a persistent agent's chat. `JarvisShell.modo()` → `'proyecto'|'agente'`,
`abrirAgente(id)` (→ `JarvisAgentes.abrir`, URL `?agente=<id>`), `abrirProyecto(pid)`
(→ `JarvisAgentes.cerrar`, URL `?id=<pid>`), `alternar()` (Ctrl+.), `dock(open?)` (no arg = query),
`breadcrumb(texto)`. Fires `jw-modo` `{detail:{modo, id}}` on window. The agents module is
mounted ONCE into `#jw-agente-main` / `#jw-agente-dock`; the sidebar refreshes its
agent rows on the module's `jw-agentes` event. URL changes use `pushState` and keep
`&qa=1`. Ctrl+K = the palette (`shell/paleta.js`), Ctrl+, = Settings.
