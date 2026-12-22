# frontend/ — what you need to know here

Vanilla HTML/CSS/JS, no build. Each section's JS, CSS and tests live together in `sections/<name>/`. Read [`shared/DESIGN.md`](shared/DESIGN.md) before you style anything; sections with their own `AGENTS.md`: terminals, agentes, settings, memory, orchestrator, panel, review.

## Map
```
shell/    workspace.html  the page (GET /workspace)     workspace.js   glue: WebSocket, projects, terminals
          modo.js         JarvisShell: project ⇄ agent (Ctrl+.), URLs ?id= / ?agente=
          paleta.js       JarvisPaleta: Ctrl+K             controles.js  rebindable keys (JarvisControls)
          voz.js voz-pure.js  dictation                    foco-hover.js  the mouse points the terminal
shared/   tokens.css controls.css base.css  design system   ui.js  icon toast menu popover dialogo confirmar
          tip.js tooltips · i18n.js i18n-dict.js ES⇄EN · themes.js mode/accent/contrast · escala.js app zoom
          cargar.js JarvisCargar: load on first use · markdown.js safe Markdown · nombre-terminal.js names
sections/ sidebar  terminals  servicios  publicar  review  browser  files  editor-slide  orchestrator (Jarvis chat)
          agentes  settings  memory  panel (dock + updater)  proyecto-nuevo
vendor/   xterm.js 5.3 + addons, Hanken Grotesk, JetBrains Mono — licenses inside, no CDN
```

## The screen
- **Sidebar** (264 px, rail 56 px with Ctrl+B or under 720 px): Nueva terminal · Buscar · Bandeja · projects with their live terminals · agents · update row · account · settings.
- **Top bar**: project / branch, then three hosts: `#jw-servicios` (run the project), `#jw-publicar` (changes, PR, publish), `.jw-bar-tools` (Mosaico | Foco, Disposición, dock). A host paints itself and is invisible when empty.
- **Middle**: terminals, or the agent's chat in agent mode (the project stays alive underneath). **Dock** (right): Navegador · Cambios · Archivos · Jarvis. **Editor** opens between them.
- The parts talk through one global each (`JarvisDock`, `JarvisServicios`, `JarvisReview`, `JarvisAgentes`…) and DOM events; never reach into another section's internals. `workspace.js` is the only file that knows them all.
- Changing project doesn't reload the page: `cargarProyecto()` calls `onProjectChanged(projectId)` on every section.

## Hard rules
- **Next to a live terminal** nothing blurs, and nothing animates its width or height: each step reflows every xterm. A panel opens at its final size; whoever changes sizes calls `TerminalLayout.relayoutAll()`.
- **Zoom**: the app scale is `zoom` on `<html>`, and `vh`/`vw` ignore it. Use `var(--jw-vh)` / `var(--jw-vw)`, and container queries for layouts that depend on width.
- **One poll for "who is working"**: the sidebar's `GET /api/agentes` (4 s, and right after WS events) is broadcast as the DOM event `jw-agentes-vivos`. Never add a poll per terminal; a hidden tab polls nothing.
- **Focus**: hovering a card makes it the target of dictation and, after 200 ms, of the keyboard. The voice target freezes while recording, focus is never stolen from a text field, and typing in another terminal gives 800 ms of grace.
- **Voice**: the microphone and the speech model are touched only when the voice key is pressed.
- **Files open one way**: `JarvisAbrirArchivo(path, line, col)`.
- The Jarvis chat sends file PATHS, never contents. Answers to a terminal's question go through `POST /api/agentes/{id}/responder`, never raw keys.

## Serving and caching
- `/static` is versioned by CONTENT (`core/estaticos.py`): write plain `/static/x.js` in `workspace.html`; the server adds `?v=<hash>`. Never add or bump versions by hand.
- What isn't needed for the first paint goes in a group of the `#jw-carga` block and loads on first use with `JarvisCargar('group')`; `JarvisCargar.puente()` (inline, right after the block) leaves a stand-in so callers don't change. A method called from outside its group must be in the stand-in (`cargar.test.js` checks), and a group's CSS can't hold rules others need.
- `localStorage`: every read and write in try/catch, keys `jarvis.<thing>[.<projectId>]`, and tolerate old values.

## Text (ES ⇄ EN)
Write Spanish in the code and add its English to `shared/i18n-dict.js` (an `agregar({...})` block per feature). In English the engine translates text nodes, `placeholder`, `aria-label`, `title` and `data-tip`, matched whole.
- Dynamic text is a template with the same markers on both sides: `"hace {t}": "{t} ago"`.
- It never sees terminals, `document.title`, notifications, canvas or `[data-i18n-skip]` (put that on anything the person or an agent wrote): there use `JarvisI18n.t('frase {x}').replace('{x}', v)`.
- Text born on the server is localized there: `core/idioma_ui.L(es, en)`.

## Shortcuts
Listed for people in ⚙ → Atajos (`_FIJOS` in `settings.js`): keep it in sync with `workspace.js`. Every global shortcut stands down while a dialog is open. Letters a shell uses (Ctrl+M, Ctrl+R, Ctrl+W…) are not available.

## Checking your work
Pure logic goes in UMD modules (`module.exports` or a `_pure` object) with a Node suite in `__tests__/`. Then look at it: dark and light, 1440 and 1100 px wide, Spanish and English. In a headless browser use a normal Chrome user agent and device scale 1, on your own server: Jarvis treats a headless UA as an observer (it won't resize terminals), and at scale 2 the xterm canvas comes out blank.
